export type BrandAiStage =
  | "provider"
  | "configuration"
  | "budget"
  | "transport"
  | "envelope"
  | "validation"
  | "storage"
  | "delivery"
  | "memory";
export type BrandAiDiagnostic = {
  attempt: number;
  stage: BrandAiStage;
  code: string;
  sourceIds: string[];
  termKind?: "date" | "duration";
};
export type BrandAiRequestBudget = {
  instructions: number; data: number; knowledge: number; schema: number; toolDefinitions: number; toolResults: number;
  estimatedInputTokens: number; usedInputTokens: number;
};
export type TurnPhase = "authorization" | "transport" | "body" | "operationCheck" | "tool" | "validation";
export type BrandAiDiagnostics = {
  timing?: { elapsedMs: number; phases: Partial<Record<TurnPhase, number>>; deadlineAt?: TurnPhase; stopReason?: "time" | "input" | "output" };
  model: string;
  availableSourceIds: string[];
  usage: {
    attempt: number;
    inputTokens: number | null;
    outputTokens: number | null;
    /** Input tokens read from / written to the prompt cache (as reported by the API). */
    cachedTokens?: number;
    cacheWriteTokens?: number;
  }[];
  /** Turn totals of cached reads and cache writes by lifetime, for cost estimates and the daily cost limit. */
  storeCacheProbe?: import("./store-ai-cache-probe").StoreCacheProbe;
  cache?: import("./brand-ai-pricing").CacheUsage;
  attempts: number;
  route: "generated" | "repaired" | "knowledge_fallback" | "partial_result" | "uncertain" | "wait";
  failures: BrandAiDiagnostic[];
  /** Every paid model request in this turn, including tool follow-ups. */
  requests?: number;
  /** Largest pre-send request size of this turn in UTF-8 bytes (capacity telemetry; no content). */
  maxInputBytes?: number;
  /** Size breakdown of that largest request (UTF-8 bytes per part; numbers only, never content). */
  budget?: BrandAiRequestBudget;
  /** Degradation steps taken instead of failing (AI Core Framework §5), e.g. TOOL_RESULTS_COMPACTED. */
  degraded?: string[];
  /** Only fixed status codes and flags. No customer fields, arguments or raw results. */
  tools?: { name: string; ok: boolean; reused?: true; held?: true; confirm?: boolean;
    effect?: "preview" | "executed" | "blocked" | "unknown" | "notified" }[];
  /** Tools whose facts made up a partial-result reply (route partial_result); names only. */
  partialTools?: string[];  /** Reasoning effort actually sent to the model this turn (quality/cost telemetry). */
  reasoning?: string;
  /** An operation tool was skipped because the conversation was taken over mid-turn (AI Core beforeOperation). */
  operationHeld?: true;
  operationUncertain?: true;
};
const validationCodes = new Set([
  "INVALID_HANDOFF",
  "INVALID_WAIT",
  "INVALID_SOURCES",
  "MISSING_SUBSCRIPTION_TERM",
  "UNAPPROVED_URL",
  "INVALID_TEXT",
  "UNVERIFIED_REFUND_POLICY",
  "UNAPPROVED_PRICE",
  "UNVERIFIABLE_PRICE",
  "PLAN_PRICE_MISMATCH",
  "UNAPPROVED_TERMS",
  "UNSUPPORTED_CLAIM",
  "OPERATION_CLAIM",
  "OPERATION_TOTAL",
  "UNAVAILABLE_SERVICE_PROMISE",
  "PRIVATE_DATA",
  "LOOKUP_PROMISED_WITHOUT_TOOL",
  "RELAY_PROMISED_WITHOUT_TOOL",
  "WAIT_AFTER_ACTION",
  "INTERNAL_TERM_SHOWN_TO_CUSTOMER",
]);
export function brandAiValidationCode(error: unknown) {
  return error instanceof Error && validationCodes.has(error.message)
    ? error.message
    : "OUTPUT_SCHEMA";
}
/** Allowlisted reason only; never copy rejected customer/model text into logs. */
export function brandAiTermKind(error: unknown): "date" | "duration" | undefined {
  return error instanceof Error &&
    error.message === "UNAPPROVED_TERMS" &&
    (error.cause === "date" || error.cause === "duration")
    ? error.cause
    : undefined;
}
