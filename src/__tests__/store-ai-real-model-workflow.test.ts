// Contract for the store AI real-model job in the existing protected release evaluation (no new framework).
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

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
    expect(withSecret[0].body).toContain("--no-file-parallelism");
    const seal = steps.find((s) => s.name === "Seal conversations to the reviewer key")!;
    expect(seal.body).toContain("if: always()");
    expect(seal.body).toContain("store-ai-real-model-seal.ts");
    expect(steps.at(-1)!.body).toContain('rm -rf -- "$RUNNER_TEMP/store-ai-real-model"');
  });

  it("restricts the opt-in supplemental run to the full-slot case", () => {
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    const brandJob = text.slice(text.indexOf("\n  release-eval:\n"), text.indexOf("\n  store-ai-real-model:\n"));
    expect(ci).toContain("store_full_only: ${{ inputs.store_full_only }}");
    expect(brandJob).toContain("vars.AI_QUALITY_STOP != '1' && !inputs.store_full_only");
    expect(withSecret[0].body).toContain("STORE_AI_FULL_ONLY: ${{ inputs.store_full_only }}");
    expect(withSecret[0].body).toContain("-t 'real model: the new slot is full, the booking stays$'");
  });

  it("reserves the request's UTF-8 cost before fetch and preserves limits across module workers", async () => {
    const dir = mkdtempSync(join(tmpdir(), "store-ai-real-model-"));
    const report = join(dir, "review.jsonl");
    const body = JSON.stringify({ model: "gpt-6-luna", input: "改期", max_output_tokens: 100 });
    const fetchModel = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubEnv("STORE_AI_REALMODEL_REPORT", report);
    vi.stubEnv("STORE_AI_REALMODEL_MAX_CALLS", "2");
    vi.stubEnv("BRAND_AI_MODEL", "gpt-6-luna");
    vi.stubGlobal("fetch", fetchModel);
    try {
      let runner = await import("./helpers/store-ai-real-model");
      const reserved = runner.reserveRealModelRequest(body, "gpt-6-luna");
      expect(reserved).toBe(Math.ceil(Buffer.byteLength(body) * 0.25 + 50));
      vi.stubEnv("STORE_AI_REALMODEL_MAX_USD", ((reserved * 2 - 1) / 1_000_000).toFixed(6));
      await runner.realModelTransport("https://example.invalid", { body });
      vi.resetModules();
      runner = await import("./helpers/store-ai-real-model");
      await expect(runner.realModelTransport("https://example.invalid", { body })).rejects.toThrow("REALMODEL_COST_CAP");
      vi.stubEnv("STORE_AI_REALMODEL_MAX_USD", "0.15");
      await runner.realModelTransport("https://example.invalid", { body });
      await expect(runner.realModelTransport("https://example.invalid", { body })).rejects.toThrow("REALMODEL_CALL_CAP");
      expect(fetchModel).toHaveBeenCalledTimes(2);
      expect(JSON.parse(readFileSync(`${report}.budget.json`, "utf8"))).toEqual({
        calls: 2, reservedMicros: reserved * 2, callCapBlocks: 1, costCapBlocks: 1,
      });
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      vi.resetModules();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
