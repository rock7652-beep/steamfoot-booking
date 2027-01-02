import 'server-only';
import type {Prisma} from '../../../generated/course-client';
/** Captured for new/reassigned classes and refreshed by an authorized financial settings save.
 * Per-plan keys prevent equal-priced plans from sharing an individual override.
 */
export async function captureTeachingPlanFees(tx:Pick<Prisma.TransactionClient,'$executeRaw'>,storeId:string,sessionIds:string[]|null,requestKey:string|null=null){
 return writeTeachingPlanFees(tx,storeId,sessionIds,requestKey,null);
}
/** A newly bound plan may not have existed when the class was scheduled. Capture
 * only that plan, once, in the authorized booking transaction. Existing agreements
 * (including explicit UNSET) and legacy/historically corrected snapshots stay frozen.
 * Never call this from a read or from a replay of a completed attendance. */
export async function captureMissingTeachingPlanFee(tx:Pick<Prisma.TransactionClient,'$executeRaw'>,storeId:string,sessionIds:string[],planId:string|null|undefined){
 if(!planId||!sessionIds.length)return;
 return writeTeachingPlanFees(tx,storeId,sessionIds,null,planId);
}
async function writeTeachingPlanFees(tx:Pick<Prisma.TransactionClient,'$executeRaw'>,storeId:string,sessionIds:string[]|null,requestKey:string|null,missingPlanId:string|null){
 if(sessionIds?.length===0)return;
 await tx.$executeRaw`
 UPDATE "CourseCompensationSnapshot" snap
 SET rule=snap.rule || CASE WHEN ${missingPlanId}::text IS NULL
  THEN jsonb_build_object('planRules',captured.rules,'planRuleVersion',1)
  ELSE jsonb_build_object('planRules',captured.rules || (snap.rule->'planRules')) END
 FROM "CourseSession" session, LATERAL (
  SELECT jsonb_object_agg(plan.id,COALESCE(
   settings."subjectRules"->('plan:'||plan.id),
   individual_tuition.rules->0,
   individual_teaching.rules->0,
   settings."subjectRules"->teaching."musicSubjectId",
   CASE WHEN settings."defaultRatio" IS NOT NULL THEN
     jsonb_build_object('mode','SHARE','value',round((settings."defaultRatio"*100)::numeric,2)) END,
   item_default.rules->0,
   CASE WHEN plan."chargeSettings"->>'providerScope'='QUALIFIED' THEN NULL
    ELSE COALESCE(prior.rule->'tuitionRules'->plan."templateIds"[1],prior.rule - 'planRules' - 'planRuleVersion') END,
   '{"mode":"UNSET"}'::jsonb)) AS rules
  FROM "CourseTemplate" teaching
  JOIN "CoursePointPlan" plan ON plan."storeId"=teaching."storeId" AND (
   plan."templateIds" && ARRAY(SELECT v.id FROM "CourseTemplate" v WHERE v."storeId"=teaching."storeId" AND v."musicSubjectId"=teaching."musicSubjectId")
   OR plan."sportsSubjectId"=teaching."musicSubjectId" OR teaching."musicSubjectId"=ANY(plan."sportsSubjectIds")
   OR EXISTS (SELECT 1 FROM "CoursePointCard" card WHERE card."storeId"=plan."storeId" AND card."planId"=plan.id
    AND (card."templateIds" && ARRAY(SELECT old.id FROM "CourseTemplate" old WHERE old."storeId"=teaching."storeId" AND old."musicSubjectId"=teaching."musicSubjectId")
     OR card."sportsSubjectId"=teaching."musicSubjectId" OR teaching."musicSubjectId"=ANY(card."sportsSubjectIds"))))
  LEFT JOIN "CourseCompensationSnapshot" prior ON prior."sessionId"=session.id AND prior."storeId"=session."storeId"
  LEFT JOIN "CourseTeacherCompensationSetting" settings ON settings."storeId"=session."storeId" AND settings."staffId"=session."coachId"
  LEFT JOIN "CourseCompensation" individual_tuition ON individual_tuition."storeId"=session."storeId"
   AND individual_tuition."staffId"=session."coachId" AND individual_tuition."templateId"=plan."templateIds"[1]
   AND jsonb_array_length(individual_tuition.rules)=1
  LEFT JOIN "CourseCompensation" individual_teaching ON individual_teaching."storeId"=session."storeId"
   AND individual_teaching."staffId"=session."coachId" AND individual_teaching."templateId"=session."templateId"
   AND jsonb_array_length(individual_teaching.rules)=1
  LEFT JOIN LATERAL (
   SELECT c.rules FROM "CourseCompensation" c JOIN "CourseTemplate" t ON t.id=c."templateId" AND t."storeId"=c."storeId"
   WHERE c."storeId"=teaching."storeId" AND c."staffId"='' AND t."musicSubjectId"=teaching."musicSubjectId"
    AND (t.id='subject_schedule_'||teaching."musicSubjectId" OR t.id=teaching.id)
    AND jsonb_array_length(c.rules)=1
   ORDER BY (t.id='subject_schedule_'||teaching."musicSubjectId") DESC LIMIT 1
  ) item_default ON true
  WHERE teaching.id=session."templateId" AND teaching."storeId"=session."storeId"
   AND (${missingPlanId}::text IS NULL OR plan.id=${missingPlanId})
 ) captured
 WHERE session."storeId"=${storeId} AND (${sessionIds}::text[] IS NULL OR session.id=ANY(${sessionIds}::text[])) AND (${requestKey}::text IS NULL OR session."requestKey"=${requestKey})
 AND snap."storeId"=session."storeId" AND snap."sessionId"=session.id AND captured.rules IS NOT NULL
 AND (${missingPlanId}::text IS NULL OR (
  jsonb_typeof(snap.rule->'planRules')='object'
  AND NOT (snap.rule->'planRules' ? ${missingPlanId}::text)
  AND snap.rule->>'historicalFeeCorrection' IS DISTINCT FROM 'true'))`;
}
