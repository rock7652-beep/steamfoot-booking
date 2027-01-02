import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FOCUS_ROUNDS, FOCUS_STORE_IDS, wordingCases } from "../../scripts/qa/brand-ai-quality/core-comparison-store";
import { comparisonBrandRows, focusedBrandRows } from "../../scripts/qa/brand-ai-quality/core-comparison-brand";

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

describe("integrated release under bash -e", () => {
  it.each([
    [2, 0, 2],
    [0, 1, 1],
    [2, 1, 2],
    [0, 0, 0],
  ])("brand %i then store %i exits %i", (brand, store, expected) => {
    const yaml = readFileSync(".github/workflows/ai-release-eval.yml", "utf8");
    const script = yaml.split("      - name: Store AI real-model multi-turn cases\n")[1]
      .split("        run: |\n")[1].split("\n      - name:")[0];
    const dir = mkdtempSync(join(tmpdir(), "integrated-once-"));
    try {
      // No credentials or executables on PATH. Only the two offline substitutes can run.
      const result = spawnSync("/bin/bash", ["-e", "-c", `
        mkdir() { /bin/mkdir "$@"; }
        node() { echo "brand $AI_QUALITY_RELEASE_MAX_USD $*"; return ${brand}; }
        npx() { echo "store $STORE_AI_REALMODEL_MAX_USD $*" >&3; return ${store}; }
        exec 3>&1
        ${script}
      `], { encoding: "utf8", env: { NODE_ENV: "test", PATH: dir, RUNNER_TEMP: dir, INTEGRATED_ONCE: "true" } });
      expect(result.stderr).toBe("");
      const calls = result.stdout.split("\n").filter(line => /^(brand|store) /.test(line));
      expect(calls).toHaveLength(2);
      expect(calls[0]).toMatch(/^brand 0\.30 .*release-run\.ts$/);
      expect(calls[1]).toContain("store 1.20 vitest run --no-file-parallelism --retry=0");
      expect(calls[1]).toContain("real model: core comparison|core comparison manager|real model: integrated LINE");
      expect(result.stdout).toContain(`Integrated evaluation brand=${brand} store=${store}`);
      expect(result.status).toBe(expected);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("focused recheck: 7 store cases, three rounds, US$0.60 in total", () => {
  it("asks only the named brand scenarios and restarts the journey each round", () => {
    const all = comparisonBrandRows(read("core-comparison-cases.json"), read("cases.json")).rows;
    const { rows } = focusedBrandRows(all, ["B06","B07","B08","B10"], 3);
    expect(rows.map(r => r.id)).toEqual([1,2,3].flatMap(n => ["B06","B07/1","B07/2","B08","B10"].map(id => `${id}#${n}`)));
    expect(rows.filter(r => r.journey === 0)).toHaveLength(3);
    expect(() => focusedBrandRows(all, ["B06","B99"], 3)).toThrow("FOCUS_BRAND_SCENARIOS_INVALID");
  });
  it("is limited to the seven approved store cases", () => {
    expect([FOCUS_ROUNDS, FOCUS_STORE_IDS]).toEqual([3, ["S01", "S07", "S10", "S13", "S19", "S06W", "S07M"]]);
    expect(wordingCases().map(x => x.messages)).toEqual([["那週六呢？"], ["請把我明天的預約移到 16:00", "沒錯，就麻煩你了"]]);
  });
  it("runs three store rounds under one ceiling even after a failure, no brand run, and stays red", () => {
    const yaml = readFileSync(".github/workflows/ai-release-eval.yml", "utf8");
    const script = yaml.split("      - name: Store AI real-model multi-turn cases\n")[1].split("        run: |\n")[1].split("\n      - name:")[0];
    const dir = mkdtempSync(join(tmpdir(), "integrated-focus-"));
    try {
      const result = spawnSync("/bin/bash", ["-e", "-c", `
        mkdir() { /bin/mkdir "$@"; }
        node() { echo "brand $AI_QUALITY_RELEASE_MAX_USD"; }
        npx() { echo "store $STORE_AI_REALMODEL_MAX_USD $STORE_AI_REALMODEL_MAX_CALLS search=$STORE_AI_PUBLIC_SEARCH_ENABLED" >&3; [[ "$round" != 1 ]]; }
        exec 3>&1
        ${script}
      `], { encoding: "utf8", env: { NODE_ENV: "test", PATH: dir, RUNNER_TEMP: dir, INTEGRATED_ONCE: "false", INTEGRATED_FOCUS: "true" } });
      expect(result.stdout.split("\n").filter(line => /^(brand|store) /.test(line)))
        .toEqual(Array(FOCUS_ROUNDS).fill("store 0.60 80 search=0"));
      expect(result.status).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(yaml).toContain(`test "$TOTAL_USD" = '0.60'`);
    const gate = readFileSync(".github/workflows/ci.yml", "utf8");
    expect(gate).toContain("(inputs.campaign != 'ai-integrated-focus' || (github.ref == 'refs/heads/claude/magical-noether-z0lpzx' && github.run_attempt == 1 && !inputs.store_full_only && inputs.release_max_usd == '0.60'))");
    expect(gate).toContain("(github.ref != 'refs/heads/claude/magical-noether-z0lpzx' || inputs.campaign == 'ai-integrated-focus')");
  });
});
