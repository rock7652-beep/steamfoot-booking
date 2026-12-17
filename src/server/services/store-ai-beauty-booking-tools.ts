import "server-only";
import { beautyPrisma } from "@/lib/beauty-db";
import { formatTWDateTime, isAnalysisDate, parseTaipeiDateTime, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import type { AiButlerSettings } from "@/lib/ai-butler-settings";
import { runAsVerifiedChannelCustomer } from "@/lib/verified-channel-customer";
import { settings as beautySettings } from "@/server/beauty/booking";
import type { Prisma } from "../../../generated/beauty-client";
import type { AiDialogueTool } from "./brand-ai-provider";
import type { StoreAiCustomer } from "./store-ai-customer-tools";
import { isBeautyServiceAddOnsEnabled } from "./add-on-access";
import { BEAUTY_ADD_ON_PARAM, BEAUTY_FIRST_TRIAL_PARAM, beautyAddOnChoice, beautyTechnicianFor, beautyUsableCards } from "./store-ai-beauty-tools";
import { storeAiConfirmation, storeAiRequestUuid, type StoreAiSession } from "./store-ai-operation";

/**
 * 美業 store work for a verified member (P4-2): booking a service, rescheduling and cancelling run through the 美業
 * member portal's own actions (bookBeautyParty / moveBeautyAppointment / changeBeautyStatus), as that member, inside
 * the verified channel scope. Self-service switches, cutoffs, booking window, technician schedules and services,
 * resource capacity, plan rights, policy revision, the store lock, idempotency, notices and the audit trail all stay in
 * those actions; the AI decides none of them and the store sets nothing twice.
 *
 * Shared smart confirmation: a clear request runs directly while the member could still cancel it for free (self-cancel
 * open and before the store's cutoff; cancelling never deducts a 美業 plan); otherwise the member confirms the previewed
 * details in a later message. What the store has not opened for self-service is relayed to the store, never done here.
 */
const ID = /^[^\s]{1,100}$/;
const TIME = /^([01]\d|2[0-3]):(00|30)$/;
const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
const ntd = (n: number) => "NT$" + n.toLocaleString("en-US");
const when = (startsAt: Date) => {
  const date = toLocalDateStr(startsAt);
  return { date, weekday: `週${WEEKDAYS[parseTaiwanDateToDbDate(date).getUTCDay()]}`, time: formatTWDateTime(startsAt).slice(11) };
};
const tx = (beauty: typeof beautyPrisma) => beauty as unknown as Prisma.TransactionClient;

type Deps = { beauty?: typeof beautyPrisma; now?: () => number;
  /** The member portal's actions (tests inject them). */
  actions?: () => Promise<Pick<typeof import("@/server/actions/beauty"), "bookBeautyParty" | "moveBeautyAppointment" | "changeBeautyStatus" | "readBeautyMoveSlots">> };

export function storeAiBeautyBookingTools(input: {
  storeId: string; storeSlug: string; settings: Pick<AiButlerSettings, "capabilities">; customer: StoreAiCustomer; session: StoreAiSession;
  /** The member portal's own read gate (module, store, member portal), checked before any work. */
  portalOpen: () => Promise<boolean>;
} & Deps): AiDialogueTool[] {
  const { storeId, storeSlug, settings, customer, session, portalOpen, beauty = beautyPrisma, now = Date.now } = input;
  const actions = input.actions ?? (() => import("@/server/actions/beauty"));
  const caps = settings.capabilities;
  const userId = customer.userId;
  // Booking changes act as the member's own login account; a member without one is helped by the store (relay).
  if (!userId) return [];
  const tools: AiDialogueTool[] = [];
  const afterLookup = caps.own_bookings ? { requires: "get_my_beauty_bookings" } : {};
  // What confirm means is stated once, in the dialogue instructions (confirm=true; a question previews with false).
  const confirmParam = { type: "boolean" };
  const dateTime = { date: { type: "string", description: "台灣日期 YYYY-MM-DD" }, time: { type: "string", description: "HH:mm（整點或半點）" } };
  const asMember = <T>(work: () => Promise<T>) => runAsVerifiedChannelCustomer({ userId, customerId: customer.customerId, name: customer.name, storeId, storeSlug }, work);
  const startOf = (date: unknown, time: unknown) => (typeof date === "string" && isAnalysisDate(date) && typeof time === "string" && TIME.test(time)
    ? parseTaipeiDateTime(date, time) : null);
  const policyOf = () => beautySettings(tx(beauty), storeId);
  type Policy = Awaited<ReturnType<typeof policyOf>>;
  const beforeCutoff = (policy: Policy, startsAt: Date) => startsAt.getTime() - policy.cancelLeadMinutes * 60_000 > now();
  const cutoffText = (policy: Policy) => policy.cancelLeadMinutes ? `開始前 ${policy.cancelLeadMinutes} 分鐘` : "開始";
  /** After this booking the member could still cancel it themselves, for free. */
  const consequenceOf = (policy: Policy, startsAt: Date, what: string) => policy.selfCancel && beforeCutoff(policy, startsAt) ? null
    : policy.selfCancel ? `已過${cutoffText(policy)}的取消期限，${what}後無法自行取消` : `門市未開放自行取消，${what}後需由門市取消`;
  /** The member's own reserved booking (the member portal's ownership: own or the group they booked). */
  const ownBooking = (bookingId: string) => beauty.beautyAppointment.findFirst({
    where: { id: bookingId, storeId, status: "RESERVED", OR: [{ customerId: customer.customerId }, { group: { customerId: customer.customerId } }] },
    select: { id: true, revision: true, startsAt: true, serviceName: true, cardId: true } });
  const json = (value: Record<string, unknown>) => ({ text: JSON.stringify(value) });
  const unavailable = () => json({ executed: false, error: "MEMBER_PORTAL_UNAVAILABLE", relayNeeded: true, reason: "門市目前未開放會員線上處理，請轉達門市" });
  const relay = (error: string, reason: string, facts: Record<string, unknown> = {}) => json({ executed: false, error, relayNeeded: true, ...facts,
    reason: `${reason}；AI 不代為處理，請用轉達顧客需求（relay_customer_request）記錄給門市確認，原預約維持不變` });
  const askToConfirm = (facts: Record<string, unknown>, reason: string) => json({ executed: false, needsCustomerConfirmation: true, ...facts, reason: `${reason}，請顧客確認後再執行` });
  const refused = (reason: unknown, facts: Record<string, unknown> = {}) => json({ executed: false, error: "BOOKING_REFUSED", ...facts,
    reason: typeof reason === "string" && reason ? reason.slice(0, 120) : "門市規則不允許這次異動，請聯繫門市" });

  if (caps.create_booking) {
    const create = storeAiConfirmation(session, "pendingBooking", now);
    tools.push({
      name: "book_appointment",
      description: "幫本人預約一項美業服務（先用 get_beauty_available_times 確認時間，首次體驗兩者的 firstTrial 一致）。technicianName 不指定為 null；planId 先帶 null，有多個方案可用時會回傳選項。",
      parameters: { type: "object", additionalProperties: false,
        properties: { ...dateTime, serviceName: { type: "string", description: "服務項目名稱" }, technicianName: { type: ["string", "null"] },
          planId: { type: ["string", "null"] }, addOnNames: BEAUTY_ADD_ON_PARAM, firstTrial: BEAUTY_FIRST_TRIAL_PARAM, confirm: confirmParam },
        required: ["date", "time", "serviceName", "technicianName", "planId", "addOnNames", "firstTrial", "confirm"] },
      sourceId: "tool-booking-change",
      run: async (args) => {
        const { date, time, serviceName, technicianName, planId, addOnNames, firstTrial, confirm } = (args ?? {}) as Record<string, unknown>;
        const trial = firstTrial === true;
        const startsAt = startOf(date, time);
        if (!startsAt || typeof serviceName !== "string" || (technicianName !== null && technicianName !== undefined && typeof technicianName !== "string")
          || (planId !== null && planId !== undefined && (typeof planId !== "string" || !ID.test(planId))))
          return json({ executed: false, error: "INVALID_INPUT", reason: "需要台灣日期、整點或半點的時間與服務名稱" });
        if (!(await portalOpen())) return unavailable();
        const [services, techs, policy] = await Promise.all([
          beauty.beautyService.findMany({ where: { storeId, active: true }, select: { id: true, name: true, revision: true, price: true, trialPrice: true, singlePriceConfigured: true, addOnGroups: true } }),
          beauty.beautyTechnician.findMany({ where: { storeId, active: true }, select: { id: true, name: true, serviceIds: true } }),
          policyOf(),
        ]);
        const service = services.find((s) => s.name === serviceName.trim());
        if (!service) return json({ executed: false, error: "SERVICE_NOT_FOUND", services: services.map((s) => s.name).slice(0, 40) });
        if (trial && service.trialPrice === null) return json({ executed: false, error: "TRIAL_NOT_OFFERED", service: service.name });
        const picked = beautyTechnicianFor(techs, technicianName, service.id);
        if (!picked.ok) return json({ executed: false, ...picked.result });
        const tech = picked.tech;
        const facts = { ...when(startsAt), people: 1, service: service.name, ...(trial ? { firstTrial: true } : {}), technician: tech?.name ?? "不指定" };
        if (!policy.selfBooking) return relay("SELF_SERVICE_CLOSED", "門市未開放會員自行預約", facts);
        const addOns = beautyAddOnChoice(await isBeautyServiceAddOnsEnabled(storeId) ? service.addOnGroups : [], addOnNames);
        if (!addOns.ok) return json({ executed: false, ...facts, ...addOns.result });
        const extra = addOns.names.length ? { addOns: addOns.names, ...(addOns.price ? { addOnPrice: ntd(addOns.price) } : {}) } : {};
        // Plans the member could use for this service at that time (the member portal's own rule, every matching plan
        // checked: not closed, covers the service, valid then, sessions left after those held). One is used; several, the member picks.
        // A first trial is paid at its trial price and never uses a plan; its eligibility is the booking service's own check.
        const usable = trial ? [] : await beautyUsableCards(beauty, storeId, customer.customerId, service.id, startsAt);
        const card = typeof planId === "string" ? usable.find((c) => c.id === planId) : usable.length === 1 ? usable[0] : undefined;
        if (typeof planId === "string" && !card) return json({ executed: false, error: "PLAN_NOT_USABLE", ...facts, reason: "這個方案不適用此服務或已無可用次數" });
        if (!card && usable.length > 1) return json({ executed: false, error: "PLAN_CHOICE_NEEDED", ...facts, reason: "請顧客選擇要使用的方案",
          plans: usable.slice(0, 6).map((c) => ({ planId: c.id, plan: c.name, available: c.available, expiryDate: toLocalDateStr(c.expiresAt) })) });
        // A service without a single-session price (charge rules) can only be booked with a plan, as in the member portal.
        if (!trial && !card && service.singlePriceConfigured === false)
          return relay("PLAN_REQUIRED", "此服務目前只能使用適用方案預約，本人沒有可用方案", facts);
        const payment = card ? { plan: card.name, ...(addOns.price ? { payment: "加購費用於門市付款" } : {}) }
          : trial ? { price: ntd((service.trialPrice ?? 0) + addOns.price), payment: "首次體驗價，於門市付款" }
          : { price: ntd(service.price + addOns.price), payment: "未使用方案，依服務價格於門市付款" };
        const consequence = consequenceOf(policy, startsAt, "預約");
        const details = { date: facts.date, time: facts.time, people: 1, target: `${service.id}:${service.revision}:${tech?.id ?? "any"}:${card?.id ?? (trial ? "trial" : "pay")}:${addOns.ids.join("+")}:${consequence ?? "free"}` };
        if (confirm !== true || !(create.confirmedEarlier("CREATE", details) || (!session.requirePreview && !consequence))) {
          create.remember("CREATE", details);
          const preview = { ...facts, ...extra, ...payment };
          return confirm === true && consequence ? askToConfirm(preview, consequence)
            : json({ executed: false, preview: true, ...preview, ...(consequence ? { consequence } : {}) });
        }
        const pending = create.remember("CREATE", details);
        const { bookBeautyParty } = await actions();
        const result = await asMember(() => bookBeautyParty("member", {
          requestKey: storeAiRequestUuid("store-ai-beauty-create", storeId, customer.customerId, facts.date, facts.time, details.target, pending.at),
          policyRevision: policy.revision, date: facts.date, time: facts.time,
          people: [{ serviceId: service.id, serviceRevision: service.revision, specifiedTechnicianId: tech?.id ?? null, cardId: card?.id ?? null,
            isTrial: trial, addOnIds: addOns.ids, notes: "" }] }));
        create.clear();
        if (!result.success) return refused(result.error, facts);
        const ids = (result.data as { ids?: string[] } | undefined)?.ids;
        return json({ executed: true, bookingId: ids?.[0], ...facts, ...extra, ...payment });
      },
    });
  }

  if (caps.reschedule_booking) {
    // Times for moving an existing booking: the member portal's own move-slot reader, which leaves the booking being moved
    // out of the occupied time (a new-booking lookup would count it and hide valid overlapping times).
    tools.push({
      name: "get_beauty_reschedule_times",
      ...afterLookup,
      description: "查詢本人某筆美業預約在某一天（台灣日期）可改到的開始時間（同會員專區改期：同服務與技師，已排除原預約本身）。",
      parameters: { type: "object", additionalProperties: false, properties: { bookingId: { type: "string" }, date: dateTime.date }, required: ["bookingId", "date"] },
      sourceId: "tool-beauty-times",
      kind: "query",
      run: async (args) => {
        const { bookingId, date } = (args ?? {}) as Record<string, unknown>;
        if (typeof bookingId !== "string" || !ID.test(bookingId) || typeof date !== "string" || !isAnalysisDate(date)) return json({ error: "INVALID_INPUT" });
        if (!(await portalOpen())) return unavailable();
        const [booking, policy] = await Promise.all([ownBooking(bookingId), policyOf()]);
        if (!booking) return json({ error: "BOOKING_NOT_FOUND" });
        const facts = { bookingId, service: booking.serviceName, from: when(booking.startsAt), date, people: 1 };
        if (!policy.selfReschedule) return relay("SELF_SERVICE_CLOSED", "門市未開放會員自行改期", facts);
        const { readBeautyMoveSlots } = await actions();
        const result = await asMember(() => readBeautyMoveSlots("member", { id: bookingId, date }));
        if (!result.success) return json({ error: "NOT_AVAILABLE", ...facts, reason: typeof result.error === "string" ? result.error.slice(0, 120) : "無法查詢" });
        const slots = (result.data as { slots?: string[] } | undefined)?.slots ?? [];
        return json({ ...facts, availableTimes: slots, ...(slots.length ? {} : { note: "當日沒有可改的時間" }) });
      },
    });
    const move = storeAiConfirmation(session, "pendingBooking", now);
    tools.push({
      name: "reschedule_booking",
      ...afterLookup,
      description: "把本人一筆美業預約改到另一時間（同一服務與指定技師；先用 get_beauty_reschedule_times 確認新時間）。換技師或位置請轉達門市。",
      parameters: { type: "object", additionalProperties: false, properties: { bookingId: { type: "string" }, ...dateTime, confirm: confirmParam },
        required: ["bookingId", "date", "time", "confirm"] },
      sourceId: "tool-booking-change",
      run: async (args) => {
        const { bookingId, date, time, confirm } = (args ?? {}) as Record<string, unknown>;
        const startsAt = startOf(date, time);
        if (typeof bookingId !== "string" || !ID.test(bookingId) || !startsAt) return json({ executed: false, error: "INVALID_INPUT" });
        if (!(await portalOpen())) return unavailable();
        const [booking, policy] = await Promise.all([ownBooking(bookingId), policyOf()]);
        if (!booking) return json({ executed: false, error: "BOOKING_NOT_FOUND" });
        const facts = { bookingId, service: booking.serviceName, from: when(booking.startsAt), to: when(startsAt), people: 1 };
        if (!policy.selfReschedule) return relay("SELF_SERVICE_CLOSED", "門市未開放會員自行改期", facts);
        if (!beforeCutoff(policy, booking.startsAt)) return relay("CUTOFF_PASSED", `原預約已過${cutoffText(policy)}的改期期限`, facts);
        const consequence = consequenceOf(policy, startsAt, "改期");
        const details = { bookingId, date: facts.to.date, time: facts.to.time, people: 1, target: `${booking.revision}:${consequence ?? "free"}` };
        if (confirm !== true || !(move.confirmedEarlier("RESCHEDULE", details) || (!session.requirePreview && !consequence))) {
          move.remember("RESCHEDULE", details);
          return confirm === true && consequence ? askToConfirm(facts, consequence)
            : json({ executed: false, preview: true, ...facts, ...(consequence ? { consequence } : {}) });
        }
        const pending = move.remember("RESCHEDULE", details);
        const { moveBeautyAppointment } = await actions();
        const result = await asMember(() => moveBeautyAppointment("member", {
          requestKey: storeAiRequestUuid("store-ai-beauty-move", storeId, customer.customerId, bookingId, booking.revision, facts.to.date, facts.to.time, pending.at),
          id: bookingId, revision: booking.revision, date: facts.to.date, time: facts.to.time, technicianId: null, locationId: null, reason: session.requirePreview ? "顧客透過共用預約 API 改期" : "顧客透過官方 LINE 改期" }));
        move.clear();
        if (!result.success) return refused(result.error, facts);
        return json({ executed: true, ...facts });
      },
    });
  }

  if (caps.cancel_booking) {
    const cancel = storeAiConfirmation(session, "pending", now);
    tools.push({
      name: "report_cannot_attend",
      ...afterLookup,
      description: "本人一筆美業預約無法前來時取消（依門市規則；取消不扣方案次數）。",
      parameters: { type: "object", additionalProperties: false, properties: { bookingId: { type: "string" }, confirm: confirmParam }, required: ["bookingId", "confirm"] },
      sourceId: "tool-booking-change",
      run: async (args) => {
        const { bookingId, confirm } = (args ?? {}) as Record<string, unknown>;
        if (typeof bookingId !== "string" || !ID.test(bookingId)) return json({ executed: false, error: "INVALID_INPUT" });
        if (!(await portalOpen())) return unavailable();
        const [booking, policy] = await Promise.all([ownBooking(bookingId), policyOf()]);
        if (!booking) return json({ executed: false, error: "BOOKING_NOT_FOUND" });
        const outcome = booking.cardId ? "已取消，預約保留的方案次數退回" : "已取消";
        const facts = { bookingId, service: booking.serviceName, ...when(booking.startsAt), people: 1, action: "CANCEL" };
        if (!policy.selfCancel) return relay("SELF_SERVICE_CLOSED", "門市未開放會員自行取消", facts);
        if (!beforeCutoff(policy, booking.startsAt)) return relay("CUTOFF_PASSED", `已過${cutoffText(policy)}的取消期限`, facts);
        // Cancelling before the cutoff deducts nothing: a clear request runs directly (shared smart confirmation).
        if (confirm !== true) {
          cancel.remember("CANCEL", { bookingId, date: facts.date, time: facts.time, people: 1 });
          return json({ executed: false, preview: true, ...facts, outcome: outcome.replace(/^已/, "") });
        }
        if (session.requirePreview && !cancel.confirmedEarlier("CANCEL", { bookingId, date: facts.date, time: facts.time, people: 1 }))
          return json({ executed: false, error: "REVIEW_REQUIRED" });
        const pending = cancel.remember("CANCEL", { bookingId, date: facts.date, time: facts.time, people: 1 });
        const { changeBeautyStatus } = await actions();
        const result = await asMember(() => changeBeautyStatus("member", {
          requestKey: storeAiRequestUuid("store-ai-beauty-cancel", storeId, customer.customerId, bookingId, booking.revision, pending.at),
          id: bookingId, revision: booking.revision, target: "CANCELLED" }));
        cancel.clear();
        if (!result.success) return refused(result.error, facts);
        return json({ executed: true, ...facts, outcome });
      },
    });
  }
  return tools;
}
