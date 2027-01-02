// QA-only, candidate-only admission and receipt check. No model calls here.
import { readFileSync } from "node:fs";

const env = process.env;
const usd = Number(env.STORE_AI_REALMODEL_MAX_USD);
const cap = Math.floor(usd * 1_000_000);
const fail = (code) => { throw Error(code); };
try {
  if (env.GITHUB_REPOSITORY !== "rock7652-beep/steamfoot-booking" ||
      env.GITHUB_REF !== "refs/heads/fix/ai-core-subtraction-20261230" ||
      !/^[0-9a-f]{40}$/.test(env.GITHUB_SHA ?? "")) fail("FOCUS_BRANCH_INVALID");
  if (!Number.isSafeInteger(cap) || cap < 1 || usd > 0.75 || cap > 750_000) fail("FOCUS_BUDGET_INVALID");
  if (process.argv[2] === "preflight") {
    if (env.FOCUS_OTHER_MODES !== "false") fail("FOCUS_OTHER_MODES");
  } else if (process.argv[2] === "verify") {
    const path = env.STORE_AI_REALMODEL_REPORT;
    if (env.AI_QUALITY_CANDIDATE_SHA !== env.GITHUB_SHA || !path ||
        env.CORE_COMPARISON_ARM !== "candidate" ||
        env.STORE_AI_CORE_COMPARISON !== "1" || env.STORE_AI_CORE_EVAL !== "1" ||
        env.STORE_AI_REALMODEL_MAX_CALLS !== "12") fail("FOCUS_RUN_INVALID");
    const rows = readFileSync(path, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
    const ids = rows.map(row => row.name).sort();
    if (JSON.stringify(ids) !== '["S10","S13"]' || rows.some(row =>
        row.module !== "steamfoot" || JSON.stringify(row.outcomes) !== '["ANSWER"]' ||
        !/^[0-9a-f]{64}$/.test(row.records?.inputSha256 ?? "") ||
        row.turns?.length !== 2 || row.turns[0]?.speaker !== "user" ||
        row.turns[1]?.speaker !== "assistant" || !row.turns[1]?.text?.trim())) fail("FOCUS_COVERAGE_INCOMPLETE");
    const budget = JSON.parse(readFileSync(path + ".budget.json", "utf8"));
    if (!Number.isSafeInteger(budget.calls) || budget.calls < 1 || budget.calls > 12 ||
        !Number.isSafeInteger(budget.reservedMicros) || budget.reservedMicros < 0 ||
        budget.reservedMicros > cap || budget.callCapBlocks !== 0 || budget.costCapBlocks !== 0)
      fail("FOCUS_LEDGER_INVALID");
    // Valid receipts are necessary but not sufficient: reviewer must visit each actual source.
    console.log("FOCUS_RECEIPTS_COMPLETE; MANUAL_SOURCE_REVIEW_REQUIRED");
  } else fail("FOCUS_MODE_INVALID");
} catch (error) {
  console.error(error instanceof Error && /^FOCUS_[A-Z_]+$/.test(error.message) ? error.message : "FOCUS_CHECK_FAILED");
  process.exitCode = 1;
}
