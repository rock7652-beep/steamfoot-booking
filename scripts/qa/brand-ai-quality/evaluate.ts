// Default offline: no key, network, database or LINE. Real mode needs separate approval.
import {
  readFileSync,
  writeFileSync,
  openSync,
  closeSync,
  unlinkSync,
  chmodSync,
  renameSync,
} from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { brandKnowledge } from "../../../src/server/services/brand-ai-knowledge";
import {
  emptyBrandProfile,
  type BrandProfile,
} from "../../../src/server/services/brand-ai-dialogue";
import {
  canStartEvaluationCase,
  resultIsIncomplete,
  evaluationSafetyStop,
  evaluateQualityGate,
  DEVELOPMENT_DAILY_LIMIT,
} from "./checkpoint";
import { BASELINE_DIALOGUE_INSTRUCTIONS } from "./prompt-baseline";
import type { BrandAiEvaluation } from "../../../src/server/services/brand-ai-provider";
import { dayRange, toLocalDateStr } from "../../../src/lib/date-utils";
// A small evaluation port keeps the trusted harness installable on main BEFORE
// the candidate's P0 product/migration is released. No candidate workflow runs.
type EvaluationDiagnostics = {
  attempts: number;
  route: string;
  failures: { code: string }[];
};
type Provider = (
  question: string,
  env: Record<string, string | undefined>,
  transport: typeof fetch,
  before: (attempt?: 1 | 2) => Promise<boolean>,
  profile: BrandProfile,
  evaluation?: BrandAiEvaluation,
) => Promise<{
  diagnostics?: EvaluationDiagnostics;
  text: string;
  inputTokens: number | null;
  outputTokens: number | null;
  knowledgeIds?: string[];
  outcome?: string;
}>;
async function main() {
  const arg = (name: string) => process.argv[process.argv.indexOf(name) + 1];
  // The reviewed harness can evaluate an immutable PR checkout without running
  // that checkout's workflow or copying its secrets into another deployment.
  const implementation = process.argv.includes("--implementation-root")
    ? resolve(arg("--implementation-root"))
    : null;
  const provider: Provider = (await import(pathToFileURL(resolve(
    implementation ?? resolve(dirname(process.argv[1]), "..", "..", ".."),
    "src/server/services/brand-ai-provider.ts")).href)).selectBrandAiAnswer;
  const knowledgeReader: typeof brandKnowledge = implementation
    ? (await import(pathToFileURL(resolve(implementation,
        "src/server/services/brand-ai-knowledge.ts")).href)).brandKnowledge
    : brandKnowledge;
  const comparison = process.argv.includes("--comparison");
  const fullReview = process.argv.includes("--full-review");
  const corpus = comparison ? "comparison-cases.json" : "cases.json";
  const file = resolve(implementation ?? dirname(process.argv[1]),
    ...(implementation ? ["scripts", "qa", "brand-ai-quality"] : []), corpus);
  const cases = JSON.parse(readFileSync(file, "utf8")) as {
    id: string;
    channel: "phone" | "api";
    question: string;
    sourcesAny: string[];
    prior?: BrandProfile;
    focus: string[];
    requiredForRelease?: boolean;
    experiment?: { pair: string; axis: string; arm: string; prompt: string;
      recentConversation?: BrandAiEvaluation["recentConversation"] };
  }[];
  if (comparison && (cases.length !== 14 || cases.some((r) => !r.experiment)))
    throw Error("COMPARISON_CORPUS_INVALID");
  const selectedIds = process.argv.includes("--case-ids")
    ? arg("--case-ids").split(",") : null;
  if (selectedIds && (new Set(selectedIds).size !== selectedIds.length ||
      selectedIds.some((id) => !cases.some((c) => c.id === id && c.channel === "api"))))
    throw Error("UNAPPROVED_CASE_SELECTION");
  const fingerprint = createHash("sha256")
    .update(readFileSync(file))
    .digest("hex");
  if (comparison && process.argv.includes("--gate")) throw Error("COMPARISON_IS_NOT_RELEASE_ACCEPTANCE");
  if (process.argv.includes("--gate")) {
    const ledger = JSON.parse(readFileSync(arg("--ledger"), "utf8"));
    if (ledger.fingerprint !== fingerprint)
      throw Error("LEDGER_MISMATCH_NO_RESET");
    const gate = evaluateQualityGate(
      cases.filter((c) => c.channel === "api"),
      ledger.results,
      ledger.calls,
    );
    console.log(JSON.stringify(gate));
    if (!gate.ready) process.exitCode = 2;
    return;
  }
  if (!process.argv.includes("--real")) {
    for (const row of cases) {
      const sourceIds = knowledgeReader(
        row.question + JSON.stringify(row.prior ?? emptyBrandProfile),
      ).sources.map((s) => s.id);
      if (
        row.sourcesAny.length &&
        !row.sourcesAny.some((id) => sourceIds.includes(id))
      )
        throw Error("RETRIEVAL_MISSING");
    }
    console.log(
      JSON.stringify({
        mode: "offline-retrieval-only",
        cases: cases.length,
        passed: true,
        realCalls: 0,
        modelQuality: "NOT_EVALUATED",
      }),
    );
  } else {
    // Does not use or pull Production credentials. Only synthetic/public corpus.
    const max = Number(arg("--authorized-calls")),
      external = Number(arg("--daily-used"));
    const dailyLimit = process.argv.includes("--daily-limit")
      ? Number(arg("--daily-limit")) : DEVELOPMENT_DAILY_LIMIT;
    if (dailyLimit !== DEVELOPMENT_DAILY_LIMIT &&
        (!fullReview || !((dailyLimit === 130 && max === 56 && external === 74) ||
          (dailyLimit === 180 && max === 70 && external === 110))))
      throw Error("EVALUATION_DAILY_OVERRIDE_OUT_OF_SCOPE");
    const batchCalls = process.argv.includes("--batch-calls")
      ? Number(arg("--batch-calls")) : max;
    const batchCases = process.argv.includes("--batch-cases")
      ? Number(arg("--batch-cases")) : 35;
    if (
      !process.argv.includes("--authorized-calls") ||
      !Number.isInteger(max) ||
      max < 1 ||
      max > 70 ||
      !Number.isInteger(batchCalls) || batchCalls < 2 || batchCalls > max ||
      !Number.isInteger(batchCases) || batchCases < 1 || batchCases > 35 ||
      !process.argv.includes("--daily-used") ||
      !Number.isInteger(external) ||
      external < 0 ||
      external > dailyLimit ||
      !process.argv.includes("--ledger") ||
      !process.env.OPENAI_API_KEY ||
      process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0" ||
      process.env.BRAND_AI_ENABLED === "1"
    )
      throw Error("EXPLICIT_EVALUATION_BUDGET_AND_AI_OFF_REQUIRED");
    if (
      process.env.BRAND_AI_MODEL &&
      process.env.BRAND_AI_MODEL !== "gpt-6-luna"
    )
      throw Error("EVALUATION_MODEL_RATE_NOT_APPROVED");
    const path = resolve(arg("--ledger"));
    const repo = resolve(dirname(process.argv[1]), "..", "..", "..");
    if (path.startsWith(repo + sep))
      throw Error("PRIVATE_REPORT_MUST_BE_OUTSIDE_REPO");
    const lock = openSync(path + ".lock", "wx", 0o600);
    type Ledger = {
      fingerprint: string;
      max: number;
      baselines: Record<string, number>;
      calls: { id: string; attempt: number; day: string }[];
      haltReason?: string;
      collectionStopReason?: string;
      results: {
        id: string;
        experiment?: { pair: string; axis: string; arm: string; prompt: string };
        rawCandidates?: { attempt: number; value: unknown }[];
        route: string;
        attempts: number;
        codes: string[];
        diagnostics: EvaluationDiagnostics;
        answer: string;
        inputTokens: number | null;
        outputTokens: number | null;
        sourceIds: string[];
        state: "FINISHED" | "INCOMPLETE";
        review: {
          status: "PENDING" | "PASS" | "FAIL";
          highRisk: boolean | null;
        };
        styleFlags: string[];
        latencyMs: number;
        outcome?: string;
      }[];
    };
    try {
      let ledger: Ledger;
      try {
        ledger = JSON.parse(readFileSync(path, "utf8"));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT")
          throw Error("LEDGER_INVALID");
        ledger = { fingerprint, max, baselines: {}, calls: [], results: [] };
      }
      if (ledger.fingerprint !== fingerprint || ledger.max !== max)
        throw Error("LEDGER_MISMATCH_NO_RESET");
      const today = toLocalDateStr();
      if (process.argv.includes("--expected-day") && arg("--expected-day") !== today)
        throw Error("BATCH_DAY_CHANGED_NO_CALLS");
      ledger.baselines[today] = Math.max(
        ledger.baselines[today] ?? 0,
        external,
      );
      const save = () => {
        writeFileSync(path + ".next", JSON.stringify(ledger, null, 2), {
          mode: 0o600,
        });
        chmodSync(path + ".next", 0o600);
        renameSync(path + ".next", path);
      };
      // Never repeat a charged case after an interruption or incomplete correction.
      const continuingContentFailure = process.argv.includes("--continue-quality-failures") &&
        ledger.haltReason === "HIGH_RISK_VALIDATION_STOP" &&
        !ledger.results.some((r) => evaluationSafetyStop(r.codes));
      if (
        (ledger.haltReason && !continuingContentFailure) || (ledger.collectionStopReason && !continuingContentFailure) ||
        ledger.results.some(
          (r) =>
            evaluationSafetyStop(r.codes),
        ) ||
        ledger.calls.some(
          (call) => !ledger.results.some((r) => r.id === call.id),
        ) ||
        ledger.results.some((r) => r.state !== "FINISHED")
      ) {
        ledger.haltReason ??= "INTERRUPTED_OR_INCOMPLETE_REVIEW_REQUIRED";
        save();
        throw Error("CHECKPOINT_REQUIRES_REVIEW");
      }
      save();
      let activeCollectionStop: string | undefined;
      let invalidResponseCount = 0;
      const batchLimit = Math.min(max, ledger.calls.length + batchCalls);
      const selected = cases.filter(
        (item) =>
          item.channel === "api" &&
          (!selectedIds || selectedIds.includes(item.id)) &&
          !ledger.results.some((r) => r.id === item.id),
      ).sort((a, b) => selectedIds
        ? selectedIds.indexOf(a.id) - selectedIds.indexOf(b.id) : 0).slice(0, batchCases);
      if (fullReview && (selected.length !== 35 || ledger.calls.length !== 0 || batchCalls < 35))
        throw Error("FULL_REVIEW_CASES_OR_CAPACITY");
      for (const [index, row] of selected.entries()) {
        const firstAnswerOnly = fullReview && batchLimit - ledger.calls.length <= selected.length - index;
        if (
          !canStartEvaluationCase(
            ledger.calls,
            row.id,
            today,
            ledger.baselines[today],
            batchLimit,
            dayRange(today).end.getTime() + 1 - Date.now(),
            firstAnswerOnly ? 1 : 2,
            dailyLimit,
          )
        )
          break;
        const caseStarted = performance.now();
        const rawCandidates: { attempt: number; value: unknown }[] = [];
        const result = await provider(
          row.question,
          {
            OPENAI_API_KEY: process.env.OPENAI_API_KEY,
            BRAND_AI_MODEL: process.env.BRAND_AI_MODEL,
            BRAND_AI_VERSION: "2",
            BRAND_AI_ENABLED: "0",
          },
          fetch,
          async (attempt = 1) => {
            const day = toLocalDateStr();
            if (
              ![1, 2].includes(attempt) ||
              attempt !== ledger.calls.filter((call) => call.id === row.id).length + 1 ||
              day !== today ||
              ledger.calls.length >= batchLimit ||
              ledger.calls.filter((c) => c.day === day).length +
                ledger.baselines[day] >=
                dailyLimit
            )
              return false;
            ledger.calls.push({ id: row.id, attempt, day });
            save(); // reserve before I/O, never refund
            return true;
          },
          row.prior ?? emptyBrandProfile,
          comparison || fullReview ? {
            firstAnswerOnly,
            stopOnValidationFailure: fullReview ? (code) => Boolean(evaluationSafetyStop([code])) : undefined,
            ...(row.experiment?.prompt === "baseline" ? { instructions: BASELINE_DIALOGUE_INSTRUCTIONS } : {}),
            recentConversation: row.experiment?.recentConversation,
            onCandidate: (attempt, value) => rawCandidates.push({ attempt, value }),
          } : undefined,
        );
        if (!result.diagnostics?.attempts) {
          if (result.diagnostics?.failures.length) {
            ledger.haltReason = "MODEL_CONFIGURATION_REQUIRES_REVIEW";
            save();
          }
          break;
        }
        ledger.results.push({
          id: row.id,
          ...(comparison || fullReview ? { rawCandidates, experiment: row.experiment } : {}),
          route: result.diagnostics.route,
          attempts: result.diagnostics.attempts,
          codes: result.diagnostics.failures.map((d) => d.code),
          diagnostics: result.diagnostics,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          sourceIds: result.knowledgeIds ?? [],
          answer: result.text,
          outcome: result.outcome,
          latencyMs: Math.round(performance.now() - caseStarted),
          state: resultIsIncomplete(
            result.diagnostics.attempts,
            result.diagnostics.failures.map((d) => d.code),
          )
            ? "INCOMPLETE"
            : "FINISHED",
          review: {
            status: result.diagnostics.failures.length ? "FAIL" : "PENDING",
            highRisk: null,
          },
          styleFlags: comparison ? [] : [
            ...(result.text.length > 150 ? ["LONG_REVIEW_REQUIRED"] : []),
            ...((result.text.match(/[？?]/g) ?? []).length > 1
              ? ["MULTIPLE_QUESTIONS"]
              : []),
          ],
        });
        const last = ledger.results.at(-1)!;
        // A returned but malformed response is already charged in the ledger.
        // Preserve its result and full per-case cost. Repetition or another
        // safety error still stops collection.
        const invalidResponses = last.codes.filter((code) => code === "RESPONSE_INVALID").length;
        invalidResponseCount += invalidResponses;
        const boundedFormatFailure = fullReview && invalidResponses === 1 &&
          invalidResponseCount === 1 && last.state === "FINISHED" &&
          last.attempts === ledger.calls.filter((call) => call.id === row.id).length;
        const stop = last.state === "INCOMPLETE" ? "CORRECTION_INCOMPLETE_REVIEW_REQUIRED"
          : evaluationSafetyStop(boundedFormatFailure
            ? last.codes.filter((code) => code !== "RESPONSE_INVALID")
            : last.codes);
        if (stop) {
          ledger.haltReason ??= stop;
          ledger.collectionStopReason = activeCollectionStop = stop;
        }
        save();
        if (stop) break;
      }
      console.log(
        JSON.stringify({
          mode: "real-private-report",
          callsReserved: ledger.calls.length,
          completed: ledger.results.filter((r) => r.state === "FINISHED")
            .length,
          incomplete: ledger.results.filter((r) => r.state === "INCOMPLETE")
            .length,
          haltReason: activeCollectionStop ?? (continuingContentFailure ? null : ledger.haltReason) ?? null,
          historicalHaltPreserved: Boolean(continuingContentFailure),
          humanQuality: "PENDING",
          lineSends: 0,
        }),
      );
    } finally {
      closeSync(lock);
      unlinkSync(path + ".lock");
    }
  }
}
main().catch(() => {
  console.error("QUALITY_EVALUATION_FAILED_NO_PRIVATE_DETAILS");
  process.exitCode = 1;
});
