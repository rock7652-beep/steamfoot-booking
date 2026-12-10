import { describe, expect, it } from "vitest";
import { diagnoseTrialCareEffectiveness, type TrialCareSettingRow, type TrialCareCompletionRow, type TrialCareLogRow } from "@/server/trial-care-effectiveness";

// 自主維運：「已開啟卻沒作用」只在真正缺少紀錄時回報；未到期、依規則略過都不是異常。資料皆為合成。
const rule = (days: number, enabled = true) => ({ enabled, days, time: "10:00", body: "您好 {{customerName}}" });
const rules = [rule(1), rule(4), rule(7)];
const setting: TrialCareSettingRow = { storeId: "s", enabled: true, activatedAt: new Date("2026-11-01T00:00:00Z"), rules, featureEntitlement: null };
const now = new Date("2026-12-10T06:00:00Z"); // 台北 12/10 14:00
const done = (customerId: string, date: string, markerAt: string | null, customerActive = true): TrialCareCompletionRow =>
  ({ storeId: "s", customerId, bookingDate: date, markerAt: markerAt ? new Date(markerAt) : null, customerActive });
const log = (customerId: string, stage: number, status: string, reason: string | null = null): TrialCareLogRow =>
  ({ storeId: "s", customerId, stage, status, reason, createdAt: new Date("2026-12-01T02:00:00Z") });
const run = (completions: TrialCareCompletionRow[], logs: TrialCareLogRow[], over: Partial<typeof setting> = {}) =>
  diagnoseTrialCareEffectiveness({ settings: [{ ...setting, ...over }], completions, logs, now })[0];

describe("trial care effectiveness", () => {
  it("an override that expired or has not started yet does not gate the store (the plan decides, as the scheduler does)", () => {
    const r = run([done("a", "2026-11-20", "2026-11-20T05:00:00Z")], [],
      { featureEntitlement: { status: "DISABLED", startsAt: null, expiresAt: new Date("2026-12-01T00:00:00Z") } });
    expect(r.finding).toBe("LOG_MISSING");
    expect(run([], [], { featureEntitlement: { status: "LOCKED", startsAt: new Date("2027-01-01T00:00:00Z"), expiresAt: null } }).finding).toBe("NO_ELIGIBLE_EVENTS");
  });

  it("the activation boundary follows the Taiwan business date", () => {
    // 12/09 17:00 UTC is 12/10 01:00 in Taiwan: a 12/09 completion came before activation and is not a candidate.
    const r = run([done("a", "2026-12-09", null)], [], { activatedAt: new Date("2026-12-09T17:00:00Z") });
    expect(r.evidence).toMatchObject({ completions: 0, markerMissing: 0 });
    expect(r.finding).toBe("NO_ELIGIBLE_EVENTS");
  });

  it("a merged or suspended customer without a marker is not a missing marker", () => {
    const r = run([done("a", "2026-12-08", null, false)], []);
    expect(r.evidence).toMatchObject({ markerMissing: 0, markerMissingRecent: 0 });
    expect(r.finding).toBe("NO_ELIGIBLE_EVENTS");
  });

  it("a store that turned it off, or whose feature is closed, is not an anomaly", () => {
    expect(run([], [], { enabled: false }).finding).toBe("NOT_ENABLED");
    expect(run([], [], { featureEntitlement: { status: "DISABLED", startsAt: null, expiresAt: null } }).finding).toBe("FEATURE_GATED");
    expect(run([], [], { rules: [] as never }).finding).toBe("RULES_UNREADABLE");
  });

  it("a completion whose messages are not due yet is not counted as missing", () => {
    const r = run([done("a", "2026-12-10", "2026-12-10T03:00:00Z")], []);
    expect(r.finding).toBe("NO_ELIGIBLE_EVENTS");
    expect(r.evidence).toMatchObject({ notYetDue: 3, due: 0, logMissing: 0 });
  });

  it("sent and lawfully skipped messages (stopped, purchased, missed window) are working as designed", () => {
    const r = run([done("a", "2026-11-20", "2026-11-20T05:00:00Z")], [
      log("a", 0, "SENT"), log("a", 1, "SKIPPED", "已購買方案或儲值"), log("a", 2, "SKIPPED", "顧客已停止接收"),
    ]);
    expect(r.finding).toBe("OK");
    expect(r.evidence).toMatchObject({ due: 3, sent: 1, skipped: { "已購買方案或儲值": 1, "顧客已停止接收": 1 }, logMissing: 0 });
  });

  it("a due message with no record at all is reported; a merged or suspended customer is not", () => {
    expect(run([done("a", "2026-11-20", "2026-11-20T05:00:00Z")], [log("a", 0, "SENT")]).finding).toBe("LOG_MISSING");
    const inactive = run([done("b", "2026-11-20", "2026-11-20T05:00:00Z", false)], []);
    expect(inactive.finding).toBe("OK");
    expect(inactive.evidence).toMatchObject({ ineligible: 3, logMissing: 0 });
  });

  it("recent completions without the care marker are reported; older gaps stay as evidence only", () => {
    const recent = run([done("a", "2026-12-08", null)], []);
    expect(recent.finding).toBe("MARKER_MISSING");
    const old = run([done("a", "2026-11-05", null), done("b", "2026-11-20", "2026-11-20T05:00:00Z")],
      [log("b", 0, "SENT"), log("b", 1, "SENT"), log("b", 2, "SENT")]);
    expect(old.finding).toBe("OK");
    expect(old.evidence).toMatchObject({ markerMissing: 1, markerMissingRecent: 0, markerMissingDates: ["2026-11-05", "2026-11-05"] });
  });

  it("completions before the store turned it on are not candidates", () => {
    const r = run([done("a", "2026-10-20", null)], []);
    expect(r.evidence).toMatchObject({ completions: 0, markerMissing: 0 });
  });

  it("failed or stuck sends are reported (never resent automatically)", () => {
    const base = [done("a", "2026-11-20", "2026-11-20T05:00:00Z")];
    expect(run(base, [log("a", 0, "FAILED"), log("a", 1, "SENT"), log("a", 2, "SENT")]).finding).toBe("SEND_FAILED");
    expect(run(base, [log("a", 0, "SENDING"), log("a", 1, "SENT"), log("a", 2, "SENT")]).finding).toBe("SENDING_STUCK");
  });

  it("each customer is judged once, by their first completion, as the scheduler does", () => {
    const r = run([done("a", "2026-11-20", "2026-11-20T05:00:00Z"), done("a", "2026-12-09", "2026-12-09T05:00:00Z")],
      [log("a", 0, "SENT"), log("a", 1, "SENT"), log("a", 2, "SENT")]);
    expect(r.finding).toBe("OK");
    expect(r.evidence.due).toBe(3);
  });
});
