import "server-only";
import { careDisposition, listOncePerCustomer, type CareActivity, type CareNoticeState, type CareReason } from "@/lib/customer-care-lifecycle";
import { toLocalDateStr, toLocalMonthStr } from "@/lib/date-utils";
import type { CareAutoStatus } from "@/lib/care-automation";
import { getCustomerCareActivity } from "@/server/queries/customer-care-activity";
import { getCustomerCareOverview } from "@/server/queries/customer-care";
import { getCancelledWithoutRebookCustomers } from "@/server/queries/customer-care-cancelled";
import { getMonthlyUnconvertedCustomers } from "@/server/queries/conversion-metrics";
import { getBirthdayCustomersForMonth } from "@/server/queries/customer-birthday";
import { getCourseCustomerCare } from "@/server/queries/course-customer-care";

/**
 * 顧客經營的分區順序與名稱（蒸足、課程），由顧客經營頁與 AI 數位店長日報共用，
 * 讓日報的「待關懷」人數與頁面同一套判斷：同一位顧客只列在第一個符合的分區。
 */
export const STEAMFOOT_CARE_SECTIONS = [
  { key: "birthday", reason: "birthday", title: "本月生日" },
  { key: "monthlyTrial", reason: "trial", title: "本月體驗未購買方案" },
  { key: "inactive", reason: "inactive", title: "好久不見" },
  { key: "cancelled", reason: "cancelled", title: "取消後未再預約" },
  { key: "low", reason: "low", title: "額度快用完" },
  { key: "expiring", reason: "expiring", title: "方案快到期" },
  { key: "otherTrial", reason: "trial", title: "歷史體驗未購買方案" },
] as const satisfies readonly { key: string; reason: CareReason; title: string }[];
export type SteamfootCareSectionKey = (typeof STEAMFOOT_CARE_SECTIONS)[number]["key"];

export const COURSE_CARE_SECTIONS = [
  { key: "birthday", reason: "birthday", title: "本月生日" },
  { key: "inactive", reason: "inactive", title: "好久不見" },
  { key: "low", reason: "low", title: "額度快用完" },
  { key: "expiring", reason: "expiring", title: "方案快到期" },
  { key: "trial", reason: "trial", title: "體驗未購買方案" },
] as const satisfies readonly { key: string; reason: CareReason; title: string }[];

type SessionLike = { role: string; storeId?: string | null; staffId?: string | null };

/** 蒸足顧客經營各分區的資料來源（頁面與日報同一組查詢）。 */
export async function loadSteamfootCareSources(user: SessionLike, storeId: string, month: string) {
  const [overview, monthlyUnconverted, birthdayCustomers, cancelledCustomers] = await Promise.all([
    getCustomerCareOverview(user, storeId),
    getMonthlyUnconvertedCustomers(storeId, month),
    getBirthdayCustomersForMonth(storeId, month),
    getCancelledWithoutRebookCustomers(user, storeId),
  ]);
  return { overview, monthlyUnconverted, birthdayCustomers, cancelledCustomers };
}
export type SteamfootCareSources = Awaited<ReturnType<typeof loadSteamfootCareSources>>;

/** 各分區的顧客 ID；「歷史體驗未購買方案」排除已列在本月體驗的人（與頁面相同）。 */
export function steamfootCareSectionIds(s: SteamfootCareSources): Record<SteamfootCareSectionKey, string[]> {
  const monthlyTrial = s.monthlyUnconverted.map((r) => r.customerId);
  return {
    birthday: s.birthdayCustomers.map((r) => r.customerId),
    monthlyTrial,
    inactive: s.overview.inactiveCustomers.map((r) => r.customerId),
    cancelled: s.cancelledCustomers.map((r) => r.customerId),
    low: s.overview.lowSessionCustomers.map((r) => r.customerId),
    expiring: s.overview.expiringPlanCustomers.map((r) => r.customerId),
    otherTrial: s.overview.trialFollowUps.map((r) => r.customerId).filter((id) => !monthlyTrial.includes(id)),
  };
}

/** 自動通知送出後幾天內，先不把同一原因的顧客算進日報待關懷（頁面照常列出並標示已發送）。 */
export const CARE_RECENTLY_NOTIFIED_DAYS = 7;

export type CarePendingSummary = {
  /** 待關懷人數（每位顧客只算一次，已排除近期已收到對應自動通知者）。 */
  pending: number;
  /** 待關懷但近 CARE_RECENTLY_NOTIFIED_DAYS 天已收到對應自動通知、暫不列入的人數。 */
  notified: number;
  /** 依頁面分區順序，每位顧客算在第一個符合的分區；沒有人的分區不列。 */
  reasons: { title: string; count: number }[];
};

/**
 * 與顧客經營頁相同的處理狀態（careDisposition）及每人一列（listOncePerCustomer）：
 * 已預約、已記錄且下次追蹤日未到、已祝福者都不算待關懷；同一位顧客符合多個原因時只算一次。
 * 「已發送」只表示訊息已送出，不代表已讀或已完成關懷，所以只暫緩計入，不改變處理狀態。
 */
export function summarizeCarePending(
  sections: { reason: CareReason; title: string; customerIds: string[] }[],
  activity: { latest: Map<string, CareActivity>; nextBookings: Map<string, string>; notices: Map<string, CareNoticeState> },
  year: number, today: string, now: Date,
): CarePendingSummary {
  const items = sections.map((section) => ({ title: section.title, items: [...new Set(section.customerIds)].map((customerId) => ({
    customerId, careReason: section.reason,
    state: careDisposition(section.reason, year, today, activity.latest.get(`${customerId}:${section.reason}`) ?? null, activity.nextBookings.get(customerId) ?? null).state,
  })) }));
  const since = now.getTime() - CARE_RECENTLY_NOTIFIED_DAYS * 86_400_000;
  let notified = 0;
  const reasons: CarePendingSummary["reasons"] = [];
  for (const section of listOncePerCustomer(items, "pending")) {
    let count = 0;
    for (const item of section.items) {
      // listOncePerCustomer adds the other reasons the customer matches to their first row.
      const covered = new Set<CareReason>([item.careReason, ...((item as { alsoCareReasons?: CareReason[] }).alsoCareReasons ?? [])]);
      const recent = (activity.notices.get(item.customerId)?.notices ?? []).some((n) => n.reason && covered.has(n.reason) && Date.parse(n.at) >= since);
      if (recent) notified += 1; else count += 1;
    }
    if (count > 0) reasons.push({ title: section.title, count });
  }
  return { pending: reasons.reduce((n, r) => n + r.count, 0), notified, reasons };
}

/**
 * 全店的待關懷摘要（日報用，唯讀）。以門市層級讀取，只給能看到全店顧客的人（見 staffReportView 的 care）。
 * 美業的顧客經營依登入者的美業權限讀取，日報排程中無法以同一口徑重算，所以不提供（回傳 undefined）。
 */
export async function getStoreCarePendingSummary(storeId: string, module: "steamfoot" | "course" | "beauty", now = new Date()): Promise<CarePendingSummary | undefined> {
  if (module === "beauty") return undefined;
  const today = toLocalDateStr(now), month = toLocalMonthStr(now), year = Number(month.slice(0, 4));
  let sections: { reason: CareReason; title: string; customerIds: string[] }[];
  if (module === "course") {
    const [overview, birthdays] = await Promise.all([getCourseCustomerCare(storeId, now), getBirthdayCustomersForMonth(storeId, month)]);
    const ids: Record<(typeof COURSE_CARE_SECTIONS)[number]["key"], string[]> = {
      birthday: birthdays.map((r) => r.customerId), inactive: overview.inactive.map((r) => r.id), low: overview.low.map((r) => r.id),
      expiring: overview.expiring.map((r) => r.id), trial: overview.trial.map((r) => r.id),
    };
    sections = COURSE_CARE_SECTIONS.map((s) => ({ reason: s.reason, title: s.title, customerIds: ids[s.key] }));
  } else {
    // 門市層級（等同店長看全店）；指派範圍受限的人不會收到這段（staffReportView）。
    const ids = steamfootCareSectionIds(await loadSteamfootCareSources({ role: "OWNER", storeId }, storeId, month));
    sections = STEAMFOOT_CARE_SECTIONS.map((s) => ({ reason: s.reason, title: s.title, customerIds: ids[s.key] }));
  }
  const activity = await getCustomerCareActivity(storeId, module, null, year, now);
  return summarizeCarePending(sections, activity, year, today, now);
}

/**
 * 蒸足 AI 自主關懷（#1729 2026-12-15，唯讀）：顧客經營頁首摘要、AI 關懷工作區與首頁共用同一來源（readCareAutoTracking），
 * 日報同一來源。offers：每位顧客的 AI 狀況（已送達者依紀錄、近 14 天只有略過／失敗者、目前待發送者）。
 */
export async function readSteamfootAiCare(storeId: string, inactiveRows: { customerId: string; lastVisitAt: Date; alertAfterDays: number }[] = [], now = new Date()) {
  const { readCareAutoTracking, readCareAutoQueue, readCareAutomationSettings } = await import("@/server/services/care-automation");
  const { formatTWTime } = await import("@/lib/date-utils");
  const { CARE_AUTO_TRACK_DAYS, CARE_AUTOMATION_AUTO_KINDS } = await import("@/lib/care-automation");
  const [tracking, queue, settings, available] = await Promise.all([
    readCareAutoTracking(storeId, now),
    readCareAutoQueue(storeId, inactiveRows).catch(() => new Set<string>()),
    readCareAutomationSettings(storeId).catch(() => null),
    Promise.all([import("@/lib/feature-gate"), import("@/lib/feature-flags")]).then(([gate, flags]) =>
      Promise.all([gate.hasStoreFeature(storeId, flags.FEATURES.LINE_REMINDER), gate.hasStoreFeature(storeId, flags.FEATURES.CUSTOMER_CARE)])).then(([a, b]) => a && b).catch(() => null),
  ]);
  type Offer = { status: CareAutoStatus | "queued" | "skipped" | "failed"; sentDate: string; note?: string | null };
  const offers: Record<string, Offer> = {};
  for (const [id, u] of tracking.unsent) offers[id] = { status: u.status === "SKIPPED" ? "skipped" : "failed", sentDate: formatTWTime(u.at, { dateOnly: true }), note: u.reason };
  // 目前事件尚無紀錄（例如到店後的新事件）時，以待發送為準。
  for (const id of queue) offers[id] = { status: "queued", sentDate: "" };
  for (const [id, t] of tracking.customers) offers[id] = { status: t.status, sentDate: formatTWTime(t.sentAt, { dateOnly: true }) };
  const on = settings && available !== null ? available && CARE_AUTOMATION_AUTO_KINDS.some((kind) => settings[kind].mode === "AUTO") : null;
  return {
    offers,
    counts: tracking.counts,
    summary: { on, days: CARE_AUTO_TRACK_DAYS, needsYou: tracking.counts.needsYou, cared: tracking.counts.sent, visited: tracking.counts.visited },
  };
}
