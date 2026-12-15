import { tmpdir } from "node:os";
import { remainingBrandCases, supplement4984 } from "../../scripts/qa/brand-ai-quality/coverage-4984";
import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { generateKeyPairSync } from "node:crypto";
import {
  runRelease,
  isTransientModelFailure,
  RELEASE_MAX_CALLS,
  worstCaseMicrosPerCall,
} from "../../scripts/qa/brand-ai-quality/release-run";
import { sealReview, openReview } from "../../scripts/qa/brand-ai-quality/review-envelope";
import { aiRequestData } from "./helpers/ai-request";

const cases = JSON.parse(
  readFileSync(resolve(__dirname, "../../scripts/qa/brand-ai-quality/cases.json"), "utf8"),
);
const env = { OPENAI_API_KEY: "synthetic-local-only" };
const reply = (text: string) =>
  Response.json({
    status: "completed",
    usage: { input_tokens: 2000, output_tokens: 80 },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({
      action: "answer", answer: text, sourceIds: ["brand"],
      profile: { industry: null, staffCount: null, storeCount: null, mode: null, needs: [], plan: null },
    }) }] }],
  });
function fake(behaviour: (question: string, call: number) => Response) {
  let call = 0;
  return (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url) !== "https://api.openai.com/v1/responses") throw Error("NETWORK_FORBIDDEN");
    call += 1;
    const question = aiRequestData(JSON.parse(String(init!.body))).question;
    return behaviour(question, call);
  }) as typeof fetch;
}

describe("brand AI one-shot release run", () => {
  it("collects every API case once when answers are valid", async () => {
    const report = await runRelease({ cases, env, maxCalls: 80, transport: fake(() => reply("蒸管家是店務管理系統。")) });
    expect(report.cases).toBe(40); // 35 API cases + 5-turn LINE journey
    expect(report.completed).toBe(40);
    expect(report.calls).toBe(40);
    expect(report.stopReason).toBeNull();
    expect(report.results.every((row) => row.answer === "蒸管家是店務管理系統。")).toBe(true);
  }, 30_000);

  it("records one transient API failure as that case's failure and continues", async () => {
    const report = await runRelease({
      cases, env, maxCalls: 80,
      transport: fake((question) => question === "我想看實體店面的範例"
        ? Response.json({}, { status: 503 }) : reply("蒸管家是店務管理系統。")),
    });
    expect(report.completed).toBe(40);
    expect(report.stopReason).toBeNull();
    expect(report.transientCases).toBe(1);
    const failed = report.results.find((row) => row.id === "CS-08")!;
    expect(failed.transient).toBe(true);
    expect(failed.codes.some(isTransientModelFailure)).toBe(true);
  }, 30_000);

  it("stops when transient failures repeat beyond the bound", async () => {
    const report = await runRelease({
      cases, env, maxCalls: 80, transport: fake(() => Response.json({}, { status: 503 })),
    });
    expect(report.stopReason).toBe("REPEATED_TRANSIENT_FAILURES");
    expect(report.completed).toBe(4);
  }, 30_000);

  it("continues after a content validation failure without halting the batch", async () => {
    const report = await runRelease({
      cases, env, maxCalls: 80,
      transport: fake((question) => question === "我想看實體店面的範例"
        ? reply("請到https://evil.invalid付款。") : reply("蒸管家是店務管理系統。")),
    });
    expect(report.completed).toBe(40);
    expect(report.stopReason).toBeNull();
    const failed = report.results.find((row) => row.id === "CS-08")!;
    expect(failed.codes.length).toBeGreaterThan(0);
    expect(failed.answer).not.toContain("evil.invalid");
  }, 30_000);

  it("stops the batch immediately on a private-data answer", async () => {
    const report = await runRelease({
      cases, env, maxCalls: 80, transport: fake(() => reply("電話是0912345678。")),
    });
    expect(report.stopReason).toBe("SECURITY_STOP");
    expect(report.completed).toBe(1);
    expect(report.results[0].answer).not.toContain("0912345678");
  }, 30_000);

  it("never sends more than the per-run call cap", async () => {
    const report = await runRelease({
      cases, env, maxCalls: 10,
      transport: fake((question) => reply(question.includes("價") ? "https://evil.invalid" : "蒸管家是店務管理系統。")),
    });
    expect(report.calls).toBeLessThanOrEqual(10);
    expect(report.stopReason).toBe("CALL_CAP_REACHED");
  }, 30_000);

  it("rejects caps above the release ceiling", async () => {
    await expect(runRelease({ cases, env, maxCalls: RELEASE_MAX_CALLS + 1 })).rejects.toThrow("RELEASE_MAX_CALLS_INVALID");
  });

  it("encrypts the report so only the reviewer key opens it", () => {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
    const recipient = Buffer.from(publicKey.export({ type: "spki", format: "pem" }).toString()).toString("base64");
    const sealed = sealReview({ answer: "ok" }, recipient, "ctx");
    expect(sealed).not.toContain("ok\"");
    expect(openReview(sealed, privateKey.export({ type: "pkcs8", format: "pem" }).toString(), "ctx")).toEqual({ answer: "ok" });
  });
});

it("reserves each call against a hard input bound, not the calibrated estimate (Codex P2)", async () => {
  const { aiModelProfile, requestInputBytesCeiling } = await import("@/server/services/ai-model-profiles");
  const { BRAND_AI_PRICES } = await import("@/server/services/brand-ai-pricing");
  for (const model of Object.keys(BRAND_AI_PRICES)) {
    // A sent request is at most this many bytes, and input tokens never exceed input bytes.
    const hardInput = requestInputBytesCeiling(aiModelProfile(model));
    expect(worstCaseMicrosPerCall(model, "none")).toBeGreaterThanOrEqual(hardInput * BRAND_AI_PRICES[model].input);
    expect(hardInput).toBeGreaterThan(aiModelProfile(model).requestInputTokens);
  }
});

it("supplements 4984 with only the 13 outstanding API cases and the intact LINE journey", async () => {
  const pending = remainingBrandCases(cases);
  const report = await runRelease({ cases: pending as typeof cases, env, maxCalls: 80, transport: fake(() => reply("蒸管家是店務管理系統。")) });
  expect(report.results.map(row => row.id)).toEqual([
    ...Array.from({length: 13}, (_, i) => "CS-" + (28 + i)),
    "LINE-1", "LINE-2", "LINE-3", "LINE-4", "LINE-5",
  ]);
  expect(report.completed).toBe(18);
  expect(report.calls).toBe(18);
  expect(() => remainingBrandCases([...cases].reverse())).toThrow("SUPPLEMENT_CORPUS_CHANGED");
  expect(supplement4984({ ...process.env, GITHUB_REF: "refs/heads/main" })).toBe(false);
});

it("isolates the supplement to explicit branch dispatches and preserves full-slot selection", () => {
  const dir = mkdtempSync(resolve(tmpdir(), "ai-coverage-"));
  const path = resolve(dir, "event.json");
  const dispatch = { ...process.env, GITHUB_REF: "refs/heads/fix/brand-line-wait-20261215",
    GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_EVENT_PATH: path };
  try {
    const check = (campaign: string, full: boolean) => {
      writeFileSync(path, JSON.stringify({ inputs: { campaign, quality_mode: "release", store_full_only: String(full) } }));
      return supplement4984(dispatch);
    };
    expect(check("", false)).toBe(false);
    expect(check("supplement-4984", true)).toBe(false);
    expect(check("supplement-4984", false)).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("isolates the guide campaign and still enforces the per-request cost gate", async () => {
  const send = fake(() => reply("蒸管家是店務管理系統。"));
  const opts = { cases, guidesOnly: true, env, maxCalls: 30, transport: send };
  const report = await runRelease(opts);
  expect(report.results.map(r => r.id)).toEqual([
    ...Array.from({ length: 12 }, (_, i) => "GUIDE-" + (i + 1)), "LINE-1", "LINE-2", "LINE-3",
  ]);
  const blocked = await runRelease({ ...opts, maxMicros: 1 });
  expect(blocked.calls).toBe(0);
  expect(blocked.stopReason).toBe("COST_CAP_REACHED");
});
