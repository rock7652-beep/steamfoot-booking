import "server-only";
import { prisma } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { addTaiwanDuration, dayRange, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { getBookingDateTime, NO_SHOW_MAKEUP_VALID_DAYS } from "@/lib/booking-constants";
import { AI_BUTLER_LATE_CANCEL_POLICIES, type AiButlerSettings } from "@/lib/ai-butler-settings";
import type { AiDialogueTool } from "./brand-ai-provider";
import { executeSteamCancel, executeSteamNoShow, STEAM_CUSTOMER_SELF_CANCEL_HOURS } from "./steam-booking-status";
import { notifyStoreManagerOnLine } from "./store-manager-line-notifications";

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
const CONFIRM_TTL_MS = 30 * 60_000;

/** A customer whose identity the channel already verified (e.g. a LINE user linked to this store). */
export type StoreAiCustomer = { customerId: string; userId: string | null; name: string };

/**
 * Short-lived, server-held state for one customer conversation. The caller
 * persists it between messages; the model never sees or sets it directly.
 */
export type StoreAiSession = {
  turn: number;
  /** The exact booking details shown in the preview; any change requires a new confirmation. */
  pending?: { bookingId: string; action: BookingChangeAction; date: string; time: string; people: number; turn: number; at: number };
  /** The previewed new booking or reschedule; confirmed only in a later message with identical details. */
  pendingBooking?: { kind: "CREATE" | "RESCHEDULE"; bookingId?: string; date: string; time: string; people: number; turn: number; at: number };
};

type BookingChangeAction = "CANCEL" | "NO_SHOW_MAKEUP" | "NO_SHOW" | "NOTIFY_MANAGER";
const ACTION_TEXT: Record<BookingChangeAction, string> = {
  CANCEL: "取消預約，不扣堂",
  NO_SHOW_MAKEUP: `依門市規則記為未到並扣堂，發放 ${NO_SHOW_MAKEUP_VALID_DAYS} 天補課券`,
  NO_SHOW: "依門市規則記為未到並扣堂，不發補課券",
  NOTIFY_MANAGER: "通知店長決定，AI 不變更預約",
};

/** The store's own rules decide the action; the model only reports the customer's request. */
export function decideBookingChange(
  booking: { bookingDate: Date; slotTime: string },
  settings: Pick<AiButlerSettings, "capabilities" | "lateCancelPolicy">,
  now = Date.now(),
): { action: BookingChangeAction; hoursUntil: number; withinSelfCancel: boolean } {
  const hoursUntil = (getBookingDateTime(booking.bookingDate, booking.slotTime).getTime() - now) / 3_600_000;
  const withinSelfCancel = hoursUntil >= STEAM_CUSTOMER_SELF_CANCEL_HOURS;
  if (withinSelfCancel) return { action: settings.capabilities.cancel_booking ? "CANCEL" : "NOTIFY_MANAGER", hoursUntil, withinSelfCancel };
  const allowed = settings.capabilities.no_show_makeup;
  const action = !allowed ? "NOTIFY_MANAGER"
    : settings.lateCancelPolicy === "DEDUCT_WITH_MAKEUP" ? "NO_SHOW_MAKEUP"
    : settings.lateCancelPolicy === "DEDUCT_ONLY" ? "NO_SHOW" : "NOTIFY_MANAGER";
  return { action, hoursUntil, withinSelfCancel };
}

async function ownedBooking(storeId: string, customerId: string, bookingId: unknown, database: typeof prisma) {
  if (typeof bookingId !== "string" || bookingId.length > 64) return null;
  return database.booking.findFirst({
    where: { id: bookingId, storeId, customerId },
    select: { id: true, bookingDate: true, slotTime: true, people: true, isMakeup: true, bookingStatus: true },
  });
}

/**
 * Tools for a verified customer of this store. Every query is bound to the
 * server-resolved storeId and customerId; store work reuses the existing
 * steamfoot cancel / no-show services and is idempotent via their row locks.
 */
export function storeAiCustomerTools(input: {
  storeId: string; storeSlug: string; settings: AiButlerSettings; customer: StoreAiCustomer; session: StoreAiSession;
  database?: typeof prisma; notify?: typeof notifyStoreManagerOnLine; now?: () => number;
}): AiDialogueTool[] {
  const { storeId, storeSlug, settings, customer, session, database = prisma, notify = notifyStoreManagerOnLine, now = Date.now } = input;
  const tools: AiDialogueTool[] = [];
  const caps = settings.capabilities;

  if (caps.own_bookings) {
    tools.push({
      name: "get_my_bookings",
      description: "查詢這位已驗證會員在本門市接下來的預約（今天起 60 天內、尚未完成的）。",
      parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
      sourceId: "tool-my-bookings",
      run: async () => {
        const today = toLocalDateStr();
        const rows = await database.booking.findMany({
          where: { storeId, customerId: customer.customerId, bookingStatus: { in: ["PENDING", "CONFIRMED"] },
            bookingDate: { gte: parseTaiwanDateToDbDate(today), lte: parseTaiwanDateToDbDate(addTaiwanDuration(today, 60, "DAY")) } },
          orderBy: [{ bookingDate: "asc" }, { slotTime: "asc" }], take: 10,
          select: { id: true, bookingDate: true, slotTime: true, people: true, isMakeup: true },
        });
        return { text: JSON.stringify({ customer: customer.name, bookings: rows.map((b) => {
          const date = b.bookingDate.toISOString().slice(0, 10);
          const decision = decideBookingChange(b, settings, now());
          return { bookingId: b.id, date, weekday: `週${WEEKDAYS[b.bookingDate.getUTCDay()]}`, time: b.slotTime, people: b.people,
            makeupBooking: b.isMakeup, hoursUntilStart: Math.round(decision.hoursUntil * 10) / 10,
            selfCancelAllowed: decision.withinSelfCancel };
        }), selfCancelRule: `開始前 ${STEAM_CUSTOMER_SELF_CANCEL_HOURS} 小時以上可取消且不扣堂` }) };
      },
    });
  }

  if (caps.own_entitlements) {
    tools.push({
      name: "get_my_entitlements",
      description: "查詢這位已驗證會員在本門市的有效方案、剩餘堂數與可用補課券。",
      parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
      sourceId: "tool-my-entitlements",
      run: async () => {
        const today = dayRange(toLocalDateStr()).start;
        const [wallets, credits] = await Promise.all([
          database.customerPlanWallet.findMany({
            // Stored status can lag expiry maintenance: also require a valid expiry date.
            where: { storeId, customerId: customer.customerId, status: "ACTIVE", remainingSessions: { gt: 0 },
              OR: [{ expiryDate: null }, { expiryDate: { gte: parseTaiwanDateToDbDate(toLocalDateStr()) } }] },
            select: { remainingSessions: true, totalSessions: true, expiryDate: true, plan: { select: { name: true } } },
            orderBy: { expiryDate: "asc" }, take: 10,
          }),
          database.makeupCredit.findMany({
            where: { storeId, customerId: customer.customerId, isUsed: false, OR: [{ expiredAt: null }, { expiredAt: { gte: today } }] },
            select: { expiredAt: true }, orderBy: { expiredAt: "asc" }, take: 20,
          }),
        ]);
        return { text: JSON.stringify({
          plans: wallets.map((w) => ({ plan: w.plan.name, remainingSessions: w.remainingSessions, totalSessions: w.totalSessions,
            expiryDate: w.expiryDate ? w.expiryDate.toISOString().slice(0, 10) : "無期限" })),
          makeupCredits: { count: credits.length, earliestExpiry: credits[0]?.expiredAt ? toLocalDateStr(credits[0].expiredAt) : null },
        }) };
      },
    });
  }

  if (caps.own_bookings) {
    tools.push({
      name: "report_cannot_attend",
      description: "顧客表示某筆預約無法前來時使用。confirm=false 先取得門市規則下的處理方式並告知顧客；顧客在之後的訊息明確確認後，再以 confirm=true 執行。",
      parameters: {
        type: "object", additionalProperties: false,
        properties: { bookingId: { type: "string" }, confirm: { type: "boolean" } },
        required: ["bookingId", "confirm"],
      },
      sourceId: "tool-booking-change",
      run: async (args) => {
        const { bookingId, confirm } = (args ?? {}) as { bookingId?: unknown; confirm?: unknown };
        const booking = await ownedBooking(storeId, customer.customerId, bookingId, database);
        if (!booking) return { text: JSON.stringify({ executed: false, error: "BOOKING_NOT_FOUND" }) };
        const date = booking.bookingDate.toISOString().slice(0, 10);
        if (booking.bookingStatus !== "PENDING" && booking.bookingStatus !== "CONFIRMED") {
          // Completed earlier by the AI: only re-send its notification (same event key, so a
          // sent one is never duplicated and a failed one is retried). Never repeat the store work.
          const done = await database.auditLog.findFirst({
            where: { storeId, targetType: "Booking", targetId: booking.id, action: { in: ["AUTO_AI_CANCEL", "AUTO_AI_NO_SHOW"] } },
            orderBy: { createdAt: "desc" }, select: { action: true, afterJson: true },
          });
          if (done) {
            const makeup = (done.afterJson as { makeupGranted?: boolean } | null)?.makeupGranted === true;
            const action: BookingChangeAction = done.action === "AUTO_AI_CANCEL" ? "CANCEL" : makeup ? "NO_SHOW_MAKEUP" : "NO_SHOW";
            await notify({ type: "AI_BUTLER_BOOKING_CHANGE", eventKey: `ai-booking:${booking.id}:${action}`, storeId, storeSlug, bookingId: booking.id,
              customerName: customer.name, bookingDate: date, slotTime: booking.slotTime, reason: "顧客表示臨時無法前來",
              outcome: ACTION_TEXT[action], needsManager: false }).catch(() => undefined);
          }
          return { text: JSON.stringify({ executed: false, error: "ALREADY_PROCESSED", status: booking.bookingStatus }) };
        }
        const decision = decideBookingChange(booking, settings, now());
        const facts = { bookingId: booking.id, date, time: booking.slotTime, action: decision.action, outcome: ACTION_TEXT[decision.action],
          makeupBooking: booking.isMakeup, ...(booking.isMakeup && decision.action === "NO_SHOW_MAKEUP" ? { note: "補課預約未到不會再發放補課券" } : {}) };

        const pending = session.pending;
        const confirmable = confirm === true && pending?.bookingId === booking.id && pending.action === decision.action
          && pending.date === date && pending.time === booking.slotTime && pending.people === booking.people
          && pending.turn < session.turn && now() - pending.at <= CONFIRM_TTL_MS;
        if (!confirmable) {
          session.pending = { bookingId: booking.id, action: decision.action, date, time: booking.slotTime, people: booking.people, turn: session.turn, at: now() };
          return { text: JSON.stringify({ executed: false, needsCustomerConfirmation: true, ...facts }) };
        }
        session.pending = undefined;

        let action = decision.action;
        // Store work needs an audited actor: the verified customer's own login.
        if (action !== "NOTIFY_MANAGER" && !customer.userId) action = "NOTIFY_MANAGER";
        let outcome = ACTION_TEXT[action];
        try {
          if (action === "CANCEL")
            await executeSteamCancel(booking.id, "AI 數位管家：顧客表示無法前來", {
              actorUserId: customer.userId!, assertStore: (id) => { if (id !== storeId) throw new AppError("FORBIDDEN", "門市不符"); },
              auditAction: "AUTO_AI_CANCEL", auditSummary: "AI 數位管家代顧客取消預約" });
          else if (action === "NO_SHOW_MAKEUP" || action === "NO_SHOW")
            await executeSteamNoShow(booking.id, action === "NO_SHOW_MAKEUP" ? "DEDUCTED_WITH_MAKEUP" : "DEDUCTED", {
              actorUserId: customer.userId!, revenueStaffFallback: null,
              assertStore: (id) => { if (id !== storeId) throw new AppError("FORBIDDEN", "門市不符"); },
              auditAction: "AUTO_AI_NO_SHOW", auditSummary: action === "NO_SHOW_MAKEUP" ? "AI 數位管家代顧客記未到並發補課券" : "AI 數位管家代顧客記未到" });
        } catch (error) {
          if (error instanceof AppError && error.code === "CONFLICT")
            return { text: JSON.stringify({ executed: false, error: "ALREADY_PROCESSED", ...facts }) };
          // Any rule refusal or failure goes to the manager; nothing is half-done.
          action = "NOTIFY_MANAGER";
          outcome = `${ACTION_TEXT.NOTIFY_MANAGER}（自動處理未完成：${error instanceof AppError ? error.message : "系統錯誤"}）`;
        }
        // Store work is committed; notification failure never repeats it.
        const notified = await notify({
          type: "AI_BUTLER_BOOKING_CHANGE", eventKey: `ai-booking:${booking.id}:${action}`, storeId, storeSlug, bookingId: booking.id,
          customerName: customer.name, bookingDate: date, slotTime: booking.slotTime, reason: "顧客表示臨時無法前來",
          outcome, needsManager: action === "NOTIFY_MANAGER",
        }).catch(() => ({ status: "failed" as const }));
        return { text: JSON.stringify({
          executed: action !== "NOTIFY_MANAGER", ...facts, action, outcome,
          managerNotified: notified.status === "sent",
        }) };
      },
    });
  }
  return tools;
}

export function describeLateCancelPolicy(policy: AiButlerSettings["lateCancelPolicy"]) {
  return AI_BUTLER_LATE_CANCEL_POLICIES.find((p) => p.key === policy)?.label ?? policy;
}
