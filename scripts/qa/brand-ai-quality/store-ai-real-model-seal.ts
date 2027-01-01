import { supplement4984 } from "./coverage-4984";
// Seals the store AI real-model conversations (src/__tests__/helpers/store-ai-real-model.ts) to the reviewer's key,
// exactly like the brand AI release evaluation. Public log: counts only (no replies, messages or keys).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { sealReview } from "./review-envelope";
import { FOCUS_ROUNDS, FOCUS_STORE_IDS } from "./core-comparison-store";

const input = process.env.STORE_AI_REALMODEL_REPORT ?? "";
const output = process.env.STORE_AI_REALMODEL_OUTPUT ?? "";
const recipient = process.env.AI_QUALITY_REVIEW_PUBLIC_KEY ?? "";
const sha = process.env.AI_QUALITY_CANDIDATE_SHA ?? "";
try {
  if (!input || !output || !recipient || !/^[0-9a-f]{40}$/.test(sha)) throw Error("SEAL_INPUT_MISSING");
  const rows = existsSync(input) ? readFileSync(input, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
  const managerPath = process.env.CORE_COMPARISON_MANAGER_REPORT;
  const manager = managerPath && existsSync(managerPath) ? readFileSync(managerPath,"utf8").split("\n").filter(Boolean).map(line=>JSON.parse(line)) : [];
  const budgetPath = `${input}.budget.json`;
  const budget = existsSync(budgetPath) ? JSON.parse(readFileSync(budgetPath, "utf8")) : null;
  const integrated = process.env.INTEGRATED_ONCE === "true";
  const focus = process.env.INTEGRATED_FOCUS === "true";
  const path = dirname(input)+"/results.json";
  const paths = integrated ? [path] : focus ? Array.from({length:FOCUS_ROUNDS},(_,i)=>dirname(input)+`/results-${i+1}.json`) : [];
  const tests = paths.flatMap((file, i) => !existsSync(file) ? [] : JSON.parse(readFileSync(file,"utf8")).testResults.flatMap(
    (result:{assertionResults:{fullName:string;status:string;failureMessages:string[]}[]}) =>
      result.assertionResults.filter(t=>t.status==="failed").map(t=>({round:i+1,name:t.fullName,errors:t.failureMessages}))));
  const context = `rock7652-beep/steamfoot-booking:store-ai-real-model:${sha}`;
  mkdirSync(dirname(output), { recursive: true, mode: 0o700 });
  writeFileSync(output, sealReview({ sha, conversations: rows, budget, ...(integrated || focus ? {tests} : {}), ...(managerPath ? { manager } : {}) }, recipient, context), { mode: 0o600 });
  if (managerPath) rmSync(managerPath,{force:true});
  rmSync(input, { force: true });
  rmSync(budgetPath, { force: true });
  const byModule: Record<string, number> = {};
  for (const row of rows) byModule[row.module] = (byModule[row.module] ?? 0) + 1;
  console.log(JSON.stringify({ mode: "store-ai-real-model-seal", sha, context, conversations: rows.length, byModule, budget,
    budgetBlockedTurns: rows.reduce((n, row) => n + (row.outcomes as string[]).filter((o) => o === "NOT_EVALUATED_BUDGET").length, 0),
    erroredTurns: rows.reduce((n, row) => n + (row.outcomes as string[]).filter((o) => o === "ERROR").length, 0) }));
  if (supplement4984() && (rows.length !== 3 ||
      ["fitness", "music", "beauty"].some(key => byModule[key] !== 1) ||
      rows.some(row => JSON.stringify(row.outcomes) !== '["WAIT","ANSWER"]')))
    throw Error("SUPPLEMENT_COVERAGE_INCOMPLETE");
  const expected = integrated ? 22 : 20;
  if (integrated && (!existsSync(path) || !["T01","T02",...Array.from({length:20},(_,i)=>"S"+String(i+1).padStart(2,"0"))].every(id=>rows.some(r=>r.name===id))))
    throw Error("INTEGRATED_COVERAGE_INCOMPLETE");
  if (managerPath && (rows.length!==expected || new Set(rows.map(row=>row.name)).size!==expected ||
      manager.length!==10 || new Set(manager.map(row=>row.id)).size!==10))
    throw Error("COMPARISON_COVERAGE_INCOMPLETE");
  if (focus && (rows.length !== FOCUS_STORE_IDS.length * FOCUS_ROUNDS || !paths.every(existsSync) ||
      FOCUS_STORE_IDS.some(id => rows.filter(row => row.name === id).length !== FOCUS_ROUNDS) ||
      budget?.callCapBlocks || budget?.costCapBlocks))
    throw Error("FOCUS_COVERAGE_INCOMPLETE");
  if (!rows.length || !budget?.calls) throw Error("NO_REALMODEL_EVIDENCE");
} catch (error) {
  console.error(JSON.stringify({ mode: "store-ai-real-model-seal", error: error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : "SEAL_FAILED" }));
  process.exitCode = 1;
}
