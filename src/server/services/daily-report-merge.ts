import "server-only";
import { prisma } from "@/lib/db";

/** A to-do digest line as the merged report renders it (store-manager-report REPORT_SECTIONS.todo). */
const TODO_LINE = /^・(待確認付款|昨日未完成服務|昨日待處理出席|尚未接手客服) /m;

/**
 * Whether today's AI 數位店長日報 was delivered to this recipient with the to-do lines in it. Only a SENT report
 * counts: a failed, skipped or still pending one leaves the separate digest in place (fail-open to the digest).
 */
export async function reportCarriedTodo(storeId: string, recipientId: string, reportEventKey: string, database = prisma) {
  const log = await database.managerNotificationLog.findUnique({
    where: { storeId_recipientId_eventKey: { storeId, recipientId, eventKey: reportEventKey } },
    select: { status: true, renderedBody: true },
  }).catch(() => null);
  return log?.status === "SENT" && TODO_LINE.test(log.renderedBody ?? "");
}
