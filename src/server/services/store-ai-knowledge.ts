import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { parseBusinessPeriods } from "@/lib/business-periods";
import { addTaiwanDuration, dayRange, formatTWDateTime, toLocalDateStr } from "@/lib/date-utils";
import { resolveCustomerBookingWindow } from "@/lib/shop-config";
import {
  AI_BUTLER_ALWAYS_HUMAN, AI_BUTLER_CAPABILITIES, AI_BUTLER_KNOWLEDGE_FIELDS, type AiButlerSettings,
} from "@/lib/ai-butler-settings";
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
export async function buildStoreAiKnowledge(storeId: string, settings: AiButlerSettings, database = prisma) {
  const today = toLocalDateStr();
  const until = addTaiwanDuration(today, 30, "DAY");
  const [store, shop, hours, special, plans] = await Promise.all([
    database.store.findUnique({ where: { id: storeId }, select: { name: true } }),
    database.shopConfig.findUnique({
      where: { storeId },
      select: { shopName: true, shopPhone: true, address: true, lineOfficialId: true, bookingWindowDays: true, bookableUntilDate: true, bookingOpensAt: true,
        customerBookingLeadMinutes: true, trialEnabled: true, trialDefaultPrice: true },
    }),
    database.businessHours.findMany({ where: { storeId }, orderBy: { dayOfWeek: "asc" } }),
    database.specialBusinessDay.findMany({
      where: { storeId, date: { gte: dayRange(today).start, lte: dayRange(until).end } },
      orderBy: { date: "asc" }, take: 20,
    }),
    database.servicePlan.findMany({
      where: { storeId, isActive: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], take: 30,
      select: { name: true, category: true, price: true, sessionCount: true, validityDays: true, description: true },
    }),
  ]);
  const sources: BrandKnowledge[] = [];
  const name = shop?.shopName && shop.shopName !== "蒸足" ? shop.shopName : store?.name ?? "本店";

  const contact = [`門市名稱：${name}`, shop?.address && `地址：${shop.address}`, shop?.shopPhone && `電話：${shop.shopPhone}`,
    shop?.lineOfficialId && `官方 LINE：${shop.lineOfficialId}`].filter(Boolean);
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

  if (plans.length) {
    sources.push(source("plans", "服務方案與價格", plans.map((p) =>
      `${p.name}（${CATEGORY[p.category] ?? p.category}）：${ntd(Number(p.price))}，${p.sessionCount} 次` +
      `${p.validityDays ? `，購買後 ${p.validityDays} 天內使用` : "，無使用期限"}${p.description ? `。${p.description}` : ""}`).join("\n")));
  }

  if (shop) {
    // Same window rule as the customer booking flow (bookableUntilDate / bookingOpensAt / rolling days).
    const now = new Date();
    const window = resolveCustomerBookingWindow(shop, now);
    const rules = [
      window.opensAt && now < window.opensAt ? `顧客自行預約將於 ${formatTWDateTime(window.opensAt)} 開放，開放前無法自行預約。` : null,
      window.days === null ? `顧客可自行預約到 ${toLocalDateStr(window.closesAt)}（含當日）。` : `顧客可自行預約未來 ${window.days} 天（${window.days * 24} 小時）內的時段。`,
      `顧客自行預約需在開始前 ${shop.customerBookingLeadMinutes} 分鐘完成。`,
      shop.trialEnabled ? `首次體驗價 ${ntd(Number(shop.trialDefaultPrice))}。` : null].filter(Boolean);
    sources.push(source("booking-rules", "預約規則", rules.join("\n")));
  }

  for (const field of AI_BUTLER_KNOWLEDGE_FIELDS) {
    const text = settings.knowledge[field.key];
    if (text) sources.push(source(`note-${field.key}`, field.label, text));
  }

  const allowed = AI_BUTLER_CAPABILITIES.filter((c) => settings.capabilities[c.key]).map((c) => c.label);
  const denied = AI_BUTLER_CAPABILITIES.filter((c) => !settings.capabilities[c.key]).map((c) => c.label);
  sources.push(source("capabilities", "AI 工作權限",
    `門市授權 AI 協助：${allowed.join("、") || "無"}。\n未授權，需交由門市人員：${denied.join("、") || "無"}。\n` +
    `一律由真人處理：${AI_BUTLER_ALWAYS_HUMAN.join("、")}。`));

  const version = createHash("sha256").update(JSON.stringify(sources)).digest("hex");
  return { version, sources, storeName: name };
}
