import "server-only";
import { coursePrisma } from "@/lib/course-db";
import { sportsRulesAvailable } from "@/server/services/sports-production-readiness";
import type { Prisma } from "../../../generated/course-client";

/**
 * The member-facing course reads, shared by the member portal and the store AI so both show the same classes and
 * the same bookings (one rule, no copy). Moved unchanged from the member portal.
 */

export type SportsSessionRuleRow = { sessionId: string; enrollment: string; planId: string | null; trialPrice: number; payload?: unknown };

/** Sports per-session rules; an ASSIGNED session is never offered to members. Empty when the store has none. */
export async function readSportsSessionRules(storeId: string): Promise<SportsSessionRuleRow[]> {
  return (await sportsRulesAvailable(coursePrisma, storeId))
    ? await coursePrisma.$queryRaw<SportsSessionRuleRow[]>`SELECT "sessionId",enrollment,"planId","trialPrice",payload FROM "SportsStagingSessionRule" WHERE "storeId"=${storeId}`
    : [];
}

/** Classes a member may see for self-booking: open to members, public and active, not cancelled, not sports-assigned. */
export function courseMemberOpenSessionWhere(storeId: string, range: { start: Date; end: Date }, assignedSessionIds: string[]): Prisma.CourseSessionWhereInput {
  return {
    storeId,
    cancelledAt: null,
    bookingAudience: "OPEN",
    template: { isActive: true, visibility: "PUBLIC" },
    ...(assignedSessionIds.length ? { id: { notIn: assignedSessionIds } } : {}),
    startsAt: { gte: range.start, lte: range.end },
  };
}

/**
 * Bookings a member may see: on their own or shared cards, their trial, or reserved by them. Independent opening
 * rights are visible only to their own learner; shared cards never grant access to another learner's entitlement.
 */
export function courseMemberBookingAccess(storeId: string, customerId: string, cardIds: string[], options?: { includeCardless?: boolean }): Prisma.CourseBookingWhereInput {
  return {
    OR: [
      {
        bookingKind: { not: "OPENING_MAKEUP" },
        musicOpeningMakeupEntitlementId: null,
        OR: [
          { cardId: { in: cardIds } },
          { bookingKind: "TRIAL", customerId },
          ...(options?.includeCardless ? [{ cardId: null, customerId, bookingKind: { in: ["CARD", "UNPAID", "TEACHER_MAKEUP"] } }] : []),
          { reserverCustomerId: customerId },
        ],
      },
      {
        bookingKind: "OPENING_MAKEUP", customerId,
        cardId: null, pointCost: 0, makeupForBookingId: null,
        musicOpeningMakeupEntitlement: { is: { storeId, customerId } },
      },
    ],
  };
}
