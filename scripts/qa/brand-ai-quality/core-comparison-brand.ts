// Review-only adapter. Both isolated checkouts use the same QA files, but each
// imports its own brand provider and production services. Never pass review criteria
// to the provider. A journey resets at its first turn, not at every turn.
import { createHash } from "node:crypto";
import type { BrandProfile } from "../../../src/server/services/brand-ai-dialogue";

type CorpusCase = {
  id: string;
  question: string;
  channel: string;
  prior?: BrandProfile;
};
type ManifestCase = {
  id: string;
  domain: string;
  cohort: string;
  reference?: string;
  input?: string[];
};
export type ComparisonBrandRow = CorpusCase & {
  requiredForRelease: true;
  journey?: number;
};

export function comparisonBrandRows(manifest: { cases: ManifestCase[] }, corpus: CorpusCase[]) {
  const rows: ComparisonBrandRow[] = [];
  const scenarios = manifest.cases.filter(row => row.domain === "brand");
  if (scenarios.length !== 10 || new Set(scenarios.map(row => row.id)).size !== 10)
    throw Error("COMPARISON_BRAND_SCENARIOS_INVALID");
  for (const row of scenarios) {
    if (row.cohort === "existing") {
      const matches = corpus.filter(item => item.id === row.reference);
      if (matches.length !== 1 || matches[0].channel !== "api")
        throw Error("COMPARISON_BRAND_REFERENCE_INVALID");
      const { question, prior } = matches[0];
      rows.push({ id: row.id, question, channel: "api", ...(prior ? { prior } : {}), requiredForRelease: true });
    } else if (row.cohort === "holdout" && row.input?.length && row.input.every(q => typeof q === "string" && q.trim())) {
      if (row.input.length === 1) rows.push({ id: row.id, question: row.input[0], channel: "api", requiredForRelease: true });
      else row.input.forEach((question, journey) => rows.push({
        id: row.id + "/" + (journey + 1), question, channel: "line", journey, requiredForRelease: true,
      }));
    } else throw Error("COMPARISON_BRAND_HOLDOUT_INVALID");
  }
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw Error("COMPARISON_BRAND_ROWS_INVALID");
  return { rows, inputSha256: createHash("sha256").update(JSON.stringify(rows)).digest("hex") };
}

/** Only the named scenarios, asked again in full rounds; a journey keeps its turns together and restarts each round. */
export function focusedBrandRows(all: ComparisonBrandRow[], ids: readonly string[], rounds: number) {
  const scenario = (id: string) => id.split("/")[0];
  const picked = all.filter(row => ids.includes(scenario(row.id)));
  if (new Set(picked.map(row => scenario(row.id))).size !== ids.length) throw Error("FOCUS_BRAND_SCENARIOS_INVALID");
  const rows = Array.from({ length: rounds }, (_, i) => picked.map(row => ({ ...row, id: `${row.id}#${i + 1}` }))).flat();
  return { rows, inputSha256: createHash("sha256").update(JSON.stringify(rows)).digest("hex") };
}
