import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { selectBrandAiAnswer, type AiDialogueDomain } from "@/server/services/brand-ai-provider";
import { estimateBrandAiMicros } from "@/server/services/brand-ai-pricing";
import { emptyBrandProfile } from "@/server/services/brand-ai-dialogue";
import { aiCallableTools, aiRequestData, aiRequestInstructions } from "./helpers/ai-request";

// AI Core prompt caching: stable first, dynamic last; one tool list per turn; cache writes priced as billed.

const RULES = "門市規則（固定）";
const domain = (extra: Partial<AiDialogueDomain> = {}): AiDialogueDomain => ({
  knowledge: () => ({ version: "v1", sources: [
    { id: "now", title: "現在時間", url: "", text: "12:00", turnSpecific: true },
    { id: "plans", title: "方案", url: "", text: "體驗 NT$499" },
    { id: "customer", title: "對話對象", url: "", text: "會員", turnSpecific: true },
  ] }),
  instructions: RULES,
  format: () => ({ type: "json_schema", name: "t", strict: true, schema: { type: "object", additionalProperties: false, properties: { answer: { type: "string" } }, required: ["answer"] } }),
  parse: (output) => ({ text: String((output as { answer: string }).answer), profile: emptyBrandProfile, sourceIds: [] }),
  ...extra,
});
const env = (model = "gpt-6.2-sol") => ({ OPENAI_API_KEY: "test", BRAND_AI_VERSION: "2", BRAND_AI_MODEL: model });
const answer = (details?: object) => Response.json({ status: "completed",
  usage: { input_tokens: 5000, output_tokens: 50, ...(details ? { input_tokens_details: details } : {}) },
  output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ answer: "好的" }) }] }] });
const toolCall = (name: string) => Response.json({ status: "completed", usage: { input_tokens: 5000, output_tokens: 20 },
  output: [{ type: "function_call", name, arguments: "{}", call_id: `c-${name}` }] });
const tool = (name: string, requires?: string) => ({ name, description: name, parameters: { type: "object", properties: {}, additionalProperties: false, required: [] },
  sourceId: `tool-${name}`, kind: "query" as const, ...(requires ? { requires } : {}), run: async () => ({ text: JSON.stringify({ ok: true }) }) });
const body = (t: ReturnType<typeof vi.fn>, i: number) => JSON.parse(String(t.mock.calls[i][1]?.body));

describe("request layout", () => {
  it("sends the rules first, the stable knowledge with a cache breakpoint, and this turn's facts last", async () => {
    const t = vi.fn<typeof fetch>().mockResolvedValue(answer());
    await selectBrandAiAnswer("多少錢", env(), t, async () => true, emptyBrandProfile, undefined,
      domain({ promptCache: { key: "sa-key", stableTtl: "12h" } }));
    const b = body(t, 0);
    expect(b.instructions).toBeUndefined();
    expect(b.prompt_cache_key).toBe("sa-key");
    expect(b.input[0]).toEqual({ role: "developer", content: [{ type: "input_text", text: RULES }] });
    expect(JSON.parse(b.input[1].content[0].text)).toEqual({ approvedKnowledge: [{ id: "plans", title: "方案", url: "", text: "體驗 NT$499" }] });
    expect(b.input[1].content[0].prompt_cache_breakpoint).toEqual({ mode: "explicit", ttl: "12h" });
    const turn = JSON.parse(b.input[2].content);
    // The same sources the model always had; the marker is not sent.
    expect(turn.approvedKnowledge).toEqual([{ id: "now", title: "現在時間", url: "", text: "12:00" }, { id: "customer", title: "對話對象", url: "", text: "會員" }]);
    expect(Object.keys(turn).slice(-1)).toEqual(["question"]);
    expect(aiRequestData(b).approvedKnowledge.map((s) => s.id)).toEqual(["plans", "now", "customer"]);
  });

  it("sends no cache options to a model that rejects them, and no breakpoint without the domain's cache", async () => {
    const mini = vi.fn<typeof fetch>().mockResolvedValue(answer());
    await selectBrandAiAnswer("多少錢", env("gpt-5.4-mini"), mini, async () => true, emptyBrandProfile, undefined,
      domain({ promptCache: { key: "sa-key", stableTtl: "12h" } }));
    expect(body(mini, 0).prompt_cache_key).toBeUndefined();
    expect(JSON.stringify(body(mini, 0))).not.toContain("prompt_cache");
    const plain = vi.fn<typeof fetch>().mockResolvedValue(answer());
    await selectBrandAiAnswer("多少錢", env(), plain, async () => true, emptyBrandProfile, undefined, domain());
    expect(JSON.stringify(body(plain, 0))).not.toContain("prompt_cache");
  });

  it("keeps the repair note after this turn's message, so the cached prefix is unchanged", async () => {
    const t = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(answer())
      .mockResolvedValueOnce(answer());
    let first = true;
    await selectBrandAiAnswer("多少錢", env(), t, async () => true, emptyBrandProfile, undefined, domain({
      promptCache: { key: "k", stableTtl: "12h" },
      parse: () => { if (first) { first = false; throw Error("UNAPPROVED_URL"); } return { text: "好的", profile: emptyBrandProfile, sourceIds: [] }; },
    }));
    const [a, b] = [body(t, 0), body(t, 1)];
    expect(b.input.slice(0, 2)).toEqual(a.input.slice(0, 2));
    expect(b.input.at(-1).role).toBe("developer");
    expect(aiRequestInstructions(b)).toContain("前次輸出未通過驗證");
    expect(aiRequestData(b).repair.code).toBeTruthy();
    expect(aiRequestInstructions(b)).not.toContain("回答不要寫「核准」");
  });

  it("a reply rejected for an internal term is told not to repeat it (M5 K5: 「核准資訊」 came back on the retry)", async () => {
    const t = vi.fn<typeof fetch>().mockResolvedValueOnce(answer()).mockResolvedValueOnce(answer());
    let first = true;
    await selectBrandAiAnswer("多少錢", env(), t, async () => true, emptyBrandProfile, undefined, domain({
      parse: () => { if (first) { first = false; throw Error("INTERNAL_TERM_SHOWN_TO_CUSTOMER"); } return { text: "好的", profile: emptyBrandProfile, sourceIds: [] }; },
    }));
    expect(aiRequestInstructions(body(t, 1))).toContain("回答不要寫「核准」、資料欄位或工具名稱");
    expect(aiRequestInstructions(body(t, 0))).not.toContain("回答不要寫「核准」");
  });
});

describe("tool list", () => {
  it("describes every tool in every request and restricts a locked one with allowed_tools (never widened)", async () => {
    const t = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(toolCall("change"))   // not callable yet: refused, nothing runs
      .mockResolvedValueOnce(toolCall("lookup"))
      .mockResolvedValueOnce(answer());
    const change = tool("change", "lookup");
    const ran = vi.spyOn(change, "run");
    await selectBrandAiAnswer("改期", env(), t, async () => true, emptyBrandProfile, undefined, domain({ tools: [tool("lookup"), change] }));
    expect(body(t, 0).tools.map((x: { name: string }) => x.name)).toEqual(["lookup", "change"]);
    expect(body(t, 1).tools).toEqual(body(t, 0).tools);
    expect(body(t, 2).tools).toEqual(body(t, 0).tools);
    expect(aiCallableTools(body(t, 0))).toEqual(["lookup"]);
    expect(body(t, 0).tool_choice).toEqual({ type: "allowed_tools", mode: "auto", tools: [{ type: "function", name: "lookup" }] });
    expect(ran).not.toHaveBeenCalled();
    expect(aiCallableTools(body(t, 2))).toEqual(["lookup", "change"]);
    expect(body(t, 2).tool_choice).toBe("auto");
  });
});

describe("cache usage and cost", () => {
  it("records cached reads and writes per lifetime; an unsplit write counts at the 12-hour rate", async () => {
    const t = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(toolCall("lookup"))
      .mockResolvedValueOnce(answer({ cached_tokens: 4000, cache_write_tokens: 300, cache_write_tokens_details: { ttl_30m_tokens: 300, ttl_12h_tokens: 0 } }));
    const r = await selectBrandAiAnswer("查", env(), t, async () => true, emptyBrandProfile, undefined, domain({ tools: [tool("lookup")] }));
    expect(r.diagnostics?.cache).toEqual({ cached: 4000, write30m: 300, write12h: 0 });
    expect(r.diagnostics?.usage.at(-1)).toMatchObject({ cachedTokens: 4000, cacheWriteTokens: 300 });
    const u = vi.fn<typeof fetch>().mockResolvedValue(answer({ cached_tokens: 0, cache_write_tokens: 4800 }));
    const unsplit = await selectBrandAiAnswer("查", env(), u, async () => true, emptyBrandProfile, undefined, domain());
    expect(unsplit.diagnostics?.cache).toEqual({ cached: 0, write30m: 0, write12h: 4800 });
  });

  it("prices cache reads and writes as billed, never below ordinary input for writes", () => {
    // gpt-6.2-sol: input 2, cached 0.1, output 10 (micro-US$ per token).
    expect(estimateBrandAiMicros("gpt-6.2-sol", 5000, 100)).toBe(5000 * 2 + 1000);
    expect(estimateBrandAiMicros("gpt-6.2-sol", 5000, 100, { cached: 4700, write30m: 300, write12h: 0 }))
      .toBeCloseTo(4700 * 0.1 + 300 * 1.25 * 2 + 1000);
    expect(estimateBrandAiMicros("gpt-6.2-sol", 5000, 100, { cached: 0, write30m: 0, write12h: 5000 })).toBe(5000 * 2.5 * 2 + 1000);
    // No published cached price: cached reads at the full input price (never an underestimate).
    expect(estimateBrandAiMicros("gpt-6-luna", 5000, 0, { cached: 5000, write30m: 0, write12h: 0 })).toBe(5000 * 0.1);
    // Inconsistent numbers: ordinary input never negative.
    expect(estimateBrandAiMicros("gpt-6.2-sol", 100, 0, { cached: 0, write30m: 0, write12h: 500 })).toBe(500 * 2.5 * 2);
  });
});
