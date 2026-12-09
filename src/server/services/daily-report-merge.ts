import "server-only";
import { prisma } from "@/lib/db";

/**
 * Whether today's AI 數位店長日報 was delivered to this recipient with the to-do lines in it. Only a SENT report
 * counts: a failed, skipped or still pending one leaves the separate digest in place (fail-open to the digest).
 */
export async function reportCarriedTodo(storeId: string, recipientId: string, reportEventKey: string, database = prisma) {
  const log = await database.managerNotificationLog.findUnique({
    where: { storeId_recipientId_eventKey: { storeId, recipientId, eventKey: reportEventKey } },
    select: { status: true, renderedBody: true },
  }).catch(() => null);
  return log?.status === "SENT" && reportCarriesDigestTodo(log.renderedBody ?? "");
}

/** Whether a rendered report carries the digest's to-dos (付款、昨日服務、真人客服) in 優先待辦, listed or counted in 其餘. */
export function reportCarriesDigestTodo(body: string) {
  const start = body.indexOf("■ 優先待辦");
  if (start < 0) return false;
  const section = body.slice(start).split(/\n(?=■ )/)[0];
  return /^・(待確認付款|昨日未完成服務|昨日待處理出席|尚未接手客服) /m.test(section)
    || /^・.+｜(待確認付款 -?NT\$|昨日 \d{1,2}:\d{2} 預約尚未完成|想找真人客服)/m.test(section)
    || /^其餘 \d+ 項（.*(待確認付款|未完成服務|待處理出席|真人客服)/m.test(section);
}
