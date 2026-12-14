import "server-only";
import { prisma } from "@/lib/db";
import { REPORT_GUIDE_INTERVAL_DAYS, reportGuideKindOf, type ReportGuideKind } from "@/lib/store-manager-report-guides";

/**
 * Whether the 22:00 AI 數位店長日報 with this key reached this recipient: only a SENT log claimed from `sentFrom` counts
 * (the switch day's 09:00 report carried the day before's to-dos). The report carries the to-dos, so the next morning's
 * digest is not sent again; a failed, skipped, missing or unreadable report keeps the digest (fail-open).
 */
export async function reportDelivered(storeId: string, recipientId: string, reportEventKey: string, database = prisma, sentFrom?: Date) {
  const log = await database.managerNotificationLog.findUnique({
    where: { storeId_recipientId_eventKey: { storeId, recipientId, eventKey: reportEventKey } },
    select: { status: true, createdAt: true },
  }).catch(() => null);
  if (sentFrom && !(log?.createdAt && log.createdAt.getTime() >= sentFrom.getTime())) return false;
  return log?.status === "SENT";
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
