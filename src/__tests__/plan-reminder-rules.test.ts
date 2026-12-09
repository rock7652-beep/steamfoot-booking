import { describe, expect, it } from "vitest";
import {
  computePlanReminderSave, emptyConfig, fieldModes, parsePlanReminderConfig, serializePlanReminderConfig,
  type PlanReminderConfig, type PlanReminderPlan, type QuotaUnit,
} from "@/lib/plan-reminder-rules";

const plan = (id: string, unit: QuotaUnit = "SESSION", balance = { enabled: false, threshold: null as number | null }, expiry = { enabled: true, days: [14, 7] }): PlanReminderPlan =>
  ({ id, name: `方案${id}`, unit, isActive: true, rule: { balance, expiry } });

describe("legacy compatibility", () => {
  it("without a saved default, plans equal to the system default follow it and others stay individual", () => {
    const config = emptyConfig("course");
    expect(fieldModes(config, plan("a"))).toEqual({ balance: "default", expiry: "default" });
    expect(fieldModes(config, plan("b", "SESSION", { enabled: true, threshold: 2 }, { enabled: true, days: [30] }))).toEqual({ balance: "custom", expiry: "custom" });
    // A disabled rule with a remembered threshold is still "off" and follows the default.
    expect(fieldModes(config, plan("c", "SESSION", { enabled: false, threshold: 3 }))).toEqual({ balance: "default", expiry: "default" });
  });
  it("beauty keeps its existing off-by-default expiry", () => {
    expect(fieldModes(emptyConfig("beauty"), plan("a", "VISIT", undefined, { enabled: false, days: [14, 7] }))).toEqual({ balance: "default", expiry: "default" });
  });
  it("a corrupt stored default fails safe to the system default and is flagged", () => {
    expect(parsePlanReminderConfig("{bad", "course")).toMatchObject({ invalid: true, config: emptyConfig("course") });
    const config: PlanReminderConfig = { ...emptyConfig("course"), custom: { balance: ["x"], expiry: [] } };
    expect(parsePlanReminderConfig(serializePlanReminderConfig(config), "course")).toEqual({ invalid: false, config });
  });
});

describe("store default and individual exceptions", () => {
  const custom = plan("custom", "SESSION", { enabled: true, threshold: 5 }, { enabled: true, days: [30, 7] });
  const plans = [plan("a"), plan("b", "POINT"), custom];
  // Draft input may repeat days; stored defaults are always normalized.
  const defaults = { balance: { enabled: true, thresholds: { SESSION: 2, POINT: 20 } }, expiry: { enabled: true, days: [21, 7, 7] } };
  const stored = { ...defaults, expiry: { enabled: true, days: [21, 7] } };

  it("changing the default updates only following plans, per quota unit, and freezes existing exceptions", () => {
    const c = computePlanReminderSave({ module: "course", plans, config: emptyConfig("course"), changes: { defaults, plans: {} } });
    expect(c.errors).toEqual([]);
    expect(c.byId.get("a")!.rule).toEqual({ balance: { enabled: true, threshold: 2 }, expiry: { enabled: true, days: [21, 7] } });
    expect(c.byId.get("b")!.rule.balance).toEqual({ enabled: true, threshold: 20 });
    expect(c.byId.get("custom")!.rule).toEqual(custom.rule);
    expect(c.config.custom.balance).toContain("custom");
    expect(c.summary).toMatchObject({ affected: 2, followDefault: 2, toCustom: 0 });
    expect(c.writes.map(s => s.plan.id).sort()).toEqual(["a", "b"]);
  });
  it("an explicit exception equal to the default stays individual when the default later changes", () => {
    const first = computePlanReminderSave({ module: "course", plans: [plan("a")], config: emptyConfig("course"), changes: { plans: { a: { expiry: { mode: "custom", value: { enabled: true, days: [14, 7] } } } } } });
    expect(first.writes).toEqual([]);
    expect(first.byId.get("a")!.modes.expiry).toBe("custom");
    const second = computePlanReminderSave({ module: "course", plans: [plan("a")], config: first.config, changes: { defaults, plans: {} } });
    expect(second.byId.get("a")!.rule.expiry.days).toEqual([14, 7]);
    expect(second.byId.get("a")!.rule.balance).toEqual({ enabled: true, threshold: 2 });
  });
  it("restoring an exception to the default writes the default and clears the exception", () => {
    const config = { ...emptyConfig("course"), defaults: stored, custom: { balance: ["custom"], expiry: ["custom"] } };
    const c = computePlanReminderSave({ module: "course", plans, config, changes: { plans: { custom: { balance: { mode: "default" }, expiry: { mode: "default" } } } } });
    expect(c.byId.get("custom")!.rule).toEqual({ balance: { enabled: true, threshold: 2 }, expiry: { enabled: true, days: [21, 7] } });
    expect(c.config.custom.balance).not.toContain("custom");
    expect(c.config.custom.expiry).not.toContain("custom");
    expect(c.summary).toMatchObject({ affected: 1, toDefault: 1 });
  });
  it("only the targeted reminder item changes", () => {
    const c = computePlanReminderSave({ module: "course", plans, config: emptyConfig("course"), changes: { plans: { custom: { expiry: { mode: "custom", value: { enabled: false, days: [] } } } } } });
    expect(c.byId.get("custom")!.rule).toEqual({ balance: custom.rule.balance, expiry: { enabled: false, days: [30, 7] } });
  });
  it("turning the default off keeps remembered thresholds and days", () => {
    const config = { ...emptyConfig("course"), defaults: stored };
    const following = plan("a", "SESSION", { enabled: true, threshold: 2 }, { enabled: true, days: [21, 7] });
    const c = computePlanReminderSave({ module: "course", plans: [following], config, changes: { defaults: { balance: { ...defaults.balance, enabled: false }, expiry: { ...defaults.expiry, enabled: false } }, plans: {} } });
    expect(c.byId.get("a")!.rule).toEqual({ balance: { enabled: false, threshold: 2 }, expiry: { enabled: false, days: [21, 7] } });
  });
});

describe("validation", () => {
  it("requires a threshold for every quota unit in use and never mixes units", () => {
    const c = computePlanReminderSave({ module: "course", plans: [plan("a"), plan("b", "POINT")], config: emptyConfig("course"), changes: { defaults: { balance: { enabled: true, thresholds: { SESSION: 2 } }, expiry: { enabled: true, days: [7] } }, plans: {} } });
    expect(c.errors[0]).toMatchObject({ field: "defaults", message: expect.stringContaining("點") });
  });
  it("rejects an enabled exception without a threshold or days, and beauty thresholds over 10000", () => {
    const c = computePlanReminderSave({ module: "beauty", plans: [plan("a", "VISIT"), plan("b", "VISIT")], config: emptyConfig("beauty"), changes: { plans: {
      a: { balance: { mode: "custom", value: { enabled: true, threshold: null } }, expiry: { mode: "custom", value: { enabled: true, days: [] } } },
      b: { balance: { mode: "custom", value: { enabled: true, threshold: 10001 } } },
    } } });
    expect(c.errors.map(e => `${e.planId}:${e.field}`)).toEqual(["a:balance", "a:expiry", "b:balance"]);
  });
});

describe("beauty backlog guard", () => {
  it("records when a low-balance rule is turned on or raised, not when lowered or unchanged", () => {
    const now = new Date("2026-12-02T03:00:00Z");
    const plans = [plan("on", "VISIT"), plan("raise", "VISIT", { enabled: true, threshold: 1 }), plan("lower", "VISIT", { enabled: true, threshold: 5 })];
    const c = computePlanReminderSave({ module: "beauty", now, plans, config: emptyConfig("beauty"), changes: { plans: {
      on: { balance: { mode: "custom", value: { enabled: true, threshold: 2 } } },
      raise: { balance: { mode: "custom", value: { enabled: true, threshold: 3 } } },
      lower: { balance: { mode: "custom", value: { enabled: true, threshold: 2 } } },
    } } });
    expect(Object.keys(c.config.balanceSince).sort()).toEqual(["on", "raise"]);
  });
});

describe("large catalogs", () => {
  it("batch-applies to 77 and 3000 plans without paging limits and stays fast", () => {
    for (const size of [77, 3000]) {
      const plans = Array.from({ length: size }, (_, i) => plan(`p${i}`, i % 3 ? "SESSION" : "POINT"));
      const changes = { plans: Object.fromEntries(plans.map(p => [p.id, { balance: { mode: "custom" as const, value: { enabled: true, threshold: p.unit === "POINT" ? 30 : 2 } } }])) };
      const started = performance.now();
      const c = computePlanReminderSave({ module: "course", plans, config: emptyConfig("course"), changes });
      expect(performance.now() - started).toBeLessThan(500);
      expect(c.summary.affected).toBe(size);
      expect(c.states.every(s => s.rule.balance.threshold === (s.plan.unit === "POINT" ? 30 : 2))).toBe(true);
      expect(c.states.every(s => s.rule.expiry.days.join() === "14,7")).toBe(true);
    }
  });
});
