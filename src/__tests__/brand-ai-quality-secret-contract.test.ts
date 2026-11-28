import { expect, it } from "vitest";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync,
  rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { tmpdir } from "node:os";

const names = ["AI_QUALITY_OPENAI_API_KEY", "AI_QUALITY_STATE_KEY"];

it("passes only the two named Environment secrets and requires their reusable-workflow contract", () => {
  const caller = readFileSync(".github/workflows/ci.yml", "utf8")
    .split("\n  ai-quality:\n")[1].split("\n  changed-lint:")[0];
  const called = readFileSync(".github/workflows/ai-quality.yml", "utf8");
  const contract = called.split("    secrets:\n")[1].split("    inputs:")[0];
  expect(caller).toContain("needs: ai-quality-admission");
  expect(caller).toContain("    secrets:\n");
  for (const name of names) {
    expect(caller).toContain(`      ${name}: \${{ secrets.${name} }}`);
    expect(contract).toMatch(new RegExp(`${name}:\\n\\s+description:[^\\n]+\\n\\s+required: true`));
  }
  expect(caller.match(/\$\{\{ secrets\.[A-Z_]+ \}\}/g)).toHaveLength(2);
  expect(caller).not.toContain("secrets: inherit");
  expect(caller).not.toContain("secrets.OPENAI_API_KEY");
  expect(called).toContain("environment: steamfoot-ai-quality");
  expect(called.indexOf("name: Verify named test Secret bindings"))
    .toBeLessThan(called.indexOf("name: Trusted harness checkout"));
  expect(called).toContain("steps.reservation.outputs.calls != '0'");
});

it("fails early on empty bindings, reporting only missing names and never their values", () => {
  const workflow = readFileSync(".github/workflows/ai-quality.yml", "utf8");
  const script = workflow.split("node <<'NODE'\n")[1].split("          NODE")[0]
    .split("\n").map((line) => line.replace(/^          /, "")).join("\n");
  const empty = spawnSync(process.execPath, ["-e", script], {
    encoding: "utf8", env: { ...process.env, AI_QUALITY_OPENAI_API_KEY: "", AI_QUALITY_STATE_KEY: "" },
  });
  expect(empty.status).toBe(1);
  expect(JSON.parse(empty.stderr)).toEqual({ stage: "secret-bindings",
    code: "TEST_SECRET_BINDING_MISSING", missing: names });
  const present = spawnSync(process.execPath, ["-e", script], {
    encoding: "utf8", env: { ...process.env,
      AI_QUALITY_OPENAI_API_KEY: "SYNTHETIC_API_FIXTURE", AI_QUALITY_STATE_KEY: "SYNTHETIC_STATE_FIXTURE" },
  });
  expect(present.status).toBe(0);
  expect(present.stdout).toBe("TEST_SECRET_BINDINGS_PRESENT\n");
  expect(present.stderr).toBe("");
  expect(present.stdout).not.toContain("SYNTHETIC");
});

it("runs the actual precheck with local Git, crypto and corpus checks, with network forbidden", () => {
  const root = resolve(".");
  const dir = mkdtempSync(resolve(tmpdir(), "steamfoot-secret-precheck-"));
  try {
    const scripts = resolve(dir, "scripts/qa/brand-ai-quality");
    mkdirSync(scripts, { recursive: true });
    for (const name of ["shared-runner.ts", "shared-state.ts", "checkpoint.ts", "review-envelope.ts"])
      copyFileSync(resolve(root, "scripts/qa/brand-ai-quality", name), resolve(scripts, name));
    for (const name of ["package.json", "tsconfig.json"])
      copyFileSync(resolve(root, name), resolve(dir, name));
    symlinkSync(resolve(root, "src"), resolve(dir, "src"), "dir");
    symlinkSync(resolve(root, "node_modules"), resolve(dir, "node_modules"), "dir");
    const candidate = resolve(dir, "candidate");
    mkdirSync(resolve(candidate, "scripts/qa/brand-ai-quality"), { recursive: true });
    const corpus = resolve(candidate, "scripts/qa/brand-ai-quality/cases.json");
    copyFileSync(resolve(root, "scripts/qa/brand-ai-quality/cases.json"), corpus);
    const git = (...args: string[]) => execFileSync("git", ["-C", candidate, ...args], {
      encoding: "utf8", stdio: "pipe",
    }).trim();
    git("init"); git("add", ".");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
      "-c", "commit.gpgsign=false", "commit", "-m", "local public corpus fixture");
    const manifest = JSON.parse(readFileSync("scripts/qa/brand-ai-quality/campaigns.json", "utf8"));
    manifest.campaigns[0].sha = git("rev-parse", "HEAD");
    manifest.campaigns[0].ratesValidUntil = "2099-01-01T00:00:00Z";
    writeFileSync(resolve(scripts, "campaigns.json"), JSON.stringify(manifest));
    const guard = resolve(dir, "network-forbidden.cjs");
    writeFileSync(guard, "globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };\n");
    const base: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "test", NODE_OPTIONS: "--conditions=react-server",
      GITHUB_REPOSITORY: "rock7652-beep/steamfoot-booking",
      GITHUB_REF: "refs/heads/fix/brand-ai-p0-quality",
      GITHUB_WORKFLOW_REF: "rock7652-beep/steamfoot-booking/.github/workflows/ci.yml@refs/heads/fix/brand-ai-p0-quality",
      GITHUB_RUN_ATTEMPT: "1", GITHUB_EVENT_NAME: "workflow_dispatch",
      BRAND_AI_ENABLED: "0", AI_QUALITY_MODE: "initialize", AI_QUALITY_GENESIS_RUN_ID: "",
      AI_QUALITY_CAMPAIGN: "p0-1602", AI_QUALITY_REVIEW_PUBLIC_KEY: "", GH_TOKEN: "",
      RUNNER_TEMP: resolve(dir, "runtime"), OPENAI_API_KEY: "SYNTHETIC_API_FIXTURE",
      AI_QUALITY_STATE_KEY: "a".repeat(64), NODE_TLS_REJECT_UNAUTHORIZED: "1" };
    const run = (overrides: Partial<NodeJS.ProcessEnv> = {}) => spawnSync(process.execPath,
      ["--require", guard, "--conditions=react-server", "--import", "tsx", resolve(scripts, "shared-runner.ts"), "precheck"],
      { cwd: dir, encoding: "utf8", env: { ...base, ...overrides }, timeout: 15000 });
    const missing = run({ OPENAI_API_KEY: "", AI_QUALITY_STATE_KEY: "" });
    expect(missing.status).toBe(1);
    expect(JSON.parse(missing.stderr)).toEqual({ stage: "precheck", code: "SETTING_MISSING:OPENAI_API_KEY" });
    const valid = run();
    expect(valid.status, valid.stderr).toBe(0);
    expect(valid.stdout).toBe("");
    const missingState = run({ AI_QUALITY_STATE_KEY: "" });
    expect(JSON.parse(missingState.stderr).code).toBe("SETTING_MISSING:AI_QUALITY_STATE_KEY");
    const malformedState = run({ AI_QUALITY_STATE_KEY: "SYNTHETIC_BAD_STATE" });
    expect(JSON.parse(malformedState.stderr).code).toBe("STATE_KEY_FORMAT");
    writeFileSync(corpus, readFileSync(corpus, "utf8") + "\n");
    const dirty = run();
    expect(JSON.parse(dirty.stderr).code).toBe("CANDIDATE_NOT_REVIEWED");
    expect(existsSync(resolve(dir, "runtime/steamfoot-ai-quality/state.enc"))).toBe(false);
    expect(existsSync(resolve(dir, "runtime/steamfoot-ai-quality/ledger.private.json"))).toBe(false);
    for (const result of [missing, valid, missingState, malformedState, dirty]) {
      expect(result.stdout + result.stderr).not.toContain("SYNTHETIC_API_FIXTURE");
      expect(result.stdout + result.stderr).not.toContain(base.AI_QUALITY_STATE_KEY);
      expect(result.stdout + result.stderr).not.toContain("NETWORK_FORBIDDEN");
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30000);
