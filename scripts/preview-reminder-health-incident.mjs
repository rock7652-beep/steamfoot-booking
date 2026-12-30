import { pathToFileURL } from "node:url";
import { syncReminderHealthIncident } from "./reminder-health-incident.mjs";

const repository = "rock7652-beep/steamfoot-booking";
const workflow = ".github/workflows/reminder-health-incident-preview.yml";
const project = "qijlnhtpbintanzpxkvf";
const healthUrl = "https://www.steamfoot.com/api/health/reminders-cron";
const issueUrl = `https://api.github.com/repos/${repository}/issues/1796`;

export function isReminderOperatorConnection(value) {
  try {
    const url = new URL(value);
    const direct = url.hostname === `db.${project}.supabase.co` && url.username === "steamfoot_reminder_operator";
    const pooler = url.hostname === "aws-1-ap-northeast-1.pooler.supabase.com"
      && url.username === `steamfoot_reminder_operator.${project}`;
    const options = [...url.searchParams];
    return ["postgres:", "postgresql:"].includes(url.protocol) && (direct || pooler)
      && url.port === "5432" && url.pathname === "/postgres" && !!url.password && !url.hash
      && options.length === 1 && options[0][0] === "sslmode"
      && ["require", "verify-ca", "verify-full"].includes(options[0][1]);
  } catch {
    return false;
  }
}

export async function previewReminderHealthIncident({ probe, diagnose, read }) {
  // Compare against the same Issue body without providing a remote writer.
  const outcome = await syncReminderHealthIncident({ probe, diagnose, read, write: async () => {} });
  return outcome === "updated" ? "would_update" : outcome;
}

async function main(env) {
  if (env.GITHUB_REPOSITORY !== repository || env.GITHUB_EVENT_NAME !== "workflow_dispatch"
    || env.GITHUB_REF !== "refs/heads/main" || env.GITHUB_REF_PROTECTED !== "true"
    || env.GITHUB_WORKFLOW_REF !== `${repository}/${workflow}@refs/heads/main`) {
    throw new Error("reminder_preview_scope_rejected");
  }
  const { REMINDER_RUN_ID: runId, CRON_HEALTHCHECK_SECRET: healthSecret,
    REMINDER_DIAGNOSTIC_READONLY_URL: connection, REMINDER_ISSUE_TOKEN: issueToken } = env;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(runId ?? "")) throw new Error("reminder_preview_run_id_required");
  if (!healthSecret || !issueToken || !isReminderOperatorConnection(connection)) {
    throw new Error("reminder_preview_credentials_rejected");
  }

  const probe = () => fetch(healthUrl, {
    headers: { Authorization: `Bearer ${healthSecret}` }, redirect: "error", signal: AbortSignal.timeout(10000),
  });
  const diagnose = async () => {
    const [{ readRun }, { buildReminderDiagnosis }] = await Promise.all([
      import("./diagnose-reminder-run.mjs"),
      import("./reminder-diagnosis-report.mjs"),
    ]);
    const { run, retry, error } = await readRun(connection, runId, true);
    if (error) throw new Error("reminder_preview_diagnosis_unavailable");
    return JSON.parse(JSON.stringify(buildReminderDiagnosis(run, retry, true)));
  };
  const read = async () => {
    const response = await fetch(issueUrl, {
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${issueToken}` },
      redirect: "error", signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error("reminder_preview_issue_unavailable");
    const issue = await response.json();
    if (issue.pull_request || issue.state !== "open" || typeof issue.body !== "string") {
      throw new Error("reminder_preview_issue_unavailable");
    }
    return issue.body;
  };

  const outcome = await previewReminderHealthIncident({ probe, diagnose, read });
  console.log(JSON.stringify({ mode: "read_only", issue: 1796, outcome }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).catch((error) => {
    const message = error instanceof Error ? error.message : "";
    const known = ["reminder_preview_scope_rejected", "reminder_preview_run_id_required", "reminder_preview_credentials_rejected",
      "reminder_preview_diagnosis_unavailable", "reminder_preview_issue_unavailable", "reminder_health_probe_failed", "invalid_reminder_health_verdict"];
    console.error(known.includes(message) ? message : "reminder_preview_failed");
    process.exitCode = 1;
  });
}
