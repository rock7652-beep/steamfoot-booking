// Shared real-model acceptance for store AI work (蒸足, 運動舞蹈, 音樂, 美業): the same isolated PostgreSQL seeds, tools
// and record checks as each module's scripted *.pg.test.ts, with the real model instead of a scripted transport.
//
// Registered only when opted in (STORE_AI_REALMODEL_TESTS=1, the module's PG gate and an OPENAI_API_KEY injected by
// the protected evaluation Environment), so normal CI and Automated QA carry no pending cases. Every case title starts
// with "real model:" so one `vitest -t "real model"` run picks up every module's cases.
//
// Guards, checked before every model request: a call cap and a cost cap from the release evaluation's worst-case
// price per call. The verdict is read from the store's records (never from the reply wording); the conversation goes
// to a JSONL report that the workflow seals to the reviewer's key, as the release evaluation does.
import { appendFileSync } from "node:fs";
import { describe, expect } from "vitest";
import { worstCaseMicrosPerCall } from "../../../scripts/qa/brand-ai-quality/release-run";

const env = process.env;
export const realModelRequested = env.STORE_AI_REALMODEL_TESTS === "1" && !!env.OPENAI_API_KEY;

const MODEL = env.BRAND_AI_MODEL || "gpt-6-luna";
const REASONING = env.BRAND_AI_REASONING || "low";
const callCap = (() => {
  const calls = Math.min(Number(env.STORE_AI_REALMODEL_MAX_CALLS) || 60, 120);
  const maxUsd = Number(env.STORE_AI_REALMODEL_MAX_USD) || 1;
  return Math.max(0, Math.min(calls, Math.floor((maxUsd * 1_000_000) / worstCaseMicrosPerCall(MODEL, REASONING))));
})();
let calls = 0;

/** The real transport behind the caps (shared by every module in one run). */
export const realModelTransport: typeof fetch = async (input, init) => {
  if (++calls > callCap) throw Error("REALMODEL_CALL_CAP");
  return fetch(input, init);
};

export const realModelEnv = () => ({ BRAND_AI_ENABLED: "1", OPENAI_API_KEY: env.OPENAI_API_KEY!, BRAND_AI_MODEL: MODEL,
  ...(env.BRAND_AI_REASONING ? { BRAND_AI_REASONING: env.BRAND_AI_REASONING } : {}) });

/** Repeats per case (1–5) for stability checks. */
export const realModelRuns = Math.min(Math.max(Number(env.STORE_AI_REALMODEL_RUNS) || 1, 1), 5);

/** A module's real-model cases: only defined when this run opted in and the module's PG gate is on. */
export function describeRealModel(title: string, pgEnabled: boolean, body: () => void) {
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
}): Promise<R & { outcomes: string[] }> {
  const recent: RealTurn[] = [];
  const outcomes: string[] = [];
  for (const message of input.messages) {
    const r = await input.say(message, [...recent]);
    outcomes.push(r.outcome);
    recent.push({ speaker: "user", text: message }, { speaker: "assistant", text: r.text });
  }
  const records = await input.inspect();
  if (env.STORE_AI_REALMODEL_REPORT)
    appendFileSync(env.STORE_AI_REALMODEL_REPORT, `${JSON.stringify({ module: input.module, name: input.name, model: MODEL, outcomes, turns: recent, records })}\n`, { mode: 0o600 });
  expect(outcomes).not.toContain("ERROR");
  return { ...records, outcomes };
}
