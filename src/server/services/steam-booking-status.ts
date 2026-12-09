import "server-only";
import { prisma } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { NO_SHOW_MAKEUP_VALID_DAYS, STEAM_CUSTOMER_SELF_SERVICE_HOURS, type NoShowChoice } from "@/lib/booking-constants";
import { createFinancialTransaction } from "./financial-transaction";
import { allocateSessionsFefo, completeSessions, partialReleaseSessions, releaseSessions } from "./wallet-session";
import { CUSTOMER_RESCHEDULE_LIMIT, PENDING_STATUSES } from "@/lib/booking-constants";
import { applySlotOverrides, loadDayBusinessHoursContext } from "@/lib/business-hours-resolver";
import { isWalletUsableForServiceDate } from "@/lib/wallet-booking-integrity";
import { acquireBookingSlotLocks, bookingSlotTimeVariants } from "./booking-slot-lock";
import { steamStoreBookingTimeLeft } from "./steam-booking-cutoff";
import { recordOperationAudit } from "./operation-audit";

/** Steamfoot customers may cancel by themselves until this many hours before the booking (the one rule in booking-constants). */
export const STEAM_CUSTOMER_SELF_CANCEL_HOURS = STEAM_CUSTOMER_SELF_SERVICE_HOURS;

export type SteamBookingActor = {
  /** Audited actor: the staff user, or the verified customer the AI acted for. */
  actorUserId: string;
  /** Revenue staff for deductions when the booking has none (staff actions only). */
  revenueStaffFallback?: string | null;
  /** Caller's tenant check, run after the booking is loaded. */
  assertStore?: (storeId: string) => void;
  auditAction?: string;
  auditSummary?: string;
};

/**
 * Mark a steamfoot booking as no-show: deduct (optionally grant makeup credits
 * valid NO_SHOW_MAKEUP_VALID_DAYS). Shared by the staff action and the store AI.
 * The booking row is locked and its status re-read, so repeats never deduct or
 * grant twice; makeup bookings never create new credits. Authorization is the
 * caller's responsibility.
 */
export async function executeSteamNoShow(
  bookingId: string,
  choice: NoShowChoice,
  ctx: SteamBookingActor,
): Promise<{ customerId: string; storeId: string }> {

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        customer: true,
        customerPlanWallet: true,
        makeupCreditLinks: { select: { makeupCreditId: true } },
      },
    });
    if (!booking) throw new AppError("NOT_FOUND", "預約不存在");
    ctx.assertStore?.(booking.storeId);
    if (
      booking.bookingStatus !== "CONFIRMED" &&
      booking.bookingStatus !== "PENDING"
    ) {
      throw new AppError("VALIDATION", "只能對待到店的預約標記未到");
    }

    // 拆解 UI choice → DB 欄位
    // 兩個選項皆「扣堂」（名額已被佔用，原堂照扣）；差別僅在是否額外發補課券。
    const shouldDeduct =
      choice === "DEDUCTED" || choice === "DEDUCTED_WITH_MAKEUP";
    const shouldGrantMakeup = choice === "DEDUCTED_WITH_MAKEUP";
    const dbPolicy = shouldDeduct ? "DEDUCTED" : "NOT_DEDUCTED";
    const bookingPeopleForLedger = booking.people ?? 1;
    const makeupLinkCount = booking.makeupCreditLinks?.length ?? 0;
    const legacyAllMakeupWithoutLinks =
      booking.isMakeup && makeupLinkCount === 0 && !booking.customerPlanWallet;
    const fallbackWalletPeople = legacyAllMakeupWithoutLinks
      ? 0
      : Math.max(0, bookingPeopleForLedger - makeupLinkCount);

    if (shouldDeduct && booking.customerPlanWallet && !booking.revenueStaffId && !ctx.revenueStaffFallback)
      throw new AppError("BUSINESS_RULE", "這筆預約沒有服務人員紀錄，請由店長處理");

    await prisma.$transaction(async (tx) => {
      // 0. race-safe：鎖 Booking row，串行化同 booking 的並發未到/完成/收款。
      //    防雙擊或併發 markNoShow 重複扣堂、重複建立補課券。
      //    鎖定後重查狀態（防 TOCTOU：外層 findUnique 後可能已被別的呼叫 commit）。
      await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`;
      const fresh = await tx.booking.findUnique({
        where: { id: bookingId },
        select: { bookingStatus: true },
      });
      if (!fresh) throw new AppError("NOT_FOUND", "預約不存在");
      if (
        fresh.bookingStatus !== "PENDING" &&
        fresh.bookingStatus !== "CONFIRMED"
      ) {
        throw new AppError("CONFLICT", "預約狀態已變更，請重新整理");
      }

      // 1. 標記未到 + 記錄扣堂策略 + 是否發補課
      await tx.booking.update({
        where: { id: bookingId },
        data: {
          bookingStatus: "NO_SHOW",
          noShowPolicy: dbPolicy,
          noShowMakeupGranted: shouldGrantMakeup,
        },
      });

      // 2. 若扣堂 → 扣 wallet + 寫 usage record
      // multi-person + multi-wallet：people=N 全 RESERVED row → COMPLETED；
      // 寫 N 筆 SESSION_DEDUCTION，每筆 customerPlanWalletId 對應該 session 所屬 wallet
      const wallet = booking.customerPlanWallet;
      if (shouldDeduct && wallet) {
        const { completed, items } = await completeSessions(
          tx,
          bookingId,
          new Date(),
        );

        const dateStr = booking.bookingDate.toISOString().slice(0, 10);
        const peopleSuffix =
          booking.people > 1 ? `（${booking.people} 人預約）` : "";
        // audit：扣堂交易 note 標明是否同時發補課，方便追查
        const noteBase = shouldGrantMakeup
          ? `未到扣堂＋發 ${NO_SHOW_MAKEUP_VALID_DAYS} 日補課`
          : "未到扣堂";

        if (completed > 0) {
          for (const it of items) {
            await createFinancialTransaction(tx, {
              data: {
                customerId: booking.customerId,
                bookingId: booking.id,
                revenueStaffId: booking.revenueStaffId ?? ctx.revenueStaffFallback!,
                customerPlanWalletId: it.walletId,
                transactionType: "SESSION_DEDUCTION",
                paymentMethod: "CASH",
                amount: 0,
                quantity: 1,
                note: `${noteBase}（${dateStr} ${booking.slotTime}）${peopleSuffix}`,
                storeId: booking.storeId,
              },
            });
          }
        } else {
          // legacy fallback：counter 扣到 primary wallet
          if (fallbackWalletPeople > 0) {
            const newRemaining = Math.max(
              0,
              wallet.remainingSessions - fallbackWalletPeople,
            );
            await tx.customerPlanWallet.update({
              where: { id: wallet.id },
              data: {
                remainingSessions: newRemaining,
                status: newRemaining <= 0 ? "USED_UP" : "ACTIVE",
              },
            });
            for (let i = 0; i < fallbackWalletPeople; i++) {
              await createFinancialTransaction(tx, {
                data: {
                  customerId: booking.customerId,
                  bookingId: booking.id,
                  revenueStaffId: booking.revenueStaffId ?? ctx.revenueStaffFallback!,
                  customerPlanWalletId: wallet.id,
                  transactionType: "SESSION_DEDUCTION",
                  paymentMethod: "CASH",
                  amount: 0,
                  quantity: 1,
                  note: `${noteBase}（${dateStr} ${booking.slotTime}）${peopleSuffix}`,
                  storeId: booking.storeId,
                },
              });
            }
          }
        }
      } else if (!shouldDeduct && wallet) {
        // 不扣堂未到 → 釋放全部 RESERVED → AVAILABLE（補課 / 舊資料無 row 則 no-op）
        await releaseSessions(tx, bookingId);
      }

      // 3. 若扣堂＋給補課 → 只依方案扣抵的人數建補課券。
      // 混合預約不可把已用補課券的部分再發新券，避免補課券無限複製。
      // 純補課預約 fallbackWalletPeople=0，因此不會產生新券。
      if (shouldGrantMakeup && fallbackWalletPeople > 0) {
        const expiredAt = new Date();
        expiredAt.setDate(expiredAt.getDate() + NO_SHOW_MAKEUP_VALID_DAYS);
        for (let i = 0; i < fallbackWalletPeople; i++) {
          await tx.makeupCredit.create({
            data: {
              customerId: booking.customerId,
              originalBookingId: booking.id,
              isUsed: false,
              expiredAt,
              storeId: booking.storeId,
            },
          });
        }
      }
    });

    await recordOperationAudit({
      actorUserId: ctx.actorUserId, storeId: booking.storeId, module: "STEAM",
      targetType: "Booking", targetId: bookingId, action: ctx.auditAction ?? "NO_SHOW", summary: ctx.auditSummary ?? "標記未到",
      after: { policy: dbPolicy, makeupGranted: shouldGrantMakeup },
    });
    return { customerId: booking.customerId, storeId: booking.storeId };
}

/**
 * Cancel a steamfoot booking (no deduction: sessions are only deducted on
 * attendance); makeup credits used by a makeup booking are returned. Shared by
 * the staff/customer action and the store AI. Deadline rules stay with callers.
 */
export async function executeSteamCancel(
  bookingId: string,
  note: string | undefined,
  ctx: SteamBookingActor,
): Promise<{ customerId: string; storeId: string }> {
  const booking = await prisma.booking.findUnique({ where: { id: bookingId }, select: { id: true, storeId: true, customerId: true, isMakeup: true, makeupCreditId: true, notes: true } });
  if (!booking) throw new AppError("NOT_FOUND", "預約不存在");
  ctx.assertStore?.(booking.storeId);
    await prisma.$transaction(async (tx) => {
      // Serialize duplicate requests (e.g. repeated customer messages): only one cancels.
      await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`;
      const fresh = await tx.booking.findUnique({ where: { id: bookingId }, select: { bookingStatus: true } });
      if (!fresh || fresh.bookingStatus === "CANCELLED") throw new AppError("CONFLICT", "預約已取消");
      if (fresh.bookingStatus === "COMPLETED") throw new AppError("BUSINESS_RULE", "已出席的預約無法取消");
      await tx.booking.update({
        where: { id: bookingId },
        data: {
          bookingStatus: "CANCELLED",
          notes: note ? `[取消] ${note}` : booking.notes,
          // PR-NoShow-2：清掉 legacy 單張券指向。Booking.makeupCreditId 為 @unique，
          // 不清會讓已取消的預約持續佔住該券的唯一槽位 → 顧客重訂該券 / 還原他筆會撞 unique。
          // 非補課預約本欄本就為 null，設 null 為 no-op，安全。
          makeupCreditId: null,
        },
      });

      // 補課取消 → 退回全部使用的補課券（PR-NoShow-2：people=N → N 張）
      // 讀 join table 取全部券；刪除 link（釋放，讓券可再被預約）；券改回 isUsed=false。
      if (booking.isMakeup) {
        const links = await tx.bookingMakeupCredit.findMany({
          where: { bookingId },
          select: { makeupCreditId: true },
        });
        const creditIds = links.map((l) => l.makeupCreditId);
        // legacy fallback：舊資料若無 join row 但有單一 makeupCreditId
        if (creditIds.length === 0 && booking.makeupCreditId) {
          creditIds.push(booking.makeupCreditId);
        }
        if (creditIds.length > 0) {
          await tx.makeupCredit.updateMany({
            where: { id: { in: creditIds } },
            data: { isUsed: false },
          });
          await tx.bookingMakeupCredit.deleteMany({ where: { bookingId } });
        }
      }

      // 釋放單堂明細 RESERVED → AVAILABLE（補課 / 舊資料無 row 則 no-op）
      // multi-person：對該 booking 的全部 RESERVED row 操作
      await releaseSessions(tx, bookingId);

      await recordOperationAudit({
        actorUserId: ctx.actorUserId, storeId: booking.storeId, module: "STEAM",
        targetType: "Booking", targetId: bookingId, action: ctx.auditAction ?? "CANCEL", summary: ctx.auditSummary ?? "取消預約",
        after: note ? { reason: note } : undefined,
      }, tx);
    });

  return { customerId: booking.customerId, storeId: booking.storeId };
}


/**
 * Change the number of people on a member's plan booking. Same composition as the
 * back-office people change (slot locks, capacity, FEFO reserve / partial release)
 * plus the customer booking rules for added people: the store's booking cutoff and
 * plans valid on the booking date. Bookings that use makeup credits or have
 * per-person participant records are left to the store: their per-person
 * entitlements need a person to choose. Authorization is the caller's.
 */
export async function executeSteamPeopleChange(
  bookingId: string,
  newPeople: number,
  expected: { bookingDate: Date; slotTime: string; people: number },
  ctx: SteamBookingActor,
): Promise<{ customerId: string; storeId: string; people: number; auditId: string | null }> {
  if (!Number.isInteger(newPeople) || newPeople < 1 || newPeople > 4) throw new AppError("VALIDATION", "人數須介於 1 至 4 人");
  const booking = await prisma.booking.findUnique({ where: { id: bookingId },
    select: { id: true, storeId: true, customerId: true, bookingDate: true, slotTime: true } });
  if (!booking) throw new AppError("NOT_FOUND", "預約不存在");
  ctx.assertStore?.(booking.storeId);
  const date = booking.bookingDate.toISOString().slice(0, 10);
  const auditId = await prisma.$transaction(async (tx) => {
    await acquireBookingSlotLocks(tx, [{ storeId: booking.storeId, bookingDate: date, slotTime: booking.slotTime }]);
    await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`;
    const current = await tx.booking.findUnique({ where: { id: bookingId }, select: {
      bookingDate: true, slotTime: true, people: true, bookingStatus: true, bookingType: true, isMakeup: true, customerPlanWalletId: true,
      _count: { select: { makeupCreditLinks: true } } } });
    if (!current || !(PENDING_STATUSES as readonly string[]).includes(current.bookingStatus))
      throw new AppError("CONFLICT", "預約已結束或已取消");
    if (current.bookingDate.getTime() !== expected.bookingDate.getTime() || current.slotTime !== expected.slotTime || current.people !== expected.people)
      throw new AppError("CONFLICT", "預約已被其他操作更新，請重新確認");
    if (current.bookingType !== "PACKAGE_SESSION" || current.isMakeup || current._count.makeupCreditLinks > 0 || !current.customerPlanWalletId)
      throw new AppError("BUSINESS_RULE", "這筆預約含補課券或非方案預約，需由門市調整人數");
    const [group] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "BookingParticipantGroup" WHERE "bookingId" = ${bookingId} LIMIT 1`;
    if (group) throw new AppError("BUSINESS_RULE", "這筆預約已登記同行者，需由門市調整人數");
    if (newPeople === current.people) return null;

    const reserved = await tx.walletSession.count({ where: { bookingId, status: "RESERVED" } });
    if (newPeople > current.people) {
      if (await steamStoreBookingTimeLeft(booking.storeId, date, booking.slotTime, tx) < 0)
        throw new AppError("BUSINESS_RULE", "已過預約截止時間，無法加人");
      const context = await loadDayBusinessHoursContext(booking.storeId, date, tx);
      const slot = context.rule.closed ? undefined
        : applySlotOverrides(context.rule, context.slotOverrides).find((item) => item.isEnabled && item.startTime === booking.slotTime);
      if (!slot) throw new AppError("BUSINESS_RULE", "此時段目前未開放");
      const occupied = await tx.booking.aggregate({ where: { storeId: booking.storeId, bookingDate: current.bookingDate,
        slotTime: { in: bookingSlotTimeVariants(booking.slotTime) }, bookingStatus: { in: [...PENDING_STATUSES] }, NOT: { id: bookingId } },
        _sum: { people: true } });
      if ((occupied._sum.people ?? 0) + newPeople > slot.capacity) throw new AppError("BUSINESS_RULE", "此時段名額不足");
      const wallets = (await tx.customerPlanWallet.findMany({ where: { storeId: booking.storeId, customerId: booking.customerId, status: "ACTIVE" },
        select: { id: true, status: true, expiryDate: true, createdAt: true, remainingSessions: true } }))
        .filter((wallet) => isWalletUsableForServiceDate(wallet, current.bookingDate));
      const need = newPeople - reserved;
      if (need > 0) {
        if (wallets.reduce((sum, w) => sum + w.remainingSessions, 0) < need) throw new AppError("BUSINESS_RULE", "方案次數不足");
        await allocateSessionsFefo(tx, { candidates: wallets, bookingId, count: need, preferredWalletId: current.customerPlanWalletId });
      }
    } else if (reserved > newPeople) {
      await partialReleaseSessions(tx, bookingId, reserved - newPeople);
    }
    await tx.booking.update({ where: { id: bookingId }, data: { people: newPeople } });
    // The audit record identifies this change (e.g. for its notification).
    return (await recordOperationAudit({
      actorUserId: ctx.actorUserId, storeId: booking.storeId, module: "STEAM", targetType: "Booking", targetId: bookingId,
      action: ctx.auditAction ?? "UPDATE", summary: ctx.auditSummary ?? "修改預約人數",
      before: { people: current.people }, after: { people: newPeople },
    }, tx)).id;
  });
  return { customerId: booking.customerId, storeId: booking.storeId, people: newPeople, auditId };
}

/**
 * Move some people of a member's plan booking to another time, atomically: one
 * transaction locks both slots and the original booking, re-checks the new slot
 * (business hours, capacity, customer cutoff) and the moved plan sessions'
 * validity on the new date, then creates the new booking and moves the already
 * reserved sessions onto it. Any failure rolls everything back, so the original
 * booking, its people and its reserved sessions are never left half-changed.
 * Customer booking window, duty, store status and booking limits are checked by
 * the caller's availability preflight (`computeDaySlots`). Authorization is the caller's.
 */
export async function executeSteamSplitMove(
  bookingId: string,
  move: { people: number; date: string; slotTime: string },
  expected: { bookingDate: Date; slotTime: string; people: number },
  ctx: SteamBookingActor,
): Promise<{ customerId: string; storeId: string; newBookingId: string; remaining: number }> {
  const booking = await prisma.booking.findUnique({ where: { id: bookingId },
    select: { id: true, storeId: true, customerId: true, bookingDate: true, slotTime: true, revenueStaffId: true } });
  if (!booking) throw new AppError("NOT_FOUND", "預約不存在");
  ctx.assertStore?.(booking.storeId);
  const fromDate = booking.bookingDate.toISOString().slice(0, 10);
  const toDate = new Date(`${move.date}T00:00:00Z`);
  if (fromDate === move.date && booking.slotTime === move.slotTime) throw new AppError("VALIDATION", "新時段與原預約相同");
  const newBookingId = await prisma.$transaction(async (tx) => {
    await acquireBookingSlotLocks(tx, [
      { storeId: booking.storeId, bookingDate: fromDate, slotTime: booking.slotTime },
      { storeId: booking.storeId, bookingDate: move.date, slotTime: move.slotTime },
    ]);
    await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`;
    const current = await tx.booking.findUnique({ where: { id: bookingId }, select: {
      bookingDate: true, slotTime: true, people: true, bookingStatus: true, bookingType: true, isMakeup: true, customerPlanWalletId: true,
      customerRescheduleCount: true, _count: { select: { makeupCreditLinks: true } } } });
    if (!current || !(PENDING_STATUSES as readonly string[]).includes(current.bookingStatus)) throw new AppError("CONFLICT", "預約已結束或已取消");
    // A partial move is a customer reschedule for the people who move: same limit as a whole reschedule.
    if (current.customerRescheduleCount >= CUSTOMER_RESCHEDULE_LIMIT) throw new AppError("BUSINESS_RULE", "這筆預約已改期過，需由門市協助調整");
    if (current.bookingDate.getTime() !== expected.bookingDate.getTime() || current.slotTime !== expected.slotTime || current.people !== expected.people)
      throw new AppError("CONFLICT", "預約已被其他操作更新，請重新確認");
    if (current.bookingType !== "PACKAGE_SESSION" || current.isMakeup || current._count.makeupCreditLinks > 0 || !current.customerPlanWalletId)
      throw new AppError("BUSINESS_RULE", "這筆預約含補課券或非方案預約，需由門市調整");
    const [group] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "BookingParticipantGroup" WHERE "bookingId" = ${bookingId} LIMIT 1`;
    if (group) throw new AppError("BUSINESS_RULE", "這筆預約已登記同行者，需由門市調整");
    if (!Number.isInteger(move.people) || move.people < 1 || move.people >= current.people)
      throw new AppError("VALIDATION", "移動人數須少於原預約人數；整筆改期請用改期");

    // The new slot, re-checked under its lock.
    if (await steamStoreBookingTimeLeft(booking.storeId, move.date, move.slotTime, tx) < 0) throw new AppError("BUSINESS_RULE", "新時段已過預約截止時間");
    const context = await loadDayBusinessHoursContext(booking.storeId, move.date, tx);
    const slot = context.rule.closed ? undefined
      : applySlotOverrides(context.rule, context.slotOverrides).find((item) => item.isEnabled && item.startTime === move.slotTime);
    if (!slot) throw new AppError("BUSINESS_RULE", "新時段目前未開放");
    const occupied = await tx.booking.aggregate({ where: { storeId: booking.storeId, bookingDate: toDate,
      slotTime: { in: bookingSlotTimeVariants(move.slotTime) }, bookingStatus: { in: [...PENDING_STATUSES] } }, _sum: { people: true } });
    if ((occupied._sum.people ?? 0) + move.people > slot.capacity) throw new AppError("BUSINESS_RULE", "新時段名額不足");
    // One booking per customer per slot: also makes a repeated move request a no-op.
    const already = await tx.booking.findFirst({ where: { storeId: booking.storeId, customerId: booking.customerId, bookingDate: toDate,
      slotTime: { in: bookingSlotTimeVariants(move.slotTime) }, bookingStatus: { in: [...PENDING_STATUSES] } }, select: { id: true } });
    if (already) throw new AppError("CONFLICT", "顧客在新時段已有預約");

    // Move the people's own reserved plan sessions (latest first, like a partial release).
    const sessions = await tx.walletSession.findMany({ where: { bookingId, status: "RESERVED" }, orderBy: { sessionNo: "desc" },
      take: move.people, select: { id: true, wallet: { select: { id: true, status: true, expiryDate: true, remainingSessions: true } } } });
    if (sessions.length < move.people) throw new AppError("BUSINESS_RULE", "原預約保留的堂數不足，需由門市核對");
    if (sessions.some((s) => s.wallet.status !== "ACTIVE" || (s.wallet.expiryDate && s.wallet.expiryDate < toDate)))
      throw new AppError("BUSINESS_RULE", "方案在新日期已過期，無法移到該日期");

    const created = await tx.booking.create({ data: {
      customerId: booking.customerId, storeId: booking.storeId, bookingDate: toDate, slotTime: move.slotTime,
      revenueStaffId: booking.revenueStaffId, bookedByType: "CUSTOMER", bookingType: "PACKAGE_SESSION",
      customerPlanWalletId: sessions[0].wallet.id, people: move.people, bookingStatus: "PENDING",
      // The moved people used their self-service reschedule, traceable to where they came from.
      originalBookingDate: current.bookingDate, originalSlotTime: current.slotTime,
      customerRescheduleCount: current.customerRescheduleCount + 1, customerRescheduledAt: new Date(),
    }, select: { id: true } });
    await tx.walletSession.updateMany({ where: { id: { in: sessions.map((s) => s.id) }, bookingId, status: "RESERVED" },
      data: { bookingId: created.id, reservedAt: new Date() } });
    await tx.booking.update({ where: { id: bookingId }, data: { people: current.people - move.people } });
    await recordOperationAudit({ actorUserId: ctx.actorUserId, storeId: booking.storeId, module: "STEAM", targetType: "Booking", targetId: bookingId,
      action: ctx.auditAction ?? "UPDATE", summary: ctx.auditSummary ?? "部分同行者改到其他時段",
      before: { people: current.people }, after: { people: current.people - move.people, movedTo: created.id } }, tx);
    await recordOperationAudit({ actorUserId: ctx.actorUserId, storeId: booking.storeId, module: "STEAM", targetType: "Booking", targetId: created.id,
      action: "CREATE", summary: ctx.auditSummary ?? "部分同行者改到其他時段", after: { from: bookingId, people: move.people } }, tx);
    return created.id;
  });
  return { customerId: booking.customerId, storeId: booking.storeId, newBookingId, remaining: expected.people - move.people };
}
