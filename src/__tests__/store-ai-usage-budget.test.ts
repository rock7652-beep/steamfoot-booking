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
    INSERT INTO "Store" VALUES ('a','暖暖蒸足'),('b','竹北運動');`);
  const row = (store: string, channel: string, model: string, outcome: string, input: number, output: number, diag: object, at: string) =>
    db.query(`INSERT INTO "StoreAiTrialLog"("storeId",channel,model,outcome,attempts,"inputTokens","outputTokens",diagnostics,"createdAt") VALUES ($1,$2,$3,$4,1,$5,$6,$7,$8)`,
      [store, channel, model, outcome, input, output, JSON.stringify(diag), at]);
  await row("a", "LINE", "gpt-6.2-sol", "ANSWER", 10000, 100, { reasoning: "low", requests: 2, cache: { cached: 8000, write30m: 0, write12h: 1500 } }, "2026-12-05T02:00:00Z");
  await row("a", "LINE", "gpt-6.2-sol", "ANSWER", 12000, 80, { reasoning: "low", cache: { cached: 9000, write30m: 500, write12h: 0 } }, "2026-12-05T03:00:00Z");
  await row("a", "LINE", "gpt-6-luna", "ANSWER", 9000, 90, {}, "2026-12-05T01:00:00Z");
  // Yesterday (Taiwan): in the range totals only when the range covers it; never in today's spend.
  await row("b", "TRIAL", "gpt-6.2-sol", "ANSWER", 5000, 50, { reasoning: "low" }, "2026-12-04T10:00:00Z");
  // In flight: no usage yet, not part of the finished spend.
  await row("b", "LINE", "gpt-6.2-sol", "PENDING", 0, 0, {}, "2026-12-05T03:30:00Z");
}, 30000);
afterAll(async () => { await db.close(); });

it("lists each store's models with reasoning level, cache reads and writes, and the cache-aware estimate", async () => {
  const rows = await getStoreAiTrialUsage("2026-12-05", "2026-12-05");
  const a = rows.find((r) => r.store === "暖暖蒸足")!;
  expect(a).toMatchObject({ channel: "LINE", turns: 3, calls: 4, inputTokens: 31000, outputTokens: 270, cachedTokens: 17000, cacheWriteTokens: 2000 });
  expect([...a.models].sort()).toEqual(["gpt-6-luna", "gpt-6.2-sol（low）"]);
  const expected = estimateBrandAiMicros("gpt-6.2-sol", 22000, 180, { cached: 17000, write30m: 500, write12h: 1500 })! + estimateBrandAiMicros("gpt-6-luna", 9000, 90)!;
  expect(a.estimatedMicros).toBeCloseTo(expected, 6);
  expect(rows.some((r) => r.store === "竹北運動" && r.channel === "TRIAL")).toBe(false);
});

it("reports today's finished spend per store against the per-store daily cap", async () => {
  const budget = await getStoreAiDailyBudget(undefined, now);
  expect(budget.limitMicros).toBe(1_000_000);
  expect(budget.stores.map((s) => s.store)).toEqual(["暖暖蒸足"]); // 竹北: yesterday's turn and an in-flight one only
  const usage = (await getStoreAiTrialUsage("2026-12-05", "2026-12-05")).find((r) => r.store === "暖暖蒸足")!;
  expect(budget.stores[0].micros).toBeCloseTo(usage.estimatedMicros, 6);
});
