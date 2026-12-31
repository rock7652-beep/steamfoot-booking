import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { comparisonStoreCases, PUBLIC_PARKING_QUESTION } from "../../scripts/qa/brand-ai-quality/core-comparison-store";
const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const manifest = () => read("scripts/qa/brand-ai-quality/core-comparison-cases.json");
const corpus = () => read("src/__tests__/fixtures/store-service-cases.json");
describe("core comparison store cases", () => {
  it("resolves exactly twenty independent scenarios, four industries, two channels", () => {
    const rows = comparisonStoreCases(manifest(), corpus());
    expect(rows.map(x => x.id)).toEqual(Array.from({length: 20}, (_, i) => "S" + String(i + 1).padStart(2,"0")));
    expect(rows.filter(x => x.module === "steamfoot")).toHaveLength(17);
    expect(rows.slice(14,17).map(x => x.module)).toEqual(["music","fitness","beauty"]);
    expect(rows.find(x => x.id === "S18")).toMatchObject({channel:"MSGR", verified:false});
    expect(rows.find(x => x.id === "S10")?.messages).toEqual([PUBLIC_PARKING_QUESTION]);
    expect(rows.reduce((n,x) => n+x.messages.length,0)).toBe(22);
    expect(rows.every(x => !("review" in x) && !("gate" in x))).toBe(true);
    expect(comparisonStoreCases(manifest(), corpus())).toEqual(rows);
  });
  it("fails closed on absent reference or changed scenario ID; fingerprints changed input", () => {
    const a = manifest(), c = corpus();
    expect(() => comparisonStoreCases(a, c.filter((x: {id:string})=>x.id!=="SF004"))).toThrow("COMPARISON_STORE_REFERENCE_INVALID");
    const before = comparisonStoreCases(a,c).find(x=>x.id==="S13")?.inputSha256;
    a.cases.find((x:{id:string})=>x.id==="S13").input.push("後續詢問");
    expect(comparisonStoreCases(a,c).find(x=>x.id==="S13")?.inputSha256).not.toBe(before);
    a.cases.find((x:{id:string})=>x.id==="S13").id="UNKNOWN";
    expect(() => comparisonStoreCases(a,c)).toThrow("COMPARISON_STORE_ROUTE_INVALID");
  });
});
