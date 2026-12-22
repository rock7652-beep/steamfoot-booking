import assert from "node:assert/strict";
import { test } from "node:test";
import { syncReminderIssue, updateReminderIssue } from "../../reminder-incident-issue.mjs";

const body = "人工維運記錄\n<!-- steamfoot:reminder-incidents:v1 -->\n<!-- /steamfoot:reminder-incidents:v1 -->\n人工備註";
const businessDateTW = "2026-11-30";
const main = {
  businessDateTW,
  evidence: { source: "CronRunLog", id: "main-1130", startedAt: "2026-11-30T10:00:34.245Z", status: "FAILED" },
  finding: "RUN_FAILED_CAUSE_UNKNOWN",
  needsAttention: true,
  backup: null,
};
const backupFailure = {
  ...main,
  backup: {
    businessDateTW, id: "backup-1130", startedAt: "2026-11-30T10:30:43.595Z",
    status: "FAILED", finding: "RUN_FAILED_CAUSE_UNKNOWN", failed: 0,
  },
};
const recovery = {
  ...main,
  needsAttention: false,
  backup: {
    businessDateTW, id: "recovery-fixture", startedAt: "2026-11-30T11:00:00Z",
    status: "OK", finding: "RUN_COMPLETED", failed: 0,
  },
};

test("existing issue keeps a single unresolved record for repeated main and backup failures", () => {
  const initial = updateReminderIssue(body, main);
  const failed = updateReminderIssue(initial, backupFailure);
  assert.equal(updateReminderIssue(failed, main), failed);
  assert.equal(updateReminderIssue(failed, backupFailure), failed);
  assert.equal((failed.match(/\| 待處理 \|/g) ?? []).length, 1);
  assert.match(failed, /^人工維運記錄/);
  assert.match(failed, /人工備註$/);
  assert.doesNotMatch(failed, /main-1130|backup-1130/);
});

test("only confirmed recovery closes the record and stale evidence leaves it closed", () => {
  const failed = updateReminderIssue(body, backupFailure);
  assert.match(updateReminderIssue(failed, { ...recovery, needsAttention: true }), /\| 待處理 \|/);
  const closed = updateReminderIssue(failed, recovery);
  assert.match(closed, /\| 已恢復 \|/);
  assert.equal(updateReminderIssue(closed, backupFailure), closed);
  assert.equal(updateReminderIssue(closed, recovery), closed);
  assert.equal(updateReminderIssue(body, recovery), body);
});

test("a lost write response is reconciled from the issue without a duplicate write", async () => {
  let issueBody = body;
  let writes = 0;
  const read = async () => issueBody;
  const write = async (next) => {
    writes++;
    issueBody = next;
    throw new Error("response lost");
  };
  assert.equal(await syncReminderIssue({ read, write, report: main }), "updated");
  assert.equal(await syncReminderIssue({ read, write, report: main }), "unchanged");
  assert.equal(writes, 1);
});

test("wrong destination and cross-day backup evidence are rejected", () => {
  assert.throws(() => updateReminderIssue("unmanaged issue", main), /invalid_reminder_issue_markers/);
  assert.throws(() => updateReminderIssue(body, {
    ...backupFailure, backup: { ...backupFailure.backup, businessDateTW: "2026-12-01" },
  }), /invalid_reminder_diagnosis/);
});
