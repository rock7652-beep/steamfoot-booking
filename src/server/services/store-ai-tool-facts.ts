import { parseTaiwanDateToDbDate } from "@/lib/date-utils";
import type { PartialFact } from "./brand-ai-provider";

/**
 * Partial-result facts (AI Native Framework B). One server-side summary per store AI tool, written once here and
 * attached to the tools by name: when a turn ends without a validated answer, the customer still gets what the
 * tools really established. Only structured result fields are used (never a model draft); an operation states
 * completion only from its own `executed:true`, a request to the store only from its own recorded or notified
 * flag, and a preview never reads as done. Unknown shapes return null (say nothing rather than guess).
 */
type Result = Record<string, unknown>;
const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTime = (v: unknown): v is string => typeof v === "string" && /^\d{2}:\d{2}$/.test(v);
const count = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
/** 12/5（週六） — DB booking and availability dates are Taiwan dates. */
function day(date: string) {
  const [, m, d] = date.split("-").map(Number);
  return `${m}/${d}（週${WEEKDAYS[parseTaiwanDateToDbDate(date).getUTCDay()]}）`;
}
const at = (date: unknown, time: unknown) => (isDate(date) && isTime(time) ? `${day(date)} ${time}` : null);
const fullDate = (v: unknown) => (isDate(v) ? v.replaceAll("-", "/") : null);

/** Read only actual top-level fields from a complete tool receipt, never embedded prose or a preview. */
export function parseStoreAiToolResult(text: string): Result | null {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Result : null;
  } catch { return null; }
}
const obj = (v: unknown): Result | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Result : null);

/**
 * A pending confirmation: nothing changed yet, the customer decides. The consequence the tool reports (e.g. no free
 * cancellation within 12 hours) is stated, so the customer never confirms without it (Codex P2).
 */
const awaiting = (r: Result, what: string | null) => {
  if (r.needsCustomerConfirmation !== true || !what) return null;
  const consequence = typeof r.reason === "string" ? r.reason.replace(/[，,]?\s*請顧客確認後再執行[。.]?$/, "").trim().slice(0, 80) : "";
  return `${what}尚未處理，需要您確認後才會執行${consequence ? `（${consequence}）` : ""}`;
};
/** The store was asked (nothing changed by the AI). */
const notified = (r: Result, what: string | null) =>
  r.executed !== true && r.managerNotified === true ? `已通知店長${what ? `：${what}` : ""}，原預約目前維持不變，店長確認後會回覆您` : null;

const SUMMARIES: Record<string, (r: Result) => string | null> = {
  get_available_slots: (r) => {
    if (r.error || !isDate(r.date) || !Array.isArray(r.availableSlots)) return null;
    const slots = r.availableSlots.map(obj).filter((s): s is Result => !!s && isTime(s.time));
    if (!slots.length) return `${day(r.date)}目前沒有可預約的時段`;
    const shown = slots.slice(0, 8).map((s) => (count(s.seatsLeft) !== null ? `${s.time}（剩 ${s.seatsLeft} 位）` : String(s.time)));
    return `${day(r.date)}目前可預約：${shown.join("、")}${slots.length > shown.length ? ` 等 ${slots.length} 個時段` : ""}`;
  },
  get_my_bookings: (r) => {
    if (!Array.isArray(r.bookings)) return null;
    const rows = r.bookings.map(obj).filter((b): b is Result => !!b && isDate(b.date) && isTime(b.time));
    // The lookup covers today through 60 days (store windows can be longer), so the fact names that range (Codex P2).
    if (!rows.length) return "您 60 天內沒有尚未完成的預約";
    const shown = rows.slice(0, 5).map((b) => `${at(b.date, b.time)}${count(b.people) ? `（${b.people} 位）` : ""}`);
    return `您 60 天內的預約：${shown.join("、")}${rows.length > shown.length ? ` 等 ${rows.length} 筆` : ""}`;
  },
  get_my_entitlements: (r) => {
    if (!Array.isArray(r.plans)) return null;
    const plans = r.plans.map(obj).filter((p): p is Result => !!p && typeof p.plan === "string" && count(p.remainingSessions) !== null);
    const parts = plans.slice(0, 4).map((p) => `「${p.plan}」剩 ${p.remainingSessions} 堂${count(p.totalSessions) ? `（共 ${p.totalSessions} 堂）` : ""}`
      + (fullDate(p.expiryDate) ? `，使用期限至 ${fullDate(p.expiryDate)}` : p.expiryDate === "無期限" ? "，無使用期限" : ""));
    const credits = obj(r.makeupCredits);
    const creditCount = count(credits?.count);
    const creditText = creditCount ? `可用補課券 ${creditCount} 張${fullDate(credits?.earliestExpiry) ? `，最早 ${fullDate(credits?.earliestExpiry)} 到期` : ""}` : null;
    if (!parts.length) return creditText ? `您目前沒有可使用的方案堂數；${creditText}` : "您目前沒有可使用的方案堂數";
    return `您的方案：${parts.join("；")}${creditText ? `；${creditText}` : ""}`;
  },
  // Course module (P1, read-only).
  get_course_schedule: (r) => {
    if (r.error || !isDate(r.date) || !Array.isArray(r.classes)) return null;
    const classes = r.classes.map(obj).filter((c): c is Result => !!c && isTime(c.time) && typeof c.name === "string");
    if (!classes.length) return `${day(r.date)}沒有開放會員預約的課程`;
    const shown = classes.slice(0, 8).map((c) => `${c.time} ${String(c.name).slice(0, 20)}`
      + (c.stopped === true ? "（停課）" : count(c.seatsLeft) !== null ? (c.seatsLeft === 0 ? "（額滿）" : `（剩 ${c.seatsLeft} 位）`) : ""));
    const notOpen = classes.some((c) => c.notOpenYet === true) ? "（尚未開放會員預約）" : "";
    return `${day(r.date)}的課程${notOpen}：${shown.join("、")}${classes.length > shown.length ? ` 等 ${classes.length} 堂` : ""}`;
  },
  // M5 K2: the catalog's class and subject names and the first-trial entry, never more than the tool established.
  get_course_catalog: (r) => {
    if (!Array.isArray(r.classes)) return null;
    // A teaching subject is named with its teachers (who teaches what is often the question itself).
    const teachers = (c: Result) => (Array.isArray(c.teachers) ? c.teachers.filter((t): t is string => typeof t === "string").slice(0, 3) : []);
    const names = [...r.classes, ...(Array.isArray(r.subjects) ? r.subjects : [])].map(obj)
      .map((c) => (c && typeof c.name === "string" ? c.name.slice(0, 20) + (teachers(c).length ? `（${teachers(c).map((t) => t.slice(0, 10)).join("、")}）` : "") : null))
      .filter((n): n is string => !!n);
    const trial = obj(r.firstTrial);
    const entry = typeof trial?.entry === "string" && trial.entry.startsWith("https://") ? `；首次體驗可由此預約：${trial.entry}` : "";
    if (!names.length) return `近期沒有開放會員預約的課程${entry}`;
    return `本店近期的課程：${names.slice(0, 8).join("、")}${names.length > 8 ? ` 等 ${names.length} 項` : ""}${entry}`;
  },
  get_my_course_bookings: (r) => {
    if (!Array.isArray(r.bookings)) return null;
    const rows = r.bookings.map(obj).filter((b): b is Result => !!b && isDate(b.date) && isTime(b.time));
    if (!rows.length) return "您查詢期間內沒有排定的課程";
    const shown = rows.slice(0, 5).map((b) => `${at(b.date, b.time)}${typeof b.className === "string" ? ` ${b.className.slice(0, 20)}` : ""}`
      + (typeof b.learner === "string" ? `（${b.learner.slice(0, 10)}）` : ""));
    // A truncated lookup is never presented as the whole schedule.
    const tail = r.more === true ? "；之後還有其他課程"
      : rows.length > shown.length ? ` 等 ${rows.length} 筆` : "";
    return `您的課程：${shown.join("、")}${tail}`;
  },
  get_my_course_balance: (r) => {
    if (!Array.isArray(r.cards)) return null;
    const cards = r.cards.map(obj).filter((c): c is Result => !!c && typeof c.plan === "string" && count(c.available) !== null
      && (c.unit === "堂" || c.unit === "點"));
    if (!cards.length) return "您目前沒有有效的課程方案";
    return `您的課程方案：${cards.slice(0, 4).map((c) => `「${c.plan}」可用 ${c.available} ${c.unit}`
      + (count(c.heldForUpcomingClasses) ? `（另有 ${c.heldForUpcomingClasses} ${c.unit}保留給接下來的課）` : "")
      + (fullDate(c.expiryDate) ? `，使用期限至 ${fullDate(c.expiryDate)}` : c.expiryDate === "無期限" ? "，無使用期限"
        : typeof c.expiryDate === "string" && /^首堂上課起算 \d{1,4} 天$/.test(c.expiryDate) ? `，使用期限${c.expiryDate}` : "")).join("；")}`;
  },
  // 美業 module (P4-1, read-only).
  get_beauty_available_times: (r) => {
    if (r.error || !isDate(r.date) || typeof r.service !== "string" || !Array.isArray(r.availableTimes)) return null;
    const times = r.availableTimes.filter(isTime);
    const what = `${String(r.service).slice(0, 20)}${r.firstTrial === true ? "（首次體驗）" : ""}`
      + (typeof r.technician === "string" && r.technician !== "不指定" ? `，${r.technician.slice(0, 10)}` : "");
    if (!times.length) return `${day(r.date)}${what}目前沒有可預約的時間`;
    const shown = times.slice(0, 8);
    return `${day(r.date)}${what}目前可預約：${shown.join("、")}${times.length > shown.length ? ` 等 ${times.length} 個時間` : ""}`;
  },
  // P4-2: times a booking can move to (same service and technician).
  get_beauty_reschedule_times: (r) => {
    if (r.error || !isDate(r.date) || !Array.isArray(r.availableTimes)) return null;
    const from = obj(r.from), times = r.availableTimes.filter(isTime);
    const what = `${at(from?.date, from?.time) ?? "這筆"}${typeof r.service === "string" ? ` ${r.service.slice(0, 20)}` : ""} 的預約`;
    if (!times.length) return `${what}在 ${day(r.date)}目前沒有可改的時間`;
    const shown = times.slice(0, 8);
    return `${what}在 ${day(r.date)}可改到：${shown.join("、")}${times.length > shown.length ? ` 等 ${times.length} 個時間` : ""}`;
  },
  get_my_beauty_bookings: (r) => {
    if (!Array.isArray(r.bookings)) return null;
    const rows = r.bookings.map(obj).filter((b): b is Result => !!b && isDate(b.date) && isTime(b.time));
    if (!rows.length) return "您目前沒有尚未開始的預約";
    const shown = rows.slice(0, 5).map((b) => `${at(b.date, b.time)}${typeof b.service === "string" ? ` ${b.service.slice(0, 20)}` : ""}`
      + (typeof b.person === "string" ? `（${b.person.slice(0, 10)}）` : ""));
    // A truncated lookup is never presented as every booking.
    const tail = r.more === true ? "；之後還有其他預約" : rows.length > shown.length ? ` 等 ${rows.length} 筆` : "";
    return `您的預約：${shown.join("、")}${tail}`;
  },
  get_my_beauty_plans: (r) => {
    if (!Array.isArray(r.plans)) return null;
    const plans = r.plans.map(obj).filter((p): p is Result => !!p && typeof p.plan === "string" && count(p.available) !== null);
    if (!plans.length) return "您目前沒有有效的方案";
    const shown = plans.slice(0, 4).map((p) => `「${String(p.plan).slice(0, 20)}」可用 ${p.available} 次`
      + (count(p.heldForUpcomingBookings) ? `（另有 ${p.heldForUpcomingBookings} 次保留給接下來的預約）` : "")
      + (fullDate(p.expiryDate) ? `，使用期限至 ${fullDate(p.expiryDate)}` : ""));
    const tail = r.morePlans === true || plans.length > shown.length ? "；另有其他方案" : "";
    return `您的方案：${shown.join("；")}${tail}`;
  },
  report_cannot_attend: (r) => {
    const when = at(r.date, r.time);
    // A makeup booking marked no-show never issues another makeup credit: the generic policy text would say it
    // does, so the exception the tool reports wins (Codex P2).
    const outcome = r.makeupBooking === true && r.action === "NO_SHOW_MAKEUP" ? "依門市規則記為未到並扣堂；補課預約未到不會再發放補課券"
      : typeof r.outcome === "string" ? r.outcome.slice(0, 60) : null;
    if (r.executed === true && when && outcome) return `已為您處理 ${when} 的預約：${outcome}`;
    if (r.executed !== true && r.managerNotified === true && count(r.absent))
      return `已通知店長：${when ? `${when} 的預約` : "這筆預約"}有 ${r.absent} 位無法前來，原預約目前維持不變`;
    return notified(r, when ? `您無法前來 ${when} 的預約` : null) ?? awaiting(r, when && outcome ? `${when} 的預約依門市規則將「${outcome}」，` : null);
  },
  request_booking_change: (r) => (r.managerNotified === true ? "已把您的預約需求通知店長，原預約維持不變，店長確認後會回覆您" : null),
  report_late_arrival: (r) => (r.managerNotified === true ? `已通知門市您會晚到${isTime(r.slotTime) ? `，原預約 ${r.slotTime} 維持不變` : ""}` : null),
  book_appointment: (r) => {
    const when = at(r.date, r.time);
    if (r.executed === true && when) return `已為您預約 ${when}${count(r.people) ? `，${r.people} 位` : ""}`;
    return awaiting(r, when ? `${when}${count(r.people) ? `（${r.people} 位）` : ""}的預約，` : null);
  },
  reschedule_booking: (r) => {
    const to = obj(r.to);
    const when = at(to?.date, to?.time);
    if (r.executed === true && when) return `已將您的預約改到 ${when}`;
    return notified(r, when ? `您想改到 ${when}` : null) ?? awaiting(r, when ? `改到 ${when}，` : null);
  },
  change_booking_people: (r) => {
    const when = at(r.date, r.time);
    if (r.executed === true && when && count(r.to)) return `已將 ${when} 的預約調整為 ${r.to} 位`;
    return notified(r, when && count(r.to) ? `${when} 的預約想調整為 ${r.to} 位` : null)
      ?? awaiting(r, when && count(r.to) ? `${when} 的預約調整為 ${r.to} 位，` : null);
  },
  move_some_people: (r) => {
    const to = obj(r.to);
    const when = at(to?.date, to?.time);
    if (r.executed === true && when && count(r.moving)) return `已將 ${r.moving} 位改到 ${when}${count(r.staying) ? `，其餘 ${r.staying} 位維持原時段` : ""}`;
    return notified(r, when && count(r.moving) ? `${r.moving} 位想改到 ${when}` : null)
      ?? awaiting(r, when && count(r.moving) ? `${r.moving} 位改到 ${when}，` : null);
  },
  request_human_support: (r) => (r.handedOver === true ? "已幫您轉給門市人員，門市人員會接手這段對話"
    : r.requestRecorded === true ? "已把您的需求轉給門市人員，門市會再與您聯繫（目前尚未確認結果）" : null),
  relay_customer_request: (r) => (r.requestRecorded === true ? "已把您的需求轉給門市，門市確認後會再與您聯繫（目前尚未確認結果）" : null),
  // D long-term memory: stated only from the tool's own saved / deleted result (a proposal awaiting consent says nothing).
  remember_preference: (r) => (r.saved === true && typeof r.label === "string" && typeof r.value === "string"
    ? `已${r.corrected === true ? "更正" : "記住"}您的${r.label}：${r.value}` : null),
  forget_memory: (r) => (r.deleted === true ? (r.all === true ? "已刪除本店記住的您的所有偏好" : "已刪除您指定的偏好") : null),
};

// Tools that write bookings or entitlements, and the outcomes that establish nothing changed. Any other result of
// these tools without `executed:true` (e.g. 「service_unavailable」 after a booking may have committed, or an
// unexpected error code) is treated as uncertain, so earlier lookups are not stated as current (Codex P2).
const WRITERS = new Set(["book_appointment", "reschedule_booking", "change_booking_people", "move_some_people", "report_cannot_attend"]);
const NO_CHANGE_ERRORS = new Set(["ALREADY_BOOKED", "ALREADY_PROCESSED", "BOOKING_NOT_ACTIVE", "BOOKING_NOT_FOUND", "INSUFFICIENT_ENTITLEMENT",
  // Course module (P2-2): the member action refused (its transaction rolled back), or the store's rules relay it.
  "BOOKING_REFUSED", "CLASS_CHOICE_NEEDED", "CUTOFF_PASSED", "PLAN_CHOICE_NEEDED", "SELF_SERVICE_CLOSED", "SESSION_NOT_FOUND",
  "INVALID_INPUT", "MEMBER_LOGIN_REQUIRED", "MOVE_ALL", "NO_CHANGE", "PARTIAL_USE_CHANGE_PEOPLE", "PEOPLE_EXCEEDS_BOOKING",
  "SLOT_NOT_AVAILABLE", "STORE_NOT_ACCEPTING",
  // 美業 module (P4-2): refused before the booking service is called.
  "ADD_ON_CHOICE_NEEDED", "ADD_ON_NOT_FOUND", "MEMBER_PORTAL_UNAVAILABLE", "PLAN_NOT_USABLE", "PLAN_REQUIRED", "SERVICE_NOT_FOUND",
  "TECHNICIAN_AMBIGUOUS", "TECHNICIAN_DOES_NOT_OFFER_SERVICE", "TECHNICIAN_NOT_FOUND", "TRIAL_NOT_OFFERED"]);
/** Booking-flow refusals that may have committed (the booking tool replays them with the same request key). */
const UNCERTAIN_STATUSES = new Set(["service_unavailable", "makeup_unavailable"]);
function changedNothing(r: Result) {
  // Previews, confirmations and manager notices (sent or not) never touch the booking.
  if (r.preview === true || r.needsCustomerConfirmation === true || typeof r.managerNotified === "boolean" || r.wouldNotifyManager === true
    || r.bookingChanged === false) return true;
  const error = typeof r.error === "string" ? r.error : null;
  if (!error) return false;
  // Lower-case statuses are the booking flows' own refusals, except the ones that may have committed.
  return NO_CHANGE_ERRORS.has(error) || (/^[a-z_]+$/.test(error) && !UNCERTAIN_STATUSES.has(error));
}

/**
 * The partial-result summary for a store AI tool, or undefined when the tool has none (e.g. knowledge reads).
 * A fact about one booking carries its id and whether the change completed, so a completed change replaces an
 * earlier manager notice or pending confirmation about the same booking in the reply.
 */
export function storeAiToolFact(toolName: string) {
  const summarize = SUMMARIES[toolName];
  return summarize ? (text: string): PartialFact | null => {
    const r = parseStoreAiToolResult(text);
    const line = r?.error === "RESCHEDULE_SLOT_CHOICE_REQUIRED"
      ? "原預約維持不變。請告訴我您想改到哪一天、幾點。"
      : r ? summarize(r) : null;
    // An unreadable result of a writing tool cannot prove nothing changed.
    if (!r) return WRITERS.has(toolName) ? { text: "", uncertain: true } : null;
    // A change that completed without a wordable fact still marks earlier lookups as stale.
    if (!line && r.executed === true) return { text: "", done: true };
    if (WRITERS.has(toolName) && r.executed !== true && !changedNothing(r)) return { text: line ?? "", uncertain: true };
    if (!line) return null;
    return { text: line, ...(typeof r.bookingId === "string" ? { subject: `booking:${r.bookingId}` } : {}), done: r.executed === true };
  } : undefined;
}

/**
 * AI 數位店長 (AI Native Framework E): what the store AI completed this turn, counted only from each tool's own
 * success result (an executed change, a recorded need, a handover, a manager notice). Codes and counts only.
 */
export const STORE_AI_WORK_LABELS = {
  booking_created: "建立預約", booking_rescheduled: "改期", booking_moved: "部分人數改時段", people_changed: "調整人數",
  booking_cancelled: "取消預約", no_show_recorded: "記為未到", request_relayed: "轉達顧客需求", human_handoff: "轉接真人",
  manager_notified: "通知店長", leave_recorded: "請假",
} as const;
export type StoreAiWork = keyof typeof STORE_AI_WORK_LABELS;
export function completedStoreWork(calls: { name: string; text: string }[]): Partial<Record<StoreAiWork, number>> {
  const done: Partial<Record<StoreAiWork, number>> = {};
  const add = (work: StoreAiWork) => { done[work] = (done[work] ?? 0) + 1; };
  for (const call of calls) {
    const r = parseStoreAiToolResult(call.text);
    if (!r) continue;
    if (r.executed === true) {
      const work: StoreAiWork | null = call.name === "book_appointment" ? "booking_created" : call.name === "reschedule_booking" ? "booking_rescheduled"
        : call.name === "move_some_people" ? (r.alreadyDone === true ? null : "booking_moved") : call.name === "change_booking_people" ? "people_changed"
        : call.name === "report_cannot_attend" ? (r.action === "CANCEL" ? "booking_cancelled" : r.action === "LEAVE" ? "leave_recorded" : "no_show_recorded") : null;
      if (work) add(work);
    } else if (call.name === "relay_customer_request") {
      // A new need only: a supplement to, or a repeat of, a recorded need is not another request.
      if (r.requestRecorded === true && r.alreadyRecorded !== true && r.updated !== true) add("request_relayed");
    } else if (call.name === "request_human_support") {
      if (r.handedOver === true && r.alreadyWaiting !== true) add("human_handoff");
      else if (r.requestRecorded === true && r.alreadyRecorded !== true) add("request_relayed");
    } else if (r.managerNotified === true) add("manager_notified");
  }
  return done;
}

