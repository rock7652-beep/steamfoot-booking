import "server-only";
import type { Prisma } from "../../../generated/course-client";
import { courseChargeSnapshot } from "@/lib/course-charge-settings";
import { trialFeeBasis } from "@/lib/trial-fee-basis";
import type { z } from "zod";

/** Called under the course store lock, in the same transaction as saving the default. */
export async function recalculateCourseTrialFees(
  tx: Pick<Prisma.TransactionClient, "$queryRaw" | "$executeRaw">,
  storeId: string,
  basis: z.infer<typeof trialFeeBasis>,
) {
  const sessions = await tx.$queryRaw<Array<{ id: string; chargeSnapshot: unknown }>>`
    SELECT s.id, s."chargeSnapshot"
    FROM "CourseSession" s
    LEFT JOIN "CourseCompensationSnapshot" c ON c."storeId"=s."storeId" AND c."sessionId"=s.id
    LEFT JOIN "StaffAdjustmentMonth" a ON a."storeId"=s."storeId"
      AND a.month=to_char(s."startsAt" AT TIME ZONE 'Asia/Taipei', 'YYYY-MM')
    WHERE s."storeId"=${storeId} AND s."cancelledAt" IS NULL
      AND (c.rule IS NULL OR c.rule->>'mode'='SHARE'
        OR c.rule->'planRules' @? '$.* ? (@.mode == "SHARE")'
        OR c.rule->'tuitionRules' @? '$.* ? (@.mode == "SHARE")')
      AND (s."isTrial" OR EXISTS (
        SELECT 1 FROM "CourseBooking" b
        WHERE b."storeId"=s."storeId" AND b."sessionId"=s.id AND b."bookingKind"='TRIAL'
          AND (b.status IN ('RESERVED','ATTENDED','NO_SHOW') OR b."absenceKind"='GROUP_LEAVE_FORFEITED')
      ))
      AND NOT COALESCE(a.locked, EXISTS (
        SELECT 1 FROM "CourseMonthlySettlement" m
        WHERE m."storeId"=s."storeId" AND m.month=to_char(s."startsAt" AT TIME ZONE 'Asia/Taipei', 'YYYY-MM')
      ))
    ORDER BY s.id
    FOR UPDATE OF s`;
  const ids: string[] = [];
  let needsReview = 0;
  for (const session of sessions) {
    const parsed = courseChargeSnapshot.safeParse(session.chargeSnapshot);
    if (!parsed.success || !parsed.data.isTrial || parsed.data.settings.kind !== "single") {
      needsReview++;
      continue;
    }
    const { settings, recalculatedTrialFeeBasis, trialFeeBasis: savedBasis } = parsed.data;
    if (settings.trialFeeBasis && settings.trialFeeBasis !== "INHERIT") continue;
    if ((recalculatedTrialFeeBasis ?? savedBasis ?? "TRIAL_PRICE") !== basis) ids.push(session.id);
  }
  if (ids.length) {
    await tx.$executeRaw`
      UPDATE "CourseSession"
      SET "chargeSnapshot" = "chargeSnapshot" || jsonb_build_object('recalculatedTrialFeeBasis', ${basis}::text)
      WHERE "storeId"=${storeId} AND id=ANY(${ids}::text[])`;
  }
  return { updated: ids.length, needsReview };
}
