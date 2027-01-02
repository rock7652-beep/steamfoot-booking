import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { addTaiwanDuration, dayRange, isAnalysisDate, parseTaipeiDateTime, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { CUSTOMER_RESCHEDULE_LIMIT, steamCustomerSelfServiceOpen } from "@/lib/booking-constants";
import { AppError } from "@/lib/errors";
import type { AiButlerSettings } from "@/lib/ai-butler-settings";
import { runAsVerifiedChannelCustomer, runWithStoreAuthorizedReschedule } from "@/lib/verified-channel-customer";
import { recordOperationAudit } from "./operation-audit";
import { revalidateBookingMutation, withBookingRouteMutation } from "@/lib/booking-route-mutation";
import type { AiDialogueTool } from "./brand-ai-provider";
import type { StoreAiCustomer } from "./store-ai-customer-tools";
import { storeAiConfirmation, type StoreAiSession } from "./store-ai-operation";
import { computeDaySlots } from "./day-slot-availability";
import { STORE_AI_AVAILABILITY_DAYS } from "./store-ai-tools";
import { MOVE_REQUEST, MOVE_REQUEST_PARAMETER } from "./store-ai-reschedule-choice";
import { executeSteamPeopleChange, executeSteamSplitMove, STEAM_CUSTOMER_SELF_CANCEL_HOURS } from "./steam-booking-status";
import { notifyStoreManagerOnLine } from "./store-manager-line-notifications";
import { askStoreManager, closeStoreManagerRequests, ownedBooking } from "./store-ai-customer-tools";

const MAX_PEOPLE = 4;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * The outcomes in UNCERTAIN_CREATE may already have committed: say it is unconfirmed, never 「尚未成立」, and point to
 * the member page before booking again (a retry here replays the same request key; a new booking there does not).
 */
const UNCONFIRMED_CREATE = "系統回應異常，無法確認這筆預約是否已建立；請顧客先到會員專區查看預約紀錄，沒有這筆再重新預約，或聯繫門市";
/** Customer-facing reasons; the model words the reply, the store's rules decided the outcome. */
const CREATE_REASONS: Record<string, string> = {
  no_customer: "找不到本店會員資料，請顧客聯繫門市",
  profile_incomplete: "會員資料缺少姓名或有效手機，請先在會員專區補齊或聯繫門市",
  no_wallet_available: "沒有可使用的方案堂數，需先購買方案或聯繫門市",
  payment_pending: "方案尚待確認付款，請聯繫門市",
  wallet_expired: "方案在該日期已過期，請改選期限內日期或聯繫門市",
  wallet_unavailable: "指定方案無法使用，請聯繫門市",
  insufficient_sessions: "剩餘堂數不足這次人數",
  slot_full: "該時段名額已滿",
  slot_unavailable: "該時段目前不開放預約（公休、關閉或不在可預約範圍）",
  slot_closed: "該時段已過預約截止時間",
  booking_limit_reached: "已達門市預約數上限",
  makeup_unavailable: UNCONFIRMED_CREATE,
  store_subscription_expired: "門市目前暫停線上新增預約，請聯繫門市",
  idempotency_key_reused: "這次確認已處理過，請重新查詢預約",
  service_unavailable: UNCONFIRMED_CREATE,
  invalid_input: "日期、時間或人數格式不正確",
};
const RESCHEDULE_REASONS: Record<string, string> = {
  unavailable: "這筆預約或新時段不符合門市改期規則（改期次數、截止時間、方案效期或時段開放）",
  slot_full: "新時段名額已滿",
  slot_closed: "新時段已過預約截止時間",
};

/** Outcomes where the booking may already exist; everything else is final. */
const UNCERTAIN_CREATE = new Set(["service_unavailable", "makeup_unavailable"]);

const requestKey = (...parts: (string | number)[]) =>
  `ai-${createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 40)}`;

function validDate(date: unknown): date is string {
  const today = toLocalDateStr();
  return typeof date === "string" && isAnalysisDate(date) && date >= today
    && date <= addTaiwanDuration(today, STORE_AI_AVAILABILITY_DAYS, "DAY");
}

/** Read-only preview of what the store's booking rules would use for this customer. */
async function entitlementPreview(storeId: string, customerId: string, date: string, database: typeof prisma) {
  const [wallets, credits] = await Promise.all([
    database.customerPlanWallet.findMany({
      where: { storeId, customerId, status: "ACTIVE", remainingSessions: { gt: 0 },
        OR: [{ expiryDate: null }, { expiryDate: { gte: parseTaiwanDateToDbDate(date) } }] },
      select: { remainingSessions: true },
    }),
    database.makeupCredit.count({
      where: { storeId, customerId, isUsed: false, OR: [{ expiredAt: null }, { expiredAt: { gte: dayRange(date).start } }] },
    }),
  ]);
  return { planSessions: wallets.reduce((sum, w) => sum + w.remainingSessions, 0), makeupCredits: credits };
}

/**
 * New bookings, reschedules and people changes for a verified customer, through the
 * existing customer self-service actions (run as that customer) and the shared
 * steamfoot booking service. Every rule (eligibility, entitlements, capacity,
 * cutoffs, limits, idempotency, audit, notifications) stays in those services.
 *
 * Smart confirmation: when the customer's request is clear the model executes
 * directly (confirm=true). The server only asks the customer to confirm, in a
 * later message, when the result cannot be undone for free: the booking would
 * start within the free self-cancel window.
 */
export function storeAiBookingTools(input: {
  storeId: string; storeSlug: string; settings: AiButlerSettings; customer: StoreAiCustomer; session: StoreAiSession;
  database?: typeof prisma; notify?: typeof notifyStoreManagerOnLine; now?: () => number;
}): AiDialogueTool[] {
  const { storeId, storeSlug, settings, customer, session, database = prisma, notify = notifyStoreManagerOnLine, now = Date.now } = input;
  const tools: AiDialogueTool[] = [];
  const caps = settings.capabilities;
  // Booking changes need a booking id from the lookup: offered after it ran this turn (AI Core Framework §3).
  const afterBookingLookup = caps.own_bookings ? { requires: "get_my_bookings" } : {};
  // Shared smart-confirmation flow; `from` (the headcount when previewed) is part of the confirmed details.
  const { confirmedEarlier, remember, clear } = storeAiConfirmation(session, "pendingBooking", now);
  // LINE runs in a Route Handler: use the existing route-compatible cache invalidation.
  const asCustomer = <T>(work: () => Promise<T>) => runAsVerifiedChannelCustomer(
    { userId: customer.userId!, customerId: customer.customerId, name: customer.name, storeId, storeSlug },
    () => withBookingRouteMutation(work));
  /** Free to undo afterwards: the customer can still cancel without charge (the one steamfoot self-service rule). */
  const freelyUndoable = (date: string | Date, time: string) =>
    steamCustomerSelfServiceOpen(typeof date === "string" ? parseTaiwanDateToDbDate(date) : date, time, now());
  const askToConfirm = (facts: Record<string, unknown>) => ({ text: JSON.stringify({ executed: false, needsCustomerConfirmation: true, ...facts,
    reason: `開始前 ${STEAM_CUSTOMER_SELF_CANCEL_HOURS} 小時內的異動之後無法免費取消，請顧客確認後再執行` }) });
  const loginRequired = () => ({ text: JSON.stringify({ executed: false, error: "MEMBER_LOGIN_REQUIRED",
    reason: "此會員尚未建立本店登入帳號，請顧客由會員專區預約或聯繫門市" }) });
  const confirmParam = { type: "boolean", description: "需求明確完整時 true（直接執行）；只詢問「如果……會怎樣」時 false（只預覽）" };

  if (caps.create_booking) {
    tools.push({
      name: "book_appointment",
      description: "建立新預約（使用方案堂數，補課券優先）。",
      parameters: {
        type: "object", additionalProperties: false,
        properties: {
          date: { type: "string", description: "台灣日期 YYYY-MM-DD" },
          time: { type: "string", description: "時段開始時間 HH:mm" },
          people: { type: "integer", minimum: 1, maximum: MAX_PEOPLE, description: "人數（含本人與同行者）" },
          confirm: confirmParam,
        },
        required: ["date", "time", "people", "confirm"],
      },
      sourceId: "tool-booking-change",
      run: async (args) => {
        const { date, time, people, confirm } = (args ?? {}) as { date?: unknown; time?: unknown; people?: unknown; confirm?: unknown };
        if (!validDate(date) || typeof time !== "string" || !TIME.test(time)
          || typeof people !== "number" || !Number.isInteger(people) || people < 1 || people > MAX_PEOPLE)
          return { text: JSON.stringify({ executed: false, error: "INVALID_INPUT", allowed: `${toLocalDateStr()} 起 ${STORE_AI_AVAILABILITY_DAYS} 天內、1～${MAX_PEOPLE} 人` }) };
        if (!customer.userId) return loginRequired();
        const details = { date, time, people };
        const otherSlots = async () => (await computeDaySlots(storeId, date, { customer: true, allowPast: false })).slots
          .filter((s) => s.available >= people).map((s) => s.startTime).slice(0, 12);
        const execute = confirm === true && (confirmedEarlier("CREATE", details) || (!session.requirePreview && freelyUndoable(date, time)));

        if (!execute) {
          const { slots } = await computeDaySlots(storeId, date, { customer: true, allowPast: false });
          const slot = slots.find((s) => s.startTime === time);
          if (!slot || slot.available < people)
            return { text: JSON.stringify({ executed: false, error: "SLOT_NOT_AVAILABLE", date, time, people,
              seatsLeft: slot?.available ?? 0, otherSlots: slots.filter((s) => s.available >= people).map((s) => s.startTime).slice(0, 12) }) };
          const entitlement = await entitlementPreview(storeId, customer.customerId, date, database);
          if (entitlement.planSessions + entitlement.makeupCredits < people)
            return { text: JSON.stringify({ executed: false, error: "INSUFFICIENT_ENTITLEMENT", people, ...entitlement,
              reason: "可用堂數與補課券不足這次人數，需先購買方案或聯繫門市" }) };
          remember("CREATE", details);
          const facts = { date, time, people,
            usage: `每人 1 堂；補課券優先使用（可用 ${entitlement.makeupCredits} 張），其餘使用方案堂數（可用 ${entitlement.planSessions} 堂）` };
          return confirm === true ? askToConfirm(facts) : { text: JSON.stringify({ executed: false, preview: true, ...facts }) };
        }

        // A repeated request must not book the same slot twice (a retry after an uncertain
        // outcome is the exception: it replays the original key below).
        if (session.requirePreview || !confirmedEarlier("CREATE", details)) {
          const existing = await database.booking.findFirst({ where: { storeId, customerId: customer.customerId,
            bookingDate: parseTaiwanDateToDbDate(date), slotTime: time, bookingStatus: { in: ["PENDING", "CONFIRMED"] } },
            select: { id: true, people: true } });
          if (existing) return { text: JSON.stringify({ executed: false, error: "ALREADY_BOOKED", bookingId: existing.id, people: existing.people,
            reason: "顧客在這個時段已有預約；要增加同行者請調整人數" }) };
        }
        // The confirmation's key: a retry after an uncertain outcome replays it instead of booking again.
        const pending = remember("CREATE", details);
        // Loaded on use: the customer actions pull in the session/auth stack.
        const { submitLiffMemberBooking } = await import("@/server/actions/liff-member-booking");
        const result = await asCustomer(() => submitLiffMemberBooking({
          bookingDate: date, slotTime: time, people,
          requestKey: requestKey("store-ai-create", storeId, customer.customerId, date, time, people, pending.at),
        }));
        if (!UNCERTAIN_CREATE.has(result.status)) clear();
        if (result.status !== "ok")
          return { text: JSON.stringify({ executed: false, error: result.status, reason: CREATE_REASONS[result.status] ?? CREATE_REASONS.service_unavailable,
            ...(/^slot_/.test(result.status) ? { otherSlots: await otherSlots() } : {}) }) };
        return { text: JSON.stringify({ executed: true, bookingId: result.bookingId, date, time, people,
          makeupCreditsUsed: result.usedMakeupCount, planSessionsUsed: result.planSessionCount }) };
      },
    });
  }

  if (caps.reschedule_booking) {
    tools.push({
      name: "reschedule_booking",
      ...afterBookingLookup,
      description: "把整筆預約改到新的日期時段（依門市改期規則）。只移動其中幾位改用 move_some_people。",
      parameters: {
        type: "object", additionalProperties: false,
        properties: {
          bookingId: { type: "string" },
          date: { type: "string", description: "新的台灣日期 YYYY-MM-DD" },
          time: { type: "string", description: "新時段 HH:mm" },
          request: MOVE_REQUEST_PARAMETER,
          confirm: confirmParam,
        },
        required: ["bookingId", "date", "time", "request", "confirm"],
      },
      sourceId: "tool-booking-change",
      run: async (args) => {
        const { bookingId, date, time, confirm } = (args ?? {}) as { bookingId?: unknown; date?: unknown; time?: unknown; confirm?: unknown };
        if (typeof bookingId !== "string" || bookingId.length > 64 || !validDate(date) || typeof time !== "string" || !TIME.test(time))
          return { text: JSON.stringify({ executed: false, error: "INVALID_INPUT" }) };
        if (!customer.userId) return loginRequired();
        const booking = await ownedBooking(storeId, customer.customerId, bookingId, database, true);
        if (!booking) return { text: JSON.stringify({ executed: false, error: "BOOKING_NOT_FOUND" }) };
        const from = { date: booking.bookingDate.toISOString().slice(0, 10), time: booking.slotTime };
        const details = { bookingId: booking.id, date, time, people: booking.people };
        // The customer reschedule rules themselves decide which new slots are allowed.
        const { listCustomerBookingRescheduleSlots, rescheduleCustomerBooking } = await import("@/server/actions/customer-booking-reschedule");
        const allowedSlots = () => asCustomer(() => listCustomerBookingRescheduleSlots(booking.id, date)).catch(() => [] as string[]);
        const earlier = confirmedEarlier("RESCHEDULE", details);
        if (session.requirePreview && confirm === true && (!earlier || !freelyUndoable(booking.bookingDate, booking.slotTime)))
          return { text: JSON.stringify({ executed: false, error: "REVIEW_REQUIRED" }) };

        // Already moved by an earlier attempt of this same confirmation (e.g. it failed after committing).
        if (confirm === true && earlier && from.date === date && from.time === time) {
          clear();
          return { text: JSON.stringify({ executed: true, bookingId: booking.id, to: { date, time }, people: booking.people }) };
        }
        if (from.date === date && from.time === time) return { text: JSON.stringify({ executed: false, error: "NO_CHANGE", to: { date, time } }) };
        // Within the free window the customer cannot reschedule. The store may authorize the AI for it
        // (reschedule_within_cutoff): the original booking has not started. The new slot follows the native
        // reschedule rules (one change, entitlement, capacity, lead time, horizon), checked again by the service.
        const original = parseTaipeiDateTime(from.date, from.time);
        const storeAuthorized = caps.reschedule_within_cutoff && !freelyUndoable(booking.bookingDate, booking.slotTime)
          && !!original && original.getTime() > now()
          && booking.customerRescheduleCount < CUSTOMER_RESCHEDULE_LIMIT && !booking.isMakeup;
        if (storeAuthorized) {
          const asStore = <T>(work: () => Promise<T>) => asCustomer(() => runWithStoreAuthorizedReschedule(
            { storeId, customerId: customer.customerId, bookingId: booking.id }, work));
          const allowed = await asStore(() => listCustomerBookingRescheduleSlots(booking.id, date)).catch(() => [] as string[]);
          const facts = { bookingId: booking.id, from, to: { date, time }, people: booking.people };
          if (!allowed.includes(time))
            return { text: JSON.stringify({ executed: false, error: "SLOT_NOT_AVAILABLE", ...facts, otherSlots: allowed.slice(0, 12),
              reason: "新時段名額已滿或不開放；原預約維持不變", note: "可改的其他時段見 otherSlots" }) };
          // The customer's clear request for an open slot under the store's authorization executes directly.
          if (confirm !== true) {
            remember("RESCHEDULE", details);
            return { text: JSON.stringify({ executed: false, preview: true, storeAuthorized: true, ...facts }) };
          }
          const result = await asStore(() => rescheduleCustomerBooking(booking.id, date, time));
          clear();
          if (result !== "rescheduled")
            return { text: JSON.stringify({ executed: false, error: result, reason: RESCHEDULE_REASONS[result], note: "原預約維持不變",
              otherSlots: (await asStore(() => listCustomerBookingRescheduleSlots(booking.id, date)).catch(() => [] as string[])).slice(0, 12) }) };
          // The store's record of the AI acting on its authorization (the customer's own reschedule records none).
          await recordOperationAudit({ actorUserId: customer.userId, storeId, module: "STEAM", targetType: "Booking", targetId: booking.id,
            action: "AUTO_AI_RESCHEDULE", summary: `AI 數位管家依門市授權，將開始前 ${STEAM_CUSTOMER_SELF_CANCEL_HOURS} 小時內的預約由 ${from.date} ${from.time} 改到 ${date} ${time}`,
            before: from, after: { date, time } }).catch(() => undefined);
          await closeStoreManagerRequests(storeId, booking.id, database);
          return { text: JSON.stringify({ executed: true, ...facts }) };
        }
        if (!freelyUndoable(booking.bookingDate, booking.slotTime)) {
          const reason = !caps.reschedule_within_cutoff ? `原預約開始前 ${STEAM_CUSTOMER_SELF_CANCEL_HOURS} 小時內不能自行改期，交由店長處理`
            : booking.customerRescheduleCount >= CUSTOMER_RESCHEDULE_LIMIT ? "這筆預約已改期過，交由店長處理"
            : !original || original.getTime() <= now() ? "原預約時間已開始，交由店長處理"
            : "補課預約改期由店長處理";
          if (confirm !== true) {
            remember("RESCHEDULE", details);
            return { text: JSON.stringify({ executed: false, preview: true, bookingChanged: false, wouldNotifyManager: true, reason, from, to: { date, time } }) };
          }
          clear();
          const managerNotified = await askStoreManager({ storeId, storeSlug, database, notify, actorUserId: customer.userId,
            eventKey: `ai-move-request:${booking.id}:${booking.people}:${date}:${time}`, bookingId: booking.id, customerName: customer.name,
            bookingDate: from.date, slotTime: from.time, people: booking.people, title: "顧客改期需求",
            reason: `希望改到 ${date.slice(5).replace("-", "/")} ${time}`, outcome: "原預約維持不變", nextStep: "確認名額後調整預約並回覆顧客" });
          return { text: JSON.stringify({ executed: false, bookingId: booking.id, bookingChanged: false, managerNotified, reason, from, to: { date, time } }) };
        }
        if (!(confirm === true && (earlier || freelyUndoable(date, time)))) {
          const allowed = await allowedSlots();
          if (!allowed.includes(time))
            return { text: JSON.stringify({ executed: false, error: "SLOT_NOT_AVAILABLE", from, date, time,
              otherSlots: allowed.slice(0, 12), reason: RESCHEDULE_REASONS.unavailable }) };
          remember("RESCHEDULE", details);
          const facts = { bookingId: booking.id, from, to: { date, time }, people: booking.people };
          return confirm === true ? askToConfirm(facts) : { text: JSON.stringify({ executed: false, preview: true, ...facts }) };
        }

        remember("RESCHEDULE", details);
        const result = await asCustomer(() => rescheduleCustomerBooking(booking.id, date, time));
        clear();
        if (result !== "rescheduled")
          return { text: JSON.stringify({ executed: false, error: result, reason: RESCHEDULE_REASONS[result], otherSlots: (await allowedSlots()).slice(0, 12) }) };
        await closeStoreManagerRequests(storeId, booking.id, database);
        return { text: JSON.stringify({ executed: true, bookingId: booking.id, from, to: { date, time }, people: booking.people }) };
      },
    });
  }

  // Adding people is a booking (create permission); removing people is a cancellation (cancel permission).
  if (caps.create_booking || caps.cancel_booking) {
    tools.push({
      name: "change_booking_people",
      ...afterBookingLookup,
      description: "調整預約人數（增減同行者，各使用 1 堂方案）。詢問能否加人時先用 confirm=false 查核，傳入調整後總人數，不會改動預約。部分同行者改到其他時段改用 move_some_people。",
      parameters: {
        type: "object", additionalProperties: false,
        properties: {
          bookingId: { type: "string" },
          people: { type: "integer", minimum: 1, maximum: MAX_PEOPLE, description: "調整後的總人數（含本人）" },
          confirm: confirmParam,
        },
        required: ["bookingId", "people", "confirm"],
      },
      sourceId: "tool-booking-change",
      run: async (args) => {
        const { bookingId, people, confirm } = (args ?? {}) as { bookingId?: unknown; people?: unknown; confirm?: unknown };
        if (typeof bookingId !== "string" || bookingId.length > 64 || typeof people !== "number" || !Number.isInteger(people) || people < 1 || people > MAX_PEOPLE)
          return { text: JSON.stringify({ executed: false, error: "INVALID_INPUT", allowed: `1～${MAX_PEOPLE} 人` }) };
        if (!customer.userId) return loginRequired();
        const booking = await ownedBooking(storeId, customer.customerId, bookingId, database, true);
        if (!booking) return { text: JSON.stringify({ executed: false, error: "BOOKING_NOT_FOUND" }) };
        const date = booking.bookingDate.toISOString().slice(0, 10);
        if (people === booking.people) return { text: JSON.stringify({ executed: false, error: "NO_CHANGE", people }) };
        const adding = people > booking.people;
        const free = freelyUndoable(booking.bookingDate, booking.slotTime);
        const change = { bookingId: booking.id, date, time: booking.slotTime, from: booking.people, to: people };
        const toManager = async (reason: string) => {
          // A preview only says the store would decide; the request is sent when the customer asks for it.
          if (confirm !== true) return { text: JSON.stringify({ executed: false, preview: true, bookingChanged: false, wouldNotifyManager: true, reason, ...change }) };
          const managerNotified = await askStoreManager({ storeId, storeSlug, database, notify, actorUserId: customer.userId,
            eventKey: `ai-people-request:${booking.id}:${booking.people}-${people}:${toLocalDateStr()}`, bookingId: booking.id,
            customerName: customer.name, bookingDate: date, slotTime: booking.slotTime, people: booking.people,
            title: adding ? "顧客增加人數需求" : "顧客臨時取消（部分同行者）",
            reason: `希望由 ${booking.people} 位改為 ${people} 位`, outcome: "原預約維持不變，AI 未扣堂或發券",
            nextStep: adding ? "確認名額後回覆顧客" : "完成服務時填寫實到人數，依門市規則處理未到者" });
          return { text: JSON.stringify({ executed: false, bookingChanged: false, managerNotified, reason, ...change }) };
        };
        if (adding ? !caps.create_booking : !caps.cancel_booking) return toManager("門市未授權 AI 處理");
        // Fewer people close to the start follows the store's late-cancel rules: the manager decides.
        if (!adding && !free) return toManager(`開始前 ${STEAM_CUSTOMER_SELF_CANCEL_HOURS} 小時內減少人數，依門市規則處理`);
        const details = { bookingId: booking.id, date, time: booking.slotTime, people, from: booking.people };
        let capacity: { additionalPeople: number; seatsLeft: number } | undefined;
        if (adding) {
          // The same customer booking gates as a new booking: store open, subscription writable,
          // and seats available in the customer's own booking view (window, cutoff, duty, capacity).
          const { isStoreSubscriptionWriteBlocked } = await import("@/lib/subscription-guard");
          const { slots } = await computeDaySlots(storeId, date, { customer: true, allowPast: false });
          const seats = slots.find((s) => s.startTime === booking.slotTime)?.available ?? 0;
          if (await isStoreSubscriptionWriteBlocked(storeId))
            return { text: JSON.stringify({ executed: false, error: "STORE_NOT_ACCEPTING", reason: "門市目前無法新增預約，請聯繫門市", ...change }) };
          capacity = { additionalPeople: people - booking.people, seatsLeft: seats };
          if (seats < people - booking.people)
            return { text: JSON.stringify({ executed: false, error: "SLOT_NOT_AVAILABLE", ...capacity, reason: "此時段名額不足或目前不開放預約", ...change,
              otherSlots: slots.filter((s) => s.available >= people).map((s) => s.startTime).slice(0, 12) }) };
        }
        if (!(confirm === true && (free || confirmedEarlier("PEOPLE", details)))) {
          remember("PEOPLE", details);
          return confirm === true ? askToConfirm(change) : { text: JSON.stringify({ executed: false, preview: true, ...change, ...capacity }) };
        }

        clear();
        let changed;
        try {
          changed = await executeSteamPeopleChange(booking.id, people, booking, {
            actorUserId: customer.userId, assertStore: (id) => { if (id !== storeId) throw new AppError("FORBIDDEN", "門市不符"); },
            auditAction: "AUTO_AI_PEOPLE", auditSummary: `AI 數位管家代顧客將人數由 ${booking.people} 位改為 ${people} 位`,
          });
        } catch (error) {
          const reason = error instanceof AppError ? error.message : "系統暫時無法調整人數";
          // Rules the customer cannot satisfy (makeup credits, registered companions) go to the manager.
          if (error instanceof AppError && /由門市調整/.test(reason)) return toManager(reason);
          return { text: JSON.stringify({ executed: false, error: error instanceof AppError ? error.code : "FAILED", reason, ...change }) };
        }
        await withBookingRouteMutation(async () => revalidateBookingMutation(customer.customerId)).catch(() => undefined);
        // Recorded by the reminder center and audit; no extra push. Earlier requests about it close.
        await closeStoreManagerRequests(storeId, booking.id, database);
        return { text: JSON.stringify({ executed: true, ...change, auditId: changed.auditId }) };
      },
    });
  }
  // Some of the group to another time: one atomic step, never "fewer people" without the new booking.
  if (caps.reschedule_booking) {
    tools.push({
      name: "move_some_people",
      ...afterBookingLookup,
      description: "把預約中的部分人數改到另一個日期時段（例如兩位中一位改時段）。一次完成；任何一步不成立時原預約完全不變。",
      parameters: {
        type: "object", additionalProperties: false,
        properties: {
          bookingId: { type: "string" },
          people: { type: "integer", minimum: 1, maximum: MAX_PEOPLE - 1, description: "要改到新時段的人數（少於原預約人數）" },
          date: { type: "string", description: "新的台灣日期 YYYY-MM-DD" },
          time: { type: "string", description: "新時段 HH:mm" },
          request: MOVE_REQUEST,
          confirm: confirmParam,
        },
        required: ["bookingId", "people", "date", "time", "request", "confirm"],
      },
      sourceId: "tool-booking-change",
      run: async (args) => {
        const { bookingId, people, date, time, confirm } = (args ?? {}) as { bookingId?: unknown; people?: unknown; date?: unknown; time?: unknown; confirm?: unknown };
        if (typeof bookingId !== "string" || bookingId.length > 64 || !validDate(date) || typeof time !== "string" || !TIME.test(time)
          || typeof people !== "number" || !Number.isInteger(people) || people < 1)
          return { text: JSON.stringify({ executed: false, error: "INVALID_INPUT" }) };
        if (!customer.userId) return loginRequired();
        const booking = await ownedBooking(storeId, customer.customerId, bookingId, database, true);
        if (!booking) return { text: JSON.stringify({ executed: false, error: "BOOKING_NOT_FOUND" }) };
        const from = { date: booking.bookingDate.toISOString().slice(0, 10), time: booking.slotTime };
        if (from.date === date && from.time === time) return { text: JSON.stringify({ executed: false, error: "NO_CHANGE" }) };
        // A repeated request (the same move already done) replays its result instead of moving more people.
        const target = await database.booking.findFirst({ where: { storeId, customerId: customer.customerId, bookingDate: parseTaiwanDateToDbDate(date),
          slotTime: time, bookingStatus: { in: ["PENDING", "CONFIRMED"] } }, select: { id: true, people: true } });
        if (target) {
          const fromHere = await database.auditLog.findFirst({ where: { storeId, targetType: "Booking", targetId: target.id, action: "CREATE",
            afterJson: { path: ["from"], equals: booking.id } }, select: { id: true } });
          // Only the same move (same people) already done is replayed, never the move itself.
          const same = fromHere && target.people === people;
          return { text: JSON.stringify(same
            ? { executed: true, alreadyDone: true, bookingId: booking.id, newBookingId: target.id, from, to: { date, time }, moving: target.people, staying: booking.people }
            : { executed: false, error: "ALREADY_BOOKED", bookingId: target.id, people: target.people, reason: "顧客在新時段已有預約；可調整該筆人數" }) };
        }
        if (people >= booking.people) return { text: JSON.stringify({ executed: false, error: "MOVE_ALL", reason: "要移動全部人數請用 reschedule_booking" }) };
        const change = { bookingId: booking.id, from, to: { date, time }, moving: people, staying: booking.people - people };
        const details = { bookingId: booking.id, date, time, people, from: booking.people };
        // The original booking changes too: like a reschedule, it must still be outside the free window.
        // Inside it, the request goes to the manager (the AI changes nothing).
        if (!freelyUndoable(booking.bookingDate, booking.slotTime)) {
          const reason = `原預約開始前 ${STEAM_CUSTOMER_SELF_CANCEL_HOURS} 小時內不能自行改期，交由店長處理`;
          if (confirm !== true) {
            remember("PEOPLE", details);
            return { text: JSON.stringify({ executed: false, preview: true, bookingChanged: false, wouldNotifyManager: true, reason, ...change }) };
          }
          clear();
          const managerNotified = await askStoreManager({ storeId, storeSlug, database, notify, actorUserId: customer.userId,
            eventKey: `ai-move-request:${booking.id}:${people}:${date}:${time}`, bookingId: booking.id, customerName: customer.name,
            bookingDate: from.date, slotTime: from.time, people: booking.people, title: "顧客改期需求",
            reason: `${people} 位希望改到 ${date.slice(5).replace("-", "/")} ${time}，其餘 ${booking.people - people} 位維持`,
            outcome: "原預約維持不變", nextStep: "確認名額後調整預約並回覆顧客" });
          return { text: JSON.stringify({ executed: false, bookingChanged: false, managerNotified, reason, ...change }) };
        }
        // Same customer availability the booking flow uses (window, cutoff, duty, closures, capacity).
        const { slots } = await computeDaySlots(storeId, date, { customer: true, allowPast: false });
        const slot = slots.find((s) => s.startTime === time);
        if (!slot || slot.available < people)
          return { text: JSON.stringify({ executed: false, error: "SLOT_NOT_AVAILABLE", ...change, seatsLeft: slot?.available ?? 0,
            otherSlots: slots.filter((s) => s.available >= people).map((s) => s.startTime).slice(0, 12), note: "原預約維持不變" }) };
        const [{ isStoreSubscriptionWriteBlocked }, { checkBookingLimit }] = await Promise.all([import("@/lib/subscription-guard"), import("@/lib/shop-config")]);
        if (await isStoreSubscriptionWriteBlocked(storeId) || !(await checkBookingLimit(storeId)).allowed)
          return { text: JSON.stringify({ executed: false, error: "STORE_NOT_ACCEPTING", reason: "門市目前無法新增預約，請聯繫門市", ...change }) };
        if (!(confirm === true && (freelyUndoable(date, time) || confirmedEarlier("PEOPLE", details)))) {
          remember("PEOPLE", details);
          return confirm === true ? askToConfirm(change) : { text: JSON.stringify({ executed: false, preview: true, ...change }) };
        }

        clear();
        let moved;
        try {
          moved = await executeSteamSplitMove(booking.id, { people, date, slotTime: time }, booking, {
            actorUserId: customer.userId, assertStore: (id) => { if (id !== storeId) throw new AppError("FORBIDDEN", "門市不符"); },
            auditAction: "AUTO_AI_PEOPLE", auditSummary: `AI 數位管家代顧客將 ${people} 位改到 ${date} ${time}`,
          });
        } catch (error) {
          // Nothing was changed: the whole move is one transaction.
          return { text: JSON.stringify({ executed: false, error: error instanceof AppError ? error.code : "FAILED",
            reason: error instanceof AppError ? error.message : "系統暫時無法調整", note: "原預約維持不變", ...change,
            otherSlots: (await computeDaySlots(storeId, date, { customer: true, allowPast: false })).slots
              .filter((s) => s.available >= people).map((s) => s.startTime).slice(0, 12) }) };
        }
        await withBookingRouteMutation(async () => revalidateBookingMutation(customer.customerId)).catch(() => undefined);
        // Existing rule for customer bookings: a same-day booking alerts the managers.
        const { notifySameDayBookingManagers } = await import("./same-day-booking-manager-notification");
        await notifySameDayBookingManagers(storeId, moved.newBookingId).catch(() => undefined);
        await closeStoreManagerRequests(storeId, booking.id, database);
        return { text: JSON.stringify({ executed: true, ...change, newBookingId: moved.newBookingId }) };
      },
    });
  }
  return tools;
}
