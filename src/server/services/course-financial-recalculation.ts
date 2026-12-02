import "server-only";
import type { Prisma } from "../../../generated/course-client";
import { AppError } from "@/lib/errors";
import { toLocalMonthStr, todayRange } from "@/lib/date-utils";
import { readCourseMonthlySettlement } from "./course-monthly-settlement";
import { captureTeachingPlanFees } from "./course-plan-compensation";
import { captureTeachingTuitionFees } from "./music-teaching-item";
type Client = Pick<Prisma.TransactionClient, "$queryRaw" | "$executeRaw">;
type Actor = {
    storeId: string;
    userId: string;
};
type Scope = {
    staffId?: string;
    templateId?: string;
    planId?: string;
};
/** The caller checks write permissions and holds Store FOR UPDATE for the whole save. */
export async function recalculateCourseFinancialHistory(tx: Client, actor: Actor, scope: Scope) {
    const { storeId, userId } = actor;
    const effectiveFrom = todayRange().start;
    const sessions = await tx.$queryRaw<Array<{
        id: string;
        startsAt: Date;
        requestKey: string;
        templateId: string;
        rule: unknown;
    }>> `
    SELECT s.id,s."startsAt",s."requestKey",s."templateId",c.rule
    FROM "CourseSession" s
    JOIN "CourseCompensationSnapshot" c ON c."storeId"=s."storeId" AND c."sessionId"=s.id
    WHERE s."storeId"=${storeId} AND s."cancelledAt" IS NULL AND s."startsAt">=${effectiveFrom} AND c.rule->>'historicalFeeCorrection' IS DISTINCT FROM 'true'
      AND (${scope.staffId ?? null}::text IS NULL OR c."staffId"=${scope.staffId ?? null})
      AND (${scope.templateId ?? null}::text IS NULL OR s."templateId"=${scope.templateId ?? null}
        OR EXISTS (SELECT 1 FROM "CourseTemplate" a JOIN "CourseTemplate" b
          ON b."storeId"=a."storeId" AND b."musicSubjectId"=a."musicSubjectId"
          WHERE a."storeId"=s."storeId" AND a.id=${scope.templateId ?? null} AND b.id=s."templateId"))
      AND (${scope.planId ?? null}::text IS NULL OR s."chargeSnapshot"->>'planId'=${scope.planId ?? null}
        OR EXISTS (SELECT 1 FROM "CourseBooking" b JOIN "CoursePointCard" card
          ON card."storeId"=b."storeId" AND card.id=b."cardId"
          WHERE b."storeId"=s."storeId" AND b."sessionId"=s.id AND card."planId"=${scope.planId ?? null}))
    ORDER BY s.id FOR UPDATE OF s,c`;
    const ids = sessions.map(session => session.id);
    if (!ids.length)
        return { sessions: 0, months: [] as string[] };
    // Refresh the rule while retaining the class's algorithm and actual duration.
    // Individual overrides take priority over teaching-item defaults.
    await tx.$executeRaw `
    UPDATE "CourseCompensationSnapshot" snap SET rule=snap.rule || selected.rule,
      revision=GREATEST(snap.revision,1)
    FROM "CourseSession" s, LATERAL (
      SELECT COALESCE(individual.rules->0,settings."subjectRules"->t."musicSubjectId",
        CASE WHEN settings."defaultRatio" IS NOT NULL THEN
          jsonb_build_object('mode','SHARE','value',settings."defaultRatio"*100) END,
        CASE WHEN teacher."courseDefaultClassFee" IS NOT NULL THEN jsonb_build_object('mode','CLASS','value',teacher."courseDefaultClassFee") END,
        defaults.rules->0,CASE WHEN t."musicTeacherShare" IS NOT NULL THEN jsonb_build_object('mode','SHARE','value',t."musicTeacherShare"*100) END) AS rule
      FROM "CourseTemplate" t
      LEFT JOIN "Staff" teacher ON teacher.id=s."coachId" AND teacher."storeId"=s."storeId"
      LEFT JOIN "CourseCompensation" individual ON individual."storeId"=s."storeId"
        AND individual."templateId"=s."templateId" AND individual."staffId"=s."coachId"
        AND jsonb_array_length(individual.rules)=1
      LEFT JOIN "CourseCompensation" defaults ON defaults."storeId"=s."storeId"
        AND defaults."templateId"=s."templateId" AND defaults."staffId"=''
        AND jsonb_array_length(defaults.rules)=1
      LEFT JOIN "CourseTeacherCompensationSetting" settings ON settings."storeId"=s."storeId" AND settings."staffId"=s."coachId"
      WHERE t."storeId"=s."storeId" AND t.id=s."templateId"
    ) selected
    WHERE s."storeId"=${storeId} AND s.id=ANY(${ids}::text[])
      AND snap."storeId"=s."storeId" AND snap."sessionId"=s.id AND selected.rule IS NOT NULL`;
    // Music classes keep their per-tuition precedence; sports classes keep version 3.
    for (const requestKey of new Set(sessions.filter(s => s.templateId.startsWith("teaching:")).map(s => s.requestKey))) {
        await captureTeachingTuitionFees(tx, storeId, requestKey, ids);
    }
    await captureTeachingPlanFees(tx, storeId, ids);
    const months = [...new Set(sessions.map(s => toLocalMonthStr(s.startsAt)))].sort();
    await refreshCourseSettlementMonths(tx, actor, months, "費率從今天生效");
    await tx.$executeRaw `
    INSERT INTO "AuditLog" (id,"actorUserId","storeId",module,"targetType","targetId",action,summary,"beforeJson","afterJson")
    VALUES (${crypto.randomUUID()},${userId},${storeId},'COURSE','CourseCompensationSnapshot',${scope.staffId ?? scope.planId ?? scope.templateId ?? storeId},
      'RECALCULATE','費率從今天生效，保留過去課次' ,${JSON.stringify({ sessions })}::jsonb,
      ${JSON.stringify({ scope, effectiveFrom, sessionIds: ids, months })}::jsonb)`;
    return { sessions: ids.length, months };
}
/** Adds a new confirmed version only for months which already have a confirmation. */
export async function refreshCourseSettlementMonths(tx: Client, actor: Actor, months: string[], reason: string) {
    for (const month of [...new Set(months)].sort()) {
        const report = await readCourseMonthlySettlement(tx, actor.storeId, month);
        const last = report.revisions[0];
        if (!last || last.fingerprint === report.fingerprint)
            continue;
        if (report.lines.some(line => line.issue || line.amount === null)) {
            throw new AppError("CONFLICT", `${month} 有拆帳明細待核對，請修正後再儲存`);
        }
        await tx.$executeRaw `
      INSERT INTO "CourseMonthlySettlement" (id,"storeId",month,revision,fingerprint,snapshot,"actorUserId",reason)
      VALUES (${crypto.randomUUID()},${actor.storeId},${month},${last.revision + 1},${report.fingerprint},
        ${JSON.stringify(report.lines)}::jsonb,${actor.userId},${reason})`;
        // A deliberately reopened month stays editable. Its fresh amounts are still saved.
    }
}
