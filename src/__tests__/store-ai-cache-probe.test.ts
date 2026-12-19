import { expect, it } from "vitest";
import { probeStorePrefix, recordWriteEvidence } from "../server/services/store-ai-cache-probe";

const parts = ["rules", "private store facts", "functions", "schema"] as const;
it("compares only within one tenant and expires the baseline", () => {
  expect(probeStorePrefix("a","30m",parts,0).changed).toBe(-1);
  expect(probeStorePrefix("b","30m",parts,1).changed).toBe(-1);
  expect(probeStorePrefix("a","12h",parts,2).changed).toBe(0);
  expect(probeStorePrefix("a","12h",parts,43_200_003).changed).toBe(-1);
});
it.each([0,1,2,3])("detects a change of part %i without exporting its hash", index => {
  const key = "store-" + index;
  probeStorePrefix(key,"30m",parts);
  const next: [string,string,string,string] = [...parts];
  next[index] += "new";
  expect(probeStorePrefix(key,"30m",next)).toEqual({ ttl:"30m", changed:1 << index, unclassified:0, incomplete:0 });
});
it("distinguishes missing, partial and inconsistent split data from explicit long writes", () => {
  const p = probeStorePrefix("z","12h",parts);
  recordWriteEvidence(p,{cache_write_tokens:70,cache_write_tokens_details:{ttl_12h_tokens:50,ttl_30m_tokens:20}});
  expect(p.incomplete).toBe(0);
  recordWriteEvidence(p,{cache_write_tokens:42});
  recordWriteEvidence(p,{cache_write_tokens:10,cache_write_tokens_details:{ttl_30m_tokens:5}});
  recordWriteEvidence(p,{cache_write_tokens:1,cache_write_tokens_details:{ttl_12h_tokens:2}});
  recordWriteEvidence(p,undefined);
  expect(p).toMatchObject({unclassified:47,incomplete:4});
});
it("bounds the number of workers' tenant baselines", () => {
  for(let i=0;i<=256;i++) probeStorePrefix("limit-"+i,"30m",parts);
  expect(probeStorePrefix("limit-0","30m",parts).changed).toBe(-1);
});
it("handles explicit nulls in both usage detail layers", () => {
  const p = probeStorePrefix("missing", "12h", parts);
  recordWriteEvidence(p, null);
  recordWriteEvidence(p, { cache_write_tokens: 27, cache_write_tokens_details: null });
  expect(p).toMatchObject({ incomplete: 2, unclassified: 27 });
});
