BEGIN;
SET LOCAL lock_timeout = '3s';

-- The reviewed starting point is an RLS-enabled private table with no policies.
LOCK TABLE public."CronRunLog" IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class
    WHERE oid = 'public."CronRunLog"'::regclass AND relrowsecurity
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy
    WHERE polrelid = 'public."CronRunLog"'::regclass
  ) THEN
    RAISE EXCEPTION 'Unexpected CronRunLog RLS configuration';
  END IF;
END
$$;

-- Provision the operator's login separately. This role has no credentials.
CREATE ROLE steamfoot_reminder_diagnostic
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE ROLE steamfoot_reminder_diagnostic_view_owner
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;

DO $$
BEGIN
  IF pg_catalog.has_table_privilege(
      'steamfoot_reminder_diagnostic', 'public."CronRunLog"', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
    ) OR pg_catalog.has_any_column_privilege(
      'steamfoot_reminder_diagnostic', 'public."CronRunLog"', 'SELECT,INSERT,UPDATE,REFERENCES'
    ) THEN
    RAISE EXCEPTION 'Unexpected existing privileges for the reminder diagnostic role';
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO steamfoot_reminder_diagnostic_view_owner;
GRANT SELECT (id, "jobName", status, "startedAt", "finishedAt", "bookingsScanned", sent, skipped, failed, summary)
  ON TABLE public."CronRunLog" TO steamfoot_reminder_diagnostic_view_owner;

CREATE POLICY reminder_diagnostics_select ON public."CronRunLog"
  FOR SELECT TO steamfoot_reminder_diagnostic_view_owner
  USING ("jobName" = 'reminders');

-- The view uses the owner's narrowly scoped table privileges and RLS policy.
-- The operator gets neither the owner's membership nor any base-table grant.
CREATE SCHEMA reminder_diagnostics;
REVOKE ALL ON SCHEMA reminder_diagnostics FROM PUBLIC;
GRANT USAGE ON SCHEMA reminder_diagnostics TO steamfoot_reminder_diagnostic;
GRANT USAGE, CREATE ON SCHEMA reminder_diagnostics TO steamfoot_reminder_diagnostic_view_owner;

CREATE VIEW reminder_diagnostics.reminder_runs WITH (security_barrier = true) AS
SELECT id, status, "startedAt", "finishedAt", "bookingsScanned", sent, skipped, failed,
       CASE WHEN pg_catalog.jsonb_typeof(summary #> '{courseReminders,failedStores}') = 'number'
         THEN summary #> '{courseReminders,failedStores}'
         ELSE '0'::jsonb
       END AS "failedCourseStores"
FROM public."CronRunLog"
WHERE "jobName" = 'reminders';

REVOKE ALL ON TABLE reminder_diagnostics.reminder_runs FROM PUBLIC;
GRANT SELECT ON TABLE reminder_diagnostics.reminder_runs TO steamfoot_reminder_diagnostic;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_namespace AS n
    CROSS JOIN LATERAL pg_catalog.aclexplode(n.nspacl) AS acl
    WHERE n.nspname = 'reminder_diagnostics'
      AND acl.grantee NOT IN (n.nspowner, 'steamfoot_reminder_diagnostic'::regrole,
        'steamfoot_reminder_diagnostic_view_owner'::regrole)
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS v
    CROSS JOIN LATERAL pg_catalog.aclexplode(v.relacl) AS acl
    WHERE v.oid = 'reminder_diagnostics.reminder_runs'::regclass
      AND acl.grantee NOT IN (v.relowner, 'steamfoot_reminder_diagnostic'::regrole)
  ) THEN
    RAISE EXCEPTION 'Unexpected default grants on the reminder diagnostic interface';
  END IF;
END
$$;

GRANT steamfoot_reminder_diagnostic_view_owner TO CURRENT_USER;
ALTER VIEW reminder_diagnostics.reminder_runs OWNER TO steamfoot_reminder_diagnostic_view_owner;
REVOKE steamfoot_reminder_diagnostic_view_owner FROM CURRENT_USER;
REVOKE CREATE ON SCHEMA reminder_diagnostics FROM steamfoot_reminder_diagnostic_view_owner;

COMMIT;
