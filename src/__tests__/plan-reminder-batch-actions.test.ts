import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  manager: vi.fn(), permission: vi.fn(), feature: vi.fn(), lock: vi.fn(), transaction: vi.fn(), query: vi.fn(), execute: vi.fn(),
  entitlement: vi.fn(), scope: vi.fn(), state: { inTx: false }, beautyManager: vi.fn(), beautyTx: vi.fn(), beautyPlans: vi.fn(), beautyUpdate: vi.fn(), charge: vi.fn(), audit: vi.fn(),
}));
const outside = vi.hoisted(() => <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A) => {
  if (m.state.inTx) throw new Error("outer client used inside the transaction");
  return fn(...args);
});
// Production pools hold one connection: the outer clients must not be used while the save transaction is open.
vi.mock("@/lib/db", () => ({ prisma: { $transaction: m.transaction, $queryRaw: outside(m.query), $executeRaw: outside(m.execute), storeFeatureEntitlement: { findFirst: outside(m.entitlement) } } }));
vi.mock("@/lib/course-db", () => ({ coursePrisma: { coursePointPlan: { findMany: outside(m.scope) } } }));
vi.mock("@/lib/beauty-db", () => ({ beautyPrisma: { beautyPlan: { findMany: m.beautyPlans } } }));
vi.mock("@/server/services/course-access", () => ({ courseManager: m.manager }));
vi.mock("@/server/services/course-store-lock", () => ({ lockCourseStore: m.lock }));
vi.mock("@/server/services/music-plan-scope", () => ({ musicPlanWhere: () => ({}), LEGACY_MUSIC_PLAN_IDS: [] }));
vi.mock("@/lib/permissions", () => ({ requireWritablePermission: m.permission }));
vi.mock("@/lib/feature-gate", () => ({ requireStoreFeature: m.feature }));
vi.mock("@/server/beauty/access", () => ({ beautyManager: m.beautyManager, beautyTransaction: m.beautyTx, audit: m.audit, beautyMember: vi.fn() }));
vi.mock("@/server/beauty/charge-runtime", () => ({ maintainCatalogCharge: m.charge }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { saveCoursePlanReminderBatch } from "@/server/actions/course-plan-reminders";
import { saveBeautyPlanReminderBatch } from "@/server/actions/beauty-reminders";

const sql = (call: unknown[]) => (call[0] as string[]).join("?");
const coursePlans = [
  { id: "a", name: "A", unit: "SESSION", isActive: true, lowBalanceEnabled: false, lowBalanceThreshold: null, expiryBody: null },
  { id: "b", name: "B", unit: "POINT", isActive: true, lowBalanceEnabled: false, lowBalanceThreshold: null, expiryBody: null },
  { id: "c", name: "C", unit: "SESSION", isActive: true, lowBalanceEnabled: true, lowBalanceThreshold: 5, expiryBody: JSON.stringify({ enabled: true, days: [30] }) },
];
let config: { body: string; updatedAt: Date }[] = [];
let placeholder = false;
const PLACEHOLDER = "1970-01-01 00:00:00";
const isEnsure = (call: unknown[]) => sql(call).includes('INSERT INTO "MessageTemplate"') && call.includes(PLACEHOLDER);
const configWrite = (call: unknown[]) => sql(call).includes('"MessageTemplate"') && !isEnsure(call) && !sql(call).includes("unnest");
beforeEach(() => {
  vi.resetAllMocks(); config = []; placeholder = false;
  m.manager.mockResolvedValue({ storeId: "s" }); m.entitlement.mockResolvedValue(null);
  m.scope.mockResolvedValue(coursePlans.map(p => ({ id: p.id })));
  m.query.mockImplementation(async (...call: unknown[]) => sql(call).includes('"StoreFeatureEntitlement"') ? m.scope(...call) : sql(call).includes('FROM "CoursePointPlan"') ? coursePlans : sql(call).includes('FROM "MessageTemplate"') ? config : []);
  m.execute.mockImplementation(async (...call: unknown[]) => {
    if (sql(call).includes('UPDATE "CoursePointPlan"')) return (call[3] as string[]).length;
    if (isEnsure(call)) { placeholder = true; return 1; }
    if (sql(call).includes('UPDATE "MessageTemplate"') && call.includes(PLACEHOLDER)) return placeholder ? 1 : 0;
    return 1;
  });
  m.transaction.mockImplementation(async (work: (tx: unknown) => unknown) => {
    m.state.inTx = true;
    try { return await work({ $queryRaw: m.query, $executeRaw: m.execute }); } finally { m.state.inTx = false; }
  });
});
const defaults = { balance: { enabled: true, thresholds: { SESSION: 2, POINT: 20 } }, expiry: { enabled: true, days: [21, 7] } };

it("saves the store default, updates only following plans grouped per unit, and keeps the exception", async () => {
  const result = await saveCoursePlanReminderBatch({ expectedStoreId: "s", expectedConfigRevision: null, defaults, plans: {} });
  expect(result).toMatchObject({ success: true });
  expect(m.permission).toHaveBeenCalledWith("business_hours.manage"); expect(m.lock).toHaveBeenCalledWith(expect.anything(), "s");
  const updates = m.execute.mock.calls.filter(c => sql(c).includes('UPDATE "CoursePointPlan"'));
  expect(updates.map(c => [c[1], c[2], c[3], c[4]])).toEqual([[true, 2, "s", ["a"]], [true, 20, "s", ["b"]]]);
  const expiry = m.execute.mock.calls.find(c => sql(c).includes("unnest"))!;
  expect(expiry.slice(2, 4)).toEqual([["course-expiry-plan:s:a", "course-expiry-plan:s:b"], [JSON.stringify({ enabled: true, days: [21, 7] }), JSON.stringify({ enabled: true, days: [21, 7] })]]);
  const written = m.execute.mock.calls.find(c => sql(c).includes('INSERT INTO "MessageTemplate"') && !sql(c).includes("unnest"))!;
  expect(JSON.parse(written[4] as string)).toMatchObject({ defaults, custom: { balance: ["c"], expiry: ["c"] } });
  // Only reminder columns/rows are written; nothing is queued or sent.
  expect(m.execute.mock.calls.every(c => /CoursePointPlan"\s*SET "lowBalanceEnabled"|MessageTemplate/.test(sql(c)))).toBe(true);
});
it("rejects another store's plan (scope read under the store lock) before any write", async () => {
  expect(await saveCoursePlanReminderBatch({ expectedStoreId: "s", expectedConfigRevision: null, plans: { other: { balance: { mode: "default" } } } })).toMatchObject({ success: false });
  expect(m.lock.mock.invocationCallOrder[0]).toBeLessThan(m.scope.mock.invocationCallOrder[0]);
  expect(m.execute).not.toHaveBeenCalled();
});
it("rejects a plan whose rule changed since the editor opened (course per-plan concurrency)", async () => {
  const baseline = { c: { balance: { enabled: true, threshold: 4 }, expiry: { enabled: true, days: [30] } } };
  expect(await saveCoursePlanReminderBatch({ expectedStoreId: "s", expectedConfigRevision: null, baseline, plans: { c: { balance: { mode: "default" } } } })).toMatchObject({ success: false, error: expect.stringContaining("已被其他人更新") });
  expect(m.execute).not.toHaveBeenCalled();
  baseline.c.balance.threshold = 5;
  expect(await saveCoursePlanReminderBatch({ expectedStoreId: "s", expectedConfigRevision: null, baseline, plans: { c: { balance: { mode: "default" } } } })).toMatchObject({ success: true });
});
it("a committed save stays a success when the post-save reload fails", async () => {
  let reads = 0;
  m.scope.mockImplementation(async () => { if (++reads > 1) throw new Error("reload"); return coursePlans.map(p => ({ id: p.id })); });
  expect(await saveCoursePlanReminderBatch({ expectedStoreId: "s", expectedConfigRevision: null, defaults, plans: {} })).toMatchObject({ success: true, workspace: null });
});
it("rejects a switched store and a stale default revision, keeping drafts on the client", async () => {
  expect(await saveCoursePlanReminderBatch({ expectedStoreId: "x", expectedConfigRevision: null, plans: {} })).toMatchObject({ success: false });
  config = [{ body: "{}", updatedAt: new Date("2026-12-02T00:00:00Z") }];
  expect(await saveCoursePlanReminderBatch({ expectedStoreId: "s", expectedConfigRevision: null, defaults, plans: {} })).toMatchObject({ success: false, error: expect.stringContaining("已被其他人更新") });
  expect(m.execute).not.toHaveBeenCalled();
});
it("validates mixed-unit defaults on the server", async () => {
  expect(await saveCoursePlanReminderBatch({ expectedStoreId: "s", expectedConfigRevision: null, defaults: { ...defaults, balance: { enabled: true, thresholds: { SESSION: 2 } } }, plans: {} })).toMatchObject({ success: false, error: expect.stringContaining("點") });
  expect(m.execute).not.toHaveBeenCalled();
});
it("blocks writes without permission", async () => {
  m.permission.mockRejectedValue(new Error("denied"));
  expect(await saveCoursePlanReminderBatch({ expectedStoreId: "s", expectedConfigRevision: null, plans: {} })).toMatchObject({ success: false });
  expect(m.transaction).not.toHaveBeenCalled();
});

const beautyRows = [
  { id: "p1", name: "五次", active: true, lowBalanceEnabled: false, lowBalanceThreshold: null, expiryReminder: { enabled: false, days: [14, 7] }, revision: 3 },
  { id: "p2", name: "十次", active: true, lowBalanceEnabled: false, lowBalanceThreshold: null, expiryReminder: { enabled: false, days: [14, 7] }, revision: 8 },
];
function beautySetup() {
  m.beautyManager.mockResolvedValue({ storeId: "b", userId: "u" });
  m.beautyPlans.mockResolvedValue(beautyRows);
  m.beautyUpdate.mockResolvedValue({ count: 1 });
  m.beautyTx.mockImplementation(async (_a: unknown, work: (tx: unknown) => unknown) => work({ beautyPlan: { findMany: m.beautyPlans, updateMany: m.beautyUpdate } }));
}
it("beauty: checks opened revisions, bumps each written plan and records the low-balance start time", async () => {
  beautySetup();
  const result = await saveBeautyPlanReminderBatch({ expectedStoreId: "b", expectedConfigRevision: null, revisions: { p1: 3 }, plans: { p1: { balance: { mode: "custom", value: { enabled: true, threshold: 2 } } } } });
  expect(result).toMatchObject({ success: true });
  expect(m.beautyUpdate).toHaveBeenCalledOnce();
  expect(m.beautyUpdate.mock.calls[0][0]).toMatchObject({ where: { storeId: "b", id: "p1", revision: 3 }, data: { lowBalanceEnabled: true, lowBalanceThreshold: 2, revision: { increment: 1 } } });
  expect(m.charge).toHaveBeenCalledWith(expect.anything(), "b", "plan", { id: "p1", revision: 4 }, false);
  // The config row is created before the Store-locked beauty transaction; inside it only an UPDATE runs.
  expect(isEnsure(m.execute.mock.calls[0])).toBe(true);
  expect(m.execute.mock.calls.filter(c => configWrite(c) && sql(c).includes("INSERT"))).toHaveLength(0);
  const written = m.execute.mock.calls.find(c => configWrite(c) && sql(c).includes('UPDATE "MessageTemplate"'))!;
  expect(Object.keys(JSON.parse(written[1] as string).balanceSince)).toEqual(["p1"]);
});
it("beauty: a plan changed elsewhere since opening is a conflict with no writes", async () => {
  beautySetup();
  expect(await saveBeautyPlanReminderBatch({ expectedStoreId: "b", expectedConfigRevision: null, revisions: { p1: 2 }, plans: { p1: { balance: { mode: "default" } } } })).toMatchObject({ success: false, error: expect.stringContaining("已被更新") });
  expect(m.beautyUpdate).not.toHaveBeenCalled(); expect(m.execute.mock.calls.filter(configWrite)).toHaveLength(0);
});
it("beauty: a default-config write failure aborts the plan transaction", async () => {
  beautySetup();
  m.execute.mockResolvedValue(0);
  const result = await saveBeautyPlanReminderBatch({ expectedStoreId: "b", expectedConfigRevision: null, defaults: { balance: { enabled: false, thresholds: {} }, expiry: { enabled: true, days: [7] } }, plans: {} });
  expect(result).toMatchObject({ success: false });
});

it("new plans follow a saved store default; stores without one are untouched", async () => {
  const { applyCourseNewPlanReminderDefaults, applyBeautyNewPlanReminderDefaults } = await import("@/server/services/plan-reminder-config");
  const tx = { $queryRaw: m.query, $executeRaw: m.execute };
  expect(await applyCourseNewPlanReminderDefaults(tx as never, "s", { id: "n", unit: "POINT", lowBalanceEnabled: false, lowBalanceThreshold: null })).toBeNull();
  expect(m.execute).not.toHaveBeenCalled();
  config = [{ updatedAt: new Date("2026-12-02T00:00:00Z"), body: JSON.stringify({ v: 1, defaults, custom: { balance: [], expiry: [] }, balanceSince: {} }) }];
  expect(await applyCourseNewPlanReminderDefaults(tx as never, "s", { id: "n", unit: "POINT", lowBalanceEnabled: false, lowBalanceThreshold: null })).toEqual({ balance: { enabled: true, threshold: 20 }, expiry: { enabled: true, days: [21, 7] } });
  expect(m.execute.mock.calls.map(c => sql(c))).toEqual([expect.stringContaining('UPDATE "CoursePointPlan"'), expect.stringContaining('INSERT INTO "MessageTemplate"')]);
  m.execute.mockClear();
  // An explicit value from the beauty plan form is kept; untouched fields follow the default.
  const beauty = await applyBeautyNewPlanReminderDefaults(tx as never, tx as never, "b", { id: "n", lowBalanceEnabled: true, lowBalanceThreshold: 6, expiryReminder: { enabled: false, days: [14, 7] } });
  expect(beauty).toEqual({ balance: { enabled: true, threshold: 6 }, expiry: { enabled: true, days: [21, 7] } });
  // An explicit "off" from the form is kept too, and does not record a start time.
  m.execute.mockClear();
  expect(await applyBeautyNewPlanReminderDefaults(tx as never, tx as never, "b", { id: "n2", lowBalanceEnabled: false, lowBalanceThreshold: null, expiryReminder: { enabled: false, days: [14, 7] } }, { balanceExplicit: true })).toMatchObject({ balance: { enabled: false } });
  expect(m.execute.mock.calls.filter(c => sql(c).includes('"MessageTemplate"'))).toHaveLength(0);
  // Without an explicit value the default (on) applies and a start time is recorded.
  config = [{ updatedAt: new Date("2026-12-02T00:00:00Z"), body: JSON.stringify({ v: 1, defaults: { ...defaults, balance: { enabled: true, thresholds: { VISIT: 2 } } }, custom: { balance: [], expiry: [] }, balanceSince: {} }) }];
  m.execute.mockClear();
  await applyBeautyNewPlanReminderDefaults(tx as never, tx as never, "b", { id: "n3", lowBalanceEnabled: false, lowBalanceThreshold: null, expiryReminder: { enabled: false, days: [14, 7] } });
  const since = m.execute.mock.calls.find(c => sql(c).includes('"MessageTemplate"'))!;
  expect(Object.keys(JSON.parse(since.find(v => typeof v === "string" && v.includes("balanceSince")) as string).balanceSince)).toEqual(["n3"]);
});
it("recordBeautyBalanceSince records only when a rule turns on or is raised", async () => {
  const { recordBeautyBalanceSince } = await import("@/server/services/plan-reminder-config");
  await recordBeautyBalanceSince({ $queryRaw: m.query, $executeRaw: m.execute } as never, "b", "p", { enabled: true, threshold: 3 }, { enabled: true, threshold: 2 });
  await recordBeautyBalanceSince({ $queryRaw: m.query, $executeRaw: m.execute } as never, "b", "p", { enabled: true, threshold: 3 }, { enabled: false, threshold: 5 });
  expect(m.execute).not.toHaveBeenCalled();
  // Runs inside the Store-locked beauty transaction: it only UPDATEs the pre-created row, never INSERTs.
  placeholder = true;
  await recordBeautyBalanceSince({ $queryRaw: m.query, $executeRaw: m.execute } as never, "b", "p", { enabled: true, threshold: 3 }, { enabled: true, threshold: 4 });
  expect(m.execute).toHaveBeenCalledOnce();
  expect(sql(m.execute.mock.calls[0])).toContain('UPDATE "MessageTemplate"');
  placeholder = false; m.execute.mockClear();
  await expect(recordBeautyBalanceSince({ $queryRaw: m.query, $executeRaw: m.execute } as never, "b", "p", { enabled: false, threshold: null }, { enabled: true, threshold: 1 })).rejects.toThrow("已被其他人更新");
  expect(m.execute.mock.calls.some(c => sql(c).includes("INSERT"))).toBe(false);
});
