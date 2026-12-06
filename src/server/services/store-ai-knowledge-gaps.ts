import type { BrandKnowledge } from "./brand-ai-knowledge";

/**
 * M5 K5 知識缺口: what the store AI could not answer, as the model itself reports it (gap on its final output), kept
 * as a short topic code in the turn log (never the customer's message). The AI 數位店長日報 groups them, so the store
 * hears about a gap once it matters, with the existing place to fix it. No new page, setting or table.
 */
export type StoreAiGapKind = "knowledge" | "permission";
export type StoreAiGap = { kind: StoreAiGapKind; topic: string };

const TOPIC_MAX = 12;

/**
 * The model's gap report ("knowledge:topic" or "permission:topic"), cleaned to a short topic. A topic with digits, an address-like symbol or no letters is
 * dropped (a name, phone, date or amount must never reach the log); anything else than knowledge/permission is none.
 */
export function storeAiGapOf(output: unknown): StoreAiGap | null {
  const gap = output && typeof output === "object" ? (output as { gap?: unknown }).gap : null;
  const match = typeof gap === "string" ? /^\s*(knowledge|permission)\s*[:：]([\s\S]*)$/.exec(gap) : null;
  if (!match) return null;
  const kind = match[1] as StoreAiGapKind;
  const raw = match[2].normalize("NFKC").trim();
  if (!raw || /[\d@#$%＠＃＄]/u.test(raw)) return null;
  const clean = raw.replace(/[^\p{L}\s／/、]/gu, "").replace(/\s+/g, " ").trim().slice(0, TOPIC_MAX);
  return clean.length >= 2 ? { kind, topic: clean } : null;
}

const key = (topic: string) => topic.replace(/[\s／/、]/g, "").toLowerCase();
const bigrams = (text: string) => {
  const t = key(text), out = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
};
/** Two topics name the same gap: one contains the other, or they share most of their two-character pieces. */
function sameTopic(a: string, b: string) {
  const ka = key(a), kb = key(b);
  if (ka.includes(kb) || kb.includes(ka)) return true;
  const ga = bigrams(a), gb = bigrams(b);
  if (!ga.size || !gb.size) return false;
  const shared = [...ga].filter((g) => gb.has(g)).length;
  return shared / Math.min(ga.size, gb.size) >= 0.67;
}

/**
 * Sources that describe how the AI works, not store information that answers a customer (Codex #1706: 「AI 工作權限」
 * names 退款 as always handled by a person, which must not read as the store having a refund policy).
 */
const NOT_STORE_INFO = new Set(["now", "capabilities"]);

/** Where the store's existing data already covers a topic (at least two thirds of its two-character pieces in one source). */
function coveredBy(topic: string, sources: BrandKnowledge[]) {
  const grams = bigrams(topic);
  if (!grams.size) return null;
  let best: { title: string; score: number } | null = null;
  for (const s of sources) {
    if (NOT_STORE_INFO.has(s.id)) continue;
    const text = key(`${s.title}${s.text}`);
    const score = [...grams].filter((g) => text.includes(g)).length / grams.size;
    if (score >= 0.66 && (!best || score > best.score)) best = { title: s.title, score };
  }
  return best?.title ?? null;
}

export type GapRow = { requester: string | null; kind: string; topic: string; at: Date };
export type KnowledgeGapItem = { kind: StoreAiGapKind | "found"; topic: string; customers: number; source?: string };
/** A gap is shown once at least this many different customers met it within the window. */
export const GAP_MIN_CUSTOMERS = 2;
const GAP_SHOWN = 3;

/**
 * Groups the window's gap rows by topic (repeated and near-identical topics merged), and returns those that matter:
 * at least GAP_MIN_CUSTOMERS different customers, with a new occurrence since `since` (a gap already reported stays
 * quiet until customers ask again). A knowledge gap the store's existing data already covers is "found" (the AI did
 * not use what is there: nothing to fill in), with that data's title. Most customers first.
 */
export function knowledgeGapItems(rows: GapRow[], since: Date, sources: BrandKnowledge[]): KnowledgeGapItem[] {
  type Group = { kind: StoreAiGapKind; labels: Map<string, number>; who: Set<string>; latest: number };
  const groups: Group[] = [];
  for (const row of rows) {
    if (row.kind !== "knowledge" && row.kind !== "permission") continue;
    const kind = row.kind as StoreAiGapKind;
    let group = groups.find((g) => g.kind === kind && [...g.labels.keys()].some((label) => sameTopic(label, row.topic)));
    if (!group) groups.push(group = { kind, labels: new Map(), who: new Set(), latest: 0 });
    group.labels.set(row.topic, (group.labels.get(row.topic) ?? 0) + 1);
    // A turn without a requester (should not happen on LINE) counts as its own customer.
    group.who.add(row.requester ?? `turn:${row.at.getTime()}:${row.topic}`);
    group.latest = Math.max(group.latest, row.at.getTime());
  }
  return groups
    .filter((g) => g.who.size >= GAP_MIN_CUSTOMERS && g.latest >= since.getTime())
    .sort((a, b) => b.who.size - a.who.size || b.latest - a.latest)
    .slice(0, GAP_SHOWN)
    .map((g) => {
      // The most used wording; on a tie the more specific (longer) one.
      const topic = [...g.labels].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0][0];
      const source = g.kind === "knowledge" ? coveredBy(topic, sources) : null;
      return source ? { kind: "found" as const, topic, customers: g.who.size, source } : { kind: g.kind, topic, customers: g.who.size };
    });
}
