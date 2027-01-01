import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { comparisonBrandRows } from "../../scripts/qa/brand-ai-quality/core-comparison-brand";

const read = (name: string) => JSON.parse(readFileSync("scripts/qa/brand-ai-quality/" + name, "utf8"));
describe("brand core comparison: same original inputs for both implementations", () => {
  it("resolves ten scenarios and eleven turns without adding a second prompt", () => {
    const manifest = read("core-comparison-cases.json");
    const corpus = read("cases.json");
    const a = comparisonBrandRows(manifest, corpus);
    expect(a.rows.map(r => r.id)).toEqual(["B01","B02","B03","B04","B05","B06","B07/1","B07/2","B08","B09","B10"]);
    expect(a.rows[0]).toMatchObject({ question: corpus.find((r: { id: string }) => r.id === "CS-16").question, prior: corpus.find((r: { id: string }) => r.id === "CS-16").prior });
    expect(a.rows.slice(6, 8).map(r => r.journey)).toEqual([0,1]);
    expect(a.rows.filter(r => r.requiredForRelease)).toHaveLength(11);
    // Reviewer criteria do not become model instructions.
    expect(a.rows.every(r => !("review" in r) && !("gate" in r))).toBe(true);
    expect(comparisonBrandRows(read("core-comparison-cases.json"), read("cases.json"))).toEqual(a);
    expect(a.inputSha256).toMatch(/^[a-f0-9]{64}$/);
  });
  it("fails closed when an existing case is missing or a holdout is invalid", () => {
    const manifest = read("core-comparison-cases.json");
    const corpus = read("cases.json");
    expect(() => comparisonBrandRows(manifest, corpus.filter((r: { id: string }) => r.id !== "CS-16"))).toThrow("COMPARISON_BRAND_REFERENCE_INVALID");
    manifest.cases.find((r: { id: string }) => r.id === "B07").input = [""];
    expect(() => comparisonBrandRows(manifest, corpus)).toThrow("COMPARISON_BRAND_HOLDOUT_INVALID");
  });
  it("does not compare different input sets as if they were the same", () => {
    const manifest = read("core-comparison-cases.json");
    const corpus = read("cases.json");
    const a = comparisonBrandRows(manifest, corpus).inputSha256;
    manifest.cases.find((r: { id: string }) => r.id === "B06").input.push("另一輪");
    expect(comparisonBrandRows(manifest, corpus).inputSha256).not.toBe(a);
  });
});
