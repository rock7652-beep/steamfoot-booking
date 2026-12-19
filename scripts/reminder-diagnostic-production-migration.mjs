import {
  createSingleProductionMigrationScope,
  otherProductionMigrationHistoryFingerprint,
} from "./single-production-migration-scope.mjs";

export const REMINDER_DIAGNOSTIC_MIGRATION = "20261209090000_add_reminder_diagnostic_read_policy";
export const REMINDER_DIAGNOSTIC_MIGRATION_FILE = `prisma/migrations/${REMINDER_DIAGNOSTIC_MIGRATION}/migration.sql`;
export const REMINDER_DIAGNOSTIC_CHECKSUM = "06941632e4c618c8ef145af6d437552ed4a597fac13531f54b6a3ecdd74dd72a";
export const REMINDER_RETRY_LINKS_MIGRATION = "20261209100000_add_reminder_retry_diagnostic_links";
export const REMINDER_RETRY_LINKS_MIGRATION_FILE = `prisma/migrations/${REMINDER_RETRY_LINKS_MIGRATION}/migration.sql`;
export const REMINDER_RETRY_LINKS_CHECKSUM = "f0d8f8496894147dcfc3a4601ce255134049433d3db3c24eed147dc42b7f2c2e";

const expectedView = `
  SELECT id, status, "startedAt", "finishedAt", "bookingsScanned", sent, skipped, failed,
  CASE WHEN (jsonb_typeof((summary #> '{courseReminders,failedStores}'::text[])) = 'number'::text)
  THEN (summary #> '{courseReminders,failedStores}'::text[]) ELSE '0'::jsonb END AS "failedCourseStores"
  FROM public."CronRunLog" WHERE ("jobName" = 'reminders'::text);
`.trim().replace(/\s+/g, " ");

const expectedRetryLinksView = `
  SELECT retry.id, prior.id AS "retryOf" FROM (public."CronRunLog" retry JOIN public."CronRunLog" prior
  ON ((prior.id = (retry.summary ->> 'retryOf'::text)))) WHERE ((retry."jobName" = 'reminders'::text)
  AND (prior."jobName" = 'reminders'::text) AND (retry."startedAt" > prior."startedAt")
  AND ((retry.summary ->> 'retryReason'::text) = ANY (ARRAY['PRIOR_FAILED'::text, 'PRIOR_STUCK'::text, 'PRIOR_COURSE_STORE_FAILED'::text])));
`.trim().replace(/\s+/g, " ");

export function isReminderDiagnosticDirectConnection(value, projectRef) {
  try {
    const url = new URL(value);
    const direct = url.hostname === `db.${projectRef}.supabase.co` && url.username === "postgres";
    const sessionPooler = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname)
      && url.username === `postgres.${projectRef}`;
    return ["postgres:", "postgresql:"].includes(url.protocol)
      && url.port === "5432" && (direct || sessionPooler)
      && ["require", "verify-ca", "verify-full"].includes(url.searchParams.get("sslmode"))
      && !["host", "hostaddr", "port", "user", "password", "dbname", "options", "pgbouncer"].some(
        (param) => url.searchParams.has(param),
      )
      && (!url.searchParams.has("schema") || url.searchParams.get("schema") === "public");
  } catch {
    return false;
  }
}

async function inspect(tx) {
  const [state] = await tx.$queryRawUnsafe(`
    WITH identities AS MATERIALIZED (
      SELECT (SELECT oid FROM pg_roles WHERE rolname = 'steamfoot_reminder_diagnostic') AS reader,
             (SELECT oid FROM pg_roles WHERE rolname = 'steamfoot_reminder_diagnostic_view_owner') AS view_owner
    )
    SELECT t.relrowsecurity AS rls,
      (SELECT count(*)::int FROM pg_policy WHERE polrelid = t.oid) AS policies,
      EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = t.oid
        AND p.polname = 'reminder_diagnostics_select' AND p.polcmd = 'r' AND p.polpermissive
        AND p.polroles = ARRAY[i.view_owner::oid]
        AND pg_get_expr(p.polqual, p.polrelid) = '("jobName" = ''reminders''::text)') AS policy_matches,
      i.reader IS NOT NULL OR i.view_owner IS NOT NULL AS roles_present,
      (SELECT count(*)::int FROM pg_roles WHERE oid IN (i.reader, i.view_owner)
        AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
      ) = 2 AS roles_safe,
      n.oid IS NOT NULL AS schema_present,
      has_schema_privilege(i.view_owner, n.oid, 'USAGE')
        AND NOT has_schema_privilege(i.view_owner, n.oid, 'CREATE')
        AND NOT EXISTS (SELECT 1 FROM pg_auth_members m
          WHERE m.roleid = i.view_owner AND m.member = current_user::regrole
          AND (m.set_option OR m.inherit_option OR m.grantor = current_user::regrole)) AS owner_privileges_expected,
      pg_get_viewdef(v.oid, false) AS view_definition,
      v.relkind = 'v' AND v.relowner = i.view_owner
        AND 'security_barrier=true' = ANY(v.reloptions)
        AND NOT 'security_invoker=true' = ANY(v.reloptions) AS view_owner_safe,
      has_schema_privilege(i.reader, n.oid, 'USAGE') AND NOT has_schema_privilege(i.reader, n.oid, 'CREATE')
        AND has_table_privilege(i.reader, v.oid, 'SELECT')
        AND NOT has_table_privilege(i.reader, v.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,SELECT WITH GRANT OPTION')
        AND NOT has_any_column_privilege(i.reader, t.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
        AND NOT has_table_privilege(i.reader, t.oid, 'DELETE,TRUNCATE,TRIGGER')
        AND NOT pg_has_role(i.reader, i.view_owner, 'MEMBER') AS reader_safe,
      NOT EXISTS (SELECT 1 FROM aclexplode(n.nspacl) a
        WHERE a.grantee NOT IN (n.nspowner, i.reader::oid, i.view_owner::oid))
        AND NOT EXISTS (SELECT 1 FROM aclexplode(v.relacl) a
          WHERE a.grantee NOT IN (i.reader::oid, i.view_owner::oid)) AS acl_safe,
      NOT EXISTS (SELECT 1 FROM aclexplode(t.relacl) a WHERE a.grantee = 0)
        AND NOT EXISTS (SELECT 1 FROM pg_attribute c CROSS JOIN LATERAL aclexplode(c.attacl) a
          WHERE c.attrelid = t.oid AND a.grantee = 0) AS no_public_table_grants,
      NOT EXISTS (SELECT 1 FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
        WHERE d.defaclrole = current_user::regrole AND d.defaclnamespace = 0
          AND d.defaclobjtype IN ('r', 'n') AND a.grantee NOT IN (0, d.defaclrole)) AS safe_defaults
    FROM pg_class t CROSS JOIN identities i
    LEFT JOIN pg_namespace n ON n.nspname = 'reminder_diagnostics'
    LEFT JOIN pg_class v ON v.relnamespace = n.oid AND v.relname = 'reminder_runs'
    WHERE t.oid = 'public."CronRunLog"'::regclass
  `);
  const ledger = await tx.$queryRawUnsafe(`
    SELECT checksum, finished_at, rolled_back_at, applied_steps_count
    FROM public._prisma_migrations WHERE migration_name = $1
  `, REMINDER_DIAGNOSTIC_MIGRATION);
  const [unresolved] = await tx.$queryRawUnsafe(`
    SELECT EXISTS (SELECT 1 FROM public._prisma_migrations
      WHERE finished_at IS NULL AND rolled_back_at IS NULL) AS found
  `);
  return { state, ledger, unresolved: unresolved.found };
}

function verifiedApplied({ state, ledger, unresolved }) {
  return !unresolved && verifiedLedger(ledger, REMINDER_DIAGNOSTIC_CHECKSUM)
    && state?.rls && state.policies === 1 && state.policy_matches && state.roles_safe
    && state.view_owner_safe && state.reader_safe && state.acl_safe && state.no_public_table_grants
    && state.view_definition?.trim().replace(/\s+/g, " ") === expectedView;
}

function verifiedLedger(ledger, checksum) {
  const [row] = ledger;
  return ledger.length === 1 && row.checksum === checksum && row.finished_at !== null
    && row.rolled_back_at === null && row.applied_steps_count === 1;
}

async function inspectRetryLinks(tx) {
  const [view] = await tx.$queryRawUnsafe(`
    SELECT pg_get_viewdef(v.oid, false) AS definition,
      v.relkind = 'v' AND v.relowner = 'steamfoot_reminder_diagnostic_view_owner'::regrole
        AND 'security_barrier=true' = ANY(v.reloptions)
        AND NOT 'security_invoker=true' = ANY(v.reloptions) AS owner_safe,
      has_table_privilege('steamfoot_reminder_diagnostic', v.oid, 'SELECT')
        AND NOT has_table_privilege('steamfoot_reminder_diagnostic', v.oid,
          'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,SELECT WITH GRANT OPTION') AS reader_safe,
      NOT EXISTS (SELECT 1 FROM aclexplode(v.relacl) a
        WHERE a.grantee NOT IN (v.relowner, 'steamfoot_reminder_diagnostic'::regrole))
        AND NOT EXISTS (SELECT 1 FROM pg_attribute c CROSS JOIN LATERAL aclexplode(c.attacl) a
          WHERE c.attrelid = v.oid) AS acl_safe
    FROM pg_class v WHERE v.oid = to_regclass('reminder_diagnostics.reminder_retry_links')
  `);
  const ledger = await tx.$queryRawUnsafe(`
    SELECT checksum, finished_at, rolled_back_at, applied_steps_count
    FROM public._prisma_migrations WHERE migration_name = $1
  `, REMINDER_RETRY_LINKS_MIGRATION);
  return { view, ledger };
}

function verifiedRetryLinks({ view, ledger }) {
  return verifiedLedger(ledger, REMINDER_RETRY_LINKS_CHECKSUM)
    && view?.owner_safe && view.reader_safe && view.acl_safe
    && view.definition?.trim().replace(/\s+/g, " ") === expectedRetryLinksView;
}

function reject(code) {
  throw new Error(`reminder_diagnostic_${code}`);
}

async function withMigrationScope(prisma, migration, execute) {
  const scope = createSingleProductionMigrationScope(migration);
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL search_path = pg_catalog");
      const [lock] = await tx.$queryRawUnsafe("SELECT pg_try_advisory_xact_lock(20261209090000::bigint) AS locked");
      if (!lock.locked) reject("lock_unavailable");
      return execute(tx, scope.schema);
    }, { maxWait: 5000, timeout: 180000, isolationLevel: "ReadCommitted" });
  } finally {
    scope.cleanup();
  }
}

export async function runReminderDiagnosticMigration(prisma, runPrisma, log = () => {}) {
  return withMigrationScope(prisma, {
    id: REMINDER_DIAGNOSTIC_MIGRATION, file: REMINDER_DIAGNOSTIC_MIGRATION_FILE, checksum: REMINDER_DIAGNOSTIC_CHECKSUM,
  }, async (tx, schema) => {
    const before = await inspect(tx);
    if (before.unresolved) reject("failed_history_rejected");
    if (before.ledger.length > 0) {
      if (!verifiedApplied(before)) reject("applied_state_rejected");
      log("reminder_diagnostic_already_applied_verified");
      return "already-applied";
    }
    const state = before.state;
    if (!state?.rls || state.policies !== 0 || state.roles_present || state.schema_present
      || !state.no_public_table_grants || !state.safe_defaults) reject("preflight_rejected");

    const history = await otherProductionMigrationHistoryFingerprint(tx, REMINDER_DIAGNOSTIC_MIGRATION);
    log("reminder_diagnostic_preflight_verified");
    if ((await runPrisma(["migrate", "deploy", "--schema", schema])).exitCode !== 0) reject("deploy_failed");
    if (!verifiedApplied(await inspect(tx))) reject("final_schema_rejected");
    if (await otherProductionMigrationHistoryFingerprint(tx, REMINDER_DIAGNOSTIC_MIGRATION) !== history) {
      reject("unrelated_history_changed");
    }
    log("reminder_diagnostic_final_schema_and_ledger_verified");
    return "applied";
  });
}

export async function runReminderRetryLinksMigration(prisma, runPrisma, log = () => {}) {
  return withMigrationScope(prisma, {
    id: REMINDER_RETRY_LINKS_MIGRATION, file: REMINDER_RETRY_LINKS_MIGRATION_FILE, checksum: REMINDER_RETRY_LINKS_CHECKSUM,
  }, async (tx, schema) => {
    const prerequisite = await inspect(tx);
    if (!verifiedApplied(prerequisite) || !prerequisite.state.owner_privileges_expected) {
      reject("retry_links_prerequisite_rejected");
    }
    const before = await inspectRetryLinks(tx);
    if (before.ledger.length > 0) {
      if (!verifiedRetryLinks(before)) reject("retry_links_applied_state_rejected");
      log("reminder_diagnostic_retry_links_already_applied_verified");
      return "already-applied";
    }
    if (before.view || !prerequisite.state.safe_defaults) reject("retry_links_preflight_rejected");

    const history = await otherProductionMigrationHistoryFingerprint(tx, REMINDER_RETRY_LINKS_MIGRATION);
    log("reminder_diagnostic_retry_links_preflight_verified");
    if ((await runPrisma(["migrate", "deploy", "--schema", schema])).exitCode !== 0) reject("retry_links_deploy_failed");
    const after = await inspect(tx);
    if (!verifiedApplied(after) || !after.state.owner_privileges_expected || !verifiedRetryLinks(await inspectRetryLinks(tx))) {
      reject("retry_links_final_schema_rejected");
    }
    if (await otherProductionMigrationHistoryFingerprint(tx, REMINDER_RETRY_LINKS_MIGRATION) !== history) {
      reject("retry_links_unrelated_history_changed");
    }
    log("reminder_diagnostic_retry_links_final_schema_and_ledger_verified");
    return "applied";
  });
}
