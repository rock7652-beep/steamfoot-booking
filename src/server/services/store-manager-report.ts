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
import { checkPermission, type PermissionCode } from "@/lib/permissions";
import type { UserRole } from "@prisma/client";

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

/**
 * What one recipient may see, from the existing roles and permissions only (no new settings or permission system),
 * matching the back office pages that show the same data:
 * - revenue: like the dashboard's revenue card, OWNER (or HQ ADMIN) with transaction.read and the store's transaction
 *   management feature (the card is masked for every other role);
 * - bookings, open slots and customer requests: booking.read (bookings, and the reminder center's customer requests);
 * - expiring plans: wallet.read with the plan management feature;
 * - the AI butler's results: business_hours.manage (the AI butler settings page).
 */
export type ReportView = { revenue: boolean; bookings: boolean; plans: boolean; ai: boolean };
type ReportSection = keyof ReportView;
type Attention = { section: ReportSection; text: string };

/** Facts worth the manager's attention, each with its own number (rules written once, no invented conclusions). */
export function attentionItems(r: StoreManagerReport, view: ReportView = FULL_VIEW): string[] {
  const items: Attention[] = [];
  if (r.requests.stale > 0) items.push({ section: "bookings", text: `${r.requests.stale} 筆顧客需求超過 ${STALE_REQUEST_HOURS} 小時尚未處理` });
  if (r.expiringPlans.count > 0) items.push({ section: "plans",
    text: `${r.expiringPlans.count} 位會員的方案 ${EXPIRING_PLAN_DAYS} 天內到期（最早 ${md(r.expiringPlans.earliest!)}），可提醒使用或續約` });
  if (r.today.bookings === 0 && r.today.openSlots !== null && r.today.openSlots > 0)
    items.push({ section: "bookings", text: `今天目前沒有待到店預約，仍有 ${r.today.openSlots} 個可預約時段` });
  if (r.ai.undelivered > 0) items.push({ section: "ai", text: `昨天有 ${r.ai.undelivered} 則 AI 回覆未能送達顧客` });
  const unanswered = r.ai.turns - r.ai.answered - r.ai.undelivered;
  if (unanswered > 0) items.push({ section: "ai", text: `昨天有 ${unanswered} 輪 AI 對話未能完整回答，顧客收到的是部分結果或轉介說明` });
  return items.filter((item) => view[item.section]).map((item) => item.text).slice(0, 4);
}
const FULL_VIEW: ReportView = { revenue: true, bookings: true, plans: true, ai: true };

/**
 * The recipient's own back-office identity: the staff member the recipient was set up for, or the one active staff
 * member of this store whose LINE login is this recipient. Anything else (not found, another store, inactive, or
 * more than one match) is unknown, and an unknown recipient gets no report at all.
 */
export async function recipientReportView(storeId: string, recipient: { lineUserId: string; legacyStaffId: string | null },
  database = prisma, check: typeof checkPermission = checkPermission): Promise<ReportView | null> {
  const select = { id: true, storeId: true, status: true, user: { select: { role: true } } } as const;
  const candidates = recipient.legacyStaffId
    ? await database.staff.findMany({ where: { id: recipient.legacyStaffId, storeId, status: "ACTIVE" }, select, take: 2 })
    : await database.staff.findMany({ where: { storeId, status: "ACTIVE",
        user: { accounts: { some: { provider: "line", providerAccountId: recipient.lineUserId } } } }, select, take: 2 });
  if (candidates.length !== 1) return null;
  return staffReportView(storeId, { id: candidates[0].id, role: candidates[0].user.role }, check);
}

/** The report sections one back-office user may see in this store, from their existing role and permissions. */
export async function staffReportView(storeId: string, staff: { id: string | null; role: UserRole },
  check: typeof checkPermission = checkPermission): Promise<ReportView> {
  const role = staff.role;
  const can = async (code: PermissionCode) => { try { return await check(role, staff.id, code); } catch { return false; } };
  const [transactions, bookings, wallets, settings, txFeature, planFeature] = await Promise.all([
    can("transaction.read"), can("booking.read"), can("wallet.read"), can("business_hours.manage"),
    hasStoreFeature(storeId, FEATURES.TRANSACTION_MANAGEMENT).catch(() => false), hasStoreFeature(storeId, FEATURES.PLAN_MANAGEMENT).catch(() => false),
  ]);
  return { revenue: (role === "OWNER" || role === "ADMIN") && transactions && txFeature, bookings, plans: wallets && planFeature, ai: settings };
}

const money = (n: number) => `NT$${Math.round(n).toLocaleString("en-US")}`;

/**
 * The report as text lines for one recipient (LINE native text). A section the recipient may not see is left out
 * entirely, with no locked placeholder; with nothing visible there is no report at all.
 */
export function formatStoreManagerReport(r: StoreManagerReport, view: ReportView = FULL_VIEW): string[] {
  const work = (Object.entries(r.ai.completed) as [StoreAiWork, number][]).filter(([, n]) => n > 0)
    .map(([key, n]) => `${STORE_AI_WORK_LABELS[key]} ${n}`);
  const yesterday = [view.revenue ? `營收 ${money(r.yesterday.revenue)}` : null, view.bookings ? `服務 ${r.yesterday.visits} 人次` : null]
    .filter(Boolean).join("｜");
  const body = [
    yesterday ? `昨日（${md(r.yesterday.date)}）：${yesterday}` : null,
    view.bookings ? `今日（${md(r.today.date)}）：待到店預約 ${r.today.bookings} 筆（${r.today.people} 人）｜${r.today.openSlots === null ? "可預約時段暫時無法取得"
      : `可預約時段 ${r.today.openSlots} 個${r.today.nextOpenSlots.length ? `（${r.today.nextOpenSlots.join("、")}${r.today.openSlots > r.today.nextOpenSlots.length ? " 等" : ""}）` : ""}`}` : null,
    view.bookings ? `顧客需求：待處理 ${r.requests.open} 筆${r.requests.stale ? `（超過 ${STALE_REQUEST_HOURS} 小時 ${r.requests.stale} 筆）` : ""}` : null,
    view.plans ? `方案到期：${EXPIRING_PLAN_DAYS} 天內 ${r.expiringPlans.count} 位${r.expiringPlans.earliest ? `（最早 ${md(r.expiringPlans.earliest)}）` : ""}` : null,
    view.ai ? `AI 數位管家昨日：處理 ${r.ai.turns} 輪（完整回答並送達 ${r.ai.answered} 輪${r.ai.undelivered ? `，未送達 ${r.ai.undelivered} 則` : ""}${r.ai.images ? `，含圖片 ${r.ai.images} 張` : ""}）${work.length ? `；完成 ${work.join("、")}` : ""}` : null,
  ].filter((line): line is string => line !== null);
  if (!body.length) return [];
  const attention = attentionItems(r, view);
  return ["📊 AI 數位店長日報", ...body, ...(attention.length ? ["", "值得注意：", ...attention.map((item) => `・${item}`)] : [])];
}

const REPORT_HEADER = "📊 AI 數位店長日報";
/** The sections a rendered report shows (each visible section always has its own main line). */
function sectionsShown(lines: string[]): ReportView {
  const yesterday = lines.find((line) => line.startsWith("昨日（")) ?? "";
  return {
    revenue: yesterday.includes("營收 "),
    bookings: /服務 \d+ 人次/.test(yesterday) || lines.some((line) => line.startsWith("今日（") || line.startsWith("顧客需求：")),
    plans: lines.some((line) => line.startsWith("方案到期：")),
    ai: lines.some((line) => line.startsWith("AI 數位管家昨日")),
  };
}

/**
 * A stored daily digest shown to another back-office user (the notification log): the report part stays only when
 * the viewer may see every section it shows; otherwise it is removed, with no locked placeholder (Codex P1).
 */
export function redactStoreManagerReport(body: string, viewer: ReportView): string {
  const lines = body.split("\n");
  const start = lines.indexOf(REPORT_HEADER);
  if (start < 0) return body;
  let end = lines.findIndex((line, i) => i > start && line.startsWith("前往"));
  if (end < 0) end = lines.length;
  while (end > start && lines[end - 1] === "") end--;
  const shown = sectionsShown(lines.slice(start, end));
  if ((Object.keys(shown) as ReportSection[]).every((section) => !shown[section] || viewer[section])) return body;
  const from = start > 0 && lines[start - 1] === "" ? start - 1 : start;
  return [...lines.slice(0, from), ...lines.slice(end)].join("\n");
}
