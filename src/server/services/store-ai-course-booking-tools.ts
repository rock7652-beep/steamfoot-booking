import "server-only";
import { prisma } from "@/lib/db";
import { coursePrisma } from "@/lib/course-db";
import { formatTWDateTime, isAnalysisDate, parseTaipeiDateTime, toLocalDateStr } from "@/lib/date-utils";
import type { AiButlerSettings } from "@/lib/ai-butler-settings";
import { courseSelfBookingEnabled, courseSelfLeaveEnabled, courseSelfRescheduleEnabled } from "@/lib/course-self-booking";
import { courseLeaveDebitMessage } from "@/lib/course-leave-message";
import { runAsVerifiedChannelCustomer } from "@/lib/verified-channel-customer";
import { getCourseActiveCards } from "@/server/queries/course-balance-summary";
import { courseMemberOpenSessionWhere, readSportsSessionRules } from "@/server/queries/course-member-reads";
import type { AiDialogueTool } from "./brand-ai-provider";
import type { StoreAiCustomer } from "./store-ai-customer-tools";
import { storeAiConfirmation, storeAiRequestUuid, type StoreAiSession } from "./store-ai-operation";

type CardScope = { templateIds: string[]; termSessionIds: string[] };
/** What each card was set up for, by class name, so "can I use it for this class" is answered from the record. */
export async function courseCardScopes(storeId: string, cards: CardScope[], course: typeof coursePrisma = coursePrisma) {
  const ids = [...new Set(cards.flatMap((c) => c.templateIds))];
  const rows = ids.length ? await course.courseTemplate.findMany({ where: { storeId, id: { in: ids } }, select: { id: true, name: true } }) : [];
  const names = new Map(rows.map((t) => [t.id, t.name]));
  return (card: CardScope) => {
    if (card.termSessionIds.length) return "僅限期課指定課次";
    if (!card.templateIds.length) return "不限課程";
    const found = [...new Set(card.templateIds.flatMap((id) => names.get(id) ?? []))];
    return found.length ? found.slice(0, 12) : "適用課程需由門市確認";
  };
}

// Server-issued ids (e.g. music makeup cards 「music-leave-card:…」); bounded like the member actions' own validation.
const ID = /^[^\s]{1,100}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** A class start the model read from the schedule (台灣日期與時間), or null. */
const startOf = (date: unknown, time: unknown) => (typeof date === "string" && isAnalysisDate(date) && typeof time === "string" && TIME.test(time) ? parseTaipeiDateTime(date, time) : null);
type Rule = { selfBookingEnabled: boolean; selfLeaveEnabled: boolean; selfRescheduleEnabled?: boolean; cancellationLeadMinutes: number } | null;
type CourseBookingDeps = { database?: typeof prisma; course?: typeof coursePrisma; now?: () => number };

const requestUuid = storeAiRequestUuid;
const when = (startsAt: Date) => ({ date: toLocalDateStr(startsAt), time: formatTWDateTime(startsAt).slice(11) });

/**
 * Course store work for a verified member (AI 全產業共用 Framework P2-2): booking a class, rescheduling and taking
 * leave run through the member portal's own actions, as that member (verified channel scope). Self-service switches,
 * cutoffs, booking window, card rights, capacity, debit rules (e.g. a music group leave), audit, notices and the
 * waitlist all stay in those actions; the AI never decides them and the store sets nothing twice.
 *
 * Smart confirmation (shared flow): a clear request runs directly while the member could still undo it for free
 * (self-leave open and before the store's cancellation cutoff, and no debit); otherwise the member confirms the
 * previewed details in a later message. What the store has not opened for self-service is relayed to the store
 * (relayNeeded), never done by the AI.
 */
export function storeAiCourseBookingTools(input: {
  storeId: string; storeSlug: string; settings: Pick<AiButlerSettings, "capabilities">; customer: StoreAiCustomer; session: StoreAiSession;
  music: () => Promise<boolean>; ownBooking: (bookingId: string) => Promise<OwnCourseBooking | null>;
} & CourseBookingDeps): AiDialogueTool[] {
  const { storeId, storeSlug, settings, customer, session, music, ownBooking, course = coursePrisma, now = Date.now } = input;
  const caps = settings.capabilities;
  const userId = customer.userId;
  // Booking changes act as the member's own login account; a member without one is helped by the store (relay).
  if (!userId) return [];
  const tools: AiDialogueTool[] = [];
  const afterLookup = caps.own_bookings ? { requires: "get_my_course_bookings" } : {};
  // What confirm means is stated once, in the dialogue instructions (confirm=true; a question previews with false).
  const confirmParam = { type: "boolean" };
  const dateTime = { date: { type: "string", description: "YYYY-MM-DD" }, time: { type: "string", description: "HH:mm" } };
  const asMember = <T>(work: () => Promise<T>) => runAsVerifiedChannelCustomer({ userId, customerId: customer.customerId, name: customer.name, storeId, storeSlug }, work);
  const readRule = async (): Promise<Rule> => {
    const rule = await course.courseBookingRule.findUnique({ where: { storeId },
      select: { selfBookingEnabled: true, selfLeaveEnabled: true, selfRescheduleEnabled: true, cancellationLeadMinutes: true } });
    return rule && { ...rule, selfRescheduleEnabled: rule.selfRescheduleEnabled ?? undefined };
  };
  /**
   * The classes starting at this time that a member can see (the member portal's own visibility: public active
   * course, open, not a sports-assigned class), narrowed by the requested name or course in the query itself (Codex).
   */
  const classesAt = async (startsAt: Date, only: { name?: string; templateId?: string } = {}) => {
    const assigned = (await readSportsSessionRules(storeId)).filter((r) => r.enrollment === "ASSIGNED").map((r) => r.sessionId);
    const found = await course.courseSession.findMany({
      where: { ...courseMemberOpenSessionWhere(storeId, { start: startsAt, end: startsAt }, assigned),
        ...(only.name ? { nameSnapshot: { contains: only.name } } : {}), ...(only.templateId ? { templateId: only.templateId } : {}) },
      select: { id: true, templateId: true, nameSnapshot: true, startsAt: true, pointCost: true, template: { select: { classType: true } } },
      orderBy: [{ nameSnapshot: "asc" }, { id: "asc" }], take: 10 });
    // An exact name wins over partial matches (「瑜伽」 must not also pick 「空中瑜伽」 at the same time; Codex).
    const exact = only.name ? found.filter((c) => c.nameSnapshot === only.name) : [];
    return exact.length ? exact : found;
  };
  /**
   * What a later leave from this class would cost the member (the portal's own leave wording), or null when free.
   * A music group lesson's leave still debits, so booking or moving into one is not freely reversible (Codex P1).
   */
  const leaveDebit = async (classType: string | null | undefined, unit: string, cost: number) => {
    const text = (await music()) ? courseLeaveDebitMessage(true, { classType, unit, cost }) : null;
    return text && !/不扣堂/.test(text) ? text : null;
  };
  const beforeCutoff = (rule: Rule, startsAt: Date) => startsAt.getTime() - (rule?.cancellationLeadMinutes ?? 0) * 60_000 > now();
  /** The one rule a member's own undo follows: self-leave open and before the store's cancellation cutoff. */
  const undoable = (rule: Rule, startsAt: Date) => courseSelfLeaveEnabled(rule) && beforeCutoff(rule, startsAt);
  const cutoffText = (rule: Rule) => rule?.cancellationLeadMinutes ? `開課前 ${rule.cancellationLeadMinutes} 分鐘` : "開課";
  const relay = (error: string, reason: string, facts: Record<string, unknown> = {}) => ({ text: JSON.stringify({ executed: false, error, relayNeeded: true, ...facts,
    reason: `${reason}；AI 不代為處理，請用轉達顧客需求（relay_customer_request）記錄給門市確認，原預約維持不變` }) });
  const askToConfirm = (facts: Record<string, unknown>, reason: string) => ({ text: JSON.stringify({ executed: false, needsCustomerConfirmation: true, ...facts,
    reason: `${reason}，請顧客確認後再執行` }) });
  const refused = (reason: unknown, facts: Record<string, unknown> = {}) => ({ text: JSON.stringify({ executed: false, error: "BOOKING_REFUSED", ...facts,
    reason: typeof reason === "string" && reason ? reason.slice(0, 120) : "門市規則不允許這次異動，請聯繫門市" }) });

  if (caps.create_booking) {
    const create = storeAiConfirmation(session, "pendingBooking", now);
    tools.push({
      name: "book_appointment",
      description: "幫本人預約課表上的一堂課；planId 先帶 null，需選方案時會回傳選項。",
      parameters: { type: "object", additionalProperties: false,
        properties: { ...dateTime, className: { type: ["string", "null"], description: "同時段多堂課時填課名" },
          planId: { type: ["string", "null"] }, confirm: confirmParam },
        required: ["date", "time", "className", "planId", "confirm"] },
      sourceId: "tool-booking-change",
      run: async (args) => {
        const { date, time, className, planId, confirm } = (args ?? {}) as { date?: unknown; time?: unknown; className?: unknown; planId?: unknown; confirm?: unknown };
        const startsAt = startOf(date, time);
        if (!startsAt || (className !== null && className !== undefined && typeof className !== "string")
          || (planId !== null && planId !== undefined && (typeof planId !== "string" || !ID.test(planId))))
          return { text: JSON.stringify({ executed: false, error: "INVALID_INPUT" }) };
        const name = typeof className === "string" && className.trim() ? className.trim().slice(0, 100) : undefined;
        const [rule, named] = await Promise.all([readRule(), classesAt(startsAt, { name })]);
        // Same-named classes at one time (other coach or room) cannot be told apart by name: the store arranges it (Codex).
        if (named.length > 1 && new Set(named.map((c) => c.nameSnapshot)).size === 1)
          return relay("CLASS_CHOICE_NEEDED", "這個時間有多堂同名課程，需由門市協助安排", { className: named[0].nameSnapshot, ...when(startsAt) });
        if (named.length !== 1) return { text: JSON.stringify(named.length ? { executed: false, error: "CLASS_CHOICE_NEEDED", classes: [...new Set(named.map((c) => c.nameSnapshot))] }
          : { executed: false, error: "SESSION_NOT_FOUND", reason: "這個時間沒有這堂課，請先查詢課表" }) };
        const target = named[0], sessionId = target.id;
        const facts = { className: target.nameSnapshot, ...when(target.startsAt), people: 1 };
        if (!courseSelfBookingEnabled(rule)) return relay("SELF_SERVICE_CLOSED", "門市未開放會員自行預約", facts);
        if (await course.courseBooking.findFirst({ where: { storeId, sessionId, customerId: customer.customerId, status: "RESERVED" }, select: { id: true } }))
          return { text: JSON.stringify({ executed: false, error: "ALREADY_BOOKED", ...facts, reason: "本人已預約這堂課" }) };
        const cards = (await getCourseActiveCards(storeId, customer.customerId, await music())).filter((c) => c.available > 0);
        const card = typeof planId === "string" ? cards.find((c) => c.id === planId) : cards.length === 1 ? cards[0] : undefined;
        if (!cards.length) return { text: JSON.stringify({ executed: false, error: "INSUFFICIENT_ENTITLEMENT", ...facts, reason: "沒有可使用的有效方案，需先購買方案或聯繫門市" }) };
        const usableFor = card ? null : await courseCardScopes(storeId, cards, course);
        if (!card) return { text: JSON.stringify({ executed: false, error: "PLAN_CHOICE_NEEDED", ...facts, reason: "請顧客選擇要使用的方案",
          plans: cards.slice(0, 6).map((c) => ({ planId: c.id, plan: c.name, available: c.available, unit: c.unit === "SESSION" ? "堂" : "點", usableFor: usableFor?.(c) })) }) };
        // Same cost the reservation stores (music: a lesson card is 1 lesson, points follow the class price; Codex).
        const debit = await leaveDebit(target.template.classType, card.unit, card.unit === "SESSION" ? 1 : target.pointCost);
        const free = !debit && undoable(rule, target.startsAt);
        // The preview carries the same consequence as the confirmation, so a later confirm covers it (Codex).
        const consequence = free ? null : debit ? `預約後若請假：${debit.replace(/。$/, "")}`
          : courseSelfLeaveEnabled(rule) ? `已過${cutoffText(rule)}的取消截止時間，預約後無法自行取消` : "門市未開放自行請假，預約後需由門市取消";
        // The consequence is part of what was confirmed: if it changes (e.g. the cancel cutoff passes), preview again (Codex).
        const details = { date: facts.date, time: facts.time, people: 1, target: `${sessionId}:${card.id}:${consequence ?? "free"}` };
        if (confirm !== true || !(create.confirmedEarlier("CREATE", details) || (!session.requirePreview && free))) {
          create.remember("CREATE", details);
          const preview = { ...facts, plan: card.name, ...(debit ? { leaveRule: debit } : {}) };
          return confirm === true && consequence ? askToConfirm(preview, consequence)
            : { text: JSON.stringify({ executed: false, preview: true, ...preview, ...(consequence ? { consequence } : {}) }) };
        }
        const pending = create.remember("CREATE", details);
        const { createMemberCourseBooking } = await import("@/server/actions/course-members");
        const result = await asMember(() => createMemberCourseBooking({ sessionId, cardId: card.id, customerId: customer.customerId, notes: "",
          requestKey: requestUuid("store-ai-course-create", storeId, customer.customerId, sessionId, card.id, pending.at) }));
        create.clear();
        if (!result.success) return refused(result.error, facts);
        const booking = "bookingUpdates" in result ? result.bookingUpdates[0] : undefined;
        return { text: JSON.stringify({ executed: true, bookingId: booking?.id, ...facts, plan: card.name }) };
      },
    });
  }

  if (caps.reschedule_booking) {
    const move = storeAiConfirmation(session, "pendingBooking", now);
    tools.push({
      name: "reschedule_booking",
      ...afterLookup,
      description: "把本人一筆課程預約改到同一課程的另一時段。",
      parameters: { type: "object", additionalProperties: false,
        properties: { bookingId: { type: "string" }, ...dateTime, confirm: confirmParam },
        required: ["bookingId", "date", "time", "confirm"] },
      sourceId: "tool-booking-change",
      run: async (args) => {
        const { bookingId, date, time, confirm } = (args ?? {}) as { bookingId?: unknown; date?: unknown; time?: unknown; confirm?: unknown };
        const startsAt = startOf(date, time);
        if (typeof bookingId !== "string" || !ID.test(bookingId) || !startsAt) return { text: JSON.stringify({ executed: false, error: "INVALID_INPUT" }) };
        const [rule, booking] = await Promise.all([readRule(), ownBooking(bookingId)]);
        if (!booking) return { text: JSON.stringify({ executed: false, error: "BOOKING_NOT_FOUND" }) };
        // The member portal moves a booking within the same course only (the action checks it again).
        const targets = await classesAt(startsAt, { templateId: booking.templateId });
        if (!targets.length) return { text: JSON.stringify({ executed: false, error: "SESSION_NOT_FOUND", reason: "新的時間沒有同一課程，請先查詢課表" }) };
        // Several classes of this course at one time (other coach or room): never pick one for the member (Codex).
        if (targets.length > 1) return relay("CLASS_CHOICE_NEEDED", "新的時間有多堂同一課程，需由門市協助安排",
          { bookingId, className: booking.className, from: when(booking.startsAt), to: when(startsAt) });
        const [target] = targets, sessionId = target.id;
        const facts = { bookingId, className: booking.className, from: when(booking.startsAt), to: when(target.startsAt), people: 1 };
        if (!courseSelfRescheduleEnabled(rule)) return relay("SELF_SERVICE_CLOSED", "門市未開放會員自行改期", facts);
        if (!beforeCutoff(rule, booking.startsAt))
          return relay("CUTOFF_PASSED", `原課程已過${cutoffText(rule)}的異動截止時間`, facts);
        // Moving again later is free while the new class is still before the cutoff (and self-leave is open).
        const debit = await leaveDebit(target.template.classType, booking.unit, booking.cost);
        const free = !debit && undoable(rule, target.startsAt);
        const consequence = free ? null : debit ? `改期後若請假：${debit.replace(/。$/, "")}`
          : courseSelfLeaveEnabled(rule) ? `新時段已過${cutoffText(rule)}的取消截止時間，改期後無法自行取消或再改` : "門市未開放自行請假，改期後需由門市取消";
        const details = { bookingId, ...facts.to, people: 1, target: `${sessionId}:${consequence ?? "free"}` };
        if (confirm !== true || !(move.confirmedEarlier("RESCHEDULE", details) || (!session.requirePreview && free))) {
          move.remember("RESCHEDULE", details);
          const preview = { ...facts, ...(debit ? { leaveRule: debit } : {}) };
          return confirm === true && consequence ? askToConfirm(preview, consequence)
            : { text: JSON.stringify({ executed: false, preview: true, ...preview, ...(consequence ? { consequence } : {}) }) };
        }
        const { rescheduleMemberCourseBooking } = await import("@/server/actions/course-booking-notification");
        const result = await asMember(() => rescheduleMemberCourseBooking({ bookingId, sessionId }));
        move.clear();
        if (!result.success) return refused(result.error, facts);
        return { text: JSON.stringify({ executed: true, ...facts, bookingId: "bookingId" in result ? result.bookingId : bookingId }) };
      },
    });
  }

  if (caps.cancel_booking) {
    const leave = storeAiConfirmation(session, "pending", now);
    tools.push({
      name: "report_cannot_attend",
      ...afterLookup,
      description: "本人一筆課程預約無法上課時請假或取消（依門市規則）。",
      parameters: { type: "object", additionalProperties: false,
        properties: { bookingId: { type: "string" }, confirm: confirmParam }, required: ["bookingId", "confirm"] },
      sourceId: "tool-booking-change",
      run: async (args) => {
        const { bookingId, confirm } = (args ?? {}) as { bookingId?: unknown; confirm?: unknown };
        if (typeof bookingId !== "string" || !ID.test(bookingId)) return { text: JSON.stringify({ executed: false, error: "INVALID_INPUT" }) };
        const [rule, booking, isMusic] = await Promise.all([readRule(), ownBooking(bookingId), music()]);
        if (!booking) return { text: JSON.stringify({ executed: false, error: "BOOKING_NOT_FOUND" }) };
        const action = isMusic && booking.hasCard ? "LEAVE" : "CANCEL";
        const facts = { bookingId, className: booking.className, ...when(booking.startsAt), people: 1, action };
        if (!courseSelfLeaveEnabled(rule)) return relay("SELF_SERVICE_CLOSED", "門市未開放會員自行請假", facts);
        if (!undoable(rule, booking.startsAt)) return relay("CUTOFF_PASSED", `已過${cutoffText(rule)}的請假截止時間`, facts);
        // The member portal's own leave wording (display only; the transaction decides the debit).
        const debit = isMusic ? courseLeaveDebitMessage(true, { classType: booking.classType, unit: booking.unit, cost: booking.cost }) : null;
        const free = !debit || /不扣堂/.test(debit);
        const outcome = action === "LEAVE" ? `已請假${debit ? `；${debit}` : ""}` : "已取消，保留的堂數／點數退回方案";
        const details = { bookingId, date: facts.date, time: facts.time, people: 1 };
        if (confirm !== true || !(leave.confirmedEarlier(action, details) || (!session.requirePreview && free))) {
          leave.remember(action, details);
          return confirm === true ? askToConfirm({ ...facts, outcome: debit }, debit ?? "這次請假依門市規則處理")
            : { text: JSON.stringify({ executed: false, preview: true, ...facts, ...(debit ? { outcome: debit } : {}) }) };
        }
        const { updateCourseBookingStatus } = await import("@/server/actions/course-members");
        const result = await asMember(() => updateCourseBookingStatus({ bookingId, status: "CANCELLED", member: true }));
        leave.clear();
        if (!result.success) return refused(result.error, facts);
        return { text: JSON.stringify({ executed: true, ...facts, outcome }) };
      },
    });
  }
  return tools;
}

export type OwnCourseBooking = { id: string; templateId: string; startsAt: Date; className: string; classType: string | null; unit: string; cost: number; hasCard: boolean };
