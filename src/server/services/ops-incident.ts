import "server-only";
import {Prisma} from "@prisma/client";
import {inferCause} from "./ops-diagnosis";
import {prisma} from "@/lib/db";
import {AUDIT_FAST_ATTEMPTS,AUDIT_MAX_ATTEMPTS} from "./operation-audit-outbox";
import {OPS_BEAT,expectedJobs} from "./ops-heartbeat";
import {parseFailures} from "@/lib/ops-run";
import {diagnose,firstCase,groupOps,opsStats,opsVisible,type OpsClosure,type OpsRow} from "@/lib/ops-incident";

type Raw=Omit<OpsRow,"cause"|"exhausted">&{position:number;sample:string|null;notice:string|null;unconfirmed:boolean|null;
  "quotaOnly":boolean|null;runStatus:string|null;sent:number|null;skipped:number|null;failures:unknown};

/** Sanitized read model shared by the HQ page and the external watchdog. Raw text stays in this function. */
async function readIncidents(){
  const since=new Date(Date.now()-30*86400000);
  const raw=await prisma.$queryRaw<Raw[]>`
  WITH grouped AS (
   SELECT h.*,row_number() OVER(PARTITION BY scope,source,code ORDER BY cycle DESC)::int AS position,
   array_agg(closed) FILTER(WHERE closed IS NOT NULL) OVER(PARTITION BY scope,source,code ORDER BY cycle DESC ROWS BETWEEN CURRENT ROW AND UNBOUNDED FOLLOWING) AS closures
   FROM "OpsIncidentHistory" h
  )
  SELECT g.source,g.code,g.scope,g.cycle,g.closed,g.verified,g.how,g.unsettled,g.closures,g.position,g.count,g.first,g.last,g.recent,
    left(e.message,1200) AS sample,e.metadata->>'release' AS release,
    split_part(m.id,':',1) AS notice,m."errorMessage" LIKE '發送結果未確認%' AS unconfirmed,
    c.status='PARTIAL' AND coalesce((c.summary#>>'{courseReminders,failed}')::int,0)=0 AND coalesce((c.summary#>>'{courseReminders,failedStores}')::int,0)=0
      AND (SELECT bool_and(d->>'error' ILIKE '%monthly limit%') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.summary#>'{reminders,details}')='array'
        THEN c.summary#>'{reminders,details}' ELSE '[]'::jsonb END) d WHERE d->>'status'='FAILED') AS "quotaOnly",
    c.status::text AS "runStatus",c.sent,c.skipped,c.summary->'failures' AS failures,
    CASE WHEN audit.attempts>=${AUDIT_MAX_ATTEMPTS} THEN 'stopped'
         WHEN audit.attempts>=${AUDIT_FAST_ATTEMPTS} THEN 'daily' END AS "auditRetry",
    CASE WHEN g.position=1 AND g.closed IS NULL AND g.code IN ('OPERATION_CLAIM','UNAPPROVED_PRICE') AND g.source<>'品牌 AI' THEN (
      SELECT count(*)::int FROM "StoreAiTrialLog" l WHERE l."storeId"=g.scope AND l."createdAt" AT TIME ZONE 'UTC'>g.first AND l.outcome='ANSWER'
       AND l.diagnostics->'failures' @> jsonb_build_array(jsonb_build_object('code',g.code))
    ) END AS repeats,s.name AS store,
    CASE s."industryModule"::text WHEN 'STEAMFOOT' THEN '蒸足' WHEN 'BEAUTY' THEN '美業' WHEN 'SPA' THEN 'SPA'
    WHEN 'COURSE' THEN coalesce((SELECT string_agg(CASE e."featureKey" WHEN 'business.music' THEN '音樂' ELSE '運動舞蹈' END,'／' ORDER BY e."featureKey")
       FROM "StoreFeatureEntitlement" e WHERE e."storeId"=s.id AND e.status='ENABLED'
       AND e."featureKey" IN ('business.music','business.fitness')
       AND (e."startsAt" IS NULL OR e."startsAt"<=now()) AND (e."expiresAt" IS NULL OR e."expiresAt">now())), '課程') END AS industry
  FROM grouped g LEFT JOIN "Store" s ON g.scope=s.id
  LEFT JOIN LATERAL (
    SELECT max(o.attempts) AS attempts FROM "OpsIncidentSignal" j
    JOIN "OperationAuditOutbox" o ON o.id=j.ref AND o.payload->>'storeId'=j.scope
    WHERE g.code='AUDIT' AND g.position=1 AND g.closed IS NULL
      AND j.scope=g.scope AND j.source=g.source AND j.code=g.code AND NOT j.ok
      AND j."at" BETWEEN g.first AND g.last AND o."deliveredAt" IS NULL
  ) audit ON true
  LEFT JOIN LATERAL (SELECT j.ref FROM "OpsIncidentSignal" j WHERE j.scope=g.scope AND j.source=g.source AND j.code=g.code
    AND NOT j.ok AND j."at"=g.last ORDER BY j.ref DESC LIMIT 1) latest ON true
  LEFT JOIN "ErrorLog" e ON g.source='系統' AND e.id=latest.ref AND coalesce(e."storeId",'')=g.scope
  LEFT JOIN "MessageLog" m ON g.source='LINE' AND g.code='FAILED' AND m.id=latest.ref AND m."storeId"=g.scope
  LEFT JOIN "CronRunLog" c ON g.code='RUN' AND c.id=latest.ref
  WHERE g.position=1 OR g.closed>=${since} ORDER BY g.closed NULLS FIRST,g.last DESC LIMIT 2000`;
  const now=Date.now();
  const all=raw.map(({sample,notice,unconfirmed,quotaOnly,runStatus,sent,skipped,failures,...row})=>{
    const run=runStatus?{status:runStatus,sent,skipped,failures:parseFailures(failures)}:null;
    const cause=diagnose(row,{hypothesis:sample?inferCause(sample):null,notice,unconfirmed:!!unconfirmed,quotaOnly:!!quotaOnly,run:run?.failures});
    return {...row,cause,run,exhausted:row.auditRetry==="stopped",operation:sample?.match(/Invalid `prisma\.([$A-Za-z]+(?:\.[A-Za-z]+)?)\(\)`/)?.[1]??null};
  });
  return {
    rows:all.filter(r=>r.position===1) as OpsRow[],
    closures:all.map((r):OpsClosure=>({cause:r.cause,how:r.how??null,first:r.first,closed:r.closed??null,cycle:r.cycle,open:r.closed?null:groupOps(r,now)})),
  };
}
async function heartbeat(){
  return (await prisma.cronRunLog.findFirst({where:{id:OPS_BEAT},select:{startedAt:true}}))?.startedAt??null;
}

export async function readOps(role:string,scope:string|null,storeView:boolean){
 if(!opsVisible(role,scope,storeView))return null;
 try{
  const {rows,closures}=await readIncidents();
  return {rows,available:true,heartbeat:await heartbeat(),stats:{week:opsStats(closures,7),month:opsStats(closures,30)}};
 }catch{
  return {rows:[],available:false,heartbeat:null,stats:null};
 }
}
export type OpsRead=NonNullable<Awaited<ReturnType<typeof readOps>>>;

/** For the independent watchdog. No store, customer, message or actor: its issues are public. */
export async function readOpsHealth(){
  const last=await heartbeat();
  const {rows}=await readIncidents();
  return {heartbeat:last,rows};
}

/**
 * HQ confirms an incident the system cannot prove by itself. It only marks the journaled failures on screen as
 * reviewed; no operation is repeated, and a failure collected later stays open.
 */
export async function reviewOpsIncident(input:{scope:string;source:string;code:string;last:Date},actorUserId:string){
  return prisma.$transaction(async tx=>{
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ops-review:${input.scope}:${input.source}:${input.code}`}))`;
    const [open]=await tx.$queryRaw<Array<{cycle:number;first:Date}>>`SELECT cycle,first FROM "OpsIncidentHistory"
      WHERE scope=${input.scope} AND source=${input.source} AND code=${input.code} AND closed IS NULL AND last=${input.last}`;
    if(!open)return false;
    await tx.$executeRaw`INSERT INTO "OpsIncidentSignal"(scope,source,code,ref,"at",ok,via)
      SELECT scope,source,code,ref,timezone('UTC',now()),true,'review' FROM "OpsIncidentSignal"
      WHERE scope=${input.scope} AND source=${input.source} AND code=${input.code} AND NOT ok AND "at">=${open.first} AND "at"<=${input.last}
      ON CONFLICT (scope,source,code,ref,ok) DO UPDATE SET via='review',"at"=EXCLUDED."at" WHERE "OpsIncidentSignal".via IS NULL`;
    await tx.auditLog.create({data:{actorUserId,storeId:input.scope||null,module:"SYSTEM",targetType:"OpsIncident",
      targetId:`${input.source}:${input.code}`.slice(0,190),action:"OPS_INCIDENT_REVIEWED",summary:`總部確認維運事件結案（第 ${open.cycle} 次開案）`}});
    return true;
  });
}

/** A committed calendar occurrence was read back. A success matters only while that store's incident is open. */
export async function recordCalendarProof(storeId:string,sessionId:string,ok:boolean){
  await prisma.$executeRaw`INSERT INTO "OpsIncidentSignal"(scope,source,code,ref,"at",ok,via)
    SELECT s.id,CASE s.slug WHEN 'silverlily' THEN 'OPS-1800' ELSE '固定課' END,'CALENDAR',${sessionId}::text,timezone('UTC',now()),${ok}::boolean,${ok?"path":null}::text
    FROM "Store" s WHERE s.id=${storeId} AND (NOT ${ok}::boolean OR EXISTS(
      SELECT FROM "OpsIncidentHistory" h WHERE h.scope=s.id AND h.code='CALENDAR' AND h.closed IS NULL))
    ON CONFLICT DO NOTHING`;
}

const quota=Prisma.sql`ILIKE '%monthly limit%'`;
/** The final failure code of an AI reply that never passed its checks, else null. */
const aiCheck=Prisma.sql`CASE WHEN jsonb_typeof(diagnostics->'failures')='array' AND diagnostics->'failures'->-1->>'stage'='validation'
  THEN CASE WHEN diagnostics->'failures'->-1->>'code' IN ('OPERATION_CLAIM','UNAPPROVED_PRICE') THEN diagnostics->'failures'->-1->>'code' ELSE 'AI_CHECK' END
  ELSE 'ERROR' END`;
const aiSource=Prisma.sql`CASE channel WHEN 'LINE' THEN 'AI 客服 · LINE' WHEN 'CARE' THEN 'AI 關懷' WHEN 'TRIAL' THEN 'AI 試用' WHEN 'MSGR' THEN 'AI 客服 · Messenger' ELSE '門市 AI · '||channel END`;

/**
 * Journal new failures and the proofs that belong to them (see the migration for what each proof means).
 * Reads every source, writes only the journal, and is safe to repeat: one statement, stable keys.
 * An unrelated success is not recorded at all, so it can neither close an incident nor grow the table.
 */
export async function collectOps(){
 const since=new Date(Date.now()-7*86400000);
 const stale=new Date(Date.now()-1800000);
 return prisma.$executeRaw`
 WITH monitoring_start AS (
   INSERT INTO "CronRunLog"(id,"jobName","startedAt","finishedAt",status)
   VALUES ('ops-monitor-start','ops-monitor-start',timezone('UTC',now()),timezone('UTC',now()),'OK_EMPTY')
   ON CONFLICT (id) DO NOTHING RETURNING "startedAt"
 ), failed(source,code,tenant,at_time,ref) AS (
   SELECT '操作稽核','AUDIT',payload->>'storeId',"createdAt",id FROM "OperationAuditOutbox"
     WHERE attempts>0 AND ("deliveredAt" IS NULL OR "deliveredAt">=${since}) AND payload->>'storeId' IS NOT NULL
   UNION ALL
   SELECT '系統',CASE WHEN metadata->>'incident' IN ('POOL_WAIT','TX_EXPIRED','TX_LOST','READINESS_CHECK')
     THEN metadata->>'incident' ELSE category END,coalesce("storeId",''),"createdAt",id
   FROM "ErrorLog" WHERE "createdAt">=${since}
     AND NOT ("storeId" IS NULL AND category IN ('UNKNOWN','DB_CONNECTION') AND
       (extract(epoch from "createdAt")*1000)::bigint=ANY(${[...firstCase.originalTimes]}::bigint[]))
     AND NOT ("storeId" IS NOT NULL AND coalesce(metadata->>'operation','')='sports_sync' AND coalesce(metadata->>'incident','') IN ('POOL_WAIT','TX_EXPIRED','TX_LOST','READINESS_CHECK'))
   UNION ALL SELECT CASE s.slug WHEN 'silverlily' THEN 'OPS-1800' ELSE '固定課' END,'CALENDAR',s.id,e."createdAt",e.id FROM "ErrorLog" e JOIN "Store" s ON s.id=e."storeId"
     WHERE e."createdAt">=${since} AND e.metadata->>'operation'='sports_sync'
     AND e.metadata->>'incident' IN ('POOL_WAIT','TX_EXPIRED','TX_LOST','READINESS_CHECK')
   UNION ALL SELECT 'OPS-1800','CALENDAR',s.id,to_timestamp(t/1000.0) AT TIME ZONE 'UTC','seed-'||t
     FROM "Store" s CROSS JOIN unnest(${[...firstCase.originalTimes]}::bigint[]) t WHERE s.slug='silverlily'
   UNION ALL SELECT '排程 · '||"jobName",'RUN','',"startedAt",id
     FROM "CronRunLog" WHERE "startedAt">=${since} AND (status IN ('FAILED','PARTIAL') OR (status='STARTED' AND "startedAt"<${stale}))
     -- Stopped only by a store's LINE quota: the refused message below already opens that store's own incident.
     AND (summary @@ 'exists($.failures[*]) && !exists($.failures[*] ? (@.code != "LINE_QUOTA"))') IS NOT TRUE
   -- Silent: neither a good run nor a recorded failure within the job's own deadline.
   UNION ALL SELECT '排程 · '||l.job,'LATE','',l.at+l.minutes*interval '1 minute','late-'||l.job||'@'||extract(epoch from l.at)::bigint FROM (
     SELECT v.job,v.minutes,coalesce(
       (SELECT max(greatest(r."startedAt",r."finishedAt")) FROM "CronRunLog" r WHERE r."jobName"=v.job),
       (SELECT "startedAt" FROM "CronRunLog" WHERE id='ops-monitor-start'),
       (SELECT "startedAt" FROM monitoring_start)
     ) AS at FROM jsonb_to_recordset(${expectedJobs}::jsonb) v(job text,minutes int)
   ) l WHERE l.at+l.minutes*interval '1 minute'<timezone('UTC',now())
   UNION ALL SELECT CASE WHEN "errorMessage" ${quota} THEN 'LINE' ELSE channel::text END,CASE WHEN "errorMessage" ${quota} THEN 'LINE_QUOTA' ELSE 'FAILED' END,
     CASE WHEN "errorMessage" ${quota} AND "lineRoute"='CENTRAL' THEN '' ELSE "storeId" END,"createdAt",CASE WHEN "errorMessage" ${quota} THEN 'msg-' ELSE '' END||id FROM "MessageLog" WHERE "createdAt">=${since} AND status='FAILED'
   UNION ALL SELECT CASE WHEN "errorMessage" ${quota} THEN 'LINE' WHEN type='STORE_MANAGER_REPORT' THEN '智慧店長日報' ELSE '店長通知' END,
     CASE WHEN "errorMessage" ${quota} THEN 'LINE_QUOTA' ELSE 'FAILED' END,"storeId","createdAt",CASE WHEN "errorMessage" ${quota} THEN 'mgr-' ELSE '' END||id
     FROM "ManagerNotificationLog" WHERE "createdAt">=${since} AND status='FAILED'
   UNION ALL SELECT CASE WHEN "errorMessage" ${quota} THEN 'LINE' ELSE '方案啟用' END,CASE WHEN "errorMessage" ${quota} THEN 'LINE_QUOTA' ELSE 'FAILED' END,
     "storeId","createdAt",CASE WHEN "errorMessage" ${quota} THEN 'PlanActivationNotification-' ELSE '' END||id FROM "PlanActivationNotification" WHERE "createdAt">=${since} AND status='FAILED'
   UNION ALL SELECT CASE WHEN "errorMessage" ${quota} THEN 'LINE' ELSE '剩餘堂數' END,CASE WHEN "errorMessage" ${quota} THEN 'LINE_QUOTA' ELSE 'FAILED' END,
     "storeId","createdAt",CASE WHEN "errorMessage" ${quota} THEN 'SessionBalanceNotification-' ELSE '' END||id FROM "SessionBalanceNotification" WHERE "createdAt">=${since} AND status='FAILED'
   UNION ALL SELECT CASE WHEN reason ${quota} THEN 'LINE' ELSE '體驗關懷' END,CASE WHEN reason ${quota} THEN 'LINE_QUOTA' ELSE 'FAILED' END,
     "storeId","createdAt",CASE WHEN reason ${quota} THEN 'TrialCareLog-' ELSE '' END||id FROM "TrialCareLog" WHERE "createdAt">=${since} AND status='FAILED'
   UNION ALL SELECT 'Messenger 授權','FAILED',"storeId","createdAt",id FROM "MessengerAuditRun" WHERE "createdAt">=${since} AND status IN ('FAILED','COMPLETED_WITH_ERRORS')
   UNION ALL SELECT '品牌 AI',${aiCheck},'',"createdAt",md5("webhookEventId") FROM "BrandAiReplyLog" WHERE "createdAt">=${since} AND outcome='ERROR'
   UNION ALL SELECT '數位管家 · '||provider::text,'FAILED',"storeId","createdAt",id FROM "DigitalButlerExecutionLog" WHERE "createdAt">=${since} AND outcome IN ('ERROR','FAILED')
   UNION ALL SELECT ${aiSource},${aiCheck},"storeId","createdAt" AT TIME ZONE 'UTC',id FROM "StoreAiTrialLog" WHERE outcome IN ('ERROR','FAILED')
     AND ("createdAt">=${since} OR id IN (SELECT ref FROM "OpsIncidentSignal" WHERE code='ERROR' AND NOT ok))
 ), open_cases AS (
   SELECT scope,source,code,min(first) AS first FROM (
     SELECT scope,source,code,first FROM "OpsIncidentHistory" WHERE closed IS NULL
     UNION ALL SELECT f.tenant,f.source,f.code,f.at_time FROM failed f WHERE NOT EXISTS(SELECT FROM "OpsIncidentSignal" j
       WHERE j.scope=f.tenant AND j.source=f.source AND j.code=f.code AND j.ref=f.ref AND NOT j.ok)
   ) c GROUP BY 1,2,3
 ), pending AS (
   SELECT f.source,f.code,f.tenant,f.ref FROM failed f JOIN open_cases o ON o.scope=f.tenant AND o.source=f.source AND o.code=f.code
   UNION SELECT j.source,j.code,j.scope,j.ref FROM "OpsIncidentSignal" j JOIN open_cases o ON o.scope=j.scope AND o.source=j.source AND o.code=j.code
     WHERE NOT j.ok AND j."at">=o.first
 ), proofs(source,code,tenant,at_time,ref,via) AS (
   -- The failed item itself was completed by an existing retry.
   SELECT p.source,p.code,p.tenant,o."deliveredAt",p.ref,'task' FROM pending p JOIN "OperationAuditOutbox" o ON o.id=p.ref AND o."deliveredAt" IS NOT NULL
     JOIN "AuditLog" a ON a.id='audit-outbox:'||o.id AND a."storeId"=p.tenant AND a.action=o.payload->>'action' AND a."targetId"=o.payload->>'targetId'
      AND a."targetType"=o.payload->>'targetType' AND a."actorUserId"=o.payload->>'actorUserId' WHERE p.code='AUDIT'
   UNION ALL SELECT p.source,p.code,p.tenant,coalesce(m."sentAt",m."createdAt"),p.ref,'task' FROM pending p JOIN "MessageLog" m ON m.id=p.ref AND m."storeId"=p.tenant
     AND m.status='SENT' AND m.channel::text=p.source WHERE p.code='FAILED'
   UNION ALL SELECT p.source,p.code,p.tenant,coalesce(m."sentAt",m."createdAt"),p.ref,'task' FROM pending p JOIN "ManagerNotificationLog" m ON m.id=p.ref AND m."storeId"=p.tenant
     AND m.status='SENT' WHERE p.code='FAILED' AND p.source IN ('智慧店長日報','店長通知')
   UNION ALL SELECT p.source,p.code,p.tenant,coalesce(m."lastAttemptAt",m."createdAt"),p.ref,'task' FROM pending p JOIN "PlanActivationNotification" m ON m.id=p.ref AND m."storeId"=p.tenant
     AND m.status='SENT' WHERE p.code='FAILED' AND p.source='方案啟用'
   UNION ALL SELECT p.source,p.code,p.tenant,coalesce(m."sentAt",m."createdAt"),p.ref,'task' FROM pending p JOIN "SessionBalanceNotification" m ON m.id=p.ref AND m."storeId"=p.tenant
     AND m.status='SENT' WHERE p.code='FAILED' AND p.source='剩餘堂數'
   UNION ALL SELECT p.source,p.code,p.tenant,coalesce(m."sentAt",m."createdAt"),p.ref,'task' FROM pending p JOIN "TrialCareLog" m ON m.id=p.ref AND m."storeId"=p.tenant
     AND m.status='SENT' WHERE p.code='FAILED' AND p.source='體驗關懷'
   UNION ALL SELECT p.source,p.code,p.tenant,coalesce(r."finishedAt",r."startedAt"),p.ref,'task' FROM pending p JOIN "CronRunLog" r ON r."jobName"='reminders'
     AND r."startedAt">=${since} AND r.status='OK' AND r.summary->>'retryOf'=p.ref WHERE p.source='排程 · reminders' AND p.code='RUN'
   -- A feature-expiry notice retries in its own row.
   UNION ALL SELECT p.source,p.code,p.tenant,coalesce(r."finishedAt",r."startedAt"),p.ref,'task' FROM pending p JOIN "CronRunLog" r ON r.id=p.ref
     AND r.status='OK' WHERE p.source='排程 · feature-expiry-notice' AND p.code='RUN'
   -- The same operation ran again. Another store, channel or job never counts.
   UNION ALL SELECT '排程 · '||"jobName",c.code,'',"startedAt",CASE WHEN id LIKE 'beat:%' THEN id||'@'||to_char("startedAt",'YYYYMMDDHH24') ELSE id END,'path'
     FROM "CronRunLog" CROSS JOIN (VALUES ('RUN'),('LATE')) c(code) WHERE "startedAt">=${since} AND (status='OK' OR (c.code='LATE' AND status='OK_EMPTY'))
   UNION ALL SELECT 'LINE','LINE_QUOTA',CASE "lineRoute" WHEN 'CENTRAL' THEN '' ELSE "storeId" END,coalesce("sentAt","createdAt"),'msg-'||id,'path' FROM "MessageLog"
     WHERE "createdAt">=${since} AND channel='LINE' AND status='SENT' AND "lineRoute" IN ('STORE','CENTRAL')
   UNION ALL SELECT 'Messenger 授權','FAILED',"storeId","createdAt",id,'path' FROM "MessengerAuditRun" WHERE "createdAt">=${since} AND status='COMPLETED'
   UNION ALL SELECT '品牌 AI','ERROR','',"createdAt",md5("webhookEventId"),'path' FROM "BrandAiReplyLog" WHERE "createdAt">=${since} AND outcome='ANSWER'
   UNION ALL SELECT ${aiSource},'ERROR',"storeId","createdAt" AT TIME ZONE 'UTC',id,'path' FROM "StoreAiTrialLog" WHERE "createdAt">=${since} AND outcome='ANSWER'
     AND (channel NOT IN ('LINE','MSGR') OR diagnostics->>'delivered'='true')
 ), signals AS (
   SELECT tenant,source,code,at_time,ref,false AS ok,NULL::text AS via FROM failed
   UNION ALL SELECT e.tenant,e.source,e.code,e.at_time,e.ref,true,e.via FROM proofs e
     JOIN open_cases o ON o.scope=e.tenant AND o.source=e.source AND o.code=e.code AND e.at_time>=o.first
 )
 INSERT INTO "OpsIncidentSignal" (scope,source,code,"at",ref,ok,via)
 SELECT DISTINCT ON (tenant,source,code,ref,ok) tenant,source,code,at_time,ref,ok,via FROM signals
 ORDER BY tenant,source,code,ref,ok,via DESC NULLS LAST
 ON CONFLICT (scope,source,code,ref,ok) DO UPDATE SET via=EXCLUDED.via,"at"=EXCLUDED."at"
 WHERE "OpsIncidentSignal".ok AND "OpsIncidentSignal".via IS NULL AND EXCLUDED.via IS NOT NULL`;
}
