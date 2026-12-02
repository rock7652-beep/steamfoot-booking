import type { BrandAiEnv } from "./brand-ai-provider";

/**
 * AI operating policy (docs/ai-native-next-phase-plan.md, approved 2026-12-02). One place for the safety and cost
 * values that protect stores and customers. These are adjustable operating policies managed by HQ, not limits on
 * the AI's ability: each default can be changed at deployment level (HQ) without code, and no store setting is
 * added. Invalid or missing values fall back to the approved defaults.
 *
 * Shared by every AI on the core (brand AI, store AI butler, future store manager AI) and every industry module.
 */
export type AiOperatingPolicy = {
  /** Tool executions per customer turn: query tools (read-only) and operation tools (anything else). */
  toolBudget: { query: number; operation: number };
  /** Per customer of one store, within a rolling hour: model turns and reported input tokens. */
  customerHourly: { turns: number; inputTokens: number };
  /** Per store per Taiwan day, all AI channels together (US$ micros, list-price estimate). */
  storeDailyCostMicros: number;
  /** Share of the store daily cost at which a near-limit warning is logged. */
  costWarningRatio: number;
  /** Customer images the store AI reads per Taiwan day: per customer of one store, and per store. */
  imageDaily: { customer: number; store: number };
};

export const AI_OPERATING_POLICY_DEFAULTS: AiOperatingPolicy = {
  toolBudget: { query: 6, operation: 2 },
  customerHourly: { turns: 20, inputTokens: 300_000 },
  storeDailyCostMicros: 1_000_000, // US$1
  costWarningRatio: 0.8,
  imageDaily: { customer: 5, store: 50 },
};

type PolicyEnv = BrandAiEnv & {
  AI_TOOL_QUERY_LIMIT?: string;
  AI_TOOL_OPERATION_LIMIT?: string;
  STORE_AI_CUSTOMER_HOURLY_TURNS?: string;
  STORE_AI_CUSTOMER_HOURLY_INPUT_TOKENS?: string;
  STORE_AI_DAILY_COST_LIMIT_USD?: string;
  STORE_AI_IMAGE_CUSTOMER_DAILY?: string;
  STORE_AI_IMAGE_STORE_DAILY?: string;
};

const int = (value: string | undefined, fallback: number, min: number, max: number) =>
  value !== undefined && /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max ? Number(value) : fallback;

/** US$ with up to two decimals (e.g. "1", "2.5"), 0.10 – 100. */
const usdMicros = (value: string | undefined, fallback: number) =>
  value !== undefined && /^\d{1,3}(\.\d{1,2})?$/.test(value) && Number(value) >= 0.1 && Number(value) <= 100
    ? Math.round(Number(value) * 1_000_000) : fallback;

export function aiOperatingPolicy(env: PolicyEnv = process.env): AiOperatingPolicy {
  const d = AI_OPERATING_POLICY_DEFAULTS;
  return {
    toolBudget: {
      query: int(env.AI_TOOL_QUERY_LIMIT, d.toolBudget.query, 1, 20),
      operation: int(env.AI_TOOL_OPERATION_LIMIT, d.toolBudget.operation, 1, 10),
    },
    customerHourly: {
      turns: int(env.STORE_AI_CUSTOMER_HOURLY_TURNS, d.customerHourly.turns, 1, 1_000),
      inputTokens: int(env.STORE_AI_CUSTOMER_HOURLY_INPUT_TOKENS, d.customerHourly.inputTokens, 10_000, 10_000_000),
    },
    storeDailyCostMicros: usdMicros(env.STORE_AI_DAILY_COST_LIMIT_USD, d.storeDailyCostMicros),
    costWarningRatio: d.costWarningRatio,
    imageDaily: {
      customer: int(env.STORE_AI_IMAGE_CUSTOMER_DAILY, d.imageDaily.customer, 0, 100),
      store: int(env.STORE_AI_IMAGE_STORE_DAILY, d.imageDaily.store, 0, 10_000),
    },
  };
}
