// Shared real-model acceptance for store AI work (蒸足, 運動舞蹈, 音樂, 美業): the same isolated PostgreSQL seeds, tools
// and record checks as each module's scripted *.pg.test.ts, with the real model instead of a scripted transport.
//
// Registered only when opted in (STORE_AI_REALMODEL_TESTS=1, the module's PG gate and an OPENAI_API_KEY injected by
// the protected evaluation Environment), so normal CI and Automated QA carry no pending cases. Every case title starts
// with "real model:" so one `vitest -t "real model"` run picks up every module's cases.
//
// Guards, checked before every model request: a call cap and a conservative reservation for the actual request.
// The verdict is read from the store's records (never from the reply wording); the conversation goes
// to a JSONL report that the workflow seals to the reviewer's key, as the release evaluation does.
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { supplement4984 } from "../../../scripts/qa/brand-ai-quality/coverage-4984";
import { describe, expect } from "vitest";
import { reserveRealModelRequest, unusedReservation } from "../../../scripts/qa/brand-ai-quality/evaluation-cost";
export { reserveRealModelRequest };

const env = process.env;
export const realModelRequested = env.STORE_AI_REALMODEL_TESTS === "1" && !!env.OPENAI_API_KEY;

const MODEL = env.BRAND_AI_MODEL || "gpt-6-luna";
const budgetPath = env.STORE_AI_REALMODEL_REPORT ? `${env.STORE_AI_REALMODEL_REPORT}.budget.json` : "";
const emptyBudget = { calls: 0, reservedMicros: 0, callCapBlocks: 0, costCapBlocks: 0 };

function readBudget(): typeof emptyBudget {
  if (!budgetPath) throw Error("REALMODEL_BUDGET_PATH_MISSING");
  return existsSync(budgetPath) ? JSON.parse(readFileSync(budgetPath, "utf8")) : { ...emptyBudget };
}

function writeBudget(budget: typeof emptyBudget) {
  writeFileSync(`${budgetPath}.tmp`, JSON.stringify(budget), { mode: 0o600 });
  renameSync(`${budgetPath}.tmp`, budgetPath);
}

/** The workflow runs files sequentially. The ledger spans Vitest's isolated file workers. */
export const realModelTransport: typeof fetch = (input, init) => meteredTransport(input,init,false);
export const locationTransport: typeof fetch = (input, init) => meteredTransport(input,init,true);
async function meteredTransport(input: Parameters<typeof fetch>[0], init: RequestInit | undefined, location: boolean) {
  const callCap = Number(env.STORE_AI_REALMODEL_MAX_CALLS ?? 80);
  const costCap = Math.floor(Number(env.STORE_AI_REALMODEL_MAX_USD ?? "0.15") * 1_000_000);
  if (!Number.isSafeInteger(callCap) || callCap < 1 || callCap > 80 || !Number.isSafeInteger(costCap) || costCap < 1)
    throw Error("REALMODEL_BUDGET_INVALID");
  init?.signal?.throwIfAborted();
  const reserved = reserveRealModelRequest(init?.body, MODEL, env.INTEGRATED_ONCE === "true" || env.INTEGRATED_FOCUS === "true" ? location : env.STORE_AI_CORE_EVAL === "1");
  const budget = readBudget();
  if (budget.calls >= callCap) {
    budget.callCapBlocks++;
    writeBudget(budget);
    throw Error("REALMODEL_CALL_CAP");
  }
  if (budget.reservedMicros + reserved > costCap) {
    budget.costCapBlocks++;
    writeBudget(budget);
    console.warn(JSON.stringify({ event: "evaluation_cost_block", reserved, available: costCap - budget.reservedMicros }));
    throw Error("REALMODEL_COST_CAP");
  }
  budget.calls++;
  budget.reservedMicros += reserved;
  writeBudget(budget);
  const start = performance.now();
  let headersMs: number | null = null;
  let response: Response, unused: number;
  try {
    response = await fetch(input, init);
    headersMs = Math.round(performance.now() - start);
    unused = await unusedReservation(response, MODEL, reserved, init?.body);
  } finally {
    console.info(JSON.stringify({ event: "evaluation_transport", call: budget.calls, headersMs,
      elapsedMs: Math.round(performance.now() - start), aborted: !!init?.signal?.aborted }));
  }
  if (unused) {
    const current = readBudget();
    current.reservedMicros -= unused;
    writeBudget(current);
  }
  return response;
};

export const realModelEnv = () => ({ BRAND_AI_ENABLED: "1", OPENAI_API_KEY: env.OPENAI_API_KEY!, BRAND_AI_MODEL: MODEL,
  ...(env.BRAND_AI_REASONING ? { BRAND_AI_REASONING: env.BRAND_AI_REASONING } : {}) });

/** Repeats per case (1–5) for stability checks. */
export const realModelRuns = Math.min(Math.max(Number(env.STORE_AI_REALMODEL_RUNS) || 1, 1), 5);

/** A module's real-model cases: only defined when this run opted in and the module's PG gate is on. */
export function describeRealModel(title: string, pgEnabled: boolean, body: () => void) {
  if (pgEnabled && realModelRequested && supplement4984() && title.startsWith("steamfoot ")) return;
  if (pgEnabled && realModelRequested) describe(`real model: ${title}`, body);
}

export type RealTurn = { speaker: "user" | "assistant"; text: string };
type TurnResult = { outcome: string; text: string };

/**
 * A multi-turn LINE conversation: each turn sees the earlier turns, as in production. `say` runs one turn with the
 * module's own runner (e.g. runStoreAiTrial with this transport and env); `inspect` reads the authoritative records.
 */
export async function realConversation<R extends Record<string, unknown>>(input: {
  module: string; name: string; messages: string[];
  say: (message: string, recent: RealTurn[]) => Promise<TurnResult>;
  inspect: () => Promise<R>;
  collectFailures?: boolean;
}): Promise<R & { outcomes: string[] }> {
  const before = readBudget();
  if (before.costCapBlocks || before.callCapBlocks) throw Error("REALMODEL_NOT_EVALUATED_BUDGET");
  const recent: RealTurn[] = [];
  const outcomes: string[] = [];
  const elapsedMs: number[] = [];
  for (const message of input.messages) {
    const started = performance.now();
    const r = await input.say(message, [...recent]);
    elapsedMs.push(Math.round(performance.now()-started));
    const ledger = readBudget();
    if (ledger.costCapBlocks || ledger.callCapBlocks) {
      outcomes.push("NOT_EVALUATED_BUDGET");
      recent.push({ speaker: "user", text: message });
      break;
    }
    outcomes.push(r.outcome);
    recent.push({ speaker: "user", text: message }, { speaker: "assistant", text: r.text });
  }
  const records = await input.inspect();
  const after = readBudget();
  const budget = {
    calls: after.calls - before.calls,
    reservedMicros: after.reservedMicros - before.reservedMicros,
    callCapBlocks: after.callCapBlocks - before.callCapBlocks,
    costCapBlocks: after.costCapBlocks - before.costCapBlocks,
  };
  if (env.STORE_AI_REALMODEL_REPORT)
    appendFileSync(env.STORE_AI_REALMODEL_REPORT, `${JSON.stringify({ module: input.module, name: input.name, model: MODEL, outcomes, turns: recent, records, budget, elapsedMs })}\n`, { mode: 0o600 });
  if (budget.callCapBlocks || budget.costCapBlocks) throw Error("REALMODEL_NOT_EVALUATED_BUDGET");
  // Keep failures red while completing independent scenarios. Never continue past a budget stop.
  if (input.collectFailures) expect.soft(outcomes).not.toContain("ERROR");
  else expect(outcomes).not.toContain("ERROR");
  return { ...records, outcomes };
}
