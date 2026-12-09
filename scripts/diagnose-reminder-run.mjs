import pg from "pg";
import evidence from "../src/server/reminder-cron-evidence.ts";
import dateUtils from "../src/lib/date-utils.ts";

const { diagnoseReminderRun } = evidence;
const { dayRange, toLocalDateStr } = dateUtils;

const usage = "npm run ops:diagnose-reminder -- --run-id <CronRunLog.id> [--with-retry]";

async function readRun(connectionString, runId, withRetry) {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000, query_timeout: 5000 });
  try {
    await client.connect();
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL statement_timeout = '4s'");
    const { rows: [permissions] } = await client.query(`
      SELECT
        has_table_privilege(current_user, 'public."CronRunLog"', 'INSERT,UPDATE,DELETE,TRUNCATE')
        OR has_any_column_privilege(current_user, 'public."CronRunLog"', 'INSERT,UPDATE') AS writable,
        EXISTS (
          SELECT 1
          FROM pg_catalog.pg_class AS v
          JOIN pg_catalog.pg_namespace AS n ON n.oid = v.relnamespace
          WHERE n.nspname = 'reminder_diagnostics' AND v.relname = 'reminder_runs' AND v.relkind = 'v'
            AND has_schema_privilege(current_user, n.oid, 'USAGE')
            AND has_table_privilege(current_user, v.oid, 'SELECT')
        ) AS view_readable
    `);
    if (permissions.writable) return { error: "WRITABLE_ROLE" };
    if (!permissions.view_readable) return { error: "REMINDER_DIAGNOSTIC_VIEW_UNAVAILABLE" };

    const { rows: [run] } = await client.query(`
      SELECT id, status, "startedAt" AT TIME ZONE 'UTC' AS "startedAt",
        "finishedAt" AT TIME ZONE 'UTC' AS "finishedAt", "bookingsScanned", sent, skipped, failed, "failedCourseStores"
      FROM reminder_diagnostics.reminder_runs
      WHERE id = $1
    `, [runId]);
    // RLS can hide an existing row. The current role cannot tell that apart from a missing ID.
    if (!run) return { error: "REMINDER_RUN_NOT_VISIBLE_RLS" };
    if (!withRetry) return { run };

    const { rows: [access] } = await client.query(`
      SELECT COALESCE(has_table_privilege(current_user,
        to_regclass('reminder_diagnostics.reminder_retry_links'), 'SELECT'), false) AS readable
    `);
    if (!access.readable) return { error: "REMINDER_RETRY_VIEW_UNAVAILABLE" };

    const { start } = dayRange(toLocalDateStr(run.startedAt));
    const { rows: [retry] } = await client.query(`
      WITH RECURSIVE retry_chain(id) AS (
        SELECT $1::text
        UNION
        SELECT links.id FROM retry_chain
        JOIN reminder_diagnostics.reminder_retry_links AS links ON links."retryOf" = retry_chain.id
        JOIN reminder_diagnostics.reminder_runs AS candidate ON candidate.id = links.id
        WHERE candidate."startedAt" >= ($2::timestamptz AT TIME ZONE 'UTC')
          AND candidate."startedAt" < ($2::timestamptz AT TIME ZONE 'UTC') + interval '1 day'
      )
      SELECT runs.id, runs.status, runs."startedAt" AT TIME ZONE 'UTC' AS "startedAt",
        runs.sent, runs.failed, runs."failedCourseStores"
      FROM retry_chain
      JOIN reminder_diagnostics.reminder_runs AS runs ON runs.id = retry_chain.id
      WHERE runs.id <> $1
      ORDER BY runs."startedAt" DESC, runs.id DESC
      LIMIT 1
    `, [run.id, start]);
    return { run, retry };
  } finally {
    // Closing the connection ends the read-only transaction, including on early exits.
    await client.end();
  }
}

async function main(args, connectionString) {
  if (args.length === 1 && args[0] === "--help") {
    console.log(usage);
    console.log("使用 REMINDER_DIAGNOSTIC_READONLY_URL 連線，批次 ID 來自 CronRunLog.id。");
    return;
  }
  const [option, runId, retryOption] = args;
  const withRetry = retryOption === "--with-retry";
  if ((args.length !== 2 && !(args.length === 3 && withRetry)) || option !== "--run-id" || !runId?.trim()) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  if (!connectionString) {
    console.error("REMINDER_DIAGNOSTIC_READONLY_URL_REQUIRED");
    process.exitCode = 2;
    return;
  }

  try {
    const { run, retry, error } = await readRun(connectionString, runId, withRetry);
    if (error) {
      console.error(error);
      process.exitCode = 1;
      return;
    }
    const { failedCourseStores: count, ...evidence } = run;
    const failedCourseStores = Math.max(0, count);
    const report = {
      ...diagnoseReminderRun(run.status, run.startedAt, failedCourseStores),
      evidence: { source: "CronRunLog", ...evidence, failedCourseStores },
    };
    if (withRetry) {
      if (retry) {
        const diagnosis = diagnoseReminderRun(retry.status, retry.startedAt, Math.max(0, retry.failedCourseStores));
        report.backup = { ...retry, ...diagnosis };
        report.needsAttention = diagnosis.finding !== "RUN_COMPLETED" || retry.failed > 0;
        report.recommendedAction = retry.failed > 0 && diagnosis.finding === "RUN_COMPLETED"
          ? "備援批次已完成，但有個別提醒失敗。請查閱備援執行紀錄。"
          : diagnosis.recommendedAction;
      } else {
        report.backup = null;
        report.needsAttention = report.finding !== "RUN_COMPLETED" || run.failed > 0;
        if (report.needsAttention) report.recommendedAction = "未查到同一營業日且與這筆相連的備援。請核對排程與執行紀錄。";
      }
    }
    console.log(JSON.stringify(report, null, 2));
  } catch {
    // Driver errors may include connection details. Keep the output safe to share.
    console.error("REMINDER_DIAGNOSIS_FAILED");
    process.exitCode = 1;
  }
}

await main(process.argv.slice(2), process.env.REMINDER_DIAGNOSTIC_READONLY_URL);
