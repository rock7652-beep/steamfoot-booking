// Official OpenAI list prices in US$ per 1M tokens (= micro-US$ per token),
// read-only checked 2026-11-28. Used for release-run ceilings and HQ cost
// estimates. Estimates exclude cache discounts and are never the actual bill.
export const BRAND_AI_PRICES: Record<string, { input: number; output: number }> = {
  "gpt-6-luna": { input: 0.1, output: 0.5 },
  "gpt-5.4-mini": { input: 0.75, output: 4.5 },
  "gpt-6.2-sol": { input: 2, output: 10 },
};

/** Estimated micro-US$ for the given tokens, or null when the model is unpriced. */
export function estimateBrandAiMicros(model: string, inputTokens: number, outputTokens: number) {
  const price = BRAND_AI_PRICES[model];
  return price ? inputTokens * price.input + outputTokens * price.output : null;
}
