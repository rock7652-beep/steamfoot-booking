import { courseCardActiveExpiryWhere } from "@/lib/course-card-expiry";
import "server-only";
import { musicCardWhere } from "@/server/services/music-plan-scope";
import { courseBalanceTotals, type CourseBalanceTotal } from "@/lib/course-balance-summary";
import { getCourseCards } from "./course-members";

/** Reuse the authoritative card projection, including blocked opening-state checks.
 * No opening reservations are added a second time to materialized RESERVED rows.
 */
export async function getCourseBalanceSummary(storeId: string, customerId: string, music: boolean, dataScope?: string): Promise<CourseBalanceTotal[]> {
  return courseBalanceTotals(await getCourseActiveCards(storeId, customerId, music, dataScope));
}

/** The member's active cards behind the balance (also read by the store AI, so both report the same balance). */
export function getCourseActiveCards(storeId: string, customerId: string, music: boolean, dataScope?: string) {
  return getCourseCards(storeId, customerId, {
    where: { AND: [musicCardWhere(storeId, dataScope)], closedAt: null, ...courseCardActiveExpiryWhere(new Date(), true), ...(music ? { unit: "SESSION" } : {}) },
    skip: 0, take: 2_147_483_647, entries: false,
  });
}
