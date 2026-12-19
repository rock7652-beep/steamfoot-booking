import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const usage = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], fail: false }));
const budget = vi.hoisted(() => ({ spent: 0 }));
const tx = vi.hoisted(() => ({ $executeRaw: vi.fn(async (..._args: unknown[]) => 1) }));
vi.mock("@/lib/db", () => {
  const storeAiTrialLog = {
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { if (usage.fail) throw new Error("db"); const row = { id: `u${usage.rows.length}`, outcome: "PENDING", ...data }; usage.rows.push(row); return row; }),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(usage.rows.find((r) => r.id === where.id)!, data)),
  };
  return { prisma: { storeAiTrialLog, $transaction: async <T>(fn: (t: unknown) => Promise<T>) => fn({ ...tx, storeAiTrialLog }) } };
});
vi.mock("@/server/services/announcement-insights", () => ({ announcementInsightsEnabled: vi.fn(async () => true) }));
// 與門市 AI 對話相同的費用算法（實際算法另有 PG 測試）；這裡只控制回傳值。
vi.mock("@/server/services/store-ai-trial", () => ({ storeAiDailySpentMicros: vi.fn(async () => budget.spent) }));
vi.mock("@/server/services/ai-operating-policy", () => ({ aiOperatingPolicy: () => ({ storeDailyCostMicros: 1_000_000 }) }));

const { writeCareMessage, careWriterAvailable, careWriterInstructions } = await import("@/server/services/care-automation-writer");
const { announcementInsightsEnabled } = await import("@/server/services/announcement-insights");

const facts = { storeId: "s1", kind: "inactive" as const, customerName: "小雅", storeName: "暖暖蒸足", today: "2026-12-10", daysSinceLastVisit: 40, usualGapDays: 10 };
const env = { OPENAI_API_KEY: "test-key", BRAND_AI_MODEL: "gpt-6-luna" };
const reply = (text: string, status = "completed") => new Response(JSON.stringify({ status, output: [{ type: "message", content: [{ type: "output_text", text }] }], usage: { input_tokens: 300, output_tokens: 60 } }), { status: 200 });

describe("E6-AI care message writer", () => {
  it("sends only whitelisted facts, asks for one JSON field, and returns the trimmed message", async () => {
    const transport = vi.fn(async () => reply(JSON.stringify({ message: "  小雅您好～這裡是暖暖蒸足，好一陣子沒見到您了，想來放鬆時直接回覆這則訊息喔。 " })));
    expect(await writeCareMessage(facts, { env, transport: transport as unknown as typeof fetch })).toBe("小雅您好～這裡是暖暖蒸足，好一陣子沒見到您了，想來放鬆時直接回覆這則訊息喔。");
    const [url, init] = transport.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/responses");
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ model: "gpt-6-luna", store: false, text: { format: { type: "json_schema", strict: true } } });
    const input = JSON.parse(body.input[0].content[0].text);
    expect(Object.keys(input)).toEqual(["稱呼", "店名", "今天", "大約多久沒來", "平常大約多久來一次"]);
    expect(input).toMatchObject({ 稱呼: "小雅", 大約多久沒來: "約 6 週", 平常大約多久來一次: "約 10 天" });
    expect(careWriterInstructions()).toMatch(/價格/);
    expect(careWriterInstructions()).toMatch(/療效/);
  });

  it("falls back (null) on any failure or a message of the wrong shape, without retrying", async () => {
    const cases = [
      async () => { throw new Error("network"); },
      async () => new Response("", { status: 500 }),
      async () => reply("not json"),
      async () => reply(JSON.stringify({ message: "x" }), "incomplete"),
      async () => reply(JSON.stringify({ message: "" })),
      async () => reply(JSON.stringify({ message: "字".repeat(151) })),
      async () => reply(JSON.stringify({ message: "看這裡 https://example.com" })),
    ];
    for (const impl of cases) {
      const transport = vi.fn(impl);
      expect(await writeCareMessage(facts, { env, transport: transport as unknown as typeof fetch })).toBeNull();
      expect(transport).toHaveBeenCalledTimes(1);
    }
  });

  it("records every call in the shared AI usage (channel CARE), reserving it before the call", async () => {
    usage.rows.length = 0;
    const seen: string[] = [];
    const ok = vi.fn(async () => { seen.push(String(usage.rows[0]?.outcome)); return reply(JSON.stringify({ message: "小雅您好" })); });
    await writeCareMessage(facts, { env, transport: ok as unknown as typeof fetch });
    expect(seen).toEqual(["PENDING"]); // 呼叫時已佔用預算
    expect(usage.rows[0]).toMatchObject({ storeId: "s1", channel: "CARE", model: "gpt-6-luna", outcome: "ANSWER", attempts: 1, inputTokens: 300, outputTokens: 60 });
    // 已付費但不合格的回覆照樣計入 token。
    await writeCareMessage(facts, { env, transport: (async () => reply(JSON.stringify({ message: "看 https://x.y" }))) as unknown as typeof fetch });
    expect(usage.rows[1]).toMatchObject({ outcome: "FALLBACK", attempts: 1, inputTokens: 300, outputTokens: 60, diagnostics: { kind: "inactive", requests: 1, code: "LINK_OR_VARIABLE" } });
    // 寫不進用量紀錄時不呼叫模型。
    usage.fail = true;
    const never = vi.fn();
    expect(await writeCareMessage(facts, { env, transport: never as unknown as typeof fetch })).toBeNull();
    expect(never).not.toHaveBeenCalled();
    usage.fail = false;
  });

  it("checks and claims the shared AI cost limit under the store-wide cost lock before calling the model", async () => {
    budget.spent = 1_000_000;
    const never = vi.fn();
    expect(await writeCareMessage(facts, { env, transport: never as unknown as typeof fetch })).toBeNull();
    expect(never).not.toHaveBeenCalled();
    expect(String(tx.$executeRaw.mock.calls.at(-1)?.[1])).toBe("store-ai-cost:s1");
    budget.spent = 0;
    vi.mocked(announcementInsightsEnabled).mockResolvedValueOnce(false);
    expect(await careWriterAvailable("s1", env)).toBe(false);
    expect(await careWriterAvailable("s1", env)).toBe(true);
  });
});

it("distinguishes reservation failure and budget exhaustion without making a model request or logging customer data", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const transport = vi.fn();
  try {
    usage.fail = true;
    expect(await writeCareMessage(facts, { env, transport: transport as unknown as typeof fetch })).toBeNull();
    usage.fail = false;
    budget.spent = 1_000_000;
    expect(await writeCareMessage(facts, { env, transport: transport as unknown as typeof fetch })).toBeNull();
    expect(transport).not.toHaveBeenCalled();
    expect(warn.mock.calls.map(([line]) => JSON.parse(line))).toEqual(
      ["USAGE_RESERVATION_FAILED", "DAILY_LIMIT"].map(code => ({ event: "care_ai_message", outcome: "fallback", code })),
    );
  } finally {
    usage.fail = false;
    budget.spent = 0;
    warn.mockRestore();
  }
});
