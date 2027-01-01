import { BRAND_AI_PRICES, CACHE_WRITE_RATE, estimateBrandAiMicros, PUBLIC_SEARCH_MAX_CALLS, PUBLIC_SEARCH_MODEL, PUBLIC_SEARCH_OUTPUT_TOKENS, PUBLIC_SEARCH_RESERVE_MICROS, WEB_SEARCH_MICROS } from "../../../src/server/services/brand-ai-pricing";
import { z } from "zod";

const count = z.number().int().safe().nonnegative();
const usageSchema = z.object({
  input_tokens: count.positive(), output_tokens: count,
  input_tokens_details: z.object({
    cached_tokens: count.optional(), cache_write_tokens: count.optional(),
    cache_write_tokens_details: z.object({ ttl_30m_tokens: count.optional(), ttl_12h_tokens: count.optional() }).nullish(),
  }).nullish(),
});

// Web-search evaluation must be explicitly selected, not admitted by the ordinary byte-based model guard.
const hasWebSearch = (payload: { tools?: { type?: unknown }[] }) =>
  Array.isArray(payload?.tools) && payload.tools.some(t => typeof t?.type === "string" && t.type.startsWith("web_search"));
function scopedSearch(payload: Record<string, unknown>) {
  const tools = payload.tools;
  return payload.model === PUBLIC_SEARCH_MODEL && payload.store === false && payload.tool_choice === "required" &&
    payload.max_tool_calls === PUBLIC_SEARCH_MAX_CALLS && Number.isSafeInteger(payload.max_output_tokens) &&
    Number(payload.max_output_tokens) > 0 && Number(payload.max_output_tokens) <= PUBLIC_SEARCH_OUTPUT_TOKENS &&
    Array.isArray(tools) && tools.length === 1 && tools[0]?.type === "web_search" && tools[0]?.search_context_size === "low";
}

export function reserveRealModelRequest(body: unknown, model: string, allowPublicSearch = false) {
  if (typeof body !== "string") throw Error("REALMODEL_REQUEST_INVALID");
  const payload = JSON.parse(body);
  if (hasWebSearch(payload)) {
    if (!allowPublicSearch || !scopedSearch(payload)) throw Error("REALMODEL_REQUEST_INVALID");
    return PUBLIC_SEARCH_RESERVE_MICROS;
  }
  const price = BRAND_AI_PRICES[model];
  if (!price || payload?.model !== model || !Number.isSafeInteger(payload.max_output_tokens) || payload.max_output_tokens <= 0)
    throw Error("REALMODEL_REQUEST_INVALID");
  const reserve = Math.ceil(Buffer.byteLength(body) * price.input * CACHE_WRITE_RATE.ttl12h + payload.max_output_tokens * price.output);
  if (!Number.isSafeInteger(reserve) || reserve <= 0) throw Error("REALMODEL_REQUEST_INVALID");
  return reserve;
}

// Unknown usage never frees a reservation. Unclassified writes use the higher rate.
export async function unusedReservation(response: Response, model: string, reserved: number, body?: unknown) {
  if (!response.ok) return 0;
  try {
    const data = await response.clone().json();
    if (data.status !== "completed") return 0;
    const usage = usageSchema.parse(data.usage);
    const payload = typeof body === "string" ? JSON.parse(body) : null;
    if (payload && hasWebSearch(payload)) {
      const calls = Array.isArray(data.output) ? data.output.filter((i: {type?: string} | null) => i?.type === "web_search_call") : [];
      if (!scopedSearch(payload) || reserved !== PUBLIC_SEARCH_RESERVE_MICROS || !calls.length || calls.length > PUBLIC_SEARCH_MAX_CALLS || calls.some((call: {status?: string} | null) => call?.status !== "completed") || !usage.output_tokens) return 0;
      const charge = estimateBrandAiMicros(PUBLIC_SEARCH_MODEL, usage.input_tokens, usage.output_tokens);
      return charge === null ? 0 : Math.max(0, reserved - Math.ceil(charge + calls.length * WEB_SEARCH_MICROS));
    }
    const details = usage.input_tokens_details;
    const cached = details?.cached_tokens ?? 0;
    const split = details?.cache_write_tokens_details;
    const short = split?.ttl_30m_tokens ?? 0;
    const long = split?.ttl_12h_tokens ?? 0;
    const writes = details?.cache_write_tokens ?? (usage.input_tokens - cached);
    if (short + long > writes || writes + cached > usage.input_tokens) return 0;
    const charge = estimateBrandAiMicros(model, usage.input_tokens, usage.output_tokens,
      { cached, write30m: short, write12h: writes - short });
    if (charge === null || !Number.isFinite(charge) || charge <= 0) return 0;
    return Math.max(0, reserved - Math.ceil(charge));
  } catch {
    return 0;
  }
}
