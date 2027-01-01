import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { RESIDENT_LONG_KNOWLEDGE_BYTES, splitStoreKnowledge } from "@/server/services/store-ai-knowledge-tool";

const src = (id: string, chars: number) => ({ id, title: id, url: "", text: "長".repeat(chars) });
const core = [src("now", 50), src("hours", 300), src("plans", 2000), src("capabilities", 200)];

it("keeps a typical store's knowledge resident: nothing changes", () => {
  const sources = [...core, src("trial-faq", 400), src("announcements", 500)];
  const out = splitStoreKnowledge(sources);
  expect(out.sources).toBe(sources);
  expect(out.tools).toEqual([]);
});

it("moves the largest long sources behind a read-only tool and lists them in an index", async () => {
  // 4,000-character intro (12,000 bytes) + announcements: over the resident budget.
  const sources = [...core, src("store-intro", 4000), src("trial-faq", 400), src("announcements", 800), src("note-faq", 100)];
  const out = splitStoreKnowledge(sources);
  expect(out.deferredIds).toEqual(["store-intro"]);
  const ids = out.sources.map((s) => s.id);
  expect(ids).not.toContain("store-intro");
  expect(ids).toEqual(expect.arrayContaining(["now", "hours", "plans", "capabilities", "trial-faq", "announcements", "note-faq", "knowledge-index"]));
  const resident = out.sources.filter((s) => ["trial-faq", "announcements", "note-faq"].includes(s.id)).reduce((n, s) => n + Buffer.byteLength(s.text), 0);
  expect(resident).toBeLessThanOrEqual(RESIDENT_LONG_KNOWLEDGE_BYTES);
  expect(out.sources.find((s) => s.id === "knowledge-index")!.text).toContain("store-intro");
  // Core facts are never deferred, however large.
  expect(splitStoreKnowledge([src("plans", 9000), src("trial-faq", 100)]).tools).toEqual([]);

  const [tool] = out.tools;
  expect(tool).toMatchObject({ name: "get_store_knowledge", sourceId: "tool-store-knowledge" });
  const got = JSON.parse((await tool.run({ topics: ["store-intro"] })).text);
  expect(got).toEqual([{ id: "store-intro", title: "store-intro", text: "長".repeat(4000) }]);
  // Only deferred topics can be read; nothing else is reachable through the tool.
  expect(JSON.parse((await tool.run({ topics: ["plans"] })).text)).toEqual({ error: "UNKNOWN_TOPIC" });
});

it("a batched read of every deferred topic at its cap fits the tool's result limit (Codex P2)", async () => {
  const { steamfootTrialFaq } = await import("@/lib/steamfoot-trial-faq");
  const { AI_BUTLER_KNOWLEDGE_FIELDS, AI_BUTLER_KNOWLEDGE_MAX } = await import("@/lib/ai-butler-settings");
  const faq = steamfootTrialFaq({ storeLabel: "門市", where: "首次體驗預約頁" }).map((i) => `問：${i.question}\n答：${i.answer}`).join("\n");
  const sources = [...core, src("store-intro", 4000), src("announcements", 3000), { id: "trial-faq", title: "首次體驗常見問題（官網）", url: "", text: faq },
    ...AI_BUTLER_KNOWLEDGE_FIELDS.map((f) => src(`note-${f.key}`, AI_BUTLER_KNOWLEDGE_MAX)), src("customer-care-notices", 600)];
  const out = splitStoreKnowledge(sources);
  const [tool] = out.tools;
  const text = (await tool.run({ topics: out.deferredIds })).text;
  expect(JSON.parse(text).map((t: { id: string }) => t.id).sort()).toEqual([...out.deferredIds].sort());
  expect(text.length).toBeLessThanOrEqual(tool.maxResultChars!);
  expect(tool.referenceOnly).toBe(true);
  expect(tool.maxCallsPerTurn).toBe(out.deferredIds.length); // each topic can be read on its own
});

it("uses only this turn's scoped background when fixed replies reserve the resident budget", async () => {
  const notice = src("customer-care-notices", 600);
  const out = splitStoreKnowledge([...core, src("trial-faq", 700), notice], 2000);
  expect(out.deferredIds).toContain("trial-faq");
  expect(out.sources.find((s) => s.id === notice.id)).toEqual(notice);
  const deferred = splitStoreKnowledge([...core, notice], 0);
  expect(JSON.parse((await deferred.tools[0].run({ topics: [notice.id] })).text)).toEqual([{ id: notice.id, title: notice.title, text: notice.text }]);
  expect(JSON.parse((await deferred.tools[0].run({ topics: ["other-customer"] })).text)).toEqual({ error: "UNKNOWN_TOPIC" });
});

it("keeps approved correction notes resident ahead of background while preserving the existing byte budget", async () => {
  const correction = { id: "note-transport", title: "交通與停車", url: "", text: "門市核准的停車說明".repeat(30) };
  const background = src("store-intro", 800);
  const out = splitStoreKnowledge([...core, correction, background], 1000);
  expect(out.sources).toContain(correction);
  expect(out.deferredIds).toContain("store-intro");
  expect(out.sources.find(s => s.id === "note-transport")?.text).toBe(correction.text);
  const changed = { ...correction, text: "已更正的交通資訊" };
  expect(splitStoreKnowledge([...core, changed, background], 1000).sources).toContain(changed);
  expect(splitStoreKnowledge([...core, correction], 0).deferredIds).toContain("note-transport");
});

it("isolates approved notes across stores, edits and deletion, including deferred reads", async () => {
  const note = (text: string) => ({id:"note-transport", title:"交通", url:"", text});
  const read = async (text: string) => {
    const {tools} = splitStoreKnowledge([note(text)], 0);
    return JSON.parse((await tools[0].run({topics:["note-transport"]})).text);
  };
  const [first, other] = await Promise.all([read("甲店舊版"), read("乙店說明")]);
  expect(first).toEqual([{id:"note-transport",title:"交通",text:"甲店舊版"}]);
  expect(other[0].text).toBe("乙店說明");
  expect(await read("甲店新版")).toEqual([{id:"note-transport",title:"交通",text:"甲店新版"}]);
  expect(splitStoreKnowledge([note("甲店新版")]).sources).toEqual([note("甲店新版")]);
  expect(splitStoreKnowledge([],0)).toEqual({sources:[], tools:[], deferredIds:[]});
});
