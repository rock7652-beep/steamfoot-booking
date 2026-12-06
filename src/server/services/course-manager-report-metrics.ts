import "server-only";
import { getCourseCareCounts, getCourseHomeToday, getCourseReceiptTotals } from "@/server/queries/course-home";
import type { ReportModuleMetrics, ReportRead } from "./store-manager-report";

/** Course cards counted as 方案快到期 by the course home care card (getCourseCareCounts). */
export const COURSE_EXPIRING_PLAN_DAYS = 14;

/**
 * 運動舞蹈／音樂 data for AI 數位店長日報, read only through the services the course home already shows, so the report
 * and the back office never disagree: 收款 (getCourseReceiptTotals, net of refunds and voids), 出席 and today's classes
 * (getCourseHomeToday), and 方案快到期 (getCourseCareCounts, members only, no list). Course stores have no 公休
 * rule or open-slot count here: those lines are left out, never shown as zero.
 */
export async function courseReportMetrics(storeId: string, dates: { today: string; yesterday: string; now: Date }, safe: ReportRead): Promise<ReportModuleMetrics> {
  const [receipts, past, today, care] = await Promise.all([
    safe("revenue", () => getCourseReceiptTotals(storeId, dates.yesterday, dates.yesterday)),
    safe("visits", () => getCourseHomeToday(storeId, dates.yesterday, dates.now)),
    safe("today-bookings", () => getCourseHomeToday(storeId, dates.today, dates.now)),
    safe("expiring-plans", () => getCourseCareCounts(storeId, null, dates.now)),
  ]);
  return {
    revenue: receipts ? receipts.net : null,
    visits: past ? past.attended : null,
    day: "unknown",
    today: { bookings: today ? today.bookings : null, people: today ? today.bookings : null, sessions: today ? today.sessions : null, nextOpenSlots: [], closed: false },
    expiringPlans: { count: care ? care.expiring : null, items: [], days: COURSE_EXPIRING_PLAN_DAYS },
  };
}
