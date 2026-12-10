import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { Prisma, type Store } from "@prisma/client";
import { prisma } from "@/lib/db";
import { bookingDateToday, dayRange, monthRange, toLocalDateStr, toLocalMonthStr } from "@/lib/date-utils";
import { FEATURES } from "@/lib/feature-flags";
import { hasStoreFeature } from "@/lib/feature-gate";
import { pushMessage, probeStoreLineRecipient, type LineMessage } from "@/lib/line";
import { isSystemLineDeliveryPaused } from "@/lib/line-delivery-pause";
import { checkReminderSendLimit } from "@/lib/usage-gate";
import {
  CARE_AUTOMATION_DAILY_STORE_CAP,
  CARE_AUTOMATION_KIND_LABELS,
  CARE_AUTOMATION_MIN_GAP_DAYS,
  CARE_AUTOMATION_RECENT_NOTICE_DAYS,
  careAutomationBody,
  careAutomationEpisodeKey,
  careAutomationSkipReason,
  isCareAutomationKind,
  readCareAutomationMode,
  renderCareAutomationBody,
  stoppedCareKinds,
  withinCareAutomationHours,
  type CareAutomationFacts,
  type CareAutomationKind,
  type CareAutomationMode,
} from "@/lib/care-automation";
import { rememberDeliveredNoticeQuotes } from "./care-notice-quotes";

/**
 * E6 自主顧客關懷：人工確認送出（E6-B）。自動關懷（E6-C）本階段不啟用，也不新增排程。
 *
 * 安全原則（沿用體驗後關懷 runTrialCare 的作法）：
 * - 只在正式環境送出；系統停發、HQ 未開通 LINE 通知、店家關閉時都不送。
 * - 每位顧客、每次送出前都重新讀取：是否仍符合、同意、停收、預約、追蹤日、真人客服、30 天內是否關懷過、
 *   近 7 天其他自動通知、今日上限、時段、額度、本店 LINE 綁定。任何讀取失敗都當作不可送。
 * - 先寫入 SENDING 紀錄（同一事件唯一）才呼叫 LINE；送出失敗或結果不明標為 FAILED，不自動重送。
 */

export type CareAutomationTarget = { customerId: string; kind: CareAutomationKind; episodeKey: string };
export type CareAutomationOutcome = { customerId: string; kind: CareAutomationKind; status: "SENT" | "SKIPPED" | "FAILED"; reason: string | null };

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

/** 提醒管理的回店關懷卡：設定、試行進度（人工確認送出則數、停收人數）與最近紀錄。只讀本店。 */
export async function readCareAutomationPanel(storeId: string) {
  const [settings, sent, stops, logs] = await Promise.all([
    readCareAutomationSettings(storeId),
    prisma.careAutomationLog.groupBy({ by: ["kind"], where: { storeId, status: "SENT", mode: "CONFIRM" }, _count: { _all: true } }),
    prisma.trialCarePreference.findMany({ where: { storeId, careStoppedKinds: { isEmpty: false } }, select: { careStoppedKinds: true } }),
    prisma.careAutomationLog.findMany({ where: { storeId }, orderBy: { createdAt: "desc" }, take: 30, select: { id: true, kind: true, status: true, reason: true, createdAt: true, customer: { select: { name: true } } } }),
  ]);
  const kinds = (["cancelled", "inactive"] as const).map(kind => ({
    kind, mode: settings[kind].mode, body: settings[kind].body,
    sent: sent.find(row => row.kind === kind)?._count._all ?? 0,
    stopped: stops.filter(row => stoppedCareKinds(row.careStoppedKinds).includes(kind)).length,
  }));
  return { kinds, logs: logs.filter(log => isCareAutomationKind(log.kind)).map(log => ({ id: log.id, kind: log.kind as CareAutomationKind, status: log.status, reason: log.reason, createdAt: log.createdAt.toISOString(), customerName: log.customer.name })) };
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
    for (const row of (await getCustomerCareOverview(scope, storeId)).inactiveCustomers) {
      // 回店關懷只涵蓋 E4：套票用完或到期的熟客；仍有有效方案者由既有方案提醒負責。
      if (row.planState === "active") continue;
      const episodeKey = careAutomationEpisodeKey("inactive", { lastVisitDate: row.lastVisitAt.toISOString().slice(0, 10) });
      if (episodeKey) episodes.set(`inactive:${row.customerId}`, { customerId: row.customerId, kind: "inactive", episodeKey });
    }
  }
  return episodes;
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
  try {
    const { fixedReplyOwnershipSnapshot } = await import("./digital-butler-fixed-reply-ownership");
    return (await fixedReplyOwnershipSnapshot(storeId, lineUserId)).held;
  } catch {
    return true; // 無法確認是否有人在處理時，不送。
  }
}

async function recentOtherNotice(storeId: string, customerId: string, now: Date): Promise<boolean> {
  const { getCareNotices } = await import("@/server/queries/customer-care-activity");
  const notices = await getCareNotices(storeId, "steamfoot", [customerId], now, { days: CARE_AUTOMATION_RECENT_NOTICE_DAYS });
  return (notices.get(customerId)?.notices.length ?? 0) > 0;
}

/** 一位顧客、一個事件此刻的發送事實（全部重新讀取）。 */
async function readFacts(store: StoreContext, target: CareAutomationTarget, requiredMode: CareAutomationMode, eligible: boolean, now: Date) {
  const storeId = store.id;
  const today = toLocalDateStr(now);
  const history = [...(await careHistoryCustomerIds(storeId, [target.customerId])).keys()];
  const [setting, featureEnabled, customer, preference, mergedStops, booked, followUp, handled, recentCare, sentToday, usage] = await Promise.all([
    prisma.careAutomationSetting.findUnique({ where: { storeId_kind: { storeId, kind: target.kind } } }),
    hasStoreFeature(storeId, FEATURES.LINE_REMINDER),
    prisma.customer.findFirst({ where: { id: target.customerId, storeId, mergedIntoCustomerId: null, NOT: { user: { is: { status: "SUSPENDED" } } } }, select: { name: true, lineUserId: true } }),
    prisma.trialCarePreference.findUnique({ where: { storeId_customerId: { storeId, customerId: target.customerId } } }),
    prisma.trialCarePreference.count({ where: { storeId, customerId: { in: history.filter(id => id !== target.customerId) }, OR: [{ stoppedAt: { not: null } }, { careStoppedKinds: { has: target.kind } }] } }),
    prisma.booking.count({ where: { storeId, customerId: target.customerId, bookingStatus: { in: ["PENDING", "CONFIRMED"] }, bookingDate: { gte: bookingDateToday() } } }),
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
    consented: !!preference?.careConsentAt,
    stoppedKind: !!preference?.stoppedAt || stoppedCareKinds(preference?.careStoppedKinds).includes(target.kind) || mergedStops > 0,
    hasLine: !!lineUserId,
    futureBooking: booked > 0,
    followUpDeferred: !!followUp?.nextFollowUpDate && followUp.nextFollowUpDate.toISOString().slice(0, 10) > today,
    humanHandling: lineUserId ? await humanHandling(storeId, lineUserId) : false,
    episodeHandled: !!handled,
    recentCare: recentCare > 0,
    recentNotice: await recentOtherNotice(storeId, target.customerId, now),
    sentToday,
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

/** 顧客經營列上的「待確認」預覽：只讀，不發送、不寫入。 */
export type CareAutomationOffer = { kind: CareAutomationKind; episodeKey: string; preview: string; blocked: string | null };

export async function listCareAutomationOffers(storeId: string, now = new Date()): Promise<Map<string, CareAutomationOffer>> {
  const offers = new Map<string, CareAutomationOffer>();
  const settings = await readCareAutomationSettings(storeId);
  const kinds = (["cancelled", "inactive"] as const).filter(kind => settings[kind].mode === "CONFIRM");
  if (!kinds.length || !await hasStoreFeature(storeId, FEATURES.LINE_REMINDER)) return offers;
  const store = await prisma.store.findUnique({ where: { id: storeId }, select: { name: true } });
  if (!store) return offers;
  const episodes = [...(await currentCareAutomationEpisodes(storeId, kinds)).values()];
  if (!episodes.length) return offers;
  const ids = [...new Set(episodes.map(e => e.customerId))];
  const canonical = await careHistoryCustomerIds(storeId, ids);
  const related = [...canonical.keys()];
  const [customers, preferences, logs, recent] = await Promise.all([
    prisma.customer.findMany({ where: { storeId, id: { in: ids } }, select: { id: true, name: true, lineUserId: true } }),
    prisma.trialCarePreference.findMany({ where: { storeId, customerId: { in: related } }, select: { customerId: true, careConsentAt: true, careStoppedKinds: true, stoppedAt: true } }),
    prisma.careAutomationLog.findMany({ where: { storeId, customerId: { in: related } }, select: { customerId: true, kind: true, episodeKey: true } }),
    prisma.careAutomationLog.findMany({ where: { storeId, customerId: { in: related }, status: { in: COUNTED_STATUSES }, createdAt: { gte: new Date(now.getTime() - CARE_AUTOMATION_MIN_GAP_DAYS * DAY) } }, select: { customerId: true } }),
  ]);
  const customerBy = new Map(customers.map(c => [c.id, c]));
  const preferenceBy = new Map(preferences.filter(p => ids.includes(p.customerId)).map(p => [p.customerId, p]));
  // 合併進來的舊顧客停收也算數（保守）。
  const mergedStopped = new Map<string, Set<string>>();
  for (const p of preferences) if (!ids.includes(p.customerId)) {
    const to = canonical.get(p.customerId)!;
    const set = mergedStopped.get(to) ?? new Set<string>();
    if (p.stoppedAt) set.add("*");
    for (const k of stoppedCareKinds(p.careStoppedKinds)) set.add(k);
    mergedStopped.set(to, set);
  }
  const handled = new Set(logs.map(l => `${l.kind}:${canonical.get(l.customerId)}:${l.episodeKey}`));
  const cared = new Set(recent.map(r => canonical.get(r.customerId)));
  for (const episode of episodes) {
    if (handled.has(`${episode.kind}:${episode.customerId}:${episode.episodeKey}`)) continue; // 已處理的事件不再出現
    const customer = customerBy.get(episode.customerId);
    if (!customer) continue;
    const preference = preferenceBy.get(episode.customerId);
    // 列表只做快速預判；真正送出前每位顧客會再完整檢查一次。
    const blocked = !preference?.careConsentAt ? "顧客尚未同意接收關懷訊息"
      : preference.stoppedAt || stoppedCareKinds(preference.careStoppedKinds).includes(episode.kind) || mergedStopped.get(episode.customerId)?.has("*") || mergedStopped.get(episode.customerId)?.has(episode.kind) ? "顧客已停收此類訊息"
      : !customer.lineUserId ? "未綁定本店 LINE"
      : cared.has(episode.customerId) ? `${CARE_AUTOMATION_MIN_GAP_DAYS} 天內已關懷過` : null;
    const existing = offers.get(episode.customerId);
    if (existing && (existing.blocked === null || blocked !== null)) continue; // 同一位顧客只提供一則（優先可送的）
    offers.set(episode.customerId, {
      kind: episode.kind, episodeKey: episode.episodeKey, blocked,
      preview: renderCareAutomationBody(careAutomationBody(episode.kind, settings[episode.kind].body), customer.name, store.name),
    });
  }
  return offers;
}

/**
 * 店長確認送出（單筆或整區）。依序逐位處理；每位都重新檢查後才送，且同一事件只會有一筆紀錄。
 * 回傳每位的結果，讓畫面如實顯示「已送出／未送出（原因）／失敗（不自動重送）」。
 */
export async function sendConfirmedCareAutomation(input: { storeId: string; actorUserId: string; targets: CareAutomationTarget[]; clock?: () => Date }): Promise<CareAutomationOutcome[]> {
  const { storeId, actorUserId } = input;
  // 每位顧客各自取當下時間：批次送到一半跨過發送時段結束時，後面的人不送。
  const clock = input.clock ?? (() => new Date());
  const outcomes: CareAutomationOutcome[] = [];
  const targets = input.targets.filter(t => isCareAutomationKind(t.kind) && typeof t.customerId === "string" && typeof t.episodeKey === "string")
    .filter((t, i, all) => all.findIndex(o => o.customerId === t.customerId) === i); // 同一位顧客一次只送一則
  if (!targets.length) return outcomes;
  const store = await prisma.store.findUnique({ where: { id: storeId } });
  if (!store) return targets.map(t => ({ customerId: t.customerId, kind: t.kind, status: "SKIPPED", reason: "找不到門市" }));
  for (const target of targets) {
    const now = clock();
    let state;
    try {
      // 每位顧客送出前重新判斷是否仍符合（例如批次進行中剛買了新套票），不沿用批次開始時的名單。
      const current = (await currentCareAutomationEpisodes(storeId, [target.kind])).get(`${target.kind}:${target.customerId}`);
      const eligible = current?.episodeKey === target.episodeKey;
      state = await readFacts(store, target, "CONFIRM", eligible, now);
    } catch {
      outcomes.push({ customerId: target.customerId, kind: target.kind, status: "SKIPPED", reason: "無法確認顧客狀態，未發送" });
      continue;
    }
    const reason = careAutomationSkipReason(state.facts);
    if (reason) {
      outcomes.push({ customerId: target.customerId, kind: target.kind, status: "SKIPPED", reason });
      continue;
    }
    const preference = state.preference!;
    const settingUpdatedAt = state.setting!.updatedAt.getTime();
    const body = renderCareAutomationBody(careAutomationBody(target.kind, state.setting!.body), state.customer!.name, store.name);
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
        if (sentToday >= CARE_AUTOMATION_DAILY_STORE_CAP) return { id: null, reason: `今日已達每店上限 ${CARE_AUTOMATION_DAILY_STORE_CAP} 則` };
        if (recent > 0) return { id: null, reason: `${CARE_AUTOMATION_MIN_GAP_DAYS} 天內已關懷過` };
        const log = await tx.careAutomationLog.create({ data: { storeId, customerId: target.customerId, module: store.industryModule, kind: target.kind, episodeKey: target.episodeKey, mode: "CONFIRM", status: "SENDING", body, actorUserId } });
        return { id: log.id, reason: null };
      });
      if (!claim.id) {
        outcomes.push({ customerId: target.customerId, kind: target.kind, status: "SKIPPED", reason: claim.reason });
        continue;
      }
      logId = claim.id;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        outcomes.push({ customerId: target.customerId, kind: target.kind, status: "SKIPPED", reason: "這次事件已處理過" });
        continue;
      }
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
      else if (readCareAutomationMode(latestSetting?.mode) !== "CONFIRM" || latestSetting?.updatedAt.getTime() !== settingUpdatedAt) late = "店家已關閉或修改設定";
      else if (!latestPreference?.careConsentAt || latestPreference.stoppedAt || stoppedCareKinds(latestPreference.careStoppedKinds).includes(target.kind)) late = "顧客已取消同意或停收";
      else if ((await probeStoreLineRecipient(storeId, state.lineUserId!)).status !== "COMPATIBLE") late = "本店 LINE 綁定尚未確認或無法傳送";
      else {
        const fresh = await prisma.customer.findFirst({ where: { id: target.customerId, storeId, mergedIntoCustomerId: null }, select: { lineUserId: true } });
        const booked = await prisma.booking.count({ where: { storeId, customerId: target.customerId, bookingStatus: { in: ["PENDING", "CONFIRMED"] }, bookingDate: { gte: bookingDateToday() } } });
        if (fresh?.lineUserId !== state.lineUserId || booked > 0) late = "發送前顧客狀態已變更";
      }
      if (late) {
        await prisma.careAutomationLog.update({ where: { id: logId }, data: { status: "SKIPPED", reason: late } });
        outcomes.push({ customerId: target.customerId, kind: target.kind, status: "SKIPPED", reason: late });
        continue;
      }
      const messages = careAutomationMessages(body, target.kind, preference.token);
      const delivery = await pushMessage(storeId, state.lineUserId!, messages, randomUUID(), now);
      const notAttempted = !delivery.success && delivery.deliveryAttempted === false;
      const failReason = notAttempted ? "未發送（LINE 發送已暫停或被擋下）；不自動重送" : "LINE 發送失敗；不自動重送，請改用人工聯絡";
      await prisma.$transaction([
        prisma.careAutomationLog.update({ where: { id: logId }, data: delivery.success ? { status: "SENT", sentAt: now, reason: null } : { status: notAttempted ? "SKIPPED" : "FAILED", reason: failReason } }),
        prisma.messageLog.create({ data: { storeId, customerId: target.customerId, channel: "LINE", lineRoute: "STORE", status: delivery.success ? "SENT" : "FAILED", renderedBody: `[${CARE_AUTOMATION_KIND_LABELS[target.kind]}]\n${body}`, sentAt: delivery.success ? now : null, errorMessage: delivery.success ? null : `${CARE_AUTOMATION_KIND_LABELS[target.kind]}發送失敗` } }),
      ]);
      // E7：送達後保存原文，顧客回覆或引用時數位管家可取得內容。
      await rememberDeliveredNoticeQuotes({ storeId, lineUserId: state.lineUserId!, messages, result: delivery }).catch(() => 0);
      outcomes.push({ customerId: target.customerId, kind: target.kind, status: delivery.success ? "SENT" : notAttempted ? "SKIPPED" : "FAILED", reason: delivery.success ? null : failReason });
    } catch {
      await prisma.careAutomationLog.update({ where: { id: logId }, data: { status: "FAILED", reason: "發送結果不明，為避免重複不自動補發" } }).catch(() => undefined);
      outcomes.push({ customerId: target.customerId, kind: target.kind, status: "FAILED", reason: "發送結果不明，為避免重複不自動補發" });
    }
  }
  return outcomes;
}

/** 店長選擇「不需要」：記錄此事件已處理，不發送。 */
export async function dismissCareAutomation(input: { storeId: string; actorUserId: string; target: CareAutomationTarget }) {
  const { storeId, target } = input;
  const store = await prisma.store.findUnique({ where: { id: storeId }, select: { industryModule: true } });
  if (!store) return false;
  try {
    await prisma.careAutomationLog.create({ data: { storeId, customerId: target.customerId, module: store.industryModule, kind: target.kind, episodeKey: target.episodeKey, mode: "CONFIRM", status: "SKIPPED", reason: "店長選擇不需要", actorUserId: input.actorUserId } });
    return true;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return true;
    throw error;
  }
}

/** 顧客本人在會員專區同意或取消同意接收回店關懷。 */
export async function setCareConsent(storeId: string, customerId: string, consent: boolean, now = new Date()) {
  await prisma.trialCarePreference.upsert({
    where: { storeId_customerId: { storeId, customerId } },
    create: { storeId, customerId, token: randomBytes(24).toString("hex"), careConsentAt: consent ? now : null },
    update: { careConsentAt: consent ? now : null },
  });
}

export async function readCareConsent(storeId: string, customerId: string) {
  const preference = await prisma.trialCarePreference.findUnique({ where: { storeId_customerId: { storeId, customerId } }, select: { careConsentAt: true, careStoppedKinds: true } });
  return { consented: !!preference?.careConsentAt, stoppedKinds: stoppedCareKinds(preference?.careStoppedKinds) };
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
