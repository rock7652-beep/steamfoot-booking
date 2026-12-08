import pg from "pg";
import evidence from "../src/server/reminder-cron-evidence.ts";

const { courseStoreFailuresOf } = evidence;

const usage = "npm run ops:diagnose-reminder -- --run-id <CronRunLog.id>";

function diagnose(status, failedCourseStores) {
  switch (status) {
    case "PARTIAL":
      if (failedCourseStores > 0) {
        return {
          finding: "COURSE_STORE_FAILED",
          recommendedAction: "核對同一營業日的備援批次與 Vercel 錯誤紀錄。若備援仍失敗，依錯誤證據修正課程門市批次的失敗點。",
        };
      }
      return {
        finding: "OTHER_PARTIAL",
        recommendedAction: "本批次未記錄課程門市整批失敗。查看該次子任務紀錄，再決定是否需要修正。",
      };
    case "FAILED":
      return {
        finding: "RUN_FAILED_CAUSE_UNKNOWN",
        recommendedAction: "依開始時間核對 Vercel 錯誤與備援批次紀錄，找出失敗階段後再提出修正。",
      };
    case "STARTED":
      return {
        finding: "RUN_UNFINISHED",
        recommendedAction: "核對有無較新的完成紀錄及排程執行時間，再判斷是否卡住。",
      };
    case "OK":
    case "OK_EMPTY":
      return { finding: "RUN_COMPLETED", recommendedAction: "這筆批次已完成，無需修復。" };
    default:
      throw new Error("Unsupported CronRunLog status");
  }
}

async function readRun(connectionString, runId) {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000, query_timeout: 5000 });
  try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL statement_timeout = '4s'");
    const { rows: [permissions] } = await client.query(`
      SELECT
        has_table_privilege(current_user, 'public."CronRunLog"', 'INSERT,UPDATE,DELETE,TRUNCATE')
        OR has_any_column_privilege(current_user, 'public."CronRunLog"', 'INSERT,UPDATE') AS writable
    `);
    if (permissions.writable) return { error: "WRITABLE_ROLE" };

    const { rows: [run] } = await client.query(`
      SELECT id, status, "startedAt" AT TIME ZONE 'UTC' AS "startedAt",
        "finishedAt" AT TIME ZONE 'UTC' AS "finishedAt", "bookingsScanned", sent, skipped, failed,
        jsonb_build_object('courseReminders', jsonb_build_object('failedStores',
          CASE WHEN jsonb_typeof(summary #> '{courseReminders,failedStores}') = 'number'
            THEN summary #> '{courseReminders,failedStores}' END
        )) AS summary
      FROM public."CronRunLog"
      WHERE "jobName" = 'reminders' AND id = $1
    `, [runId]);
    return run ?? { error: "REMINDER_RUN_NOT_FOUND" };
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
  const [option, runId] = args;
  if (args.length !== 2 || option !== "--run-id" || !runId?.trim()) {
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
    const run = await readRun(connectionString, runId);
    if (run.error) {
      console.error(run.error);
      process.exitCode = 1;
      return;
    }
    const { summary, ...evidence } = run;
    const failedCourseStores = courseStoreFailuresOf(summary);
    console.log(JSON.stringify({
      ...diagnose(run.status, failedCourseStores),
      evidence: { source: "CronRunLog", ...evidence, failedCourseStores },
    }, null, 2));
  } catch {
    // Driver errors may include connection details. Keep the output safe to share.
    console.error("REMINDER_DIAGNOSIS_FAILED");
    process.exitCode = 1;
  }
}

await main(process.argv.slice(2), process.env.REMINDER_DIAGNOSTIC_READONLY_URL);
