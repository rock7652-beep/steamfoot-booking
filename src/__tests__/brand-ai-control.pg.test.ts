import { beforeAll, afterAll, beforeEach, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { brandLineLocalPostgres } from "../../scripts/qa/brand-line-local-postgres.mjs";
import { handleBrandAiText } from "@/server/services/brand-ai-reply";
import { readBrandAiHqSwitch } from "@/server/services/brand-ai-control";
import { getBrandAiUnsent, getBrandAiUsage } from "@/server/queries/brand-ai-usage";

const mocks = vi.hoisted(() => ({ reply: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/line", () => ({ replySteamButlerMessage: mocks.reply, startLineLoadingAnimation: async () => ({ started: true }) }));
vi.mock("@/lib/line-delivery-pause", () => ({ isSystemLineDeliveryPaused: () => false }));
vi.mock("@/lib/runtime-env", () => ({ isPreviewExternalIntegrationBlocked: () => false }));
vi.mock("@/lib/line-config", () => ({
  getSteamButlerLineAccessToken: () => "synthetic",
  getSteamButlerLineSecret: () => "local-only-channel-secret",
}));

const enabled = process.env.BRAND_AI_PG_TESTS === "1";
let fixture: Awaited<ReturnType<typeof brandLineLocalPostgres>>, db: PrismaClient;
beforeAll(async () => {
  if (!enabled) return;
  fixture = await brandLineLocalPostgres();
  db = new PrismaClient({ datasources: { db: { url: fixture.url } } });
}, 30000);
beforeEach(async () => {
  mocks.reply.mockReset().mockResolvedValue({ success: true });
  if (enabled) await fixture.admin.query('TRUNCATE "BrandAiConversation", "BrandAiReplyLog", "BrandAiControl"');
});
afterAll(async () => {
  if (enabled) {
    await db.$disconnect();
    await fixture.close();
  }
});

const userId = () => `synthetic-${randomUUID()}`;
const env = {
  BRAND_AI_ENABLED: "1", BRAND_AI_VERSION: "2", BRAND_AI_AUDIENCE: "public",
  OPENAI_API_KEY: "synthetic",
};
const transport = () => vi.fn<typeof fetch>(async () => Response.json({
  status: "completed",
  usage: { input_tokens: 4000, output_tokens: 200 },
  output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({
    action: "answer", answer: "你好，我是蒸管家，有什麼可以協助？", sourceIds: ["brand"],
    profile: { industry: null, staffCount: null, storeCount: null, mode: null, needs: [], plan: null } }) }] }],
}));
const send = (fake: typeof fetch) => handleBrandAiText(
  { webhookEventId: randomUUID(), userId: userId(), sourceType: "user", replyToken: randomUUID(), text: "你好" },
  vi.fn(), { env, transport: fake, database: db as never });

it.skipIf(!enabled)("serves with no control row, stops immediately when HQ disables, resumes when re-enabled", async () => {
  expect(await readBrandAiHqSwitch(db)).toBe("enabled");
  const first = transport();
  await send(first);
  expect(first).toHaveBeenCalledTimes(1);

  await fixture.admin.query(`INSERT INTO "BrandAiControl"(id, enabled) VALUES ('brand', false)`);
  const stopped = transport();
  await send(stopped);
  expect(stopped).not.toHaveBeenCalled();
  const { rows } = await fixture.admin.query('SELECT count(*)::int AS n FROM "BrandAiReplyLog"');
  expect(rows[0].n).toBe(1); // no claim row written while stopped

  await fixture.admin.query(`UPDATE "BrandAiControl" SET enabled = true`);
  const resumed = transport();
  await send(resumed);
  expect(resumed).toHaveBeenCalledTimes(1);
});

it.skipIf(!enabled)("allows only the single brand row", async () => {
  await expect(fixture.admin.query(`INSERT INTO "BrandAiControl"(id, enabled) VALUES ('store-a', false)`)).rejects.toThrow();
});

it.skipIf(!enabled)("aggregates calls, outcomes, latency, tokens and estimated cost by Taipei day", async () => {
  const insert = (id: string, outcome: string, at: string, repair: boolean, input: number, output: number, latency: number, model: string | null) =>
    fixture.admin.query(
      `INSERT INTO "BrandAiReplyLog"("webhookEventId", outcome, "createdAt", "modelStartedAt", "repairStartedAt", "inputTokens", "outputTokens", "latencyMs", diagnostics)
       VALUES ($1, $2::"BrandAiReplyOutcome", $3::timestamptz AT TIME ZONE 'UTC', $3::timestamptz, ${repair ? "$3::timestamptz" : "NULL"}, $4, $5, $6, $7::jsonb)`,
      [id, outcome, at, input, output, latency, model ? JSON.stringify({ model, route: repair ? "repaired" : "generated" }) : null]);
  // 2026-11-29 23:30 and 2026-11-30 00:30 Taipei are different business days.
  await insert("e1", "ANSWER", "2026-11-29T15:30:00Z", false, 4000, 200, 3000, "gpt-6-luna");
  await insert("e2", "ANSWER", "2026-11-29T16:30:00Z", true, 8000, 400, 5000, "gpt-6-luna");
  await insert("e3", "HANDOFF", "2026-11-29T16:40:00Z", false, 4000, 100, 2000, "gpt-6-luna");
  await fixture.admin.query(`INSERT INTO "BrandAiReplyLog"("webhookEventId", outcome, "createdAt") VALUES ('e4', 'ERROR', '2026-11-29T16:50:00Z'::timestamptz AT TIME ZONE 'UTC')`);

  const day = await getBrandAiUsage("2026-11-30", "2026-11-30", db);
  expect(day).toMatchObject({ events: 3, firstCalls: 2, repairCalls: 1, answered: 1, handoff: 1, errored: 1, noModelCall: 1, repairedAnswers: 1,
    inputTokens: 12000, outputTokens: 500 });
  // 12,000 × 0.10 + 500 × 0.50 micro-US$
  expect(day.estimatedMicros).toBe(1450);
  expect(day.latency.p50Ms).toBe(5000);

  const both = await getBrandAiUsage("2026-11-29", "2026-11-30", db);
  expect(both.byDay.map((row) => [row.date, row.calls, row.answered, row.failed])).toEqual([
    ["2026-11-30", 3, 1, 2],
    ["2026-11-29", 1, 1, 0],
  ]);
  expect(both.estimatedMicros).toBe(1450 + 500);

  // Claimed 23:59:50 Taipei, model started 00:00:10: the call counts on the next day,
  // matching the headline counter and the daily service limit.
  await fixture.admin.query(
    `INSERT INTO "BrandAiReplyLog"("webhookEventId", outcome, "createdAt", "modelStartedAt", "repairStartedAt", "inputTokens", "outputTokens", diagnostics)
     VALUES ('e5', 'ANSWER', '2026-11-29T15:59:50Z'::timestamptz AT TIME ZONE 'UTC', '2026-11-29T16:00:10Z', '2026-11-29T16:00:20Z', 100, 10, '{"model":"gpt-6-luna"}')`);
  const split = await getBrandAiUsage("2026-11-29", "2026-11-30", db);
  expect(split.byDay.map((row) => [row.date, row.calls, row.answered])).toEqual([
    ["2026-11-30", 5, 1],
    ["2026-11-29", 1, 2],
  ]);
  expect(split.byDay.reduce((sum, row) => sum + row.calls, 0)).toBe(split.firstCalls + split.repairCalls);
});

it.skipIf(!enabled)("lists unsent messages with reasons, newest first", async () => {
  await fixture.admin.query(`INSERT INTO "BrandAiReplyLog"("webhookEventId", outcome, "createdAt", "modelStartedAt", diagnostics) VALUES
    ('u1', 'ERROR', '2026-11-29T03:00:00Z'::timestamptz AT TIME ZONE 'UTC', '2026-11-29T03:00:00Z', '{"failures":[{"stage":"validation","code":"UNAPPROVED_PRICE"}]}'),
    ('u2', 'ERROR', '2026-11-29T04:00:00Z'::timestamptz AT TIME ZONE 'UTC', '2026-11-29T04:00:00Z', '{"failures":[{"stage":"validation","code":"X"},{"stage":"delivery","code":"LINE_SEND_FAILED"}]}'),
    ('u3', 'ERROR', '2026-11-29T05:00:00Z'::timestamptz AT TIME ZONE 'UTC', NULL, NULL),
    ('u4', 'ANSWER', '2026-11-29T06:00:00Z'::timestamptz AT TIME ZONE 'UTC', '2026-11-29T06:00:00Z', NULL)`);
  const unsent = await getBrandAiUnsent("2026-11-29", "2026-11-29", db);
  expect(unsent.total).toBe(3);
  expect(unsent.recent.map((row) => row.reason)).toEqual(["protection", "line", "validation"]);
  expect(unsent.recent[0].at.toISOString()).toBe("2026-11-29T05:00:00.000Z");

  // Totals cover the whole range even when the recent list is capped at 10.
  for (let i = 0; i < 12; i++)
    await fixture.admin.query(`INSERT INTO "BrandAiReplyLog"("webhookEventId", outcome, "createdAt") VALUES ($1, 'ERROR', '2026-11-29T07:00:00Z'::timestamptz AT TIME ZONE 'UTC')`, [`p${i}`]);
  const many = await getBrandAiUnsent("2026-11-29", "2026-11-29", db);
  expect(many.total).toBe(15);
  expect(many.byReason[0]).toEqual({ reason: "protection", count: 13 });
  expect(many.recent).toHaveLength(10);
});
