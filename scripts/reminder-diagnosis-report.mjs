import evidence from "../src/server/reminder-cron-evidence.ts";

const { diagnoseReminderRun } = evidence;

export function buildReminderDiagnosis(run, retry, withRetry) {
  const { failedCourseStores: count, ...runEvidence } = run;
  const failedCourseStores = Math.max(0, count);
  const report = {
    ...diagnoseReminderRun(run.status, run.startedAt, failedCourseStores),
    evidence: { source: "CronRunLog", ...runEvidence, failedCourseStores },
  };
  if (!withRetry) return report;

  if (!retry) {
    report.backup = null;
    report.needsAttention = report.finding !== "RUN_COMPLETED" || run.failed > 0;
    if (report.needsAttention) report.recommendedAction = "未查到同一營業日且與這筆相連的備援。請核對排程與執行紀錄。";
    return report;
  }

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
  return report;
}
