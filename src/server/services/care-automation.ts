import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { Prisma, type BookingStatus, type Store } from "@prisma/client";
import { prisma } from "@/lib/db";
import { addTaiwanDuration, bookingDateToday, parseTaipeiDateTime, parseTaiwanDateToDbDate, dayRange, monthRange, toLocalDateStr, toLocalMonthStr } from "@/lib/date-utils";
import { FEATURES } from "@/lib/feature-flags";
import { getStoreFeaturePresentation, hasStoreFeature } from "@/lib/feature-gate";
import { careRecipientSkipReason, recordCareFallback } from "./care-delivery-diagnostics";
import { pushMessage, probeStoreLineRecipient, type LineMessage } from "@/lib/line";
import { isSystemLineDeliveryPaused } from "@/lib/line-delivery-pause";
import { checkReminderSendLimit } from "@/lib/usage-gate";
import { readTrialCareRules } from "@/lib/trial-care";
import {
  CARE_AUTO_TRACK_DAYS,
  CARE_AUTOMATION_AUTO_KINDS,
  CARE_AUTOMATION_KIND_LABELS,
  CARE_AUTOMATION_OBSERVATION_DAYS,
  CARE_AUTOMATION_MIN_GAP_DAYS,
  CARE_AUTOMATION_RECENT_NOTICE_DAYS,
  careAutomationBody,
  careAutomationEpisodeKey,
  careAutomationDailyCap,
  careAutomationSkipReason,
  careAutomationStoreBlocked,
  careAutoStatus,
  careAutoOutcomeCounts,
  careAutoWriterOf,
  CARE_AUTOMATION_PLAN_REMINDER_DAYS,
  isCareAutomationKind,
  readCareAutomationMode,
  renderCareAutomationBody,
  stoppedCareKinds,
  withinCareAutomationHours,
  careAutomationFinalStretch,
  type CareAutomationFacts,
  type CareAutomationKind,
  type CareAutomationMode,
  type CareAutoStatus,
  type CareAutoEvidence,
  type CareAutoOutcomeCounts,
  careAutomationTimePlan,
} from "@/lib/care-automation";
import { rememberDeliveredNoticeQuotes } from "./care-notice-quotes";
import { careWriterAvailable, writeCareMessage, type CareWriterFacts } from "./care-automation-writer";

/**
 * E6-AI 自動關懷：店家開啟後由系統自動挑選、AI 撰寫並發送（2026-12-10 使用者核准），沿用體驗後關懷的排程。
 *
 * 安全原則（沿用體驗後關懷 runTrialCare 的作法）：
 * - 只在正式環境送出；系統停發、HQ 未開通 LINE 通知、店家關閉時都不送。
 * - 每位顧客、每次送出前都重新讀取：是否仍符合、停收、預約、追蹤日、真人客服、30 天內是否關懷過、
 *   近 7 天其他自動通知、今日上限、時段、額度、本店 LINE 綁定。任何讀取失敗都當作不可送。
 * - 先寫入 SENDING 紀錄（同一事件唯一）才呼叫 LINE；送出失敗或結果不明標為 FAILED，不自動重送。
 */

/** context：撰寫訊息用的白名單事實（只有回店關懷提供）。 */
export type CareAutomationTarget = { customerId: string; kind: CareAutomationKind; episodeKey: string; context?: { daysSinceLastVisit: number; usualGapDays: number | null; activePlan?: boolean } };
/** stop：門市層級的原因（今日上限、時段、店家關閉、額度、系統暫停），同一輪不再處理這家店。 */
export type CareAutomationOutcome = { customerId: string; kind: CareAutomationKind; status: "SENT" | "SKIPPED" | "FAILED"; reason: string | null; stop?: boolean };

const DAY = 86_400_000;
/** 會占用「30 天一則」與每日上限的狀態：結果不明的也算，避免重複。 */
const COUNTED_STATUSES = ["SENDING", "SENT", "FAILED"];

export async function readCareAutomationSettings(storeId: string) {
  const rows = await prisma.careAutomationSetting.findMany({ where: { storeId } });
  const byKind = new Map(rows.map(row => [row.kind, row]));
  return {
    cancelled: { mode: readCareAutomationMode(byKind.get("cancelled")?.mode), body: byKind.get("cancelled")?.body ?? null, updatedAt: byKind.get("cancelled")?.updatedAt ?? null },
    inactive: { mode: readCareAutomationMode(byKind.get("inactive")?.mode), body: byKind.get("inactive")?.body ?? null, updatedAt: byKind.get("inactive")?.updatedAt ?? null },
  } satisfies Record<CareAutomationKind, { mode: CareAutomationMode; body: string | null; updatedAt: Date | null }>;
}

export type CareAutoTracked = { status: CareAutoStatus; sentAt: Date; kind: CareAutomationKind; evidence: CareAutoEvidence; writer: "ai" | "template" | "unknown" };
/** 近 14 天沒有送達、只有略過或發送失敗紀錄的顧客（顯示用：略過不代表拒收，失敗不自動重送）。 */
export type CareAutoUnsent = { status: "SKIPPED" | "FAILED"; at: Date; reason: string | null; kind: CareAutomationKind };

/**
 * 送出後的狀況與成果（顧客經營、首頁、提醒管理與日報共用，只讀）：近 14 天每位顧客最新一則已送達的關懷，
 * 對照之後的顧客需求、預約、實際回店、確認收款續購、停收與 LINE 回覆紀錄。每項證據各自判斷、各自計數（不因顯示優先順序互相覆蓋）。
 * 合併過的顧客對到目前的顧客。看不到回覆紀錄的門市（未開通 AI 數位管家）不判斷回覆。
 */
export async function readCareAutoTracking(storeId: string, now = new Date()): Promise<{ customers: Map<string, CareAutoTracked>; unsent: Map<string, CareAutoUnsent>; counts: CareAutoOutcomeCounts }> {
  const customersOut = new Map<string, CareAutoTracked>();
  const unsentOut = new Map<string, CareAutoUnsent>();
  const since = new Date(now.getTime() - CARE_AUTO_TRACK_DAYS * DAY);
  const [logs, others] = await Promise.all([
    prisma.careAutomationLog.findMany({ where: { storeId, status: "SENT", sentAt: { gte: since, lte: now } }, orderBy: { sentAt: "asc" }, select: { customerId: true, kind: true, sentAt: true, mode: true, body: true } }),
    prisma.careAutomationLog.findMany({ where: { storeId, status: { in: ["SKIPPED", "FAILED"] }, createdAt: { gte: since, lte: now } }, orderBy: { createdAt: "asc" }, select: { customerId: true, kind: true, status: true, reason: true, createdAt: true } }),
  ]);
  if (!logs.length && !others.length) return { customers: customersOut, unsent: unsentOut, counts: careAutoOutcomeCounts([], { skipped: 0, failed: 0 }) };
  const merged = await prisma.customer.findMany({ where: { storeId, mergedIntoCustomerId: { not: null } }, select: { id: true, mergedIntoCustomerId: true } });
  const into = new Map(merged.map(c => [c.id, c.mergedIntoCustomerId!]));
  const canonical = (id: string) => { let current = id; for (let i = 0; i < 10 && into.has(current); i++) current = into.get(current)!; return current; };
  const latest = new Map<string, { sentAt: Date; kind: CareAutomationKind; writer: CareAutoTracked["writer"] }>();
  for (const log of logs) if (log.sentAt && isCareAutomationKind(log.kind)) latest.set(canonical(log.customerId), { sentAt: log.sentAt, kind: log.kind, writer: careAutoWriterOf(log.kind, log.mode, log.body) });
  // 略過／失敗：以事件人數計（每位顧客一次）；之後已送達的顧客不列在「未送出」。
  const skippedIds = new Set<string>(), failedIds = new Set<string>();
  for (const log of others) if (isCareAutomationKind(log.kind)) {
    const id = canonical(log.customerId);
    (log.status === "SKIPPED" ? skippedIds : failedIds).add(id);
    if (!latest.has(id)) unsentOut.set(id, { status: log.status as "SKIPPED" | "FAILED", at: log.createdAt, reason: log.reason, kind: log.kind });
  }
  if (!latest.size) return { customers: customersOut, unsent: unsentOut, counts: careAutoOutcomeCounts([], { skipped: skippedIds.size, failed: failedIds.size }) };
  const ids = [...latest.keys()];
  const related = [...new Set([...ids, ...merged.filter(c => ids.includes(canonical(c.id))).map(c => c.id)])];
  const from = new Date(Math.min(...[...latest.values()].map(v => v.sentAt.getTime())));
  const fromDate = parseTaiwanDateToDbDate(toLocalDateStr(from));
  const [requests, bookings, ownVisits, companions, purchases, preferences, customers, tracked] = await Promise.all([
    prisma.storeCustomerRequest.findMany({ where: { storeId, customerId: { in: related }, status: { in: ["PENDING", "IN_PROGRESS"] }, createdAt: { gte: from } }, select: { customerId: true, createdAt: true } }),
    prisma.booking.findMany({ where: { storeId, customerId: { in: related }, bookingStatus: { not: "CANCELLED" }, createdAt: { gte: from } }, select: { customerId: true, createdAt: true } }),
    // 回店看實際到店時間（預約日＋時段），不看預約建立時間：關懷前就排好、關懷後才來的也算回店。
    prisma.booking.findMany({ where: { storeId, customerId: { in: related }, bookingStatus: "COMPLETED", participantGroup: null, bookingDate: { gte: fromDate } }, select: { customerId: true, bookingDate: true, slotTime: true } }),
    // 同行到店：群組預約中這位顧客自己的完成紀錄（與 E5 成果同一口徑）。
    prisma.$queryRaw<{ customerId: string; bookingDate: Date; slotTime: string }[]>`
      SELECT p."customerId", b."bookingDate", b."slotTime" FROM "BookingParticipant" p
      JOIN "BookingParticipantGroup" g ON g.id = p."groupId" AND g."storeId" = p."storeId"
      JOIN "Booking" b ON b.id = g."bookingId" AND b."storeId" = g."storeId"
      WHERE p."storeId" = ${storeId} AND p.status = 'COMPLETED' AND p."customerId" = ANY(${related}) AND b."bookingDate" >= ${fromDate}`,
    // 確認收款的續購（與 E5 同一口徑：方案購買、交易成功、收款已確認、已建立方案）。
    prisma.transaction.findMany({ where: { storeId, customerId: { in: related }, transactionType: "PACKAGE_PURCHASE", status: "SUCCESS", paymentStatus: { in: ["SUCCESS", "CONFIRMED"] }, customerPlanWalletId: { not: null }, createdAt: { gte: from } }, select: { customerId: true, createdAt: true } }),
    prisma.trialCarePreference.findMany({ where: { storeId, customerId: { in: related }, OR: [{ stoppedAt: { not: null } }, { careStoppedKinds: { isEmpty: false } }] }, select: { customerId: true, stoppedAt: true, careStoppedKinds: true, careKindEventAt: true } }),
    prisma.customer.findMany({ where: { storeId, id: { in: ids } }, select: { id: true, lineUserId: true } }),
    import("./announcement-insights").then(m => m.announcementInsightsEnabled(storeId)).catch(() => false),
  ]);
  const after = (rows: { customerId: string | null; createdAt: Date }[]) => {
    const hit = new Set<string>();
    for (const row of rows) if (row.customerId) { const id = canonical(row.customerId); const sent = latest.get(id); if (sent && row.createdAt > sent.sentAt) hit.add(id); }
    return hit;
  };
  const open = after(requests), booked = after(bookings), repurchased = after(purchases);
  const visited = after([...ownVisits, ...companions].flatMap(v => {
    const at = parseTaipeiDateTime(v.bookingDate.toISOString().slice(0, 10), v.slotTime); // DB DATE column
    return at ? [{ customerId: v.customerId, createdAt: at }] : [];
  }));
  // 停收：只有停收時間晚於這次送出才算「關懷後停收」（之前就停收的不會收到關懷）；沒有時間紀錄的不推測。
  const stopped = new Set<string>();
  for (const p of preferences) {
    const id = canonical(p.customerId); const sent = latest.get(id);
    if (!sent) continue;
    const kindAt = p.careKindEventAt && typeof p.careKindEventAt === "object" && !Array.isArray(p.careKindEventAt) ? (p.careKindEventAt as Record<string, unknown>)[sent.kind] : null;
    const kindStop = stoppedCareKinds(p.careStoppedKinds).includes(sent.kind) && typeof kindAt === "string" && Date.parse(kindAt) > sent.sentAt.getTime();
    if (kindStop || (p.stoppedAt && p.stoppedAt > sent.sentAt)) stopped.add(id);
  }
  // 回覆紀錄：AI 回覆過的 LINE 訊息（StoreAiTrialLog），以及真人處理中暫存的顧客訊息時間（StoreAiConversation.lastCustomerAt）。
  // 只是「有回覆」的證據；讀不到或沒有紀錄不代表顧客沒回（不顯示「未回覆」）。
  const replied = new Set<string>();
  if (tracked) {
    try {
      const { storeAiScopeKey } = await import("./store-ai-line");
      const keyOf = new Map(customers.flatMap(c => c.lineUserId ? [[storeAiScopeKey(storeId, c.lineUserId), c.id] as const] : []));
      const mark = (key: string, at: Date) => { const id = keyOf.get(key); const sent = id ? latest.get(id) : null; if (id && sent && at > sent.sentAt) replied.add(id); };
      if (keyOf.size) {
        const keys = [...keyOf.keys()];
        const [rows, held] = await Promise.all([
          prisma.$queryRaw<{ requester: string; at: Date }[]>`
            SELECT diagnostics->>'requester' AS requester, MAX("createdAt") AS at FROM public."StoreAiTrialLog"
            WHERE "storeId" = ${storeId} AND channel = 'LINE' AND "createdAt" >= ${from} AND diagnostics->>'requester' = ANY(${keys})
            GROUP BY 1`,
          prisma.storeAiConversation.findMany({ where: { storeId, scopeKey: { in: keys } }, select: { scopeKey: true, state: true } }),
        ]);
        for (const row of rows) mark(row.requester, row.at);
        for (const row of held) {
          const at = row.state && typeof row.state === "object" && !Array.isArray(row.state) ? (row.state as { lastCustomerAt?: unknown }).lastCustomerAt : null;
          if (typeof at === "number" && Number.isFinite(at)) mark(row.scopeKey, new Date(at));
        }
      }
    } catch { /* 讀不到回覆紀錄：只是少了回覆證據，不影響其他成果 */ }
  }
  for (const [id, sent] of latest) {
    const evidence: CareAutoEvidence = { openRequest: open.has(id), bookedAfter: booked.has(id), repliedAfter: replied.has(id), visitedAfter: visited.has(id), repurchasedAfter: repurchased.has(id), stoppedAfter: stopped.has(id) };
    customersOut.set(id, { ...sent, evidence, status: careAutoStatus(evidence) });
  }
  const counts = careAutoOutcomeCounts([...customersOut.values()].map(c => ({ ...c.evidence, writer: c.writer })), { skipped: skippedIds.size, failed: failedIds.size });
  return { customers: customersOut, unsent: unsentOut, counts };
}

/** 送出後的狀況（只讀）；保留給只需要每位顧客狀況的呼叫端。 */
export async function readCareAutoStatuses(storeId: string, now = new Date()): Promise<Map<string, CareAutoTracked>> {
  return (await readCareAutoTracking(storeId, now)).customers;
}

/**
 * AI 待發送（顯示用，只讀）：目前符合 AI 回店關懷、這次事件尚未有任何紀錄，且已綁定本店 LINE、未停收、沒有未來預約的顧客。
 * 實際是否送出仍以發送當下的完整檢查為準（每日上限、時段、近期通知等），這裡不代表一定會送。
 */
export async function readCareAutoQueue(storeId: string, rows: { customerId: string; lastVisitAt: Date; alertAfterDays: number }[]): Promise<Set<string>> {
  const queue = new Set<string>();
  if (!rows.length) return queue;
  const [on, features] = await Promise.all([
    prisma.careAutomationSetting.count({ where: { storeId, mode: "AUTO", kind: { in: [...CARE_AUTOMATION_AUTO_KINDS] } } }),
    careAutomationFeaturesEnabled(storeId),
  ]);
  if (!on || !features) return queue;
  const ids = rows.map(r => r.customerId);
  const [history, companions] = await Promise.all([careHistoryCustomerIds(storeId, ids), companionLastVisits(storeId, ids)]);
  const related = [...history.keys()];
  const [logs, customers, stops, bookings] = await Promise.all([
    prisma.careAutomationLog.findMany({ where: { storeId, kind: "inactive", customerId: { in: related } }, select: { customerId: true, episodeKey: true } }),
    prisma.customer.findMany({ where: { storeId, id: { in: ids }, lineUserId: { not: null } }, select: { id: true } }),
    prisma.trialCarePreference.findMany({ where: { storeId, customerId: { in: related }, OR: [{ stoppedAt: { not: null } }, { careStoppedKinds: { has: "inactive" } }] }, select: { customerId: true } }),
    upcomingBookedCustomerIds(storeId, ids),
  ]);
  const handled = new Set(logs.map(l => `${history.get(l.customerId) ?? l.customerId}:${l.episodeKey}`));
  const bound = new Set(customers.map(c => c.id));
  const stopped = new Set(stops.map(s => history.get(s.customerId) ?? s.customerId));
  const booked = bookings;
  for (const row of rows) {
    const visit = latestIndividualVisit(row.customerId, row.lastVisitAt.toISOString().slice(0, 10), companions, row.alertAfterDays);
    const key = visit ? careAutomationEpisodeKey("inactive", { lastVisitDate: visit }) : null;
    if (key && !handled.has(`${row.customerId}:${key}`) && bound.has(row.customerId) && !stopped.has(row.customerId) && !booked.has(row.customerId)) queue.add(row.customerId);
  }
  return queue;
}

/** 提醒管理的 AI 自動關懷卡：開關、觀察期、今日／近 14 天送出與狀況、停收人數與最近紀錄（含訊息內容）。只讀本店。 */
export async function readCareAutomationPanel(storeId: string, now = new Date()) {
  const today = dayRange(toLocalDateStr(now));
  const [settings, available, presentation, observing, sentToday, stops, logs, statuses, aiWriter] = await Promise.all([
    readCareAutomationSettings(storeId),
    careAutomationFeaturesEnabled(storeId),
    getStoreFeaturePresentation(storeId, FEATURES.CUSTOMER_CARE),
    careAutomationObserving(storeId, now),
    // 畫面顯示「今天已送」只算確定送達的；失敗或結果不明仍占用每日上限（發送時另行計算）。
    prisma.careAutomationLog.count({ where: { storeId, status: "SENT", sentAt: { gte: today.start, lte: today.end } } }),
    prisma.trialCarePreference.findMany({ where: { storeId, careStoppedKinds: { isEmpty: false } }, select: { careStoppedKinds: true } }),
    prisma.careAutomationLog.findMany({ where: { storeId, mode: "AUTO" }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, kind: true, status: true, reason: true, body: true, createdAt: true, customer: { select: { name: true } } } }),
    readCareAutoTracking(storeId, now),
    import("./announcement-insights").then(m => m.announcementInsightsEnabled(storeId)).catch(() => false),
  ]);
  // 每項各自依紀錄計算（與顧客經營、日報同一來源）。
  const counts = statuses.counts;
  return {
    /** 與發送條件同一判斷：總部未開通 LINE 通知或顧客經營時不會發送，畫面不顯示為開啟。 */
    available,
    /** HQ 三態：顧客經營為 HIDDEN 時不顯示此開關。 */
    hidden: presentation === "HIDDEN",
    on: available && settings.inactive.mode === "AUTO",
    /** 門市 AI 已上線：訊息由 AI 撰寫；否則使用固定問候訊息。 */
    aiWriter,
    observing, dailyCap: careAutomationDailyCap(observing), sentToday, counts,
    stopped: stops.filter(row => stoppedCareKinds(row.careStoppedKinds).includes("inactive")).length,
    logs: logs.filter(log => isCareAutomationKind(log.kind)).map(log => ({ id: log.id, kind: log.kind as CareAutomationKind, status: log.status, reason: log.reason, body: log.status === "SENT" ? log.body : null, createdAt: log.createdAt.toISOString(), customerName: log.customer.name })),
  };
}
export type CareAutomationPanel = Awaited<ReturnType<typeof readCareAutomationPanel>>;

/**
 * 目前仍符合的事件（與顧客經營同一套查詢，門市層級）。只支援蒸足試行；其他模組回傳空集合（fail closed）。
 */
export async function currentCareAutomationEpisodes(storeId: string, kinds: readonly CareAutomationKind[]): Promise<Map<string, CareAutomationTarget>> {
  const episodes = new Map<string, CareAutomationTarget>();
  const store = await prisma.store.findUnique({ where: { id: storeId }, select: { industryModule: true } });
  if (store?.industryModule !== "STEAMFOOT") return episodes;
  const scope = { role: "OWNER", storeId };
  if (kinds.includes("cancelled")) {
    const { getCancelledWithoutRebookCustomers } = await import("@/server/queries/customer-care-cancelled");
    for (const row of await getCancelledWithoutRebookCustomers(scope, storeId)) {
      const episodeKey = careAutomationEpisodeKey("cancelled", row);
      if (episodeKey) episodes.set(`cancelled:${row.customerId}`, { customerId: row.customerId, kind: "cancelled", episodeKey });
    }
  }
  if (kinds.includes("inactive")) {
    const { getCustomerCareOverview } = await import("@/server/queries/customer-care");
    const rows = (await getCustomerCareOverview(scope, storeId)).inactiveCustomers;
    const companions = await companionLastVisits(storeId, rows.map(r => r.customerId));
    for (const row of rows) {
      // 同行到店（群組預約中本人的完成紀錄）也是實際到店：以同行到店計仍未超過門檻的不送；較晚的同行到店作為事件起點。
      const visit = latestIndividualVisit(row.customerId, row.lastVisitAt.toISOString().slice(0, 10), companions, row.alertAfterDays);
      if (!visit) continue;
      // 回店關懷（#1729 2026-12-15）：有效套票超過 30 天未到店的熟客，以及套票用完或到期後超過個人週期的熟客（E4）。
      // 同一個事件以最後一次實際到店日識別：到店後才是新事件；方案狀態改變（例如用完）不會讓同一事件再送一次。
      const episodeKey = careAutomationEpisodeKey("inactive", { lastVisitDate: visit });
      if (episodeKey) episodes.set(`inactive:${row.customerId}`, { customerId: row.customerId, kind: "inactive", episodeKey,
        context: { daysSinceLastVisit: visit === row.lastVisitAt.toISOString().slice(0, 10) ? row.daysSinceLastVisit : Math.round((Date.parse(toLocalDateStr()) - Date.parse(visit)) / 86_400_000), usualGapDays: row.usualGapDays, activePlan: row.planState === "active" } });
    }
  }
  return episodes;
}

/**
 * 已有之後的預約：本人名下的預約，或以同行身分連結在別人的群組預約中（尚未到店、未取消）。
 * 已排好回店的顧客不送回店關懷。
 */
export async function upcomingBookedCustomerIds(storeId: string, customerIds: string[]): Promise<Set<string>> {
  if (!customerIds.length) return new Set();
  const upcoming = { storeId, bookingStatus: { in: ["PENDING", "CONFIRMED"] as BookingStatus[] }, bookingDate: { gte: bookingDateToday() } };
  const [own, companions] = await Promise.all([
    prisma.booking.findMany({ where: { ...upcoming, customerId: { in: customerIds } }, select: { customerId: true } }),
    prisma.bookingParticipant.findMany({ where: { storeId, customerId: { in: customerIds }, status: "PENDING", group: { booking: upcoming } }, select: { customerId: true } }),
  ]);
  return new Set([...own, ...companions].flatMap(r => r.customerId ? [r.customerId] : []));
}

/**
 * 同行到店（群組預約拆成個別參與者後，本人的完成紀錄）：顧客經營的「好久不見」只看本人名下的預約，
 * 自動關懷前要補上這些實際到店，避免對最近以同行身分來過的顧客說「好久不見」。回傳每位顧客最近一次同行到店日（YYYY-MM-DD）。
 */
export async function companionLastVisits(storeId: string, customerIds: string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (!customerIds.length) return result;
  const rows = await prisma.$queryRaw<{ customerId: string; last: Date }[]>`
    SELECT p."customerId", MAX(b."bookingDate") AS last FROM "BookingParticipant" p
    JOIN "BookingParticipantGroup" g ON g.id = p."groupId" AND g."storeId" = p."storeId"
    JOIN "Booking" b ON b.id = g."bookingId" AND b."storeId" = g."storeId"
    WHERE p."storeId" = ${storeId} AND p.status = 'COMPLETED' AND p."customerId" = ANY(${customerIds})
    GROUP BY 1`;
  for (const row of rows) result.set(row.customerId, row.last.toISOString().slice(0, 10)); // DB DATE column
  return result;
}

/**
 * 本人與同行到店中較晚的一次；以這次到店計仍未超過該列的門檻（有效套票 30 天；用完或到期的熟客為個人週期）時回傳 null。
 * 門檻沿用顧客經營名單的同一欄位，不另訂天數。
 */
export function latestIndividualVisit(customerId: string, ownLastVisit: string, companions: Map<string, string>, alertAfterDays: number, today = toLocalDateStr()): string | null {
  const companion = companions.get(customerId);
  if (!companion || companion <= ownLastVisit) return ownLastVisit;
  return companion >= addTaiwanDuration(today, -alertAfterDays, "DAY") ? null : companion;
}

type StoreContext = Store;

/**
 * 這位顧客與曾被合併進來的舊顧客紀錄（合併不會搬移 E6 紀錄與停收），一起算進「已處理」「30 天一則」與停收，
 * 避免合併後同一個人再收到同一則關懷。同意只採用目前這筆顧客本人的選擇。
 */
export async function careHistoryCustomerIds(storeId: string, customerIds: string[], database: Pick<typeof prisma, "customer"> = prisma): Promise<Map<string, string>> {
  const canonical = new Map(customerIds.map(id => [id, id]));
  let frontier = [...customerIds];
  for (let depth = 0; depth < 10 && frontier.length; depth++) {
    const merged = await database.customer.findMany({ where: { storeId, mergedIntoCustomerId: { in: frontier } }, select: { id: true, mergedIntoCustomerId: true } });
    frontier = [];
    for (const row of merged) if (!canonical.has(row.id)) { canonical.set(row.id, canonical.get(row.mergedIntoCustomerId!)!); frontier.push(row.id); }
  }
  return canonical; // 每個相關顧客 ID → 目前的顧客 ID
}

async function humanHandling(storeId: string, lineUserId: string): Promise<boolean> {
  return (await import("./digital-butler-fixed-reply-ownership")).conversationHeldByPerson(storeId, lineUserId);
}

/** 近 7 天其他自動通知；有效套票的熟客另看近 30 天的方案提醒（剩餘次數、到期），避免與方案提醒重複關懷。 */
async function recentOtherNotice(storeId: string, customerId: string, now: Date, activePlan: boolean): Promise<{ recent: boolean; planReminder: boolean }> {
  const { getCareNotices } = await import("@/server/queries/customer-care-activity");
  const days = activePlan ? Math.max(CARE_AUTOMATION_RECENT_NOTICE_DAYS, CARE_AUTOMATION_PLAN_REMINDER_DAYS) : CARE_AUTOMATION_RECENT_NOTICE_DAYS;
  const notices = (await getCareNotices(storeId, "steamfoot", [customerId], now, { days })).get(customerId)?.notices ?? [];
  const recentSince = now.getTime() - CARE_AUTOMATION_RECENT_NOTICE_DAYS * DAY;
  return {
    recent: notices.some(n => Date.parse(n.at) >= recentSince),
    planReminder: activePlan && notices.some(n => n.reason === "low" || n.reason === "expiring"),
  };
}

/** 自動關懷需同時開通 LINE 通知與顧客經營；總部關閉任一項即停止發送。 */
async function careAutomationFeaturesEnabled(storeId: string): Promise<boolean> {
  const [line, care] = await Promise.all([hasStoreFeature(storeId, FEATURES.LINE_REMINDER), hasStoreFeature(storeId, FEATURES.CUSTOMER_CARE)]);
  return line && care;
}

/** 一位顧客、一個事件此刻的發送事實（全部重新讀取）。 */
async function readFacts(store: StoreContext, target: CareAutomationTarget, requiredMode: CareAutomationMode, eligible: boolean, now: Date, dailyCap: number) {
  const storeId = store.id;
  const today = toLocalDateStr(now);
  const history = [...(await careHistoryCustomerIds(storeId, [target.customerId])).keys()];
  const [setting, featureEnabled, customer, preference, mergedStops, booked, followUp, handled, recentCare, sentToday, usage] = await Promise.all([
    prisma.careAutomationSetting.findUnique({ where: { storeId_kind: { storeId, kind: target.kind } } }),
    careAutomationFeaturesEnabled(storeId),
    prisma.customer.findFirst({ where: { id: target.customerId, storeId, mergedIntoCustomerId: null, NOT: { user: { is: { status: "SUSPENDED" } } } }, select: { name: true, lineUserId: true } }),
    prisma.trialCarePreference.findUnique({ where: { storeId_customerId: { storeId, customerId: target.customerId } } }),
    prisma.trialCarePreference.count({ where: { storeId, customerId: { in: history.filter(id => id !== target.customerId) }, OR: [{ stoppedAt: { not: null } }, { careStoppedKinds: { has: target.kind } }] } }),
    upcomingBookedCustomerIds(storeId, [target.customerId]).then(ids => ids.size),
    prisma.customerFollowUp.findFirst({ where: { storeId, customerId: target.customerId, careReason: target.kind }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { nextFollowUpDate: true } }),
    prisma.careAutomationLog.findFirst({ where: { storeId, kind: target.kind, customerId: { in: history }, episodeKey: target.episodeKey }, select: { id: true } }),
    prisma.careAutomationLog.count({ where: { storeId, customerId: { in: history }, status: { in: COUNTED_STATUSES }, createdAt: { gte: new Date(now.getTime() - CARE_AUTOMATION_MIN_GAP_DAYS * DAY) } } }),
    prisma.careAutomationLog.count({ where: { storeId, status: { in: COUNTED_STATUSES }, createdAt: { gte: dayRange(today).start, lte: dayRange(today).end } } }),
    prisma.messageLog.count({ where: { storeId, status: "SENT", sentAt: { gte: monthRange(toLocalMonthStr(now)).start, lte: monthRange(toLocalMonthStr(now)).end } } }),
  ]);
  const lineUserId = customer?.lineUserId ?? null;
  const facts: CareAutomationFacts = {
    production: process.env.VERCEL_ENV === "production",
    systemPaused: isSystemLineDeliveryPaused(),
    featureEnabled,
    mode: readCareAutomationMode(setting?.mode),
    requiredMode,
    stillEligible: eligible && !!customer,
    stoppedKind: !!preference?.stoppedAt || stoppedCareKinds(preference?.careStoppedKinds).includes(target.kind) || mergedStops > 0,
    hasLine: !!lineUserId,
    futureBooking: booked > 0,
    followUpDeferred: !!followUp?.nextFollowUpDate && followUp.nextFollowUpDate.toISOString().slice(0, 10) > today,
    humanHandling: lineUserId ? await humanHandling(storeId, lineUserId) : false,
    episodeHandled: !!handled,
    recentCare: recentCare > 0,
    ...await recentOtherNotice(storeId, target.customerId, now, target.context?.activePlan === true).then(n => ({ recentNotice: n.recent, planReminderRecent: n.planReminder })),
    sentToday,
    dailyCap,
    quotaAllowed: checkReminderSendLimit(store, usage).allowed,
    now,
  };
  return { facts, setting, customer, preference, lineUserId, history };
}

export function careAutomationMessages(body: string, kind: CareAutomationKind, token: string): LineMessage[] {
  return [{ type: "flex", altText: CARE_AUTOMATION_KIND_LABELS[kind], contents: {
    type: "bubble",
    body: { type: "box", layout: "vertical", contents: [{ type: "text", text: body, wrap: true, size: "md" }] },
    footer: { type: "box", layout: "vertical", contents: [{ type: "button", style: "link", action: { type: "postback", label: "不再接收此類訊息", data: `care-auto:stop:${token}:${kind}` } }] },
  } }];
}

/** 門市是否仍在觀察期：第一次自動發送起 14 天內（尚未自動發送也算），期間每日上限較低。 */
export async function careAutomationObserving(storeId: string, now: Date, database: Pick<typeof prisma, "careAutomationLog"> = prisma) {
  const first = await database.careAutomationLog.findFirst({ where: { storeId, mode: "AUTO", status: { in: COUNTED_STATUSES } }, orderBy: { createdAt: "asc" }, select: { createdAt: true } });
  return !first || now.getTime() - first.createdAt.getTime() < CARE_AUTOMATION_OBSERVATION_DAYS * DAY;
}

export type Compose = (input: { target: CareAutomationTarget; customerName: string; now: Date }) => Promise<string>;

/** 撰寫端表示本輪時間不足 AI 撰寫、應留到下一輪：不佔名額、不寫紀錄，事件維持待發送。 */
export class CareComposeDeferred extends Error {}
export const CARE_AUTOMATION_DEFERRED = "本輪時間不足 AI 撰寫，下一輪再送";

/**
 * 一位顧客、一個事件的發送（自動關懷共用）：完整檢查 → 重新確認仍符合 → 撰寫訊息 → 門市鎖內重算上限並佔位 →
 * 發送前最後確認 → 發送 → 紀錄。檢查不通過時不寫紀錄（之後顧客同意或狀態改變仍可關懷）；佔位後任何狀況都不自動重送。
 */
/** @internal 自動關懷的單筆發送；正式只由 runCareAutomation 呼叫（測試直接呼叫以逐條驗證防護）。 */
export async function deliverCareAutomation(store: StoreContext, target: CareAutomationTarget, options: { clock: () => Date; dailyCap: number; compose: Compose; mode: CareAutomationMode }): Promise<CareAutomationOutcome> {
  const { clock, dailyCap, compose, mode } = options;
  const storeId = store.id;
  const now = clock();
  const skip = (reason: string, stop = false): CareAutomationOutcome => ({ customerId: target.customerId, kind: target.kind, status: "SKIPPED", reason, ...(stop ? { stop } : {}) });
  let state;
  try {
    state = await readFacts(store, target, mode, true, now, dailyCap);
    const first = careAutomationSkipReason(state.facts);
    if (first) return skip(first, careAutomationStoreBlocked(state.facts));
    // 名單是本輪開始時算的：送出前重新確認仍符合（例如剛買了新套票、剛到店）。
    const current = (await currentCareAutomationEpisodes(storeId, [target.kind])).get(`${target.kind}:${target.customerId}`);
    if (current?.episodeKey !== target.episodeKey) return skip("顧客狀態已變更，不再符合");
  } catch {
    return skip("無法確認顧客狀態，未發送");
  }
  // 預設接收的會員可能還沒有偏好紀錄：與體驗後關懷相同，先建立（只有停收按鈕用的 token，不寫入同意）。
  let preference = state.preference;
  try {
    preference ??= await prisma.trialCarePreference.upsert({ where: { storeId_customerId: { storeId, customerId: target.customerId } }, create: { storeId, customerId: target.customerId, token: randomBytes(24).toString("hex") }, update: {} });
  } catch {
    return skip("無法確認顧客狀態，未發送");
  }
  const settingUpdatedAt = state.setting!.updatedAt.getTime();
  let body: string;
  try { body = await compose({ target, customerName: state.customer!.name, now }); }
  catch (error) {
    if (error instanceof CareComposeDeferred) return skip(CARE_AUTOMATION_DEFERRED, true);
    recordCareFallback("WRITER_EXCEPTION"); body = renderCareAutomationBody(careAutomationBody(target.kind, null), state.customer!.name, store.name);
  }
  // 每日上限與 30 天一則要在同一把門市鎖內重新計算後才佔位，避免同時送出的人搶到同一個名額。
  let logId: string;
  try {
    const claim = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`care-automation:${storeId}`}, 0))`;
      const today = dayRange(toLocalDateStr(now));
      const [sentToday, recent] = await Promise.all([
        tx.careAutomationLog.count({ where: { storeId, status: { in: COUNTED_STATUSES }, createdAt: { gte: today.start, lte: today.end } } }),
        tx.careAutomationLog.count({ where: { storeId, customerId: { in: state.history }, status: { in: COUNTED_STATUSES }, createdAt: { gte: new Date(now.getTime() - CARE_AUTOMATION_MIN_GAP_DAYS * DAY) } } }),
      ]);
      if (sentToday >= dailyCap) return { id: null, reason: `今日已達每店上限 ${dailyCap} 則`, stop: true };
      if (recent > 0) return { id: null, reason: `${CARE_AUTOMATION_MIN_GAP_DAYS} 天內已關懷過`, stop: false };
      const log = await tx.careAutomationLog.create({ data: { storeId, customerId: target.customerId, module: store.industryModule, kind: target.kind, episodeKey: target.episodeKey, mode, status: "SENDING", body, actorUserId: null } });
      return { id: log.id, reason: null, stop: false };
    });
    if (!claim.id) return skip(claim.reason!, claim.stop);
    logId = claim.id;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return skip("這次事件已處理過");
    throw error;
  }
  // 紀錄已先寫入；之後任何狀況都不會自動重送同一事件。
  try {
    const [latestSetting, latestPreference] = await Promise.all([
      prisma.careAutomationSetting.findUnique({ where: { storeId_kind: { storeId, kind: target.kind } } }),
      prisma.trialCarePreference.findUnique({ where: { id: preference.id } }),
    ]);
    let late: string | null = null;
    if (!withinCareAutomationHours(clock())) late = "已超過發送時段，未發送";
    else if (readCareAutomationMode(latestSetting?.mode) !== mode || latestSetting?.updatedAt.getTime() !== settingUpdatedAt) late = "店家已關閉或修改設定";
    else if (latestPreference?.stoppedAt || stoppedCareKinds(latestPreference?.careStoppedKinds).includes(target.kind)) late = "顧客已停收";
    else late = careRecipientSkipReason(await probeStoreLineRecipient(storeId, state.lineUserId!));
    if (!late) {
      const fresh = await prisma.customer.findFirst({ where: { id: target.customerId, storeId, mergedIntoCustomerId: null }, select: { lineUserId: true } });
      const booked = (await upcomingBookedCustomerIds(storeId, [target.customerId])).size;
      if (fresh?.lineUserId !== state.lineUserId || booked > 0) late = "發送前顧客狀態已變更";
      else if (await humanHandling(storeId, state.lineUserId!)) late = "真人客服處理中";
    }
    if (late) {
      await prisma.careAutomationLog.update({ where: { id: logId }, data: { status: "SKIPPED", reason: late } });
      return skip(late, late === "已超過發送時段，未發送" || late === "店家已關閉或修改設定");
    }
    const messages = careAutomationMessages(body, target.kind, preference.token);
    const delivery = await pushMessage(storeId, state.lineUserId!, messages, randomUUID(), now);
    const notAttempted = !delivery.success && delivery.deliveryAttempted === false;
    const failReason = notAttempted ? "未發送（LINE 發送已暫停或被擋下）；不自動重送" : "LINE 發送失敗；不自動重送，請改用人工聯絡";
    await prisma.$transaction([
      prisma.careAutomationLog.update({ where: { id: logId }, data: delivery.success ? { status: "SENT", sentAt: now, reason: null } : { status: notAttempted ? "SKIPPED" : "FAILED", reason: failReason } }),
      prisma.messageLog.create({ data: { storeId, customerId: target.customerId, channel: "LINE", lineRoute: "STORE", status: delivery.success ? "SENT" : "FAILED", renderedBody: `[${CARE_AUTOMATION_KIND_LABELS[target.kind]}]\n${body}`, sentAt: delivery.success ? now : null, errorMessage: delivery.success ? null : `${CARE_AUTOMATION_KIND_LABELS[target.kind]}發送失敗${delivery.error ? `：${delivery.error}` : ""}` } }),
    ]);
    // E7：送達後保存原文，顧客回覆或引用時數位管家可取得內容。
    await rememberDeliveredNoticeQuotes({ storeId, lineUserId: state.lineUserId!, messages, result: delivery }).catch(() => 0);
    return { customerId: target.customerId, kind: target.kind, status: delivery.success ? "SENT" : notAttempted ? "SKIPPED" : "FAILED", reason: delivery.success ? null : failReason };
  } catch {
    await prisma.careAutomationLog.update({ where: { id: logId }, data: { status: "FAILED", reason: "發送結果不明，為避免重複不自動補發" } }).catch(() => undefined);
    return { customerId: target.customerId, kind: target.kind, status: "FAILED", reason: "發送結果不明，為避免重複不自動補發" };
  }
}

/**
 * E6-AI 自動關懷（由體驗後關懷的排程每 5 分鐘接著執行，不新增排程）。只在正式環境、台灣時間 10:00～20:00，
 * 對已開啟的蒸足門市逐位處理；每店每日上限（觀察期 5、之後 10）。AI 可用時由 AI 撰寫，否則用固定模板。
 * deadline 是本輪須全部完成的時間：剩餘時間不足送出一位就不再開始，不足 AI 撰寫加送出時改用模板（careAutomationTimePlan）。
 */
export async function runCareAutomation(input: { clock?: () => Date; deadline?: number; storeIds?: string[]; writer?: { available: (storeId: string) => Promise<boolean>; write: (facts: CareWriterFacts) => Promise<string | null> } } = {}) {
  const clock = input.clock ?? (() => new Date());
  const deadline = input.deadline ?? Date.now() + 50_000;
  const result = { sent: 0, skipped: 0, failed: 0, ai: 0, template: 0, deferred: 0 };
  if (process.env.VERCEL_ENV !== "production" || isSystemLineDeliveryPaused()) return { ...result, blocked: true };
  if (!withinCareAutomationHours(clock())) return result;
  const writer = input.writer ?? { available: (storeId: string) => careWriterAvailable(storeId), write: (facts: CareWriterFacts) => writeCareMessage(facts) };
  const settings = await prisma.careAutomationSetting.findMany({
    where: { mode: "AUTO", kind: { in: [...CARE_AUTOMATION_AUTO_KINDS] }, ...(input.storeIds ? { storeId: { in: input.storeIds } } : {}),
      store: { operatingStatus: "ACTIVE", isDemo: false, industryModule: "STEAMFOOT" } },
    include: { store: true }, orderBy: { storeId: "asc" },
  });
  const byStore = new Map<string, { store: Store; kinds: CareAutomationKind[] }>();
  for (const row of settings) if (isCareAutomationKind(row.kind)) {
    const entry = byStore.get(row.storeId) ?? { store: row.store, kinds: [] };
    entry.kinds.push(row.kind);
    byStore.set(row.storeId, entry);
  }
  // 公平排序：今日已送較少的門市先處理（相同時依 storeId），時間不足時被延後的門市下一輪優先。
  const todayRange = dayRange(toLocalDateStr(clock()));
  const sentToday = new Map((await prisma.careAutomationLog.groupBy({ by: ["storeId"], where: { storeId: { in: [...byStore.keys()] }, status: { in: COUNTED_STATUSES }, createdAt: { gte: todayRange.start, lte: todayRange.end } }, _count: { _all: true } }))
    .map(row => [row.storeId, row._count._all]));
  const stores = [...byStore.values()].sort((a, b) => (sentToday.get(a.store.id) ?? 0) - (sentToday.get(b.store.id) ?? 0) || a.store.id.localeCompare(b.store.id));
  let deferred = false;
  for (const { store, kinds } of stores) {
    if (deferred || !careAutomationTimePlan(deadline - Date.now()).start) break;
    try {
      if (!await careAutomationFeaturesEnabled(store.id)) continue;
      const now = clock();
      const dailyCap = careAutomationDailyCap(await careAutomationObserving(store.id, now));
      const today = dayRange(toLocalDateStr(now));
      if (await prisma.careAutomationLog.count({ where: { storeId: store.id, status: { in: COUNTED_STATUSES }, createdAt: { gte: today.start, lte: today.end } } }) >= dailyCap) continue;
      const episodes = [...(await currentCareAutomationEpisodes(store.id, kinds)).values()];
      if (!episodes.length) continue;
      // 先排除已處理過的事件（不寫紀錄），其餘每位再完整檢查（含停收）。
      const ids = [...new Set(episodes.map(e => e.customerId))];
      const handled = await prisma.careAutomationLog.findMany({ where: { storeId: store.id, customerId: { in: ids } }, select: { customerId: true, kind: true, episodeKey: true } });
      const done = new Set(handled.map(l => `${l.kind}:${l.customerId}:${l.episodeKey}`));
      const candidates = episodes.filter(e => !done.has(`${e.kind}:${e.customerId}:${e.episodeKey}`));
      if (!candidates.length) continue;
      const compose: Compose = async ({ target, customerName, now }) => {
        // 每則都重新確認 AI 可用與門市今日 AI 費用（不沿用整批開始時的結果）。
        const enoughTime = careAutomationTimePlan(deadline - Date.now()).ai;
        const available = await writer.available(store.id).catch(() => null);
        // AI 可用但本輪時間不足：留到下一輪由 AI 撰寫；只有發送時段最後 30 分鐘才改用固定模板。
        if (available && !enoughTime && !careAutomationFinalStretch(now)) throw new CareComposeDeferred();
        const aiReady = enoughTime && available;
        if (!aiReady) recordCareFallback(!enoughTime ? "DEADLINE" :
          available === null ? "AVAILABILITY_CHECK_FAILED" : "AI_UNAVAILABLE");
        const written = aiReady ? await writer.write({ storeId: store.id, kind: target.kind, customerName, storeName: store.name, today: toLocalDateStr(now),
          daysSinceLastVisit: target.context?.daysSinceLastVisit ?? null, usualGapDays: target.context?.usualGapDays ?? null }).catch(() => { recordCareFallback("WRITER_EXCEPTION"); return null; }) : null;
        if (written) { result.ai++; return written; }
        result.template++;
        return renderCareAutomationBody(careAutomationBody(target.kind, null), customerName, store.name);
      };
      for (const target of candidates) {
        if (!careAutomationTimePlan(deadline - Date.now()).start) break;
        const outcome = await deliverCareAutomation(store, target, { clock, dailyCap, compose, mode: "AUTO" });
        if (outcome.reason === CARE_AUTOMATION_DEFERRED) { result.deferred++; deferred = true; break; }
        if (outcome.status === "SENT") result.sent++; else if (outcome.status === "FAILED") result.failed++; else result.skipped++;
        if (outcome.stop) break; // 門市層級的原因（上限、時段、關閉、額度）：本輪不再處理這家店

      }
    } catch (error) {
      result.failed++;
      console.error(JSON.stringify({ event: "care_automation_store_failed", storeId: store.id, error: error instanceof Error ? error.name : "UnknownError" }));
    }
  }
  return result;
}

/** 顧客本人在會員專區同意或取消同意接收回店關懷。 */
export async function readCareConsent(storeId: string, customerId: string) {
  const preference = await prisma.trialCarePreference.findUnique({ where: { storeId_customerId: { storeId, customerId } }, select: { careConsentAt: true, careStoppedKinds: true } });
  return { consented: !!preference?.careConsentAt, stoppedKinds: stoppedCareKinds(preference?.careStoppedKinds) };
}

/**
 * 會員專區「關懷訊息」開關（體驗後關懷＋AI 回店關懷共用一個開關）。
 * on＝實際會收到：AI 回店關懷（門市已開啟、未停收、合併舊紀錄未停收）或體驗後關懷（未停收、還有待送的啟用階段）任一種。
 * 兩者都沿用「會員預設接收、可隨時停收」（AI 是店長的代理人，用途同店長手動關懷）；不補寫、不推定同意紀錄。
 */
export type MemberCareMessageView = { show: boolean; on: boolean };

type MemberCarePreference = { careConsentAt: Date | null; stoppedAt: Date | null; careStoppedKinds: string[] };
function memberCareRefused(preference: MemberCarePreference | null) {
  return !!preference?.stoppedAt || stoppedCareKinds(preference?.careStoppedKinds).includes("inactive");
}

/** 合併進來的舊顧客紀錄上的停收（與送出前檢查同一規則）：體驗關懷停收或回店關懷停收都算本人已拒絕。 */
async function mergedCareStopCount(storeId: string, customerId: string, database: Pick<typeof prisma, "customer" | "trialCarePreference"> = prisma): Promise<number> {
  const others = [...(await careHistoryCustomerIds(storeId, [customerId], database)).keys()].filter(id => id !== customerId);
  if (!others.length) return 0;
  return database.trialCarePreference.count({ where: { storeId, customerId: { in: others }, OR: [{ stoppedAt: { not: null } }, { careStoppedKinds: { has: "inactive" } }] } });
}

/** 本店 AI 回店關懷正在運作（與發送端同一條件：門市開啟、總部開通 LINE 通知與顧客經營）。 */
async function returnCareActive(storeId: string): Promise<boolean> {
  const auto = await prisma.careAutomationSetting.count({ where: { storeId, mode: "AUTO", kind: { in: [...CARE_AUTOMATION_AUTO_KINDS] } } });
  return auto > 0 && await careAutomationFeaturesEnabled(storeId);
}

/** 本店目前有在發送的關懷（體驗後關懷或 AI 回店關懷）；與各自的發送條件同一判斷。 */
async function storeCareMessagesActive(storeId: string): Promise<boolean> {
  const [trial, auto, line] = await Promise.all([
    prisma.trialCareSetting.findUnique({ where: { storeId }, select: { enabled: true, activatedAt: true } }),
    prisma.careAutomationSetting.count({ where: { storeId, mode: "AUTO", kind: { in: [...CARE_AUTOMATION_AUTO_KINDS] } } }),
    hasStoreFeature(storeId, FEATURES.LINE_REMINDER),
  ]);
  if (!line) return false;
  if (trial?.enabled && trial.activatedAt) return true;
  return auto > 0 && await hasStoreFeature(storeId, FEATURES.CUSTOMER_CARE);
}

/**
 * 本人體驗後關懷還有尚未處理的階段（與體驗後關懷發送的候選條件一致：本店已啟用、體驗完成於啟用後、尚未購課）。
 * 用來讓開關只在「確實會收到」時顯示開啟；不改變任何發送條件。
 */
async function trialCareAhead(storeId: string, customerId: string): Promise<boolean> {
  const [setting, line] = await Promise.all([
    prisma.trialCareSetting.findUnique({ where: { storeId }, select: { enabled: true, activatedAt: true, rules: true } }),
    hasStoreFeature(storeId, FEATURES.LINE_REMINDER),
  ]);
  if (!line || !setting?.enabled || !setting.activatedAt) return false;
  let enabledStages: number[];
  try { enabledStages = readTrialCareRules(setting.rules).flatMap((rule, stage) => rule.enabled ? [stage] : []); } catch { return false; } // 規則無效時發送端同樣不會送出
  if (!enabledStages.length) return false;
  const [trial, customer, wallets, purchases, logs] = await Promise.all([
    prisma.booking.count({ where: { storeId, customerId, bookingType: "FIRST_TRIAL", bookingStatus: "COMPLETED", trialCareCompletedAt: { gte: setting.activatedAt } } }),
    prisma.customer.findFirst({ where: { id: customerId, storeId }, select: { convertedAt: true } }),
    prisma.customerPlanWallet.count({ where: { storeId, customerId, plan: { category: "PACKAGE" } } }),
    prisma.transaction.count({ where: { storeId, customerId, transactionType: "PACKAGE_PURCHASE", status: { in: ["SUCCESS", "REFUNDED"] }, paymentStatus: { in: ["SUCCESS", "CONFIRMED"] } } }),
    prisma.trialCareLog.findMany({ where: { storeId, customerId }, select: { stage: true } }),
  ]);
  if (!trial) return false;
  // 與 trialCareSkipReason 一致：購課只排除第 2 階段以後，第 1 則問候照常送出；逐一比對尚未處理的啟用階段。
  const purchased = !!customer?.convertedAt || wallets + purchases > 0;
  const handled = new Set(logs.map(log => log.stage));
  return enabledStages.some(stage => !handled.has(stage) && (stage === 0 || !purchased));
}

/**
 * 開關顯示與實際發送一致：兩種關懷各自依發送端的條件判斷，任一種仍會送達即為開啟。
 * stoppedAt 兩種發送端都視為停收；體驗後關懷只看 stoppedAt；AI 回店關懷另需門市已開啟、未停收回店關懷，且合併進來的舊紀錄也沒有停收。
 */
async function memberCareReceives(storeId: string, customerId: string, preference: MemberCarePreference | null, mergedStops: number): Promise<boolean> {
  // 體驗關懷停收（stoppedAt）在 AI 回店關懷發送端同樣視為停收：兩種都不會送。
  if (preference?.stoppedAt) return false;
  if (!stoppedCareKinds(preference?.careStoppedKinds).includes("inactive") && mergedStops === 0 && await returnCareActive(storeId)) return true;
  return trialCareAhead(storeId, customerId);
}

/**
 * 會員專區（網頁「我的資料」與 LINE「我的」共用）：「關懷訊息」開關是否顯示、目前是否開啟。
 * 蒸足門市有在發送關懷時顯示；本人曾同意或停收過時一律顯示，方便自行管理。
 */
export async function readMemberCareConsentView(storeId: string, customerId: string): Promise<MemberCareMessageView> {
  const store = await prisma.store.findUnique({ where: { id: storeId }, select: { industryModule: true } });
  if (store?.industryModule !== "STEAMFOOT") return { show: false, on: false };
  const customer = await prisma.customer.findFirst({ where: { id: customerId, storeId }, select: { id: true } });
  if (!customer) return { show: false, on: false };
  const [preference, mergedStops] = await Promise.all([
    prisma.trialCarePreference.findUnique({ where: { storeId_customerId: { storeId, customerId } }, select: { careConsentAt: true, stoppedAt: true, careStoppedKinds: true } }),
    mergedCareStopCount(storeId, customerId),
  ]);
  const refused = memberCareRefused(preference) || mergedStops > 0;
  const on = await memberCareReceives(storeId, customerId, preference, mergedStops);
  if (preference?.careConsentAt || refused) return { show: true, on };
  return await storeCareMessagesActive(storeId) ? { show: true, on } : { show: false, on: false };
}

/**
 * 顧客本人切換「關懷訊息」（即時儲存），同時管理體驗後關懷與 AI 回店關懷。
 * 關閉＝停收兩者並取消同意；已有的停收時間不覆寫。開啟＝本人恢復兩者並記錄同意（與 LINE「恢復接收」按鈕同一效果）。
 * 合併進來的舊紀錄上有停收時不在這裡恢復（不改寫其他紀錄），回傳 blocked 讓畫面說明。
 * 在同一筆紀錄的鎖內讀寫（交易內只用 tx），並更新事件時間，與 LINE 停收／恢復按鈕依時間先後一致。只寫本店、本人。
 */
export async function setMemberCareMessage(storeId: string, customerId: string, on: boolean, now = new Date()): Promise<{ on: boolean; blocked: boolean }> {
  const result = await prisma.$transaction(async (tx) => {
    const preference = await tx.trialCarePreference.upsert({
      where: { storeId_customerId: { storeId, customerId } },
      create: { storeId, customerId, token: randomBytes(24).toString("hex") },
      update: {},
      select: { id: true },
    });
    const [row] = await tx.$queryRaw<{ careConsentAt: Date | null; stoppedAt: Date | null; lastEventAt: Date | null; careStoppedKinds: string[]; careKindEventAt: unknown }[]>`
      SELECT "careConsentAt", "stoppedAt", "lastEventAt", "careStoppedKinds", "careKindEventAt" FROM "TrialCarePreference" WHERE id = ${preference.id} FOR UPDATE`;
    const mergedStops = await mergedCareStopCount(storeId, customerId, tx);
    if (on && mergedStops > 0) return { blocked: true as const };
    const kinds = new Set(stoppedCareKinds(row?.careStoppedKinds));
    const times = row?.careKindEventAt && typeof row.careKindEventAt === "object" && !Array.isArray(row.careKindEventAt) ? { ...(row.careKindEventAt as Record<string, unknown>) } : {};
    // 與 LINE 停收／恢復按鈕同一事件時間規則：鎖內比對，只套用比已存事件更新的部分，較舊的請求不會蓋掉較新的停收。
    const trialNewer = !row?.lastEventAt || row.lastEventAt.getTime() < now.getTime();
    const kindAt = typeof times.inactive === "string" ? Date.parse(times.inactive) : NaN;
    const kindNewer = !Number.isFinite(kindAt) || kindAt < now.getTime();
    const data: Prisma.TrialCarePreferenceUpdateInput = {};
    if (trialNewer) Object.assign(data, { stoppedAt: on ? null : row?.stoppedAt ?? now, lastEventAt: now });
    if (kindNewer) {
      if (on) kinds.delete("inactive"); else kinds.add("inactive");
      times.inactive = now.toISOString();
      Object.assign(data, { careConsentAt: on ? row?.careConsentAt ?? now : null, careStoppedKinds: [...kinds], careKindEventAt: times as Prisma.InputJsonObject });
    }
    const updated = await tx.trialCarePreference.update({ where: { id: preference.id }, data, select: { careConsentAt: true, stoppedAt: true, careStoppedKinds: true } });
    return { blocked: false as const, updated, mergedStops };
  });
  if (result.blocked) return { on: false, blocked: true };
  // 交易結束後才讀其他資料（交易內只用 tx），回傳與畫面同一判斷的實際狀態。
  return { on: await memberCareReceives(storeId, customerId, result.updated, result.mergedStops), blocked: false };
}

/** LINE 按鈕：依類型停收或恢復。只認本店、本人的權杖；停收立即生效，不影響預約通知。 */
/**
 * 依通知內的 token 找到偏好紀錄；顧客之後被合併時，沿合併鏈找到目前的顧客並核對 LINE 身分。
 * 停收記在原紀錄上，送出前的檢查會一併計入合併進來的舊紀錄。
 */
async function careTokenPreferenceForLineUser(storeId: string, token: string, lineUserId: string): Promise<{ id: string } | null> {
  const preference = await prisma.trialCarePreference.findFirst({ where: { token, storeId }, select: { id: true, customerId: true } });
  if (!preference) return null;
  let customerId = preference.customerId;
  for (let depth = 0; depth <= 10; depth++) {
    const customer = await prisma.customer.findFirst({ where: { id: customerId, storeId }, select: { lineUserId: true, mergedIntoCustomerId: true } });
    if (!customer) return null;
    if (!customer.mergedIntoCustomerId) return customer.lineUserId === lineUserId ? { id: preference.id } : null;
    customerId = customer.mergedIntoCustomerId;
  }
  return null;
}

export async function handleCareAutomationPostback(storeId: string, lineUserId: string, data: string, timestamp: number): Promise<LineMessage[] | null> {
  const parts = data.split(":");
  if (parts.length !== 4 || parts[0] !== "care-auto" || (parts[1] !== "stop" && parts[1] !== "resume") || !/^[a-f0-9]{48}$/.test(parts[2]) || !isCareAutomationKind(parts[3]) || !Number.isFinite(timestamp)) return null;
  const [, action, token, kind] = parts as [string, "stop" | "resume", string, CareAutomationKind];
  const preference = await careTokenPreferenceForLineUser(storeId, token, lineUserId);
  if (!preference) return [{ type: "text", text: "無法確認此通知的接收身分，請聯繫店家協助。" }];
  const eventAt = new Date(timestamp).toISOString();
  // 每個類型各自判斷先後（不用體驗關懷共用的 lastEventAt）：較舊的事件不覆蓋同類型較新的選擇，也不影響其他類型。
  const stopped = await prisma.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<{ careStoppedKinds: string[]; careKindEventAt: unknown }[]>`
      SELECT "careStoppedKinds", "careKindEventAt" FROM "TrialCarePreference" WHERE id = ${preference.id} FOR UPDATE`;
    const times = row?.careKindEventAt && typeof row.careKindEventAt === "object" && !Array.isArray(row.careKindEventAt) ? { ...(row.careKindEventAt as Record<string, unknown>) } : {};
    const kinds = new Set(stoppedCareKinds(row?.careStoppedKinds));
    const last = typeof times[kind] === "string" ? (times[kind] as string) : null;
    if (!last || last < eventAt) {
      if (action === "stop") kinds.add(kind); else kinds.delete(kind);
      times[kind] = eventAt;
      await tx.trialCarePreference.update({ where: { id: preference.id }, data: { careStoppedKinds: [...kinds], careKindEventAt: times as Prisma.InputJsonObject } });
    }
    return kinds.has(kind);
  });
  const label = CARE_AUTOMATION_KIND_LABELS[kind];
  if (!stopped) return [{ type: "text", text: `已恢復接收本店的${label}。預約通知不受影響。` }];
  return [{ type: "flex", altText: `已停止${label}`, contents: { type: "bubble",
    body: { type: "box", layout: "vertical", contents: [{ type: "text", wrap: true, text: `已停止本店的${label}，預約通知不受影響。` }] },
    footer: { type: "box", layout: "vertical", contents: [{ type: "button", style: "link", action: { type: "postback", label: "恢復接收", data: `care-auto:resume:${token}:${kind}` } }] } } }];
}
