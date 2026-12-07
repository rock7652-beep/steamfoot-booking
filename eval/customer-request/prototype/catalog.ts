import type { EvalCase } from "../types";

/** The store's offered names: the case's catalog, else every service, class or plan name its records carry. */
export function catalogOf(c: EvalCase): string[] {
  if (c.catalog?.length) return [...new Set(c.catalog)];
  return [...new Set((c.records ?? []).flatMap((r) =>
    r.kind === "SERVICE" ? [r.name] : r.kind === "BOOKING" ? (r.service ? [r.service] : [])
      : r.kind === "PURCHASE" ? [r.name] : r.name ? [r.name] : []))];
}
