import "server-only";
import { beautyPrisma } from "@/lib/beauty-db";
import { BEAUTY_EXPIRING_PLAN_DAYS } from "@/lib/beauty/care";
import { beautyDayCounts } from "@/server/beauty/home";
import { getBeautyRevenueReport } from "@/server/queries/beauty-revenue-report";
import type { ReportModuleMetrics, ReportRead } from "./store-manager-report";

/**
 * 美業 data for AI 數位店長日報 (P4-3), read only through the services the 美業 back office already uses, so the report and
 * the back office never disagree: 營收 (getBeautyRevenueReport, the 營運報表 net of refunds and voids), 服務人次 and today's
 * appointments (the 美業 home's day counts) and 方案快到期 (the 顧客關懷 card's rule: sessions left, expiring within
 * BEAUTY_EXPIRING_PLAN_DAYS, one per member). No 公休 rule or open-slot count here: those lines are left out, never 0.
 */
export async function beautyReportMetrics(storeId: string, dates: { today: string; yesterday: string; now: Date }, safe: ReportRead,
  beauty = beautyPrisma): Promise<ReportModuleMetrics> {
  const until = new Date(dates.now.getTime() + BEAUTY_EXPIRING_PLAN_DAYS * 86_400_000);
  const [revenue, past, today, expiring] = await Promise.all([
    safe("revenue", () => getBeautyRevenueReport(storeId, { startDate: dates.yesterday, endDate: dates.yesterday, storeFilter: { storeId } },
      { customers: false, includeFirstPurchase: false }).then((r) => r.kpi.netRevenue)),
    safe("visits", () => beautyDayCounts(storeId, dates.yesterday, dates.now)),
    safe("today-bookings", () => beautyDayCounts(storeId, dates.today, dates.now)),
    safe("expiring-plans", () => beauty.$queryRaw<{ members: bigint | number }[]>`
      SELECT COUNT(DISTINCT m) AS members FROM "BeautyCard" c CROSS JOIN LATERAL unnest(c."memberIds") AS m
      WHERE c."storeId" = ${storeId} AND c."closedAt" IS NULL AND c.remaining > 0 AND c."expiresAt" > ${dates.now} AND c."expiresAt" <= ${until}`
      .then((rows) => Number(rows[0]?.members ?? 0))),
  ]);
  return {
    revenue,
    visits: past ? past.attended : null,
    day: "unknown",
    // One appointment is one person's service.
    today: { bookings: today ? today.bookings : null, people: today ? today.bookings : null, nextOpenSlots: [], closed: false },
    expiringPlans: { count: expiring, items: [], days: BEAUTY_EXPIRING_PLAN_DAYS },
  };
}
