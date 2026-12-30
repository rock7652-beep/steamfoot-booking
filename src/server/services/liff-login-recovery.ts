import "server-only";
import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { normalizePhone } from "@/lib/normalize";
import { AppError } from "@/lib/errors";
import { sha256 } from "./line-rebind";
import { LIFF_LOGIN_FIRST_CAPTURE_REASON, LIFF_LOGIN_REBIND_REASON } from "./liff-login-rebind";
import { assertStoreLiffContext, resolveStoreLiffContext } from "./store-liff-context";
import type { InventoryContext } from "./inventory";
import { getStoreIndustryModule } from "@/lib/industry-module-server";
import { closeLoginReviewReminder, loginRequestKey } from "./liff-login-review-reminder";

const TTL = 24 * 60 * 60_000;
const PREFIX = "login:";
export const isLoginRecovery = (request: { channelKey: string }) => request.channelKey.startsWith(PREFIX);

/** Internal only: onboarding has verified this subject against this store's
 * channel. A phone selects a candidate, never authorizes ownership. Persist a
 * namespaced fingerprint, not a raw subject/token. Login and OA requests use
 * separate keys in the existing confirmation queue, so neither overwrites the
 * other's evidence. Staff approval still requires a fresh request/code. */
export async function requestLiffLoginRecovery(input: {
  storeId: string; channelId: string; lineUserId: string; phone: string;
  /** Notify only for the exact unexpired code already shown; never renew from a stale button. */
  existingVerificationCode?: string;
}): Promise<{ status: "pending"; verificationCode: string; inPersonOption?: true } | { status: "review" | "unavailable" }> {
  const phone = normalizePhone(input.phone);
  if (!/^09\d{8}$/.test(phone)) return { status: "review" };
  const fingerprint = sha256(JSON.stringify([input.storeId, "line", input.lineUserId]));
  try {
    return await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id"=${input.storeId} FOR UPDATE`;
      const rows = await tx.customer.findMany({
        where: { storeId: input.storeId, phone, mergedIntoCustomerId: null },
        include: { identityLinks: true }, take: 2,
      });
      if (rows.length !== 1) return { status: "review" as const };
      const customer = rows[0];
      const owners = new Set([...(customer.userId ? [customer.userId] : []), ...customer.identityLinks.map(l => l.userId)]);
      if (owners.size > 1) return { status: "review" as const };
      const account = await tx.account.findUnique({
        where: { provider_providerAccountId: { provider: "line", providerAccountId: input.lineUserId } },
        select: { userId: true },
      });
      if (account && !owners.has(account.userId)) return { status: "review" as const };
      const otherLink = await tx.customerIdentityLink.findFirst({
        where: { provider: "line", providerAccountId: input.lineUserId,
          OR: [{ userId: { notIn: [...owners] } }, { storeId: input.storeId, customerId: { not: customer.id } }] },
        select: { id: true },
      });
      if (otherLink) return { status: "review" as const };
      const key = { storeId: input.storeId, lineUserId: PREFIX + fingerprint };
      const previous = await tx.storeMemberConnection.findUnique({ where: { storeId_lineUserId: key } });
      const now = new Date();
      const samePending = previous?.status === "PENDING" && previous.expiresAt > now &&
        previous.customerId === customer.id && previous.phone === phone && previous.channelKey === PREFIX + input.channelId;
      if (input.existingVerificationCode !== undefined && (!samePending ||
          previous?.verificationCode !== input.existingVerificationCode)) return { status: "unavailable" as const };
      if (previous?.status === "PENDING" && previous.expiresAt > now && !samePending) return { status: "review" as const };
      // An already-authorized fresh attempt is consumed by onboarding before
      // this function. A new submission after expiry gets a NEW confirmation.
      const data = { customerId: customer.id, phone, identityProvider: "line",
        channelKey: PREFIX + input.channelId, status: "PENDING", centralUserId: null,
        verificationCode: samePending ? previous.verificationCode : randomBytes(3).toString("hex").toUpperCase(),
        expiresAt: samePending ? previous.expiresAt : new Date(now.getTime() + TTL),
        confirmedAt: null, confirmedByUserId: null };
      await tx.storeMemberConnection.upsert({ where: { storeId_lineUserId: key }, create: { ...key, ...data }, update: data });
      // The store still sees the pending code in customer details. Only defer the
      // separate manager alert for an unclaimed first login with no competing claim.
      const unclaimed = !owners.size && !customer.identityLinks.length && !customer.lineUserId &&
        customer.lineLinkStatus === "UNLINKED" && !customer.lineLinkSource &&
        !customer.googleId && !customer.lineBindingCode && !account;
      const inPersonOption = unclaimed &&
        !await tx.user.findUnique({ where: { phone_role: { phone, role: "CUSTOMER" } }, select: { id: true } }) &&
        !await tx.customer.findFirst({ where: { storeId: input.storeId, id: { not: customer.id },
          mergedIntoCustomerId: null, OR: [{ contactPhone: phone }, { lineUserId: input.lineUserId }],
        }, select: { id: true } }) &&
        !await tx.storeMemberConnection.findFirst({ where: {
          storeId: input.storeId, customerId: customer.id, lineUserId: { not: key.lineUserId },
          status: "PENDING", expiresAt: { gt: now },
        }, select: { id: true } }) &&
        !await tx.lineRebindRequest.findFirst({ where: {
          storeId: input.storeId, customerId: customer.id, status: { in: ["PENDING_CAPTURE", "CANDIDATE_CAPTURED"] },
          OR: [{ untilUsed: true }, { expiresAt: { gt: now } }],
        }, select: { id: true } });
      return { status: "pending" as const, verificationCode: data.verificationCode,
        ...(inPersonOption ? { inPersonOption: true as const } : {}) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch { return { status: "unavailable" }; }
}

/** Staff approval grants one fresh, exact Login capture; it does not mark a
 * notification as linked or mint a session. Rechecks permission, channel,
 * phone, owner snapshot and active grants inside the transaction. */
export async function approveLiffLoginRecovery(
  ctx: Pick<InventoryContext, "user" | "storeId">, requestId: string, customerId: string, verificationCode: string,
) {
  const { inventoryTransactionAccess } = await import("./inventory");
  const industry = await getStoreIndustryModule(ctx.storeId);
  if (industry !== "steamfoot" && industry !== "course") throw new AppError("FORBIDDEN", "本模組不支援此登入核對流程");
  const store = await prisma.store.findUnique({ where: { id: ctx.storeId }, select: { slug: true } });
  if (!store) throw new AppError("NOT_FOUND", "找不到門市");
  const context = await resolveStoreLiffContext(store.slug);
  // Independent providers retain their own membership rules. Legacy course
  // stores must explicitly match the configured central Login audience.
  if (context.config || context.identityProvider !== "line") throw new AppError("CONFLICT", "請使用本店的會員身分確認流程");
  if (industry === "course") await assertStoreLiffContext({ id: ctx.storeId, slug: store.slug }, context);
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id"=${ctx.storeId} FOR UPDATE`;
    const access = await inventoryTransactionAccess(tx, ctx);
    if (!access("customer.update")) throw new AppError("FORBIDDEN", "沒有確認顧客資料的權限");
    const request = await tx.storeMemberConnection.findFirst({ where: { id: requestId, storeId: ctx.storeId, customerId } });
    if (!request || !isLoginRecovery(request) || request.identityProvider !== "line" ||
        !/^login:[a-f0-9]{64}$/.test(request.lineUserId) || request.channelKey !== PREFIX + context.channelId ||
        !/^[A-F0-9]{6}$/.test(verificationCode) || request.verificationCode !== verificationCode) {
      throw new AppError("CONFLICT", "登入申請或 LINE 設定已變更，請顧客重新操作");
    }
    const now = new Date();
    if (request.status === "APPROVED") throw new AppError("CONFLICT", "此申請已確認，請重新讀取目前登入狀態");
    if (request.status !== "PENDING" || request.expiresAt <= now) throw new AppError("CONFLICT", "申請已逾時，請顧客重新進入會員專區並提交資料");
    const customers = await tx.customer.findMany({ where: { storeId: ctx.storeId, phone: request.phone, mergedIntoCustomerId: null }, include: { identityLinks: true }, take: 2 });
    if (customers.length !== 1 || customers[0].id !== customerId) throw new AppError("CONFLICT", "顧客電話或資料已變更，請重新核對");
    const customer = customers[0];
    const owners = new Set([...(customer.userId ? [customer.userId] : []), ...customer.identityLinks.map(l => l.userId)]);
    if (owners.size > 1) throw new AppError("CONFLICT", "顧客有多筆帳號連結，需先確認身分");
    let userId = [...owners][0];
    if (!userId) {
      const phoneOwner = await tx.user.findUnique({ where: { phone_role: { phone: request.phone, role: "CUSTOMER" } }, select: { id: true } });
      if (phoneOwner) throw new AppError("CONFLICT", "手機已有其他會員帳號，需先確認歸屬");
      userId = (await tx.user.create({ data: { name: customer.name, phone: request.phone, role: "CUSTOMER", status: "ACTIVE" }, select: { id: true } })).id;
      await tx.customer.update({ where: { id: customerId }, data: { userId } });
    } else {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { role: true, status: true } });
      if (!user || user.role !== "CUSTOMER" || user.status !== "ACTIVE") throw new AppError("CONFLICT", "會員帳號需確認");
    }
    const links = await tx.customerIdentityLink.findMany({ where: { customerId, storeId: ctx.storeId, provider: "line" }, select: { providerAccountId: true, lineUserId: true, userId: true }, take: 2 });
    // Earlier scoped recoveries preserve global credentials for other stores.
    // The store link selects the current credential; other credentials owned
    // by the same member are not ambiguity in this store's recovery.
    const accounts = await tx.account.findMany({ where: { userId, provider: "line",
      ...(links[0] ? { providerAccountId: links[0].providerAccountId } : {}) }, select: { providerAccountId: true }, take: 2 });
    const old = links[0]?.providerAccountId ?? accounts[0]?.providerAccountId ?? null;
    if (links.length > 1 || accounts.length > 1 || (links.length &&
        (links[0].userId !== userId || links[0].lineUserId !== old || accounts[0]?.providerAccountId !== old))) {
      throw new AppError("CONFLICT", "原登入資料不一致，需先確認身分");
    }
    await tx.lineRebindRequest.updateMany({ where: { storeId: ctx.storeId, customerId,
      status: { in: ["PENDING_CAPTURE", "CANDIDATE_CAPTURED"] }, untilUsed: false, expiresAt: { lte: now } }, data: { status: "EXPIRED", expiredAt: now } });
    const reason = (old ? LIFF_LOGIN_REBIND_REASON : LIFF_LOGIN_FIRST_CAPTURE_REASON) + ":verified:" + request.lineUserId.slice(PREFIX.length);
    const active = await tx.lineRebindRequest.findFirst({ where: { storeId: ctx.storeId, customerId,
      status: { in: ["PENDING_CAPTURE", "CANDIDATE_CAPTURED"] }, OR: [{ expiresAt: { gt: now } }, { untilUsed: true }] } });
    if (active && (active.status !== "PENDING_CAPTURE" || active.consumedAt || active.reason !== reason || active.phoneHash !== sha256(request.phone) || active.oldUserIdHash !== (old ? sha256(old) : null))) {
      throw new AppError("CONFLICT", "已有其他身分恢復申請，請先處理原申請");
    }
    const grant = active ? await tx.lineRebindRequest.update({ where: { id: active.id }, data: { untilUsed: true } }) : await tx.lineRebindRequest.create({ data: { storeId: ctx.storeId, customerId,
      createdByUserId: ctx.user.id, reason, phoneHash: sha256(request.phone), oldUserIdHash: old ? sha256(old) : null,
      status: "PENDING_CAPTURE", untilUsed: true, expiresAt: now } });
    await tx.storeMemberConnection.update({ where: { id: request.id }, data: { status: "APPROVED", centralUserId: userId, confirmedAt: now, confirmedByUserId: ctx.user.id } });
    // The store's 「會員專區登入待核對」 item is done once staff confirm.
    const staff = await tx.user.findUnique({ where: { id: ctx.user.id }, select: { name: true } });
    await closeLoginReviewReminder(tx, { storeId: ctx.storeId, customerId, by: staff?.name || "門市人員", byUserId: ctx.user.id,
      settledRequestKey: request.lineUserId });
    await tx.auditLog.create({ data: { actorUserId: ctx.user.id, storeId: ctx.storeId,
      targetType: "LineRebindRequest", targetId: grant.id, action: "AUTHORIZE_VERIFIED_LIFF_LOGIN_RECOVERY",
      afterJson: { customerId, confirmationRequestId: request.id, untilUsed: true, messagingIdentityPreserved: true } } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

/** Exact verified Login subject whose request staff already approved completes
 * on the next open, without asking the member to fill the form again. The
 * phone comes from the approved request, never from the browser, and the
 * one-time grant stays pinned to this subject's fingerprint. */
export async function completeApprovedLiffLoginRecovery(storeId: string, lineUserId: string, channelId: string,
  /** Marker when the Login channel is the store's own Provider (see storeProviderAccountScope). */
  accountScope: string | null = null): Promise<boolean> {
  const fingerprint = sha256(JSON.stringify([storeId, "line", lineUserId]));
  const request = await prisma.storeMemberConnection.findUnique({ where: { storeId_lineUserId: { storeId, lineUserId: PREFIX + fingerprint } },
    select: { status: true, phone: true, channelKey: true, customerId: true } });
  // Same Login channel the request came from, approved by staff, and a still
  // unused grant pinned to exactly this subject. An old approval whose grant
  // was used, or an unpinned grant issued for someone else, never completes.
  if (!request || request.status !== "APPROVED" || !isLoginRecovery(request) ||
      request.channelKey !== PREFIX + channelId || !request.customerId) return false;
  const pinned = await prisma.lineRebindRequest.findFirst({ where: { storeId, customerId: request.customerId,
    status: "PENDING_CAPTURE", consumedAt: null, untilUsed: true, reason: { endsWith: ":verified:" + fingerprint } }, select: { id: true } });
  if (!pinned) return false;
  const { completeAuthorizedFirstStoreLogin } = await import("./store-member-connection");
  return completeAuthorizedFirstStoreLogin({ storeId, phone: request.phone, candidateLineUserId: lineUserId,
    accountScope });
}

/** Called only after a real LIFF session has been minted for this exact subject.
 * No authorization is granted here. Re-resolve the same membership under the
 * store lock, and retire only this request, not another LINE's claim or grant.
 */
export async function settleVerifiedLiffLoginRequest(input: {
  storeId: string; channelId: string; lineUserId: string; customerId: string; userId: string;
}): Promise<void> {
  try {
    const key = loginRequestKey(input.storeId, input.lineUserId);
    const where = { storeId: input.storeId, lineUserId: key, channelKey: PREFIX + input.channelId,
      customerId: input.customerId, identityProvider: "line", status: "PENDING" };
    // Normal repeat logins have no pending confirmation; no writing transaction.
    if (!await prisma.storeMemberConnection.findFirst({ where, select: { id: true } })) return;
    if (await getStoreIndustryModule(input.storeId) !== "steamfoot") return;
    const { resolveVerifiedLineCustomer } = await import("./verified-line-customer");
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id"=${input.storeId} FOR UPDATE`;
      const pending = await tx.storeMemberConnection.findFirst({ where, select: { id: true } });
      if (!pending) return;
      const member = await resolveVerifiedLineCustomer(input.storeId, input.lineUserId,
        { identityProvider: "line", database: tx });
      if (!member || member.id !== input.customerId || member.userId !== input.userId) return;
      // Do not fabricate staff approval or alter the original verification code.
      const settled = await tx.storeMemberConnection.updateMany({ where: { ...where, id: pending.id },
        data: { status: "RESOLVED" } });
      if (settled.count !== 1) return;
      await closeLoginReviewReminder(tx, { storeId: input.storeId, customerId: input.customerId,
        by: "系統（已驗證登入）", settledRequestKey: key });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch {
    // Cleanup must never turn a valid, newly minted session into a login error.
    console.error(JSON.stringify({ event: "liff_login_review_settlement_failed", storeId: input.storeId }));
  }
}
