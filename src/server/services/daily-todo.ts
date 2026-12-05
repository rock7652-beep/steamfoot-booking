import "server-only";
import { addTaiwanDuration, dayRange, toLocalDateStr } from "@/lib/date-utils";

/**
 * 每日待辦 shared by every industry (P3-2): the same two counts, read from each module's own records, one event key per
 * store and day, and the same wording. Delivery stays with each module's existing sender and settings (蒸足／課程:
 * runDailyActionDigest; 美業: its own LINE gate and 09:00 window), so no store gets a notification it did not get before.
 */
export type DailyTodoModule = "steamfoot" | "course" | "beauty";
/** pendingPayment: payments awaiting the store's confirmation now; incompleteService: yesterday's services or class
 * attendance still not completed. */
export type DailyTodoCounts = { pendingPayment: number; incompleteService: number };

type BeautyCounts = {
  beautyPurchase: { count(args: { where: { storeId: string; status: "PENDING" } }): Promise<number> };
  beautyAppointment: { count(args: { where: { storeId: string; status: "RESERVED"; endsAt: { gte: Date; lte: Date } } }): Promise<number> };
};

/** Each module's counts from its own data. 美業 may pass its transaction client (the reminder runs under the store lock). */
export async function dailyTodoCounts(module: DailyTodoModule, storeId: string, now: Date, beauty?: BeautyCounts): Promise<DailyTodoCounts> {
  if (module === "course") {
    const { getCourseManagerTodoCounts } = await import("@/server/queries/course-manager-todos");
    const c = await getCourseManagerTodoCounts(storeId, now);
    return { pendingPayment: c.pendingPaymentCount, incompleteService: c.incompleteServiceCount };
  }
  if (module === "beauty") {
    const db = beauty ?? (await import("@/lib/beauty-db")).beautyPrisma;
    const yesterday = dayRange(addTaiwanDuration(toLocalDateStr(now), -1, "DAY"));
    const [pendingPayment, incompleteService] = await Promise.all([
      db.beautyPurchase.count({ where: { storeId, status: "PENDING" } }),
      db.beautyAppointment.count({ where: { storeId, status: "RESERVED", endsAt: { gte: yesterday.start, lte: yesterday.end } } }),
    ]);
    return { pendingPayment, incompleteService };
  }
  const [{ prisma }, digest] = await Promise.all([import("@/lib/db"), import("./daily-action-digest")]);
  const [pendingPayment, incompleteService] = await Promise.all([
    prisma.transaction.count({ where: digest.pendingPaymentWhere(storeId) }),
    digest.countYesterdayIncompleteServices(storeId, now),
  ]);
  return { pendingPayment, incompleteService };
}

/** The day's digest key (reminder center notice and LINE log). 美業 keeps its own prefix: its reminder center lists
 * only `beauty-digest:` keys. */
export function dailyDigestEventKey(module: DailyTodoModule, storeId: string, today: string) {
  return module === "beauty" ? `beauty-digest:${storeId}:${today}` : `daily-action-digest:${storeId}:${today}`;
}

/** The digest's count lines; a zero count is left out (with nothing at all the caller sends nothing). */
export function dailyTodoLines(module: DailyTodoModule, counts: DailyTodoCounts & { waitingSupport?: number }): string[] {
  return [
    ...(counts.pendingPayment > 0 ? [`💰 待確認付款：${counts.pendingPayment} 筆`] : []),
    ...(counts.incompleteService > 0 ? [module === "course" ? `🔔 昨日待處理出席：${counts.incompleteService} 人次` : `🔔 昨日未完成服務：${counts.incompleteService} 筆`] : []),
    ...((counts.waitingSupport ?? 0) > 0 ? [`🙋 尚未接手客服：${counts.waitingSupport} 位`] : []),
  ];
}

export const dailyTodoTotal = (counts: DailyTodoCounts & { waitingSupport?: number }) =>
  counts.pendingPayment + counts.incompleteService + (counts.waitingSupport ?? 0);
