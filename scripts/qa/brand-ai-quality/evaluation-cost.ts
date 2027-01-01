import { BRAND_AI_PRICES, CACHE_WRITE_RATE, estimateBrandAiMicros } from "../../../src/server/services/brand-ai-pricing";
import { z } from "zod";

const count = z.number().int().safe().nonnegative();
const usageSchema = z.object({
  input_tokens: count.positive(), output_tokens: count,
  input_tokens_details: z.object({
    cached_tokens: count.optional(), cache_write_tokens: count.optional(),
    cache_write_tokens_details: z.object({ ttl_30m_tokens: count.optional(), ttl_12h_tokens: count.optional() }).nullish(),
  }).nullish(),
});

export function reserveRealModelRequest(body: unknown, model: string) {
  if (typeof body !== "string") throw Error("REALMODEL_REQUEST_INVALID");
  const payload = JSON.parse(body);
  const price = BRAND_AI_PRICES[model];
  if (!price || payload?.model !== model || !Number.isSafeInteger(payload.max_output_tokens) || payload.max_output_tokens <= 0)
    throw Error("REALMODEL_REQUEST_INVALID");
  const reserve = Math.ceil(Buffer.byteLength(body) * price.input * CACHE_WRITE_RATE.ttl12h + payload.max_output_tokens * price.output);
  if (!Number.isSafeInteger(reserve) || reserve <= 0) throw Error("REALMODEL_REQUEST_INVALID");
  return reserve;
}

// Unknown usage never frees a reservation. Unclassified writes use the higher rate.
export async function unusedReservation(response: Response, model: string, reserved: number) {
  if (!response.ok) return 0;
  try {
    const data = await response.clone().json();
    if (data.status !== "completed") return 0;
    const usage = usageSchema.parse(data.usage);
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
