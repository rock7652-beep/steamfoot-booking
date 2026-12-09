// Runs the reminder-default SQL against real Postgres semantics (PGlite) with the production MessageTemplate DDL.
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ db: null as unknown as { $queryRaw: (s: TemplateStringsArray, ...v: unknown[]) => Promise<unknown>; $executeRaw: (s: TemplateStringsArray, ...v: unknown[]) => Promise<number>; $transaction: (w: (tx: unknown) => unknown) => unknown; storeFeatureEntitlement: { findFirst: () => Promise<null> } }, scope: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ get prisma() { return m.db; } }));
vi.mock("@/lib/course-db", () => ({ coursePrisma: { coursePointPlan: { findMany: m.scope } } }));
vi.mock("@/server/services/course-access", () => ({ courseManager: async () => ({ storeId: "s" }) }));
vi.mock("@/server/services/course-store-lock", () => ({ lockCourseStore: async () => undefined }));
vi.mock("@/server/services/music-plan-scope", () => ({ musicPlanWhere: () => ({}), LEGACY_MUSIC_PLAN_IDS: [] }));
vi.mock("@/lib/permissions", () => ({ requireWritablePermission: async () => undefined }));
vi.mock("@/lib/feature-gate", () => ({ requireStoreFeature: async () => undefined }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
import { readPlanReminderConfig, writePlanReminderConfig, applyCourseNewPlanReminderDefaults } from "@/server/services/plan-reminder-config";
import { saveCoursePlanReminderBatch, getCoursePlanReminderWorkspace } from "@/server/actions/course-plan-reminders";
import { emptyConfig } from "@/lib/plan-reminder-rules";

let pg: PGlite;
const toSql = (strings: TemplateStringsArray) => strings.reduce((sql, part, i) => sql + (i ? `$${i}` : "") + part, "");
beforeAll(async () => {
  pg = new PGlite();
  // A non-UTC session must not break the UTC revision compare.
  await pg.exec(`SET TIME ZONE 'Asia/Taipei'`);
  await pg.exec(`CREATE TYPE "ReminderChannel" AS ENUM ('EMAIL','LINE','SMS');
    CREATE TABLE "MessageTemplate" ("id" TEXT PRIMARY KEY,"storeId" TEXT NOT NULL,"name" TEXT NOT NULL,"channel" "ReminderChannel" NOT NULL DEFAULT 'LINE',"body" TEXT NOT NULL,"isDefault" BOOLEAN NOT NULL DEFAULT false,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL);
    CREATE TYPE "CoursePointUnit" AS ENUM ('SESSION','POINT');
    CREATE TABLE "CoursePointPlan" ("id" TEXT PRIMARY KEY,"storeId" TEXT NOT NULL,"name" TEXT NOT NULL,"unit" "CoursePointUnit" NOT NULL DEFAULT 'SESSION',"isActive" BOOLEAN NOT NULL DEFAULT true,"points" INT NOT NULL DEFAULT 10,"lowBalanceEnabled" BOOLEAN NOT NULL DEFAULT false,"lowBalanceThreshold" INT);
    CREATE TABLE "StoreFeatureEntitlement" ("id" TEXT PRIMARY KEY,"storeId" TEXT NOT NULL,"featureKey" TEXT NOT NULL,"status" TEXT NOT NULL);`);
  const client = {
    $queryRaw: async (s: TemplateStringsArray, ...v: unknown[]) => (await pg.query(toSql(s), v)).rows,
    $executeRaw: async (s: TemplateStringsArray, ...v: unknown[]) => (await pg.query(toSql(s), v)).affectedRows ?? 0,
    storeFeatureEntitlement: { findFirst: async () => null },
  };
  m.db = { ...client, $transaction: async (work: (tx: unknown) => unknown) => { await pg.exec("BEGIN"); try { const r = await work(client); await pg.exec("COMMIT"); return r; } catch (e) { await pg.exec("ROLLBACK"); throw e; } } };
});
afterAll(async () => { await pg.close(); });
beforeEach(async () => {
  await pg.exec(`DELETE FROM "MessageTemplate"; DELETE FROM "CoursePointPlan";
    INSERT INTO "CoursePointPlan"(id,"storeId",name,unit) VALUES ('a','s','A','SESSION'),('b','s','B','POINT'),('x','other','X','SESSION');
    INSERT INTO "CoursePointPlan"(id,"storeId",name,unit,"lowBalanceEnabled","lowBalanceThreshold") VALUES ('c','s','C','SESSION',true,5);
    INSERT INTO "MessageTemplate"(id,"storeId",name,body,"updatedAt") VALUES ('course-expiry-plan:s:c','s','課程方案個別到期提醒設定','{"enabled":true,"days":[30]}',now());`);
  m.scope.mockResolvedValue([{ id: "a" }, { id: "b" }, { id: "c" }]);
});

it("config insert, revision-checked update and stale-revision conflict", async () => {
  expect(await readPlanReminderConfig(m.db as never, "s", "course")).toMatchObject({ revision: null, invalid: false });
  await writePlanReminderConfig(m.db as never, "s", emptyConfig("course"), null);
  await expect(writePlanReminderConfig(m.db as never, "s", emptyConfig("course"), null)).rejects.toThrow("已被其他人更新");
  const first = await readPlanReminderConfig(m.db as never, "s", "course");
  await writePlanReminderConfig(m.db as never, "s", { ...emptyConfig("course"), custom: { balance: ["a"], expiry: [] } }, first.revision);
  const second = await readPlanReminderConfig(m.db as never, "s", "course");
  expect(second.revision).not.toBe(first.revision);
  expect(second.config.custom.balance).toEqual(["a"]);
  await expect(writePlanReminderConfig(m.db as never, "s", emptyConfig("course"), first.revision)).rejects.toThrow("已被其他人更新");
});

it("batch save writes grouped columns and unnest-upserted expiry rows in one store only", async () => {
  const result = await saveCoursePlanReminderBatch({ expectedStoreId: "s", expectedConfigRevision: null, plans: {}, defaults: { balance: { enabled: true, thresholds: { SESSION: 2, POINT: 20 } }, expiry: { enabled: true, days: [21, 7] } } });
  expect(result).toMatchObject({ success: true, summary: { affected: 2, followDefault: 2 } });
  const plans = (await pg.query<{ id: string; lowBalanceEnabled: boolean; lowBalanceThreshold: number | null }>(`SELECT id,"lowBalanceEnabled","lowBalanceThreshold" FROM "CoursePointPlan" ORDER BY id`)).rows;
  expect(plans).toEqual([
    { id: "a", lowBalanceEnabled: true, lowBalanceThreshold: 2 }, { id: "b", lowBalanceEnabled: true, lowBalanceThreshold: 20 },
    { id: "c", lowBalanceEnabled: true, lowBalanceThreshold: 5 }, { id: "x", lowBalanceEnabled: false, lowBalanceThreshold: null },
  ]);
  const rows = (await pg.query<{ id: string; body: string; channel: string }>(`SELECT id,body,channel FROM "MessageTemplate" WHERE id LIKE 'course-expiry-plan:%' ORDER BY id`)).rows;
  expect(rows).toEqual([
    { id: "course-expiry-plan:s:a", body: '{"enabled":true,"days":[21,7]}', channel: "LINE" },
    { id: "course-expiry-plan:s:b", body: '{"enabled":true,"days":[21,7]}', channel: "LINE" },
    { id: "course-expiry-plan:s:c", body: '{"enabled":true,"days":[30]}', channel: "LINE" },
  ]);
  const workspace = await getCoursePlanReminderWorkspace();
  expect(workspace.plans.find(p => p.id === "c")!.rule).toEqual({ balance: { enabled: true, threshold: 5 }, expiry: { enabled: true, days: [30] } });
  expect(workspace.configRevision).not.toBeNull();
  // Second save with the returned revision: restore C to default (an update path through ON CONFLICT).
  expect(await saveCoursePlanReminderBatch({ expectedStoreId: "s", expectedConfigRevision: workspace.configRevision, plans: { c: { balance: { mode: "default" }, expiry: { mode: "default" } } } })).toMatchObject({ success: true });
  expect((await pg.query(`SELECT body FROM "MessageTemplate" WHERE id='course-expiry-plan:s:c'`)).rows).toEqual([{ body: '{"enabled":true,"days":[21,7]}' }]);
  // A stale revision is rejected and rolls back.
  expect(await saveCoursePlanReminderBatch({ expectedStoreId: "s", expectedConfigRevision: workspace.configRevision, plans: { a: { balance: { mode: "custom", value: { enabled: false, threshold: 2 } } } } })).toMatchObject({ success: false });
  expect((await pg.query(`SELECT "lowBalanceEnabled" FROM "CoursePointPlan" WHERE id='a'`)).rows).toEqual([{ lowBalanceEnabled: true }]);
});

it("a new course plan gets the saved default through real SQL", async () => {
  await saveCoursePlanReminderBatch({ expectedStoreId: "s", expectedConfigRevision: null, plans: {}, defaults: { balance: { enabled: true, thresholds: { SESSION: 3, POINT: 30 } }, expiry: { enabled: true, days: [10] } } });
  await pg.exec(`INSERT INTO "CoursePointPlan"(id,"storeId",name,unit) VALUES ('n','s','N','POINT')`);
  await applyCourseNewPlanReminderDefaults(m.db as never, "s", { id: "n", unit: "POINT", lowBalanceEnabled: false, lowBalanceThreshold: null });
  expect((await pg.query(`SELECT "lowBalanceEnabled","lowBalanceThreshold" FROM "CoursePointPlan" WHERE id='n'`)).rows).toEqual([{ lowBalanceEnabled: true, lowBalanceThreshold: 30 }]);
  expect((await pg.query(`SELECT body FROM "MessageTemplate" WHERE id='course-expiry-plan:s:n'`)).rows).toEqual([{ body: '{"enabled":true,"days":[10]}' }]);
});

it("music stores manage session plans only; the scope is read through real SQL", async () => {
  await pg.exec(`INSERT INTO "StoreFeatureEntitlement" VALUES ('e','s','business.music','ENABLED')`);
  try {
    expect((await getCoursePlanReminderWorkspace()).plans.map(p => p.id)).toEqual(["a", "c"]);
  } finally { await pg.exec(`DELETE FROM "StoreFeatureEntitlement"`); }
  expect((await getCoursePlanReminderWorkspace()).plans.map(p => p.id)).toEqual(["a", "b", "c"]);
});
