import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { startPostgres } from "./disposable.mjs";
import { createOwnedRun } from "./owned-run.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const runCli = promisify(execFile);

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
        ON "CronRunLog" TO diagnosis_reader, diagnosis_other_reader, diagnosis_column_writer, diagnosis_inherited_writer;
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

    const diagnoseAs = (role, runId = "fixture") => {
      const url = new URL(work.env.DATABASE_URL);
      url.username = role;
      return runCli(process.execPath, ["--import", "tsx", "scripts/diagnose-reminder-run.mjs", "--run-id", runId], {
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
    const { stdout } = await diagnoseAs("diagnosis_reader");
    const diagnosis = JSON.parse(stdout);
    assert.equal(diagnosis.finding, "COURSE_STORE_FAILED");
    assert.equal(diagnosis.businessDateTW, "2026-12-08");
    assert.equal(diagnosis.evidence.startedAt, "2026-12-07T16:30:00.000Z");
    assert.equal(diagnosis.evidence.failedCourseStores, 2);
    assert.doesNotMatch(stdout, /private-phone-fixture|private-token-fixture/);
    await expectError(diagnoseAs("diagnosis_reader", "missing"), "REMINDER_RUN_NOT_FOUND");

    const rlsMigration = await readFile(join(root,
      "prisma/migrations/20260722090000_enable_rls_on_remaining_application_tables/migration.sql"), "utf8");
    const enableReminderRls = rlsMigration.match(/^ALTER TABLE "CronRunLog" ENABLE ROW LEVEL SECURITY;$/m);
    assert.ok(enableReminderRls, "The fixture must enable CronRunLog RLS as the production migration does");
    await admin.query(enableReminderRls[0]);
    await expectError(diagnoseAs("diagnosis_reader"), "REMINDER_RUN_NOT_VISIBLE_RLS");

    const readPolicyMigration = await readFile(join(root,
      "prisma/migrations/20261209090000_add_reminder_diagnostic_read_policy/migration.sql"), "utf8");
    await admin.query(readPolicyMigration);
    await admin.query(`
      REVOKE SELECT (id, "jobName", status, "startedAt", "finishedAt", "bookingsScanned", sent, skipped, failed, summary)
        ON "CronRunLog" FROM diagnosis_reader;
      GRANT steamfoot_reminder_diagnostic TO diagnosis_reader;
    `);
    const { rows: [policyRole] } = await admin.query(`
      SELECT rolcanlogin, rolsuper, rolbypassrls FROM pg_catalog.pg_roles
      WHERE rolname = 'steamfoot_reminder_diagnostic'
    `);
    assert.deepEqual(policyRole, { rolcanlogin: false, rolsuper: false, rolbypassrls: false });

    await admin.query("SET ROLE diagnosis_reader");
    try {
      const { rows } = await admin.query('SELECT id FROM public."CronRunLog" ORDER BY id');
      assert.deepEqual(rows, [{ id: "fixture" }]);
      await assert.rejects(admin.query('SELECT "errorMessage" FROM public."CronRunLog"'), { code: "42501" });
      await assert.rejects(admin.query('DELETE FROM public."CronRunLog"'), { code: "42501" });
    } finally {
      await admin.query("RESET ROLE");
    }
    assert.deepEqual(JSON.parse((await diagnoseAs("diagnosis_reader")).stdout), diagnosis);
    await expectError(diagnoseAs("diagnosis_other_reader"), "REMINDER_RUN_NOT_VISIBLE_RLS");
    await expectError(diagnoseAs("diagnosis_reader", "missing"), "REMINDER_RUN_NOT_VISIBLE_RLS");

    for (const role of ["postgres", "diagnosis_column_writer", "diagnosis_inherited_writer"]) {
      await expectError(diagnoseAs(role), "WRITABLE_ROLE");
    }
    assert.deepEqual(await snapshot(), before);
  } finally {
    try {
      await admin?.end();
    } finally {
      assert.equal(await work.destroy(), true);
    }
  }
});
