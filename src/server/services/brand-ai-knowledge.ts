import "server-only";
import type { BrandProfile } from "./brand-ai-dialogue";
import { publicOperationGuides } from "./operation-guide-search";
import { createHash } from "node:crypto";
import { PUBLIC_MARKETING_FAQ } from "@/lib/public-marketing-faq";
import { BOOKING_TYPES } from "@/lib/public-booking-types";
import { trialGuides } from "@/lib/trial-guides";
import { PUBLIC_GUIDES, guidePath } from "@/lib/public-guides";
import {
  YEAR_END_OFFER_END,
  PUBLIC_PRICING_PLANS,
  PUBLIC_MONTHLY_SUBSCRIPTION_COPY,
  getPublicPricingOffer,
  getPublicAddonOffer,
  getPublicOfferHighlights,
} from "@/lib/public-pricing-offer";
import {
  PUBLIC_TRIAL_COPY,
  PUBLIC_ADDON_GROUPS,
  PUBLIC_LINE_DEPENDENCY,
  PUBLIC_SUBSCRIPTION_RETENTION,
} from "@/lib/public-marketing-copy";
import { ALLIANCE_BRANCH_PRICING_COPY, branchConnectionMonthlyFee, managementMonthlyFee } from "@/lib/alliance-subscription";
import { PUBLIC_STORE_CASES } from "@/lib/public-store-cases";
import { toLocalDateStr } from "@/lib/date-utils";
import { BRAND_AI_FAQ } from "@/lib/brand-ai-faq";

export type BrandKnowledge = {
  id: string;
  title: string;
  url: string;
  text: string;
  urls?: string[];
  kind?: "customer-case" | "demonstration" | "guide";
  /**
   * Specific to this turn or customer (current time, the customer's identity, memory, conversation context). Sent
   * after the stable knowledge, so the stable part stays a reusable prompt-cache prefix (AI Core prompt caching).
   */
  turnSpecific?: true;
};
const origin = "https://www.steamfoot.com";
const source = (
  id: string,
  title: string,
  path: string,
  text: string,
): BrandKnowledge => ({ id, title, url: origin + path, text });

const ntd = (n: number) => "NT$" + n.toLocaleString("en-US");
/**
 * Server-computed totals from the same public constants as the pricing page, so
 * the model can compare multi-store options without doing its own arithmetic.
 * Monthly plan fees are per store (not per person); excludes add-ons and LINE fees.
 */
export type MultiStoreEstimate = { stores: number; plan: "BASIC" | "GROWTH"; independent: number; alliance: number; connection: number };
/** One authoritative table, used both for the knowledge text and price validation. */
export function multiStoreEstimateRows(): MultiStoreEstimate[] {
  const plans = Object.fromEntries(PUBLIC_PRICING_PLANS.map((p) => [p.id, p]));
  const rows: MultiStoreEstimate[] = [];
  for (let stores = 2; stores <= 5; stores++) {
    const branches = stores - 1;
    for (const id of ["BASIC", "GROWTH"] as const) {
      rows.push({
        stores, plan: id,
        independent: plans[id].monthly * stores,
        alliance: (managementMonthlyFee(branches) ?? 0) + plans[id].monthly * branches,
        connection: branchConnectionMonthlyFee(branches) ?? 0,
      });
    }
  }
  return rows;
}
export function installmentTotal(monthly: number) {
  return monthly * 12;
}

export function multiStoreEstimates(): string {
  const plans = Object.fromEntries(PUBLIC_PRICING_PLANS.map((p) => [p.id, p]));
  const lines = [
    "月費按店，不按人數計；各店獨立管理無總部，展店版可集中查看。最低承諾 12 個月，未含加購與 LINE 等外部費用。引用合計時用「每月 NT$金額，12 期合計 NT$金額」。",
  ];
  for (const row of multiStoreEstimateRows()) {
    const plan = plans[row.plan], branches = row.stores - 1;
    const connection = row.connection === 0 ? "首間分店免串接費" : "分店串接費 " + ntd(row.connection);
    lines.push(
      row.stores + " 間店｜各店獨立訂閱" + plan.name + "：每期 " + ntd(row.independent) +
      "（" + row.stores + " × " + ntd(plan.monthly) + "），12期合計 " + ntd(installmentTotal(row.independent)) + "。" +
      "改用展店版（總部 1 間＋分店 " + branches + " 間選" + plan.name + "）：每期 " + ntd(row.alliance) +
      "（展店版 " + ntd(plans.ALLIANCE.monthly) + "＋" + connection + "＋分店" + plan.name +
      " " + branches + " × " + ntd(plan.monthly) + "），12期合計 " + ntd(installmentTotal(row.alliance)) + "。",
    );
  }
  return lines.join("\n");
}

/** What paid use costs, in one wording for the trial source and for an answer that mentions it without a price. */
export const PAID_USE_LINE = `正式使用另計，月繳每期 NT$${Math.min(...PUBLIC_PRICING_PLANS.map(p => p.monthly))} 起，最低承諾 12 個月。`;

/** Explicit public allowlist, never a filesystem/doc crawler or tenant query. */
export function brandKnowledge(query: string, now = Date.now(), context?: {question: string; profile: BrandProfile}) {
  const offer = getPublicPricingOffer(now),
    addons = getPublicAddonOffer(now);
  const offerLastDate = toLocalDateStr(new Date(YEAR_END_OFFER_END - 1)).replaceAll("-", "/");
  const bonusMonths = getPublicOfferHighlights(now).bonusMonths;
  const moduleKeywords: Record<string, RegExp> = {
    beauty: /beauty|美容|美業|美甲|美睫|按摩|SPA/iu,
    fitness: /fitness|運動|瑜珈|健身|皮拉提斯/iu,
    music: /music|音樂|鋼琴|樂器/iu,
    slots: /slots|蒸足|時段/iu,
  };
  const relevantModules = BOOKING_TYPES.filter((item) =>
    moduleKeywords[item.id]?.test(query),
  );
  const core: BrandKnowledge[] = [
    {
      ...source(
        "public-cases",
        "公開蒸足真實案例（非美業案例）",
        "/cases",
        PUBLIC_STORE_CASES.map((item) => `${item.name}：${item.intro}`).join(
          "\n",
        ) +
          "\n目前可公開分享的實際店家案例只有上述蒸足門市，沒有美業、運動或音樂店家的公開案例。不得推測名稱、成效、聯絡或參訪安排。",
      ),
      urls: PUBLIC_STORE_CASES.map(
        (item) => `${origin}/cases?store=${item.id}`,
      ),
      kind: "customer-case",
    },
    source("brand", "蒸管家", "/pricing", BRAND_AI_FAQ[0].answer),
    source(
      "trial-application",
      "免費體驗與轉正式收費",
      "/apply",
      BRAND_AI_FAQ[2].answer +
        "\n" + PAID_USE_LINE +
        "\n這是公開申請後續流程，不代表聊天已轉接或已安排聯繫。",
    ),
    source(
      "trial",
      "免費體驗及到期規則",
      "/apply",
      // Every line is a trial-period rule; label it so the model does not
      // generalise trial limits (e.g. unlimited accounts) to paid plans.
      Object.values(PUBLIC_TRIAL_COPY).map((line) => "【免費體驗期間】" + line).join("\n"),
    ),
    source(
      "subscription",
      "月繳條件及資料政策",
      "/pricing",
      PUBLIC_MONTHLY_SUBSCRIPTION_COPY + "\n" + PUBLIC_SUBSCRIPTION_RETENTION +
        // Whether something is free and what it costs are one question: both halves live in the same source.
        "\n正式使用按方案收費；正式使用前可先免費體驗：" + PUBLIC_TRIAL_COPY.activation,
    ),
    source(
      "branches",
      "分店計費規則",
      "/pricing",
      ALLIANCE_BRANCH_PRICING_COPY,
    ),
    source(
      "multi-store-estimates",
      "多店月費試算（依官網公開價格計算）",
      "/pricing",
      multiStoreEstimates(),
    ),
    source(
      "line",
      "LINE串接及外部費用",
      "/pricing/features#reminders",
      PUBLIC_LINE_DEPENDENCY,
    ),
    ...PUBLIC_PRICING_PLANS.map((plan) =>
      source(
        `plan-${plan.id}`,
        plan.name,
        "/pricing",
        `${plan.audience}；${plan.purpose}。月繳每期 NT$${plan.monthly}，12期合計 NT$${plan.annual}；最低承諾12個月，不含年繳贈送。年繳 NT$${plan.annual} 一次繳清，使用${offer.months}個月${bonusMonths > 0 ? `（含加贈${bonusMonths}個月）` : ""}。${offer.active ? `年繳贈送優惠至${offerLastDate}（台灣時間），自正式啟用起算。` : "目前沒有年繳贈送優惠。"}\n${plan.benefits.join("；")}`,
      ),
    ),
    ...relevantModules.map((module) => ({
      ...source(
        `module-${module.id}`,
        module.name,
        `/pricing/features/${module.id}`,
        `${module.who}。${module.question} ${module.detail}。本頁介面為功能示意、範例資料，非實際店家或可操作測試帳號。`,
      ),
      kind: "demonstration" as const,
    })),
  ];
  // A mention of 時段 alone does not identify a steamfoot shop. Prefer the newest question.
  const question = context?.question ?? query;
  const industries = relevantModules.map(m => m.id).filter(id =>
    id === "slots" ? question.includes("蒸足") : moduleKeywords[id]?.test(question));
  if (!industries.length && context?.profile.industry) industries.push(context.profile.industry);
  const operations = publicOperationGuides(question, industries, context?.profile.lastSources);
  const optional: BrandKnowledge[] = [
    source(
      "privacy",
      "隱私權與資料政策",
      "/privacy",
      PUBLIC_SUBSCRIPTION_RETENTION,
    ),
    source(
      "terms",
      "公開服務條款",
      "/terms",
      "服務條款請查看官網；沒有個案資訊時須請專人核對，不自行承諾或操作。",
    ),
    source(
      "refunds",
      "退款政策",
      "/refunds",
      "退款條件請查看官網並請專人確認個案，AI不能執行退款或推測可退金額。",
    ),
    ...Object.entries(trialGuides).map(([id, guide]) => ({
      ...source(
        `setup-${id}`,
        guide.title,
        `/pricing/trial/guide/${id}`,
        "公開申請設定指南入口。請依指南在官方管理介面操作；不要在聊天貼上密碼、Key或邀請連結。",
      ),
      kind: "guide" as const,
    })),
    ...PUBLIC_MARKETING_FAQ.flatMap((group, g) =>
      group.questions.map((faq, i) =>
        source(`faq-${g}-${i}`, faq.question, "/#faq", faq.answers.join("\n")),
      ),
    ),
    ...PUBLIC_ADDON_GROUPS.flatMap((group, i) =>
      group.features.map((feature) =>
        source(
          `addon-${feature.id}`,
          feature.name,
          `/pricing/features#${feature.id}`,
          `${feature.description}；${group.purpose}。每項年繳 NT$${(i === 0 ? addons.toolMonthly : addons.businessMonthly) * 12}，一次繳清，使用${offer.months}個月。是否內含／免費任選依方案與官網說明，不自行承諾免費。`,
        ),
      ),
    ),
    // Index published guides only. Fictional case examples are not product facts.
    ...PUBLIC_GUIDES.filter((g) => g.status === "published").map((g) => ({
      ...source(
        `guide-${g.id}`,
        g.title,
        guidePath(g),
        `公開經營指南：${g.featureName}。文章情境為示意，不是操作帳號、真實顧客案例或成效保證。`,
      ),
      kind: "guide" as const,
    })),
  ];
  // Overlapping bigrams avoid missing a term because it starts at an odd offset.
  const normalized = query.normalize("NFKC").toLowerCase();
  const tokens = [
    ...new Set([
      ...(normalized.match(/[a-z][\w-]+/giu) ?? []),
      ...[...normalized.matchAll(/[\p{Script=Han}]+/gu)].flatMap(([word]) =>
        Array.from({ length: Math.max(0, word.length - 1) }, (_, i) =>
          word.slice(i, i + 2),
        ),
      ),
    ]),
  ];
  const score = (s: BrandKnowledge) =>
    tokens.filter((t) =>
      `${s.id} ${s.title} ${s.text}`.toLowerCase().includes(t.toLowerCase()),
    ).length;
  const selected = optional
    .map((s) => ({ s, score: score(s) }))
    .filter((x) => x.score > 0 && x.s.id.length <= 100)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((x) => x.s);
  const sources = [...core];
  for (const item of [...operations,...selected].slice(0,4))
    if (Buffer.byteLength(JSON.stringify([...sources, item]), "utf8") <= 10_000)
      sources.push(item);
  const version = createHash("sha256")
    .update(JSON.stringify(sources))
    .digest("hex");
  return { version, sources };
}

// Generation and pre-delivery validation must resolve the same article set.
export function brandTurnKnowledge(question: string, profile: BrandProfile) {
  return brandKnowledge(question + JSON.stringify(profile), Date.now(), {question, profile});
}
