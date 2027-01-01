import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import scenarios from "../fixtures/public-location-cases.json";
import { realConversation, realModelRequested, type RealTurn } from "./store-ai-real-model";

const comparisonStoreRows = scenarios.map(({id,input:messages}) => {
  const payload = { id, module:"steamfoot" as const, channel:"LINE" as const, verified:false, messages };
  return {...payload, inputSha256:createHash("sha256").update(JSON.stringify(payload)).digest("hex")};
});
type StoreComparisonCase = typeof comparisonStoreRows[number];
type Fixture = {
  say: (text: string, recent: RealTurn[]) => Promise<{text: string; outcome: string}>;
  inspect: () => Promise<Record<string, unknown>>;
  // A seed-specific witness: inspect actual fixture records even on a free CI pass.
  verifySeed: () => Promise<void>;
  verifyCandidate?: () => Promise<void>;
};

export function registerLocationCases(
  modules: StoreComparisonCase["module"][],
  enabled: boolean,
  prepare: (row: StoreComparisonCase) => Promise<Fixture>,
) {
  const real = enabled && realModelRequested && process.env.STORE_AI_CORE_COMPARISON === "1";
  const dry = enabled && !realModelRequested;
  if (!real && !dry) return;
  for (const row of comparisonStoreRows.filter(x => modules.includes(x.module))) {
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
