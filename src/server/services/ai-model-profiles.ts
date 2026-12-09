import { BRAND_AI_PRICES, CACHE_WRITE_RATE } from "./brand-ai-pricing";
import { BRAND_AI_MAX_OUTPUT_TOKENS } from "./brand-ai-dialogue";

/**
 * Per-model input budgets for the shared AI core (docs/ai-core-framework.md §1–2). Budgets are in tokens; bytes
 * are only an anomaly guard. Prices stay in brand-ai-pricing.ts (one place); every model here must be priced.
 * Values that are not confirmed stay null (no guessed context windows).
 */
export type AiModelProfile = {
  id: string;
  /** Pre-send input estimate per request (tokens). */
  requestInputTokens: number;
  /** All requests of one turn together (tokens), checked before each request and against reported usage. */
  turnInputTokens: number;
  /** Calibration for the pre-send estimate: UTF-8 bytes per input token, kept below the measured ratio. */
  bytesPerToken: number;
  /** Native context window (tokens); null until confirmed from the provider's model page. */
  contextTokens: number | null;
  /**
   * Accepts prompt_cache_options and prompt_cache_breakpoint (GPT-5.6 and later; gpt-5.4-mini answers 400,
   * checked 2026-12-05). Without it, requests carry no cache options and only the provider's automatic caching applies.
   */
  promptCacheOptions: boolean;
};

// Measured 2026-12-01 on production store AI turns: ~3.9–4.0 bytes per reported input token (Chinese text +
// JSON). 3 keeps the estimate above the real count. 21,400 tokens × 3 = 64,200 bytes ≥ the temporary 64,000-byte cap of #1642, so
// capacity is unchanged; only the unit moves from bytes to tokens.
const CALIBRATED_BYTES_PER_TOKEN = 3;
// Turn budget 96,000 (AI Native Framework A, 2026-12-02): the approved tool budget (6 queries + 2 operations) needs
// about nine requests of ~10k tokens; 48,000 ended such turns in REQUEST_BUDGET_EXHAUSTED. The store daily cost
// limit (ai-operating-policy.ts) bounds the total; per-turn worst case stays about US$0.011 on gpt-6-luna.
const shared = { requestInputTokens: 21_400, turnInputTokens: 96_000, bytesPerToken: CALIBRATED_BYTES_PER_TOKEN, contextTokens: null };

export const DEFAULT_AI_MODEL = "gpt-6-luna";
export const AI_MODEL_PROFILES: Record<string, AiModelProfile> = {
  "gpt-6-luna": { id: "gpt-6-luna", ...shared, promptCacheOptions: true },
  "gpt-5.4-mini": { id: "gpt-5.4-mini", ...shared, promptCacheOptions: false },
  "gpt-6.2-sol": { id: "gpt-6.2-sol", ...shared, promptCacheOptions: true },
};

/** Requests larger than this are anomalies (corrupt data), whatever the model. */
export const AI_ANOMALY_REQUEST_BYTES = 256_000;

/** Unknown models use the default model's budgets (the pre-stage-2 behaviour); cost then reports as unpriced. */
export function aiModelProfile(model: string): AiModelProfile {
  return AI_MODEL_PROFILES[model] ?? AI_MODEL_PROFILES[DEFAULT_AI_MODEL];
}

export function estimateInputTokens(bytes: number, profile: AiModelProfile) {
  return Math.ceil(bytes / profile.bytesPerToken);
}

/** Largest request (UTF-8 bytes) whose pre-send estimate still fits the model's per-request budget. */
export function requestInputBytesCeiling(profile: AiModelProfile) {
  return profile.requestInputTokens * profile.bytesPerToken;
}

/** Output cap per attempt when the model reasons (reasoning tokens are billed as output). */
export const BRAND_AI_REASONING_OUTPUT_TOKENS = 3000;

/** Reasoning effort: BRAND_AI_REASONING when valid, otherwise the model's default. */
export function brandAiReasoning(env: { BRAND_AI_REASONING?: string }, model: string): "none" | "low" | "medium" {
  const value = env.BRAND_AI_REASONING;
  if (value === "none" || value === "low" || value === "medium") return value;
  return model === "gpt-6.2-sol" ? "low" : "none";
}

/**
 * Most one dialogue turn can cost (micro-US$ at list price): the full turn input budget plus two attempts of
 * output at the cap that applies to this model's reasoning setting. Null for an unpriced model.
 * Prompt-cache writes cost more than ordinary input: all turn input may be written for 30 minutes (1.25×), and the
 * stable prefix (at most one request's input, written once per turn) for 12 hours (2.5×), so the worst case
 * includes both and is never below the real bill.
 * Daily ceiling = this × the channel's daily turn limit.
 */
export function worstCaseTurnMicros(model: string, env: { BRAND_AI_REASONING?: string } = {}) {
  const price = BRAND_AI_PRICES[model];
  if (!price) return null;
  const profile = aiModelProfile(model);
  const output = brandAiReasoning(env, model) === "none" ? BRAND_AI_MAX_OUTPUT_TOKENS : BRAND_AI_REASONING_OUTPUT_TOKENS;
  const input = profile.turnInputTokens * CACHE_WRITE_RATE.ttl30m * price.input
    + (profile.promptCacheOptions ? profile.requestInputTokens * (CACHE_WRITE_RATE.ttl12h - CACHE_WRITE_RATE.ttl30m) * price.input : 0);
  return Math.ceil(input + 2 * output * price.output);
}
