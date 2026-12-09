import { describe, expect, it } from "vitest";
import { diagnoseReminderRun } from "@/server/reminder-cron-evidence";

const startedAt = new Date("2026-12-07T16:30:00Z");

describe("reminder batch diagnosis", () => {
  it.each([
    ["PARTIAL", 2, "COURSE_STORE_FAILED"],
    ["PARTIAL", 0, "OTHER_PARTIAL"],
    ["FAILED", 0, "RUN_FAILED_CAUSE_UNKNOWN"],
    ["OK", 0, "RUN_COMPLETED"],
    ["OK_EMPTY", 0, "RUN_COMPLETED"],
  ] as const)("reports %s with %i failed course stores", (status, failures, finding) => {
    expect(diagnoseReminderRun(status, startedAt, failures)).toMatchObject({
      businessDateTW: "2026-12-08",
      finding,
    });
  });

  it("marks STARTED as stuck only after five minutes", () => {
    const atThreshold = new Date("2026-12-07T16:35:00.000Z");
    const beyondThreshold = new Date("2026-12-07T16:35:00.001Z");
    expect(diagnoseReminderRun("STARTED", startedAt, 0, atThreshold).finding).toBe("RUN_UNFINISHED");
    expect(diagnoseReminderRun("STARTED", startedAt, 0, beyondThreshold).finding).toBe("STARTED_STUCK");
  });
});
