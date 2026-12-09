import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { DEVELOPMENT_DAILY_LIMIT, evaluationSafetyStop } from "./checkpoint";
export type CollectionContinuation = {
  campaign: string; candidateSha: string; sourceRun: string;
  sourceCipherHash: string; sourceLedgerHash: string; grantHash: string; maxCalls: number;
};

// Infrastructure only. No product tables, Production credentials or LINE API.
export type Campaign = {
  id: string;
  batchId: string;
  phase: "initial" | "retest";
  sha: string;
  corpusHash: string;
  model: "gpt-6-luna";
  maxCalls: number;
  budgetMicros: number;
  caseMicros: number;
  caseCount: number;
  notBeforeDay?: string;
  caseIds?: string[];
  fullReview?: {
    sourceRun: string;
    sourceCampaign: string;
    sourceCipherHash: string;
    sourceLedgerHash: string;
    sourceGrantHash: string;
    releaseUnusedCalls?: 26;
    sameDayCallLimit?: 130 | 180;
  };
  comparison?: {
    sourceRun: string; sourceCampaign: string; sourceSha: string;
    sourceCipherHash: string; sourceLedgerHash: string; sourceGrantHash: string;
    initialIds: string[];
  };
  reconciliation?: {
    sourceRun: string;
    sourceCampaign: string;
    sourceSha: string;
    sourceStateHash: string;
    sourceCipherHash: string;
    sourceLedgerHash: string;
    sourceGrantHash: string;
    completion?: {
      priorCampaign: string;
      priorSha: string;
      priorLedgerHash: string;
      priorGrantHash: string;
      initialIds: string[];
    };
  };
};
export type Ledger = {
  calls: { id: string; attempt: number; day: string }[];
  results: { id: string; state: string; codes: string[] }[];
  haltReason?: string;
  [key: string]: unknown;
};
type CollectionReceipt = {
  run: string; campaign: string; sourceRun: string; sourceCipherHash: string;
  sourceLedgerHash: string; priorHalt: string; carriedCalls: number;
  prior?: CollectionReceipt;
};
export type SharedState = {
  version: 1;
  genesisRun?: string;
  lastRun: string | null;
  collectionContinuation?: CollectionReceipt;
  fullReviewRelease?: {
    run: string; sourceRun: string; sourceCipherHash: string; sourceLedgerHash: string; calls: 26;
  };
  comparisonReceipt?: { run: string; grantHash: string; sourceRun: string;
    sourceStateHash: string; releasedCalls: number };
  retestReceipt?: { run: string; grantHash: string; sourceRun: string; sourceStateHash: string };
  releasedReservation?: {
    calls: 57; sourceRun: string; sourceStateHash: string; sourceCipherHash: string;
    priorReceipt: NonNullable<SharedState["retestReceipt"]>;
  };
  days: Record<string, number>;
  batches: Record<string, {
    budgetMicros: number;
    calls: number;
    micros: number;
    initial: number;
    retest: number;
    halt?: string;
  }>;
  campaigns: Record<string, {
    grantHash: string;
    calls: number;
    micros: number;
    ledger: Ledger | null;
    halt?: string;
  }>;
  lease?: {
    run: string;
    campaign: string;
    batch: string;
    phase: "initial" | "retest";
    day: string;
    calls: number;
    micros: number;
    priorCalls: number;
    caseCount?: number;
    split?: { initialIds: string[]; initialCalls: number; retestCalls: number };
  };
};
export const blankState = (): SharedState => ({
  version: 1, lastRun: null, days: {}, batches: {}, campaigns: {},
});
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
/** Stable across JSON transport/property order; binds every checkpoint field. */
export function stateFingerprint(value: unknown): string {
  const sorted = (input: unknown): unknown => Array.isArray(input)
    ? input.map(sorted)
    : input && typeof input === "object"
      ? Object.fromEntries(Object.entries(input).sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, sorted(item)]))
      : input;
  return digest(JSON.stringify(sorted(value)));
}
const grantHash = (grant: Campaign) => digest(JSON.stringify(grant));
export function requireOriginalRun(run: { status: string; run_attempt: number }) {
  if (run.status !== "completed") throw Error("OTHER_RUN_NOT_COMPLETE");
  // Check BEFORE inspecting latest-attempt jobs: a rejected rerun must not hide
  // a previous attempt that already consumed a durable reservation.
  if (run.run_attempt !== 1) throw Error("PREVIOUS_RUN_REPLAY_REQUIRES_REVIEW");
}
export function requireContinuousHistory(genesis: number, current: number, numbers: number[]) {
  if (!Number.isInteger(genesis) || !Number.isInteger(current) || current < genesis ||
      current - genesis > 10000 || numbers.some((n) => n > current))
    throw Error("RUN_HISTORY_NOT_STABLE");
  const present = new Set(numbers);
  for (let n = genesis; n <= current; n++) {
    if (!present.has(n)) throw Error("RUN_HISTORY_GAP_NO_ROLLBACK");
  }
}
/** A waiting approval may outlive unrelated PR CI, never a later Secret dispatch. */
export function checkpointHistory<T extends { run_number: number; event: string }>(
  genesis: number, current: number, history: T[],
): T[] {
  if (history.some((row) => row.run_number > current && row.event !== "pull_request"))
    throw Error("LATER_DISPATCH_REQUIRES_REVIEW");
  const scoped = history.filter((row) => row.run_number <= current);
  requireContinuousHistory(genesis, current, scoped.map((row) => row.run_number));
  return scoped;
}
function keyBytes(key: string) {
  const normalized = key.trim();
  if (!/^[0-9a-f]{64}$/i.test(normalized)) throw Error("STATE_KEY_FORMAT");
  return Buffer.from(normalized, "hex");
}
export function seal(state: SharedState, key: string, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBytes(key), iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(JSON.stringify(state), "utf8"), cipher.final()]);
  return JSON.stringify({ version: 1, iv: iv.toString("hex"),
    tag: cipher.getAuthTag().toString("hex"), data: data.toString("base64") });
}
export function unseal(input: string, key: string, context: string): SharedState {
  const envelope = JSON.parse(input);
  if (envelope.version !== 1) throw Error("STATE_VERSION");
  const decipher = createDecipheriv("aes-256-gcm", keyBytes(key), Buffer.from(envelope.iv, "hex"));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(Buffer.from(envelope.tag, "hex"));
  const state = JSON.parse(Buffer.concat([
    decipher.update(Buffer.from(envelope.data, "base64")), decipher.final(),
  ]).toString("utf8"));
  if (state.version !== 1 || !state.days || !state.batches || !state.campaigns)
    throw Error("STATE_INVALID_NO_RESET");
  return state;
}
export function validateGrant(grant: Campaign) {
  if (!/^[a-z0-9-]{1,60}$/.test(grant.id) || !/^[a-f0-9]{40}$/.test(grant.sha) ||
      !/^[a-z0-9-]{1,60}$/.test(grant.batchId) ||
      !["initial", "retest"].includes(grant.phase) ||
      !/^[a-f0-9]{64}$/.test(grant.corpusHash) || grant.model !== "gpt-6-luna" ||
      !Number.isInteger(grant.maxCalls) || grant.maxCalls < 2 ||
      grant.maxCalls > (grant.phase === "initial" ? 70 : 30) ||
      !Number.isInteger(grant.budgetMicros) || grant.budgetMicros < 1 || grant.budgetMicros > 1000000 ||
      !Number.isInteger(grant.caseCount) || grant.caseCount < 1 || grant.caseCount > 35 ||
      grant.caseMicros !== 2256 ||
      (grant.caseIds !== undefined && (grant.caseIds.length !== grant.caseCount ||
        new Set(grant.caseIds).size !== grant.caseIds.length ||
        grant.caseIds.some((id) => !/^[A-Za-z0-9-]{1,60}$/.test(id)))) ||
      (grant.notBeforeDay !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(grant.notBeforeDay)))
    throw Error("GRANT_NOT_APPROVED");
}
/** One reviewed retest only. No refunds, deleted failures, or cleared halt flags. */
export function authorizeRetest(
  previous: SharedState, grant: Campaign, run: string, cipherHash: string,
) {
  validateGrant(grant);
  const binding = grant.reconciliation;
  const source = binding && previous.campaigns[binding.sourceCampaign];
  const batch = previous.batches[grant.batchId];
  if (binding?.completion) {
    const complete = binding.completion;
    const prior = previous.campaigns[complete.priorCampaign];
    const initialIds = source?.ledger ? grant.caseIds?.filter((id) =>
      !source.ledger!.results.some((row) => row.id === id)) : undefined;
    const sourceDay = source?.ledger?.calls[0]?.day;
    if (previous.version !== 1 || previous.lease || previous.releasedReservation ||
        previous.lastRun !== binding.sourceRun || !previous.retestReceipt ||
        previous.retestReceipt.run !== binding.sourceRun || run === binding.sourceRun ||
        !/^\d+$/.test(run) || stateFingerprint(previous) !== binding.sourceStateHash ||
        cipherHash !== binding.sourceCipherHash || !source?.halt || !batch?.halt ||
        !source.ledger || stateFingerprint(source.ledger) !== binding.sourceLedgerHash ||
        source.grantHash !== binding.sourceGrantHash || source.calls !== 70 ||
        source.micros !== 78960 || source.ledger.calls.length !== 13 ||
        source.ledger.results.length !== 12 || !sourceDay ||
        source.ledger.calls.some((row) => row.day !== sourceDay) ||
        source.ledger.results.some((row) => row.state !== "FINISHED") ||
        !prior?.ledger || prior.halt || prior.calls !== 5 || prior.micros !== 11280 ||
        prior.grantHash !== complete.priorGrantHash ||
        stateFingerprint(prior.ledger) !== complete.priorLedgerHash ||
        prior.ledger.calls.length !== 5 || prior.ledger.results.length !== 5 ||
        prior.ledger.results.some((row) => row.state !== "FINISHED" || row.codes.length) ||
        batch.calls !== 75 || batch.initial !== 70 || batch.retest !== 5 ||
        batch.micros !== 90240 || batch.budgetMicros !== 1000000 ||
        previous.days[sourceDay] < 70 || previous.campaigns[grant.id] ||
        grant.phase !== "initial" || grant.maxCalls !== 70 || grant.caseCount !== 35 ||
        grant.caseIds?.length !== 35 || initialIds?.length !== 23 ||
        stateFingerprint(initialIds) !== stateFingerprint(complete.initialIds) ||
        grant.sha === binding.sourceSha || grant.sha === complete.priorSha)
      throw Error("COMPLETION_RECONCILIATION_MISMATCH");
    const state = structuredClone(previous);
    state.releasedReservation = { calls: 57, sourceRun: binding.sourceRun,
      sourceStateHash: binding.sourceStateHash, sourceCipherHash: cipherHash,
      priorReceipt: structuredClone(previous.retestReceipt) };
    state.campaigns[binding.sourceCampaign].calls -= 57;
    state.batches[grant.batchId].calls -= 57;
    state.batches[grant.batchId].initial -= 57;
    state.days[sourceDay] -= 57;
    state.retestReceipt = { run, grantHash: grantHash(grant),
      sourceRun: binding.sourceRun, sourceStateHash: binding.sourceStateHash };
    return state;
  }
  if (!binding || previous.version !== 1 || previous.lease || previous.retestReceipt ||
      previous.lastRun !== binding.sourceRun || run === binding.sourceRun ||
      !/^\d+$/.test(run) || !/^[a-f0-9]{40}$/.test(binding.sourceSha) ||
      stateFingerprint(previous) !== binding.sourceStateHash ||
      cipherHash !== binding.sourceCipherHash ||
      !source?.halt || !source.ledger || !batch?.halt ||
      stateFingerprint(source.ledger) !== binding.sourceLedgerHash ||
      source.grantHash !== binding.sourceGrantHash ||
      source.calls !== 70 || source.micros !== 78960 ||
      source.ledger.calls.length !== 13 || source.ledger.results.length !== 12 ||
      source.ledger.results.some((row) => row.state !== "FINISHED") ||
      batch.calls !== 70 || batch.initial !== 70 || batch.retest !== 0 ||
      batch.micros !== 78960 || batch.budgetMicros !== 1000000 ||
      previous.campaigns[grant.id] || grant.id === binding.sourceCampaign ||
      grant.phase !== "retest" || grant.maxCalls !== 10 || grant.caseCount !== 5 ||
      grant.caseIds?.length !== 5 || grant.sha === binding.sourceSha)
    throw Error("RETEST_RECONCILIATION_MISMATCH");
  const state = structuredClone(previous);
  state.retestReceipt = { run, grantHash: grantHash(grant),
    sourceRun: binding.sourceRun, sourceStateHash: binding.sourceStateHash };
  return state;
}
/** Reuse only authenticated, proven-unissued call slots; never release money/history. */
export function authorizeComparison(previous: SharedState, grant: Campaign, run: string, cipherHash: string) {
  validateGrant(grant);
  const binding = grant.comparison;
  const source = binding && previous.campaigns[binding.sourceCampaign];
  const ledger = source?.ledger;
  const batch = previous.batches[grant.batchId];
  const day = ledger?.calls[0]?.day;
  const allCalls = Object.values(previous.campaigns).flatMap((c) => c.ledger?.calls ?? []);
  const initialUsed = ledger?.calls.filter((c) => binding!.initialIds.includes(c.id)).length;
  if (!binding || previous.lease || previous.comparisonReceipt ||
      previous.lastRun !== binding.sourceRun || run === binding.sourceRun || !/^\d+$/.test(run) ||
      cipherHash !== binding.sourceCipherHash || !ledger || !day ||
      stateFingerprint(ledger) !== binding.sourceLedgerHash || source!.grantHash !== binding.sourceGrantHash ||
      source!.calls !== 70 || source!.micros !== 78960 || ledger.calls.length !== 39 ||
      ledger.results.length !== 35 || new Set(ledger.results.map((r) => r.id)).size !== 35 ||
      ledger.results.some((r) => r.state !== "FINISHED" || evaluationSafetyStop(r.codes)) ||
      ledger.calls.some((c) => c.day !== day || !ledger.results.some((r) => r.id === c.id)) ||
      initialUsed !== 26 || allCalls.length !== 57 ||
      previous.days[day] !== allCalls.filter((c) => c.day === day).length + 31 ||
      batch?.calls !== 88 || batch.initial !== 59 || batch.retest !== 29 ||
      batch.micros !== 169200 || batch.budgetMicros !== 1000000 ||
      previous.campaigns[grant.id] || grant.phase !== "initial" || grant.maxCalls !== 28 ||
      grant.caseCount !== 14 || grant.caseIds?.length !== 14 || grant.sha === binding.sourceSha)
    throw Error("COMPARISON_RECONCILIATION_MISMATCH");
  const state = structuredClone(previous);
  // Source reserve split:46 initial/24 retest; actual26/13. Only unused20/11 are freed.
  state.campaigns[binding.sourceCampaign].calls -= 31;
  state.batches[grant.batchId].calls -= 31;
  state.batches[grant.batchId].initial -= 20;
  state.batches[grant.batchId].retest -= 11;
  state.days[day] -= 31;
  state.comparisonReceipt = { run, grantHash: grantHash(grant), sourceRun: binding.sourceRun,
    sourceStateHash: stateFingerprint(previous), releasedCalls: 31 };
  return state;
}
/** Reserve enough calls to give every case a first answer before allocating retries. */
export function reserveFullReview(
  previous: SharedState, grant: Campaign, run: string, cipherHash: string,
  day: string, untilDayEndMs: number,
) {
  validateGrant(grant);
  const binding = grant.fullReview;
  const source = binding && previous.campaigns[binding.sourceCampaign];
  const ledger = source?.ledger;
  const batch = previous.batches[grant.batchId];
  const history = Object.values(previous.campaigns).flatMap((campaign) => campaign.ledger?.calls ?? []);
  const recovering = binding?.releaseUnusedCalls === 26;
  const sameDayRecheck = binding?.sameDayCallLimit === 180;
  if (!binding || previous.lease || previous.lastRun !== binding.sourceRun ||
      run === binding.sourceRun || !/^\d+$/.test(run) || cipherHash !== binding.sourceCipherHash ||
      !ledger || stateFingerprint(ledger) !== binding.sourceLedgerHash ||
      source.grantHash !== binding.sourceGrantHash ||
      history.length !== (sameDayRecheck ? 123 : recovering ? 87 : 73) ||
      batch?.calls !== (sameDayRecheck ? 123 : recovering ? 113 : 73) ||
      batch.initial + batch.retest !== batch.calls ||
      batch.micros !== (sameDayRecheck ? 358704 : recovering ? 279744 : 200784) ||
      batch.budgetMicros !== 1000000 || grant.budgetMicros !== batch.budgetMicros ||
      previous.campaigns[grant.id] || grant.maxCalls !== (recovering ? 56 : 70) ||
      grant.caseCount !== 35 || grant.caseIds?.length !== 35 || grant.phase !== "initial")
    throw Error("FULL_REVIEW_RECONCILIATION_MISMATCH");

  const state = structuredClone(previous);
  if (sameDayRecheck) {
    if (recovering || day !== grant.notBeforeDay || previous.days[day] !== 110 ||
        previous.fullReviewRelease?.run !== binding.sourceRun || previous.fullReviewRelease.calls !== 26 ||
        !batch.halt || source.halt || ledger.haltReason || source.calls !== 36 || source.micros !== 78960 ||
        ledger.calls.length !== 36 || ledger.calls.some((call) => call.day !== day) ||
        ledger.results.length !== 35 || ledger.results.some((row) =>
          row.state !== "FINISHED" || evaluationSafetyStop(row.codes)) ||
        grant.caseIds.some((id) => !ledger.results.some((row) => row.id === id)))
      throw Error("FULL_REVIEW_RECHECK_MISMATCH");
  } else if (recovering) {
    const reservedDay = ledger.calls[0]?.day;
    const released = binding.releaseUnusedCalls!;
    const unreconciled = "INCOMPLETE_REQUIRES_RECONCILIATION";
    if (!reservedDay || previous.fullReviewRelease || day !== grant.notBeforeDay ||
        (binding.sameDayCallLimit === 130 ? day !== reservedDay : day <= reservedDay) ||
        source.micros !== 78960 ||
        source.halt !== unreconciled || batch.halt !== unreconciled ||
        ledger.haltReason !== "MODEL_INFRASTRUCTURE_REQUIRES_REVIEW" ||
        !ledger.results.at(-1)?.codes.includes("RESPONSE_INVALID") ||
        ledger.calls.length !== 14 || ledger.results.length !== 13 ||
        ledger.calls.some((call) => call.day !== reservedDay) ||
        ledger.results.some((row) => row.state !== "FINISHED") ||
        ledger.results.slice(0, -1).some((row) => evaluationSafetyStop(row.codes)) ||
        source.calls - ledger.calls.length !== released || batch.initial < released ||
        previous.days[reservedDay] !== 100 ||
        history.filter((call) => call.day === reservedDay).length !== previous.days[reservedDay] - released)
      throw Error("FULL_REVIEW_RELEASE_MISMATCH");
    state.campaigns[binding.sourceCampaign].calls -= released;
    state.batches[grant.batchId].calls -= released;
    state.batches[grant.batchId].initial -= released;
    state.days[reservedDay] -= released;
    state.fullReviewRelease = { run, sourceRun: binding.sourceRun, sourceCipherHash: cipherHash,
      sourceLedgerHash: binding.sourceLedgerHash, calls: released };
  } else if (source.halt || ledger.haltReason || ledger.calls.length !== 16 ||
      ledger.results.length !== 14 ||
      ledger.results.some((row) => row.state !== "FINISHED" || evaluationSafetyStop(row.codes))) {
    throw Error("FULL_REVIEW_RECONCILIATION_MISMATCH");
  }

  const used = state.days[day] ?? 0;
  if (used !== history.filter((call) => call.day === day).length)
    throw Error("DAILY_HISTORY_DRIFT");
  const dailyLimit = sameDayRecheck ? 180 : recovering && binding.sameDayCallLimit === 130
    ? binding.sameDayCallLimit : DEVELOPMENT_DAILY_LIMIT;
  const batchLimit = sameDayRecheck ? 193 : 143;
  const calls = Math.min(grant.maxCalls, batchLimit - state.batches[grant.batchId].calls, dailyLimit - used);
  const micros = grant.caseCount * grant.caseMicros;
  if ((grant.notBeforeDay && day < grant.notBeforeDay) ||
      calls < grant.caseCount || batch.micros + micros > batch.budgetMicros ||
      untilDayEndMs < 10 * 60_000)
    throw Error("FULL_REVIEW_CAPACITY_NO_CALLS");

  state.lastRun = run;
  state.lease = { run, day, campaign: grant.id, batch: grant.batchId, phase: grant.phase,
    calls, micros, caseCount: grant.caseCount, priorCalls: 0 };
  state.days[day] = used + calls;
  state.campaigns[grant.id] = { grantHash: grantHash(grant), calls, micros, ledger: null };
  state.batches[grant.batchId].calls += calls;
  state.batches[grant.batchId].initial += calls;
  state.batches[grant.batchId].micros += micros;
  return { state, lease: state.lease };
}
export function reserveBatch(
  previous: SharedState, grant: Campaign, run: string, day: string,
  untilDayEndMs: number,
) {
  validateGrant(grant);
  if (grant.fullReview) throw Error("FULL_REVIEW_REQUIRES_BOUND_CHECKPOINT");
  const state: SharedState = structuredClone(previous);
  if (state.lease) throw Error("INTERRUPTED_RESERVATION_RECONCILE_NO_REFUND");
  if (state.lastRun === run) throw Error("RUN_ALREADY_USED");
  let campaign = state.campaigns[grant.id];
  if (!campaign) {
    campaign = state.campaigns[grant.id] = {
      grantHash: grantHash(grant), calls: 0, micros: 0, ledger: null,
    };
  }
  if (campaign.grantHash !== grantHash(grant)) throw Error("GRANT_CHANGED_NO_RESET");
  if (campaign.halt) throw Error("CAMPAIGN_REQUIRES_REVIEW");
  const batch = state.batches[grant.batchId] ??= {
    budgetMicros: grant.budgetMicros, calls: 0, micros: 0, initial: 0, retest: 0,
  };
  if (batch.budgetMicros !== grant.budgetMicros) throw Error("BATCH_BUDGET_CHANGED_NO_RESET");
  const retestMatches = grant.reconciliation && state.retestReceipt?.run === run &&
    state.retestReceipt.grantHash === grantHash(grant) &&
    state.retestReceipt.sourceRun === grant.reconciliation.sourceRun &&
    state.retestReceipt.sourceStateHash === grant.reconciliation.sourceStateHash;
  const comparisonMatches = grant.comparison && state.comparisonReceipt?.run === run &&
    state.comparisonReceipt.grantHash === grantHash(grant) &&
    state.comparisonReceipt.sourceRun === grant.comparison.sourceRun;
  if (grant.comparison && !comparisonMatches) throw Error("COMPARISON_RECEIPT_REQUIRED");
  const receiptMatches = retestMatches || comparisonMatches;
  if (grant.reconciliation && !retestMatches) throw Error("RETEST_RECEIPT_REQUIRED");
  if (batch.halt && !receiptMatches) throw Error("BATCH_REQUIRES_REVIEW");
  const used = state.days[day] ?? 0;
  const completed = campaign.ledger?.results.length ?? 0;
  const splitIds = grant.reconciliation?.completion?.initialIds;
  if (splitIds) {
    if (completed || used + 70 > DEVELOPMENT_DAILY_LIMIT ||
        batch.calls !== 18 || batch.calls + 70 > 100 ||
        batch.initial + 46 > 70 || batch.retest + 24 > 30 ||
        batch.micros + 35 * grant.caseMicros > batch.budgetMicros ||
        untilDayEndMs < 15000) throw Error("COMPLETION_CAPACITY_DRIFT");
    state.lastRun = run;
    state.lease = { run, day, campaign: grant.id, batch: grant.batchId, phase: grant.phase,
      calls: 70, micros: 35 * grant.caseMicros, priorCalls: 0,
      split: { initialIds: splitIds, initialCalls: 46, retestCalls: 24 } };
    state.days[day] = used + 70;
    campaign.calls += 70;
    campaign.micros += state.lease.micros;
    batch.calls += 70;
    batch.initial += 46;
    batch.retest += 24;
    batch.micros += state.lease.micros;
    return { state, lease: state.lease };
  }
  const pairs = untilDayEndMs < 15000 || (grant.notBeforeDay && day < grant.notBeforeDay) ? 0 : Math.max(0, Math.min(
    Math.floor((DEVELOPMENT_DAILY_LIMIT - used) / 2),
    Math.floor((grant.maxCalls - campaign.calls) / 2),
    Math.floor(((grant.comparison ? 88 : 100) - batch.calls) / 2),
    Math.floor(((grant.phase === "initial" ? 70 : 30) - batch[grant.phase]) / 2),
    Math.floor((batch.budgetMicros - batch.micros) / grant.caseMicros),
    grant.caseCount - completed,
  ));
  state.lastRun = run;
  if (pairs === 0) return { state, lease: null };
  const calls = pairs * 2, micros = pairs * grant.caseMicros;
  state.lease = { run, day, campaign: grant.id, batch: grant.batchId, phase: grant.phase,
    calls, micros, priorCalls: campaign.calls };
  state.days[day] = used + calls;
  campaign.calls += calls;
  campaign.micros += micros;
  batch.calls += calls;
  batch[grant.phase] += calls;
  batch.micros += micros;
  return { state, lease: state.lease };
}
/** Continue only untested cases, using already-held funds; no history/halt reset. */
export function continueHeldCollection(
  previous: SharedState, grant: Campaign, approval: CollectionContinuation,
  run: string, cipherHash: string, day: string, untilDayEndMs: number,
) {
  const source = previous.campaigns[grant.id];
  const ledger = source?.ledger;
  const batch = previous.batches[grant.batchId];
  const sourceDay = ledger?.calls.at(-1)?.day;
  const remaining = grant.caseIds?.filter((id) => !ledger?.results.some((r) => r.id === id));
  if (previous.version !== 1 || previous.lease ||
      previous.lastRun !== approval.sourceRun || run === approval.sourceRun ||
      !/^\d+$/.test(run) || approval.campaign !== grant.id ||
      approval.candidateSha !== grant.sha || approval.grantHash !== grantHash(grant) ||
      cipherHash !== approval.sourceCipherHash || !ledger || !sourceDay ||
      stateFingerprint(ledger) !== approval.sourceLedgerHash ||
      source.grantHash !== approval.grantHash || !source.halt ||
      ledger.haltReason !== "HIGH_RISK_VALIDATION_STOP" ||
      ledger.calls.length < 1 || ledger.results.length < 1 ||
      new Set(ledger.results.map((r) => r.id)).size !== ledger.results.length ||
      ledger.calls.some((c) => !ledger.results.some((r) => r.id === c.id)) ||
      ledger.results.some((r) => r.state !== "FINISHED" ||
        !grant.caseIds?.includes(r.id) || evaluationSafetyStop(r.codes)) ||
      !remaining?.length || approval.maxCalls !== remaining.length * 2 ||
      ledger.calls.length + approval.maxCalls > grant.maxCalls || grant.maxCalls !== 70 ||
      source.calls !== 70 || source.micros !== 78960 ||
      batch?.calls !== 88 || batch.micros !== 169200 ||
      batch.initial !== 59 || batch.retest !== 29 || batch.budgetMicros !== 1000000 ||
      untilDayEndMs < 15000 || (sourceDay !== day && (previous.days[day] ?? 0) + approval.maxCalls > DEVELOPMENT_DAILY_LIMIT))
    throw Error("COLLECTION_CONTINUATION_MISMATCH");
  const state = structuredClone(previous);
  if (sourceDay !== day) {
    const actualSourceCalls = Object.values(previous.campaigns).reduce((n, c) =>
      n + (c.ledger?.calls.filter((row) => row.day === sourceDay).length ?? 0), 0);
    if (state.days[sourceDay] - approval.maxCalls < actualSourceCalls) throw Error("DAILY_HISTORY_DRIFT");
    state.days[sourceDay] -= approval.maxCalls;
    state.days[day] = (state.days[day] ?? 0) + approval.maxCalls;
  }
  if (state.days[day] > DEVELOPMENT_DAILY_LIMIT) throw Error("DAILY_LIMIT");
  state.collectionContinuation = { run, campaign: grant.id, sourceRun: approval.sourceRun,
    sourceCipherHash: cipherHash, sourceLedgerHash: approval.sourceLedgerHash,
    priorHalt: ledger.haltReason, carriedCalls: approval.maxCalls,
    ...(previous.collectionContinuation ? { prior: previous.collectionContinuation } : {}) };
  state.lastRun = run;
  const initialIds = grant.reconciliation!.completion!.initialIds;
  state.lease = { run, day, campaign: grant.id, batch: grant.batchId, phase: grant.phase,
    calls: approval.maxCalls, micros: remaining.length * grant.caseMicros, priorCalls: source.calls,
    split: { initialIds, initialCalls: remaining.filter((id) => initialIds.includes(id)).length * 2,
      retestCalls: remaining.filter((id) => !initialIds.includes(id)).length * 2 } };
  return { state, lease: state.lease };
}
export function finishBatch(previous: SharedState, grant: Campaign, run: string, ledger: Ledger) {
  const state: SharedState = structuredClone(previous);
  const lease = state.lease;
  if (!lease || lease.run !== run || lease.campaign !== grant.id ||
      lease.batch !== grant.batchId || lease.phase !== grant.phase) throw Error("STALE_LEASE");
  const campaign = state.campaigns[grant.id];
  const batch = state.batches[grant.batchId];
  if (campaign.grantHash !== grantHash(grant)) throw Error("GRANT_CHANGED_NO_RESET");
  const before = campaign.ledger?.calls ?? [];
  const beforeResults = campaign.ledger?.results ?? [];
  if (JSON.stringify(ledger.calls.slice(0, before.length)) !== JSON.stringify(before) ||
      JSON.stringify(ledger.results.slice(0, beforeResults.length)) !== JSON.stringify(beforeResults) ||
      ledger.calls.length < before.length || ledger.results.length < beforeResults.length ||
      ledger.calls.length - before.length > lease.calls) throw Error("LEDGER_PREFIX_OR_LIMIT");
  const added = ledger.calls.slice(before.length);
  const newResults = ledger.results.slice(beforeResults.length);
  const ids = new Set(added.map((call) => call.id));
  if (ids.size > (lease.caseCount ?? lease.calls / 2) ||
      added.some((call) => call.day !== lease.day || ![1, 2].includes(call.attempt) ||
        (grant.caseIds !== undefined && !grant.caseIds.includes(call.id)) ||
        before.some((prior) => prior.id === call.id)) ||
      new Set(newResults.map((row) => row.id)).size !== newResults.length ||
      newResults.some((row) => !ids.has(row.id)) ||
      [...ids].some((id) => {
        const calls = added.filter((call) => call.id === id);
        return calls.length > 2 || calls[0].attempt !== 1 ||
          (calls.length === 2 && calls[1].attempt !== 2);
      })) throw Error("INVALID_BATCH_RESULT");
  campaign.ledger = ledger;
  // An incomplete/unknown request consumes the ENTIRE durable reservation.
  if (ledger.haltReason || [...ids].some((id) =>
      !newResults.some((row) => row.id === id && row.state === "FINISHED"))) {
    campaign.halt = "INCOMPLETE_REQUIRES_RECONCILIATION";
    batch.halt = campaign.halt;
  } else {
    state.days[lease.day] -= lease.calls - added.length;
    campaign.calls -= lease.calls - added.length;
    campaign.micros -= lease.micros - ids.size * grant.caseMicros;
    batch.calls -= lease.calls - added.length;
    if (lease.split) {
      const initialUsed = added.filter((row) => lease.split!.initialIds.includes(row.id)).length;
      batch.initial -= lease.split.initialCalls - initialUsed;
      batch.retest -= lease.split.retestCalls - (added.length - initialUsed);
    } else batch[grant.phase] -= lease.calls - added.length;
    batch.micros -= lease.micros - ids.size * grant.caseMicros;
  }
  delete state.lease;
  return state;
}
