import "server-only";
import type { AiDialogueTool } from "./brand-ai-provider";
import type { BrandKnowledge } from "./brand-ai-knowledge";

/**
 * Long store knowledge loaded on demand (AI Core Framework §4). Core facts (time, hours, plans and prices,
 * booking rules, entries, permissions) always stay resident. Long sources stay resident too while they fit
 * the resident budget, so a typical store is unchanged; beyond it, the largest move behind a read-only tool and
 * a short index tells the model what exists.
 */
const ON_DEMAND_IDS = new Set(["store-intro", "trial-faq", "announcements", "customer-care-notices"]);
const isOnDemand = (id: string) => ON_DEMAND_IDS.has(id) || id.startsWith("note-");
export const RESIDENT_LONG_KNOWLEDGE_BYTES = 4_000;
export const STORE_KNOWLEDGE_TOOL = "get_store_knowledge";
const bytes = (s: BrandKnowledge) => Buffer.byteLength(s.text, "utf8");
const hint = (text: string) => { const line = text.replace(/\s+/g, " ").trim(); return line.length > 40 ? `${line.slice(0, 40)}…` : line; };

export function splitStoreKnowledge(sources: BrandKnowledge[], budget = RESIDENT_LONG_KNOWLEDGE_BYTES) {
  // Prefer approved store notes over background copy; still never exceed the existing resident budget.
  // Oversized notes remain accessible through the same scoped tool. No prompt or additional knowledge store.
  const long = sources.filter((s) => isOnDemand(s.id)).sort((a, b) =>
    Number(a.id.startsWith("note-")) - Number(b.id.startsWith("note-")) || bytes(b) - bytes(a));
  let residentBytes = long.reduce((sum, s) => sum + bytes(s), 0);
  const deferred: BrandKnowledge[] = [];
  for (const s of long) {
    if (residentBytes <= budget) break;
    deferred.push(s);
    residentBytes -= bytes(s);
  }
  if (!deferred.length) return { sources, tools: [] as AiDialogueTool[], deferredIds: [] as string[] };
  const moved = new Set(deferred.map((s) => s.id));
  const index: BrandKnowledge = { id: "knowledge-index", title: "可查詢的門市資料", url: "",
    text: `以下資料未直接列出；回答相關問題前先用 ${STORE_KNOWLEDGE_TOOL} 取得內容：\n` +
      deferred.map((s) => `- ${s.id}：${s.title}（${hint(s.text)}）`).join("\n") };
  const tool: AiDialogueTool = {
    name: STORE_KNOWLEDGE_TOOL,
    description: "取得「可查詢的門市資料」列出的主題內容（服務介紹、體驗常見問題、門市公告等）；回答這些主題前先取得，可一次取多項。",
    parameters: { type: "object", additionalProperties: false, required: ["topics"],
      properties: { topics: { type: "array", minItems: 1, maxItems: deferred.length, items: { type: "string", enum: deferred.map((s) => s.id) } } } },
    sourceId: "tool-store-knowledge",
    // Every deferred topic at its cap fits (intro 4,000 + announcements 3,000 + notes 5×1,000 + FAQ + JSON), so a
    // batched read never drops a topic; the budget check still compacts it when a turn would not fit (Codex P2).
    maxResultChars: 16_000,
    referenceOnly: true,
    // Topics may be read separately (sequentially or in parallel): one read per deferred topic (Codex P2).
    maxCallsPerTurn: deferred.length,
    run: async (args) => {
      const topics = (args as { topics?: unknown })?.topics;
      const wanted = Array.isArray(topics) ? deferred.filter((s) => topics.includes(s.id)) : [];
      return { text: JSON.stringify(wanted.length ? wanted.map((s) => ({ id: s.id, title: s.title, text: s.text })) : { error: "UNKNOWN_TOPIC" }) };
    },
  };
  return { sources: [...sources.filter((s) => !moved.has(s.id)), index], tools: [tool], deferredIds: [...moved] };
}
