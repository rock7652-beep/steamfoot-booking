-- Append only. No message bodies, stack traces, webhook contents or actor data.
CREATE TABLE "OpsIncidentSignal" (
  "scope" text NOT NULL, "source" text NOT NULL, "code" text NOT NULL,
  "ref" text NOT NULL, "at" timestamp(3) NOT NULL,
  "ok" boolean NOT NULL,
  PRIMARY KEY ("scope","source","code","ref","ok")
);
CREATE INDEX "OpsIncidentSignal_timeline" ON "OpsIncidentSignal" ("scope","source","code","at");
ALTER TABLE "OpsIncidentSignal" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "OpsIncidentSignal" FROM PUBLIC;
-- Every failure starts a new observation interval. A closed interval followed by
-- another failure opens a new cycle under the same stable key, even after replay.
CREATE VIEW "OpsIncidentHistory" WITH (security_invoker=true) AS
WITH failures AS (
 SELECT *,lead("at") OVER(PARTITION BY scope,source,code ORDER BY "at",ref) AS next_failure
 FROM "OpsIncidentSignal" WHERE NOT ok
), checked AS (
 SELECT f.*, proof.first_ok,proof.closed_at
 FROM failures f LEFT JOIN LATERAL (
  SELECT min(s."at") first_ok,
    CASE WHEN count(DISTINCT s."at") >= 2 THEN
     min(s."at") FILTER (WHERE s."at" >= f."at"+interval '24 hours'
      AND EXISTS(SELECT 1 FROM "OpsIncidentSignal" p WHERE p.scope=f.scope AND p.source=f.source
        AND p.code=f.code AND p.ok AND p."at">f."at" AND p."at"<=s."at"-interval '1 hour'))
    END closed_at
  FROM "OpsIncidentSignal" s WHERE s.scope=f.scope AND s.source=f.source AND s.code=f.code
   AND s.ok AND s."at">f."at" AND (f.next_failure IS NULL OR s."at"<f.next_failure)
 ) proof ON true
), cycles AS (
 SELECT *,1+count(closed_at) OVER(PARTITION BY scope,source,code ORDER BY "at",ref
 ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS cycle FROM checked
)
SELECT scope,source,code,cycle::int AS cycle,min("at") AS first,max("at") AS last,
 count(*)::int AS count,(array_agg("at" ORDER BY "at" DESC))[1:10] AS recent,
 (array_agg(first_ok ORDER BY "at" DESC,ref DESC))[1] AS verified,max(closed_at) AS closed
FROM cycles GROUP BY scope,source,code,cycle;
REVOKE ALL ON "OpsIncidentHistory" FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
 IF EXISTS(SELECT FROM pg_roles WHERE rolname=r) THEN
  EXECUTE format('REVOKE ALL ON "OpsIncidentSignal", "OpsIncidentHistory" FROM %I',r);
 END IF;
 END LOOP;
END $$;
