import { createHmac, randomBytes } from "node:crypto";

// Compare first requests only, in this worker, never across stores. No prompt, digest,
// key, message, or customer identifier leaves this process. -1 = no comparable sample.
// Bits 1,2,4,8 = instructions, stable knowledge, tools, output schema respectively.
export type StoreCacheProbe = {
  ttl: "12h" | "30m";
  changed: number;
  unclassified: number;
  incomplete: number;
};
const salt = randomBytes(32);
const previous = new Map<string, { at: number; parts: string[] }>();
export function probeStorePrefix(key: string, ttl: StoreCacheProbe["ttl"],
  parts: readonly [string, string, string, string], now = Date.now()): StoreCacheProbe {
  const old = previous.get(key);
  const hashes = parts.map(part => createHmac("sha256", salt).update(key).update("\0").update(part).digest("hex"));
  const comparable = old && now >= old.at && now - old.at <= 43_200_000;
  const changed = comparable ? hashes.reduce((mask, h, i) => mask | (h === old.parts[i] ? 0 : 1 << i), 0) : -1;
  previous.delete(key);
  if (previous.size >= 256) previous.delete(previous.keys().next().value!);
  previous.set(key, { at: now, parts: hashes });
  return { ttl, changed, unclassified: 0, incomplete: 0 };
}

// Diagnostic only. Never change the accounting fallback or spending limit.
export function recordWriteEvidence(probe: StoreCacheProbe, details?: {
  cache_write_tokens?: number;
  cache_write_tokens_details?: { ttl_12h_tokens?: number; ttl_30m_tokens?: number } | null;
} | null) {
  const total = details?.cache_write_tokens;
  const split = details?.cache_write_tokens_details;
  const known = (split?.ttl_12h_tokens ?? 0) + (split?.ttl_30m_tokens ?? 0);
  if (total == null || known !== total) probe.incomplete++;
  probe.unclassified += Math.max(0, (total ?? 0) - known);
}
