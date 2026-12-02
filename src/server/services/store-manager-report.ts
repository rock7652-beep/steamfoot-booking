import "server-only";
import { prisma } from "@/lib/db";
import { addTaiwanDuration, dayRange, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { REVENUE_NET_TYPES, REVENUE_VALID_STATUS } from "@/lib/booking-constants";
import { hasStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { getStoreIndustryModule } from "@/lib/industry-module-server";
import { readAiButlerSettings } from "./ai-butler-settings";
import { computeDaySlots } from "./day-slot-availability";
import { STORE_AI_WORK_LABELS, type StoreAiWork } from "./store-ai-tool-facts";

/**
 * AI 數位店長 1.0 (AI Native Framework E, docs/ai-native-next-phase-plan.md §E): a read-only daily operations
 * report in the existing daily action digest. Every number comes from one query over existing records with the
 * same definitions as the back office (revenue as the dashboard's revenue card, visits as completed bookings), and
 * each attention item quotes its own number; nothing is estimated, written or decided for the manager.
 */
export const EXPIRING_PLAN_DAYS = 7;
const STALE_REQUEST_HOURS = 24;

export type StoreManagerReport = {
  yesterday: { date: string; revenue: number; visits: number };
  /** openSlots is null when availability could not be read (never shown as zero). */
  today: { date: string; bookings: number; people: number; openSlots: number | null; nextOpenSlots: string[] };
  requests: { open: number; stale: number };
  expiringPlans: { count: number; earliest: string | null };
  /** answered: validated answers the customer actually received; undelivered: replies LINE did not deliver. */
  ai: { turns: number; answered: number; undelivered: number; images: number; completed: Partial<Record<StoreAiWork, number>> };
  attention: string[];
};

/** Only stores whose store AI is live (the store manager is part of the AI product); others keep the digest as is. */
export async function storeManagerReportEnabled(storeId: string, database = prisma) {
  if ((await getStoreIndustryModule(storeId)) !== "steamfoot") return false;
  if (!(await hasStoreFeature(storeId, FEATURES.AI_BUTLER))) return false;
  return (await readAiButlerSettings(storeId, database)).settings.enabled;
}

export async function buildStoreManagerReport(storeId: string, now = new Date(), database = prisma): Promise<StoreManagerReport> {
  const today = toLocalDateStr(now);
  const yesterday = addTaiwanDuration(today, -1, "DAY");
  const y = dayRange(yesterday);
  const staleBefore = new Date(now.getTime() - STALE_REQUEST_HOURS * 3_600_000);
  const [revenue, visits, todayAgg, slots, open, stale, [expiring], [ai], completedRows] = await Promise.all([
    // Same definition as the dashboard's revenue card (net of refunds, successful transactions).
    database.transaction.aggregate({ where: { storeId, createdAt: { gte: y.start, lte: y.end }, transactionType: { in: [...REVENUE_NET_TYPES] },
      status: REVENUE_VALID_STATUS }, _sum: { amount: true } }),
    database.booking.aggregate({ where: { storeId, bookingDate: parseTaiwanDateToDbDate(yesterday), bookingStatus: "COMPLETED" }, _sum: { people: true } }),
    database.booking.aggregate({ where: { storeId, bookingDate: parseTaiwanDateToDbDate(today), bookingStatus: { in: ["PENDING", "CONFIRMED"] } },
      _count: { id: true }, _sum: { people: true } }),
    // A failed availability read is reported as unavailable, not as zero open slots (Codex P2).
    computeDaySlots(storeId, today, { customer: true, allowPast: false }).then((r) => r.slots.filter((s) => s.available > 0)).catch((error) => {
      console.error("[StoreManagerReport] availability unavailable", { storeId, error: error instanceof Error ? error.message : "Unknown error" });
      return null;
    }),
    database.storeCustomerRequest.count({ where: { storeId, status: { in: ["PENDING", "IN_PROGRESS"] } } }),
    database.storeCustomerRequest.count({ where: { storeId, status: { in: ["PENDING", "IN_PROGRESS"] }, createdAt: { lt: staleBefore } } }),
    // Totals are aggregated in the database over every matching row, never from a capped sample (Codex P2).
    database.$queryRaw<{ members: bigint | number; earliest: Date | null }[]>`
      SELECT COUNT(DISTINCT "customerId") AS members, MIN("expiryDate") AS earliest FROM public."CustomerPlanWallet"
      WHERE "storeId" = ${storeId} AND status = 'ACTIVE' AND "remainingSessions" > 0
        AND "expiryDate" >= ${parseTaiwanDateToDbDate(today)} AND "expiryDate" <= ${parseTaiwanDateToDbDate(addTaiwanDuration(today, EXPIRING_PLAN_DAYS, "DAY"))}`,
    // A reply LINE did not deliver is not service the customer received (Codex P2); completed store work is counted
    // separately, from the work itself.
    database.$queryRaw<{ turns: bigint | number; answered: bigint | number; undelivered: bigint | number; images: bigint | number }[]>`
      SELECT COUNT(*) AS turns,
        COUNT(*) FILTER (WHERE outcome = 'ANSWER' AND COALESCE(diagnostics->>'delivered', 'true') <> 'false') AS answered,
        COUNT(*) FILTER (WHERE diagnostics->>'delivered' = 'false') AS undelivered,
        COUNT(*) FILTER (WHERE diagnostics->>'image' = 'true') AS images
      FROM public."StoreAiTrialLog" WHERE "storeId" = ${storeId} AND channel = 'LINE' AND "createdAt" >= ${y.start} AND "createdAt" <= ${y.end}`,
    database.$queryRaw<{ work: string; total: bigint | number }[]>`
      SELECT c.key AS work, SUM(CASE WHEN jsonb_typeof(c.value) = 'number' THEN (c.value)::numeric ELSE 0 END) AS total
      FROM public."StoreAiTrialLog" l, jsonb_each(CASE WHEN jsonb_typeof(l.diagnostics->'completed') = 'object' THEN l.diagnostics->'completed' ELSE '{}'::jsonb END) c
      WHERE l."storeId" = ${storeId} AND l.channel = 'LINE' AND l."createdAt" >= ${y.start} AND l."createdAt" <= ${y.end}
      GROUP BY c.key`,
  ]);
  const completed: Partial<Record<StoreAiWork, number>> = {};
  for (const row of completedRows)
    if (row.work in STORE_AI_WORK_LABELS && Number(row.total) > 0) completed[row.work as StoreAiWork] = Number(row.total);
  const report: StoreManagerReport = {
    yesterday: { date: yesterday, revenue: Number(revenue._sum.amount ?? 0), visits: visits._sum.people ?? 0 },
    today: { date: today, bookings: todayAgg._count.id, people: todayAgg._sum.people ?? 0, openSlots: slots ? slots.length : null,
      nextOpenSlots: (slots ?? []).slice(0, 3).map((s) => s.startTime) },
    requests: { open, stale },
    expiringPlans: { count: Number(expiring?.members ?? 0), earliest: expiring?.earliest ? expiring.earliest.toISOString().slice(0, 10) : null },
    ai: { turns: Number(ai?.turns ?? 0), answered: Number(ai?.answered ?? 0), undelivered: Number(ai?.undelivered ?? 0), images: Number(ai?.images ?? 0), completed },
    attention: [],
  };
  report.attention = attentionItems(report);
  return report;
}

const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

/** Facts worth the manager's attention, each with its own number (rules written once, no invented conclusions). */
export function attentionItems(r: StoreManagerReport): string[] {
  const items: string[] = [];
  if (r.requests.stale > 0) items.push(`${r.requests.stale} 筆顧客需求超過 ${STALE_REQUEST_HOURS} 小時尚未處理`);
  if (r.expiringPlans.count > 0)
    items.push(`${r.expiringPlans.count} 位會員的方案 ${EXPIRING_PLAN_DAYS} 天內到期（最早 ${md(r.expiringPlans.earliest!)}），可提醒使用或續約`);
  if (r.today.bookings === 0 && r.today.openSlots !== null && r.today.openSlots > 0) items.push(`今天目前沒有待到店預約，仍有 ${r.today.openSlots} 個可預約時段`);
  if (r.ai.undelivered > 0) items.push(`昨天有 ${r.ai.undelivered} 則 AI 回覆未能送達顧客`);
  const unanswered = r.ai.turns - r.ai.answered - r.ai.undelivered;
  if (unanswered > 0) items.push(`昨天有 ${unanswered} 輪 AI 對話未能完整回答，顧客收到的是部分結果或轉介說明`);
  return items.slice(0, 4);
}

const money = (n: number) => `NT$${Math.round(n).toLocaleString("en-US")}`;

/** The report as text lines appended to the daily digest (LINE native text). */
export function formatStoreManagerReport(r: StoreManagerReport): string[] {
  const work = (Object.entries(r.ai.completed) as [StoreAiWork, number][]).filter(([, n]) => n > 0)
    .map(([key, n]) => `${STORE_AI_WORK_LABELS[key]} ${n}`);
  const lines = [
    `📊 AI 數位店長日報`,
    `昨日（${md(r.yesterday.date)}）：營收 ${money(r.yesterday.revenue)}｜服務 ${r.yesterday.visits} 人次`,
    `今日（${md(r.today.date)}）：待到店預約 ${r.today.bookings} 筆（${r.today.people} 人）｜${r.today.openSlots === null ? "可預約時段暫時無法取得"
      : `可預約時段 ${r.today.openSlots} 個${r.today.nextOpenSlots.length ? `（${r.today.nextOpenSlots.join("、")}${r.today.openSlots > r.today.nextOpenSlots.length ? " 等" : ""}）` : ""}`}`,
    `顧客需求：待處理 ${r.requests.open} 筆${r.requests.stale ? `（超過 ${STALE_REQUEST_HOURS} 小時 ${r.requests.stale} 筆）` : ""}`,
    `方案到期：${EXPIRING_PLAN_DAYS} 天內 ${r.expiringPlans.count} 位${r.expiringPlans.earliest ? `（最早 ${md(r.expiringPlans.earliest)}）` : ""}`,
    `AI 數位管家昨日：處理 ${r.ai.turns} 輪（完整回答並送達 ${r.ai.answered} 輪${r.ai.undelivered ? `，未送達 ${r.ai.undelivered} 則` : ""}${r.ai.images ? `，含圖片 ${r.ai.images} 張` : ""}）${work.length ? `；完成 ${work.join("、")}` : ""}`,
  ];
  if (r.attention.length) lines.push("", "值得注意：", ...r.attention.map((item) => `・${item}`));
  return lines;
}
