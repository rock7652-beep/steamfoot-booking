// Contract for the store AI real-model job in the existing protected release evaluation (no new framework).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const text = readFileSync(".github/workflows/ai-release-eval.yml", "utf8");
const job = text.slice(text.indexOf("\n  store-ai-real-model:\n"));
const header = job.slice(0, job.indexOf("    steps:"));
const steps = job.slice(job.indexOf("    steps:")).split("\n      - name: ").slice(1).map((s) => ({ name: s.split("\n")[0], body: s }));
const withSecret = steps.filter((s) => s.body.includes("secrets."));

describe("store AI real-model job (ai-release-eval.yml)", () => {
  it("runs only through the protected Environment, with the stop switch, never on pull requests", () => {
    expect(text.slice(text.indexOf("\non:"), text.indexOf("\npermissions:"))).not.toMatch(/pull_request|push:/);
    expect(header).toContain("    environment: steamfoot-ai-quality\n");
    expect(header).toContain("if: github.repository == 'rock7652-beep/steamfoot-booking' && vars.AI_QUALITY_STOP != '1'");
  });

  it("gives the test Secret to the model step only, on a disposable local database", () => {
    expect(withSecret.map((s) => s.name)).toEqual(["Store AI real-model multi-turn cases"]);
    expect(withSecret[0].body).toContain("OPENAI_API_KEY: ${{ secrets.AI_QUALITY_OPENAI_API_KEY }}");
    expect(withSecret[0].body).toContain("STORE_AI_REALMODEL_TESTS: '1'");
    expect(header).toContain("DATABASE_URL: postgresql://postgres:disposable-test-only@127.0.0.1:5432/store_ai_real_model\n");
    expect(header).toContain("DIRECT_URL: postgresql://postgres:disposable-test-only@127.0.0.1:5432/store_ai_real_model\n");
    expect(job).not.toMatch(/supabase|qijlnhtpbintanzpxkvf|ttworfzgwejdeolegkxl/);
  });

  it("caps calls and cost, picks every module's real-model cases, and seals the conversations", () => {
    expect(withSecret[0].body).toContain("STORE_AI_REALMODEL_MAX_CALLS: ${{ inputs.max_calls }}");
    expect(withSecret[0].body).toContain("STORE_AI_REALMODEL_MAX_USD: ${{ inputs.max_usd }}");
    expect(withSecret[0].body).toContain('src/__tests__/store-ai-*.pg.test.ts -t "real model"');
    const seal = steps.find((s) => s.name === "Seal conversations to the reviewer key")!;
    expect(seal.body).toContain("if: always()");
    expect(seal.body).toContain("store-ai-real-model-seal.ts");
    expect(steps.at(-1)!.body).toContain('rm -rf -- "$RUNNER_TEMP/store-ai-real-model"');
  });
});
