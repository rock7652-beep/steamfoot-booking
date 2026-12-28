-- Closing an incident now needs proof about that incident. "via" says what a success proves:
--   task   the failed work item itself was completed by an automatic retry
--   path   the same operation ran again successfully (needs two, one hour apart, 24 h after the failure)
--   review an HQ admin checked it and closed it
-- NULL is an unrelated or legacy success and never closes anything. Closures are derived, so incidents
-- that an unrelated success had closed reopen by themselves; no row is rewritten.
-- Additive and backward compatible: the previous release keeps working and simply stops closing incidents.
ALTER TABLE "OpsIncidentSignal" ADD COLUMN "via" text
  CONSTRAINT "OpsIncidentSignal_via_check" CHECK ("via" IS NULL OR ("ok" AND "via" IN ('task','path','review')));

CREATE OR REPLACE VIEW "OpsIncidentHistory" WITH (security_invoker=true) AS
WITH usable AS (
 -- Sorted once per incident; the cost stays linear in the journal.
 SELECT s.*,count(*) FILTER (WHERE NOT ok) OVER(PARTITION BY scope,source,code ORDER BY "at",ok,ref) AS episode
 FROM "OpsIncidentSignal" s WHERE (NOT ok OR via='path')
 -- An AI reply first journaled as a generic ERROR is superseded by its exact validation finding.
 AND NOT (code='ERROR' AND NOT ok AND EXISTS(SELECT 1 FROM "OpsIncidentSignal" d WHERE d.scope=s.scope AND d.source=s.source
   AND d.ref=s.ref AND NOT d.ok AND d.code<>'ERROR'))
), timed AS (
 SELECT *,min("at") FILTER (WHERE NOT ok) OVER(PARTITION BY scope,source,code,episode) AS failed FROM usable WHERE episode>0
), paths AS (
 SELECT *,min("at") FILTER (WHERE via='path' AND "at">failed) OVER(PARTITION BY scope,source,code,episode) AS first_ok FROM timed
), failures AS (
 SELECT scope,source,code,episode,min(ref) FILTER (WHERE NOT ok) AS ref,min(failed) AS "at",
  min(first_ok) AS first_ok,
  min("at") FILTER (WHERE via='path' AND "at">=failed+interval '24 hours' AND "at">=first_ok+interval '1 hour') AS path_at
 FROM paths GROUP BY scope,source,code,episode
), checked AS (
 -- A task or a review names the exact failure it settles; a failure nobody saw stays open.
 SELECT f.*,CASE WHEN t.via='task' THEN greatest(t."at",f."at") END AS task_at,
  CASE WHEN t.via='review' THEN greatest(t."at",f."at") END AS review_at,
  lead(f."at") OVER(PARTITION BY f.scope,f.source,f.code ORDER BY f.episode) AS next_failure
 FROM failures f
 LEFT JOIN "OpsIncidentSignal" t ON t.scope=f.scope AND t.source=f.source AND t.code=f.code AND t.ref=f.ref AND t.ok AND t.via IN ('task','review')
), settled AS (
 -- A verified path also settles every earlier failure of the same incident.
 SELECT c.*,least(task_at,review_at,min(path_at) OVER later) AS done
 FROM checked c WINDOW later AS (PARTITION BY scope,source,code ORDER BY episode DESC ROWS UNBOUNDED PRECEDING)
), closing AS (
 SELECT s.*,CASE WHEN bool_and(done IS NOT NULL) OVER upto AND (next_failure IS NULL OR max(done) OVER upto<next_failure)
  THEN max(done) OVER upto END AS closed_at
 FROM settled s WINDOW upto AS (PARTITION BY scope,source,code ORDER BY episode ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
), cycles AS (
 SELECT *,1+count(closed_at) OVER(PARTITION BY scope,source,code ORDER BY episode ROWS UNBOUNDED PRECEDING)
  -(closed_at IS NOT NULL)::int AS cycle FROM closing
)
SELECT scope,source,code,cycle::int AS cycle,min("at") AS first,max("at") AS last,
 count(*)::int AS count,(array_agg("at" ORDER BY "at" DESC))[1:10] AS recent,
 (array_agg(first_ok ORDER BY episode DESC))[1] AS verified,max(closed_at) AS closed,
 CASE WHEN max(closed_at) IS NULL THEN NULL WHEN bool_or(done IS NOT DISTINCT FROM review_at AND task_at IS NULL) THEN 'review'
  WHEN bool_and(task_at IS NOT NULL) THEN 'task' ELSE 'path' END AS how,
 count(*) FILTER (WHERE done IS NULL)::int AS unsettled
FROM cycles GROUP BY scope,source,code,cycle;
