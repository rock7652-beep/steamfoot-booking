import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { addTaiwanDuration, dayRange, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { getBookingDateTime, NO_SHOW_MAKEUP_VALID_DAYS } from "@/lib/booking-constants";
import { AI_BUTLER_LATE_CANCEL_POLICIES, type AiButlerSettings } from "@/lib/ai-butler-settings";
import type { AiDialogueTool } from "./brand-ai-provider";
import { executeSteamCancel, executeSteamNoShow, STEAM_CUSTOMER_SELF_CANCEL_HOURS } from "./steam-booking-status";
import { notifyStoreManagerOnLine } from "./store-manager-line-notifications";
import { revalidateBookingMutation, withBookingRouteMutation } from "@/lib/booking-route-mutation";
import { recordDigitalManagerNotice } from "./digital-manager-notices";
import { recordOperationAudit } from "./operation-audit";
import { CUSTOMER_RESCHEDULE_LIMIT } from "@/lib/booking-constants";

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
  pendingBooking?: { kind: "CREATE" | "RESCHEDULE" | "PEOPLE"; bookingId?: string; date: string; time: string; people: number; from?: number; turn: number; at: number };
  /** A preference the AI proposed to remember (D); saved only when the member agrees in a later message. */
  pendingMemory?: { key: string; value: string; turn: number; at: number };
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
 * Something the manager has to decide. Same channel as any request for a person: the
 * store's pending "真人客服" item in the back-office reminder center plus the existing
 * support notification (the store's own "要求真人客服" preference). Completed AI work is
 * not pushed: the reminder center already records every booking change, with audit.
 */
export async function askStoreManager(request: {
  storeId: string; storeSlug: string; eventKey: string; bookingId: string; customerName: string; bookingDate: string; slotTime: string;
  reason: string; outcome: string; database?: typeof prisma; notify?: typeof notifyStoreManagerOnLine;
  /** The verified customer the AI acted for: the request summary is kept in the existing audit log. */
  actorUserId?: string | null;
  /** Notification title, people on the booking and the manager's next step. */
  title?: string; people?: number; nextStep?: string;
}) {
  let input = request;
  const { database = prisma, notify = notifyStoreManagerOnLine } = input;
  // One identity per occurrence: a retry while the request is still pending reuses it (no duplicate);
  // the same request again after it was closed is a new occurrence.
  const latest = await database.$queryRaw<{ eventKey: string; handledAt: Date | null; n: number }[]>`
    SELECT "eventKey","handledAt",(count(*) OVER ())::int AS n FROM public."DigitalManagerNotice"
    WHERE "storeId"=${input.storeId} AND ("eventKey"=${input.eventKey} OR "eventKey" LIKE ${`${input.eventKey}:r%`})
    ORDER BY "createdAt" DESC LIMIT 1`.catch(() => []);
  const eventKey = !latest[0] ? input.eventKey : latest[0].handledAt ? `${input.eventKey}:r${latest[0].n + 1}` : latest[0].eventKey;
  input = { ...input, eventKey };
  // The request itself, readable in the back office even if the LINE notice is off or fails.
  if (input.actorUserId) await recordOperationAudit({ actorUserId: input.actorUserId, storeId: input.storeId, module: "STEAM", targetType: "Booking",
    targetId: input.bookingId, action: "AUTO_AI_MANAGER_REQUEST", summary: `${input.reason}（${input.outcome}）`.slice(0, 200),
    after: { eventKey: input.eventKey } }, database).catch(() => undefined);
  // The pending back-office item; if it cannot be written, the manager is still notified.
  await recordDigitalManagerNotice(database, { storeId: input.storeId, eventKey: input.eventKey, eventType: "HUMAN_SUPPORT_REQUESTED", targetId: input.bookingId })
    .catch((error) => console.error("[StoreAi] manager notice not recorded", { storeId: input.storeId, error: error instanceof Error ? error.message : "unknown" }));
  const sent = await notify({ type: "AI_BUTLER_BOOKING_CHANGE", eventKey: input.eventKey, storeId: input.storeId, storeSlug: input.storeSlug,
    bookingId: input.bookingId, customerName: input.customerName, bookingDate: input.bookingDate, slotTime: input.slotTime,
    reason: input.reason, outcome: input.outcome, needsManager: true,
    ...(input.title ? { title: input.title } : {}), ...(input.people ? { people: input.people } : {}), ...(input.nextStep ? { nextStep: input.nextStep } : {}),
  }).catch(() => ({ status: "failed" as const }));
  return sent.status === "sent";
}

/** The customer changed this booking themselves: earlier requests to the manager about it no longer apply. */
export async function closeStoreManagerRequests(storeId: string, bookingId: string, database = prisma) {
  await database.$executeRaw`UPDATE public."DigitalManagerNotice"
    SET "handledAt"=now(),"handledById"='system',"handledByName"='AI 數位管家',revision=revision+1,"updatedAt"=now()
    WHERE "storeId"=${storeId} AND "targetId"=${bookingId} AND "eventType"='HUMAN_SUPPORT_REQUESTED'
      AND "eventKey" LIKE 'ai-%' AND "handledAt" IS NULL`.catch(() => undefined);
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
  // Booking changes need a booking id from the lookup: offered after it ran this turn (AI Core Framework §3).
  const afterBookingLookup = caps.own_bookings ? { requires: "get_my_bookings" } : {};

  if (caps.own_bookings) {
    tools.push({
      name: "get_my_bookings",
      description: "查詢這位已驗證會員在本門市接下來的預約（今天起 60 天內、尚未完成的）。要改期、取消、調整人數、告知無法前來或轉達預約異動時先呼叫；查詢後才提供這些工具。",
      parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
      sourceId: "tool-my-bookings",
      kind: "query",
      run: async () => {
        const today = toLocalDateStr();
        const rows = await database.booking.findMany({
          where: { storeId, customerId: customer.customerId, bookingStatus: { in: ["PENDING", "CONFIRMED"] },
            bookingDate: { gte: parseTaiwanDateToDbDate(today), lte: parseTaiwanDateToDbDate(addTaiwanDuration(today, 60, "DAY")) } },
          orderBy: [{ bookingDate: "asc" }, { slotTime: "asc" }], take: 10,
          select: { id: true, bookingDate: true, slotTime: true, people: true, isMakeup: true, customerRescheduleCount: true },
        });
        return { text: JSON.stringify({ customer: customer.name, bookings: rows.map((b) => {
          const date = b.bookingDate.toISOString().slice(0, 10);
          const decision = decideBookingChange(b, settings, now());
          return { bookingId: b.id, date, weekday: `週${WEEKDAYS[b.bookingDate.getUTCDay()]}`, time: b.slotTime, people: b.people,
            makeupBooking: b.isMakeup, hoursUntilStart: Math.round(decision.hoursUntil * 10) / 10,
            selfCancelAllowed: decision.withinSelfCancel,
            // The customer's own reschedule allowance (a partial move counts as one).
            customerRescheduleAvailable: b.customerRescheduleCount < CUSTOMER_RESCHEDULE_LIMIT };
        }), rescheduleRule: `每筆預約可自行改期 ${CUSTOMER_RESCHEDULE_LIMIT} 次（含部分同行者改時段），之後由門市協助`, selfCancelRule: `開始前 ${STEAM_CUSTOMER_SELF_CANCEL_HOURS} 小時以上可取消且不扣堂` }) };
      },
    });
  }

  if (caps.own_entitlements) {
    tools.push({
      name: "get_my_entitlements",
      description: "查詢這位已驗證會員在本門市的有效方案、剩餘堂數與可用補課券。",
      parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
      sourceId: "tool-my-entitlements",
      kind: "query",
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
      ...afterBookingLookup,
      description: "顧客表示某筆預約無法前來或要取消時使用，處理方式依門市規則決定。people 為無法前來的人數（全部無法前來時填原預約人數）。需求明確時 confirm=true：免費取消或通知店長會直接執行；若會扣堂或發券，系統回報 needsCustomerConfirmation，告知顧客處理方式，顧客確認後再以 confirm=true 執行。只有部分同行者無法前來時，開始前 12 小時內會交由店長處理。confirm=false 只查詢處理方式。",
      parameters: {
        type: "object", additionalProperties: false,
        properties: { bookingId: { type: "string" }, people: { type: "integer", minimum: 1, maximum: 4, description: "無法前來的人數" },
          confirm: { type: "boolean", description: "顧客告知無法前來時為 true；只是詢問「如果……會怎樣」時為 false。轉達店長不需要顧客再確認；會扣堂或發券時系統會另外要求確認。" } },
        required: ["bookingId", "people", "confirm"],
      },
      sourceId: "tool-booking-change",
      run: async (args) => {
        const { bookingId, confirm, people: absent } = (args ?? {}) as { bookingId?: unknown; confirm?: unknown; people?: unknown };
        const booking = await ownedBooking(storeId, customer.customerId, bookingId, database);
        if (!booking) return { text: JSON.stringify({ executed: false, error: "BOOKING_NOT_FOUND" }) };
        const date = booking.bookingDate.toISOString().slice(0, 10);
        if (booking.bookingStatus !== "PENDING" && booking.bookingStatus !== "CONFIRMED") {
          // Already completed (by the AI or the store): never repeat the store work.
          return { text: JSON.stringify({ executed: false, error: "ALREADY_PROCESSED", status: booking.bookingStatus }) };
        }
        // A count larger than the booking is stale or wrong input: never turn it into a whole-booking cancel.
        if (absent !== undefined && !(typeof absent === "number" && Number.isInteger(absent) && absent > 0 && absent <= booking.people))
          return { text: JSON.stringify({ executed: false, error: "PEOPLE_EXCEEDS_BOOKING", bookingPeople: booking.people, absent }) };
        // Only some of the group: never treat it as the whole booking (the others keep theirs).
        if (typeof absent === "number" && Number.isInteger(absent) && absent > 0 && absent < booking.people) {
          const partial = { bookingId: booking.id, date, time: booking.slotTime, people: booking.people, absent, staying: booking.people - absent };
          if (decideBookingChange(booking, settings, now()).withinSelfCancel)
            return { text: JSON.stringify({ executed: false, error: "PARTIAL_USE_CHANGE_PEOPLE", ...partial,
              reason: "開始前 12 小時以上，部分同行者取消請用 change_booking_people 調整人數（免費釋放堂數）" }) };
          if (confirm !== true) return { text: JSON.stringify({ executed: false, preview: true, wouldNotifyManager: true, ...partial,
            reason: "開始前 12 小時內部分同行者無法前來，交由店長依門市規則處理，其他同行者維持原預約" }) };
          const managerNotified = await askStoreManager({ storeId, storeSlug, actorUserId: customer.userId, database, notify,
            eventKey: `ai-partial-absent:${booking.id}:${booking.people}-${absent}`, bookingId: booking.id, customerName: customer.name,
            bookingDate: date, slotTime: booking.slotTime, title: "顧客臨時取消（部分同行者）", people: booking.people,
            reason: `${absent} 位無法前來，其餘 ${booking.people - absent} 位維持`, outcome: "原預約維持不變，AI 未扣堂或發券",
            nextStep: "完成服務時填寫實到人數，依門市規則處理未到者" });
          return { text: JSON.stringify({ executed: false, bookingChanged: false, managerNotified, ...partial }) };
        }
        const decision = decideBookingChange(booking, settings, now());
        const facts = { bookingId: booking.id, date, time: booking.slotTime, action: decision.action, outcome: ACTION_TEXT[decision.action],
          makeupBooking: booking.isMakeup, ...(booking.isMakeup && decision.action === "NO_SHOW_MAKEUP" ? { note: "補課預約未到不會再發放補課券" } : {}) };

        const pending = session.pending;
        const confirmable = confirm === true && pending?.bookingId === booking.id && pending.action === decision.action
          && pending.date === date && pending.time === booking.slotTime && pending.people === booking.people
          && pending.turn < session.turn && now() - pending.at <= CONFIRM_TTL_MS;
        // Smart confirmation: a free cancellation or a notice to the manager runs directly when the
        // request is clear; deductions and makeup credits need the customer's confirmation first.
        const direct = confirm === true && (decision.action === "CANCEL" || decision.action === "NOTIFY_MANAGER");
        if (!confirmable && !direct) {
          // A re-preview of the same details keeps the earlier preview, so the customer's
          // confirmation in this message still counts (the model may preview again first).
          const same = pending?.bookingId === booking.id && pending.action === decision.action && pending.date === date
            && pending.time === booking.slotTime && pending.people === booking.people && now() - pending.at <= CONFIRM_TTL_MS;
          if (!same) session.pending = { bookingId: booking.id, action: decision.action, date, time: booking.slotTime, people: booking.people, turn: session.turn, at: now() };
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
          // LINE runs in a Route Handler: route-compatible invalidation keeps the back office current.
          if (action !== "NOTIFY_MANAGER")
            await withBookingRouteMutation(async () => revalidateBookingMutation(customer.customerId)).catch(() => undefined);
        } catch (error) {
          if (error instanceof AppError && error.code === "CONFLICT")
            return { text: JSON.stringify({ executed: false, error: "ALREADY_PROCESSED", ...facts }) };
          // Any rule refusal or failure goes to the manager; nothing is half-done.
          action = "NOTIFY_MANAGER";
          outcome = `${ACTION_TEXT.NOTIFY_MANAGER}（自動處理未完成：${error instanceof AppError ? error.message : "系統錯誤"}）`;
        }
        // Done: recorded by the reminder center and audit, no extra push; earlier requests about it close.
        if (action !== "NOTIFY_MANAGER") {
          await closeStoreManagerRequests(storeId, booking.id, database);
          return { text: JSON.stringify({ executed: true, ...facts, action, outcome }) };
        }
        const managerNotified = await askStoreManager({ storeId, storeSlug, actorUserId: customer.userId, eventKey: `ai-booking:${booking.id}:${action}`, bookingId: booking.id,
          customerName: customer.name, bookingDate: date, slotTime: booking.slotTime, reason: "顧客表示臨時無法前來", outcome, database, notify,
          title: "顧客臨時取消", people: booking.people, nextStep: "依門市規則處理這筆預約，或聯繫顧客" });
        return { text: JSON.stringify({ executed: false, ...facts, action, outcome, managerNotified }) };
      },
    });
  }
  // Changes the system does not let customers make themselves (people count, companions
  // split, partially cancelled or no-show, other requests): the manager decides. Nothing
  // about the booking changes; the same request is only sent once.
  if (caps.own_bookings) {
    tools.push({
      name: "request_booking_change",
      ...afterBookingLookup,
      description: "顧客想調整某筆預約，但沒有可直接執行的工具時使用（例如增減人數、同行者分開改期或取消、部分同行者未到）。把顧客的需求整理成一句話通知店長決定，不會變更預約；店長確認後由門市回覆顧客。",
      parameters: {
        type: "object", additionalProperties: false,
        properties: { bookingId: { type: "string" }, request: { type: "string", maxLength: 200, description: "顧客的需求摘要" } },
        required: ["bookingId", "request"],
      },
      sourceId: "tool-store-request",
      run: async (args) => {
        const { bookingId, request } = (args ?? {}) as { bookingId?: unknown; request?: unknown };
        const text = typeof request === "string" ? request.trim().slice(0, 200) : "";
        const booking = await ownedBooking(storeId, customer.customerId, bookingId, database);
        if (!booking || !text) return { text: JSON.stringify({ managerNotified: false, error: booking ? "EMPTY_REQUEST" : "BOOKING_NOT_FOUND" }) };
        if (booking.bookingStatus !== "PENDING" && booking.bookingStatus !== "CONFIRMED")
          return { text: JSON.stringify({ managerNotified: false, error: "BOOKING_NOT_ACTIVE", status: booking.bookingStatus }) };
        const date = booking.bookingDate.toISOString().slice(0, 10);
        const key = createHash("sha256").update(text).digest("hex").slice(0, 16);
        const managerNotified = await askStoreManager({ storeId, storeSlug, actorUserId: customer.userId, eventKey: `ai-request:${booking.id}:${key}`, bookingId: booking.id,
          customerName: customer.name, bookingDate: date, slotTime: booking.slotTime,
          reason: `顧客需求：${text}`, outcome: "原預約維持不變", database, notify,
          title: "顧客預約需求", people: booking.people, nextStep: "確認後回覆顧客" });
        return { text: JSON.stringify({ bookingId: booking.id, bookingChanged: false, managerNotified,
          note: "預約維持原狀，由門市確認後回覆" }) };
      },
    });
  }

  if (caps.late_arrival) {
    tools.push({
      name: "report_late_arrival",
      description: "顧客告知今天的預約會晚到時使用：通知門市預計晚到時間，不變更預約、不扣堂。bookingId 可留空，系統會使用顧客今天唯一的有效預約。",
      parameters: {
        type: "object", additionalProperties: false,
        properties: { bookingId: { type: "string", description: "今天的預約；不確定時留空字串" }, minutesLate: { type: "integer", minimum: 1, maximum: 180 } },
        required: ["bookingId", "minutesLate"],
      },
      sourceId: "tool-store-request",
      run: async (args) => {
        const { bookingId, minutesLate } = (args ?? {}) as { bookingId?: unknown; minutesLate?: unknown };
        // An unknown or empty id falls back to the customer's own single active booking today.
        let booking = await ownedBooking(storeId, customer.customerId, bookingId, database);
        if (!booking) {
          const today = await database.booking.findMany({ where: { storeId, customerId: customer.customerId, bookingStatus: { in: ["PENDING", "CONFIRMED"] },
            bookingDate: parseTaiwanDateToDbDate(toLocalDateStr()) }, take: 2,
            select: { id: true, bookingDate: true, slotTime: true, people: true, isMakeup: true, bookingStatus: true } });
          if (today.length === 1) booking = today[0];
          else return { text: JSON.stringify({ managerNotified: false, error: today.length ? "SEVERAL_BOOKINGS_TODAY" : "NO_BOOKING_TODAY",
            ...(today.length ? { bookings: today.map((b) => ({ bookingId: b.id, time: b.slotTime })) } : {}) }) };
        }
        const date = booking.bookingDate.toISOString().slice(0, 10);
        if (date !== toLocalDateStr() || (booking.bookingStatus !== "PENDING" && booking.bookingStatus !== "CONFIRMED"))
          return { text: JSON.stringify({ managerNotified: false, error: "NOT_TODAY_ACTIVE_BOOKING" }) };
        const minutes = typeof minutesLate === "number" && Number.isInteger(minutesLate) && minutesLate > 0 && minutesLate <= 180 ? minutesLate : null;
        const managerNotified = await askStoreManager({ storeId, storeSlug, actorUserId: customer.userId, eventKey: `ai-late:${booking.id}:${minutes ?? "unknown"}`, bookingId: booking.id,
          customerName: customer.name, bookingDate: date, slotTime: booking.slotTime,
          reason: minutes ? `晚到 ${minutes} 分鐘` : "顧客告知會晚到", outcome: "原預約維持不變", database, notify,
          title: "顧客晚到通知", people: booking.people });
        return { text: JSON.stringify({ bookingId: booking.id, bookingChanged: false, managerNotified,
          slotTime: booking.slotTime }) };
      },
    });
  }
  return tools;
}

export function describeLateCancelPolicy(policy: AiButlerSettings["lateCancelPolicy"]) {
  return AI_BUTLER_LATE_CANCEL_POLICIES.find((p) => p.key === policy)?.label ?? policy;
}
