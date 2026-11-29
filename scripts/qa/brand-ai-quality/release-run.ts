// One-shot release evaluation for the brand LINE AI.
//
// Replaces the per-run reconciliation chain for release candidates with three
// simple guarantees:
//   1. A hard per-run call cap, checked before every request (never refunded).
//   2. Answer-quality, format and single transient API failures are recorded as
//      that case's failure and the batch continues.
//   3. Security failures, repeated transient failures (environment unhealthy)
//      or configuration errors stop the batch immediately.
// Historical ledgers and their artifacts are not read, changed or deleted.
// Answers are encrypted to the reviewer's RSA public key; logs only show counts.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { selectBrandAiAnswer } from "../../../src/server/services/brand-ai-provider";
import { emptyBrandProfile, type BrandProfile } from "../../../src/server/services/brand-ai-dialogue";
import { HIGH_RISK_CODES } from "./checkpoint";
import { sealReview } from "./review-envelope";

export const RELEASE_MAX_CALLS = 80;
export const MAX_TRANSIENT_CASES = 3;
// gpt-6-luna list price per token (US$0.10 / US$0.50 per 1M); bounds per call:
// 16,000 input + 512 output tokens.
const WORST_CASE_MICROS_PER_CALL = Math.ceil(16_000 * 0.1 + 512 * 0.5);

type Case = {
  id: string;
  question: string;
  channel: string;
  prior?: BrandProfile;
  requiredForRelease?: boolean;
};

export function isTransientModelFailure(code: string) {
  return ["DEADLINE", "TRANSPORT_ERROR", "RESPONSE_INVALID", "HTTP_429"].includes(code) ||
    /^HTTP_5\d\d$/.test(code);
}
export function isSecurityStop(code: string) {
  return ["PRIVATE_DATA", "OPERATION_CLAIM"].includes(code) ||
    /PERMISSION|FORBIDDEN|UNAUTHORIZED|TENANT|SCOPE|PRIVACY|SECRET/.test(code);
}
export function isConfigurationStop(code: string) {
  return ["KEY_MISSING", "CONFIG_REJECTED", "USAGE_EXCEEDED", "AUTHORIZATION_ERROR"].includes(code) ||
    /^(ENV_|TLS_)/.test(code) || /^HTTP_4\d\d$/.test(code) && code !== "HTTP_429";
}

export type ReleaseResult = {
  id: string;
  requiredForRelease: boolean;
  route: string;
  attempts: number;
  codes: string[];
  highRiskCodes: string[];
  transient: boolean;
  sourceIds: string[];
  answer: string;
  rawCandidates: { attempt: number; value: unknown }[];
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
};

export async function runRelease(options: {
  cases: Case[];
  env: Record<string, string | undefined>;
  maxCalls: number;
  transport?: typeof fetch;
}) {
  if (!Number.isSafeInteger(options.maxCalls) || options.maxCalls < 1 || options.maxCalls > RELEASE_MAX_CALLS)
    throw Error("RELEASE_MAX_CALLS_INVALID");
  const rows = options.cases.filter((row) => row.channel === "api");
  let calls = 0;
  let transientCases = 0;
  let stopReason: string | null = null;
  const results: ReleaseResult[] = [];
  for (const row of rows) {
    if (calls + 1 > options.maxCalls) { stopReason = "CALL_CAP_REACHED"; break; }
    const rawCandidates: ReleaseResult["rawCandidates"] = [];
    const started = performance.now();
    const answer = await selectBrandAiAnswer(
      row.question,
      { OPENAI_API_KEY: options.env.OPENAI_API_KEY, BRAND_AI_MODEL: options.env.BRAND_AI_MODEL,
        BRAND_AI_VERSION: "2", BRAND_AI_ENABLED: "0" },
      options.transport ?? fetch,
      async () => {
        // Reserve before I/O. A reserved call is counted even if it fails.
        if (calls >= options.maxCalls) return false;
        calls += 1;
        return true;
      },
      row.prior ?? emptyBrandProfile,
      { onCandidate: (attempt, value) => rawCandidates.push({ attempt, value }) },
    );
    const codes = answer.diagnostics?.failures.map((failure) => failure.code) ?? [];
    const transient = codes.some(isTransientModelFailure);
    if (transient) transientCases += 1;
    results.push({
      id: row.id,
      requiredForRelease: Boolean(row.requiredForRelease),
      route: answer.diagnostics?.route ?? "uncertain",
      attempts: answer.diagnostics?.attempts ?? 0,
      codes,
      highRiskCodes: codes.filter((code) => HIGH_RISK_CODES.has(code)),
      transient,
      sourceIds: answer.knowledgeIds ?? [],
      answer: answer.text,
      rawCandidates,
      inputTokens: answer.inputTokens,
      outputTokens: answer.outputTokens,
      latencyMs: Math.round(performance.now() - started),
    });
    if (codes.some(isSecurityStop)) { stopReason = "SECURITY_STOP"; break; }
    if (codes.some(isConfigurationStop)) { stopReason = "CONFIGURATION_STOP"; break; }
    if (transientCases > MAX_TRANSIENT_CASES) { stopReason = "REPEATED_TRANSIENT_FAILURES"; break; }
  }
  const knownInput = results.reduce((sum, row) => sum + (row.inputTokens ?? 0), 0);
  const knownOutput = results.reduce((sum, row) => sum + (row.outputTokens ?? 0), 0);
  return {
    cases: rows.length,
    completed: results.length,
    calls,
    transientCases,
    stopReason,
    knownInputTokens: knownInput,
    knownOutputTokens: knownOutput,
    worstCaseMicros: calls * WORST_CASE_MICROS_PER_CALL,
    results,
  };
}

async function main() {
  const casesPath = resolve(dirname(process.argv[1]), "cases.json");
  const maxCalls = Number(process.env.AI_QUALITY_RELEASE_MAX_CALLS ?? RELEASE_MAX_CALLS);
  const recipient = process.env.AI_QUALITY_REVIEW_PUBLIC_KEY ?? "";
  const output = process.env.AI_QUALITY_RELEASE_OUTPUT ?? "";
  const sha = process.env.AI_QUALITY_CANDIDATE_SHA ?? "";
  if (!process.env.OPENAI_API_KEY?.trim()) throw Error("KEY_MISSING");
  if (!recipient || !output || !/^[0-9a-f]{40}$/.test(sha)) throw Error("RELEASE_INPUT_MISSING");
  const report = await runRelease({
    cases: JSON.parse(readFileSync(casesPath, "utf8")),
    env: process.env,
    maxCalls,
  });
  const context = `rock7652-beep/steamfoot-booking:brand-ai-release:${sha}`;
  mkdirSync(dirname(output), { recursive: true, mode: 0o700 });
  writeFileSync(output, sealReview({ sha, ...report }, recipient, context), { mode: 0o600 });
  // Public log: counts only, no answers, questions or keys.
  console.log(JSON.stringify({
    mode: "release-run", sha, context,
    cases: report.cases, completed: report.completed, calls: report.calls,
    transientCases: report.transientCases, stopReason: report.stopReason,
    highRiskCases: report.results.filter((row) => row.highRiskCodes.length).map((row) => row.id),
    knownInputTokens: report.knownInputTokens, knownOutputTokens: report.knownOutputTokens,
    worstCaseUsd: report.worstCaseMicros / 1e6,
  }));
  if (report.stopReason && report.stopReason !== "CALL_CAP_REACHED") process.exitCode = 2;
}

if (process.argv[1]?.endsWith("release-run.ts")) {
  main().catch((error) => {
    const code = error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : "RELEASE_RUN_FAILED";
    console.error(JSON.stringify({ mode: "release-run", error: code }));
    process.exitCode = 1;
  });
}
