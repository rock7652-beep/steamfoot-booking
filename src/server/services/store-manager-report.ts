import "server-only";
import { prisma } from "@/lib/db";
import { STALE_REQUEST_HOURS } from "@/lib/store-notice-requests";
import { addTaiwanDuration, dayRange, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { REVENUE_NET_TYPES, REVENUE_VALID_STATUS } from "@/lib/booking-constants";
import { hasStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { getStoreIndustryModule } from "@/lib/industry-module-server";
import { readAiButlerSettings } from "./ai-butler-settings";
import { computeDaySlots } from "./day-slot-availability";
import { loadDayBusinessHoursContext } from "@/lib/business-hours-resolver";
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
/** A long list shows its priority items and its total; the rest is in the back office (查看待辦). */
const LIST_LIMIT = 3;
const SUMMARY_CHARS = 18;

export type ReportRequestItem = { name: string; summary: string; status: "PENDING" | "IN_PROGRESS"; stale: boolean };
export type ReportPlanItem = { name: string; plan: string; remaining: number; expiry: string };
/** The daily to-do digest's own counts, merged into the report for recipients who also receive the digest. */
export type ReportTodo = { pendingPayment: number; incompleteService: number; waitingSupport: number; waitingSupportNames: string[]; course?: boolean };

export type StoreManagerReport = {
  yesterday: { date: string; revenue: number; visits: number };
  /** openSlots is null when availability could not be read (never shown as zero); closed: the store's own 公休 rule. */
  today: { date: string; bookings: number; people: number; openSlots: number | null; nextOpenSlots: string[]; closed?: boolean };
  /** open = pending + inProgress; created: new in the last 24 hours; closedYesterday by outcome; items: priority order. */
  requests: { open: number; stale: number; pending?: number; inProgress?: number; created?: number;
    closedYesterday?: { handled: number; dismissed: number }; items?: ReportRequestItem[] };
  expiringPlans: { count: number; earliest: string | null; items?: ReportPlanItem[] };
  /** answered: validated answers the customer actually received; undelivered: replies LINE did not deliver. */
  ai: { turns: number; answered: number; undelivered: number; images: number; completed: Partial<Record<StoreAiWork, number>> };
  attention: string[];
  todo?: ReportTodo;
};

/** Only stores whose store AI is live (the store manager is part of the AI product); others keep the digest as is. */
export async function storeManagerReportEnabled(storeId: string, database = prisma) {
  if ((await getStoreIndustryModule(storeId)) !== "steamfoot") return false;
  if (!(await hasStoreFeature(storeId, FEATURES.AI_BUTLER))) return false;
  return (await readAiButlerSettings(storeId, database)).settings.enabled;
}

/** A customer- or staff-entered value (name, request, plan) on one line: an embedded line break could otherwise
 * pose as a section heading or the footer and break per-section redaction (Codex P1). */
const oneLine = (text: string) => text.replace(/[\r\n\v\f\u0085\u2028\u2029]+/g, " ").trim();
const short = (text: string) => { const chars = Array.from(text.replace(/\s+/g, " ").trim()); return chars.length > SUMMARY_CHARS ? `${chars.slice(0, SUMMARY_CHARS).join("")}…` : chars.join(""); };

export async function buildStoreManagerReport(storeId: string, now = new Date(), database = prisma, todo?: ReportTodo): Promise<StoreManagerReport> {
  const today = toLocalDateStr(now);
  const yesterday = addTaiwanDuration(today, -1, "DAY");
  const y = dayRange(yesterday);
  const staleBefore = new Date(now.getTime() - STALE_REQUEST_HOURS * 3_600_000);
  const expiringTo = parseTaiwanDateToDbDate(addTaiwanDuration(today, EXPIRING_PLAN_DAYS, "DAY"));
  const [revenue, visits, todayAgg, slots, closed, openRequests, [closedYesterday], [expiring], expiringRows, [ai], completedRows] = await Promise.all([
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
    // 今日公休 only from a confirmed rule for today (a special closed day or the weekly day off). Missing business
    // hours, a training day or an unreadable rule are never shown as 公休.
    loadDayBusinessHoursContext(storeId, today).then((ctx) => ctx.rule.status === "closed" && ctx.rule.source !== "none").catch(() => false),
    // Every open request is counted in the database (Codex P2); only the listed few are read: within each status the
    // oldest come first, which also puts overdue ones first.
    Promise.all([
      database.storeCustomerRequest.count({ where: { storeId, status: "PENDING" } }),
      database.storeCustomerRequest.count({ where: { storeId, status: "IN_PROGRESS" } }),
      database.storeCustomerRequest.count({ where: { storeId, status: { in: ["PENDING", "IN_PROGRESS"] }, createdAt: { lt: staleBefore } } }),
      // 近 24 小時新增 counts every request received in the window, including ones already closed (Codex P2).
      database.storeCustomerRequest.count({ where: { storeId, createdAt: { gte: staleBefore } } }),
      ...(["PENDING", "IN_PROGRESS"] as const).map((status) => database.storeCustomerRequest.findMany({ where: { storeId, status },
        select: { displayName: true, summary: true, status: true, createdAt: true }, orderBy: { createdAt: "asc" }, take: LIST_LIMIT })),
    ]),
    // Every request closed yesterday, split by the outcome of its latest closing (as customerRequestOutcome reads it:
    // no recorded outcome is 已處理), aggregated in the database over all rows (Codex P2).
    database.$queryRaw<{ total: bigint | number; dismissed: bigint | number }[]>`
      SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE (
        SELECT e->>'outcome' FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.history) = 'array' THEN r.history ELSE '[]'::jsonb END) WITH ORDINALITY AS h(e, i)
        WHERE e->>'kind' = 'status' AND e->>'to' = 'DONE' ORDER BY i DESC LIMIT 1) = 'DISMISSED') AS dismissed
      FROM public."StoreCustomerRequest" r
      WHERE r."storeId" = ${storeId} AND r.status = 'DONE' AND r."statusChangedAt" >= ${y.start} AND r."statusChangedAt" <= ${y.end}`,
    // Totals are aggregated in the database over every matching row, never from a capped sample (Codex P2).
    database.$queryRaw<{ members: bigint | number; earliest: Date | null }[]>`
      SELECT COUNT(DISTINCT "customerId") AS members, MIN("expiryDate") AS earliest FROM public."CustomerPlanWallet"
      WHERE "storeId" = ${storeId} AND status = 'ACTIVE' AND "remainingSessions" > 0
        AND "expiryDate" >= ${parseTaiwanDateToDbDate(today)} AND "expiryDate" <= ${expiringTo}`,
    // One line per member (their earliest-expiring plan), so the listed names and the member total agree (Codex P2).
    database.$queryRaw<{ name: string; plan: string | null; remaining: number; expiry: Date }[]>`
      SELECT x.name, x.plan, x.remaining, x.expiry FROM (
        SELECT DISTINCT ON (w."customerId") c.name, p.name AS plan, w."remainingSessions" AS remaining, w."expiryDate" AS expiry
        FROM public."CustomerPlanWallet" w JOIN public."Customer" c ON c.id = w."customerId" LEFT JOIN public."ServicePlan" p ON p.id = w."planId"
        WHERE w."storeId" = ${storeId} AND w.status = 'ACTIVE' AND w."remainingSessions" > 0
          AND w."expiryDate" >= ${parseTaiwanDateToDbDate(today)} AND w."expiryDate" <= ${expiringTo}
        ORDER BY w."customerId", w."expiryDate", w."remainingSessions") x
      ORDER BY x.expiry, x.remaining, x.name LIMIT ${LIST_LIMIT}`,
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
  const [pending, inProgress, stale, created, pendingRows, inProgressRows] = openRequests as [number, number, number, number,
    { displayName: string | null; summary: string; status: string; createdAt: Date }[], { displayName: string | null; summary: string; status: string; createdAt: Date }[]];
  const isStale = (r: { createdAt: Date }) => r.createdAt.getTime() < staleBefore.getTime();
  // Priority: overdue first, then 待處理 before 處理中, oldest first within each.
  const rank = (r: { status: string; createdAt: Date }) => (isStale(r) ? 0 : 2) + (r.status === "PENDING" ? 0 : 1);
  const prioritized = [...pendingRows, ...inProgressRows].sort((a, b) => rank(a) - rank(b) || a.createdAt.getTime() - b.createdAt.getTime());
  const dismissed = Number(closedYesterday?.dismissed ?? 0);
  const report: StoreManagerReport = {
    yesterday: { date: yesterday, revenue: Number(revenue._sum.amount ?? 0), visits: visits._sum.people ?? 0 },
    today: { date: today, bookings: todayAgg._count.id, people: todayAgg._sum.people ?? 0, openSlots: slots ? slots.length : null,
      nextOpenSlots: (slots ?? []).slice(0, 3).map((s) => s.startTime), closed },
    requests: {
      open: pending + inProgress, stale, pending, inProgress, created,
      closedYesterday: { handled: Number(closedYesterday?.total ?? 0) - dismissed, dismissed },
      items: prioritized.slice(0, LIST_LIMIT).map((r) => ({ name: r.displayName ?? "LINE 顧客", summary: short(r.summary),
        status: r.status === "IN_PROGRESS" ? "IN_PROGRESS" : "PENDING", stale: isStale(r) })),
    },
    expiringPlans: { count: Number(expiring?.members ?? 0), earliest: expiring?.earliest ? expiring.earliest.toISOString().slice(0, 10) : null,
      items: expiringRows.map((w) => ({ name: w.name, plan: w.plan ?? "方案", remaining: Number(w.remaining),
        expiry: w.expiry.toISOString().slice(0, 10) })) },
    ai: { turns: Number(ai?.turns ?? 0), answered: Number(ai?.answered ?? 0), undelivered: Number(ai?.undelivered ?? 0), images: Number(ai?.images ?? 0), completed },
    attention: [],
    ...(todo ? { todo } : {}),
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

/**
 * Facts worth the manager's attention that no section already lists, each with its own number (rules written once,
 * no invented conclusions). Overdue requests and expiring plans are shown by name in their own sections.
 */
export function attentionItems(r: StoreManagerReport, view: ReportView = FULL_VIEW): string[] {
  const items: Attention[] = [];
  if (!r.today.closed && r.today.bookings === 0 && r.today.openSlots !== null && r.today.openSlots > 0)
    items.push({ section: "bookings", text: `今天目前沒有待到店預約，仍有 ${r.today.openSlots} 個可預約時段` });
  if (r.ai.undelivered > 0) items.push({ section: "ai", text: `昨天有 ${r.ai.undelivered} 則 AI 回覆未能送達顧客` });
  const unanswered = r.ai.turns - r.ai.answered - r.ai.undelivered;
  if (unanswered > 0) items.push({ section: "ai", text: `昨天有 ${unanswered} 輪 AI 對話未完整回答，建議查看對話紀錄` });
  return items.filter((item) => view[item.section]).map((item) => item.text).slice(0, 4);
}
const FULL_VIEW: ReportView = { revenue: true, bookings: true, plans: true, ai: true };

/**
 * AI 數位店長日報 follows the person who turned it on for this recipient (staffId = 開啟者). Their identity and current
 * permissions are re-checked before every send: a stopped, demoted or other-store account means no report at all.
 */
export async function recipientReportView(storeId: string, recipient: { staffId: string | null },
  database = prisma, check: typeof checkPermission = checkPermission): Promise<ReportView | null> {
  const { resolveReportIdentity } = await import("./manager-report-identity");
  const identity = await resolveReportIdentity(storeId, recipient.staffId, database);
  if (!identity) return null;
  return staffReportView(storeId, { id: identity.staffId, role: identity.role }, identity.check ?? check);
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
const WEEKDAY = ["日", "一", "二", "三", "四", "五", "六"];
const weekday = (date: string) => WEEKDAY[new Date(`${date}T00:00:00Z`).getUTCDay()];

export const REPORT_HEADER = "📊 AI 數位店長日報";
/** Section headings (the shared LINE card shows a line starting with ■ as a heading). */
export const REPORT_SECTIONS = {
  yesterday: "■ 昨日營運", today: "■ 今日營運", todo: "■ 優先待辦", requests: "■ 顧客需求", care: "■ 顧客關懷", ai: "■ AI 工作成果",
} as const;
const TODO_LINE = /^・(待確認付款|昨日未完成服務|昨日待處理出席|尚未接手客服)/;

function todoLines(todo: ReportTodo) {
  const lines: string[] = [];
  if (todo.pendingPayment > 0) lines.push(`・待確認付款 ${todo.pendingPayment} 筆`);
  if (todo.incompleteService > 0) lines.push(todo.course ? `・昨日待處理出席 ${todo.incompleteService} 人次` : `・昨日未完成服務 ${todo.incompleteService} 筆`);
  if (todo.waitingSupport > 0) {
    const names = todo.waitingSupportNames.slice(0, LIST_LIMIT).map(oneLine);
    lines.push(`・尚未接手客服 ${todo.waitingSupport} 位${names.length ? `：${names.join("、")}${todo.waitingSupport > names.length ? " 等" : ""}` : ""}`);
  }
  return lines;
}

/**
 * The report as text lines for one recipient, one section per heading. A section the recipient may not see is left
 * out entirely, with no locked placeholder; with nothing visible there is no report at all. `withTodo` merges the
 * daily to-do digest (only for a recipient who also receives the digest: never wider than what they already get).
 */
export function formatStoreManagerReport(r: StoreManagerReport, view: ReportView = FULL_VIEW, options: { withTodo?: boolean } = {}): string[] {
  const sections: string[][] = [];
  const yesterday = [view.revenue ? `營收 ${money(r.yesterday.revenue)}` : null, view.bookings ? `服務 ${r.yesterday.visits} 人次` : null]
    .filter(Boolean).join("｜");
  if (yesterday) sections.push([`${REPORT_SECTIONS.yesterday}（${md(r.yesterday.date)}）`, yesterday]);
  if (view.bookings) sections.push([`${REPORT_SECTIONS.today}（${md(r.today.date)}）`, r.today.closed ? "今日公休"
    : `待到店預約 ${r.today.bookings} 筆（${r.today.people} 人）｜${r.today.openSlots === null ? "可預約時段暫時無法取得"
      : `可預約時段 ${r.today.openSlots} 個${r.today.nextOpenSlots.length ? `（${r.today.nextOpenSlots.join("、")}${r.today.openSlots > r.today.nextOpenSlots.length ? " 等" : ""}）` : ""}`}`]);
  const priority = [...(options.withTodo && r.todo ? todoLines(r.todo) : []), ...attentionItems(r, view).map((item) => `・${item}`)];
  if (priority.length) sections.push([REPORT_SECTIONS.todo, ...priority]);
  if (view.bookings) {
    const q = r.requests;
    const closed = q.closedYesterday ?? { handled: 0, dismissed: 0 };
    const counts = [`待處理 ${q.pending ?? q.open}`, ...(q.inProgress ? [`處理中 ${q.inProgress}`] : []), ...(q.created ? [`近 24 小時新增 ${q.created}`] : []),
      ...(q.stale ? [`超過 ${STALE_REQUEST_HOURS} 小時 ${q.stale}`] : [])].join("｜");
    const items = (q.items ?? []).map((i) => `・${oneLine(i.name)}｜${oneLine(i.summary)}${i.status === "IN_PROGRESS" ? "（處理中）" : ""}${i.stale ? `（超過 ${STALE_REQUEST_HOURS} 小時）` : ""}`);
    const rest = q.open - items.length;
    const closedTotal = closed.handled + closed.dismissed;
    const closedLine = closedTotal > 0
      ? `昨日結案 ${closedTotal} 筆（${[closed.handled ? `已處理 ${closed.handled}` : "", closed.dismissed ? `無需處理 ${closed.dismissed}` : ""].filter(Boolean).join("・")}）` : null;
    sections.push([REPORT_SECTIONS.requests, q.open ? counts : "目前沒有待處理需求", ...items, ...(rest > 0 && items.length ? [`其餘 ${rest} 筆請至後台查看`] : []),
      ...(closedLine ? [closedLine] : [])]);
  }
  if (view.plans && r.expiringPlans.count > 0) {
    const items = (r.expiringPlans.items ?? []).map((p) => `・${oneLine(p.name)}｜${oneLine(p.plan)}｜剩 ${p.remaining} 堂｜${md(p.expiry)} 到期`);
    sections.push([REPORT_SECTIONS.care, `${EXPIRING_PLAN_DAYS} 天內方案到期 ${r.expiringPlans.count} 位，可提醒使用或續約`, ...items,
      ...(r.expiringPlans.count > items.length && items.length ? ["其餘請至後台查看"] : [])]);
  }
  if (view.ai) {
    const work = (Object.entries(r.ai.completed) as [StoreAiWork, number][]).filter(([, n]) => n > 0).map(([key, n]) => `${STORE_AI_WORK_LABELS[key]} ${n}`);
    sections.push([`${REPORT_SECTIONS.ai}（${md(r.yesterday.date)}）`,
      `回覆顧客 ${r.ai.turns} 輪，完整送達 ${r.ai.answered} 輪${r.ai.undelivered ? `，未送達 ${r.ai.undelivered} 則` : ""}${r.ai.images ? `，看圖 ${r.ai.images} 張` : ""}`,
      ...(work.length ? [`完成：${work.join("、")}`] : [])]);
  }
  // Nothing of the store's own data is visible: to-do lines alone are the digest's job, not a report.
  if (!sections.some((section) => section[0] !== REPORT_SECTIONS.todo)) return [];
  return [`${REPORT_HEADER}｜${md(r.today.date)}（${weekday(r.today.date)}）`, ...sections.flatMap((section) => ["", ...section])];
}

/** Report data each section heading needs (used to redact a stored report for another viewer). */
const SECTION_VIEW: Array<[string, ReportSection]> = [
  [REPORT_SECTIONS.today, "bookings"], [REPORT_SECTIONS.requests, "bookings"], [REPORT_SECTIONS.care, "plans"], [REPORT_SECTIONS.ai, "ai"],
];

/** The sections an older (pre-heading) rendered report shows. */
function legacySectionsShown(lines: string[]): ReportView {
  const yesterday = lines.find((line) => line.startsWith("昨日（")) ?? "";
  return {
    revenue: yesterday.includes("營收 "),
    bookings: /服務 \d+ 人次/.test(yesterday) || lines.some((line) => line.startsWith("今日（") || line.startsWith("顧客需求：")),
    plans: lines.some((line) => line.startsWith("方案到期：")),
    ai: lines.some((line) => line.startsWith("AI 數位管家昨日")),
  };
}

const isAction = (line: string) => /^(前往|查看)[^：]*：https:\/\//.test(line);

/**
 * A stored daily report shown to another back-office user (the notification log): each section stays only when the
 * viewer may see it (revenue is removed from the 昨日 line), with no locked placeholder (Codex P1). The merged to-do
 * lines are the digest's own content and stay. An older report without headings is kept or removed whole.
 */
export function redactStoreManagerReport(body: string, viewer: ReportView): string {
  const lines = body.split("\n");
  const start = lines.findIndex((line) => line.startsWith(REPORT_HEADER));
  if (start < 0) return body;
  // The footer is only the trailing run of action links: a line inside the report never ends it (Codex P1).
  let end = lines.length;
  while (end > start + 1 && (isAction(lines[end - 1]) || lines[end - 1] === "")) end--;
  const report = lines.slice(start, end);
  if (!report.some((line) => line.startsWith("■ "))) {
    const shown = legacySectionsShown(report);
    if ((Object.keys(shown) as ReportSection[]).every((section) => !shown[section] || viewer[section])) return body;
    const from = start > 0 && lines[start - 1] === "" ? start - 1 : start;
    return [...lines.slice(0, from), ...lines.slice(end)].join("\n");
  }
  const kept: string[] = [];
  let section: string[] = [];
  const flush = () => {
    const heading = section[0];
    if (!heading) return;
    const body = section.slice(1);
    const need = SECTION_VIEW.find(([prefix]) => heading.startsWith(prefix))?.[1];
    if (heading.startsWith(REPORT_SECTIONS.yesterday)) {
      const parts = (body[0] ?? "").split("｜").filter((part) => (part.startsWith("營收 ") ? viewer.revenue : viewer.bookings));
      if (parts.length) kept.push("", heading, parts.join("｜"));
    } else if (heading.startsWith(REPORT_SECTIONS.todo)) {
      const items = body.filter((line) => TODO_LINE.test(line) || (/AI/.test(line) ? viewer.ai : viewer.bookings));
      if (items.length) kept.push("", heading, ...items);
    } else if (need && viewer[need]) kept.push("", heading, ...body);
    section = [];
  };
  for (const line of report.slice(1)) {
    if (line.startsWith("■ ")) { flush(); section = [line]; } else if (section.length && line !== "") section.push(line);
  }
  flush();
  const before = lines.slice(0, start), after = lines.slice(end);
  if (kept.some((line) => line.startsWith("■ ") && !line.startsWith(REPORT_SECTIONS.todo))) return [...before, report[0], ...kept, ...after].join("\n");
  // Only the merged to-do lines are left for this viewer: show them as the to-do digest they would have received.
  const todo = kept.filter((line) => line !== "" && !line.startsWith("■ "));
  return [...before, ...(todo.length ? ["☀️ 今日待辦", "", ...todo] : []), ...after].join("\n");
}
