import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SHA = "a".repeat(40);
const env = {
  NODE_ENV: "test" as const,
  GITHUB_REPOSITORY: "rock7652-beep/steamfoot-booking",
  GITHUB_REF: "refs/heads/fix/ai-core-subtraction-20261230",
  GITHUB_SHA: SHA,
  FOCUS_OTHER_MODES: "false",
  STORE_AI_REALMODEL_MAX_USD: "0.75",
  STORE_AI_REALMODEL_MAX_CALLS: "12",
  AI_QUALITY_CANDIDATE_SHA: SHA,
  CORE_COMPARISON_ARM: "candidate",
  STORE_AI_CORE_COMPARISON: "1",
  STORE_AI_CORE_EVAL: "1",
};
const script = "scripts/qa/brand-ai-quality/focused-parking.mjs";
const run = (mode: string, override: Record<string, string> = {}) =>
  spawnSync(process.execPath, [script, mode], { env: { ...env, ...override }, encoding: "utf8" });
const row = (name: string, outcome = "ANSWER") => ({
  name, module: "steamfoot", outcomes: [outcome], records: {inputSha256: "b".repeat(64)},
  turns: [{speaker: "user", text: "測試"}, {speaker: "assistant", text: "合成回覆"}],
});
const ledger = {calls: 6, reservedMicros: 42000, callCapBlocks: 0, costCapBlocks: 0};
function receipts(rows: ReturnType<typeof row>[], budget = ledger, override: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "focus-parking-"));
  try {
    const path = join(dir, "rows.jsonl");
    writeFileSync(path, rows.map(value => JSON.stringify(value)).join("\n"));
    writeFileSync(path + ".budget.json", JSON.stringify(budget));
    return run("verify", { STORE_AI_REALMODEL_REPORT: path, ...override });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe("focused #1805 parking acceptance (no model calls)", () => {
  it("admits only the exact branch, separate mode and bounded cost", () => {
    expect(run("preflight").status).toBe(0);
    const rejected: Record<string, string>[] = [
      {GITHUB_REF: "refs/heads/main"}, {GITHUB_REPOSITORY: "other/repo"},
      {GITHUB_SHA: "wrong"}, {FOCUS_OTHER_MODES: "true"},
      {STORE_AI_REALMODEL_MAX_USD: "0.750001"}, {STORE_AI_REALMODEL_MAX_USD: "0"},
      {STORE_AI_REALMODEL_MAX_USD: "NaN"},
    ];
    for (const overrides of rejected) expect(run("preflight", overrides).status).toBe(1);
  });
  it("requires exactly the two answered cases on the candidate, and never claims source verification", () => {
    const result = receipts([row("S13"), row("S10")]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("MANUAL_SOURCE_REVIEW_REQUIRED");
    for (const rows of [[row("S10")], [row("S10"), row("S10")],
      [row("S10"), row("S13"), row("S01")], [row("S10"), row("S13", "WAIT")]])
      expect(receipts(rows).status).toBe(1);
    expect(receipts([row("S10"), row("S13")], ledger, {CORE_COMPARISON_ARM: "baseline"}).status).toBe(1);
  });
  it("rejects attempted budget overruns or cap stops", () => {
    for (const budget of [{...ledger, calls: 13}, {...ledger, reservedMicros: 750001},
      {...ledger, costCapBlocks: 1}, {...ledger, callCapBlocks: 1}])
      expect(receipts([row("S10"), row("S13")], budget).status).toBe(1);
  });
  it("uses the existing protected store-only workflow, exact fixture selector and existing sealing path", () => {
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    const workflow = readFileSync(".github/workflows/ai-release-eval.yml", "utf8");
    expect(ci).toContain("core_focus: ${{ inputs.campaign == 'ai-core-focused-parking' }}");
    const [brand, store] = workflow.split("  store-ai-real-model:");
    expect(brand).toContain("&& !inputs.core_focus");
    expect(store).toContain("environment: steamfoot-ai-quality");
    expect(store).toContain("if: inputs.core_focus");
    expect(store).toContain("test \"$(git rev-parse HEAD)\" = \"$GITHUB_SHA\"");
    expect(store).toContain("focused-parking.mjs preflight");
    expect(store).toContain("STORE_AI_REALMODEL_MAX_CALLS: ${{ inputs.max_calls }}");
    expect(store).toContain("export STORE_AI_CORE_COMPARISON=1 CORE_COMPARISON_ARM=candidate STORE_AI_CORE_EVAL=1 STORE_AI_REALMODEL_MAX_CALLS=12");
    expect(store).toContain("src/__tests__/store-ai-line.pg.test.ts -t 'real model: core comparison (S10|S13)$'");
    expect(store).toContain("focused-parking.mjs verify");
    expect(store).toContain("if: always() && !inputs.core_comparison");
    expect(store.match(/OPENAI_API_KEY: \$\{\{ secrets\.AI_QUALITY_OPENAI_API_KEY \}\}/g)).toHaveLength(1);
  });
});
