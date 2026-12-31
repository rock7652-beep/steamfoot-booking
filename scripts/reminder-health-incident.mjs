import { syncReminderIssue } from "./reminder-incident-issue.mjs";

const trackedFailures = new Set(["FAILED", "STARTED_STUCK", "COURSE_STORE_FAILED"]);

export async function syncReminderHealthIncident({ probe, diagnose, read, write }) {
  const response = await probe();
  if (![200, 503].includes(response.status)) throw new Error("reminder_health_probe_failed");
  const health = await response.json();
  const healthy = response.status === 200;
  if (health?.ok !== healthy || health.healthy !== healthy || !/^\d{4}-\d{2}-\d{2}$/.test(health.dateTW)) {
    throw new Error("invalid_reminder_health_verdict");
  }

  if (!healthy && health.reason === "NO_RUN_TODAY") return "no_run_evidence";
  if (healthy && !["OK", "OK_EMPTY"].includes(health.status)) return "recovery_unconfirmed";
  const startedAt = Date.parse(health.startedAt);
  if ((!healthy && !trackedFailures.has(health.reason)) || !Number.isFinite(startedAt)) {
    throw new Error("invalid_reminder_health_verdict");
  }

  // The health endpoint exposes counts and timestamps. The diagnostic reader
  // supplies the main run and its explicitly linked same-day backup.
  const report = await diagnose(health);
  const latest = report?.backup ?? report?.evidence;
  if (report?.businessDateTW !== health.dateTW || Date.parse(latest?.startedAt) !== startedAt
    || latest?.status !== health.status || latest?.failed !== health.failed) return "diagnosis_unmatched";

  if (healthy) {
    if (report.backup?.finding !== "RUN_COMPLETED" || report.backup.failed !== 0 || report.needsAttention !== false) {
      return "recovery_unconfirmed";
    }
  } else if (report.needsAttention !== true) {
    return "diagnosis_unmatched";
  }

  return syncReminderIssue({ read, write, report });
}
