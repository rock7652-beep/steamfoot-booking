import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { AI_MODEL_PROFILES, aiModelProfile, estimateInputTokens, requestInputBytesCeiling, worstCaseTurnMicros } from "@/server/services/ai-model-profiles";
import { BRAND_AI_PRICES } from "@/server/services/brand-ai-pricing";
import { BRAND_AI_MAX_INPUT_TOKENS } from "@/server/services/brand-ai-dialogue";

describe("AI model profiles", () => {
  it("covers exactly the priced models", () => {
    expect(Object.keys(AI_MODEL_PROFILES).sort()).toEqual(Object.keys(BRAND_AI_PRICES).sort());
  });

  it("keeps the #1642 capacity in tokens and never exceeds the turn budget", () => {
    for (const p of Object.values(AI_MODEL_PROFILES)) {
      expect(p.requestInputTokens).toBeLessThan(p.turnInputTokens);
      expect(p.bytesPerToken).toBeLessThan(3.9); // below the measured ~3.9–4.0 bytes/token: estimate stays high
      if (p.contextTokens !== null) expect(p.turnInputTokens).toBeLessThanOrEqual(p.contextTokens);
    }
    expect(aiModelProfile("gpt-6-luna").turnInputTokens).toBe(BRAND_AI_MAX_INPUT_TOKENS);
    expect(requestInputBytesCeiling(aiModelProfile("gpt-6-luna"))).toBe(64_200);
    expect(estimateInputTokens(64_201, aiModelProfile("gpt-6-luna"))).toBeGreaterThan(21_400);
  });

  it("falls back to the default budgets and reports cost as unknown for an unpriced model", () => {
    expect(aiModelProfile("unknown-model")).toBe(AI_MODEL_PROFILES["gpt-6-luna"]);
    expect(worstCaseTurnMicros("unknown-model")).toBeNull();
  });

  it("bounds the worst-case cost of one turn per model", () => {
    // 96,000 input, all of it possibly written to the 30-minute cache (1.25×), plus one request's stable prefix
    // (21,400) written for 12 hours (2.5×) where cache options are sent; and 2 attempts of output at list price
    // (micro-US$): 1,600 per attempt, 3,000 when reasoning. Never below the bill (prompt caching).
    expect(worstCaseTurnMicros("gpt-6-luna")).toBe(16_275);
    expect(worstCaseTurnMicros("gpt-5.4-mini")).toBe(104_400);
    expect(worstCaseTurnMicros("gpt-6.2-sol")).toBe(353_500); // reasons ("low") by default (Codex P2)
    expect(worstCaseTurnMicros("gpt-6.2-sol", { BRAND_AI_REASONING: "none" })).toBe(325_500);
    expect(worstCaseTurnMicros("gpt-6-luna", { BRAND_AI_REASONING: "low" })).toBe(17_675);
  });
});
