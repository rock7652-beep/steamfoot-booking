import pg from "pg";
import evidence from "../src/server/reminder-cron-evidence.ts";
import effectiveness from "../src/server/trial-care-effectiveness.ts";
import dateUtils from "../src/lib/date-utils.ts";

const { diagnoseReminderRun } = evidence;
const { diagnoseTrialCareEffectiveness } = effectiveness;
const { addTaiwanDuration, dayRange, toLocalDateStr } = dateUtils;

const usage = "npm run ops:diagnose-reminder -- --run-id <CronRunLog.id> [--with-retry]\n       npm run ops:diagnose-reminder -- --trial-care-effectiveness [--days <1-90>]";

/**
 * 功能「已開啟卻沒作用」：蒸足體驗後關懷的唯讀檢查（只輸出門市 ID 與數量，不含顧客資料）。
 * 需要能讀取預約與體驗關懷紀錄的唯讀連線；權限不足時明確回報，不推測。
 */
async function readTrialCareEvidence(connectionString, days) {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000, query_timeout: 10000 });
  try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL statement_timeout = '8s'");
    const { rows: [access] } = await client.query(`
      SELECT
        has_table_privilege(current_user, 'public."TrialCareLog"', 'INSERT,UPDATE,DELETE,TRUNCATE')
          OR has_table_privilege(current_user, 'public."Booking"', 'INSERT,UPDATE,DELETE,TRUNCATE') AS writable,
        has_table_privilege(current_user, 'public."TrialCareSetting"', 'SELECT') AND has_table_privilege(current_user, 'public."TrialCareLog"', 'SELECT')
          AND has_table_privilege(current_user, 'public."Booking"', 'SELECT') AND has_table_privilege(current_user, 'public."Customer"', 'SELECT')
          AND has_table_privilege(current_user, 'public."Store"', 'SELECT') AS readable
    `);
    if (access.writable) return { error: "WRITABLE_ROLE" };
    if (!access.readable) return { error: "TRIAL_CARE_EVIDENCE_UNAVAILABLE" };
    const { rows: settings } = await client.query(`
      SELECT s."storeId", s.enabled, s."activatedAt" AT TIME ZONE 'UTC' AS "activatedAt", s.rules,
        (SELECT json_build_object('status', e.status::text, 'startsAt', e."startsAt", 'expiresAt', e."expiresAt")
          FROM "StoreFeatureEntitlement" e WHERE e."storeId" = s."storeId" AND e."featureKey" = 'line_reminder' LIMIT 1) AS "featureEntitlement"
      FROM "TrialCareSetting" s JOIN "Store" st ON st.id = s."storeId"
      WHERE st."industryModule" = 'STEAMFOOT' AND st."isDemo" = false AND st."operatingStatus" = 'ACTIVE'
    `);
    const storeIds = settings.map((row) => row.storeId);
    // Business dates follow the Taiwan calendar.
    const from = addTaiwanDuration(toLocalDateStr(new Date()), -days, "DAY");
    const { rows: completions } = await client.query(`
      SELECT b."storeId", b."customerId", to_char(b."bookingDate", 'YYYY-MM-DD') AS "bookingDate",
        b."trialCareCompletedAt" AT TIME ZONE 'UTC' AS "markerAt",
        (c."mergedIntoCustomerId" IS NULL AND COALESCE((SELECT u.status::text FROM "User" u WHERE u.id = c."userId"), '') <> 'SUSPENDED') AS "customerActive"
      FROM "Booking" b JOIN "Customer" c ON c.id = b."customerId"
      WHERE b."storeId" = ANY($1) AND b."bookingType" = 'FIRST_TRIAL' AND b."bookingStatus" = 'COMPLETED' AND b."bookingDate" >= $2::date
    `, [storeIds, from]);
    const { rows: logs } = await client.query(`
      SELECT "storeId", "customerId", stage, status::text AS status, reason, "createdAt" AT TIME ZONE 'UTC' AS "createdAt"
      FROM "TrialCareLog" WHERE "storeId" = ANY($1)
    `, [storeIds]);
    return { from, settings, completions, logs };
  } finally {
    await client.end();
  }
}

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
  if (args[0] === "--trial-care-effectiveness") {
    const days = args.length === 1 ? 30 : args.length === 3 && args[1] === "--days" ? Number(args[2]) : NaN;
    if (!Number.isInteger(days) || days < 1 || days > 90) {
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
      const data = await readTrialCareEvidence(connectionString, days);
      if (data.error) {
        console.error(data.error);
        process.exitCode = 1;
        return;
      }
      const now = new Date();
      console.log(JSON.stringify({
        check: "TRIAL_CARE_EFFECTIVENESS", window: { days, from: data.from }, checkedAt: now.toISOString(),
        stores: diagnoseTrialCareEffectiveness({ settings: data.settings.map((row) => ({ ...row, featureEntitlement: row.featureEntitlement && {
          // Stored as UTC without a zone (json gives no offset).
          status: row.featureEntitlement.status,
          startsAt: row.featureEntitlement.startsAt ? new Date(`${row.featureEntitlement.startsAt}Z`) : null,
          expiresAt: row.featureEntitlement.expiresAt ? new Date(`${row.featureEntitlement.expiresAt}Z`) : null } })),
          completions: data.completions, logs: data.logs, now }),
      }, null, 2));
    } catch {
      console.error("TRIAL_CARE_DIAGNOSIS_FAILED");
      process.exitCode = 1;
    }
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
        const backupCompleted = diagnosis.finding === "RUN_COMPLETED";
        const backupHasSendFailures = retry.failed > 0;
        // An aggregate backup result cannot establish which individual failures from the main run cleared.
        const reviewMainSendFailures = report.finding === "COURSE_STORE_FAILED" && run.failed > 0;
        report.backup = { ...retry, ...diagnosis };
        report.needsAttention = !backupCompleted || backupHasSendFailures || reviewMainSendFailures;
        report.recommendedAction = backupCompleted && backupHasSendFailures
          ? "備援批次已完成，但有個別提醒失敗。請查閱備援執行紀錄。"
          : diagnosis.recommendedAction;
        if (reviewMainSendFailures) {
          if (backupCompleted && !backupHasSendFailures) report.recommendedAction = "備援批次已完成。";
          report.recommendedAction += "請核對主批的個別發送失敗紀錄。";
        }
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
