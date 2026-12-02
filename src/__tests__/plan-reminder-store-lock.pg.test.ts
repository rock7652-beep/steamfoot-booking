// Real Postgres: the beauty transaction holds Store FOR UPDATE on its own connection; the reminder config
// write from the main connection must not wait on it (MessageTemplate.storeId FK). Needs PLAN_REMINDER_LOCK_PG_URL.
import { afterAll, beforeAll, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { ensurePlanReminderConfigRow, readPlanReminderConfig, recordBeautyBalanceSince, writePlanReminderConfig } from "@/server/services/plan-reminder-config";
import { emptyConfig } from "@/lib/plan-reminder-rules";
const url = process.env.PLAN_REMINDER_LOCK_PG_URL;
// `pg` ships without types here; only the few calls below are used.
type Client = { connect(): Promise<void>; end(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }> };
const PG_MODULE: string = "pg";
const schema = `plan_reminder_lock_${Date.now()}`;
const toSql = (s: TemplateStringsArray) => s.reduce((sql, part, i) => sql + (i ? `$${i}` : "") + part, "");
const raw = (c: Client) => ({
  $queryRaw: async (s: TemplateStringsArray, ...v: unknown[]) => (await c.query(toSql(s), v)).rows,
  $executeRaw: async (s: TemplateStringsArray, ...v: unknown[]) => (await c.query(toSql(s), v)).rowCount ?? 0,
}) as never;
let beauty: Client, main: Client;
beforeAll(async () => {
  if (!url) return;
  const { Client: PgClient } = (await import(/* @vite-ignore */ PG_MODULE)) as unknown as { Client: new (options: { connectionString: string }) => Client };
  beauty = new PgClient({ connectionString: url }); main = new PgClient({ connectionString: url });
  await beauty.connect(); await main.connect();
  // Same FK as prisma/migrations/0_baseline (MessageTemplate.storeId → Store.id).
  await main.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema};
    CREATE TYPE "ReminderChannel" AS ENUM ('EMAIL','LINE','SMS');
    CREATE TABLE "Store" (id TEXT PRIMARY KEY);
    CREATE TABLE "MessageTemplate" ("id" TEXT PRIMARY KEY,"storeId" TEXT NOT NULL REFERENCES "Store"(id),"name" TEXT NOT NULL,"channel" "ReminderChannel" NOT NULL DEFAULT 'LINE',"body" TEXT NOT NULL,"isDefault" BOOLEAN NOT NULL DEFAULT false,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL);
    INSERT INTO "Store" VALUES ('b'),('c');
    SET lock_timeout='1500ms';`);
  await beauty.query(`SET search_path TO ${schema}`);
});
afterAll(async () => { await beauty?.end(); await main?.end(); });
const locked = async (work: () => Promise<unknown>) => {
  await beauty.query(`BEGIN`); await beauty.query(`SELECT id FROM "Store" WHERE id='b' FOR UPDATE`);
  try { return await work(); } finally { await beauty.query(`ROLLBACK`); }
};

it.skipIf(!url)("without the row, inserting the config row waits on the Store lock (the reported stall)", async () => {
  await expect(locked(() => writePlanReminderConfig(raw(main), "b", emptyConfig("beauty"), null))).rejects.toThrow(/lock timeout/);
});

it.skipIf(!url)("with the row created first, every write inside the locked transaction proceeds", async () => {
  await ensurePlanReminderConfigRow(raw(main), "b");
  expect(await readPlanReminderConfig(raw(main), "b", "beauty")).toMatchObject({ revision: null, invalid: false });
  await locked(() => recordBeautyBalanceSince(raw(main), "b", "p1", { enabled: false, threshold: null }, { enabled: true, threshold: 2 }));
  const saved = await readPlanReminderConfig(raw(main), "b", "beauty");
  expect(saved.revision).not.toBeNull();
  expect(Object.keys(saved.config.balanceSince)).toEqual(["p1"]);
  await locked(() => writePlanReminderConfig(raw(main), "b", { ...saved.config, custom: { balance: ["p1"], expiry: [] } }, saved.revision, { insert: false }));
  await ensurePlanReminderConfigRow(raw(main), "b"); // idempotent; keeps the saved row
  expect((await readPlanReminderConfig(raw(main), "b", "beauty")).config.custom.balance).toEqual(["p1"]);
});

it.skipIf(!url)("insert:false never inserts: a missing row is a conflict, not a wait", async () => {
  await expect(locked(() => writePlanReminderConfig(raw(main), "c", emptyConfig("beauty"), null, { insert: false }))).rejects.toThrow("已被其他人更新");
});
