// QA only. The frozen questions are review data; no reviewer rubric is ever sent to a model.
import { createHash } from "node:crypto";
type Module = "steamfoot" | "music" | "fitness" | "beauty";
type ManifestCase = { id: string; domain: string; cohort: string; reference?: string; input?: string[] };
type ExistingCase = { id: string; message: string };
export type StoreComparisonCase = {
  id: string; module: Module; channel: "LINE" | "MSGR"; verified: boolean; messages: string[];
  inputSha256: string;
};
const routes: Record<string, [Module, "LINE" | "MSGR", boolean]> = {
  S01: ["steamfoot", "LINE", false], S02: ["steamfoot", "LINE", false], S03: ["steamfoot", "LINE", false],
  S04: ["steamfoot", "LINE", true], S05: ["steamfoot", "LINE", false], S06: ["steamfoot", "LINE", false],
  S07: ["steamfoot", "LINE", true], S08: ["steamfoot", "LINE", true], S09: ["steamfoot", "LINE", true],
  S10: ["steamfoot", "LINE", false], S11: ["steamfoot", "LINE", true], S12: ["steamfoot", "LINE", false],
  S13: ["steamfoot", "LINE", false], S14: ["steamfoot", "LINE", false], S15: ["music", "LINE", true],
  S16: ["fitness", "LINE", true], S17: ["beauty", "LINE", true], S18: ["steamfoot", "MSGR", false],
  S19: ["steamfoot", "LINE", true], S20: ["steamfoot", "LINE", false],
};
export const PUBLIC_PARKING_QUESTION = "請問附近有哪些收費停車場？可以提供名稱、公布的費率跟公開資料來源嗎？";

export function comparisonStoreCases(manifest: {cases: ManifestCase[]}, corpus: ExistingCase[]): StoreComparisonCase[] {
  const rows = manifest.cases.filter(x => x.domain === "store");
  if (rows.length !== 20 || new Set(rows.map(x => x.id)).size !== 20) throw Error("COMPARISON_STORE_SCENARIOS_INVALID");
  return rows.map(row => {
    const route = routes[row.id];
    if (!route) throw Error("COMPARISON_STORE_ROUTE_INVALID");
    let messages: string[];
    if (row.cohort === "existing") {
      if (row.id === "S10" && row.reference === "real model: ai core unified public parking") messages = [PUBLIC_PARKING_QUESTION];
      else {
        const matches = corpus.filter(x => x.id === row.reference);
        if (matches.length !== 1 || !matches[0].message.trim()) throw Error("COMPARISON_STORE_REFERENCE_INVALID");
        messages = [matches[0].message];
      }
    } else if (row.cohort === "holdout" && row.input?.length && row.input.every(x => typeof x === "string" && x.trim())) {
      messages = [...row.input];
    } else throw Error("COMPARISON_STORE_HOLDOUT_INVALID");
    const [module, channel, verified] = route;
    const payload = { id: row.id, module, channel, verified, messages };
    return { ...payload, inputSha256: createHash("sha256").update(JSON.stringify(payload)).digest("hex") };
  });
}

/** The approved focused recheck: the cases #5194 did not pass, plus S07 worded as customers write. Three rounds each. */
export const FOCUS_ROUNDS = 3;
export const FOCUS_BRAND_IDS = ["B06", "B07", "B08", "B10"];
export const FOCUS_STORE_IDS = ["S01", "S07", "S07N", "S11", "S16", "S17", "S19"];
/** Two real turns: the first reply's own read, not a seeded one, must lead the second to read again. Not one of the fixed 20. */
export function naturalSlotFollowUp(): StoreComparisonCase {
  const payload = { id: "S07N", module: "steamfoot" as const, channel: "LINE" as const, verified: true,
    messages: ["明天晚上7點可以嗎", "那還有空位嗎？"] };
  return { ...payload, inputSha256: createHash("sha256").update(JSON.stringify(payload)).digest("hex") };
}
