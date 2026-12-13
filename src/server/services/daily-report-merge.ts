import "server-only";
import { prisma } from "@/lib/db";
import { REPORT_GUIDE_INTERVAL_DAYS, reportGuideKindOf, type ReportGuideKind } from "@/lib/store-manager-report-guides";

/**
 * Whether the AI 數位店長日報 with this key was delivered to this recipient with the to-do lines in it. Only a SENT
 * report counts: a failed, skipped or still pending one leaves the separate digest in place (fail-open to the digest).
 * `sentFrom`: only a report claimed from this time counts (the 22:00 report; the switch day's 09:00 report carried the
 * day before's to-dos, so it never replaces the next morning's digest).
 */
export async function reportCarriedTodo(storeId: string, recipientId: string, reportEventKey: string, database = prisma, sentFrom?: Date) {
  const log = await database.managerNotificationLog.findUnique({
    where: { storeId_recipientId_eventKey: { storeId, recipientId, eventKey: reportEventKey } },
    select: { status: true, renderedBody: true, createdAt: true },
  }).catch(() => null);
  if (sentFrom && !(log?.createdAt && log.createdAt.getTime() >= sentFrom.getTime())) return false;
  return log?.status === "SENT" && reportCarriesDigestTodo(log.renderedBody ?? "");
}

/** Whether a rendered report carries the digest's to-dos (付款、未完成服務、真人客服) in 優先待辦, listed or counted in 其餘.
 * 今日: the 22:00 report; 昨日: reports sent at 09:00 before 2026-12-13. */
export function reportCarriesDigestTodo(body: string) {
  const start = body.indexOf("■ 優先待辦");
  if (start < 0) return false;
  const section = body.slice(start).split(/\n(?=■ )/)[0];
  return /^・(待確認付款|[昨今]日未完成服務|[昨今]日待處理出席|尚未接手客服) /m.test(section)
    || /^・.+｜(待確認付款 -?NT\$|[昨今]日 \d{1,2}:\d{2} 預約尚未完成|想找真人客服)/m.test(section)
    || /^其餘 \d+ 項（.*(待確認付款|未完成服務|待處理出席|真人客服)/m.test(section);
}

/**
 * E3: the feature guides this recipient's sent reports carried in the last REPORT_GUIDE_INTERVAL_DAYS days (today's
 * report excluded), read from the existing per-recipient notification log; no separate record is kept.
 */
export async function recentReportGuides(storeId: string, recipientId: string, todayEventKey: string, now = new Date(), database = prisma) {
  const rows = await database.managerNotificationLog.findMany({
    where: { storeId, recipientId, type: "STORE_MANAGER_REPORT", status: "SENT", eventKey: { not: todayEventKey },
      createdAt: { gte: new Date(now.getTime() - REPORT_GUIDE_INTERVAL_DAYS * 86_400_000) } },
    select: { renderedBody: true },
  });
  const recent = new Set<ReportGuideKind>();
  for (const row of rows) for (const line of (row.renderedBody ?? "").split("\n")) {
    const kind = reportGuideKindOf(line);
    if (kind) recent.add(kind);
  }
  return recent;
}
