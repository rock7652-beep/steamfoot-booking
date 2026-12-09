import { expect, it } from "vitest";
import { authorizeComparison, blankState, digest, reserveBatch, reserveFullReview, finishBatch, seal, unseal, stateFingerprint,
  type Campaign, type Ledger } from "../../scripts/qa/brand-ai-quality/shared-state";

function fixture() {
  const state = blankState();
  state.lastRun = "4212";
  const ids = Array.from({ length: 35 }, (_, n) => `CS-${n}`);
  const initialIds = ids.slice(0, 23);
  const ledger: Ledger = {
    calls: ids.flatMap((id, n) => [1, ...([0, 1, 2, 24].includes(n) ? [2] : [])]
      .map((attempt) => ({ id, attempt, day: "2026-11-29" }))),
    results: ids.map((id) => ({ id, state: "FINISHED", codes: [] })),
    haltReason: "HIGH_RISK_VALIDATION_STOP",
  };
  state.campaigns = {
    old: { calls: 13, micros: 78960, grantHash: "old", halt: "historic", ledger: {
      calls: Array.from({ length: 13 }, (_, n) => ({ id: `old-${n}`, attempt: 1, day: "2026-11-28" })), results: [] } },
    prior: { calls: 5, micros: 11280, grantHash: "prior", ledger: {
      calls: Array.from({ length: 5 }, (_, n) => ({ id: `prior-${n}`, attempt: 1, day: "2026-11-29" })), results: [] } },
    full: { calls: 70, micros: 78960, grantHash: "full-grant", halt: "historic", ledger },
  };
  state.days = { "2026-11-28": 13, "2026-11-29": 75 };
  state.batches.batch = { calls: 88, initial: 59, retest: 29, micros: 169200, budgetMicros: 1000000, halt: "historic" };
  const cipher = seal(state, "a".repeat(64), "test");
  const grant: Campaign = { id: "ab", batchId: "batch", phase: "initial", sha: "b".repeat(40), corpusHash: "c".repeat(64),
    model: "gpt-6-luna", maxCalls: 28, caseCount: 14, caseMicros: 2256, budgetMicros: 1000000,
    caseIds: Array.from({ length: 14 }, (_, n) => `AB-${n}`), comparison: { sourceRun: "4212", sourceCampaign: "full",
      sourceSha: "a".repeat(40), sourceCipherHash: digest(cipher), sourceLedgerHash: stateFingerprint(ledger),
      sourceGrantHash: "full-grant", initialIds } };
  return { state: unseal(cipher, "a".repeat(64), "test"), grant, cipherHash: digest(cipher) };
}
it("reuses only31 unissued call slots with history, halt and money intact, total at most85", () => {
  const { state, grant, cipherHash } = fixture();
  const before = structuredClone(state);
  const reconciled = authorizeComparison(state, grant, "4214", cipherHash);
  expect(state).toEqual(before);
  expect(reconciled.campaigns.full.ledger).toEqual(before.campaigns.full.ledger);
  expect(reconciled.campaigns.old).toEqual(before.campaigns.old);
  expect(reconciled.batches.batch).toMatchObject({ calls: 57, initial: 39, retest: 18, micros: 169200, halt: "historic" });
  const reserved = reserveBatch(reconciled, grant, "4214", "2026-11-29", 60000);
  expect(reserved.lease).toMatchObject({ calls: 28, micros: 31584 });
  expect(reserved.state.batches.batch).toMatchObject({ calls: 85, initial: 67, retest: 18, micros: 200784 });
  expect(reserved.state.days["2026-11-29"]).toBe(72);
  const final = finishBatch(reserved.state, grant, "4214", {
    calls: grant.caseIds!.map((id) => ({ id, attempt: 1, day: "2026-11-29" })),
    results: grant.caseIds!.map((id) => ({ id, state: "FINISHED", codes: [] })),
  });
  expect(final.batches.batch.calls).toBe(71);
  expect(final.batches.batch.halt).toBe("historic");
  expect(final.campaigns.full.ledger).toEqual(before.campaigns.full.ledger);
  expect(() => authorizeComparison(final, grant, "4215", cipherHash)).toThrow("MISMATCH");
  expect(() => reserveBatch(final, grant, "4215", "2026-11-29", 60000)).toThrow("RECEIPT");
});
it.each(["cipher", "ledger", "calls", "daily", "incomplete", "security", "run", "limit", "phase"])("rejects %s drift without mutation", (kind) => {
  const { state, grant, cipherHash } = fixture();
  if (kind === "ledger") state.campaigns.full.ledger!.results.pop();
  if (kind === "calls") state.batches.batch.calls--;
  if (kind === "daily") state.days["2026-11-29"]--;
  if (kind === "incomplete") state.campaigns.full.ledger!.results[0].state = "INCOMPLETE";
  if (kind === "security") state.campaigns.full.ledger!.results[0].codes = ["PRIVATE_DATA"];
  if (kind === "run") state.lastRun = "other";
  if (kind === "limit") grant.maxCalls = 30;
  if (kind === "phase") grant.phase = "retest";
  const before = structuredClone(state);
  expect(() => authorizeComparison(state, grant, "4214", kind === "cipher" ? "bad" : cipherHash)).toThrow("MISMATCH");
  expect(state).toEqual(before);
});
it("requires a new scoped receipt rather than bypassing the historical halt", () => {
  const { state, grant } = fixture();
  expect(() => reserveBatch(state, grant, "4214", "2026-11-29", 60000)).toThrow("RECEIPT");
});

it("extends the reconciled batch to 143 without resetting history or exceeding daily capacity", () => {
  const { state, grant, cipherHash } = fixture();
  const day = "2026-11-29";
  const ab = reserveBatch(authorizeComparison(state, grant, "4214", cipherHash), grant, "4214", day, 60000);
  const abLedger: Ledger = {
    calls: grant.caseIds!.flatMap((id, index) =>
      (index < 2 ? [1, 2] : [1]).map((attempt) => ({ id, day, attempt }))),
    results: grant.caseIds!.map((id) => ({ id, state: "FINISHED", codes: [] })),
  };
  const prior = finishBatch(ab.state, grant, "4214", abLedger);
  const review: Campaign = {
    ...grant, comparison: undefined, id: "final", sha: "d".repeat(40), maxCalls: 70, caseCount: 35,
    caseIds: Array.from({ length: 35 }, (_, index) => `review-${index}`),
    fullReview: { sourceRun: "4214", sourceCampaign: grant.id, sourceCipherHash: "bound",
      sourceGrantHash: digest(JSON.stringify(grant)), sourceLedgerHash: stateFingerprint(abLedger) },
  };
  expect(prior.batches.batch.calls).toBe(73);
  expect(prior.days[day]).toBe(60);
  const sameDay = reserveFullReview(prior, review, "4215", "bound", day, 700000);
  expect(sameDay.lease).toMatchObject({ calls: 40, caseCount: 35 });
  expect(sameDay.state.days[day]).toBe(100);
  const tomorrow = reserveFullReview(prior, review, "4215", "bound", "2026-11-30", 700000);
  expect(tomorrow.state.batches.batch).toMatchObject({ calls: 143, micros: 279744, halt: "historic" });
  expect(tomorrow.state.campaigns[grant.id]).toEqual(prior.campaigns[grant.id]);
  const settled = finishBatch(sameDay.state, review, "4215", {
    calls: review.caseIds!.map((id) => ({ id, day, attempt: 1 })),
    results: review.caseIds!.map((id) => ({ id, state: "FINISHED", codes: [] })),
  });
  expect(settled.batches.batch.calls).toBe(108);
  expect(settled.days[day]).toBe(95);
  expect(() => reserveFullReview(prior, review, "4215", "wrong", day, 700000)).toThrow("MISMATCH");
  expect(() => reserveFullReview(prior, review, "4215", "bound", day, 599999)).toThrow("CAPACITY");
  expect(() => reserveFullReview(settled, review, "4216", "bound", day, 700000)).toThrow("MISMATCH");
  expect(() => reserveBatch(prior, review, "4215", day, 700000)).toThrow("BOUND_CHECKPOINT");
});

it("releases only the 26 unissued reservations, preserves the halt and fees, and starts all 35 on the authorized day", () => {
  const { grant } = fixture();
  const before = blankState();
  const day = "2026-11-29";
  const halted = "INCOMPLETE_REQUIRES_RECONCILIATION";
  const ids = Array.from({ length: 35 }, (_, i) => `CS-${i + 6}`);
  const ledger: Ledger = {
    calls: ids.slice(0, 13).map((id) => ({ id, attempt: 1, day })),
    results: ids.slice(0, 13).map((id) => ({ id, state: "FINISHED", codes: [] })),
    haltReason: "MODEL_INFRASTRUCTURE_REQUIRES_REVIEW",
  };
  ledger.calls.push({ id: ids[12], attempt: 2, day });
  ledger.results[12].codes.push("RESPONSE_INVALID");
  before.campaigns.prior = { grantHash: "prior", calls: 73, micros: 200784, ledger: {
    calls: Array.from({ length: 73 }, (_, index) =>
      ({ id: `prior-${index}`, day: index < 13 ? "2026-11-28" : day, attempt: 1 })),
    results: [],
  } };
  before.campaigns.stopped = { grantHash: "tested", calls: 40, micros: 78960, ledger, halt: halted };
  before.batches[grant.batchId] = { budgetMicros: 1000000, calls: 113, micros: 279744,
    initial: 95, retest: 18, halt: halted };
  before.days = { "2026-11-28": 13, [day]: 100 };
  before.lastRun = "4222";
  const review: Campaign = { ...grant, comparison: undefined, id: "recovery", phase: "initial",
    maxCalls: 56, caseCount: 35, caseIds: ids, notBeforeDay: "2026-11-30",
    fullReview: { sourceRun: "4222", sourceCampaign: "stopped", sourceCipherHash: "pinned",
      sourceLedgerHash: stateFingerprint(ledger), sourceGrantHash: "tested", releaseUnusedCalls: 26 } };
  expect(() => reserveFullReview(before, review, "4223", "pinned", day, 700000)).toThrow();
  expect(() => reserveFullReview(before, review, "4223", "wrong", "2026-11-30", 700000)).toThrow();
  const sameDay: Campaign = { ...review, notBeforeDay: day,
    fullReview: { ...review.fullReview!, sameDayCallLimit: 130 } };
  const today = reserveFullReview(before, sameDay, "4223", "pinned", day, 700000);
  expect(today.lease?.calls).toBe(56);
  expect(today.state.days[day]).toBe(130);
  expect(today.state.batches[grant.batchId].calls).toBe(143);
  expect(() => reserveFullReview(before, sameDay, "4223", "pinned", "2026-11-30", 700000)).toThrow();
  const finishedLedger: Ledger = {
    calls: [...ids.map((id) => ({ id, attempt: 1, day })), { id: ids.at(-1)!, attempt: 2, day }],
    results: ids.map((id) => ({ id, state: "FINISHED", codes: [] })),
  };
  const finished = finishBatch(today.state, sameDay, "4223", finishedLedger);
  const recheck: Campaign = { ...sameDay, id: "same-day-recheck", maxCalls: 70,
    fullReview: { sourceRun: "4223", sourceCampaign: sameDay.id, sourceCipherHash: "completed",
      sourceLedgerHash: stateFingerprint(finishedLedger), sourceGrantHash: digest(JSON.stringify(sameDay)), sameDayCallLimit: 180 } };
  const approved = reserveFullReview(finished, recheck, "4224", "completed", day, 700000);
  expect(approved.lease).toMatchObject({ calls: 70, caseCount: 35 });
  expect(approved.state.days[day]).toBe(180);
  expect(approved.state.batches[grant.batchId]).toMatchObject({ calls: 193, micros: 437664, halt: halted });
  expect(approved.state.campaigns[sameDay.id]).toEqual(finished.campaigns[sameDay.id]);
  expect(approved.state.campaigns[recheck.id].ledger).toBeNull();
  expect(() => reserveFullReview(finished, recheck, "4224", "completed", "2026-11-30", 700000)).toThrow();
  expect(() => reserveFullReview(finished, recheck, "4224", "different-checkpoint", day, 700000)).toThrow();
  const next = reserveFullReview(before, review, "4223", "pinned", "2026-11-30", 700000);
  expect(next.lease).toMatchObject({ calls: 56, micros: 78960, caseCount: 35 });
  expect(next.state.fullReviewRelease).toMatchObject({ calls: 26, sourceRun: "4222" });
  expect(next.state.days).toEqual({ "2026-11-28": 13, [day]: 74, "2026-11-30": 56 });
  expect(next.state.campaigns.stopped).toEqual({ ...before.campaigns.stopped, calls: 14 });
  expect(next.state.batches[grant.batchId]).toMatchObject({ calls: 143, micros: 358704, halt: halted });
  expect(before.batches[grant.batchId].calls).toBe(113);
  expect(() => reserveFullReview(next.state, review, "4224", "pinned", "2026-11-30", 700000)).toThrow();
});
