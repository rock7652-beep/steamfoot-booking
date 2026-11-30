import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { addTaiwanDuration, dayRange, isAnalysisDate, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import type { AiButlerSettings } from "@/lib/ai-butler-settings";
import { runAsVerifiedChannelCustomer } from "@/lib/verified-channel-customer";
import { withBookingRouteMutation } from "@/lib/booking-route-mutation";
import type { AiDialogueTool } from "./brand-ai-provider";
import type { StoreAiCustomer, StoreAiSession } from "./store-ai-customer-tools";
import { computeDaySlots } from "./day-slot-availability";
import { STORE_AI_AVAILABILITY_DAYS } from "./store-ai-tools";

const CONFIRM_TTL_MS = 30 * 60_000;
const MAX_PEOPLE = 4;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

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
  makeup_unavailable: "補課券狀態剛有變動，請稍後再試",
  store_subscription_expired: "門市目前暫停線上新增預約，請聯繫門市",
  idempotency_key_reused: "這次確認已處理過，請重新查詢預約",
  service_unavailable: "系統暫時無法建立預約，請稍後再試或聯繫門市",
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
 * New bookings and reschedules for a verified customer, through the existing
 * customer self-service actions run as that customer. Every rule (eligibility,
 * plan and makeup entitlements, capacity, cutoffs, booking limits, reschedule
 * limits, idempotency, notifications) stays in those actions. A preview is
 * required, and the exact previewed details must be confirmed in a later message.
 */
export function storeAiBookingTools(input: {
  storeId: string; storeSlug: string; settings: AiButlerSettings; customer: StoreAiCustomer; session: StoreAiSession;
  database?: typeof prisma; now?: () => number;
}): AiDialogueTool[] {
  const { storeId, storeSlug, settings, customer, session, database = prisma, now = Date.now } = input;
  const tools: AiDialogueTool[] = [];
  // LINE runs in a Route Handler: use the existing route-compatible cache invalidation.
  const asCustomer = <T>(work: () => Promise<T>) => runAsVerifiedChannelCustomer(
    { userId: customer.userId!, customerId: customer.customerId, name: customer.name, storeId, storeSlug },
    () => withBookingRouteMutation(work));
  const confirmable = (kind: "CREATE" | "RESCHEDULE", details: { bookingId?: string; date: string; time: string; people: number }) => {
    const p = session.pendingBooking;
    return !!p && p.kind === kind && p.bookingId === details.bookingId && p.date === details.date && p.time === details.time
      && p.people === details.people && p.turn < session.turn && now() - p.at <= CONFIRM_TTL_MS;
  };
  // A re-preview of identical details keeps the earlier preview, so a confirmation in this
  // message still counts even when the model checks again before executing.
  const keepOrPreview = (kind: "CREATE" | "RESCHEDULE", details: { bookingId?: string; date: string; time: string; people: number }) => {
    const p = session.pendingBooking;
    const same = !!p && p.kind === kind && p.bookingId === details.bookingId && p.date === details.date && p.time === details.time
      && p.people === details.people && now() - p.at <= CONFIRM_TTL_MS;
    if (!same) session.pendingBooking = { kind, ...details, turn: session.turn, at: now() };
  };
  const loginRequired = () => ({ text: JSON.stringify({ executed: false, error: "MEMBER_LOGIN_REQUIRED",
    reason: "此會員尚未建立本店登入帳號，請顧客由會員專區預約或聯繫門市" }) });

  if (settings.capabilities.create_booking) {
    tools.push({
      name: "book_appointment",
      description: "為這位已驗證會員在本門市建立新預約（使用方案堂數，補課券優先）。confirm=false 先預覽日期、時間、人數與可用權益並告知顧客；顧客在之後的訊息明確確認同一內容後，再以 confirm=true 建立。",
      parameters: {
        type: "object", additionalProperties: false,
        properties: {
          date: { type: "string", description: "台灣日期 YYYY-MM-DD" },
          time: { type: "string", description: "時段開始時間 HH:mm" },
          people: { type: "integer", minimum: 1, maximum: MAX_PEOPLE, description: "人數（含本人與同行者）" },
          confirm: { type: "boolean" },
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

        if (confirm !== true || !confirmable("CREATE", details)) {
          const { slots } = await computeDaySlots(storeId, date, { customer: true, allowPast: false });
          const slot = slots.find((s) => s.startTime === time);
          if (!slot || slot.available < people)
            return { text: JSON.stringify({ executed: false, error: "SLOT_NOT_AVAILABLE", date, time, people,
              seatsLeft: slot?.available ?? 0,
              otherSlots: slots.filter((s) => s.available >= people).map((s) => s.startTime).slice(0, 12) }) };
          const entitlement = await entitlementPreview(storeId, customer.customerId, date, database);
          if (entitlement.planSessions + entitlement.makeupCredits < people)
            return { text: JSON.stringify({ executed: false, error: "INSUFFICIENT_ENTITLEMENT", people, ...entitlement,
              reason: "可用堂數與補課券不足這次人數，需先購買方案或聯繫門市" }) };
          keepOrPreview("CREATE", details);
          return { text: JSON.stringify({ executed: false, needsCustomerConfirmation: true, date, time, people,
            usage: `每人 1 堂；補課券優先使用（可用 ${entitlement.makeupCredits} 張），其餘使用方案堂數（可用 ${entitlement.planSessions} 堂）` }) };
        }

        const pending = session.pendingBooking!;
        // Loaded on use: the customer actions pull in the session/auth stack.
        const { submitLiffMemberBooking } = await import("@/server/actions/liff-member-booking");
        const result = await asCustomer(() => submitLiffMemberBooking({
          bookingDate: date, slotTime: time, people,
          // Same confirmation → same key: a retry never creates a second booking.
          requestKey: requestKey("store-ai-create", storeId, customer.customerId, date, time, people, pending.at),
        }));
        // An uncertain outcome keeps the confirmation (and its key), so a retry replays it instead of booking again.
        if (!UNCERTAIN_CREATE.has(result.status)) session.pendingBooking = undefined;
        if (result.status !== "ok")
          return { text: JSON.stringify({ executed: false, error: result.status, reason: CREATE_REASONS[result.status] ?? CREATE_REASONS.service_unavailable }) };
        return { text: JSON.stringify({ executed: true, bookingId: result.bookingId, date, time, people,
          makeupCreditsUsed: result.usedMakeupCount, planSessionsUsed: result.planSessionCount }) };
      },
    });
  }

  if (settings.capabilities.reschedule_booking) {
    tools.push({
      name: "reschedule_booking",
      description: "將這位已驗證會員的某筆預約改到新的日期時段（依門市改期規則）。bookingId 由查詢本人預約取得。confirm=false 先預覽並告知顧客；顧客在之後的訊息明確確認同一內容後，再以 confirm=true 改期。",
      parameters: {
        type: "object", additionalProperties: false,
        properties: {
          bookingId: { type: "string" },
          date: { type: "string", description: "新的台灣日期 YYYY-MM-DD" },
          time: { type: "string", description: "新的時段開始時間 HH:mm" },
          confirm: { type: "boolean" },
        },
        required: ["bookingId", "date", "time", "confirm"],
      },
      sourceId: "tool-booking-change",
      run: async (args) => {
        const { bookingId, date, time, confirm } = (args ?? {}) as { bookingId?: unknown; date?: unknown; time?: unknown; confirm?: unknown };
        if (typeof bookingId !== "string" || bookingId.length > 64 || !validDate(date) || typeof time !== "string" || !TIME.test(time))
          return { text: JSON.stringify({ executed: false, error: "INVALID_INPUT" }) };
        if (!customer.userId) return loginRequired();
        const booking = await database.booking.findFirst({
          where: { id: bookingId, storeId, customerId: customer.customerId, bookingStatus: { in: ["PENDING", "CONFIRMED"] } },
          select: { id: true, bookingDate: true, slotTime: true, people: true },
        });
        if (!booking) return { text: JSON.stringify({ executed: false, error: "BOOKING_NOT_FOUND" }) };
        const from = { date: booking.bookingDate.toISOString().slice(0, 10), time: booking.slotTime };
        const details = { bookingId: booking.id, date, time, people: booking.people };

        if (confirm !== true || !confirmable("RESCHEDULE", details)) {
          // The customer reschedule rules themselves decide which new slots are allowed.
          const { listCustomerBookingRescheduleSlots } = await import("@/server/actions/customer-booking-reschedule");
          const allowed = await asCustomer(() => listCustomerBookingRescheduleSlots(booking.id, date)).catch(() => [] as string[]);
          if (!allowed.includes(time))
            return { text: JSON.stringify({ executed: false, error: "SLOT_NOT_AVAILABLE", from, date, time,
              otherSlots: allowed.slice(0, 12), reason: RESCHEDULE_REASONS.unavailable }) };
          keepOrPreview("RESCHEDULE", details);
          return { text: JSON.stringify({ executed: false, needsCustomerConfirmation: true, bookingId: booking.id, from,
            to: { date, time }, people: booking.people }) };
        }

        // Already moved by an earlier attempt of this same confirmation (e.g. it failed after committing).
        if (from.date === date && from.time === time) {
          session.pendingBooking = undefined;
          return { text: JSON.stringify({ executed: true, bookingId: booking.id, to: { date, time }, people: booking.people }) };
        }
        const { rescheduleCustomerBooking } = await import("@/server/actions/customer-booking-reschedule");
        const result = await asCustomer(() => rescheduleCustomerBooking(booking.id, date, time));
        session.pendingBooking = undefined;
        if (result !== "rescheduled")
          return { text: JSON.stringify({ executed: false, error: result, reason: RESCHEDULE_REASONS[result] }) };
        return { text: JSON.stringify({ executed: true, bookingId: booking.id, from, to: { date, time }, people: booking.people }) };
      },
    });
  }
  return tools;
}
