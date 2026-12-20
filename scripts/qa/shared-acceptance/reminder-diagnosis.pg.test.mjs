import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import {
  REMINDER_DIAGNOSTIC_MIGRATION, isReminderDiagnosticDirectConnection, runReminderDiagnosticMigration,
  REMINDER_RETRY_LINKS_MIGRATION, REMINDER_RETRY_LINKS_MIGRATION_FILE, runReminderRetryLinksMigration,
} from "../../reminder-diagnostic-production-migration.mjs";
import { createSingleProductionMigrationScope } from "../../single-production-migration-scope.mjs";
import { validateReminderMigrationJob } from "../../run-reminder-diagnostic-migration-job.mjs";
import { startPostgres } from "./disposable.mjs";
import { createOwnedRun } from "./owned-run.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const runCli = promisify(execFile);

test("the one-off runner requires a protected main dispatch and the exact approved checkout", () => {
  const sha = "a".repeat(40);
  const env = {
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REPOSITORY: "rock7652-beep/steamfoot-booking",
    GITHUB_REF: "refs/heads/main",
    GITHUB_REF_PROTECTED: "true",
    GITHUB_WORKFLOW_REF: "rock7652-beep/steamfoot-booking/.github/workflows/reminder-diagnostic-migration.yml@refs/heads/main",
    GITHUB_WORKFLOW_SHA: sha,
    GITHUB_SHA: sha,
    REMINDER_MIGRATION_APPROVED_SHA: sha,
    REMINDER_MIGRATION_CONFIRMATION: "APPLY_1730_ONLY",
  };
  assert.doesNotThrow(() => validateReminderMigrationJob(env, sha));
  const retryLinks = validateReminderMigrationJob({ ...env, REMINDER_MIGRATION_CONFIRMATION: "APPLY_1737_ONLY" }, sha);
  assert.equal(retryLinks.file, REMINDER_RETRY_LINKS_MIGRATION_FILE);
  assert.equal(retryLinks.run, runReminderRetryLinksMigration);
  for (const overrides of [
    { GITHUB_REPOSITORY: "other/steamfoot-booking" },
    { GITHUB_EVENT_NAME: "push" },
    { GITHUB_REF: "refs/heads/review" },
    { GITHUB_REF_PROTECTED: "false" },
    { GITHUB_WORKFLOW_REF: env.GITHUB_WORKFLOW_REF.replace("migration.yml", "other.yml") },
    { GITHUB_WORKFLOW_SHA: "b".repeat(40) },
  ]) {
    assert.throws(() => validateReminderMigrationJob({ ...env, ...overrides }, sha), /scope_rejected/);
  }
  assert.throws(() => validateReminderMigrationJob(env, "b".repeat(40)), /approval_rejected/);
  assert.throws(() => validateReminderMigrationJob({ ...env, REMINDER_MIGRATION_APPROVED_SHA: "b".repeat(40) }, sha), /approval_rejected/);
  assert.throws(() => validateReminderMigrationJob({ ...env, REMINDER_MIGRATION_CONFIRMATION: "APPLY_ALL" }, sha), /approval_rejected/);
});

test("reminder migration only accepts encrypted connections to the pinned project on the direct or session port", () => {
  const project = "approvedref";
  for (const url of [
    "postgresql://postgres@db.approvedref.supabase.co:5432/postgres?sslmode=require",
    "postgresql://postgres.approvedref@aws-0-region.pooler.supabase.com:5432/postgres?sslmode=verify-full",
  ]) {
    assert.equal(isReminderDiagnosticDirectConnection(url, project), true);
  }
  for (const url of [
    "postgresql://postgres.approvedref@aws-0-region.pooler.supabase.com:6543/postgres?sslmode=require",
    "postgresql://postgres.approvedref@untrusted.example:5432/postgres?sslmode=require",
    "postgresql://postgres@db.otherref.supabase.co:5432/postgres?sslmode=require",
    "postgresql://postgres@db.approvedref.supabase.co:5432/postgres?sslmode=disable",
    "postgresql://postgres@db.approvedref.supabase.co:5432/postgres?sslmode=require&host=untrusted.example",
  ]) {
    assert.equal(isReminderDiagnosticDirectConnection(url, project), false);
  }
});

test("production guard rehearses only the pinned reminder migration and verifies its own ledger entry", async () => {
  const pgBin = process.env.QA_POSTGRES_BIN || execFileSync("pg_config", ["--bindir"], { encoding: "utf8" }).trim();
  const work = await createOwnedRun(pgBin);
  let db;
  let prisma;
  try {
    db = await startPostgres(work, pgBin);
    const base = "20260525_add_cron_run_log";
    const file = join(root, "prisma", "migrations", base, "migration.sql");
    const baseScope = createSingleProductionMigrationScope({
      id: base, file, checksum: createHash("sha256").update(await readFile(file)).digest("hex"),
    });
    const runPrisma = async (args) => ({
      exitCode: await work.command(process.execPath, [join(root, "node_modules/prisma/build/index.js"), ...args]),
    });
    try {
      assert.equal((await runPrisma(["migrate", "deploy", "--schema", baseScope.schema])).exitCode, 0);
    } finally {
      baseScope.cleanup();
    }
    prisma = new PrismaClient({ datasourceUrl: work.env.DIRECT_URL });
    const guardedDeploy = (args) => {
      assert.deepEqual(args.slice(0, 3), ["migrate", "deploy", "--schema"]);
      assert.notEqual(dirname(args[3]), dirname(baseScope.schema));
      return runPrisma(args);
    };
    const noDeploy = () => assert.fail("guard called Prisma without passing preflight");
    await assert.rejects(runReminderDiagnosticMigration(prisma, noDeploy), /preflight_rejected/);
    await assert.rejects(runReminderRetryLinksMigration(prisma, noDeploy), /retry_links_prerequisite_rejected/);
    await db.query('ALTER TABLE public."CronRunLog" ENABLE ROW LEVEL SECURITY');

    const ledger = () => db.query("SELECT * FROM public._prisma_migrations ORDER BY migration_name").then(r => r.rows);
    const before = await ledger();
    assert.equal(await runReminderDiagnosticMigration(prisma, guardedDeploy), "applied");
    const after = await ledger();
    assert.equal(after.length, before.length + 1);
    assert.deepEqual(after.filter(row => row.migration_name !== REMINDER_DIAGNOSTIC_MIGRATION), before);
    assert.equal(await runReminderDiagnosticMigration(prisma, noDeploy), "already-applied");

    await db.query("CREATE VIEW reminder_diagnostics.reminder_retry_links AS SELECT 1");
    await assert.rejects(runReminderRetryLinksMigration(prisma, noDeploy), /retry_links_preflight_rejected/);
    await db.query("DROP VIEW reminder_diagnostics.reminder_retry_links");
    assert.equal(await runReminderRetryLinksMigration(prisma, guardedDeploy), "applied");
    const afterRetryLinks = await ledger();
    assert.equal(afterRetryLinks.length, after.length + 1);
    assert.deepEqual(afterRetryLinks.filter(row => row.migration_name !== REMINDER_RETRY_LINKS_MIGRATION), after);
    assert.equal(await runReminderRetryLinksMigration(prisma, noDeploy), "already-applied");
    await db.query("GRANT SELECT ON reminder_diagnostics.reminder_retry_links TO PUBLIC");
    await assert.rejects(runReminderRetryLinksMigration(prisma, noDeploy), /retry_links_applied_state_rejected/);
    await db.query("REVOKE SELECT ON reminder_diagnostics.reminder_retry_links FROM PUBLIC");

    await db.query("ALTER VIEW reminder_diagnostics.reminder_runs SET (security_barrier=false)");
    await assert.rejects(runReminderDiagnosticMigration(prisma, noDeploy), /applied_state_rejected/);
    await assert.rejects(runReminderRetryLinksMigration(prisma, noDeploy), /retry_links_prerequisite_rejected/);
  } finally {
    try {
      await prisma?.$disconnect();
      await db?.end();
    } finally {
      assert.equal(await work.destroy(), true);
    }
  }
});

test("reminder diagnosis uses private PostgreSQL, projects evidence and rejects writable roles", async () => {
  const pgBin = process.env.QA_POSTGRES_BIN || execFileSync("pg_config", ["--bindir"], { encoding: "utf8" }).trim();
  const work = await createOwnedRun(pgBin);
  let admin;
  try {
    admin = await startPostgres(work, pgBin);
    await admin.query(await readFile(join(root, "prisma/migrations/20260525_add_cron_run_log/migration.sql"), "utf8"));
    await admin.query(`
      CREATE ROLE diagnosis_reader LOGIN;
      CREATE ROLE diagnosis_other_reader LOGIN;
      CREATE ROLE diagnosis_column_writer LOGIN;
      CREATE ROLE diagnosis_inherited_writer LOGIN;
      CREATE ROLE diagnosis_delete;
      GRANT SELECT (id, "jobName", status, "startedAt", "finishedAt", "bookingsScanned", sent, skipped, failed, summary)
        ON "CronRunLog" TO diagnosis_other_reader, diagnosis_column_writer, diagnosis_inherited_writer;
      GRANT UPDATE (summary) ON "CronRunLog" TO diagnosis_column_writer;
      GRANT DELETE ON "CronRunLog" TO diagnosis_delete;
      GRANT diagnosis_delete TO diagnosis_inherited_writer;
      INSERT INTO "CronRunLog" (id, "jobName", status, "startedAt", summary, "errorMessage") VALUES
        ('fixture', 'reminders', 'PARTIAL', '2026-12-07 16:30:00',
          '{"courseReminders":{"failedStores":2,"stores":["private-phone-fixture"]}}', 'private-token-fixture'),
        ('other-job', 'other-job', 'OK', '2026-12-07 16:30:00', NULL, NULL);
    `);
    const snapshot = () => admin.query('SELECT * FROM "CronRunLog" ORDER BY id').then(({ rows }) => rows);
    const before = await snapshot();

    const diagnoseAs = (role, runId = "fixture", extraArgs = []) => {
      const url = new URL(work.env.DATABASE_URL);
      url.username = role;
      return runCli(process.execPath, ["--import", "tsx", "scripts/diagnose-reminder-run.mjs", "--run-id", runId, ...extraArgs], {
        cwd: root,
        timeout: 15000,
        env: {
          ...work.env,
          NODE_OPTIONS: "--require=" + join(root, "scripts/qa/shared-acceptance/loopback-only.cjs"),
          REMINDER_DIAGNOSTIC_READONLY_URL: url.href,
        },
      });
    };
    const expectError = (run, code) => assert.rejects(run, (error) => {
      assert.equal(error.code, 1);
      assert.equal(error.stdout, "");
      assert.ok(error.stderr.split(/\r?\n/).includes(code), error.stderr);
      return true;
    });
    await expectError(diagnoseAs("diagnosis_reader"), "REMINDER_DIAGNOSTIC_VIEW_UNAVAILABLE");

    const rlsMigration = await readFile(join(root,
      "prisma/migrations/20260722090000_enable_rls_on_remaining_application_tables/migration.sql"), "utf8");
    const enableReminderRls = rlsMigration.match(/^ALTER TABLE "CronRunLog" ENABLE ROW LEVEL SECURITY;$/m);
    assert.ok(enableReminderRls, "The fixture must enable CronRunLog RLS as the production migration does");
    await admin.query(enableReminderRls[0]);

    const readPolicyMigration = await readFile(join(root,
      "prisma/migrations/20261209090000_add_reminder_diagnostic_read_policy/migration.sql"), "utf8");
    await admin.query(`
      CREATE ROLE diagnosis_migrator CREATEROLE;
      ALTER DATABASE acceptance_test OWNER TO diagnosis_migrator;
      ALTER TABLE public."CronRunLog" OWNER TO diagnosis_migrator;
      SET ROLE diagnosis_migrator;
    `);
    try {
      await admin.query("ALTER DEFAULT PRIVILEGES GRANT USAGE ON SCHEMAS TO diagnosis_other_reader");
      await assert.rejects(admin.query(readPolicyMigration), /Unexpected default grants/);
      await admin.query("ROLLBACK; ALTER DEFAULT PRIVILEGES REVOKE USAGE ON SCHEMAS FROM diagnosis_other_reader");
      await admin.query(readPolicyMigration);
    } finally {
      await admin.query("ROLLBACK; RESET ROLE");
    }
    await admin.query("GRANT steamfoot_reminder_diagnostic TO diagnosis_reader");
    const { rows: roles } = await admin.query(`
      SELECT rolname, rolcanlogin, rolsuper, rolbypassrls FROM pg_catalog.pg_roles
      WHERE rolname IN ('steamfoot_reminder_diagnostic', 'steamfoot_reminder_diagnostic_view_owner')
      ORDER BY rolname
    `);
    assert.deepEqual(roles, ["steamfoot_reminder_diagnostic", "steamfoot_reminder_diagnostic_view_owner"].map(
      (rolname) => ({ rolname, rolcanlogin: false, rolsuper: false, rolbypassrls: false }),
    ));

    await admin.query("SET ROLE diagnosis_reader");
    try {
      const { rows } = await admin.query("SELECT id FROM reminder_diagnostics.reminder_runs ORDER BY id");
      assert.deepEqual(rows, [{ id: "fixture" }]);
      await assert.rejects(admin.query('SELECT id, summary FROM public."CronRunLog"'), { code: "42501" });
      await assert.rejects(admin.query("SELECT summary FROM reminder_diagnostics.reminder_runs"), { code: "42703" });
      await assert.rejects(admin.query("DELETE FROM reminder_diagnostics.reminder_runs"), { code: "42501" });
      const { rows: [membership] } = await admin.query(`
        SELECT pg_catalog.pg_has_role(current_user, 'steamfoot_reminder_diagnostic_view_owner', 'MEMBER') AS is_member
      `);
      assert.equal(membership.is_member, false);
    } finally {
      await admin.query("RESET ROLE");
    }
    // With no policy, even the view owner is subject to RLS.
    await admin.query('BEGIN; DROP POLICY reminder_diagnostics_select ON public."CronRunLog"; SET LOCAL ROLE diagnosis_reader;');
    try {
      assert.deepEqual((await admin.query("SELECT id FROM reminder_diagnostics.reminder_runs")).rows, []);
    } finally {
      await admin.query("ROLLBACK");
    }

    const { stdout } = await diagnoseAs("diagnosis_reader");
    const diagnosis = JSON.parse(stdout);
    assert.equal(diagnosis.finding, "COURSE_STORE_FAILED");
    assert.equal(diagnosis.businessDateTW, "2026-12-08");
    assert.equal(diagnosis.evidence.startedAt, "2026-12-07T16:30:00.000Z");
    assert.equal(diagnosis.evidence.failedCourseStores, 2);
    assert.doesNotMatch(stdout, /private-phone-fixture|private-token-fixture/);
    await expectError(diagnoseAs("diagnosis_other_reader"), "REMINDER_DIAGNOSTIC_VIEW_UNAVAILABLE");
    await expectError(diagnoseAs("diagnosis_reader", "missing"), "REMINDER_RUN_NOT_VISIBLE_RLS");

    for (const role of ["postgres", "diagnosis_column_writer", "diagnosis_inherited_writer"]) {
      await expectError(diagnoseAs(role), "WRITABLE_ROLE");
    }
    assert.deepEqual(await snapshot(), before);

    const withRetry = ["--with-retry"];
    await expectError(diagnoseAs("diagnosis_reader", "fixture", withRetry), "REMINDER_RETRY_VIEW_UNAVAILABLE");
    const retryLinksMigration = await readFile(join(root,
      "prisma/migrations/20261209100000_add_reminder_retry_diagnostic_links/migration.sql"), "utf8");
    await admin.query("SET ROLE diagnosis_migrator");
    try {
      await admin.query("ALTER DEFAULT PRIVILEGES GRANT SELECT ON TABLES TO diagnosis_other_reader");
      await assert.rejects(admin.query(retryLinksMigration), /Unexpected default grants/);
      await admin.query("ROLLBACK; ALTER DEFAULT PRIVILEGES REVOKE SELECT ON TABLES FROM diagnosis_other_reader");
      const { rows: [migration] } = await admin.query(
        "SELECT to_regclass('reminder_diagnostics.reminder_retry_links') AS view",
      );
      assert.equal(migration.view, null);
      await admin.query(retryLinksMigration);
    } finally {
      await admin.query("ROLLBACK; RESET ROLE");
    }
    const report = async (id = "fixture") => JSON.parse((await diagnoseAs("diagnosis_reader", id, withRetry)).stdout);
    assert.equal((await report()).backup, null);
    assert.equal((await report()).needsAttention, true);
    await admin.query(`
      INSERT INTO "CronRunLog" (id, "jobName", status, "startedAt", failed, summary) VALUES
        ('retry-failed', 'reminders', 'FAILED', '2026-12-08 10:30:00', 0,
          '{"retryOf":"fixture","retryReason":"PRIOR_COURSE_STORE_FAILED"}'),
        ('retry-success', 'reminders', 'OK', '2026-12-08 10:45:00', 0,
          '{"retryOf":"retry-failed","retryReason":"PRIOR_FAILED","error":"private-retry-token"}'),
        ('retry-next-day', 'reminders', 'FAILED', '2026-12-08 16:00:00', 0,
          '{"retryOf":"retry-success","retryReason":"PRIOR_FAILED"}'),
        ('retry-unrelated', 'reminders', 'FAILED', '2026-12-08 12:00:00', 0,
          '{"retryOf":null,"retryReason":"NO_PRIOR_RUN"}'),
        ('retry-other-job', 'other-job', 'FAILED', '2026-12-08 12:30:00', 0,
          '{"retryOf":"fixture","retryReason":"PRIOR_FAILED"}');
    `);
    await admin.query("SET ROLE diagnosis_reader");
    try {
      const { rows } = await admin.query("SELECT id FROM reminder_diagnostics.reminder_retry_links ORDER BY id");
      assert.deepEqual(rows.map(({ id }) => id), ["retry-failed", "retry-next-day", "retry-success"]);
      const { rows: [access] } = await admin.query(`
        SELECT has_table_privilege(current_user, 'reminder_diagnostics.reminder_retry_links',
          'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER') AS writable
      `);
      assert.equal(access.writable, false);
      await assert.rejects(admin.query("DELETE FROM reminder_diagnostics.reminder_retry_links"), { code: "55000" });
    } finally {
      await admin.query("RESET ROLE");
    }
    const completed = await report();
    assert.equal(completed.finding, "COURSE_STORE_FAILED");
    assert.equal(completed.backup.id, "retry-success");
    assert.equal(completed.backup.finding, "RUN_COMPLETED");
    assert.equal(completed.needsAttention, false);
    assert.doesNotMatch(JSON.stringify(completed), /private-retry-token/);
    await admin.query(`UPDATE "CronRunLog" SET status = 'FAILED' WHERE id = 'retry-success'`);
    const failed = await report();
    assert.equal(failed.backup.finding, "RUN_FAILED_CAUSE_UNKNOWN");
    assert.equal(failed.needsAttention, true);

    await admin.query(`
      INSERT INTO "CronRunLog" (id, "jobName", status, "startedAt", failed, summary) VALUES
        ('mixed-failure', 'reminders', 'PARTIAL', '2026-12-09 10:00:00', 1,
          '{"courseReminders":{"failedStores":1},"reminders":{"failed":1}}'),
        ('course-only-retry', 'reminders', 'OK_EMPTY', '2026-12-09 10:30:00', 0,
          '{"retryOf":"mixed-failure","retryReason":"PRIOR_COURSE_STORE_FAILED"}');
    `);
    const courseRecovered = await report("mixed-failure");
    assert.equal(courseRecovered.backup.id, "course-only-retry");
    assert.equal(courseRecovered.backup.finding, "RUN_COMPLETED");
    assert.equal(courseRecovered.needsAttention, true);
    assert.match(courseRecovered.recommendedAction, /核對主批的個別發送失敗紀錄/);

    await admin.query(`UPDATE "CronRunLog" SET failed = 0 WHERE id = 'mixed-failure'`);
    assert.equal((await report("mixed-failure")).needsAttention, false);

    // Replay the 2026-11-30 production outcome with fixture IDs and aggregate counts only.
    await admin.query(`
      INSERT INTO "CronRunLog" (id, "jobName", status, "startedAt", sent, skipped, failed, summary) VALUES
        ('historical-main', 'reminders', 'FAILED', '2026-11-30 10:00:34', 7, 3, 0, NULL),
        ('historical-retry', 'reminders', 'FAILED', '2026-11-30 10:30:43', 0, 10, 0,
          '{"retryOf":"historical-main","retryReason":"PRIOR_FAILED"}');
    `);
    const historical = await report("historical-main");
    assert.equal(historical.finding, "RUN_FAILED_CAUSE_UNKNOWN");
    assert.equal(historical.backup.id, "historical-retry");
    assert.equal(historical.backup.finding, "RUN_FAILED_CAUSE_UNKNOWN");
    assert.equal(historical.needsAttention, true);
  } finally {
    try {
      await admin?.end();
    } finally {
      assert.equal(await work.destroy(), true);
    }
  }
});
