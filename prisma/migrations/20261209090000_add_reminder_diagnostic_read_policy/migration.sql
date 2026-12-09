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

GRANT USAGE ON SCHEMA public TO steamfoot_reminder_diagnostic;
GRANT SELECT (id, "jobName", status, "startedAt", "finishedAt", "bookingsScanned", sent, skipped, failed, summary)
  ON TABLE public."CronRunLog" TO steamfoot_reminder_diagnostic;

CREATE POLICY reminder_diagnostics_select ON public."CronRunLog"
  FOR SELECT TO steamfoot_reminder_diagnostic
  USING ("jobName" = 'reminders');

COMMIT;
