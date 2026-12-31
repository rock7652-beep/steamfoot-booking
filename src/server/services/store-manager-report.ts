import "server-only";
import { prisma } from "@/lib/db";
import { STALE_REQUEST_HOURS } from "@/lib/store-notice-requests";
import { addTaiwanDuration, dayRange, formatTWDateTime, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { REVENUE_NET_TYPES, REVENUE_VALID_STATUS } from "@/lib/booking-constants";
import { hasStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { getStoreIndustryModule } from "@/lib/industry-module-server";
import { MEMBER_LOGIN_REVIEW_CATEGORY, type CustomerRequestCategory } from "@/lib/customer-request-categories";
import { readAiButlerSettings } from "./ai-butler-settings";
import { computeDaySlots } from "./day-slot-availability";
import { loadDayBusinessHoursContext } from "@/lib/business-hours-resolver";
import { readCashbookRevenue } from "@/server/queries/cashbook-revenue";
import { STORE_AI_WORK_LABELS, type StoreAiWork } from "./store-ai-tool-facts";
import { checkPermission, type PermissionCode } from "@/lib/permissions";
import { knowledgeGapItems, type GapRow, type KnowledgeGapItem } from "./store-ai-knowledge-gaps";
import type { UserRole } from "@prisma/client";
import { parseOperations, type OperationIntent } from "./store-customer-request-operations";
import { maskSensitiveIdentifiers } from "@/lib/digital-butler-sensitive-json";
import { BINDING_LINK, CARE_AUTO, CARE_AUTO_UNAVAILABLE, CARE_LINK, CARE_OUTCOME, CARE_OUTCOME_SOURCES, CARE_PENDING, REMINDER_LINK, pickReportGuide, reportGuideKindOf, reportGuideLines, reportGuideNeed, type ReportGuide, type ReportGuideKind } from "@/lib/store-manager-report-guides";
import type { CarePendingSummary } from "@/server/queries/customer-care-summary";
import { CARE_OUTCOME_DAYS, CARE_SOURCES, CARE_SOURCE_LABELS, type CareOutcomeSummary } from "@/lib/care-outcomes";
import { CARE_AUTO_TRACK_DAYS, careAutoWriterOf, isCareAutomationKind, type CareAutoOutcomeCounts } from "@/lib/care-automation";

/**
 * AI 數位店長日報 (AI Native Framework E, docs/ai-native-next-phase-plan.md §E): a read-only daily report. Every number
 * and every next step comes from existing records and fixed rules (no model call: the report is sent the same when the
 * AI service is down). Revenue uses the 營運報表 definition; open slots come from the customer booking engine; the
 * store's own business-hours settings say whether a day was a day off. A value that could not be read is shown as
 * unavailable, never as zero, and a day whose rule cannot be confirmed is never labelled.
 */
export const EXPIRING_PLAN_DAYS = 7;
/** A short list is shown whole; a longer one shows this many and says what the rest are (查看待辦 has them all). */
const LIST_FULL = 6;
const LIST_SHOWN = 5;
const SLOT_TIMES_SHOWN = 8;

export type DayKind = "open" | "closed" | "training" | "special" | "unknown";
export type ReportRequestItem = { name: string; summary: string; status: "PENDING" | "IN_PROGRESS"; stale: boolean;
  category?: CustomerRequestCategory | string; preferredDate?: string | null; customerId?: string | null; since?: string;
  /** M3: what the customer asked, as the relay recorded it (structured, not read from words). Absent for older requests. */
  intents?: { intent: OperationIntent; date: string | null }[];
  /** M3: what the store's own records already show (DONE or PARTIAL). `money`: the text is a purchase or refund (payments view only). */
  progress?: { state: "DONE" | "PARTIAL"; text: string; money: boolean } };
/** A customer whose last AI turn was not answered: who, and what they were after (from the tools the turn used; the log
 * keeps no message text). need is a fixed code, worded by unresolvedNeed. */
export type ReportUnresolvedItem = { name: string | null; need: UnresolvedNeed; since?: string; channel?: "LINE" | "MSGR" };
export type UnresolvedNeed = "support" | "booking" | "change" | "plan" | "relay" | "info" | "image" | "unknown";
export type ReportPlanItem = { name: string; plan: string; total?: number; remaining: number; booked?: number; expiry: string;
  /** Store business days from today to the expiry (inclusive), by the store's business settings; null: unknown. */
  businessDays?: number | null };
/** The daily to-do digest's own counts (and, for the report, who they are), merged for recipients who also receive the digest. */
export type ReportTodo = { pendingPayment: number; incompleteService: number; waitingSupport: number; waitingSupportNames: string[]; course?: boolean;
  payments?: { name: string; customerId: string | null; amount: number; method: string; since: string }[];
  services?: { name: string; slotTime: string; people: number }[];
  support?: { name: string; since: string | null }[] };

/** The industry whose own business services filled the report's numbers (wording follows it: 服務／出席, 預約／課堂). */
export type ReportModule = "steamfoot" | "course" | "beauty";
export type StoreManagerReport = {
  /** Absent: 蒸足 (reports stored before other modules joined). */
  module?: ReportModule;
  /** The day reported (22:00 report, since 2026-12-13: today until 22:00; before: yesterday). revenue / visits are null
   * when they could not be read (never shown as zero); day: the store's own rule for that day. */
  yesterday: { date: string; revenue: number | null; visits: number | null; day?: DayKind };
  /** The next day's bookings (22:00 report: tomorrow; before: today). openSlots / seats are null when availability could
   * not be read, absent when the module has no open-slot count; sessions: that day's classes (course); closed: the store's
   * own 公休 rule for that day; next: when it is 公休, the following business day's bookings (null: unknown). */
  today: { date: string; bookings: number | null; people: number | null; openSlots?: number | null; seats?: number | null; sessions?: number | null;
    nextOpenSlots: string[]; closed?: boolean; next?: { date: string; bookings: number; people: number } | null };
  /** open = pending + inProgress (null: unreadable); created: received in the last 24 hours; items: priority order. */
  requests: { open: number | null; stale: number; pending?: number; inProgress?: number; created?: number;
    closedYesterday?: { handled: number; dismissed: number }; items?: ReportRequestItem[] };
  /** count: members whose plan expires within `days` (default 7) with sessions left (null: unreadable). A module without
   * a per-member list gives the count only. */
  expiringPlans: { count: number | null; earliest?: string | null; items?: ReportPlanItem[]; days?: number };
  /** answered: validated answers the customer actually received; unresolved: customers whose last AI turn was not answered
   * and who left no open request (names only when the store already knows them). */
  ai: { turns: number; answered: number; undelivered: number; images: number; completed: Partial<Record<StoreAiWork, number>>;
    unresolved?: { count: number; names: string[]; items?: ReportUnresolvedItem[] };
    /** M5 K5 知識缺口: gaps several customers met (merged by topic), and yesterday's replies that failed the fact
     * checks (reasoning) or whose lookups failed (tools). Absent when there is nothing worth the store's attention. */
    knowledge?: { gaps: KnowledgeGapItem[]; reasoning: number; toolErrors: number; publicLookup?: { found: number; unavailable: number } } } | null;
  attention: string[];
  /** E3 顧客經營待關懷人數（與顧客經營頁同一判斷）。null: 讀取失敗；absent: 功能未開放或本模組不提供（美業）。 */
  carePending?: CarePendingSummary | null;
  /** E3 可給的既有功能建議（依優先順序）；每份日報依收件人權限與近期紀錄最多顯示一項。 */
  guides?: ReportGuide[];
  /**
   * E6-AI 自動關懷（蒸足、開啟或近期有送出時）；null＝讀取失敗。
   * sentDay：報告日（今日）送出人數與撰寫方式；recent：近 14 天成果，每項各自依紀錄計算（與顧客經營、首頁同一來源）。
   */
  careAuto?: { sentDay: { sent: number; ai: number; template: number }; recent: CareAutoOutcomeCounts } | null;
  /** E5：每週一，上週剛滿 30 天觀察期的關懷成果（蒸足）；null＝讀取失敗。 */
  careOutcomes?: CareOutcomeSummary | null;
  todo?: ReportTodo;
  /** When the numbers were read (Taiwan time, YYYY-MM-DD HH:mm). */
  generatedAt?: string;
};

/** The module whose business data a store's report reads; null: the module has no report. */
export async function storeReportModule(storeId: string): Promise<ReportModule | null> {
  const industry = await getStoreIndustryModule(storeId);
  return industry === "steamfoot" || industry === "course" || industry === "beauty" ? industry : null;
}

/** Only stores whose store AI is live (the store manager is part of the AI product); others keep the digest as is.
 * Course stores send manager LINE only with the LINE reminder feature (as their to-do digest does). */
export async function storeManagerReportEnabled(storeId: string, database = prisma) {
  const reportModule = await storeReportModule(storeId);
  if (!reportModule) return false;
  if (!(await hasStoreFeature(storeId, FEATURES.AI_BUTLER))) return false;
  if (reportModule !== "steamfoot" && !(await hasStoreFeature(storeId, FEATURES.LINE_REMINDER))) return false;
  // 美業 (P4-3): the store AI serves only while the 美業 module is open for the store (as its LINE and settings do).
  if (reportModule === "beauty" && !(await import("./store-ai-module").then((m) => m.storeAiModuleServing(storeId, "beauty")))) return false;
  return (await readAiButlerSettings(storeId, database)).settings.enabled;
}

/** One read of the report: a failure is logged and shown as unavailable (null), never as zero. */
export type ReportRead = <T>(part: string, run: () => Promise<T>) => Promise<T | null>;
/** The numbers each industry provides from its own business services (the rest of the report is shared). */
export type ReportModuleMetrics = {
  revenue: number | null; visits: number | null; day: DayKind;
  today: Omit<StoreManagerReport["today"], "date">;
  expiringPlans: StoreManagerReport["expiringPlans"];
};

/** A customer- or staff-entered value (name, request, plan) on one line: an embedded line break could otherwise
 * pose as a section heading or the footer and break per-section redaction (Codex P1). */
const oneLine = (text: string) => maskSensitiveIdentifiers(text.replace(/[\r\n\v\f\u0085\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim());
const num = (value: bigint | number | null | undefined) => Number(value ?? 0);

/**
 * Whether the day was a store day off by the store's own settings. A dated special day (公休／進修／特殊營業) is a record
 * of that date; the weekly rule only describes the day when it has not been changed since. Missing settings, a weekly
 * rule edited afterwards or an unreadable rule are "unknown" and never labelled.
 */
async function storeDayKind(storeId: string, date: string, database: typeof prisma): Promise<DayKind> {
  const ctx = await loadDayBusinessHoursContext(storeId, date, database);
  const base = ctx.baseRule;
  // Slot exceptions that open a closed day make it a special business day.
  const opened = base.closed && !ctx.rule.closed;
  if (base.source === "special") return base.status === "training" ? (opened ? "special" : "training") : base.status === "closed" ? (opened ? "special" : "closed") : "special";
  if (base.source !== "weekly") return "unknown";
  const row = await database.businessHours.findFirst({ where: { storeId, dayOfWeek: ctx.dateObj.getUTCDay() }, select: { updatedAt: true } });
  if (!row || row.updatedAt.getTime() > dayRange(date).end.getTime()) return "unknown";
  return base.status === "closed" ? (opened ? "special" : "closed") : "open";
}

/**
 * Net revenue of one day with the 營運報表 definition (getSteamfootRevenueReport): valid transactions by their business
 * date (refunds are negative) plus cashbook revenue (other income and retail, less generated sales reversals) by entry date.
 */
async function dayNetRevenue(storeId: string, date: string, database: typeof prisma) {
  const range = dayRange(date), day = parseTaiwanDateToDbDate(date);
  const [tx, cash] = await Promise.all([
    database.transaction.aggregate({ where: { storeId, status: REVENUE_VALID_STATUS, transactionType: { in: [...REVENUE_NET_TYPES] },
      transactionDate: { gte: range.start, lte: range.end } }, _sum: { amount: true } }),
    readCashbookRevenue(database, { storeId, entryDate: { gte: day, lte: day } }),
  ]);
  return Number(tx._sum.amount ?? 0) + cash.retail + cash.otherIncome - cash.cashbookRefund;
}

/** What an unanswered customer was after, from the tools their last turn called (first match wins); codes only. */
export function unresolvedNeedOf(tools: unknown, image: boolean | null): UnresolvedNeed {
  const names = new Set(Array.isArray(tools) ? tools.map((t) => (t && typeof t === "object" ? String((t as { name?: unknown }).name ?? "") : "")) : []);
  const any = (...n: string[]) => n.some((x) => names.has(x));
  if (any("request_human_support")) return "support";
  if (any("reschedule_booking", "cancel_booking", "request_booking_change", "get_my_bookings", "get_my_course_bookings", "get_my_beauty_bookings")) return "change";
  if (any("book_appointment", "get_available_slots", "get_course_schedule", "get_beauty_available_times")) return "booking";
  if (any("get_my_entitlements", "get_my_course_balance", "get_my_beauty_plans")) return "plan";
  if (any("relay_customer_request")) return "relay";
  if (any("get_store_knowledge", "get_course_catalog")) return "info";
  return image ? "image" : "unknown";
}

/** 蒸足: 營運報表 revenue, completed bookings, the store's own day rules, the booking engine's open slots and plan wallets. */
async function steamfootReportMetrics(storeId: string, dates: { today: string; yesterday: string; now: Date }, safe: ReportRead,
  database: typeof prisma): Promise<ReportModuleMetrics> {
  const { today, yesterday } = dates;
  const todayDb = parseTaiwanDateToDbDate(today);
  const expiringTo = parseTaiwanDateToDbDate(addTaiwanDuration(today, EXPIRING_PLAN_DAYS, "DAY"));
  const [revenue, visits, day, todayAgg, slots, closed, expiring] = await Promise.all([
    safe("revenue", () => dayNetRevenue(storeId, yesterday, database)),
    safe("visits", () => database.booking.aggregate({ where: { storeId, bookingDate: parseTaiwanDateToDbDate(yesterday), bookingStatus: "COMPLETED" }, _sum: { people: true } })
      .then((r) => r._sum.people ?? 0)),
    safe("yesterday-rule", () => storeDayKind(storeId, yesterday, database)),
    safe("today-bookings", () => database.booking.aggregate({ where: { storeId, bookingDate: todayDb, bookingStatus: { in: ["PENDING", "CONFIRMED"] } },
      _count: { id: true }, _sum: { people: true } })),
    // The customer booking engine itself: the same open slots and remaining places a customer sees right now.
    safe("availability", () => computeDaySlots(storeId, today, { customer: true, allowPast: false }).then((r) => r.slots.filter((s) => s.available > 0))),
    // 今日公休 only from a confirmed rule for today (a special closed day or the weekly day off). Missing business
    // hours, a training day or an unreadable rule are never shown as 公休.
    loadDayBusinessHoursContext(storeId, today, database).then((ctx) => ctx.rule.status === "closed" && ctx.rule.source !== "none").catch(() => false),
    // One line per member (their earliest-expiring plan that still has sessions not yet booked), with the member total
    // over every matching row (Codex P2). Sessions already covered by upcoming bookings need no follow-up.
    // Booked sessions are the wallet's own RESERVED sessions on upcoming bookings: a booking for several people can draw
    // on several wallets, so its primary wallet is not where all of them came from (Codex P2). A booking with no session
    // rows (made before per-session records) still counts its people against its wallet.
    safe("expiring-plans", () => database.$queryRaw<{ name: string; plan: string | null; total: number; remaining: number; booked: number; expiry: Date; members: bigint | number }[]>`
      SELECT x.name, x.plan, x.total, x.remaining, x.booked, x.expiry, COUNT(*) OVER () AS members FROM (
        SELECT DISTINCT ON (w."customerId") c.name, p.name AS plan, w."totalSessions" AS total, w."remainingSessions" AS remaining,
          w."expiryDate" AS expiry, b.booked
        FROM public."CustomerPlanWallet" w JOIN public."Customer" c ON c.id = w."customerId" LEFT JOIN public."ServicePlan" p ON p.id = w."planId"
        CROSS JOIN LATERAL (SELECT (
            (SELECT COUNT(*) FROM public."WalletSession" ws JOIN public."Booking" k ON k.id = ws."bookingId"
              WHERE ws."walletId" = w.id AND ws.status = 'RESERVED' AND k."storeId" = w."storeId" AND k."bookingDate" >= ${todayDb}
                AND k."bookingStatus" IN ('PENDING', 'CONFIRMED') AND k."isMakeup" = false)
            + (SELECT COALESCE(SUM(k.people), 0) FROM public."Booking" k
              WHERE k."customerPlanWalletId" = w.id AND k."storeId" = w."storeId" AND k."bookingDate" >= ${todayDb}
                AND k."bookingStatus" IN ('PENDING', 'CONFIRMED') AND k."isMakeup" = false
                AND NOT EXISTS (SELECT 1 FROM public."WalletSession" l WHERE l."bookingId" = k.id))
          )::int AS booked) b
        WHERE w."storeId" = ${storeId} AND w.status = 'ACTIVE' AND w."remainingSessions" > b.booked
          AND w."expiryDate" >= ${todayDb} AND w."expiryDate" <= ${expiringTo}
        ORDER BY w."customerId", w."expiryDate", w."remainingSessions") x
      ORDER BY x.expiry, x.remaining, x.name LIMIT ${LIST_FULL}`),
  ]);
  // Whether the sessions not yet booked fit before expiry is judged only against the store's own business days.
  const lastExpiry = (expiring ?? []).reduce<string | null>((max, w) => { const d = w.expiry.toISOString().slice(0, 10); return !max || d > max ? d : max; }, null);
  const open = lastExpiry ? await safe("care-business-days", () => openBusinessDays(storeId, today, lastExpiry, database)) : null;
  // 明日公休: the following business day's bookings instead, so a day off still tells what comes next.
  const next = closed ? await safe("next-business-day", () => nextBusinessDayBookings(storeId, today, database)) : undefined;
  return {
    revenue, visits, day: day ?? "unknown",
    today: { bookings: todayAgg ? todayAgg._count.id : null, people: todayAgg ? todayAgg._sum.people ?? 0 : null,
      openSlots: slots ? slots.length : null, seats: slots ? slots.reduce((n, s) => n + s.available, 0) : null,
      nextOpenSlots: (slots ?? []).map((s) => s.startTime), closed, ...(next !== undefined ? { next } : {}) },
    expiringPlans: { count: expiring ? num(expiring[0]?.members) : null,
      items: (expiring ?? []).map((w) => ({ name: w.name, plan: w.plan ?? "方案", total: num(w.total), remaining: num(w.remaining), booked: num(w.booked),
        expiry: w.expiry.toISOString().slice(0, 10), businessDays: open ? businessDaysThrough(open, w.expiry.toISOString().slice(0, 10)) : null })) },
  };
}

/** The first business day after `after` (within EXPIRING_PLAN_DAYS) and its bookings; null when a day's setting is unknown
 * or none is open (never guessed). */
async function nextBusinessDayBookings(storeId: string, after: string, database: typeof prisma) {
  for (let i = 1; i <= EXPIRING_PLAN_DAYS; i++) {
    const date = addTaiwanDuration(after, i, "DAY");
    const ctx = await loadDayBusinessHoursContext(storeId, date, database);
    if (ctx.baseRule.source === "none") return null;
    if (ctx.rule.closed) continue;
    const agg = await database.booking.aggregate({ where: { storeId, bookingDate: parseTaiwanDateToDbDate(date), bookingStatus: { in: ["PENDING", "CONFIRMED"] } },
      _count: { id: true }, _sum: { people: true } });
    return { date, bookings: agg._count.id, people: agg._sum.people ?? 0 };
  }
  return null;
}

/**
 * The store's business days from today through the last date, by its business settings (special days, then the weekly
 * rule, with slot exceptions). A day with no setting at all is unknown: then nothing is counted (null), never guessed.
 */
async function openBusinessDays(storeId: string, from: string, to: string, database: typeof prisma): Promise<Map<string, boolean> | null> {
  const days: string[] = [];
  for (let d = from; d <= to && days.length <= EXPIRING_PLAN_DAYS; d = addTaiwanDuration(d, 1, "DAY")) days.push(d);
  const rules = await Promise.all(days.map((d) => loadDayBusinessHoursContext(storeId, d, database)));
  if (rules.some((ctx) => ctx.baseRule.source === "none")) return null;
  return new Map(days.map((d, i) => [d, !rules[i].rule.closed]));
}
const businessDaysThrough = (open: Map<string, boolean>, expiry: string) => {
  let n = 0;
  for (const [d, isOpen] of open) if (d <= expiry && isOpen) n++;
  return n;
};

/**
 * The report for one store. Revenue, visits, today's bookings and expiring plans come from the store's own industry
 * services (steamfootReportMetrics, courseReportMetrics); customer requests and the AI's work are the same for every
 * module (StoreCustomerRequest, StoreAiTrialLog).
 */
export async function buildStoreManagerReport(storeId: string, now = new Date(), database = prisma, todo?: ReportTodo,
  module?: ReportModule): Promise<StoreManagerReport> {
  // Sent at 22:00 (2026-12-13): the day reported is today so far (kept in the `yesterday` field and every read below
  // that used the day before), and the day ahead is tomorrow (the `today` field). A store open after 22:00 is reported as
  // of 22:00, not as a closed day's final numbers.
  const yesterday = toLocalDateStr(now);
  const today = addTaiwanDuration(yesterday, 1, "DAY");
  const y = dayRange(yesterday);
  // Unresolved AI conversations are a to-do, not a day's figure: they look back past midnight to the previous evening's
  // report (24 hours), so one that fails after 22:00 is in the next night's report (Codex P2).
  const unresolvedSince = new Date(Math.min(y.start.getTime(), now.getTime() - 24 * 3_600_000));
  const staleBefore = new Date(now.getTime() - STALE_REQUEST_HOURS * 3_600_000);
  const reportModule = module ?? (await storeReportModule(storeId)) ?? "steamfoot";
  // Each part is read on its own: one failed read is shown as unavailable and never stops the rest of the report.
  // A read that throws before returning its promise is caught the same way.
  const safe: ReportRead = (part, run) => Promise.resolve().then(run).catch((error) => {
    console.error("[StoreManagerReport] read failed", { storeId, part, error: error instanceof Error ? error.message : "Unknown error" });
    return null;
  });
  type RequestRow = { id: string; displayName: string | null; summary: string; status: string; createdAt: Date; category: string; preferredDate: string | null;
    customerId: string | null; people: number | null; history: unknown; operations: unknown };
  const dates = { today, yesterday, now };
  // M3 work closure: needs the records already show fulfilled close before they are counted as open.
  await safe("request-autoclose", () => import("./store-customer-request-autoclose")
    .then((m) => m.closeFulfilledCustomerRequests({ storeId, module: reportModule, database, now })));
  const [metrics, openRequests, closedYesterday, ai, completedRows, unresolved, gapRows] = await Promise.all([
    reportModule === "course"
      ? import("./course-manager-report-metrics").then((m) => m.courseReportMetrics(storeId, dates, safe))
      : reportModule === "beauty"
      ? import("./beauty-manager-report-metrics").then((m) => m.beautyReportMetrics(storeId, dates, safe))
      : steamfootReportMetrics(storeId, dates, safe, database),
    // Every open request is counted in the database (Codex P2); only the listed few are read, oldest first per status.
    safe("requests", () => Promise.all([
      // A member's login confirmation is not a customer need: never counted or listed as 顧客需求.
      database.storeCustomerRequest.count({ where: { storeId, status: "PENDING", category: { not: MEMBER_LOGIN_REVIEW_CATEGORY } } }),
      database.storeCustomerRequest.count({ where: { storeId, status: "IN_PROGRESS", category: { not: MEMBER_LOGIN_REVIEW_CATEGORY } } }),
      database.storeCustomerRequest.count({ where: { storeId, status: { in: ["PENDING", "IN_PROGRESS"] }, createdAt: { lt: staleBefore }, category: { not: MEMBER_LOGIN_REVIEW_CATEGORY } } }),
      // 近 24 小時新增 counts every request received in the window, including ones already closed (Codex P2).
      database.storeCustomerRequest.count({ where: { storeId, createdAt: { gte: staleBefore }, category: { not: MEMBER_LOGIN_REVIEW_CATEGORY } } }),
      ...(["PENDING", "IN_PROGRESS"] as const).map((status) => database.storeCustomerRequest.findMany({ where: { storeId, status, category: { not: MEMBER_LOGIN_REVIEW_CATEGORY } },
        select: { id: true, displayName: true, summary: true, status: true, createdAt: true, category: true, preferredDate: true, customerId: true, people: true, history: true, operations: true },
        orderBy: { createdAt: "asc" }, take: LIST_FULL })),
    ]) as Promise<[number, number, number, number, RequestRow[], RequestRow[]]>),
    // Every request closed on the reported day, split by the outcome of its latest closing (as customerRequestOutcome reads it:
    // no recorded outcome is 已處理), aggregated in the database over all rows (Codex P2).
    safe("closed-requests", () => database.$queryRaw<{ total: bigint | number; dismissed: bigint | number }[]>`
      SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE (
        SELECT e->>'outcome' FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.history) = 'array' THEN r.history ELSE '[]'::jsonb END) WITH ORDINALITY AS h(e, i)
        WHERE e->>'kind' = 'status' AND e->>'to' = 'DONE' ORDER BY i DESC LIMIT 1) = 'DISMISSED') AS dismissed
      FROM public."StoreCustomerRequest" r
      WHERE r."storeId" = ${storeId} AND r.status = 'DONE' AND r.category <> ${MEMBER_LOGIN_REVIEW_CATEGORY} AND r."statusChangedAt" >= ${y.start} AND r."statusChangedAt" <= ${y.end}`.then((rows) => rows[0])),
    // A reply LINE did not deliver is not service the customer received (Codex P2).
    safe("ai", () => database.$queryRaw<{ turns: bigint | number; answered: bigint | number; undelivered: bigint | number; images: bigint | number;
      reasoning: bigint | number; tool_errors: bigint | number; public_found: bigint | number; public_unavailable: bigint | number }[]>`
      SELECT COUNT(*) AS turns,
        -- M5 K5: a reply the fact checks rejected every time (the customer got the safe fallback), and turns with a failed lookup
        -- (an operation skipped because a person took over is a safety hold, not a failure; Codex #1706).
        COUNT(*) FILTER (WHERE outcome NOT IN ('ANSWER', 'WAIT', 'HELD', 'PENDING') AND jsonb_typeof(diagnostics->'failures') = 'array'
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(diagnostics->'failures') f WHERE f->>'stage' = 'validation')) AS reasoning,
        COUNT(*) FILTER (WHERE jsonb_typeof(diagnostics->'tools') = 'array'
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(diagnostics->'tools') t WHERE t->>'ok' = 'false'
            AND COALESCE(t->>'held', 'false') <> 'true')) AS tool_errors,
        COUNT(*) FILTER (WHERE outcome = 'ANSWER' AND (diagnostics->>'delivered' = 'true' OR
          (channel = 'LINE' AND COALESCE(diagnostics->>'delivered', 'true') <> 'false'))) AS answered,
        COUNT(*) FILTER (WHERE diagnostics->>'publicLookup' = 'found' AND outcome = 'ANSWER' AND diagnostics->>'delivered' = 'true') AS public_found,
        COUNT(*) FILTER (WHERE diagnostics->>'publicLookup' IN ('not_found', 'unavailable') AND outcome = 'ANSWER' AND diagnostics->>'delivered' = 'true') AS public_unavailable,
        COUNT(*) FILTER (WHERE diagnostics->>'delivered' = 'false') AS undelivered,
        COUNT(*) FILTER (WHERE diagnostics->>'image' = 'true') AS images
      FROM public."StoreAiTrialLog" WHERE "storeId" = ${storeId} AND channel IN ('LINE', 'MSGR') AND "createdAt" >= ${y.start} AND "createdAt" <= ${y.end}`.then((rows) => rows[0])),
    // Completed store work is counted from the work itself (each tool's own success result).
    safe("ai-work", () => database.$queryRaw<{ work: string; total: bigint | number }[]>`
      SELECT c.key AS work, SUM(CASE WHEN jsonb_typeof(c.value) = 'number' THEN (c.value)::numeric ELSE 0 END) AS total
      FROM public."StoreAiTrialLog" l, jsonb_each(CASE WHEN jsonb_typeof(l.diagnostics->'completed') = 'object' THEN l.diagnostics->'completed' ELSE '{}'::jsonb END) c
      WHERE l."storeId" = ${storeId} AND l.channel IN ('LINE', 'MSGR') AND l."createdAt" >= ${y.start} AND l."createdAt" <= ${y.end}
      GROUP BY c.key`),
    // Customers whose conversation since the previous report ended on a turn the AI could not answer (a deliberate wait is not one), and who have no open request
    // (an open request is already a to-do). The log keeps no message text, so the report can only say who to look at.
    safe("ai-unresolved", () => database.$queryRaw<{ requester: string; channel: "LINE" | "MSGR"; name: string | null; tools: unknown; image: boolean | null; at: Date }[]>`
      SELECT t.requester, t.channel, t.tools, t.image, t.at, (SELECT r."displayName" FROM public."StoreCustomerRequest" r WHERE r."storeId" = ${storeId} AND r."requesterKey" = t.requester
          AND t.channel = 'LINE' AND r."displayName" IS NOT NULL ORDER BY r."createdAt" DESC LIMIT 1) AS name
      FROM (SELECT DISTINCT ON (channel, diagnostics->>'requester') channel, diagnostics->>'requester' AS requester, outcome, diagnostics->'tools' AS tools,
          diagnostics ? 'image' OR diagnostics ? 'imageKind' AS image, "createdAt" AS at
        FROM public."StoreAiTrialLog" WHERE "storeId" = ${storeId} AND channel IN ('LINE', 'MSGR') AND "createdAt" >= ${unresolvedSince} AND "createdAt" <= ${now}
          AND diagnostics ? 'requester' AND outcome <> 'PENDING'
        ORDER BY channel, diagnostics->>'requester', "createdAt" DESC) t
      WHERE t.outcome NOT IN ('ANSWER', 'WAIT', 'HELD') AND NOT EXISTS (SELECT 1 FROM public."StoreCustomerRequest" o WHERE o."storeId" = ${storeId}
        AND o."requesterKey" = t.requester AND o.status IN ('PENDING', 'IN_PROGRESS'))
      ORDER BY t.at LIMIT 50`),
    // M5 K5: the gaps the AI reported on its delivered answers in the last 7 days (topic codes only). One row per customer
    // and topic with its latest time, so repeated turns never crowd out the window; the most recent first when bounded
    // (Codex #1706: an oldest-first limit could drop yesterday's occurrences, which the report needs).
    safe("ai-gaps", () => database.$queryRaw<GapRow[]>`
      WITH window_logs AS (
        SELECT channel, diagnostics, "createdAt" FROM public."StoreAiTrialLog"
        WHERE "storeId" = ${storeId} AND channel IN ('LINE', 'MSGR')
          AND "createdAt" >= ${dayRange(addTaiwanDuration(yesterday, -6, "DAY")).start}
          AND "createdAt" <= ${y.end} AND outcome = 'ANSWER'
          AND (diagnostics->>'delivered' = 'true' OR
            (channel = 'LINE' AND COALESCE(diagnostics->>'delivered', 'true') <> 'false'))
      ), gaps AS (
        SELECT CASE WHEN NULLIF(diagnostics->>'requester', '') IS NOT NULL THEN channel || ':' || (diagnostics->>'requester') END AS requester,
          diagnostics->'gap'->>'kind' AS kind, diagnostics->'gap'->>'topic' AS topic, MAX("createdAt") AS at,
          (array_agg(diagnostics->'knowledgeNoteRevisions' ORDER BY "createdAt" DESC))[1] AS "noteRevisions"
        FROM window_logs WHERE jsonb_typeof(diagnostics->'gap') = 'object'
          AND diagnostics->'gap'->>'kind' IN ('knowledge', 'permission') AND COALESCE(diagnostics->'gap'->>'topic', '') <> ''
        GROUP BY 1, 2, 3 ORDER BY MAX("createdAt") DESC LIMIT 500
      ), uses AS (
        SELECT channel || ':' || (diagnostics->>'requester') AS requester, 'adopted' AS kind, n.key AS topic,
          MAX("createdAt") AS at, jsonb_build_object(n.key, n.value) AS "noteRevisions"
        FROM window_logs CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(diagnostics->'knowledgeNoteUse') = 'object'
          THEN diagnostics->'knowledgeNoteUse' ELSE '{}'::jsonb END) AS n
        WHERE "createdAt" >= ${y.start} AND diagnostics->>'delivered' = 'true'
          AND NULLIF(diagnostics->>'requester', '') IS NOT NULL AND n.key LIKE 'note-%'
        GROUP BY 1, 2, 3, n.value ORDER BY MAX("createdAt") DESC LIMIT 500
      )
      SELECT * FROM gaps UNION ALL SELECT * FROM uses`),
  ]);
  const completed: Partial<Record<StoreAiWork, number>> = {};
  for (const row of completedRows ?? [])
    if (row.work in STORE_AI_WORK_LABELS && num(row.total) > 0) completed[row.work as StoreAiWork] = num(row.total);
  const isStale = (r: { createdAt: Date }) => r.createdAt.getTime() < staleBefore.getTime();
  const [pending, inProgress, stale, created, pendingRows, inProgressRows] = openRequests ?? [0, 0, 0, 0, [], []];
  const requestRows = [...pendingRows, ...inProgressRows];
  // M3 結案減法: listed requests the store's own records already fulfil (or partly), read-only and fail-closed.
  const progress = requestRows.length ? await safe("request-progress", () => import("./store-customer-request-progress")
    .then((m) => m.customerRequestProgress(storeId, reportModule, requestRows, { plans: true }, database, now))) ?? new Map() : new Map();
  const dismissed = num(closedYesterday?.dismissed);
  const names = (unresolved ?? []).map((u) => u.name).filter((n): n is string => !!n);
  // A gap is checked against the store's own data before it is reported (優先從既有後台尋找答案): built only when there is
  // a gap worth showing, from the same knowledge the AI reads.
  const gaps = gapRows?.length && (knowledgeGapItems(gapRows, y.start, []).length ||
    (gapRows.some(row => row.kind === "adopted") && gapRows.some(row => row.kind === "knowledge")))
    ? knowledgeGapItems(gapRows, y.start, await safe("ai-gap-knowledge", () => storeKnowledgeSources(storeId, reportModule, database)) ?? []) : [];
  const reasoning = num(ai?.reasoning), toolErrors = num(ai?.tool_errors);
  const publicFound = num(ai?.public_found), publicUnavailable = num(ai?.public_unavailable);
  const publicLookup = publicFound || publicUnavailable ? { found: publicFound, unavailable: publicUnavailable } : null;
  const knowledge = gaps.length || reasoning >= REPORT_ERROR_MIN || toolErrors >= REPORT_ERROR_MIN || publicLookup
    ? { gaps, reasoning, toolErrors, ...(publicLookup ? { publicLookup } : {}) } : null;
  const report: StoreManagerReport = {
    module: reportModule,
    yesterday: { date: yesterday, revenue: metrics.revenue, visits: metrics.visits, day: metrics.day },
    today: { date: today, ...metrics.today },
    requests: {
      open: openRequests ? pending + inProgress : null, stale, pending, inProgress, created,
      closedYesterday: { handled: num(closedYesterday?.total) - dismissed, dismissed },
      items: requestRows.map((r) => ({ name: r.displayName ?? "LINE 顧客", summary: r.summary, status: r.status === "IN_PROGRESS" ? "IN_PROGRESS" : "PENDING",
        stale: isStale(r), category: r.category, preferredDate: r.preferredDate, customerId: r.customerId, since: r.createdAt.toISOString(),
        intents: (parseOperations(r.operations) ?? []).map((o) => ({ intent: o.intent, date: o.date })),
        ...reportProgress(progress.get(r.id)) })),
    },
    expiringPlans: metrics.expiringPlans,
    ai: ai && completedRows ? { turns: num(ai.turns), answered: num(ai.answered), undelivered: num(ai.undelivered), images: num(ai.images), completed,
      unresolved: { count: unresolved?.length ?? 0, names: [...new Set(names)],
        items: (unresolved ?? []).map((u) => ({ name: u.name, need: unresolvedNeedOf(u.tools, u.image), since: u.at.toISOString(), ...(u.channel === "MSGR" ? { channel: u.channel } : {}) })) },
      ...(knowledge ? { knowledge } : {}) } : null,
    attention: [],
    ...(todo ? { todo } : {}),
    generatedAt: formatTWDateTime(now),
  };
  // E3: 顧客經營待關懷人數與功能善用建議，只在顧客經營功能「開放」時讀取；失敗時不影響其他段落。
  const careOpen = await safe("care-feature", () => import("@/lib/feature-gate").then((m) => m.getStoreFeaturePresentation(storeId, FEATURES.CUSTOMER_CARE)));
  if (careOpen === "ENABLED" && reportModule !== "beauty") {
    // #1729（2026-12-15）蒸足：顧客名單（生日、體驗未購買、好久不見等）留在顧客經營供篩選與人工聯絡，不再作為日報的待關懷總數；
    // 關懷段只列 AI 自主關懷、近 14 天成果與真正需要店長處理的人數。課程沿用待關懷人數（其他模組不受影響）。
    const care = reportModule === "course"
      ? await safe("care-pending", () => import("@/server/queries/customer-care-summary").then((m) => m.getStoreCarePendingSummary(storeId, reportModule, now)))
      : undefined;
    if (reportModule === "course") report.carePending = care ?? null;
    const guides = await safe("care-guides", () => import("./store-manager-report-guides").then((m) => m.readReportGuides(storeId, reportModule, care, now, database)));
    if (guides?.length) report.guides = guides;
    // E6-AI：開啟自動關懷或近 14 天有送出時，彙整報告日（今日）送出與近 14 天成果（與顧客經營同一來源）。
    if (reportModule === "steamfoot") report.careAuto = await safe("care-auto", () => readReportCareAuto(storeId, today, now, database));
    // E5：每週一次（週日 22:00 的日報，以隔天週一計算），只看上週剛滿 30 天觀察期的顧客，每位顧客只在日報出現一次。
    if (reportModule === "steamfoot" && weekday(today) === "一") {
      const range = { startDate: addTaiwanDuration(today, -CARE_OUTCOME_DAYS - 7, "DAY"), endDate: addTaiwanDuration(today, -CARE_OUTCOME_DAYS - 1, "DAY") };
      const outcomes = await safe("care-outcomes", () => import("@/server/queries/care-outcomes").then((m) => m.getSteamfootCareOutcomes(storeId, range, now, database)));
      report.careOutcomes = outcomes ?? null;
    }
  }
  report.attention = attentionItems(report);
  return report;
}

/** 開啟中或近 14 天有送出才回傳（否則 undefined，不出現在日報）。 */
async function readReportCareAuto(storeId: string, today: string, now: Date, database: typeof prisma) {
  const since = new Date(now.getTime() - CARE_AUTO_TRACK_DAYS * 86_400_000);
  const [on, recent] = await Promise.all([
    database.careAutomationSetting.count({ where: { storeId, mode: "AUTO" } }),
    database.careAutomationLog.count({ where: { storeId, status: "SENT", sentAt: { gte: since } } }),
  ]);
  if (!on && !recent) return undefined;
  const day = dayRange(addTaiwanDuration(today, -1, "DAY"));
  const { readCareAutoTracking } = await import("./care-automation");
  const [dayLogs, tracking] = await Promise.all([
    database.careAutomationLog.findMany({ where: { storeId, status: "SENT", sentAt: { gte: day.start, lte: day.end } }, select: { kind: true, mode: true, body: true } }),
    readCareAutoTracking(storeId, now),
  ]);
  const sentDay = { sent: dayLogs.length, ai: 0, template: 0 };
  for (const log of dayLogs) if (isCareAutomationKind(log.kind)) { const w = careAutoWriterOf(log.kind, log.mode, log.body); if (w === "ai") sentDay.ai++; else if (w === "template") sentDay.template++; }
  return { sentDay, recent: tracking.counts };
}

type ProgressLike = { state: string; text: string | null; intent?: string; parts?: ProgressLike[] };
/** Whether a progress text carries purchase or refund details: any of its parts may (Codex P1), not only the first intent. */
const touchesMoney = (p: ProgressLike): boolean => p.intent === "PURCHASE" || p.intent === "REFUND" || !!p.parts?.some(touchesMoney);
export function reportProgress(p: ProgressLike | undefined): Pick<ReportRequestItem, "progress"> {
  if (!p?.text || (p.state !== "DONE" && p.state !== "PARTIAL")) return {};
  return { progress: { state: p.state, text: p.text, money: touchesMoney(p) } };
}

/** Fact-check fallbacks or failed lookups in one day worth a line (a single one is noise, already logged). */
const REPORT_ERROR_MIN = 2;

/** The knowledge the store AI reads for this store (its own settings and module), for checking a reported gap. */
async function storeKnowledgeSources(storeId: string, reportModule: ReportModule, database: typeof prisma) {
  const { buildStoreAiKnowledge } = await import("./store-ai-knowledge");
  const settings = (await readAiButlerSettings(storeId, database)).settings;
  return (await buildStoreAiKnowledge(storeId, settings, database, reportModule)).sources;
}

/** M5 K5: the 知識缺口 lines of the AI section, each with the existing place to act (no new page or setting). */
function knowledgeLines(k: NonNullable<NonNullable<StoreManagerReport["ai"]>["knowledge"]>): string[] {
  const lines: string[] = [];
  for (const g of k.gaps) {
    // A topic is the AI's words for what customers asked: one about their health is not named on LINE.
    const topic = `「${HEALTH_TERMS.test(g.topic) ? "身體狀況相關問題" : oneLine(g.topic)}」近 7 天 ${g.customers} ${g.includesMessenger ? "位通路聯絡人（不跨通路合併）" : "位顧客"}`;
    if (g.kind === "knowledge") lines.push(`・知識不足｜${topic}問到，AI 沒有資料`,
      `${NEXT_STEP}若有規則，在 AI 數位管家設定的「門市知識」補充；已有設定頁的資料請改原設定頁`);
    else if (g.kind === "updated") lines.push(`・知識已更新｜${topic}曾問到，「${oneLine(g.source ?? "門市資料")}」已有新版`,
      `${NEXT_STEP}${g.adopted ? `新版資料已被 ${g.adopted} 位通路聯絡人的後續回覆引用` : "AI 已可讀取新版資料；觀察後續回覆"}，尚未確認缺口已解決`);
    else if (g.kind === "found") lines.push(`・後台已有｜${topic}問到，「${oneLine(g.source ?? "門市資料")}」已有相關資料，AI 未答完整`,
      `${NEXT_STEP}${g.adopted ? `新版資料已被 ${g.adopted} 位通路聯絡人的後續回覆引用，尚未確認缺口已解決；` : ""}不需補填；已列入 AI 改善，內容不清楚時可在原設定頁補充說明`);
    else lines.push(`・權限限制｜${topic}想請 AI 協助，AI 工作權限未開放`, `${NEXT_STEP}需要時在 AI 數位管家設定的「工作權限」開啟`);
  }
  if (k.publicLookup) {
    const { found, unavailable } = k.publicLookup;
    if (found) lines.push(`・公開資訊｜${found} 輪查得有來源的資料並完成客服回覆（不等於問題已解決）`);
    if (unavailable) lines.push(`・公開資訊｜${unavailable} 輪查詢未取得可用結果`, `${NEXT_STEP}反覆發生時，優先補充門市核實的交通或周邊資訊`);
  }
  if (k.reasoning >= REPORT_ERROR_MIN) lines.push(`・推理錯誤｜今日 ${k.reasoning} 輪回覆未通過金額、連結或操作核對，已改送保守回覆`,
    `${NEXT_STEP}不需處理；已列入 AI 改善`);
  if (k.toolErrors >= REPORT_ERROR_MIN) lines.push(`・工具異常｜今日 ${k.toolErrors} 輪查詢或處理暫時失敗`, `${NEXT_STEP}持續發生時請聯繫蒸管家客服`);
  return lines;
}

const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

/**
 * What one recipient may see, from the existing roles and permissions only (no new settings or permission system),
 * matching the back office pages that show the same data:
 * - revenue: like the dashboard's revenue card, OWNER (or HQ ADMIN) with transaction.read and the store's transaction
 *   management feature (the card is masked for every other role);
 * - bookings, open slots and customer requests: booking.read (bookings, and the reminder center's customer requests);
 * - expiring plans: wallet.read with the plan management feature;
 * - the AI butler's results: business_hours.manage (the AI butler settings page);
 * - who a pending payment is from and its amount: transaction.read (otherwise the digest's count only).
 */
export type ReportView = { revenue: boolean; bookings: boolean; plans: boolean; ai: boolean; payments?: boolean;
  /** 顧客經營待關懷人數：customer.read、顧客經營功能「開放」，且看得到全店顧客（與課程／美業的方案到期相同）。 */
  care?: boolean;
  /** false：精簡版，待辦只列各類筆數，不出現顧客姓名或需求內容。 */
  names?: boolean };
type ReportSection = "revenue" | "bookings" | "plans" | "ai";

/** Facts worth the manager's attention that no section already lists, each with its own number. */
export function attentionItems(r: StoreManagerReport, view: ReportView = FULL_VIEW): string[] {
  const items: { section: ReportSection; text: string }[] = [];
  if (r.ai && r.ai.undelivered > 0) items.push({ section: "ai", text: `今日有 ${r.ai.undelivered} 則 AI 回覆未能送達顧客` });
  return items.filter((item) => view[item.section]).map((item) => item.text);
}
const FULL_VIEW: ReportView = { revenue: true, bookings: true, plans: true, ai: true, payments: true, care: true };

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

/**
 * 精簡版 for a bound recipient linked to no back-office account (the store issued their binding code, so they are the
 * store's own notification recipient, but whose permissions is unknown): counts only, no revenue, no customer names or
 * request contents, no plan list. 美業 keeps its 顧客經營 to the 美業 permissions, so it has no 待關懷 count here.
 */
export async function summaryReportView(storeId: string): Promise<ReportView> {
  const reportModule = await storeReportModule(storeId).catch(() => null);
  return { revenue: false, bookings: true, plans: false, ai: true, payments: false, care: reportModule !== "beauty", names: false };
}

/** The report sections one back-office user may see in this store, from their existing role and permissions. */
export async function staffReportView(storeId: string, staff: { id: string | null; role: UserRole },
  check: typeof checkPermission = checkPermission): Promise<ReportView> {
  const role = staff.role;
  const can = async (code: PermissionCode) => { try { return await check(role, staff.id, code); } catch { return false; } };
  // 課程與美業的方案快到期 come from their 顧客關懷 card, so they follow its visibility (not 蒸足 wallets).
  const reportModule = await storeReportModule(storeId).catch(() => null);
  const care = reportModule === "course" || reportModule === "beauty";
  // 美業 plan figures also need the 美業 back office's own plan access (wallet.read with 方案管理 and 顧客管理), as the dashboard does.
  const beauty = reportModule === "beauty";
  const [transactions, bookings, wallets, settings, txFeature, planFeature, careView] = await Promise.all([
    can("transaction.read"), can("booking.read"),
    care ? Promise.all([carePlansVisible(storeId, staff, can), beauty ? can("wallet.read") : true,
      // The 美業 dashboard loads neither customers nor cards without 顧客管理, so its 關懷 shows no expiring plans then.
      beauty ? hasStoreFeature(storeId, FEATURES.CUSTOMER_MANAGEMENT).catch(() => false) : true]).then(([c, w, m]) => c && w && m) : can("wallet.read"),
    can("business_hours.manage"),
    hasStoreFeature(storeId, FEATURES.TRANSACTION_MANAGEMENT).catch(() => false),
    care && !beauty ? Promise.resolve(true) : hasStoreFeature(storeId, FEATURES.PLAN_MANAGEMENT).catch(() => false),
    // 美業的顧客經營依美業權限另行判斷，日報不提供待關懷人數。
    beauty ? Promise.resolve(false) : carePlansVisible(storeId, staff, can),
  ]);
  return { revenue: (role === "OWNER" || role === "ADMIN") && transactions && txFeature, bookings, plans: wallets && planFeature, ai: settings, payments: transactions, care: careView };
}

/** A course or 美業 store's 方案快到期 is its 顧客關懷 count: customer.read with 顧客經營 enabled, for someone who sees
 * every customer (a staff member limited to assigned customers would otherwise learn the store-wide count). */
async function carePlansVisible(storeId: string, staff: { id: string | null; role: UserRole }, can: (code: PermissionCode) => Promise<boolean>) {
  const [customers, care] = await Promise.all([can("customer.read"),
    import("@/lib/feature-gate").then((m) => m.getStoreFeaturePresentation(storeId, FEATURES.CUSTOMER_CARE)).catch(() => "HIDDEN")]);
  if (!customers || care !== "ENABLED") return false;
  const { getManagerCustomerWhere } = await import("@/lib/manager-visibility");
  return typeof getManagerCustomerWhere(staff.role, staff.id, storeId).assignedStaffId !== "string";
}

const money = (n: number) => `${n < 0 ? "-" : ""}NT$${Math.abs(Math.round(n)).toLocaleString("en-US")}`;
const WEEKDAY = ["日", "一", "二", "三", "四", "五", "六"];
const weekday = (date: string) => WEEKDAY[new Date(`${date}T00:00:00Z`).getUTCDay()];

export const REPORT_HEADER = "📊 AI 數位店長日報";
/** Section headings (the shared LINE card shows a line starting with ■ as a heading). */
export const REPORT_SECTIONS = {
  yesterday: "■ 今日營運", ai: "■ AI 今日工作成果", care: "■ 今日顧客關懷成果", todo: "■ 尚未完成・需店長處理", today: "■ 明日營運及預約",
} as const;
/** Headings of reports sent at 09:00 before the 22:00 report (still in the notification log): 今日營運 without 截至 then
 * meant the bookings. */
const LEGACY_SECTIONS = { yesterday: "■ 昨日營運", today: "■ 今日營運", todo: "■ 優先待辦", requests: "■ 顧客需求", care: "■ 顧客關懷",
  ai: "■ AI 工作成果" } as const;
/** A line under an item that says what to do next (the shared LINE card indents it under the item). */
export const NEXT_STEP = "→ ";
const CARE_NOTIFIED = "另 ";
const CARE_UNAVAILABLE = "待關懷名單暫時無法取得";
const CARE_OPEN_STEP = "至「顧客經營」查看名單，聯繫後按「關懷」記錄結果";

export const REPORT_FOOTER = "資料統計：";
const NO_TODO = "目前無待處理事項";
const STALE = `（超過 ${STALE_REQUEST_HOURS} 小時）`;

/**
 * What the customer asked, by the relay's structured operations (M3), most specific first: a refund or a plan extension
 * decides the step before a booking it may mention. OTHER (an event, an offer, a complaint) leaves it to the category.
 */
const INTENT_ORDER: OperationIntent[] = ["REFUND", "EXTEND", "CANCEL", "RESCHEDULE", "BOOK", "PURCHASE"];
function primaryIntent(item: ReportRequestItem) {
  for (const intent of INTENT_ORDER) {
    const found = item.intents?.find((o) => o.intent === intent);
    if (found) return { intent, date: found.date && /^\d{4}-\d{2}-\d{2}$/.test(found.date) ? md(found.date) : null };
  }
  return null;
}
/** The words for each intent: what the customer asked (a safe stand-in when the summary cannot be shown). */
const INTENT_LABELS: Record<OperationIntent, string> = { BOOK: "詢問預約", CANCEL: "取消預約", RESCHEDULE: "預約改期", PURCHASE: "購買或付款",
  REFUND: "退款", EXTEND: "方案展延", OTHER: "其他需求" };

/**
 * The next step for a customer request (fixed rules, nothing invented): what the customer asked first (the relay's
 * structured operations), then the request category. A request recorded before structured operations has only its
 * category: its date is never taken as a booking date (it may be an expiry or an event day).
 */
function requestNextStep(item: ReportRequestItem) {
  if (item.category === "REFUND_OR_COMPLAINT") return "了解狀況並回覆顧客；退費依門市規則處理";
  const asked = primaryIntent(item);
  switch (asked?.intent) {
    case "REFUND": return "了解狀況並回覆顧客；退費依門市規則處理";
    case "EXTEND": return "確認方案展延資格，並回覆顧客";
    case "CANCEL": return `確認要取消的${asked.date ? ` ${asked.date} ` : ""}預約，並回覆顧客`;
    case "RESCHEDULE": return asked.date ? `確認改至 ${asked.date} 的可預約時段，並回覆顧客` : "確認改期日期及可預約時段，並回覆顧客";
    case "BOOK": return asked.date ? `確認 ${asked.date} 營業時間及可預約時段，並回覆顧客` : "確認顧客想約的日期及可預約時段，並回覆顧客";
    case "PURCHASE": return "確認購買或付款內容，並回覆顧客";
  }
  const date = item.preferredDate && /^\d{4}-\d{2}-\d{2}$/.test(item.preferredDate) ? ` ${md(item.preferredDate)} ` : "";
  switch (item.category) {
    case "EVENT_SIGNUP": return `確認${date}活動名額及報名方式，並回覆顧客`;
    case "PROMOTION": return "確認優惠內容及適用資格，並回覆顧客";
    // M5 K5: a business inquiry is an OTHER request the AI marks 「商機洽談：」 (no new category, no migration).
    default: return /^商機洽談[:：]/.test(item.summary) ? "由負責人聯繫對方，了解合作需求"
      // The summary above is what the customer asked: confirming it is the step, nothing more is assumed.
      : "確認上述需求並回覆顧客";
  }
}

/** One item of 優先待辦: who, what, how long it has waited, and the next step. label names its kind for 其餘. */
type PriorityItem = { label: string; line: string; next: string; stale: boolean; urgency: number; since: number;
  /** How many to-dos one line stands for (a count line such as 待確認付款 3 筆); 1 when absent. */
  count?: number };

const LATER = Number.MAX_SAFE_INTEGER;
/** What an unanswered customer was after, and the step for it (fixed wording per need). */
const UNRESOLVED_NEEDS: Record<UnresolvedNeed, [string, string]> = {
  support: ["要求轉接真人", "接手 LINE 對話並回覆顧客"],
  booking: ["詢問或預約時段", "查看 LINE 對話，確認想約的日期時段後協助安排"],
  change: ["查詢或異動既有預約", "查看 LINE 對話，確認要改期或取消哪一筆並協助處理"],
  plan: ["查詢方案或剩餘堂數", "查看 LINE 對話，確認顧客的方案問題並回覆"],
  relay: ["有需求要轉達門市", "查看 LINE 對話，確認需求內容並回覆"],
  info: ["詢問門市資訊", "查看 LINE 對話，補充回覆顧客的問題"],
  image: ["傳送圖片", "查看 LINE 對話中的圖片，確認顧客需要什麼並回覆"],
  unknown: ["需求未能辨識", "查看 LINE 對話，確認顧客需要什麼並回覆"],
};
/**
 * A customer's own words about their body or health stay in the back office (LINE shows that such a need exists, never
 * the words). By kind, not by single case: feeling unwell, illnesses and infections, symptoms, body states (pregnancy,
 * menstruation), chronic conditions, injuries, and medical care. Wide on purpose: a false match only sends the manager
 * to the back office.
 */
const HEALTH_TERMS = new RegExp([
  "不適|不舒服|身體|體質|狀況不好|沒精神|虛弱|疲勞|疲倦|失眠",
  "病|症|感冒|流感|發燒|發熱|燒到|咳|喉嚨|鼻塞|流鼻水|打噴嚏|頭暈|暈眩|噁心|想吐|嘔吐|腹瀉|拉肚子|便秘|胃|腸",
  "感染|確診|新冠|COVID|快篩|隔離|疫苗",
  "疼|痛|麻木|抽筋|腫|發炎|紅疹|疹|癢|過敏|氣喘|傷|疤|瘀青|骨折|扭到|拉到",
  "懷孕|孕|產後|坐月子|哺乳|餵奶|生理期|月經|經期|更年期",
  "血壓|血糖|糖尿|心臟|中風|癌|腫瘤|甲狀腺|痛風|靜脈曲張|水腫|關節|椎|骨刺",
  "醫|藥|診|處方|手術|開刀|術後|住院|治療|復健|服藥|吃藥|針灸|中醫",
].join("|"), "i");
const HEALTH_SUMMARY = "身體狀況相關需求（內容請至後台查看）";
/** A request whose words cannot be shown: what was asked (structured), with the rest left to the back office. */
function healthSafeSummary(item: ReportRequestItem) {
  const asked = [...new Set((item.intents ?? []).filter((o) => o.intent !== "OTHER").map((o) => INTENT_LABELS[o.intent]))];
  return asked.length ? `${asked.join("、")}（另有身體狀況說明，請至後台查看）` : HEALTH_SUMMARY;
}
/** The step of a request merged with a payment, for a viewer who may not see payments. */
const PAYMENT_STEP_REDACTED = `${NEXT_STEP}確認收款狀況後回覆顧客`;
/** A request that is about a payment the customer made or owes (轉帳、匯款、付款、入帳、繳費、收款). */
const PAYMENT_REQUEST = /轉帳|匯款|付款|入帳|繳費|收款|款項/;
function olderThanStale(iso: string | null | undefined, generatedAt: string | undefined) {
  if (!iso) return false;
  const at = generatedAt ? Date.parse(`${generatedAt.replace(" ", "T")}:00+08:00`) : Date.now();
  return Date.parse(iso) < at - STALE_REQUEST_HOURS * 3_600_000;
}

/**
 * 優先待辦: the digest's to-dos (for a recipient who also receives the digest) and the customer requests and unanswered
 * AI conversations (booking.read), merged into one list in order of urgency and waiting time. A customer request from a
 * member with a pending payment is the same need: shown once, with the payment check as its next step.
 * `unlisted` counts, per kind, the to-dos that exist but were not read item by item (the totals come from the database).
 */
function priorityItems(r: StoreManagerReport, view: ReportView, withTodo: boolean): { items: PriorityItem[]; unlisted: Map<string, number> } {
  const items: PriorityItem[] = [];
  const unlisted = new Map<string, number>();
  const more = (label: string, n: number) => { if (n > 0) unlisted.set(label, (unlisted.get(label) ?? 0) + n); };
  const time = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : LATER);
  const todo = withTodo ? r.todo : undefined;
  type Payment = NonNullable<ReportTodo["payments"]>[number];
  const payments = view.payments && todo?.payments && todo.pendingPayment > 0 ? todo.payments : null;
  const merged = new Set<Payment>();
  // The same event, not the same customer: a request is merged with a pending payment only when the request is about
  // that payment (a general request that speaks of paying, from the member the payment belongs to). Each payment is
  // merged at most once; any other request from that member stays its own item, and so does the payment.
  const samePayment = (q: ReportRequestItem) => (q.category === "OTHER" || !q.category) && !!q.customerId && PAYMENT_REQUEST.test(q.summary)
    ? (payments ?? []).find((p) => p.customerId === q.customerId && !merged.has(p)) : undefined;

  if (view.bookings && r.requests.open !== null) {
    const listed = r.requests.items ?? [];
    for (const q of listed) {
      const payment = samePayment(q);
      if (payment) merged.add(payment);
      const health = HEALTH_TERMS.test(q.summary);
      // M3: the store's records already show it done (or partly): a closing to confirm, not a task to start.
      const shown = q.progress && (!q.progress.money || view.payments) ? q.progress : null;
      const done = shown?.state === "DONE";
      items.push({ label: "顧客需求",
        line: `・${oneLine(q.name)}｜${health ? healthSafeSummary(q) : oneLine(q.summary)}${q.status === "IN_PROGRESS" ? "（處理中）" : ""}${q.stale && !done ? STALE : ""}${done ? "（系統已有處理紀錄）" : ""}`,
        next: done ? `系統紀錄：${shown!.text}；確認無誤後在提醒中心結案` : shown ? `已部分完成：${shown.text}；確認其餘後回覆顧客`
          : payment ? `核對 ${money(payment.amount)} 入帳並確認收款，再回覆顧客` : health && !primaryIntent(q) ? "至後台查看需求內容後回覆顧客" : requestNextStep(q),
        stale: q.stale && !done, urgency: done ? 8 : q.category === "REFUND_OR_COMPLAINT" ? 1 : q.status === "IN_PROGRESS" ? 5 : 3, since: time(q.since) });
    }
    more("顧客需求", r.requests.open - listed.length);
  }
  if (todo && todo.waitingSupport > 0) {
    const support = todo.support ?? todo.waitingSupportNames.map((name) => ({ name, since: null }));
    for (const s of support) {
      const stale = olderThanStale(s.since, r.generatedAt);
      items.push({ label: "真人客服", line: `・${oneLine(s.name)}｜想找真人客服${stale ? STALE : ""}`, next: "接手 LINE 對話並回覆顧客",
        stale, urgency: 0, since: time(s.since) });
    }
    more("真人客服", todo.waitingSupport - support.length);
  }
  if (todo && todo.pendingPayment > 0) {
    if (payments) {
      for (const p of payments) {
        if (merged.has(p)) continue;
        const stale = olderThanStale(p.since, r.generatedAt);
        items.push({ label: "待確認付款", line: `・${oneLine(p.name)}｜待確認付款 ${money(p.amount)}${p.method === "TRANSFER" ? "（轉帳）" : ""}${stale ? STALE : ""}`,
          next: p.method === "TRANSFER" ? "核對入帳款項後確認收款" : "確認收款並更新付款狀態", stale, urgency: 2, since: time(p.since) });
      }
      more("待確認付款", todo.pendingPayment - payments.length);
    } else items.push({ label: "待確認付款", line: `・待確認付款 ${todo.pendingPayment} 筆`, next: "核對入帳款項後確認收款", stale: false, urgency: 2, since: LATER,
      count: todo.pendingPayment });
  }
  if (todo && todo.incompleteService > 0) {
    const label = todo.course ? "待處理出席" : "未完成服務";
    const next = todo.course ? "確認出席並更新紀錄" : "確認是否到店，更新為完成或未到";
    const services = view.bookings && !todo.course ? todo.services ?? [] : [];
    if (services.length) {
      for (const s of services) items.push({ label, line: `・${oneLine(s.name)}｜今日 ${s.slotTime} 預約尚未完成${s.people > 1 ? `（${s.people} 人）` : ""}`,
        next, stale: false, urgency: 4, since: LATER - 1 });
      more(label, todo.incompleteService - services.length);
    } else items.push({ label, line: todo.course ? `・今日待處理出席 ${todo.incompleteService} 人次` : `・今日未完成服務 ${todo.incompleteService} 筆`,
      next, stale: false, urgency: 4, since: LATER - 1, count: todo.incompleteService });
  }
  const unresolved = r.ai?.unresolved;
  if (view.bookings && unresolved && unresolved.count > 0) {
    // One item per customer: who, what they were after, and the step for it.
    // A customer already listed as waiting for human support (the same handoff) is not listed twice.
    const supportNames = new Set(todo && todo.waitingSupport > 0 ? (todo.support ?? []).map((x) => x.name).concat(todo.waitingSupportNames) : []);
    const listed = (unresolved.items ?? []).filter((u) => !(u.need === "support" && u.name && supportNames.has(u.name)));
    const handedOff = (unresolved.items ?? []).length - listed.length;
    for (const u of listed.slice(0, LIST_FULL)) {
      const [need, next] = UNRESOLVED_NEEDS[u.need] ?? UNRESOLVED_NEEDS.unknown;
      const messenger = u.channel === "MSGR";
      items.push({ label: "AI 未完整回答", line: `・${u.name ? oneLine(u.name) : messenger ? "未建檔 Messenger 顧客" : "未建檔 LINE 顧客"}｜${need}，AI 未完整回答`,
        next: messenger ? next.replace("LINE 對話", "Messenger 對話") : next,
        stale: false, urgency: 6, since: time(u.since) });
    }
    const shown = Math.min(listed.length, LIST_FULL);
    if (!unresolved.items) {
      // A report read before per-customer needs were kept: names only.
      const names = unresolved.names.slice(0, 3).map(oneLine);
      const who = names.length ? `${names.join("、")}${unresolved.count > names.length ? ` 等 ${unresolved.count} 位` : ""}` : `${unresolved.count} 位顧客`;
      items.push({ label: "AI 未完整回答", line: `・${who}｜AI 未完整回答，未留下需求紀錄`, next: UNRESOLVED_NEEDS.unknown[1],
        stale: false, urgency: 6, since: LATER, count: unresolved.count });
    } else more("AI 未完整回答", unresolved.count - handedOff - shown);
  }
  // Overdue first, then urgency (真人客服 → 退費／客訴 → 付款 → 待處理需求 → 今日服務 → 處理中 → AI), longest waiting first.
  items.sort((a, b) => Number(b.stale) - Number(a.stale) || a.urgency - b.urgency || a.since - b.since);
  if (view.names !== false) return { items, unlisted };
  // 精簡版: one count per kind, in the same order; who and what stay in the back office.
  const counts = new Map<string, { n: number; first: PriorityItem }>();
  for (const item of items) { const c = counts.get(item.label); if (c) c.n += item.count ?? 1; else counts.set(item.label, { n: item.count ?? 1, first: item }); }
  for (const [label, n] of unlisted) { const c = counts.get(label); if (c) c.n += n; }
  const unit = (label: string) => label === "待處理出席" ? "人次" : label === "真人客服" || label === "AI 未完整回答" ? "位" : "筆";
  const summary = [...counts].map(([label, { n, first }]) => ({ ...first, count: n, line: `・${label} ${n} ${unit(label)}${first.stale ? STALE : ""}`,
    next: "按「查看待辦」至後台查看並處理" }));
  const rest = new Map([...unlisted].filter(([label]) => !counts.has(label)));
  return { items: summary, unlisted: rest };
}

function yesterdayLines(r: StoreManagerReport, view: ReportView): string[] {
  const { revenue, visits, day } = r.yesterday;
  const visit = r.module === "course" ? "出席" : "服務";
  const parts = [view.revenue ? (revenue === null ? "營收暫時無法取得" : `營收 ${money(revenue)}`) : null,
    view.bookings ? (visits === null ? `${visit}人次暫時無法取得` : `${visit} ${visits} 人次`) : null].filter((p): p is string => !!p);
  if (!parts.length) return [];
  const numbers = parts.join("｜");
  if (day === "closed" || day === "training") {
    const label = day === "training" ? "進修日" : "公休日";
    // Only what this viewer can see; a value that could not be read is never taken as "no activity".
    const activity = (view.revenue && revenue !== null && revenue !== 0) || (view.bookings && visits !== null && visits > 0);
    const unread = (view.revenue && revenue === null) || (view.bookings && visits === null);
    if (activity) return [`${label}（仍有營運紀錄）`, numbers];
    return unread ? [label, numbers] : [`${label}・未營業`];
  }
  return day === "special" ? ["特殊營業日", numbers] : [numbers];
}

function todayLines(r: StoreManagerReport): string[] {
  const t = r.today;
  // 運動舞蹈／音樂: today's classes and who is booked into them (the course home's 今日摘要).
  if (r.module === "course") {
    if (t.sessions === null || t.sessions === undefined || t.bookings === null) return ["明日課堂暫時無法取得"];
    return t.sessions ? [`課堂 ${t.sessions} 堂・預約 ${t.bookings} 人`] : ["明日沒有排課"];
  }
  const booked = t.bookings === null ? "預約暫時無法取得" : `預約 ${t.bookings} 筆（${t.people ?? 0} 人）`;
  if (t.closed) {
    // 公休: what comes next is the following business day (absent when its setting is unknown).
    const next = t.next ? [`下一個營業日 ${md(t.next.date)}（${weekday(t.next.date)}）：預約 ${t.next.bookings} 筆（${t.next.people} 人）`] : [];
    if (t.bookings === null) return ["明日公休", booked, ...next];
    return t.bookings ? ["明日公休", `仍有${booked}`, `${NEXT_STEP}確認是否照常服務，或聯繫顧客改期`, ...next] : ["明日公休", ...next];
  }
  if (t.openSlots === undefined) return [booked];
  const times = t.nextOpenSlots.slice(0, SLOT_TIMES_SHOWN);
  const slots = t.openSlots === null ? "可預約時段暫時無法取得"
    : t.openSlots === 0 ? "明日已無可預約時段"
    : `可預約 ${t.openSlots} 個時段${typeof t.seats === "number" ? `・剩 ${t.seats} 位` : ""}：${times.join("、")}${t.openSlots > times.length ? " 等" : ""}`;
  return [booked, slots];
}

/**
 * The report as text lines for one recipient, one section per heading. A section the recipient may not see is left
 * out entirely, with no locked placeholder; with nothing visible there is no report at all. `withTodo` merges the
 * daily to-do digest (only for a recipient who also receives the digest: never wider than what they already get).
 * Sections with nothing to say (顧客關懷, AI 工作成果) are left out; 優先待辦 always says whether anything is waiting.
 */
export function formatStoreManagerReport(r: StoreManagerReport, view: ReportView = FULL_VIEW,
  options: { withTodo?: boolean; /** 這位收件人近期已收過的建議（不重複出現）。 */ recentGuides?: ReadonlySet<ReportGuideKind> } = {}): string[] {
  const sections: string[][] = [];
  const yesterday = yesterdayLines(r, view);
  // 截至 22:00: the day so far, never a closed day's final numbers (a store may still be open).
  if (yesterday.length) sections.push([`${REPORT_SECTIONS.yesterday}（${md(r.yesterday.date)}${r.generatedAt ? ` 截至 ${r.generatedAt.slice(11, 16)}` : ""}）`, ...yesterday]);
  const tomorrow = view.bookings ? [`${REPORT_SECTIONS.today}（${md(r.today.date)}）`, ...todayLines(r)] : null;

  const withTodo = options.withTodo === true;
  const { items, unlisted } = priorityItems(r, view, withTodo);
  const todo: string[] = [];
  if (view.bookings && r.requests.open !== null) {
    const q = r.requests;
    const closed = q.closedYesterday ?? { handled: 0, dismissed: 0 };
    const closedTotal = closed.handled + closed.dismissed;
    const closable = (q.items ?? []).filter((i) => i.progress?.state === "DONE" && (!i.progress.money || view.payments)).length;
    const stats = [`待處理 ${q.open}${q.inProgress ? `（處理中 ${q.inProgress}）` : ""}`, ...(closable ? [`系統已有處理紀錄 ${closable}`] : []), ...(q.created ? [`近 24 小時新增 ${q.created}`] : []),
      ...(q.stale ? [`超過 ${STALE_REQUEST_HOURS} 小時 ${q.stale}`] : []), ...(closedTotal ? [`今日結案 ${closedTotal}`] : [])];
    if (q.open || closedTotal || q.created) todo.push(`顧客需求：${stats.join("｜")}`);
  }
  if (view.bookings && r.requests.open === null) todo.push("顧客需求暫時無法取得，請按「查看待辦」確認");
  // A short list is shown whole; a long one shows the most urgent and says what the rest are.
  const listed = items.length + [...unlisted.values()].reduce((n, v) => n + v, 0);
  const shown = listed > LIST_FULL ? items.slice(0, LIST_SHOWN) : items;
  for (const item of shown) todo.push(item.line, `${NEXT_STEP}${item.next}`);
  const rest = new Map(unlisted);
  for (const item of items.slice(shown.length)) rest.set(item.label, (rest.get(item.label) ?? 0) + 1);
  const restTotal = [...rest.values()].reduce((n, v) => n + v, 0);
  if (restTotal > 0) todo.push(`其餘 ${restTotal} 項（${[...rest].map(([label, n]) => `${label} ${n}`).join("、")}）請按「查看待辦」`);
  if (!shown.length && restTotal === 0 && !(view.bookings && r.requests.open === null) && (view.bookings || withTodo)) todo.push(NO_TODO);
  const todoSection = todo.length ? [REPORT_SECTIONS.todo, ...todo] : null;

  // 顧客關懷：待關懷人數（E3）→ 方案到期 → 最多一項既有功能建議。
  const care: string[] = [];
  if (view.care && r.carePending === null) care.push(CARE_UNAVAILABLE);
  else if (view.care && r.carePending && r.carePending.pending + r.carePending.notified > 0) {
    const c = r.carePending;
    if (c.pending > 0) care.push(`${CARE_PENDING}${c.pending} 位｜${c.reasons.map((x) => `${x.title} ${x.count}`).join("、")}`);
    if (c.notified > 0) care.push(`${CARE_NOTIFIED}${c.notified} 位近 7 天已收到自動通知，暫不列入（已發送不等於已完成關懷）`);
    if (c.pending > 0) care.push(`${NEXT_STEP}${CARE_OPEN_STEP}`);
  }
  // E6-AI（#1729 2026-12-15）：今日 AI 自主關懷、近 14 天成果（每項各自計算）、真正需要店長處理的人數。
  // 需要處理的顧客需求本身已列在「尚未完成・需店長處理」，這裡只給人數，不重複列出。
  if (view.care && r.careAuto === null) care.push(CARE_AUTO_UNAVAILABLE);
  else if (view.care && r.careAuto) {
    const { sentDay: d, recent: c } = r.careAuto;
    const writers = d.sent > 0 ? `（AI 撰寫 ${d.ai}${d.template ? `・固定模板備援 ${d.template}` : ""}）` : "";
    care.push(`${CARE_AUTO}今日AI自主關懷：送出 ${d.sent} 位${writers}`);
    care.push(`${CARE_AUTO}近 ${CARE_AUTO_TRACK_DAYS} 天關懷成果：已關懷 ${c.sent} 位・回覆 ${c.replied}・預約 ${c.booked}・回店 ${c.visited}・續購 ${c.repurchased}・停收 ${c.stopped}${c.skipped ? `・略過 ${c.skipped}` : ""}${c.failed ? `・發送失敗 ${c.failed}` : ""}（關懷後的行為，不代表關懷造成）`);
    if (c.needsYou > 0) care.push(`${CARE_AUTO}需要店長處理 ${c.needsYou} 位：顧客需求已列在「尚未完成・需店長處理」`);
  }
  // E5：每週一的關懷成果，只有人數（不放比例與金額），也不寫成關懷造成的結果。
  if (view.care && r.careOutcomes && r.careOutcomes.all.customers > 0) {
    const o = r.careOutcomes.all;
    care.push(`${CARE_OUTCOME}上週滿 ${CARE_OUTCOME_DAYS} 天 ${o.customers} 位：自行預約 ${o.selfBooked}・店長代約 ${o.staffBooked}・回店 ${o.visited}・確認收款續購 ${o.repurchased}（關懷後的行為，不代表關懷造成）`);
    const sources = CARE_SOURCES.filter((s) => r.careOutcomes!.bySource[s].customers > 0)
      .map((s) => `${CARE_SOURCE_LABELS[s]} ${r.careOutcomes!.bySource[s].customers}`);
    if (sources.length > 1) care.push(`${CARE_OUTCOME_SOURCES}${sources.join("・")}`);
  }
  if (view.plans && r.expiringPlans.count === null) care.push("方案到期資料暫時無法取得");
  else if (view.plans && r.expiringPlans.count && !r.expiringPlans.items?.length) {
    // A module without a per-member list (course): its count, and where the list is.
    care.push(`・${r.expiringPlans.count} 位會員方案 ${r.expiringPlans.days ?? EXPIRING_PLAN_DAYS} 天內到期`,
      `${NEXT_STEP}至顧客關懷查看名單，聯繫會員${r.module === "beauty" ? "安排服務" : "安排上課"}或續購`);
  } else if (view.plans && r.expiringPlans.count) {
    const plans = r.expiringPlans.items ?? [];
    const list = r.expiringPlans.count > LIST_FULL ? plans.slice(0, LIST_SHOWN) : plans;
    const lines = list.flatMap((p) => {
      // remaining is every session not yet used (a booked session is reserved, not used): it is split into the sessions
      // already booked and those not yet booked, so a booked session never reads as used or as still to arrange.
      const booked = p.booked ?? 0, open = p.remaining - booked;
      const sessions = booked ? `未使用 ${p.remaining} 堂（已預約 ${booked}・未安排 ${open}）` : `未使用 ${p.remaining} 堂・皆未安排`;
      // Arranging them is suggested only when they clearly fit: at most one visit per store business day left before the
      // expiry (from the store's own settings). Otherwise, or when the days are unknown, the store checks with the customer;
      // the report never suggests an extension or a plan change.
      const fits = typeof p.businessDays === "number" && open <= p.businessDays;
      const next = !booked && p.remaining <= 1 ? "關懷使用狀況及續約意願"
        : fits ? `聯繫顧客安排未安排的 ${open} 堂` : "確認剩餘堂數能否於期限內使用，並與顧客討論後續安排";
      return [`・${oneLine(p.name)}｜${p.total ? `${p.total} 堂方案` : oneLine(p.plan)}｜${sessions}｜${md(p.expiry)} 到期`, `${NEXT_STEP}${next}`];
    });
    const more = r.expiringPlans.count - list.length;
    care.push(...lines, ...(more > 0 ? [`其餘 ${more} 位 ${r.expiringPlans.days ?? EXPIRING_PLAN_DAYS} 天內到期，請至後台查看`] : []));
  }
  const guide = pickReportGuide(r.guides, { ai: view.ai, care: view.care === true }, options.recentGuides);
  if (guide) care.push(...reportGuideLines(guide, NEXT_STEP));
  const careSection = care.length ? [REPORT_SECTIONS.care, ...care] : null;

  if (view.ai && !r.ai) sections.push([`${REPORT_SECTIONS.ai}（${md(r.yesterday.date)}）`, "AI 工作紀錄暫時無法取得"]);
  else if (view.ai && r.ai) {
    const c = r.ai.completed;
    // 回覆（完整且送達）, 轉達（新需求、通知店長）, 轉接真人, and work done with an executed result are counted apart.
    const relayed = (c.request_relayed ?? 0) + (c.manager_notified ?? 0);
    const results = [...(r.ai.answered ? [`完整回覆 ${r.ai.answered} 輪`] : []), ...(relayed ? [`轉達顧客需求 ${relayed} 筆`] : []),
      ...(c.human_handoff ? [`轉接真人 ${c.human_handoff} 位`] : [])];
    const done = (Object.entries(c) as [StoreAiWork, number][])
      .filter(([key, n]) => n > 0 && !["request_relayed", "manager_notified", "human_handoff"].includes(key))
      .map(([key, n]) => `${STORE_AI_WORK_LABELS[key]} ${n}`);
    const lines = [...(results.length ? [results.join("｜")] : []), ...(done.length ? [`完成：${done.join("、")}`] : []),
      ...attentionItems(r, view).map((item) => `・${item}`), ...(r.ai.knowledge ? knowledgeLines(r.ai.knowledge) : [])];
    if (lines.length) sections.push([`${REPORT_SECTIONS.ai}（${md(r.yesterday.date)}）`, ...lines]);
  }
  // 今日營運 → AI 今日工作成果 → 今日顧客關懷成果 → 尚未完成・需店長處理 → 明日營運及預約.
  for (const section of [careSection, todoSection, tomorrow]) if (section) sections.push(section);
  // Nothing of the store's own data is visible: to-do lines alone are the digest's job, not a report.
  if (!sections.some((section) => section[0] !== REPORT_SECTIONS.todo)) return [];
  return [`${REPORT_HEADER}｜${md(r.yesterday.date)}（${weekday(r.yesterday.date)}）`, ...sections.flatMap((section) => ["", ...section]),
    ...(r.generatedAt ? ["", `${REPORT_FOOTER}截至 ${md(r.generatedAt.slice(0, 10))} ${r.generatedAt.slice(11, 16)}`] : [])];
}

/** Report data each plain section heading needs (used to redact a stored report for another viewer), current and
 * legacy headings alike: every heading is told apart by itself, never by which other sections the report has (Codex P2). */
const SECTION_VIEW: Array<[string, ReportSection]> = [
  [REPORT_SECTIONS.today, "bookings"], [REPORT_SECTIONS.ai, "ai"],
  [LEGACY_SECTIONS.requests, "bookings"], [LEGACY_SECTIONS.ai, "ai"],
];
/** 今日營運 with 截至 is the 22:00 report's numbers; without it, a 09:00 report's bookings (its numbers were 昨日營運). */
const isNumbersHeading = (heading: string) => heading.startsWith(LEGACY_SECTIONS.yesterday)
  || (heading.startsWith(REPORT_SECTIONS.yesterday) && heading.includes(" 截至 "));
const isLegacyBookingsHeading = (heading: string) => heading.startsWith(LEGACY_SECTIONS.today) && !isNumbersHeading(heading);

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

/** Who may see one item line of 優先待辦 in a stored report (its next-step line goes with it). */
function todoItemVisible(line: string, viewer: ReportView) {
  if (/^・(待確認付款|[昨今]日未完成服務|[昨今]日待處理出席|尚未接手客服) /.test(line)) return true; // the digest's own count lines
  if (/｜想找真人客服/.test(line)) return true; // the digest has always listed these names
  if (/｜待確認付款 -?NT\$/.test(line)) return viewer.payments === true;
  if (/^・昨天有 .*AI/.test(line)) return viewer.ai; // older reports
  return viewer.bookings; // customer requests, services not completed, unanswered AI conversations
}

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
  let stamp: string | null = null;
  const flush = () => {
    const heading = section[0];
    if (!heading) return;
    const body = section.slice(1);
    const need = isLegacyBookingsHeading(heading) ? "bookings" : SECTION_VIEW.find(([prefix]) => heading.startsWith(prefix))?.[1];
    if (isNumbersHeading(heading)) {
      const out: string[] = [];
      for (const line of body) {
        if (!line.includes("｜") && !/^(營收|服務|出席)/.test(line)) { out.push(line); continue; } // 公休日・未營業 and similar labels
        const parts = line.split("｜").filter((part) => (part.startsWith("營收") ? viewer.revenue : viewer.bookings));
        if (parts.length) out.push(parts.join("｜"));
      }
      // A day label alone says nothing to a viewer who may see neither number.
      if (viewer.revenue || viewer.bookings) kept.push("", heading, ...out);
    } else if (heading.startsWith(REPORT_SECTIONS.todo) || heading.startsWith(LEGACY_SECTIONS.todo)) {
      const out: string[] = [];
      let visible = false;
      for (const line of body) {
        if (line.startsWith("・")) { visible = todoItemVisible(line, viewer); if (visible) out.push(line); }
        // A request merged with its payment carries the amount in its step: without transaction.read the step stays,
        // without the amount (Codex P1).
        else if (line.startsWith(NEXT_STEP)) { if (visible) out.push(!viewer.payments && /NT\$/.test(line) ? PAYMENT_STEP_REDACTED : line); }
        else if (line.startsWith("顧客需求")) { if (viewer.bookings) out.push(line); }
        else if (line.startsWith("其餘 ")) { if (out.some((l) => l.startsWith("・"))) out.push(line); }
        else if (line === NO_TODO && viewer.bookings) out.push(line);
      }
      if (out.length) kept.push("", heading, ...out);
    } else if (heading.startsWith(REPORT_SECTIONS.care) || heading.startsWith(LEGACY_SECTIONS.care)) {
      // E3: the care section mixes 待關懷 counts (care), plan lines (plans) and one feature guide (by its kind);
      // each line keeps the visibility of the item it belongs to (a 下一步 follows its item).
      const out: string[] = [];
      let visible = false;
      for (const line of body) {
        const guide = reportGuideKindOf(line);
        if (guide) visible = viewer[reportGuideNeed(guide)] === true;
        else if (line.startsWith(CARE_PENDING) || line.startsWith(CARE_NOTIFIED) || line === CARE_UNAVAILABLE
          || line.startsWith(CARE_OUTCOME) || line.startsWith(CARE_OUTCOME_SOURCES) || line.startsWith(CARE_AUTO) || line === CARE_AUTO_UNAVAILABLE) visible = viewer.care === true;
        else if (!line.startsWith(NEXT_STEP)) visible = viewer.plans;
        if (visible) out.push(line);
      }
      if (out.length) kept.push("", heading, ...out);
    } else if (need && viewer[need]) kept.push("", heading, ...body);
    section = [];
  };
  for (const line of report.slice(1)) {
    if (line.startsWith(REPORT_FOOTER)) { flush(); stamp = line; }
    else if (line.startsWith("■ ")) { flush(); section = [line]; } else if (section.length && line !== "") section.push(line);
  }
  flush();
  const before = lines.slice(0, start);
  // A link to 顧客經營 or 提醒管理 stays only with the care lines it belongs to.
  const after = lines.slice(end).filter((line) => !(line.startsWith(CARE_LINK) && !kept.some((l) => l.startsWith(CARE_PENDING) || l.startsWith(CARE_AUTO) || reportGuideKindOf(l) === "care-record"))
    && !(line.startsWith(REMINDER_LINK) && !kept.some((l) => reportGuideKindOf(l) === "trial-care"))
    && !(line.startsWith(BINDING_LINK) && !kept.some((l) => reportGuideKindOf(l) === "line-unreachable")));
  if (kept.some((line) => line.startsWith("■ ") && !line.startsWith(REPORT_SECTIONS.todo)))
    return [...before, report[0], ...kept, ...(stamp ? ["", stamp] : []), ...after].join("\n");
  // Only the merged to-do lines are left for this viewer: show them as the to-do digest they would have received.
  const todo = kept.filter((line) => line !== "" && !line.startsWith("■ "));
  return [...before, ...(todo.length ? ["☀️ 今日待辦", "", ...todo] : []), ...after].join("\n");
}
