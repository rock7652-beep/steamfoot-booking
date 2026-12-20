import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const repository = "rock7652-beep/steamfoot-booking";
const start = "<!-- steamfoot:reminder-incidents:v1 -->";
const end = "<!-- /steamfoot:reminder-incidents:v1 -->";
const findings = new Set([
  "RUN_FAILED_CAUSE_UNKNOWN", "COURSE_STORE_FAILED", "OTHER_PARTIAL",
  "STARTED_STUCK", "RUN_UNFINISHED", "RUN_COMPLETED",
]);
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const fingerprintPattern = /^[a-f0-9]{64}$/;
const digest = (id) => createHash("sha256").update(`reminders:${id}`).digest("hex");

function observationOf(report) {
  const { evidence, backup, businessDateTW, finding, needsAttention } = report;
  const latest = backup ?? evidence;
  if (evidence?.source !== "CronRunLog" || !latest || !datePattern.test(businessDateTW)
    || typeof needsAttention !== "boolean" || !findings.has(finding)
    || (backup && (backup.businessDateTW !== businessDateTW || !findings.has(backup.finding)))
    || ![evidence.id, latest.id].every((id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id))
    || !Number.isFinite(Date.parse(latest.startedAt))) {
    throw new Error("invalid_reminder_diagnosis");
  }
  return {
    id: digest(evidence.id),
    day: businessDateTW,
    finding,
    source: digest(latest.id),
    observedAt: Date.parse(latest.startedAt),
    completed: latest.status !== "STARTED",
    backupFinding: backup?.finding ?? null,
    state: backup?.finding === "RUN_COMPLETED" && backup.failed === 0 && !needsAttention ? "RESOLVED" : "OPEN",
  };
}

function readIssueState(body) {
  const [intro, managed, outro, ...extra] = body.split(/<!-- \/?steamfoot:reminder-incidents:v1 -->/);
  if (outro === undefined || extra.length || !body.includes(start) || !body.includes(end)
    || body.indexOf(start) > body.indexOf(end)) throw new Error("invalid_reminder_issue_markers");
  const stateText = managed.match(/<!-- state:(\[[^\n]*\]) -->/)?.[1];
  if (!stateText && managed.trim()) throw new Error("missing_reminder_issue_state");
  const state = stateText ? JSON.parse(stateText) : [];
  if (!Array.isArray(state) || state.length > 100 || state.some((row) => !row || !fingerprintPattern.test(row.id)
    || !fingerprintPattern.test(row.source) || !datePattern.test(row.day) || !findings.has(row.finding)
    || !Number.isSafeInteger(row.observedAt) || typeof row.completed !== "boolean"
    || (row.backupFinding !== null && !findings.has(row.backupFinding)) || !["OPEN", "RESOLVED"].includes(row.state))
    || new Set(state.map((row) => row.id)).size !== state.length) throw new Error("invalid_reminder_issue_state");
  return { intro, state, outro };
}

export function updateReminderIssue(body, report) {
  const { intro, state, outro } = readIssueState(body);
  const next = observationOf(report);
  const index = state.findIndex((row) => row.id === next.id);
  const previous = state[index];
  if (!previous && !report.needsAttention) return body;
  if (previous && (next.observedAt < previous.observedAt
    || (next.observedAt === previous.observedAt && next.source !== previous.source)
    || (next.source === previous.source && previous.completed && !next.completed)
    || JSON.stringify(previous) === JSON.stringify(next))) return body;
  if (index === -1) state.unshift(next);
  else state[index] = next;
  if (state.length > 100) throw new Error("reminder_issue_capacity_reached");
  const rows = state.map((row) => `| ${row.day} | ${row.id.slice(0, 12)} | ${row.finding} | ${row.backupFinding ?? "待查"} | ${row.state === "OPEN" ? "待處理" : "已恢復"} |`);
  return `${intro}${start}\n\n| 台北營業日 | 事件 | 主批 | 備援 | 狀態 |\n| --- | --- | --- | --- | --- | --- |\n${rows.join("\n")}\n\n<!-- state:${JSON.stringify(state)} -->\n${end}${outro}`;
}

export async function syncReminderIssue({ read, write, report }) {
  const current = await read();
  const desired = updateReminderIssue(current, report);
  if (current === desired) return "unchanged";
  try {
    await write(desired);
  } catch (error) {
    if (await read() !== desired) throw error;
  }
  return "updated";
}

async function main(env) {
  if (env.GITHUB_REPOSITORY !== repository || env.GITHUB_EVENT_NAME !== "workflow_dispatch"
    || env.GITHUB_REF !== "refs/heads/main" || env.GITHUB_REF_PROTECTED !== "true"
    || env.GITHUB_WORKFLOW_REF !== `${repository}/.github/workflows/reminder-incident-issue.yml@refs/heads/main`
    || !/^[1-9]\d{0,8}$/.test(env.REMINDER_INCIDENT_ISSUE_NUMBER ?? "") || !env.REMINDER_ISSUE_TOKEN) {
    throw new Error("reminder_issue_scope_rejected");
  }
  const url = `https://api.github.com/repos/${repository}/issues/${env.REMINDER_INCIDENT_ISSUE_NUMBER}`;
  const headers = { Accept: "application/vnd.github+json", Authorization: `Bearer ${env.REMINDER_ISSUE_TOKEN}` };
  const read = async () => {
    const response = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error("reminder_issue_read_failed");
    const issue = await response.json();
    if (issue.pull_request || issue.state !== "open" || typeof issue.body !== "string") {
      throw new Error("reminder_issue_destination_rejected");
    }
    return issue.body;
  };
  const write = async (body) => {
    const response = await fetch(url, {
      method: "PATCH", headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ body }), redirect: "error", signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error("reminder_issue_write_failed");
  };
  console.log(await syncReminderIssue({ read, write, report: JSON.parse(env.REMINDER_DIAGNOSIS_JSON ?? "") }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).catch(() => {
    console.error("reminder_issue_sync_failed");
    process.exitCode = 1;
  });
}
