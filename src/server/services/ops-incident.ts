import "server-only";
import {inferCause} from "./ops-diagnosis";
import {prisma} from "@/lib/db";
import {firstCase,opsVisible,type OpsRow} from "@/lib/ops-incident";

// Only the local classifier sees a limited sample. Never return raw text. Keep an unknown scope
// separate from every known store. Reports are observations, not write commands.
export async function readOps(role:string,scope:string|null,storeView:boolean){
 if(!opsVisible(role,scope,storeView))return null;
 try{
  const rows=await prisma.$queryRaw<(OpsRow & {sample?:string|null})[]>`
  WITH grouped AS (
   SELECT h.*,row_number() OVER(PARTITION BY scope,source,code ORDER BY cycle DESC) AS position,
   array_agg(closed) FILTER(WHERE closed IS NOT NULL) OVER(PARTITION BY scope,source,code ORDER BY cycle DESC ROWS BETWEEN CURRENT ROW AND UNBOUNDED FOLLOWING) AS closures
   FROM "OpsIncidentHistory" h
  )
  SELECT g.source,g.code,g.scope,g.cycle,g.closed,g.verified,g.closures,
    CASE WHEN g.source IN ('AI 客服 · LINE','AI 客服 · Messenger','AI 關懷','AI 試用') THEN ARRAY(
      SELECT DISTINCT f->>'code' FROM "OpsIncidentSignal" j JOIN "StoreAiTrialLog" l
       ON l.id=j.ref AND l."storeId"=j.scope
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(l.diagnostics->'failures')='array'
        THEN l.diagnostics->'failures' ELSE '[]'::jsonb END) f
      WHERE j.source=g.source AND j.code=g.code AND j.scope=g.scope AND NOT j.ok AND j."at">=g.first
       AND f->>'code' IN ('OPERATION_CLAIM','UNAPPROVED_PRICE')
    ) END AS findings,
    EXISTS(SELECT FROM "CronRunLog" retry JOIN "OpsIncidentSignal" original ON original.ref=retry.summary->>'retryOf'
      WHERE g.source='排程 · reminders' AND original.source=g.source AND original.scope=g.scope AND original.code=g.code
        AND original."at"=g.last AND NOT original.ok AND retry."jobName"='reminders' AND retry.status='OK') AS recovered,
    CASE WHEN g.source='系統' THEN (
      SELECT left(e.message,1200) FROM "OpsIncidentSignal" j JOIN "ErrorLog" e ON e.id=j.ref
      WHERE j.source=g.source AND j.code=g.code AND j.scope=g.scope AND NOT j.ok AND j."at"=g.last
       AND coalesce(e."storeId",'')=g.scope ORDER BY j.ref DESC LIMIT 1
    ) END AS sample,s.name AS store,
    CASE s."industryModule"::text WHEN 'STEAMFOOT' THEN '蒸足' WHEN 'BEAUTY' THEN '美業' WHEN 'SPA' THEN 'SPA'
    WHEN 'COURSE' THEN coalesce((SELECT string_agg(CASE e."featureKey" WHEN 'business.music' THEN '音樂' ELSE '運動舞蹈' END,'／' ORDER BY e."featureKey")
       FROM "StoreFeatureEntitlement" e WHERE e."storeId"=s.id AND e.status='ENABLED'
       AND e."featureKey" IN ('business.music','business.fitness')
       AND (e."startsAt" IS NULL OR e."startsAt"<=now()) AND (e."expiresAt" IS NULL OR e."expiresAt">now())), '課程') END AS industry,g.count,g.first,g.last,g.recent
  FROM grouped g LEFT JOIN "Store" s ON g.scope=s.id WHERE g.position=1 ORDER BY g.closed NULLS FIRST,g.last DESC`;
  return {rows:rows.map(({sample,...row})=>sample?{...row,hypothesis:inferCause(sample)}:row),available:true};
 }catch{return {rows:[],available:false};}
}

// The same source rows can be scanned on every retry. Only signals related to
// a failure are retained. The statement inserts all sources atomically.
export async function collectOps(){
 const since=new Date(Date.now()-7*86400000);
 const stale=new Date(Date.now()-1800000);
 return prisma.$executeRaw`
 WITH audit_failures AS (
   SELECT id, payload->>'storeId' tenant,"createdAt" FROM "OperationAuditOutbox"
   WHERE attempts>0 AND ("deliveredAt" IS NULL OR "deliveredAt">=${since}) AND payload->>'storeId' IS NOT NULL
 ), audit_targets AS (
   SELECT tenant,id FROM audit_failures
   UNION SELECT h.scope,j.ref FROM "OpsIncidentHistory" h JOIN "OpsIncidentSignal" j
    ON j.scope=h.scope AND j.source=h.source AND j.code=h.code AND NOT j.ok AND j."at">=h.first
    WHERE h.source='操作稽核' AND h.code='AUDIT' AND h.closed IS NULL
 ), events(source,code,tenant,at_time,ref,ok) AS (
   SELECT '操作稽核','AUDIT',tenant,timezone('UTC',now()),id,false FROM audit_failures
   UNION ALL
   SELECT '操作稽核','AUDIT',t.tenant,timezone('UTC',now()),
     'check-'||floor(extract(epoch from now())/3600)::text,true
   FROM audit_targets t LEFT JOIN "OperationAuditOutbox" o ON o.id=t.id
   LEFT JOIN "AuditLog" a ON a.id='audit-outbox:'||t.id AND a."storeId"=t.tenant
     AND a.action=o.payload->>'action' AND a."targetId"=o.payload->>'targetId'
     AND a."targetType"=o.payload->>'targetType' AND a."actorUserId"=o.payload->>'actorUserId'
   GROUP BY t.tenant HAVING bool_and(o."deliveredAt" IS NOT NULL AND a.id IS NOT NULL)
   UNION ALL
   SELECT '系統',CASE WHEN metadata->>'incident' IN ('POOL_WAIT','TX_EXPIRED','TX_LOST','READINESS_CHECK')
     THEN metadata->>'incident' ELSE category END,coalesce("storeId",''),"createdAt",id,false
   FROM "ErrorLog" WHERE "createdAt">=${since}
     AND NOT ("storeId" IS NULL AND category IN ('UNKNOWN','DB_CONNECTION') AND
       (extract(epoch from "createdAt")*1000)::bigint=ANY(${[...firstCase.originalTimes]}::bigint[]))
     AND NOT (coalesce(metadata->>'operation','')='sports_sync' AND coalesce(metadata->>'incident','') IN ('POOL_WAIT','TX_EXPIRED','TX_LOST','READINESS_CHECK')
       AND EXISTS(SELECT FROM "Store" s WHERE s.id="ErrorLog"."storeId" AND s.slug='silverlily'))
   UNION ALL SELECT 'OPS-1800','CALENDAR',s.id,e."createdAt",e.id,false FROM "ErrorLog" e JOIN "Store" s ON s.id=e."storeId"
     WHERE s.slug='silverlily' AND e."createdAt">=${since} AND e.metadata->>'operation'='sports_sync'
     AND e.metadata->>'incident' IN ('POOL_WAIT','TX_EXPIRED','TX_LOST','READINESS_CHECK')
   UNION ALL SELECT 'OPS-1800','CALENDAR',s.id,to_timestamp(t/1000.0) AT TIME ZONE 'UTC','seed-'||t,false
     FROM "Store" s CROSS JOIN unnest(${[...firstCase.originalTimes]}::bigint[]) t WHERE s.slug='silverlily'
   UNION ALL SELECT '排程 · '||"jobName",'RUN','',"startedAt",id,status='OK'
     FROM "CronRunLog" WHERE "startedAt">=${since} AND (status IN ('FAILED','PARTIAL','OK') OR (status='STARTED' AND "startedAt"<${stale}))
   UNION ALL SELECT channel::text,'FAILED',"storeId",coalesce("sentAt","createdAt"),id,status='SENT'
     FROM "MessageLog" WHERE "createdAt">=${since} AND status IN ('FAILED','SENT')
       AND NOT(channel='LINE' AND status='FAILED' AND coalesce("errorMessage",'') ILIKE '%monthly limit%')
   UNION ALL SELECT CASE WHEN type='STORE_MANAGER_REPORT' THEN '智慧店長日報' ELSE '店長通知' END,
     'FAILED',"storeId",coalesce("sentAt","createdAt"),id,status='SENT'
     FROM "ManagerNotificationLog" WHERE "createdAt">=${since} AND status IN ('FAILED','SENT')
       AND NOT(status='FAILED' AND coalesce("errorMessage",'') ILIKE '%monthly limit%')
   UNION ALL SELECT 'LINE','LINE_QUOTA',"storeId",coalesce("sentAt","createdAt"),'msg-'||id,status='SENT'
     FROM "MessageLog" WHERE "createdAt">=${since} AND channel='LINE'
      AND (status='SENT' OR (status='FAILED' AND "errorMessage" ILIKE '%monthly limit%'))
   UNION ALL SELECT 'LINE','LINE_QUOTA',"storeId",coalesce("sentAt","createdAt"),'mgr-'||id,status='SENT'
     FROM "ManagerNotificationLog" WHERE "createdAt">=${since}
      AND (status='SENT' OR (status='FAILED' AND "errorMessage" ILIKE '%monthly limit%'))
   UNION ALL SELECT '方案啟用','FAILED',"storeId","createdAt",id,status='SENT' FROM "PlanActivationNotification" WHERE "createdAt">=${since} AND status IN ('FAILED','SENT') AND NOT(status='FAILED' AND coalesce("errorMessage",'') ILIKE '%monthly limit%')
   UNION ALL SELECT 'LINE','LINE_QUOTA',"storeId","createdAt",'PlanActivationNotification-'||id,false FROM "PlanActivationNotification" WHERE "createdAt">=${since} AND status='FAILED' AND "errorMessage" ILIKE '%monthly limit%'
   UNION ALL SELECT '剩餘堂數','FAILED',"storeId",coalesce("sentAt","createdAt"),id,status='SENT' FROM "SessionBalanceNotification" WHERE "createdAt">=${since} AND status IN ('FAILED','SENT') AND NOT(status='FAILED' AND coalesce("errorMessage",'') ILIKE '%monthly limit%')
   UNION ALL SELECT 'LINE','LINE_QUOTA',"storeId","createdAt",'SessionBalanceNotification-'||id,false FROM "SessionBalanceNotification" WHERE "createdAt">=${since} AND status='FAILED' AND "errorMessage" ILIKE '%monthly limit%'
   UNION ALL SELECT '體驗關懷','FAILED',"storeId",coalesce("sentAt","createdAt"),id,status='SENT' FROM "TrialCareLog" WHERE "createdAt">=${since} AND status IN ('FAILED','SENT') AND NOT(status='FAILED' AND coalesce(reason,'') ILIKE '%monthly limit%')
   UNION ALL SELECT 'LINE','LINE_QUOTA',"storeId","createdAt",'TrialCareLog-'||id,false FROM "TrialCareLog" WHERE "createdAt">=${since} AND status='FAILED' AND reason ILIKE '%monthly limit%'
   UNION ALL SELECT 'Messenger 授權','FAILED',"storeId","createdAt",id,status='COMPLETED' FROM "MessengerAuditRun" WHERE "createdAt">=${since} AND status IN ('FAILED','COMPLETED_WITH_ERRORS','COMPLETED')
   UNION ALL SELECT '品牌 AI','ERROR','',"createdAt",md5("webhookEventId"),outcome='ANSWER' FROM "BrandAiReplyLog" WHERE "createdAt">=${since} AND outcome IN ('ERROR','ANSWER')
   UNION ALL SELECT '數位管家 · '||provider::text,'ERROR',"storeId","createdAt",id,outcome IN ('COMPLETED','SENT') FROM "DigitalButlerExecutionLog" WHERE "createdAt">=${since} AND outcome IN ('ERROR','FAILED','COMPLETED','SENT')
   UNION ALL SELECT CASE channel WHEN 'LINE' THEN 'AI 客服 · LINE' WHEN 'CARE' THEN 'AI 關懷' WHEN 'TRIAL' THEN 'AI 試用' WHEN 'MESSENGER' THEN 'AI 客服 · Messenger' ELSE '門市 AI · '||channel END,'ERROR',"storeId","createdAt" AT TIME ZONE 'UTC',id,outcome='ANSWER' FROM "StoreAiTrialLog" WHERE (outcome<>'ANSWER' OR channel NOT IN ('LINE','MESSENGER') OR diagnostics->>'delivered'='true') AND "createdAt">=${since} AND outcome IN ('ERROR','FAILED','ANSWER')
 ), affected AS (
   SELECT tenant,source,code,min(at_time) first_failure FROM events f WHERE NOT ok
    AND NOT EXISTS(SELECT FROM "OpsIncidentSignal" j WHERE j.scope=f.tenant AND j.source=f.source AND j.code=f.code AND j.ref=f.ref AND NOT j.ok)
    GROUP BY 1,2,3
   UNION ALL SELECT scope,source,code,last FROM "OpsIncidentHistory" WHERE closed IS NULL
 )
 INSERT INTO "OpsIncidentSignal" (scope,source,code,"at",ref,ok)
 SELECT tenant,source,code,at_time,ref,ok FROM events e
 WHERE NOT ok OR EXISTS(SELECT FROM affected a WHERE a.tenant=e.tenant AND a.source=e.source AND a.code=e.code AND a.first_failure<e.at_time)
 ORDER BY tenant,source,code,ref,ok ON CONFLICT DO NOTHING`;
}
