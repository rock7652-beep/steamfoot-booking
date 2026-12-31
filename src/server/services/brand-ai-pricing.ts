// Official OpenAI list prices in US$ per 1M tokens (= micro-US$ per token),
// read-only checked 2026-11-28. Used for release-run ceilings and HQ cost
// estimates. Estimates are never the actual bill.
// cachedInput: the cached-read price, only where the pricing page states it (checked 2026-12-05); a model without it
// is charged cached reads at the full input price (never an underestimate).
export const BRAND_AI_PRICES: Record<string, { input: number; output: number; cachedInput?: number }> = {
  "gpt-6-luna": { input: 0.1, output: 0.5 },
  "gpt-5.4-mini": { input: 0.75, output: 4.5 },
  "gpt-6.2-sol": { input: 2, output: 10, cachedInput: 0.1 },
};

/**
 * Prompt-cache writes are billed as total rates of the ordinary input price (OpenAI prompt caching guide, 2026-12-05):
 * a 30-minute write 1.25×, a 12-hour write 2.5×.
 */
export const CACHE_WRITE_RATE = { ttl30m: 1.25, ttl12h: 2.5 } as const;

/** Input tokens of a turn split by how they were billed (from the API's input_tokens_details). */
export type CacheUsage = { cached: number; write30m: number; write12h: number };

/**
 * Estimated micro-US$ for the given tokens, or null when the model is unpriced. With the cache breakdown, cached
 * reads and cache writes are priced as billed; without it, all input is charged at the ordinary price.
 */
export function estimateBrandAiMicros(model: string, inputTokens: number, outputTokens: number, cache?: Partial<CacheUsage> | null) {
  const price = BRAND_AI_PRICES[model];
  if (!price) return null;
  const cached = Math.max(0, cache?.cached ?? 0), write30m = Math.max(0, cache?.write30m ?? 0), write12h = Math.max(0, cache?.write12h ?? 0);
  // Inconsistent numbers never lower the estimate below "everything written at the higher rate".
  const ordinary = Math.max(0, inputTokens - cached - write30m - write12h);
  return ordinary * price.input + cached * (price.cachedInput ?? price.input)
    + write30m * CACHE_WRITE_RATE.ttl30m * price.input + write12h * CACHE_WRITE_RATE.ttl12h * price.input
    + outputTokens * price.output;
}


// Native search needs room to finish synthesis, not a fixed summary word count.
// This is a metered provider safety ceiling, not a customer-facing length target.
// Use the same ceiling in production admission and isolated evaluation.
export const PUBLIC_SEARCH_MODEL = "gpt-5.4-mini";
export const PUBLIC_SEARCH_CONTEXT_TOKENS = 400_000, PUBLIC_SEARCH_OUTPUT_TOKENS = 8192, WEB_SEARCH_MICROS = 10_000;
export const PUBLIC_SEARCH_MAX_CALLS = 2;
export const PUBLIC_SEARCH_RESERVE_MICROS = Math.ceil(
  (estimateBrandAiMicros(PUBLIC_SEARCH_MODEL, PUBLIC_SEARCH_CONTEXT_TOKENS, PUBLIC_SEARCH_OUTPUT_TOKENS) ?? 336_864) + PUBLIC_SEARCH_MAX_CALLS * WEB_SEARCH_MICROS,
);
