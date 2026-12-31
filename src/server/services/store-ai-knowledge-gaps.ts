import { createHash } from "node:crypto";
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
 * Wording about a person rather than a general topic (Codex #1706): a form of address or pronoun, or a health or personal
 * condition. Such a topic is not kept at all (a missed gap is better than personal data in the log).
 */
const PERSONAL = /先生|小姐|太太|女士|媽媽|爸爸|阿姨|老公|老婆|小孩|兒子|女兒|本人|我|你|妳|他|她|孕|病|症|癌|藥|手術|術後|過敏|受傷|傷口|疼|痛|血|糖尿|心臟|憂鬱|焦慮|失眠|障礙|身心|懷|產後|月經|生理|體重|皮膚炎|疤/u;

/**
 * The model's gap report ("knowledge:topic" or "permission:topic"), cleaned to a short topic. A topic with digits, an address-like symbol, no letters,
 * personal wording, or a name the conversation knows (the verified customer's) is dropped: a name, phone, date, amount or personal condition must
 * never reach the log. Anything else than knowledge/permission is none.
 */
export function storeAiGapOf(output: unknown, names: (string | null | undefined)[] = []): StoreAiGap | null {
  const gap = output && typeof output === "object" ? (output as { gap?: unknown }).gap : null;
  const match = typeof gap === "string" ? /^\s*(knowledge|permission)\s*[:：]([\s\S]*)$/.exec(gap) : null;
  if (!match) return null;
  const kind = match[1] as StoreAiGapKind;
  const raw = match[2].normalize("NFKC").trim();
  if (!raw || /[\d@#$%＠＃＄]/u.test(raw) || PERSONAL.test(raw)) return null;
  // The full name, and the given name of a three- or four-character Chinese name (王小明 → 小明).
  for (const name of names) {
    const n = name?.normalize("NFKC").replace(/\s+/g, "") ?? "";
    if ((n.length >= 2 && raw.includes(n)) || (/^\p{Script=Han}{3,4}$/u.test(n) && raw.includes(n.slice(-2)))) return null;
  }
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
  let best: { id: string; title: string; score: number } | null = null;
  for (const s of sources) {
    if (NOT_STORE_INFO.has(s.id)) continue;
    const text = key(`${s.title}${s.text}`);
    const score = [...grams].filter((g) => text.includes(g)).length / grams.size;
    if (score >= 0.66 && (!best || score > best.score)) best = { id: s.id, title: s.title, score };
  }
  return best;
}

/** Hash only the authoritative, store-approved notes used in this turn. No conversation, draft or source text is logged. */
export function knowledgeNoteRevisions(sources: BrandKnowledge[]): Record<string, string> {
  return Object.fromEntries(sources.filter(s => s.id.startsWith("note-")).map(s =>
    [s.id, createHash("sha256").update(s.text).digest("hex")]));
}
/** Record only a validated citation of an exact approved note version, not all notes that were offered. */
export function knowledgeNoteUse(sources: BrandKnowledge[], cited: string[], calls: {name: string; text: string}[]): Record<string, string> {
  const ids = new Set(cited);
  const revisions = knowledgeNoteRevisions(sources);
  // A deferred batch may contain several topics. Only an unambiguous, exact note receipt proves which version was cited.
  if (ids.has("tool-store-knowledge")) {
    const loaded = new Map<string, string>();
    for (const call of calls.filter(c => c.name === "get_store_knowledge")) {
      try {
        const entries = JSON.parse(call.text);
        if (Array.isArray(entries)) for (const item of entries) {
          if (typeof item?.id === "string" && typeof item.text === "string") loaded.set(item.id, item.text);
        }
      } catch { /* An unreadable receipt proves nothing. */ }
    }
    if (loaded.size === 1) {
      const [id, text] = [...loaded][0];
      if (sources.some(s => s.id === id && s.text === text)) ids.add(id);
    }
  }
  if (ids.has("tool-public-location")) {
    const reads = calls.filter(c => c.name === "get_public_location");
    if (reads.length === 1) try {
      const receipt = JSON.parse(reads[0].text);
      if (receipt.status === "approved_note" && sources.some(s => s.id === "note-transport" && s.text === receipt.text)) ids.add("note-transport");
    } catch { /* Public evidence is never an approved note. */ }
  }
  return Object.fromEntries(Object.entries(revisions).filter(([id]) => ids.has(id)));
}
export type GapRow = { requester: string | null; kind: string; topic: string; at: Date; noteRevisions?: unknown };
export type KnowledgeGapItem = { kind: StoreAiGapKind | "found" | "updated"; topic: string; customers: number; source?: string; adopted?: number; includesMessenger?: true };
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
  type Group = { kind: StoreAiGapKind; labels: Map<string, number>; who: Set<string>; latest: number; rows: GapRow[] };
  const groups: Group[] = [];
  for (const row of rows) {
    if ((row.kind !== "knowledge" && row.kind !== "permission") || !row.requester) continue;
    const kind = row.kind as StoreAiGapKind;
    let group = groups.find((g) => g.kind === kind && [...g.labels.keys()].some((label) => sameTopic(label, row.topic)));
    if (!group) groups.push(group = { kind, labels: new Map(), who: new Set(), latest: 0, rows: [] });
    group.labels.set(row.topic, (group.labels.get(row.topic) ?? 0) + 1);
    // A missing requester cannot prove a different customer. No inferred identities.
    group.who.add(row.requester);
    group.rows.push(row);
    group.latest = Math.max(group.latest, row.at.getTime());
  }
  const revisions = knowledgeNoteRevisions(sources);
  const versionMap = (value: unknown): Record<string, unknown> | null =>
    value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  return groups
    .map((g) => {
      const topic = [...g.labels].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0][0];
      const source = g.kind === "knowledge" ? coveredBy(topic, sources) : null;
      const revision = source && revisions[source.id];
      const changed = (row: GapRow) => !!(source && revision && versionMap(row.noteRevisions) &&
        versionMap(row.noteRevisions)![source.id] !== revision);
      const updated = g.rows.every(changed);
      // The same channel contact later received a reply citing the current, changed note.
      // Never infer that a different person, a draft or mere tool access resolved the gap.
      const adopted = new Set(rows.filter(use => use.kind === "adopted" && use.requester && source && revision &&
        use.topic === source.id && use.at.getTime() >= since.getTime() &&
        versionMap(use.noteRevisions)?.[source.id] === revision &&
        g.rows.some(gap => gap.requester === use.requester && changed(gap) && gap.at.getTime() < use.at.getTime()))
        .map(use => use.requester)).size;
      const includesMessenger = g.rows.some(row => row.requester?.startsWith("MSGR:")) ? { includesMessenger: true as const } : {};
      const item: KnowledgeGapItem = source ? {
        ...includesMessenger, kind: updated ? "updated" : "found", topic, customers: g.who.size, source: source.title,
        ...(adopted ? {adopted} : {}),
      } : { ...includesMessenger, kind: g.kind, topic, customers: g.who.size };
      return {g, item, adopted};
    })
    .filter(({g, adopted}) => adopted > 0 || (g.who.size >= GAP_MIN_CUSTOMERS && g.latest >= since.getTime()))
    .sort((a, b) => Number(b.adopted > 0) - Number(a.adopted > 0) || b.g.who.size - a.g.who.size || b.g.latest - a.g.latest)
    .slice(0, GAP_SHOWN)
    .map(({item}) => item);
}
