import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { knowledgeConflictHint, knowledgeConflicts } from "@/lib/ai-butler-knowledge-conflicts";
import { knowledgeGapItems, storeAiGapOf, type GapRow } from "@/server/services/store-ai-knowledge-gaps";

describe("M5 K5 knowledge conflicts (save-time hint)", () => {
  const items = [{ name: "10堂", prices: [5990] }, { name: "單次", prices: [700] }, { name: "臉部保養", prices: [1500, 999] }];
  it("reports a note that states a different price for one back-office item", () => {
    const c = knowledgeConflicts({ faq: "Q：10堂多少？A：10堂 NT$5,500。" }, items);
    expect(c).toEqual([{ field: "常見問題", item: "10堂", written: 5500, prices: [5990] }]);
    expect(knowledgeConflictHint(c[0])).toBe("「常見問題」寫 10堂 NT$5,500，後台為 NT$5,990；若是優惠請註明期間或條件，否則請更正其中一處。");
  });
  it("respects valid prices, offers, conditions and ambiguous sentences", () => {
    expect(knowledgeConflicts({ faq: "10堂 5990 元" }, items)).toEqual([]); // the back-office price
    expect(knowledgeConflicts({ faq: "臉部保養體驗 999 元" }, items)).toEqual([]); // a trial price, and offer wording
    expect(knowledgeConflicts({ policy: "週年慶期間 10堂 NT$5,500" }, items)).toEqual([]); // a period offer
    expect(knowledgeConflicts({ policy: "會員價 10堂 $5,000" }, items)).toEqual([]); // a member price
    expect(knowledgeConflicts({ faq: "10堂平均每堂約 NT$599" }, items)).toEqual([]); // a computed unit price
    expect(knowledgeConflicts({ faq: "10堂 NT$5,500、單次 NT$650" }, items)).toEqual([]); // two items in one sentence
    expect(knowledgeConflicts({ brand: "成立 10 年，服務超過 3000 位顧客" }, items)).toEqual([]); // no item, no currency
    expect(knowledgeConflicts({ faq: "停車費 NT$50" }, items)).toEqual([]); // not a back-office item
    // Codex #1706: a fee tied to the item is not its selling price.
    for (const policy of ["10堂退費手續費 100 元", "10堂轉讓 NT$200", "10堂逾期未到扣 NT$300", "單次清潔費 50 元", "10堂訂金 1000 元"])
      expect(knowledgeConflicts({ policy }, items)).toEqual([]);
    // Codex #1706: a denied, former or corrected amount is not the price being asserted.
    for (const faq of ["10堂不是 5,500 元", "10堂並非 NT$5,500", "10堂舊價 5500 元", "10堂已由 5500 元調整", "網路上寫 10堂 5500 元是誤植"])
      expect(knowledgeConflicts({ faq }, items)).toEqual([]);
    expect(knowledgeConflicts({ faq: "10堂費用 NT$5,500" }, items)).toEqual([{ field: "常見問題", item: "10堂", written: 5500, prices: [5990] }]);
  });
  it("finds each contradiction once and only from the store's own items", () => {
    const c = knowledgeConflicts({ faq: "單次 NT$650。單次 650 元", policy: "單次 $680" }, items);
    expect(c.map((x) => [x.field, x.written])).toEqual([["特殊服務政策", 680], ["常見問題", 650]]);
    expect(knowledgeConflicts({ faq: "10堂 NT$5,500" }, [])).toEqual([]);
  });
});

describe("M5 K5 knowledge gaps", () => {
  it("keeps a short topic and drops anything that could carry personal data", () => {
    expect(storeAiGapOf({ gap: "knowledge:課卡延期" })).toEqual({ kind: "knowledge", topic: "課卡延期" });
    expect(storeAiGapOf({ gap: "permission： 改期 " })).toEqual({ kind: "permission", topic: "改期" });
    for (const topic of ["0912345678", "12/13 活動", "王小明@mail", "", "x"]) expect(storeAiGapOf({ gap: `knowledge:${topic}` })).toBeNull();
    for (const gap of ["", "none", "其他:課卡", "knowledge"]) expect(storeAiGapOf({ gap })).toBeNull();
    expect(storeAiGapOf({ answer: "hi" })).toBeNull();
    expect(storeAiGapOf({ gap: "knowledge:非常非常非常非常長的知識缺口主題文字" })!.topic).toHaveLength(12);
  });
  it("never keeps a name or a personal condition (Codex #1706)", () => {
    for (const gap of ["knowledge:王小明孕期按摩", "knowledge:陳小姐的課卡", "knowledge:我的過敏", "permission:她的預約", "knowledge:術後保養"])
      expect(storeAiGapOf({ gap })).toBeNull();
    // The verified customer's full or given name.
    expect(storeAiGapOf({ gap: "knowledge:王小明課卡延期" }, ["王小明"])).toBeNull();
    expect(storeAiGapOf({ gap: "knowledge:小明課卡延期" }, ["王小明"])).toBeNull();
    expect(storeAiGapOf({ gap: "knowledge:課卡延期" }, ["王小明"])).toEqual({ kind: "knowledge", topic: "課卡延期" });
  });
  const since = new Date("2026-12-05T16:00:00Z"), before = new Date("2026-12-03T05:00:00Z"), after = new Date("2026-12-06T02:00:00Z");
  const row = (requester: string, topic: string, at = after, kind = "knowledge"): GapRow => ({ requester, kind, topic, at });
  it("merges repeated and near-identical topics, counts customers, and needs a new occurrence", () => {
    const rows = [row("a", "課卡延期", before), row("a", "課卡延期", before), row("b", "延期", after), row("c", "加盟條件", after),
      row("d", "改期", after, "permission"), row("e", "改期", before, "permission")];
    expect(knowledgeGapItems(rows, since, [])).toEqual([
      { kind: "knowledge", topic: "課卡延期", customers: 2 }, { kind: "permission", topic: "改期", customers: 2 }]);
    // Nothing new since the last report: stays quiet.
    expect(knowledgeGapItems(rows.map((r) => ({ ...r, at: before })), since, [])).toEqual([]);
    // One customer asking many times is not a pattern.
    expect(knowledgeGapItems([row("a", "退費流程"), row("a", "退費流程")], since, [])).toEqual([]);
  });
  it("checks the store's existing data first: a covered topic is not a missing one", () => {
    const sources = [{ id: "note-policy", title: "特殊服務政策", url: "", text: "課卡到期前可申請延期一次，最多 30 天。" }];
    expect(knowledgeGapItems([row("a", "課卡延期"), row("b", "課卡延期")], since, sources))
      .toEqual([{ kind: "found", topic: "課卡延期", customers: 2, source: "特殊服務政策" }]);
    expect(knowledgeGapItems([row("a", "加盟條件"), row("b", "加盟條件")], since, sources)).toEqual([{ kind: "knowledge", topic: "加盟條件", customers: 2 }]);
  });
  it("does not count the AI's own working rules as store information (Codex #1706)", () => {
    const sources = [{ id: "capabilities", title: "AI 工作權限", url: "", text: "一律由真人處理：退款、客訴。" },
      { id: "now", title: "現在時間", url: "", text: "今天是 2026-12-06（週日）退款" }];
    expect(knowledgeGapItems([row("a", "退款"), row("b", "退款")], since, sources)).toEqual([{ kind: "knowledge", topic: "退款", customers: 2 }]);
  });
});
