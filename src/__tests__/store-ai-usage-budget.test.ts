import { Prisma } from "@prisma/client";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = new PGlite();
async function query(strings: TemplateStringsArray, ...values: unknown[]) {
  const sql = Prisma.sql(strings, ...values);
  return (await db.query(sql.text, sql.values)).rows;
}
vi.mock("@/lib/db", () => ({ prisma: { $queryRaw: query } }));
const { getStoreAiDailyBudget, getStoreAiTrialUsage } = await import("@/server/queries/brand-ai-usage");
const { estimateBrandAiMicros } = await import("@/server/services/brand-ai-pricing");

const now = new Date("2026-12-05T04:00:00Z"); // 12:00 Taiwan
beforeAll(async () => {
  await db.exec(`CREATE TABLE "Store"(id text PRIMARY KEY, name text NOT NULL);
    CREATE TABLE "StoreAiTrialLog"(id serial, "storeId" text, channel text, model text, outcome text, attempts int, "inputTokens" int, "outputTokens" int,
      diagnostics jsonb, "createdAt" timestamptz);
    INSERT INTO "Store" VALUES ('a','暖暖蒸足'),('b','竹北運動'),('c','暖暖蒸足');`);
  const row = (store: string, channel: string, model: string, outcome: string, input: number, output: number, diag: object, at: string) =>
    db.query(`INSERT INTO "StoreAiTrialLog"("storeId",channel,model,outcome,attempts,"inputTokens","outputTokens",diagnostics,"createdAt") VALUES ($1,$2,$3,$4,1,$5,$6,$7,$8)`,
      [store, channel, model, outcome, input, output, JSON.stringify(diag), at]);
  await row("a", "LINE", "gpt-6.2-sol", "ANSWER", 10000, 100, { reasoning: "low", requests: 2, cache: { cached: 8000, write30m: 0, write12h: 1500 } }, "2026-12-05T02:00:00Z");
  await row("a", "LINE", "gpt-6.2-sol", "ANSWER", 12000, 80, { reasoning: "low", cache: { cached: 9000, write30m: 500, write12h: 0 } }, "2026-12-05T03:00:00Z");
  await row("a", "LINE", "gpt-6-luna", "ANSWER", 9000, 90, {}, "2026-12-05T01:00:00Z");
  // Yesterday (Taiwan): in the range totals only when the range covers it; never in today's spend.
  await row("b", "TRIAL", "gpt-6.2-sol", "ANSWER", 5000, 50, { reasoning: "low" }, "2026-12-04T10:00:00Z");
  // A different store with the same name: its own row and its own cap.
  await row("c", "LINE", "gpt-6.2-sol", "ANSWER", 1000, 10, { reasoning: "low" }, "2026-12-05T02:30:00Z");
  // In flight: no usage yet, not part of the finished spend.
  await row("b", "LINE", "gpt-6.2-sol", "PENDING", 0, 0, {}, "2026-12-05T03:30:00Z");
}, 30000);
afterAll(async () => { await db.close(); });

it("lists each store's models with reasoning level, cache reads and writes, and the cache-aware estimate", async () => {
  const rows = await getStoreAiTrialUsage("2026-12-05", "2026-12-05");
  const a = rows.find((r) => r.storeId === "a")!;
  expect(a).toMatchObject({ channel: "LINE", turns: 3, calls: 4, inputTokens: 31000, outputTokens: 270, cachedTokens: 17000, cacheWriteTokens: 2000 });
  expect([...a.models].sort()).toEqual(["gpt-6-luna", "gpt-6.2-sol（low）"]);
  const expected = estimateBrandAiMicros("gpt-6.2-sol", 22000, 180, { cached: 17000, write30m: 500, write12h: 1500 })! + estimateBrandAiMicros("gpt-6-luna", 9000, 90)!;
  expect(a.estimatedMicros).toBeCloseTo(expected, 6);
  expect(rows.some((r) => r.store === "竹北運動" && r.channel === "TRIAL")).toBe(false);
  // Same name, different store: never merged (names are not unique).
  expect(rows.find((r) => r.storeId === "c")).toMatchObject({ store: "暖暖蒸足", turns: 1, inputTokens: 1000 });
});

it("reports today's finished spend per store against the per-store daily cap", async () => {
  const budget = await getStoreAiDailyBudget(undefined, now);
  expect(budget.limitMicros).toBe(1_000_000);
  // 竹北: yesterday's turn and an in-flight one only. The two 暖暖蒸足 stores are counted apart, as the cap is enforced.
  expect(budget.stores.map((s) => s.storeId)).toEqual(["a", "c"]);
  const usage = await getStoreAiTrialUsage("2026-12-05", "2026-12-05");
  for (const id of ["a", "c"])
    expect(budget.stores.find((s) => s.storeId === id)!.micros).toBeCloseTo(usage.find((r) => r.storeId === id)!.estimatedMicros, 6);
});

it("includes metered public search in HQ totals and retains pending reservations without inventing tokens", async () => {
  await db.exec(`INSERT INTO "Store" VALUES ('search','查詢測試'),('reserved','查詢預留');
    INSERT INTO "StoreAiTrialLog"("storeId",channel,model,outcome,attempts,"inputTokens","outputTokens",diagnostics,"createdAt") VALUES
    ('search','MSGR','gpt-6-luna','ANSWER',1,1000,100,'{"publicSearchMicros":11350,"publicSearchUsage":{"inputTokens":1200,"outputTokens":100,"webSearchCalls":1}}','2026-12-05T03:00:00Z'),
    ('reserved','LINE',NULL,'PENDING',0,NULL,NULL,'{"publicSearchMicros":312925}','2026-12-05T03:00:00Z');`);
  try {
    const rows = await getStoreAiTrialUsage("2026-12-05", "2026-12-05");
    const answered = rows.find(r => r.storeId === "search")!;
    const expected = estimateBrandAiMicros("gpt-6-luna", 1000, 100)! + 11350;
    expect(answered).toMatchObject({turns: 1, calls: 2, inputTokens: 2200, outputTokens: 200, estimatedMicros: expected});
    expect(answered.models).toContain("gpt-5.4-mini（公開查詢）");
    expect(rows.find(r => r.storeId === "reserved")).toMatchObject({turns: 1, calls: 0, inputTokens: 0, outputTokens: 0, estimatedMicros: 312925});
    const budget = await getStoreAiDailyBudget(undefined, now);
    expect(budget.stores.find(r => r.storeId === "search")?.micros).toBe(expected);
    expect(budget.stores.find(r => r.storeId === "reserved")?.micros).toBe(312925);
  } finally {
    await db.exec(`DELETE FROM "StoreAiTrialLog" WHERE "storeId" IN ('search','reserved'); DELETE FROM "Store" WHERE id IN ('search','reserved');`);
  }
});
