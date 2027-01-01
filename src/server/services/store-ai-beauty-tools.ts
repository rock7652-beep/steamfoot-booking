import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { beautyPrisma } from "@/lib/beauty-db";
import { AppError } from "@/lib/errors";
import { FEATURES } from "@/lib/feature-flags";
import { requireStoreFeature } from "@/lib/feature-gate";
import { addTaiwanDuration, formatTWDateTime, isAnalysisDate, parseTaipeiDateTime, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import type { AiButlerSettings } from "@/lib/ai-butler-settings";
import type { BrandKnowledge } from "./brand-ai-knowledge";
import type { AiDialogueTool } from "./brand-ai-provider";
import type { StoreAiCustomer } from "./store-ai-customer-tools";
import type { StoreAiSession } from "./store-ai-operation";
import { storeAiBeautyBookingTools } from "./store-ai-beauty-booking-tools";
import { requireBeauty, type BeautyActor } from "@/server/beauty/access";
import { settings as beautySettings } from "@/server/beauty/booking";
import { beautySlotsForActor } from "@/server/beauty/availability";
import { addOnTotals, resolveAddOns } from "@/lib/beauty/add-ons";
import { serviceDuration } from "@/lib/beauty/service-duration";
import { isBeautyServiceAddOnsEnabled } from "./add-on-access";
import type { Prisma } from "../../../generated/beauty-client";

/**
 * 美業 store AI (P4-1, read-only). One shared AI core: this file only adapts the 美業 module's own services. Every read
 * is bound to the server-resolved storeId (and the verified member's customerId); model arguments never choose the store
 * or the customer. The 美業 database role is not limited to one store, so every query filters by storeId here.
 * Booking work (P4-2) is in store-ai-beauty-booking-tools, through the member portal's own actions.
 */
const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
export const STORE_AI_BEAUTY_SLOT_DAYS = 62;
const MAX_BOOKINGS = 10;
const MAX_PLANS = 10;
const tx = () => beautyPrisma as unknown as Prisma.TransactionClient;
const ntd = (n: number) => "NT$" + n.toLocaleString("en-US");
const weekday = (date: string) => `週${WEEKDAYS[parseTaiwanDateToDbDate(date).getUTCDay()]}`;
const hhmm = (date: Date) => formatTWDateTime(date).slice(11);
/** The first-trial session's own length when it differs (the public booking form's serviceDuration(service, true)). */
const trialMinutes = (s: { duration: number; trialDuration: number | null }) => {
  const minutes = serviceDuration(s, true);
  return minutes !== s.duration ? `${minutes} 分鐘 ` : "";
};
const source = (id: string, title: string, text: string): BrandKnowledge => ({ id, title, url: "", text });

type BeautyDeps = { database?: typeof prisma; beauty?: typeof beautyPrisma; now?: () => number };

/** The store's 美業 booking policy, in the member portal's terms (same settings row the booking service enforces). */
export function beautyPolicyText(policy: { selfBooking: boolean; selfCancel: boolean; selfReschedule: boolean; cancelLeadMinutes: number; leadMinutes: number;
  bookableDays: number; bookableUntilDate: Date | string | null; cancelDeduct?: boolean; noShowDeduct?: boolean }) {
  const until = policy.bookableUntilDate ? (typeof policy.bookableUntilDate === "string" ? policy.bookableUntilDate : policy.bookableUntilDate.toISOString()).slice(0, 10) : null;
  return [
    policy.selfBooking ? "會員可於會員專區自行預約。" : "門市未開放會員自行預約，預約由門市安排。",
    until ? `可預約到 ${until}（含當日）。` : `可預約未來 ${policy.bookableDays} 天內的時段。`,
    policy.leadMinutes ? `需在開始前 ${policy.leadMinutes} 分鐘完成預約。` : null,
    policy.selfCancel ? `會員可自行取消（開始前 ${policy.cancelLeadMinutes} 分鐘以前）。` : "門市未開放自行取消，取消由門市處理。",
    policy.selfReschedule ? `會員可自行改期（原預約開始前 ${policy.cancelLeadMinutes} 分鐘以前）。` : "門市未開放自行改期，改期由門市處理。",
    // M5 K1: the deduction rule the 美業 booking page states (booking-form 預約規則), from the same settings.
    typeof policy.cancelDeduct === "boolean" && typeof policy.noShowDeduct === "boolean"
      ? `取消${policy.cancelDeduct ? "扣 1 次" : "不扣次"}；未到${policy.noShowDeduct ? "扣 1 次" : "不扣次"}。` : null,
  ].filter(Boolean).join("");
}

/**
 * Services, prices, durations, technicians and the booking policy, from the same catalog the 美業 booking pages show.
 * Prices and technicians follow the store's "services" permission, like every other module.
 */
export async function beautyStoreKnowledge(storeId: string, settings: Pick<AiButlerSettings, "capabilities">, deps: BeautyDeps = {}): Promise<BrandKnowledge[]> {
  const { beauty = beautyPrisma } = deps;
  const [services, techs, policy, plans] = await Promise.all([
    settings.capabilities.services ? beauty.beautyService.findMany({ where: { storeId, active: true }, orderBy: [{ category: "asc" }, { name: "asc" }], take: 40,
      select: { id: true, name: true, category: true, duration: true, trialDuration: true, price: true, trialPrice: true, singlePriceConfigured: true } }) : [],
    settings.capabilities.services ? beauty.beautyTechnician.findMany({ where: { storeId, active: true }, orderBy: [{ sort: "asc" }, { id: "asc" }], take: 30,
      select: { name: true, serviceIds: true } }) : [],
    beautySettings(beauty as unknown as Prisma.TransactionClient, storeId),
    // M5 K4: plans a customer may buy in the member portal (internal or staff-assigned plans are never offered).
    settings.capabilities.services ? beauty.beautyPlan.findMany({ where: { storeId, active: true, customerPurchasable: true },
      orderBy: [{ price: "asc" }, { name: "asc" }], take: 20, select: { name: true, sessions: true, price: true, validDays: true, serviceIds: true } }) : [],
  ]);
  const sources: BrandKnowledge[] = [];
  if (services.length) {
    sources.push(source("beauty-services", "服務項目與價格", services.map((s) =>
      // A service still waiting for its single-session charge (charge rules) has no price to quote yet; only plans can book it.
      `${s.name}${s.category ? `（${s.category}）` : ""}：${s.duration} 分鐘，${s.singlePriceConfigured === false ? "單次價格尚未公布（可使用適用方案預約，價格請洽門市）" : ntd(s.price)}${s.trialPrice !== null ? `；首次體驗 ${trialMinutes(s)}${ntd(s.trialPrice)}` : ""}`).join("\n")));
    const names = new Map(services.map((s) => [s.id, s.name]));
    const lines = techs.map((t) => `${t.name}：${t.serviceIds.map((id) => names.get(id)).filter(Boolean).join("、") || "（目前沒有開放的服務）"}`);
    if (lines.length) sources.push(source("beauty-technicians", "技師與可服務項目", lines.join("\n")));
  }
  if (plans.length) {
    const names = new Map(services.map((s) => [s.id, s.name]));
    // Codex #1703: a plan may cover services past the capped catalog above; read those names too, so its applicability is
    // never shown as a partial list (inactive services are not bookable, so they are not listed).
    const missing = [...new Set(plans.flatMap((p) => p.serviceIds))].filter((id) => !names.has(id));
    if (missing.length) for (const s of await beauty.beautyService.findMany({ where: { storeId, active: true, id: { in: missing } }, select: { id: true, name: true } }))
      names.set(s.id, s.name);
    sources.push(source("beauty-plans", "可購買方案與價格", plans.map((p) => {
      const covered = p.serviceIds.map((id) => names.get(id)).filter(Boolean);
      return `${p.name}：${ntd(p.price)}，${p.sessions} 次${p.validDays > 0 ? `，購買後 ${p.validDays} 天內使用` : ""}${covered.length ? `，適用 ${covered.join("、")}` : ""}`;
    }).join("\n")));
  }
  sources.push(source("booking-rules", "預約規則", beautyPolicyText(policy)));
  return sources;
}

/** Whether the member asks for a first-trial session: the member portal's trial choice, checked by the booking service's trial rules. */
export const BEAUTY_FIRST_TRIAL_PARAM = { type: "boolean", description: "顧客要預約首次體驗（以體驗價與體驗時長）為 true；一般預約為 false" } as const;

/** Whether any active service has a first-trial price (the public trial booking page offers only those). */
export async function beautyTrialOffered(storeId: string, beauty = beautyPrisma) {
  return !!(await beauty.beautyService.findFirst({ where: { storeId, active: true, trialPrice: { not: null } }, select: { id: true } }));
}

/**
 * The member's plans usable for a service at a time: the member portal's own rule (applicableCards): not closed, covers the
 * service, still valid then, sessions left after those held by other reserved bookings. Every matching card is checked;
 * the earliest-expiring comes first.
 */
export async function beautyUsableCards(beauty: typeof beautyPrisma, storeId: string, customerId: string, serviceId: string, at: Date) {
  const cards = await beauty.beautyCard.findMany({ where: { storeId, memberIds: { has: customerId }, closedAt: null, serviceIds: { has: serviceId },
    expiresAt: { gt: at } }, orderBy: [{ expiresAt: "asc" }, { id: "asc" }], select: { id: true, name: true, remaining: true, expiresAt: true } });
  const held = cards.length ? new Map((await beauty.beautyAppointment.groupBy({ by: ["cardId"],
    where: { storeId, cardId: { in: cards.map((c) => c.id) }, status: "RESERVED" }, _count: { id: true } })).map((h) => [h.cardId, h._count.id])) : new Map<string | null, number>();
  return cards.map((c) => ({ ...c, available: c.remaining - (held.get(c.id) ?? 0) })).filter((c) => c.available > 0);
}

/** Parameter for the service's 加購 choices (names, as listed when a choice is needed). */
export const BEAUTY_ADD_ON_PARAM = { type: ["array", "null"], items: { type: "string" },
  description: "服務的加購／必選項目名稱（不同群組有同名選項時寫「群組：選項」）；沒有或不需要時為 null（需要時工具會列出選項）" };

/**
 * The member's 加購 choices for a service, by name, checked by the same catalog rule the booking service uses
 * (resolveAddOns: active options, required groups chosen, single-choice groups once). Pass no groups when the store's
 * 加購 feature is off: the booking service then ignores the catalog groups too. A required group not chosen yet,
 * or an unknown name, returns the choices to ask about instead of a booking or availability result.
 */
export function beautyAddOnChoice(groups: unknown, names: unknown):
  | { ok: true; ids: string[]; names: string[]; price: number }
  | { ok: false; result: Record<string, unknown> } {
  const catalog = (Array.isArray(groups) ? groups : []) as { kind?: string; title?: string; required?: boolean; multiple?: boolean;
    options?: { id: string; name: string; price: number; duration: number; active?: boolean }[] }[];
  const personal = catalog.filter((g) => g.kind !== "SHARED_GOODS");
  const choices = () => personal.map((g) => ({ group: g.title, required: !!g.required, pickOne: g.multiple === false,
    options: (g.options ?? []).filter((o) => o.active !== false).map((o) => ({ name: o.name, price: ntd(o.price), extraMinutes: o.duration })) }))
    .filter((g) => g.options.length);
  const wanted = Array.isArray(names) ? names.filter((n): n is string => typeof n === "string").map((n) => n.trim()).filter(Boolean) : [];
  const ids: string[] = [];
  // Option names are unique only within a group: "群組：選項" names one group's option; a bare name repeated picks it
  // in the next group offering it (two required groups may both offer「基本」).
  const options = personal.flatMap((g) => (g.options ?? []).filter((o) => o.active !== false).map((o) => ({ ...o, group: g.title?.trim() ?? "" })));
  for (const name of wanted) {
    const [group, option] = name.includes("：") ? name.split("：", 2).map((x) => x.trim()) : ["", name];
    const id = (group && options.some((o) => o.name === name) ? options.filter((o) => o.name === name)
      : options.filter((o) => o.name === option && (!group || o.group === group))).find((o) => !ids.includes(o.id))?.id;
    if (!id) return { ok: false, result: { error: "ADD_ON_NOT_FOUND", addOn: name, addOnChoices: choices(), next: "請顧客從 addOnChoices 中選擇" } };
    if (!ids.includes(id)) ids.push(id);
  }
  try {
    const picked = resolveAddOns(personal, ids);
    return { ok: true, ids, names: picked.map((a) => a.name), price: addOnTotals(picked).price };
  } catch (error) {
    return { ok: false, result: { error: "ADD_ON_CHOICE_NEEDED", reason: error instanceof Error ? error.message : "請選擇加購項目", addOnChoices: choices(),
      next: "請直接詢問顧客要選哪一項，選定後帶入 addOnNames 再查一次；不需轉達門市" } };
  }
}

/**
 * The technician a member names for a service. Names need not be unique: among namesakes only those offering the
 * service count, and when several still match the AI asks to book without one (or relays) rather than pick one.
 */
export function beautyTechnicianFor<T extends { id: string; name: string; serviceIds: string[] }>(techs: T[], name: unknown, serviceId: string):
  | { ok: true; tech: T | null } | { ok: false; result: Record<string, unknown> } {
  const wanted = typeof name === "string" ? name.trim() : "";
  if (!wanted) return { ok: true, tech: null };
  const named = techs.filter((t) => t.name.trim() === wanted);
  if (!named.length) return { ok: false, result: { error: "TECHNICIAN_NOT_FOUND", technicians: [...new Set(techs.map((t) => t.name))].slice(0, 30) } };
  const offering = named.filter((t) => t.serviceIds.includes(serviceId));
  if (!offering.length) return { ok: false, result: { error: "TECHNICIAN_DOES_NOT_OFFER_SERVICE",
    technicians: [...new Set(techs.filter((t) => t.serviceIds.includes(serviceId)).map((t) => t.name))] } };
  if (offering.length > 1) return { ok: false, result: { error: "TECHNICIAN_AMBIGUOUS", technician: wanted,
    reason: "有多位同名技師提供此服務", next: "請告知顧客可改為不指定技師；顧客堅持指定時轉達門市安排" } };
  return { ok: true, tech: offering[0] };
}

/** The checks the 美業 member portal makes before any member read (module open, store active, member portal on). */
async function memberPortalOpen(storeId: string) {
  try {
    await requireBeauty(storeId);
    await requireStoreFeature(storeId, FEATURES.MEMBER_PORTAL);
    return true;
  } catch { return false; }
}
const unavailable = () => ({ text: JSON.stringify({ error: "MEMBER_PORTAL_UNAVAILABLE", note: "門市目前未開放會員線上查詢，請轉達門市" }) });

/** A verified member's own lookups: available times, upcoming bookings and plans (same reads as the member portal). */
export function storeAiBeautyCustomerTools(input: { storeId: string; settings: Pick<AiButlerSettings, "capabilities">; customer: StoreAiCustomer;
  /** The conversation state and store slug: given, the member's own booking work is offered too (P4-2). */
  session?: StoreAiSession; storeSlug?: string } & BeautyDeps): AiDialogueTool[] {
  const { storeId, settings, customer, beauty = beautyPrisma, now = Date.now } = input;
  const tools: AiDialogueTool[] = [];
  const booking = input.session && input.storeSlug && customer.userId ? storeAiBeautyBookingTools({ storeId, storeSlug: input.storeSlug, settings, customer,
    session: input.session, beauty, now, portalOpen: () => memberPortalOpen(storeId) }) : [];
  const offered = new Set(booking.map((t) => t.name));
  const aiWork = [offered.has("book_appointment") && "預約", offered.has("reschedule_booking") && "改期", offered.has("report_cannot_attend") && "取消"].filter(Boolean);
  if (settings.capabilities.availability && customer.userId) {
    tools.push({
      name: "get_beauty_available_times",
      description: "查詢本人某一天（台灣日期）某項服務可預約的開始時間（同會員專區：已計入技師班表與可服務項目、空間容量、營業時間、提前預約與可預約天數，以及本人其他預約）。可指定技師；不指定時 technicianId 為 null。顧客要預約首次體驗時 firstTrial 為 true（依體驗時長與體驗資格查詢）。",
      parameters: { type: "object", additionalProperties: false, properties: {
        date: { type: "string", description: "台灣日期 YYYY-MM-DD" },
        serviceName: { type: "string", description: "服務項目名稱（依「服務項目與價格」）" },
        technicianName: { type: ["string", "null"], description: "指定技師名稱；不指定為 null" }, addOnNames: BEAUTY_ADD_ON_PARAM,
        firstTrial: BEAUTY_FIRST_TRIAL_PARAM },
        required: ["date", "serviceName", "technicianName", "addOnNames", "firstTrial"] },
      sourceId: "tool-beauty-times",
      kind: "query",
      run: async (args) => {
        const { date, serviceName, technicianName, addOnNames, firstTrial } = (args ?? {}) as { date?: unknown; serviceName?: unknown; technicianName?: unknown; addOnNames?: unknown; firstTrial?: unknown };
        const trial = firstTrial === true;
        const today = toLocalDateStr(new Date(now()));
        if (typeof date !== "string" || !isAnalysisDate(date) || date < today || date > addTaiwanDuration(today, STORE_AI_BEAUTY_SLOT_DAYS, "DAY"))
          return { text: JSON.stringify({ error: "DATE_OUT_OF_RANGE", allowed: `${today} 起 ${STORE_AI_BEAUTY_SLOT_DAYS} 天內` }) };
        if (!(await memberPortalOpen(storeId))) return unavailable();
        const [services, techs, policy] = await Promise.all([
          beauty.beautyService.findMany({ where: { storeId, active: true }, select: { id: true, name: true, revision: true, singlePriceConfigured: true, addOnGroups: true, trialPrice: true } }),
          beauty.beautyTechnician.findMany({ where: { storeId, active: true }, select: { id: true, name: true, serviceIds: true } }),
          beautySettings(beauty as unknown as Prisma.TransactionClient, storeId),
        ]);
        const service = services.find((s) => s.name === String(serviceName ?? "").trim());
        if (!service) return { text: JSON.stringify({ error: "SERVICE_NOT_FOUND", services: services.map((s) => s.name).slice(0, 40) }) };
        if (trial && service.trialPrice === null) return { text: JSON.stringify({ error: "TRIAL_NOT_OFFERED", service: service.name }) };
        const picked = beautyTechnicianFor(techs, technicianName, service.id);
        if (!picked.ok) return { text: JSON.stringify(picked.result) };
        const tech = picked.tech;
        if (!policy.selfBooking) return { text: JSON.stringify({ date, availableTimes: [], note: "門市未開放會員自行預約，時段由門市安排" }) };
        // A required 加購 choice changes the service time: ask for it first rather than report a day without times.
        const addOns = beautyAddOnChoice(await isBeautyServiceAddOnsEnabled(storeId) ? service.addOnGroups : [], addOnNames);
        if (!addOns.ok) return { text: JSON.stringify({ date, service: service.name, ...addOns.result }) };
        // Without a single-session price (charge rules) only a plan can book the service, as in the member portal, which
        // checks with the member's applicable plan: use the earliest-expiring plan usable that day, or say none is.
        let cardId: string | null = null;
        // A first trial is paid at its trial price and never uses a plan (the booking service rejects one).
        if (!trial && service.singlePriceConfigured === false) {
          const [card] = await beautyUsableCards(beauty, storeId, customer.customerId, service.id, parseTaipeiDateTime(date, "00:00")!);
          if (!card) return { text: JSON.stringify({ date, service: service.name, availableTimes: [], note: "此服務目前只能使用適用方案預約，本人沒有可用方案；請轉達門市" }) };
          cardId = card.id;
        }
        const actor: BeautyActor = { storeId, userId: customer.userId, customerId: customer.customerId };
        try {
          // Member mode: the member portal's own slot calculation. The request key only names this read; nothing is created.
          const timesFor = (specifiedTechnicianId: string | null) => beautySlotsForActor("member", { requestKey: randomUUID(), policyRevision: policy.revision, date, time: "00:00",
            people: [{ serviceId: service.id, serviceRevision: service.revision, specifiedTechnicianId, cardId, isTrial: trial, addOnIds: addOns.ids, notes: "" }] }, actor);
          const { slots } = await timesFor(tech?.id ?? null);
          // Previous service is a fact, not a preference or permission to specify anyone on a booking.
          const last = !tech && !trial && settings.capabilities.own_bookings ? await beauty.beautyAppointment.findFirst({
            where: { storeId, customerId: customer.customerId, serviceId: service.id, status: "COMPLETED", startsAt: { lt: new Date(now()) } },
            orderBy: [{ startsAt: "desc" }, { id: "desc" }], select: { technicianId: true },
          }) : null;
          const previous = last && techs.find(t => t.id === last.technicianId && t.serviceIds.includes(service.id));
          const lastService = previous ? { technician: previous.name,
            availableTimes: (await timesFor(previous.id)).slots } : undefined;
          return { text: JSON.stringify({ date, weekday: weekday(date), service: service.name, ...(trial ? { firstTrial: true } : {}), technician: tech?.name ?? "不指定",
            ...(addOns.names.length ? { addOns: addOns.names } : {}), availableTimes: slots, lastService,
            ...(slots.length ? {} : { note: "當日沒有可預約時間（可能公休、已滿、已過提前預約時間或超出可預約天數）" }) }) };
        } catch (error) {
          if (error instanceof AppError) return { text: JSON.stringify({ error: "NOT_AVAILABLE", reason: error.message }) };
          throw error;
        }
      },
    });
  }
  if (settings.capabilities.own_bookings) {
    tools.push({
      name: "get_my_beauty_bookings",
      description: "查詢本人尚未開始的美業預約（含本人替同行者預約的，以 person 標示）與門市取消、改期規則。每次最多 10 筆。",
      parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
      sourceId: "tool-my-beauty-bookings",
      kind: "query",
      run: async () => {
        if (!(await memberPortalOpen(storeId))) return unavailable();
        const [rows, policy] = await Promise.all([
          // The member portal's own visibility: the member's bookings and the group bookings they made.
          beauty.beautyAppointment.findMany({ where: { storeId, status: "RESERVED", startsAt: { gt: new Date(now()) },
            OR: [{ customerId: customer.customerId }, { group: { customerId: customer.customerId } }] },
            orderBy: [{ startsAt: "asc" }, { id: "asc" }], take: MAX_BOOKINGS + 1,
            select: { id: true, startsAt: true, endsAt: true, serviceName: true, technicianId: true, customerId: true, personName: true } }),
          beautySettings(tx(), storeId),
        ]);
        const shown = rows.slice(0, MAX_BOOKINGS);
        const techs = shown.length ? new Map((await beauty.beautyTechnician.findMany({ where: { storeId, id: { in: [...new Set(shown.map((r) => r.technicianId))] } },
          select: { id: true, name: true } })).map((t) => [t.id, t.name])) : new Map<string, string>();
        return { text: JSON.stringify({
          customer: customer.name,
          bookings: shown.map((b) => {
            const date = toLocalDateStr(b.startsAt);
            return { bookingId: b.id, date, weekday: weekday(date), time: hhmm(b.startsAt), endTime: hhmm(b.endsAt), service: b.serviceName,
              technician: techs.get(b.technicianId) ?? null, ...(b.customerId !== customer.customerId ? { person: b.personName.trim().slice(0, 40) || "同行者" } : {}) };
          }),
          ...(rows.length > MAX_BOOKINGS ? { more: true, note: "還有更多預約，請到會員專區查看全部" } : {}),
          changeRules: beautyPolicyText(policy),
          ai: aiWork.length ? `本人的${aiWork.join("、")}可由 AI 依門市規則處理；未開放或已過期限時轉達門市`
            : "AI 不直接取消或改期；開放自行處理時可請顧客到會員專區操作，否則轉達門市",
        }) };
      },
    });
  }
  if (settings.capabilities.own_entitlements) {
    tools.push({
      name: "get_my_beauty_plans",
      description: "查詢本人有效的美業方案：剩餘次數、已保留給接下來預約的次數、可用次數、使用期限與適用服務。",
      parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
      sourceId: "tool-my-beauty-plans",
      kind: "query",
      run: async () => {
        if (!(await memberPortalOpen(storeId))) return unavailable();
        const at = new Date(now());
        // Used-up cards stay open (completing a service lowers remaining only), so they are left out here; one row past the
        // limit tells the AI that more plans exist rather than presenting a cut list as complete.
        const found = await beauty.beautyCard.findMany({ where: { storeId, memberIds: { has: customer.customerId }, closedAt: null, expiresAt: { gt: at }, remaining: { gt: 0 } },
          orderBy: [{ expiresAt: "asc" }, { id: "asc" }], take: MAX_PLANS + 1, select: { id: true, name: true, remaining: true, expiresAt: true, serviceIds: true } });
        const cards = found.slice(0, MAX_PLANS), more = found.length > MAX_PLANS;
        const [held, services] = cards.length ? await Promise.all([
          beauty.beautyAppointment.groupBy({ by: ["cardId"], where: { storeId, cardId: { in: cards.map((c) => c.id) }, status: "RESERVED" }, _count: { id: true } }),
          beauty.beautyService.findMany({ where: { storeId, id: { in: [...new Set(cards.flatMap((c) => c.serviceIds))] } }, select: { id: true, name: true } }),
        ]) : [[], []];
        const heldBy = new Map(held.map((h) => [h.cardId, h._count.id]));
        const names = new Map(services.map((s) => [s.id, s.name]));
        return { text: JSON.stringify({ plans: cards.map((c) => {
          const reserved = heldBy.get(c.id) ?? 0;
          return { plan: c.name, remaining: c.remaining, heldForUpcomingBookings: reserved, available: Math.max(0, c.remaining - reserved),
            expiryDate: toLocalDateStr(c.expiresAt), services: c.serviceIds.map((id) => names.get(id)).filter(Boolean) };
        }), ...(more ? { morePlans: true, note: `只列出最早到期的 ${MAX_PLANS} 個方案；其餘方案請本人到會員專區查看，或詢問特定服務可用的方案` } : {}),
          ...(cards.length ? {} : { note: "目前沒有有效方案" }) }) };
      },
    });
  }
  return [...tools, ...booking];
}
