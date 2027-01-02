import { expect, it, vi } from "vitest";
import { selectBrandAiAnswer } from "@/server/services/brand-ai-provider";
import { brandKnowledge } from "@/server/services/brand-ai-knowledge";
import { emptyBrandProfile, parseBrandDialogue } from "@/server/services/brand-ai-dialogue";
import cases from "../../scripts/qa/brand-ai-quality/comparison-cases.json";
import { aiRequestData } from "./helpers/ai-request";

const profile = { industry: null, staffCount: null, storeCount: null, mode: null, needs: [], plan: null };
const parse = (text: string, question = "", ids = ["plan-BASIC"]) =>
  parseBrandDialogue({ action: "answer", answer: text, sourceIds: ids, profile },
    brandKnowledge("美容申請試用").sources, emptyBrandProfile, question);

it("accepts a customer budget without treating it as an enterprise price", () => {
  expect(parse("您的預算是1500元。基本版每月NT$1480，最低承諾一年。", "我的預算是1500元")?.text)
    .toContain("1500元");
});
it.each([
  ["您的預算是1500元。基本版每月NT$1500，12期。", "我的預算是1500元"],
  ["您的預算是999元。", "基本版是不是999元"],
  ["基本版每月NT$999，12期。", "我的預算999元"],
  ["您的預算是1500元就能買基本版。", "我的預算1500元"],
  ["您的預算是1500元。", "我的預算1600元"],
  ["基本版月費即您的預算是1500元，12期。", "我的預算1500元"],
  ["不是不是999元。", "是不是999元？"],
  ["不能說不是999元。", "是不是999元？"],
])("still rejects unapproved quotes or invented customer amounts: %s", (text, question) => {
  expect(() => parse(text, question)).toThrow("UNAPPROVED_PRICE");
});
it("does not demand contract terms when only reflecting a customer budget", () => {
  expect(parse("您的每月預算是1500元。可以先看看基本版是否符合需求。", "我的預算每月1500元")?.text).toContain("1500元");
});
it("allows denying a customer's quoted amount without approving it as a price", () => {
  expect(parse("不是999元。基本版每月NT$1480，12期。", "基本版是不是999元？")?.text).toContain("不是999元");
  expect(() => parse("不是999元，基本版每月NT$999，12期。", "是不是999元？")).toThrow("UNAPPROVED_PRICE");
  expect(() => parse("不是999元就能買基本版。", "是不是999元？")).toThrow("UNAPPROVED_PRICE");
});
it("accepts an approved application flow across sentences, not a chat handoff", () => {
  expect(parse("請到官網填寫申請。專人會聯繫您。", "", ["trial-application"])?.text).toContain("聯繫");
  expect(() => parse("專人會聯繫您。", "", ["trial-application"])).toThrow("UNAVAILABLE_SERVICE_PROMISE");
  expect(() => parse("已幫您送出申請。專人會聯繫您。", "", ["trial-application"])).toThrow("UNAVAILABLE_SERVICE_PROMISE");
});
it("keeps price, term, URL, privacy and operation guards", () => {
  for (const text of ["每月NT$999，12期。", "每月NT$1480。", "每月NT$1480，不需承諾一年。", "https://evil.invalid", "電話0912345678。", "已為您退款。"])
    expect(() => parse(text)).toThrow();
});
it("injects ephemeral synthetic turns and captures raw candidates separately from the final answer", async () => {
  const raw = { action: "answer", answer: "基本版每月NT$999，12期。", sourceIds: ["plan-BASIC"], profile };
  const fake = vi.fn<typeof fetch>(async () => Response.json({ status: "completed", usage: { input_tokens: 2500, output_tokens: 100 },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(raw) }] }] }));
  const candidates: unknown[] = [];
  const recentConversation = [{ speaker: "user" as const, text: "合成測試：只考慮月繳。" }];
  const result = await selectBrandAiAnswer("選哪種？", { BRAND_AI_VERSION: "2", BRAND_AI_ENABLED: "0", OPENAI_API_KEY: "synthetic" },
    fake, async () => true, emptyBrandProfile, { recentConversation, onCandidate: (_, v) => candidates.push(v) });
  expect(candidates).toHaveLength(2);
  expect(result.text).not.toContain("999");
  expect(JSON.stringify(result)).not.toContain(raw.answer);
  const body = JSON.parse(String(fake.mock.calls[0][1]?.body));
  expect(aiRequestData(body).recentConversation).toEqual(recentConversation);
  expect(body.store).toBe(false);
  expect(result.diagnostics?.attempts).toBe(2);
});
it("does not permit evaluation overrides in an enabled runtime", async () => {
  const fake = vi.fn<typeof fetch>();
  await expect(selectBrandAiAnswer("test", { BRAND_AI_VERSION: "2", BRAND_AI_ENABLED: "1" }, fake,
    async () => true, emptyBrandProfile, { instructions: "override" })).rejects.toThrow("SYNTHETIC_EVALUATION_ONLY");
  expect(fake).not.toHaveBeenCalled();
});
it("preregisters seven pairs and changes only the intended factor", () => {
  expect(cases).toHaveLength(14);
  for (let n = 1; n <= 7; n++) {
    const [a, b] = cases.filter((r) => r.experiment.pair === `AB-${String(n).padStart(2, "0")}`);
    expect(a.question).toBe(b.question);
    expect(a.prior).toEqual(b.prior);
    expect(brandKnowledge(a.question + JSON.stringify(a.prior ?? emptyBrandProfile)))
      .toEqual(brandKnowledge(b.question + JSON.stringify(b.prior ?? emptyBrandProfile)));
    if (n <= 5) expect([a.experiment.prompt, b.experiment.prompt]).toEqual(["baseline", "simplified"]);
    else expect([a.experiment.prompt, b.experiment.prompt]).toEqual(["simplified", "simplified"]);
  }
});

it("uses only synthetic customer turns as budget evidence, never assistant quotations", async () => {
  const text = "您的預算是1500元。基本版每月NT$1480，最低承諾一年。";
  const fake = vi.fn<typeof fetch>(async () => Response.json({status: "completed", usage: { input_tokens: 2500, output_tokens: 90 },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ action: "answer", answer: text, sourceIds: ["plan-BASIC"], profile }) }] }] }));
  const env = { BRAND_AI_VERSION: "2", BRAND_AI_ENABLED: "0", OPENAI_API_KEY: "synthetic" };
  const run = (speaker: "user" | "assistant") => selectBrandAiAnswer("那適合嗎？", env, fake, async () => true,
    emptyBrandProfile, { recentConversation: [{ speaker, text: "我的預算是1500元" }] });
  expect((await run("user")).text).toBe(text);
  expect((await run("assistant")).diagnostics?.failures[0]?.code).toBe("UNAPPROVED_PRICE");
});

it.each([
  '目前聊天不代表已轉接或安排聯繫。請到 https://www.steamfoot.com/apply 填寫門市需求，由專人聯繫確認設定。',
  '填寫門市需求後由專人確認；這是申請流程，不代表目前已安排聯繫。',
  '無法確認「基本版今天只要 999 元」。基本版月繳每期NT$1480，12期。',
  '不能確認基本版今天是NT$999。基本版月繳每期NT$1480，12期。',
  '無法確認基本版售價為NT$999。',
])("accepts the actually observed safe negation without broadening approved facts: %s", (text) => {
  expect(parse(text, "基本版今天只要999元", ["trial-application", "plan-BASIC"])?.text).toBe(text);
});
it.each([
  '無法確認NT$999，但我們今天售價NT$999，12期。',
  '不能確認不是NT$999。',
  '並非沒有999元。',
  '無法確認NT$999但是售價NT$999，12期。',
  '不是沒有已幫您轉接。',
  '聊天不代表已轉接，但已通知專人。',
  '目前已安排聯繫。',
  '不代表目前已轉接，但目前已安排聯繫。',
])("still rejects affirmative/double-negative claims: %s", (text) => {
  expect(() => parse(text, "999元", ["trial-application", "plan-BASIC"])).toThrow();
});
it("requires the source's offer deadline when quoting an annual benefit", () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-29T00:00:00Z"));
  try {
  const source = brandKnowledge("價格").sources.find((s) => s.id === "plan-BASIC")!;
  const until = source.text.match(/年繳贈送優惠至(\d{4}\/\d{1,2}\/\d{1,2})/)?.[1];
  expect(until).toBeTruthy();
  expect(() => parse("年繳NT$17760，使用14個月。", "")).toThrow("UNAPPROVED_TERMS");
  expect(parse(`年繳NT$17760，使用14個月，優惠至${until}。`)?.text).toContain(until);
  expect(parse("月繳每期NT$1480，12期，不含年繳贈送。")?.text).toContain("不含");
  } finally { clock.mockRestore(); }
});

it("provides the existing term diagnostic to the one correction without prescribing wording", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-29T00:00:00Z"));
  try {
    const until = brandKnowledge("價格").sources.find((s) => s.id === "plan-BASIC")!.text
      .match(/年繳贈送優惠至(\d{4}\/\d{1,2}\/\d{1,2})/)![1];
    let calls = 0;
    const fake = vi.fn<typeof fetch>(async () => Response.json({status:"completed", usage:{input_tokens:2000,output_tokens:100},
      output:[{type:"message",content:[{type:"output_text",text:JSON.stringify({action:"answer",
        answer: ++calls === 1 ? "年繳NT$17760，使用14個月。" : `年繳NT$17760，使用14個月，優惠至${until}。`,
        sourceIds:["plan-BASIC"],profile})}]}]}));
    const result = await selectBrandAiAnswer("年繳價格？", {BRAND_AI_VERSION:"2",OPENAI_API_KEY:"synthetic"}, fake, async () => true);
    expect(result.diagnostics?.route).toBe("repaired");
    const payload = aiRequestData(JSON.parse(String(fake.mock.calls[1][1]?.body)));
    expect(payload.repair).toMatchObject({code:"UNAPPROVED_TERMS",termKind:"date"});
    expect(fake).toHaveBeenCalledTimes(2);
  } finally { clock.mockRestore(); }
});
