import "server-only";
import { prisma } from "@/lib/db";
import { addTaiwanDuration, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import {
  CARE_OUTCOME_DAYS, CARE_OUTCOME_PRIOR_DAYS, careDeliveryIssue, summarizeCareOutcomes,
  type CareDeliveryIssue, type CareOutcomeSummary, type CareTouch,
} from "@/lib/care-outcomes";

/**
 * E5 關懷成果（蒸足，唯讀）：只讀既有的通知、顧客經營關懷紀錄、AI 數位管家需求、預約、同行到店、交易與顧客合併紀錄，
 * 不新增資料表；計算口徑見 `@/lib/care-outcomes`。合併過的顧客一律對到合併後的正式顧客。
 * range 為台灣營業日（含頭尾）。
 */
export async function getSteamfootCareOutcomes(storeId: string, range: { startDate: string; endDate: string }, now = new Date(),
  database = prisma): Promise<CareOutcomeSummary> {
  // 關懷與沒送達紀錄從頭讀起：哪一筆是新的起點取決於更早的關懷（30 天內的後續關懷不另起），只讀一段會讓期間開頭判斷錯誤。
  // 已送達的關懷讀到期間結束後 30 天，對照組才能排除之後有收到關懷的顧客；成果最多看到期間結束後 30 天。
  const touchFrom = parseTaiwanDateToDbDate(addTaiwanDuration(range.startDate, -CARE_OUTCOME_DAYS, "DAY"));
  const touchTo = parseTaiwanDateToDbDate(addTaiwanDuration(range.endDate, 1, "DAY"));
  const factFromDate = addTaiwanDuration(range.startDate, -CARE_OUTCOME_PRIOR_DAYS - 1, "DAY");
  const factFrom = parseTaiwanDateToDbDate(factFromDate);
  const factTo = new Date(Math.min(now.getTime(), touchTo.getTime() + (CARE_OUTCOME_DAYS + 1) * 86_400_000));
  const sent = { storeId, status: "SENT" as const, sentAt: { lte: factTo } };
  const [merged, balance, expiry, trial, returnCare, followUps, requests, balanceMissed, expiryMissed, trialMissed, bookings, companions, purchases] = await Promise.all([
    database.customer.findMany({ where: { storeId, mergedIntoCustomerId: { not: null } }, select: { id: true, mergedIntoCustomerId: true } }),
    database.sessionBalanceNotification.findMany({ where: sent, select: { customerId: true, sentAt: true } }),
    database.messageLog.findMany({ where: { ...sent, id: { startsWith: "plan-expiry-" } }, select: { customerId: true, sentAt: true } }),
    database.trialCareLog.findMany({ where: sent, select: { customerId: true, sentAt: true } }),
    // E6 回店關懷（人工確認送出也是系統送出的訊息，與人工聯絡分開統計）。
    database.careAutomationLog.findMany({ where: sent, select: { customerId: true, sentAt: true } }),
    database.customerFollowUp.findMany({ where: { storeId, createdAt: { lte: factTo } }, select: { customerId: true, createdAt: true } }),
    // AI 服務承接：AI 數位管家記錄、且已對到本店顧客的需求（有紀錄為證才算）。
    database.storeCustomerRequest.findMany({ where: { storeId, customerId: { not: null }, createdAt: { lte: factTo } }, select: { customerId: true, createdAt: true } }),
    database.sessionBalanceNotification.findMany({ where: { storeId, status: { in: ["SKIPPED", "FAILED"] }, createdAt: { lt: touchTo } }, select: { customerId: true, createdAt: true } }),
    database.messageLog.findMany({ where: { storeId, id: { startsWith: "plan-expiry-" }, status: { in: ["SKIPPED", "FAILED"] }, createdAt: { lt: touchTo } }, select: { customerId: true, createdAt: true } }),
    // 體驗後關懷的略過有很多是顧客狀態（已購買、階段關閉），只取收不到 LINE 的略過。
    database.trialCareLog.findMany({ where: { storeId, status: "SKIPPED", reason: { contains: "LINE" }, createdAt: { lt: touchTo } }, select: { customerId: true, createdAt: true } }),
    database.booking.findMany({
      where: { storeId, OR: [{ createdAt: { gte: touchFrom, lte: factTo } }, { bookingDate: { gte: factFrom, lte: parseTaiwanDateToDbDate(toLocalDateStr(factTo)) } }] },
      select: { customerId: true, createdAt: true, bookingDate: true, bookingStatus: true, bookedByType: true, participantGroup: { select: { id: true } } },
    }),
    database.$queryRaw<{ customerId: string; createdAt: Date; bookingDate: Date }[]>`
      SELECT p."customerId", b."createdAt", b."bookingDate" FROM "BookingParticipant" p
      JOIN "BookingParticipantGroup" g ON g.id = p."groupId" AND g."storeId" = p."storeId"
      JOIN "Booking" b ON b.id = g."bookingId" AND b."storeId" = g."storeId"
      WHERE p."storeId" = ${storeId} AND p.status = 'COMPLETED' AND p."customerId" IS NOT NULL
        AND b."bookingDate" >= ${factFrom} AND b."bookingDate" <= ${parseTaiwanDateToDbDate(toLocalDateStr(factTo))}`,
    // 確認收款的續購：沿用營運分析的方案購買口徑（交易成功、收款已確認、已建立方案）。
    database.transaction.findMany({
      where: { storeId, customerId: { not: null }, transactionType: "PACKAGE_PURCHASE", status: "SUCCESS", paymentStatus: { in: ["SUCCESS", "CONFIRMED"] },
        customerPlanWalletId: { not: null }, createdAt: { gte: touchFrom, lte: factTo } },
      select: { customerId: true, createdAt: true },
    }),
  ]);
  const into = new Map(merged.map((c) => [c.id, c.mergedIntoCustomerId!]));
  const canonical = (id: string) => { let current = id; for (let i = 0; i < 10 && into.has(current); i++) current = into.get(current)!; return current; };
  const touch = (source: CareTouch["source"]) => (row: { customerId: string | null; at: Date | null }): CareTouch[] =>
    row.customerId && row.at ? [{ customerId: canonical(row.customerId), at: row.at, source }] : [];
  const touches = [
    ...[...balance, ...expiry, ...trial, ...returnCare].flatMap((r) => touch("auto")({ customerId: r.customerId, at: r.sentAt })),
    ...followUps.flatMap((r) => touch("manual")({ customerId: r.customerId, at: r.createdAt })),
    ...requests.flatMap((r) => touch("ai")({ customerId: r.customerId, at: r.createdAt })),
  ];
  const day = (d: Date) => d.toISOString().slice(0, 10); // DB DATE column
  return summarizeCareOutcomes({
    touches,
    unreached: [...balanceMissed, ...expiryMissed, ...trialMissed].map((r) => ({ customerId: canonical(r.customerId), at: r.createdAt })),
    bookings: bookings.map((b) => ({ customerId: canonical(b.customerId), createdAt: b.createdAt, date: day(b.bookingDate),
      cancelled: b.bookingStatus === "CANCELLED",
      // 已拆成個別參與者的預約：整組完成不代表預約人有到，到店改看下方每位參與者自己的完成紀錄（同 booking-participant-facts）；預約本身仍算再預約。
      completed: b.bookingStatus === "COMPLETED" && !b.participantGroup, selfBooked: b.bookedByType === "CUSTOMER" })),
    companions: companions.map((c) => ({ customerId: canonical(c.customerId), bookingCreatedAt: c.createdAt, date: day(c.bookingDate) })),
    purchases: purchases.flatMap((p) => (p.customerId ? [{ customerId: canonical(p.customerId), at: p.createdAt }] : [])),
    range, now, dateOf: (d) => toLocalDateStr(d),
  });
}

/**
 * 近 30 天自動通知沒送達、且可以由顧客綁定 LINE 改善的顧客（日報引導用）。依每位顧客最新一則自動通知判斷：
 * 之後已送達的、封鎖本店 LINE 的、停收體驗後關懷的、已合併或停用的都不算；其他失敗原因交由維運，不列入。
 */
export async function getSteamfootLineUnreachable(storeId: string, now = new Date(), database = prisma) {
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const where = { storeId, createdAt: { gte: since } };
  const [balance, expiry, trial] = await Promise.all([
    database.sessionBalanceNotification.findMany({ where, select: { customerId: true, createdAt: true, status: true, errorMessage: true } }),
    database.messageLog.findMany({ where: { ...where, id: { startsWith: "plan-expiry-" } }, select: { customerId: true, createdAt: true, status: true, errorMessage: true } }),
    database.trialCareLog.findMany({ where, select: { customerId: true, createdAt: true, status: true, reason: true } }),
  ]);
  const latest = new Map<string, { at: number; sent: boolean; issue: CareDeliveryIssue | null }>();
  const consider = (customerId: string, at: Date, status: string, reason: string | null) => {
    const issue = status === "SENT" ? null : status === "SKIPPED" || status === "FAILED" ? careDeliveryIssue(reason) : null;
    // 體驗後關懷依顧客狀態略過（已購買、階段關閉）不是送達問題。
    if (status !== "SENT" && issue === "other" && !/LINE/.test(reason ?? "")) return;
    const prev = latest.get(customerId);
    if (!prev || at.getTime() > prev.at) latest.set(customerId, { at: at.getTime(), sent: status === "SENT", issue });
  };
  for (const r of [...balance, ...expiry]) consider(r.customerId, r.createdAt, r.status, r.errorMessage);
  for (const r of trial) consider(r.customerId, r.createdAt, r.status, r.reason);
  const candidates = [...latest].filter(([, v]) => !v.sent && (v.issue === "unbound" || v.issue === "rebind"));
  if (!candidates.length) return { unbound: 0, rebind: 0 };
  const ids = candidates.map(([id]) => id);
  const [customers, stopped] = await Promise.all([
    database.customer.findMany({ where: { id: { in: ids }, storeId, mergedIntoCustomerId: null, lineLinkStatus: { not: "BLOCKED" },
      NOT: { user: { is: { status: "SUSPENDED" } } } }, select: { id: true } }),
    database.trialCarePreference.findMany({ where: { storeId, customerId: { in: ids }, stoppedAt: { not: null } }, select: { customerId: true } }),
  ]);
  const eligible = new Set(customers.map((c) => c.id));
  for (const s of stopped) eligible.delete(s.customerId);
  let unbound = 0, rebind = 0;
  for (const [id, v] of candidates) if (eligible.has(id)) { if (v.issue === "unbound") unbound++; else rebind++; }
  return { unbound, rebind };
}
