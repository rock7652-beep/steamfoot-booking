import { afterEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ after: vi.fn(), write: vi.fn() }));
vi.mock("next/server", () => ({ after: m.after }));
vi.mock("@/lib/db", () => ({ prisma: { $executeRaw: m.write } }));
import { reportSlowOperation } from "@/server/services/performance-incident";
import { diagnose, groupOps, opsTitle } from "@/lib/ops-incident";

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); m.after.mockReset(); m.write.mockReset(); });
describe("performance incidents", () => {
  it("never writes on ordinary latency, preview or unknown operation labels", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    reportSlowOperation("settings.layout", 2999);
    reportSlowOperation("reminders.line-health", 9999);
    reportSlowOperation("private-id", 15000);
    reportSlowOperation("settings.layout", NaN);
    vi.stubEnv("VERCEL_ENV", "preview");
    reportSlowOperation("settings.layout", 15000);
    expect(m.after).not.toHaveBeenCalled();
    expect(m.write).not.toHaveBeenCalled();
  });
  it("uses existing journal after response, deduplicates, and removes customer path identifiers", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.spyOn(Date, "now").mockReturnValue(15 * 60_000 * 9);
    reportSlowOperation("settings.layout", 3000);
    reportSlowOperation("settings.layout", 20000);
    reportSlowOperation("/dashboard/customers/private-id", 12000);
    expect(m.after).toHaveBeenCalledTimes(2);
    expect(m.write).not.toHaveBeenCalled();
    for (const [callback] of m.after.mock.calls) await callback();
    expect(m.write).toHaveBeenCalledTimes(2);
    expect(m.write.mock.calls[0][0].join("")).toContain("OpsIncidentSignal");
    expect(m.write.mock.calls[0][0].join("")).toContain("ON CONFLICT DO NOTHING");
    expect(m.write.mock.calls[0].slice(1)).toEqual(["效能 · settings.layout", "slow:9"]);
    expect(m.write.mock.calls[1].slice(1)).toEqual(["效能 · /dashboard/customers/[id]", "slow:9"]);
    vi.mocked(Date.now).mockReturnValue(15 * 60_000 * 10);
    reportSlowOperation("settings.layout", 15000);
    expect(m.after).toHaveBeenCalledTimes(3);
  });
  it("reports batch enrollment at 3 seconds, while background work retains the 10-second threshold",()=>{
    vi.stubEnv("VERCEL_ENV","production");
    vi.spyOn(Date,"now").mockReturnValue(15*60_000*15);
    reportSlowOperation("course.enroll.series",2999);
    reportSlowOperation("reminders.line-health",9999);
    expect(m.after).not.toHaveBeenCalled();
    reportSlowOperation("course.enroll.series",3000);
    reportSlowOperation("reminders.line-health",10000);
    expect(m.after).toHaveBeenCalledTimes(2);
  });
  it("does not affect operation or repeatedly attempt a failed journal in the same window", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.spyOn(Date, "now").mockReturnValue(15 * 60_000 * 20);
    m.write.mockRejectedValue(new Error("test"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    reportSlowOperation("store.switch.owner", 10000);
    await m.after.mock.calls[0][0]();
    reportSlowOperation("store.switch.owner", 15000);
    expect(m.after).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    const row = { source: "效能 · store.switch.owner", code: "SLOW_OPERATION", scope: "", store: null, industry: null, cycle: 1, count: 1, first: new Date(), last: new Date(), cause: "SLOW_OPERATION" as const };
    expect(diagnose(row)).toBe("SLOW_OPERATION");
    expect(opsTitle(row)).toContain("伺服器作業超過效能警戒線");
    expect(groupOps(row)).toBe("待處理");
  });
});
