BEGIN;
SET LOCAL lock_timeout = '3s';

-- Expose only verified links between two reminder runs, using the existing RLS policy.
CREATE VIEW reminder_diagnostics.reminder_retry_links WITH (security_barrier = true) AS
SELECT retry.id, prior.id AS "retryOf"
FROM public."CronRunLog" AS retry
JOIN public."CronRunLog" AS prior ON prior.id = retry.summary ->> 'retryOf'
WHERE retry."jobName" = 'reminders'
  AND prior."jobName" = 'reminders'
  AND retry."startedAt" > prior."startedAt"
  AND retry.summary ->> 'retryReason' IN ('PRIOR_FAILED', 'PRIOR_STUCK', 'PRIOR_COURSE_STORE_FAILED');

REVOKE ALL ON TABLE reminder_diagnostics.reminder_retry_links FROM PUBLIC, steamfoot_reminder_diagnostic;
GRANT SELECT ON TABLE reminder_diagnostics.reminder_retry_links TO steamfoot_reminder_diagnostic;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS v
    CROSS JOIN LATERAL pg_catalog.aclexplode(v.relacl) AS acl
    WHERE v.oid = 'reminder_diagnostics.reminder_retry_links'::regclass
      AND acl.grantee NOT IN (v.relowner, 'steamfoot_reminder_diagnostic'::regrole)
  ) THEN
    RAISE EXCEPTION 'Unexpected default grants on reminder retry links';
  END IF;
END
$$;

GRANT USAGE, CREATE ON SCHEMA reminder_diagnostics TO steamfoot_reminder_diagnostic_view_owner;
GRANT steamfoot_reminder_diagnostic_view_owner TO CURRENT_USER;
ALTER VIEW reminder_diagnostics.reminder_retry_links OWNER TO steamfoot_reminder_diagnostic_view_owner;
REVOKE steamfoot_reminder_diagnostic_view_owner FROM CURRENT_USER;
REVOKE CREATE ON SCHEMA reminder_diagnostics FROM steamfoot_reminder_diagnostic_view_owner;

COMMIT;
