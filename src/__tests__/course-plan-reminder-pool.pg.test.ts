// Production incident (2026-12-03): saving the course plan reminder default (77 plans, 76 following the default,
// remaining-balance reminder off → 1 session) failed with DB_CONNECTION. The save transaction held the only pooled
// connection (connection_limit=1) and then asked the outer client for the store's music entitlement, which waited
// for that same connection until the pool timed out.
// This runs the real batch action against real PostgreSQL with production pool settings: connection_limit=1 on
// both clients, short pool timeout. Needs PLAN_REMINDER_POOL_PG_URL (a disposable database; a new schema is used).
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { PrismaClient as CoursePrismaClient } from "../../generated/course-client";

const baseUrl = process.env.PLAN_REMINDER_POOL_PG_URL;
const schema = `plan_reminder_pool_${Date.now()}`;
const STORE = "pool-course-store", OTHER = "pool-course-other";
const url = (() => {
  if (!baseUrl) return "";
  const u = new URL(baseUrl);
  u.searchParams.set("schema", schema); u.searchParams.set("connection_limit", "1"); u.searchParams.set("pool_timeout", "3");
  return u.toString();
})();
const clients = vi.hoisted(() => ({ main: null as unknown, course: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, unstable_cache: <T>(fn: T) => fn }));
vi.mock("@/lib/db", () => ({ get prisma() { return clients.main; } }));
vi.mock("@/lib/course-db", () => ({ get coursePrisma() { return clients.course; } }));
vi.mock("@/lib/permissions", () => ({ requireWritablePermission: async () => undefined }));
vi.mock("@/lib/feature-gate", () => ({ requireStoreFeature: async () => undefined }));
vi.mock("@/server/services/course-access", () => ({ courseManager: async () => ({ storeId: STORE }) }));

let main: PrismaClient, course: CoursePrismaClient;
const planIds = Array.from({ length: 77 }, (_, i) => `pool-plan-${String(i + 1).padStart(2, "0")}`);
const EXCEPTION = planIds[76];
const snapshot = async () => ({
  cards: await course.$queryRawUnsafe(`SELECT id,"planId",remaining,"closedAt" FROM "CoursePointCard" ORDER BY id`),
  entries: await course.$queryRawUnsafe(`SELECT count(*)::int n FROM "CoursePointEntry"`),
  logs: await main.messageLog.count(),
  other: await course.coursePointPlan.findMany({ where: { storeId: OTHER }, orderBy: { id: "asc" } }),
});

beforeAll(async () => {
  if (!baseUrl) return;
  const admin = new PrismaClient({ datasourceUrl: baseUrl });
  await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  await admin.$disconnect();
  // Both schemas share the production database; they have no models in common.
  const ddlClient = new PrismaClient({ datasourceUrl: url.replace("connection_limit=1", "connection_limit=2") });
  for (const file of ["prisma/schema.prisma", "course-prisma/schema.prisma"]) {
    const ddl = execFileSync("node_modules/.bin/prisma", ["migrate", "diff", "--from-empty", "--to-schema-datamodel", file, "--script"], { encoding: "utf8" });
    for (const statement of ddl.split(";").map(s => s.trim()).filter(Boolean)) await ddlClient.$executeRawUnsafe(statement);
  }
  await ddlClient.$disconnect();
  main = new PrismaClient({ datasourceUrl: url }); course = new CoursePrismaClient({ datasourceUrl: url });
  clients.main = main; clients.course = course;
  for (const id of [STORE, OTHER]) await main.store.create({ data: { id, slug: id, name: id, industryModule: "COURSE", plan: "GROWTH" } as never });
  await main.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "business.fitness", status: "ENABLED" } });
  for (const id of planIds) await course.coursePointPlan.create({ data: { id, storeId: STORE, name: `方案 ${id}`, points: 10, validDays: 90, unit: "SESSION" } });
  await course.coursePointPlan.create({ data: { id: "pool-other-plan", storeId: OTHER, name: "他店方案", points: 10, validDays: 90, unit: "SESSION" } });
  // Customer holdings that a reminder save must never touch.
  for (const [i, planId] of [planIds[0], EXCEPTION].entries())
    await course.$executeRawUnsafe(`INSERT INTO "CoursePointCard"(id,"storeId","planId","nameSnapshot",unit,remaining,"requestKey","expiresAt") VALUES ($1,$2,$3,'卡','SESSION',$4,$1,now()+interval '30 days')`, `pool-card-${i}`, STORE, planId, 2 + i);
}, 240000);
afterAll(async () => { await main?.$disconnect(); await course?.$disconnect(); });

it.skipIf(!baseUrl)("77 plans, 76 following the default: turning the remaining reminder on at 1 session saves and reads back", async () => {
  const { getCoursePlanReminderWorkspace, saveCoursePlanReminderBatch } = await import("@/server/actions/course-plan-reminders");
  // One plan is an individual exception (remaining ≤ 3, expiry 30 days), set through the same batch save.
  let ws = await getCoursePlanReminderWorkspace();
  expect(ws.plans).toHaveLength(77);
  const seeded = await saveCoursePlanReminderBatch({ expectedStoreId: STORE, expectedConfigRevision: ws.configRevision,
    plans: { [EXCEPTION]: { balance: { mode: "custom", value: { enabled: true, threshold: 3 } }, expiry: { mode: "custom", value: { enabled: true, days: [30] } } } },
    baseline: { [EXCEPTION]: ws.plans.find(p => p.id === EXCEPTION)!.rule } });
  expect(seeded.success ? null : seeded).toBeNull();
  const before = await snapshot();
  ws = await getCoursePlanReminderWorkspace();

  // The reported action: store default remaining reminder off → 1 session; nothing else changed.
  const started = Date.now();
  const saved = await saveCoursePlanReminderBatch({ expectedStoreId: STORE, expectedConfigRevision: ws.configRevision,
    defaults: { ...ws.config.defaults, balance: { enabled: true, thresholds: { SESSION: 1 } } }, plans: {} });
  expect(saved.success ? null : saved).toBeNull();
  expect(saved).toMatchObject({ summary: { followDefault: 76 } });
  expect(Date.now() - started).toBeLessThan(3000); // well under the 3 s pool timeout: no waiting on a connection

  const read = await getCoursePlanReminderWorkspace();
  const followers = read.plans.filter(p => p.id !== EXCEPTION);
  expect(followers).toHaveLength(76);
  for (const plan of followers) expect(plan.rule).toEqual({ balance: { enabled: true, threshold: 1 }, expiry: { enabled: true, days: [14, 7] } });
  expect(read.plans.find(p => p.id === EXCEPTION)!.rule).toEqual({ balance: { enabled: true, threshold: 3 }, expiry: { enabled: true, days: [30] } });
  expect(read.config.defaults.balance).toEqual({ enabled: true, thresholds: { SESSION: 1 } });
  expect(read.config.custom.balance).toEqual([EXCEPTION]);
  expect(read.configRevision).not.toBe(ws.configRevision);
  // Only reminder columns changed: holdings, ledger, other stores and sending are untouched.
  expect(await snapshot()).toEqual(before);
  expect(before.logs).toBe(0);
}, 60000);

it.skipIf(!baseUrl)("a failed save writes nothing (stale revision is rejected inside the transaction)", async () => {
  const { getCoursePlanReminderWorkspace, saveCoursePlanReminderBatch } = await import("@/server/actions/course-plan-reminders");
  const ws = await getCoursePlanReminderWorkspace();
  const rows = await course.coursePointPlan.findMany({ where: { storeId: STORE }, orderBy: { id: "asc" } });
  const result = await saveCoursePlanReminderBatch({ expectedStoreId: STORE, expectedConfigRevision: "stale",
    defaults: { ...ws.config.defaults, balance: { enabled: false, thresholds: {} } }, plans: {} });
  expect(result).toMatchObject({ success: false });
  expect(await course.coursePointPlan.findMany({ where: { storeId: STORE }, orderBy: { id: "asc" } })).toEqual(rows);
  expect((await getCoursePlanReminderWorkspace()).configRevision).toBe(ws.configRevision);
}, 60000);
