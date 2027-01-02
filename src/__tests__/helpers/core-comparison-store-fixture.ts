import { expect, it } from "vitest";
import manifest from "../../../scripts/qa/brand-ai-quality/core-comparison-cases.json";
import corpus from "../fixtures/store-service-cases.json";
import { comparisonStoreCases, FOCUS_STORE_IDS, naturalSlotFollowUp, wordingCases, type StoreComparisonCase } from "../../../scripts/qa/brand-ai-quality/core-comparison-store";
import { realConversation, realModelRequested, type RealTurn } from "./store-ai-real-model";

export const comparisonStoreRows = comparisonStoreCases(manifest, corpus);
type Fixture = {
  say: (text: string, recent: RealTurn[]) => Promise<{text: string; outcome: string}>;
  inspect: () => Promise<Record<string, unknown>>;
  // A seed-specific witness: inspect actual fixture records even on a free CI pass.
  verifySeed: () => Promise<void>;
  verifyCandidate?: () => Promise<void>;
};

export function registerComparisonStore(
  modules: StoreComparisonCase["module"][],
  enabled: boolean,
  prepare: (row: StoreComparisonCase) => Promise<Fixture>,
) {
  const real = enabled && realModelRequested && process.env.STORE_AI_CORE_COMPARISON === "1";
  const dry = enabled && !realModelRequested && process.env.STORE_AI_CORE_COMPARISON_DRY === "1";
  if (!real && !dry) return;
  // The fixed 20 stay the release set; the extra wording runs as a free seed check, and in a focused recheck that names it.
  const focus = real && process.env.INTEGRATED_FOCUS === "true";
  const extended = [...comparisonStoreRows, naturalSlotFollowUp(), ...wordingCases()];
  const rows = focus ? extended.filter(x => FOCUS_STORE_IDS.includes(x.id)) : dry ? extended : comparisonStoreRows;
  for (const row of rows.filter(x => modules.includes(x.module))) {
    it(`${real ? "real model: core comparison" : "core comparison seed"} ${row.id}`, async () => {
      const fixture = await prepare(row);
      await fixture.verifySeed();
      if (dry) return; // no simulated response is graded as a real answer.
      const before = await fixture.inspect();
      const result = await realConversation({
        module: row.module, name: row.id, messages: row.messages, collectFailures: true,
        say: fixture.say,
        inspect: async () => ({
          channel: row.channel, verified: row.verified, inputSha256: row.inputSha256,
          ...(row.id === "S11" ? { manualReviewRequired: true } : {}),
          before, after: await fixture.inspect(),
        }),
      });
      expect.soft(result.outcomes).toHaveLength(row.messages.length);
      if(process.env.CORE_COMPARISON_ARM==="candidate") await fixture.verifyCandidate?.();
      // Responses (including waits) and authority records are reviewed individually.
      // No word-matching substitute for human review, no release on a cap stop.
    }, 180_000);
  }
}
