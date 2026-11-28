import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  authorizeRetest, blankState, reserveBatch, finishBatch, digest,
  stateFingerprint, seal, unseal, type Campaign, type Ledger,
} from "../../scripts/qa/brand-ai-quality/shared-state";

const original: Campaign = {
  id: "initial", batchId: "batch", phase: "initial", sha: "a".repeat(40),
  corpusHash: "b".repeat(64), model: "gpt-6-luna", maxCalls: 70,
  budgetMicros: 1000000, caseMicros: 2256, caseCount: 35,
};
const ids = ["CS-17", "CS-08", "CS-07", "CS-40", "CS-22"];
function fixture() {
  const start = blankState(); start.genesisRun = start.lastRun = "1";
  const reserved = reserveBatch(start, original, "2", "2026-11-28", 60000);
  const ledger: Ledger = {
    calls: Array.from({ length: 12 }, (_, n) => ({ id: `CS-${n}`, attempt: 1, day: "2026-11-28" })),
    results: Array.from({ length: 12 }, (_, n) => ({ id: `CS-${n}`, state: "FINISHED", codes: [] })),
    haltReason: "HIGH_RISK_VALIDATION_STOP",
  };
  ledger.calls.push({ ...ledger.calls[11], attempt: 2 });
  ledger.results[11].codes.push("UNAPPROVED_TERMS");
  const state = finishBatch(reserved.state, original, "2", ledger);
  const cipher = seal(state, "a".repeat(64), "fixture");
  const grant: Campaign = {
    ...original, id: "retest", phase: "retest", sha: "c".repeat(40),
    maxCalls: 10, caseCount: 5, caseIds: ids,
    reconciliation: {
      sourceRun: "2", sourceCampaign: original.id, sourceSha: original.sha,
      sourceStateHash: stateFingerprint(state), sourceCipherHash: digest(cipher),
      sourceLedgerHash: stateFingerprint(ledger), sourceGrantHash: digest(JSON.stringify(original)),
    },
  };
  return { state: unseal(cipher, "a".repeat(64), "fixture"), grant, hash: digest(cipher) };
}
it("authenticates the whole encrypted checkpoint before adding a single-run receipt", () => {
  const { state, grant, hash } = fixture();
  const before = JSON.stringify(state);
  const ack = authorizeRetest(state, grant, "3", hash);
  expect(JSON.stringify(state)).toBe(before);
  expect(ack.campaigns).toEqual(state.campaigns);
  expect(ack.batches).toEqual(state.batches);
  expect(ack.days).toEqual(state.days);
  const reserved = reserveBatch(ack, grant, "3", "2026-11-28", 60000);
  expect(reserved.lease).toMatchObject({ calls: 10, micros: 11280 });
  expect(reserved.state.batches.batch).toMatchObject({ calls: 80, micros: 90240, initial: 70, retest: 10 });
  expect(reserved.state.campaigns.initial).toEqual(state.campaigns.initial);
  expect(reserved.state.batches.batch.halt).toBe(state.batches.batch.halt);
  const ledger: Ledger = {
    calls: ids.flatMap((id) => [1, 2].map((attempt) => ({ id, attempt, day: "2026-11-28" }))),
    results: ids.map((id) => ({ id, state: "FINISHED", codes: [] })),
  };
  const done = finishBatch(reserved.state, grant, "3", ledger);
  expect(done.batches.batch).toMatchObject({ calls: 80, micros: 90240 });
  expect(done.campaigns.initial).toEqual(state.campaigns.initial);
  expect(() => reserveBatch(done, grant, "4", "2026-11-29", 60000)).toThrow("RECEIPT");
  expect(() => authorizeRetest(done, grant, "4", hash)).toThrow("MISMATCH");
});
it.each(["hash", "state", "day", "run", "sha", "ledger", "grant"])("rejects %s drift atomically", (kind) => {
  const { state, grant, hash } = fixture();
  if (kind === "state") state.batches.batch.calls--;
  if (kind === "day") state.days["2026-11-28"]--;
  if (kind === "run") state.lastRun = "other";
  if (kind === "sha") grant.reconciliation!.sourceSha = "invalid";
  if (kind === "ledger") state.campaigns.initial.ledger!.calls.pop();
  if (kind === "grant") state.campaigns.initial.grantHash = "wrong";
  const before = JSON.stringify(state);
  expect(() => authorizeRetest(state, grant, "3", kind === "hash" ? "wrong" : hash)).toThrow("MISMATCH");
  expect(JSON.stringify(state)).toBe(before);
});
it("rejects stale/reused receipts, changed candidate, expanded calls and changed case IDs", () => {
  const { state, grant, hash } = fixture();
  expect(() => reserveBatch(state, grant, "3", "2026-11-29", 60000)).toThrow("RECEIPT");
  const ack = authorizeRetest(state, grant, "3", hash);
  expect(() => authorizeRetest(ack, grant, "3", hash)).toThrow("MISMATCH");
  expect(() => reserveBatch(ack, grant, "4", "2026-11-29", 60000)).toThrow("RECEIPT");
  for (const changed of [
    { ...grant, sha: "d".repeat(40) }, { ...grant, maxCalls: 12 },
    { ...grant, caseIds: ["CS-31", ...ids.slice(1)] },
  ]) expect(() => reserveBatch(ack, changed, "3", "2026-11-29", 60000)).toThrow("RECEIPT");
});
it("preserves full original and new reservations if the retest fails or crashes", () => {
  const { state, grant, hash } = fixture();
  const reserved = reserveBatch(authorizeRetest(state, grant, "3", hash), grant, "3", "2026-11-29", 60000);
  expect(() => reserveBatch(reserved.state, grant, "4", "2026-11-29", 60000)).toThrow("RECONCILE_NO_REFUND");
  const failed = finishBatch(reserved.state, grant, "3", {
    calls: [{ id: ids[0], attempt: 1, day: "2026-11-29" }],
    results: [{ id: ids[0], state: "FINISHED", codes: ["UNAPPROVED_TERMS"] }],
    haltReason: "HIGH_RISK_VALIDATION_STOP",
  });
  expect(failed.batches.batch).toMatchObject({ calls: 80, micros: 90240 });
  expect(failed.campaigns.initial.calls).toBe(70);
  expect(failed.campaigns.retest.halt).toBeTruthy();
});
it("the actual approved grant binds exactly five cases and the frozen product SHA", () => {
  const manifest = JSON.parse(readFileSync("scripts/qa/brand-ai-quality/campaigns.json", "utf8"));
  const grant = manifest.campaigns.find((g: Campaign) => g.id === "p0-1602-retest-1");
  expect(grant.caseIds).toEqual(ids);
  expect(grant.sha).toBe("5c7db7a08ab1281d1c3bcb21d79b9aa911670cf7");
  expect(grant).toMatchObject({ batchId: "p0-1602", phase: "retest", maxCalls: 10, caseCount: 5 });
  expect(grant.reconciliation.sourceRun).toBe("46157867019");
});
