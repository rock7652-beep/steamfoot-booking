import { readFileSync } from "node:fs";

// Explicit, isolated supplement. No change to the default release or full-slot runs.
export function supplement4984(env = process.env) {
  if (env.GITHUB_REF !== "refs/heads/fix/brand-line-wait-20261215" ||
      env.GITHUB_EVENT_NAME !== "workflow_dispatch" || !env.GITHUB_EVENT_PATH) return false;
  const inputs = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")).inputs;
  return inputs?.campaign === "supplement-4984" && inputs.quality_mode === "release" &&
    String(inputs.store_full_only) !== "true";
}

export function remainingBrandCases<T extends { id: string; channel: string }>(cases: T[]) {
  const api = cases.filter(row => row.channel === "api");
  // The encrypted report for 4984 includes CS-06 through CS-27 plus 9 support cases.
  // The five LINE turns are appended together by runRelease.
  const ids = Array.from({length: 35}, (_, i) => "CS-" + String(i + 6).padStart(2, "0"));
  if (api.length !== ids.length || api.some((row, i) => row.id !== ids[i]))
    throw Error("SUPPLEMENT_CORPUS_CHANGED");
  return api.slice(22);
}
