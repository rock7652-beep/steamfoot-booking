import "server-only";
import { resolvePublicTrialLiffConfig } from "@/lib/liff/public-trial-config";
import { resolveCentralMemberLiffIdForStore } from "@/lib/liff/central-member-config";
import { steamfootTrialFaq } from "@/lib/steamfoot-trial-faq";
import { activeAnnouncementKnowledge } from "./announcement-knowledge";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { parseBusinessPeriods } from "@/lib/business-periods";
import { addTaiwanDuration, dayRange, formatTWDateTime, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { resolveCustomerBookingWindow, type CustomerBookingWindowConfig } from "@/lib/shop-config";
import { courseBookingWindowText, courseRoomRentalText } from "./store-ai-course-tools";
import { resolveBookingLineEntry } from "./booking-line-entry";
import { deriveBaseUrl } from "@/lib/base-url";
import { CUSTOMER_RESCHEDULE_LIMIT, NO_SHOW_MAKEUP_VALID_DAYS, STEAM_CUSTOMER_SELF_SERVICE_HOURS } from "@/lib/booking-constants";
import {
  AI_BUTLER_ALWAYS_HUMAN, AI_BUTLER_CAPABILITIES, AI_BUTLER_KNOWLEDGE_FIELDS, STORE_AI_MODULE_CAPABILITIES, type AiButlerSettings, type StoreAiModule,
} from "@/lib/ai-butler-settings";
import { coursePrisma } from "@/lib/course-db";
import { courseChargeSettings } from "@/lib/course-charge-settings";
import { getConfiguredStoreLine } from "@/lib/store-line-config";
import type { BrandKnowledge } from "./brand-ai-knowledge";

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
const CATEGORY: Record<string, string> = { TRIAL: "體驗", SINGLE: "單次", PACKAGE: "套餐" };
const ntd = (n: number) => "NT$" + n.toLocaleString("en-US");
const source = (id: string, title: string, text: string): BrandKnowledge => ({ id, title, url: "", text });

/**
 * Knowledge for one store's AI butler, read fresh from the store's own data so
 * edits in the existing settings apply immediately (one source of truth).
 *
 * Two layers, so an AI-only store (no SaaS data) still works:
 *  - operational sources: only added when the store has that SaaS data;
 *  - the store's supplementary knowledge and its work permissions.
 * Never reads customers, bookings, wallets or transactions.
 */
export async function buildStoreAiKnowledge(storeId: string, settings: AiButlerSettings, database = prisma, module: StoreAiModule = "steamfoot",
  course: typeof coursePrisma = coursePrisma, dialogue = "") {
  const today = toLocalDateStr();
  const until = addTaiwanDuration(today, 30, "DAY");
  const [store, shop, hours, special, plans] = await Promise.all([
    database.store.findUnique({ where: { id: storeId }, select: { name: true, slug: true, industryModule: true } }),
    database.shopConfig.findUnique({
      where: { storeId },
      // M5 K3: bankAccountNumber only tells whether the store takes transfers; its value never leaves this function.
      select: { shopName: true, shopPhone: true, address: true, mapUrl: true, lineOfficialId: true, bookingWindowDays: true, bookableUntilDate: true, bookingOpensAt: true,
        customerBookingLeadMinutes: true, trialEnabled: true, trialDefaultPrice: true, bankAccountNumber: true },
    }),
    database.businessHours.findMany({ where: { storeId }, orderBy: { dayOfWeek: "asc" } }),
    database.specialBusinessDay.findMany({
      where: { storeId, date: { gte: dayRange(today).start, lte: dayRange(until).end } },
      orderBy: { date: "asc" }, take: 20,
    }),
    module !== "steamfoot" ? [] : database.servicePlan.findMany({
      // Customer-facing plans only: member-only or internal plans are never offered by the AI.
      where: { storeId, isActive: true, publicVisible: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], take: 30,
      select: { name: true, category: true, price: true, sessionCount: true, validityDays: true, description: true },
    }),
  ]);
  const sources: BrandKnowledge[] = [];
  const brandName = store?.name ?? "本店";
  const name = shop?.shopName && shop.shopName !== "蒸足" && shop.shopName !== brandName ? `${brandName}（${shop.shopName}）` : brandName;

  // Live clock so the model can resolve 今天／明天／下週三 on its own.
  const nowDate = new Date();
  const dateLine = (date: string) => `${date}（週${WEEKDAYS[parseTaiwanDateToDbDate(date).getUTCDay()]}）`;
  const upcoming = Array.from({ length: 14 }, (_, i) => addTaiwanDuration(today, i, "DAY"));
  sources.push(source("now", "現在時間", [
    `現在是台灣時間（Asia/Taipei，UTC+8）${dateLine(today)} ${formatTWDateTime(nowDate).slice(11)}。`,
    `未來 14 天：${upcoming.map(dateLine).join("、")}。`,
  ].join("\n")));

  // M5 K3: the store's own map link as it set it (never another store's fallback), https only.
  const mapUrl = shop?.mapUrl?.trim();
  const contact = [`門市名稱：${name}`, shop?.address && `地址：${shop.address}`, mapUrl && /^https:\/\/\S+$/.test(mapUrl) && `地圖：${mapUrl}`,
    shop?.shopPhone && `電話：${shop.shopPhone}`, shop?.lineOfficialId && `官方 LINE：${shop.lineOfficialId}`].filter(Boolean);
  sources.push(source("store", "門市資訊", contact.join("\n")));

  if (hours.length) {
    const lines = hours.map((h) => {
      const periods = h.isOpen ? parseBusinessPeriods(h.segments, h) : [];
      return `週${WEEKDAYS[h.dayOfWeek]}：${periods.length ? periods.map((p) => `${p.openTime}–${p.closeTime}`).join("、") : "公休"}`;
    });
    for (const day of special) {
      const date = day.date.toISOString().slice(0, 10);
      lines.push(day.type === "custom"
        ? `${date} 特殊營業：${parseBusinessPeriods(day.segments, day as never).map((p) => `${p.openTime}–${p.closeTime}`).join("、") || "依公告"}`
        : `${date} 不營業${day.reason ? `（${day.reason}）` : ""}`);
    }
    sources.push(source("hours", "營業時間與公休", lines.join("\n")));
  }

  // Prices follow the store's "services" permission, like every other capability.
  if (settings.capabilities.services && plans.length) {
    sources.push(source("plans", "服務方案與價格", plans.map((p) =>
      `${p.name}（${CATEGORY[p.category] ?? p.category}）：${ntd(Number(p.price))}，${p.sessionCount} 次` +
      `${p.validityDays ? `，購買後 ${p.validityDays} 天內使用` : "，無使用期限"}${p.description ? `。${p.description}` : ""}`).join("\n")));
  }

  if (module === "course") sources.push(...await courseKnowledge(storeId, settings, database, course, shop));
  // 美業 (P4-1): its own catalog, technicians and booking policy, from the 美業 module's settings.
  else if (module === "beauty") sources.push(...await (await import("./store-ai-beauty-tools")).beautyStoreKnowledge(storeId, settings));
  // M5 K4: the published service agreement's leave, make-up, pause and refund terms (only when one is published).
  if (module !== "steamfoot") {
    const terms = await (await import("./store-ai-agreement")).storeAgreementKnowledge(storeId, module, course);
    if (terms) sources.push(terms);
  }
  else {
    // Same window rule as the customer booking flow (bookableUntilDate / bookingOpensAt / rolling days).
    const now = new Date();
    const window = shop ? resolveCustomerBookingWindow(shop, now) : null;
    const rules = [
      window?.opensAt && now < window.opensAt ? `顧客自行預約將於 ${formatTWDateTime(window.opensAt)} 開放，開放前無法自行預約。` : null,
      !window ? null : window.days === null ? `顧客可自行預約到 ${toLocalDateStr(window.closesAt)}（含當日）。` : `顧客可自行預約未來 ${window.days} 天（${window.days * 24} 小時）內的時段。`,
      shop ? `顧客自行預約需在開始前 ${shop.customerBookingLeadMinutes} 分鐘完成。` : null,
      shop?.trialEnabled ? `首次體驗價 ${ntd(Number(shop.trialDefaultPrice))}。` : null,
      // M5 K1: the change rules come from the shared rule, not the store's settings row, so they hold without one.
      ...steamfootChangeRules(settings)].filter(Boolean);
    sources.push(source("booking-rules", "預約規則", rules.join("\n")));
  }

  // The store's own published Digital Butler introductions (service, suitability, fees, location):
  // maintained once by the store, reused here instead of asking it to type them again.
  const flowSteps = await database.digitalButlerStep.findMany({
    where: { storeId, type: "TEXT", flowVersion: { currentForFlow: { storeId, enabled: true, status: "PUBLISHED" } } },
    orderBy: { position: "asc" }, take: 20, select: { config: true },
  });
  const flowTexts = [...new Set(flowSteps.map((step) => (step.config as { text?: unknown } | null)?.text)
    .filter((text): text is string => typeof text === "string" && text.trim().length > 0).map((text) => text.trim()))];
  if (flowTexts.length) sources.push(source("store-intro", "門市服務介紹（店家已發布）", flowTexts.join("\n\n").slice(0, 4000)));

  // This store's own official entries (never another store's): first-trial booking for
  // non-members, and the member entry that verifies LINE and links the member to this store.
  const trialLiff = store?.slug && module === "steamfoot" ? resolvePublicTrialLiffConfig(store.slug)?.liffId : null;
  // 美業 first-trial booking: the store's own configured booking entry (the same link its settings show).
  const beautyTrial = store?.slug && module === "beauty" && await (await import("./store-ai-beauty-tools")).beautyTrialOffered(storeId) ? resolveBookingLineEntry(store.slug) : null;
  // A course or 美業 store's member entry is its own configured LINE (never another store's or the central steamfoot entry).
  const memberLiff = module !== "steamfoot" ? (store?.slug ? getConfiguredStoreLine(store.slug)?.liffId ?? null : null) : resolveCentralMemberLiffIdForStore(store?.slug);
  // M5 K3: buying a plan. The pages that sell plans show the store's transfer details themselves; the AI only points
  // to them (the same links the store already sends), and only when the store takes transfers and sells plans.
  const sells = !!shop?.bankAccountNumber?.trim() && await storeSellsPlans(storeId, module, database, course);
  const purchase = sells && module === "steamfoot" && store?.slug && safeBaseUrl()
    ? `購買方案（頁面上有方案價格；選好方案後會顯示付款方式與匯款帳號，匯款帳號只在此頁提供）：${safeBaseUrl()}/s/${encodeURIComponent(store.slug)}/liff/wallets/shop` : null;
  const memberWork = module === "course" ? "預約課程、請假、查詢堂數" : module === "beauty" ? "預約服務、查詢預約與方案" : "直接預約、查詢方案";
  const entries = [
    trialLiff && shop?.trialEnabled ? `首次體驗預約（新顧客，不需先成為會員）：https://liff.line.me/${trialLiff}` : null,
    beautyTrial?.configured ? `首次體驗預約（新顧客，不需先成為會員）：${beautyTrial.url}` : null,
    memberLiff ? `會員專區（驗證 LINE 身分並連結本店會員，之後可${memberWork}${sells && module !== "steamfoot" ? "、購買方案（選好方案後會顯示付款方式與匯款帳號，匯款帳號只在會員專區提供）" : ""}）：https://liff.line.me/${memberLiff}` : null,
    purchase,
  ].filter(Boolean);
  if (entries.length) sources.push(source("entries", "官方預約與會員入口", entries.join("\n")));

  // The first-trial questions the public trial page already answers (duration, group size, payment…),
  // from the same shared source as that page, so the store never types them again.
  if (module === "steamfoot") {
    const faq = store?.industryModule === "STEAMFOOT" && shop?.trialEnabled
      ? steamfootTrialFaq({ omitHealth: true, storeLabel: shop.shopName && shop.shopName !== "蒸足" ? shop.shopName : "門市", where: "首次體驗預約頁" })
        .map((item) => `問：${item.question}\n答：${item.answer}`) : [];
    // Select context only. Never classify a customer or block a booking from a keyword.
    const relevant = /哪些人|什麼人|誰不能|不能蒸|可以蒸嗎|能蒸嗎|適合(?!的?時間|的?時段|的?方案)|適宜|禁忌|不宜|不建議|孕|傷|病|血壓|血糖|生理期|月經|手術|醫|不舒服|不適|感覺不到|沒感覺|不敏感|知覺|感覺異常|麻木|燙|禁熱|不能熱|不能受熱|避熱|熱療|感染|發炎|發燒|健康狀況|身體|心臟|吃藥|安全嗎/u.test(dialogue);
    const title = relevant ? (faq.length ? "首次體驗與蒸足適宜性" : "蒸足適宜性") : "首次體驗";
    if (faq.length && !relevant) {
      faq.push("初訪先簡短回答所問，不主動問病史或列禁忌。首次問體驗時間、費用或流程，回答後接一句「想哪天來體驗呢？我可以幫您查空位。」已說日期就沿用，依權限查空位。有位時列出可選時間並問「想預約哪個時段呢？」無位可詢問其他日期。一次只問一件事，同一步不重問。只想了解、婉拒、道謝或有安全疑慮時不邀約。");
    }
    if (faq.length || relevant) {
      if (relevant) faq.push("蒸足適宜性：只答所問，勿列無關限制。蒸足不等同泡腳，不自行描述接觸熱水、浸泡等未經證實的服務細節。分清本人、代問與否定。已答過且無新風險不重複提醒。門市建議目前懷孕或腿部有重大傷口者暫緩，其餘一般可協助預約，不因病名或手術史一律勸退。勿保證安全。若自述醫囑禁熱、足部感覺異常、感染或急性不適，先提醒就醫評估，不催約。無上述風險且想預約，沿用已知日期查空位，不重問。");
      sources.push(source("trial-faq", title, faq.join("\n")));
    }
  }

  // Events and notices read from the store's own image announcements (only those shown right now,
  // events not yet over, not stopped by the store). Image text is data, read once in the background.
  const announcements = await activeAnnouncementKnowledge(storeId, database).catch(() => null);
  if (announcements) sources.push(source("announcements", "門市公告（由圖片公告辨識，可能有誤）", announcements));

  for (const field of AI_BUTLER_KNOWLEDGE_FIELDS) {
    const text = settings.knowledge[field.key];
    if (text) sources.push(source(`note-${field.key}`, field.label, text));
  }

  // Only what this module offers: a course store's AI never lists steamfoot booking work as authorized or not.
  // The within-cutoff reschedule consent is stated in the booking rules (steamfootChangeRules), not listed again here.
  const offered = AI_BUTLER_CAPABILITIES.filter((c) => STORE_AI_MODULE_CAPABILITIES[module].includes(c.key) && c.key !== "reschedule_within_cutoff");
  const allowed = offered.filter((c) => settings.capabilities[c.key]).map((c) => c.label);
  const denied = offered.filter((c) => !settings.capabilities[c.key]).map((c) => c.label);
  sources.push(source("capabilities", "AI 工作權限",
    `門市授權 AI 協助：${allowed.join("、") || "無"}。\n未授權，需交由門市人員：${denied.join("、") || "無"}。\n` +
    // P2-2: a course member's own booking work follows the store's course booking rules (the same as the member portal).
    (module === "course" ? "會員本人的課程預約、請假與改期，AI 依門市課程預約規則處理（同會員專區）；未開放或已過截止時間時轉達門市。\n" : "") +
    // P4-2: a 美業 member's own booking work follows the store's 美業 booking settings (the same as the member portal).
    (module === "beauty" ? "會員本人的美業預約、改期與取消，AI 依門市美業預約設定處理（同會員專區）；換技師或位置、未開放或已過期限時轉達門市。\n" : "") +
    `一律由真人處理：${AI_BUTLER_ALWAYS_HUMAN.join("、")}。`));

  const version = createHash("sha256").update(JSON.stringify(sources)).digest("hex");
  return { version, sources, storeName: name };
}

/**
 * M5 K1: the steamfoot cancel, reschedule and late-cancel rules every customer may ask about (members and first-time
 * customers alike), from the same rule the member area, LIFF and the AI's own booking work use. A late cancel is worded
 * as the AI will actually handle it (decideBookingChange): without the store's 未到 permission the store decides. Late
 * arrival has no stored rule, so none is stated (a stated 「請告知門市」 made the model relay plain questions).
 */
export function steamfootChangeRules(settings: Pick<AiButlerSettings, "capabilities" | "lateCancelPolicy">): string[] {
  const hours = STEAM_CUSTOMER_SELF_SERVICE_HOURS;
  const policy = settings.capabilities.no_show_makeup ? settings.lateCancelPolicy : "NOTIFY_MANAGER";
  const late = policy === "DEDUCT_WITH_MAKEUP" ? `依門市規則扣堂，並發放補課券（${NO_SHOW_MAKEUP_VALID_DAYS} 天內使用；補課預約不再發券）`
    : policy === "DEDUCT_ONLY" ? "依門市規則扣堂，不發放補課券" : "是否扣堂由門市決定";
  return [
    `預約開始前 ${hours} 小時以上取消，不扣堂。`,
    // The store's consent for the AI (reschedule_within_cutoff): the same one change, to a slot also inside the window.
    settings.capabilities.reschedule_booking && settings.capabilities.reschedule_within_cutoff
      ? `開始前 ${hours} 小時以上可自行改期 ${CUSTOMER_RESCHEDULE_LIMIT} 次（含部分同行者）；${hours} 小時內未開始的整筆預約，AI 也可改到有空位的時段（同樣限 ${CUSTOMER_RESCHEDULE_LIMIT} 次）；其他由門市協助。`
      : `預約開始前 ${hours} 小時以上，每筆預約可自行改期 ${CUSTOMER_RESCHEDULE_LIMIT} 次（含部分同行者改時段）；已改過或開始前 ${hours} 小時內要改期，由門市協助。`,
    `開始前 ${hours} 小時內才取消或無法前來：${late}。`,
  ];
}

/** The site's own base URL, or null when it is not configured (the link is then left out rather than failing the reply). */
function safeBaseUrl(): string | null {
  try { return deriveBaseUrl(); } catch { return null; }
}

/** Whether customers can buy a plan in this module's own purchase page (the plans those pages list). */
async function storeSellsPlans(storeId: string, module: StoreAiModule, database: typeof prisma, course: typeof coursePrisma) {
  if (module === "course") return !!(await course.coursePointPlan.findFirst({ where: { storeId, isActive: true, customerPurchasable: true }, select: { id: true } }));
  if (module === "beauty") {
    const { beautyPrisma } = await import("@/lib/beauty-db");
    return !!(await beautyPrisma.beautyPlan.findFirst({ where: { storeId, active: true, customerPurchasable: true }, select: { id: true } }));
  }
  return !!(await database.servicePlan.findFirst({ where: { storeId, isActive: true, publicVisible: true }, select: { id: true } }));
}

/** Course plans and booking rules, from the same course settings the member portal and back office use. */
async function courseKnowledge(storeId: string, settings: AiButlerSettings, database: typeof prisma, course: typeof coursePrisma,
  shop: CustomerBookingWindowConfig | null) {
  const music = !!(await database.storeFeatureEntitlement.findFirst({ where: { storeId, featureKey: "business.music", status: "ENABLED" }, select: { storeId: true } }));
  const [plans, rule] = await Promise.all([
    settings.capabilities.services ? course.coursePointPlan.findMany({
      // Plans a customer may buy only (internal or staff-assigned plans are never offered by the AI).
      where: { storeId, isActive: true, customerPurchasable: true, ...(music ? { unit: "SESSION" } : {}) },
      orderBy: [{ price: "asc" }, { name: "asc" }], take: 30,
      // chargeSettings: the duration and first-trial price customers are quoted (never its cost fields).
      select: { name: true, unit: true, points: true, price: true, validDays: true, chargeSettings: true },
    }) : [],
    course.courseBookingRule.findUnique({ where: { storeId },
      select: { selfBookingEnabled: true, bookingLeadMinutes: true, selfLeaveEnabled: true, selfRescheduleEnabled: true, cancellationLeadMinutes: true } }),
  ]);
  const sources: BrandKnowledge[] = [];
  if (plans.length) sources.push(source("plans", "課程方案與價格", plans.map((p) => {
    // M5 K2: a single charge is one lesson at its price; a trial is offered only with a single charge's own trial price.
    const charge = courseChargeSettings.safeParse(p.chargeSettings);
    if (charge.success && charge.data.kind === "single") {
      const c = charge.data;
      return `${p.name}：單次 ${ntd(p.price)}，每次 ${c.durationMinutes} 分鐘` +
        (c.trialPrice !== null ? `；可安排體驗 ${c.trialDuration ?? c.durationMinutes} 分鐘 ${ntd(c.trialPrice)}` : "");
    }
    // Music plans start their validity at the first lesson (course-portal confirmCoursePurchase), others at purchase.
    return `${p.name}：${ntd(p.price)}，${p.points} ${p.unit === "SESSION" ? "堂" : "點"}${charge.success ? `，每堂 ${charge.data.durationMinutes} 分鐘` : ""}` +
      `${p.validDays ? (music ? `，首堂上課起算 ${p.validDays} 天內使用` : `，購買後 ${p.validDays} 天內使用`) : ""}`;
  }).join("\n")));
  // Prices follow the store's price-query capability, like the plans above (Codex #1703).
  const rental = settings.capabilities.services ? await courseRoomRentalText(storeId, course) : null;
  if (rental) sources.push(source("room-rental", "教室租借（只報價，由門市安排）", rental));
  const selfBooking = rule?.selfBookingEnabled ?? true, selfLeave = rule?.selfLeaveEnabled ?? true, selfReschedule = rule?.selfRescheduleEnabled ?? true;
  sources.push(source("booking-rules", "課程預約規則", [
    selfBooking ? `會員可在會員專區自行預約課程${rule?.bookingLeadMinutes ? `，需在開課前 ${rule.bookingLeadMinutes} 分鐘以前完成` : ""}。` : "門市目前未開放會員自行預約，課程由門市安排。",
    selfBooking ? courseBookingWindowText(shop) : null,
    selfLeave ? `會員可在會員專區自行請假${rule?.cancellationLeadMinutes ? `（開課前 ${rule.cancellationLeadMinutes} 分鐘以前）` : ""}。` : "門市未開放自行請假，請假需由門市處理。",
    selfReschedule ? "會員可在會員專區自行改期。" : "門市未開放自行改期，改期需由門市處理。",
  ].filter(Boolean).join("\n")));
  return sources;
}
