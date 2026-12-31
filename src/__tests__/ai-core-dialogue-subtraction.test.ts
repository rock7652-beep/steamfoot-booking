import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { defaultAiButlerSettings } from "@/lib/ai-butler-settings";
import { AI_CUSTOMER_SERVICE_WAIT } from "@/server/services/ai-customer-service-framework";
import { parseStoreDialogue, storeDialogueDomain, storeDialogueInstructions } from "@/server/services/store-ai-dialogue";
import { BRAND_AI_DIALOGUE_INSTRUCTIONS, brandDialogueFormat, emptyBrandProfile, parseBrandDialogue } from "@/server/services/brand-ai-dialogue";

vi.mock("@/lib/db", () => ({ prisma: {} }));
// These tests verify dialogue policy and the actual store parser, not knowledge retrieval.
vi.mock("@/server/services/brand-ai-knowledge", () => ({
  installmentTotal: () => { throw Error("No pricing lookup in a prompt test"); },
  multiStoreEstimateRows: () => { throw Error("No pricing lookup in a prompt test"); },
}));

const sources = [{ id: "store", title: "門市", text: "測試店", url: "" }];
const settings = defaultAiButlerSettings();
const knowledge = { version: "fixture", sources };
const clarify = { action: "answer", answer: "請問您指的是哪一場活動呢？", sourceIds: [], gap: "" };
const wait = { action: "wait", answer: "", sourceIds: [], gap: "" };

describe("AI Core: language decisions are not tool permissions", () => {
  it.each(["LINE", "MSGR"] as const)("%s allows answer or wait even when tools were narrowed", channel => {
    for (const scope of ["unresolved", "interest"] as const) {
      const { domain } = storeDialogueDomain(knowledge, settings, "測試店", [], channel, false, false, scope);
      expect(domain.format(sources)).toMatchObject({ schema: { properties: { action: { enum: ["answer", "wait"] } } } });
      expect(domain.tools).toEqual([]);
      expect(parseStoreDialogue(clarify, sources, "兩位", false, true)).toMatchObject({ text: clarify.answer });
      expect(parseStoreDialogue(wait, sources, "收到，謝謝", false, true)).toEqual({ wait: true });
    }
  });

  it("does not give the isolated trial a silent-response path", () => {
    const { domain } = storeDialogueDomain(knowledge, settings, "測試店", [], "TRIAL");
    expect(domain.format(sources)).toMatchObject({ schema: { properties: { action: { enum: ["answer", "handoff"] } } } });
    expect(() => parseStoreDialogue(wait, sources, "收到", false, false)).toThrow("INVALID_TEXT");
  });

  it("does not allow false work claims or silence after confirmed changes", () => {
    expect(() => parseStoreDialogue({ ...clarify, answer: "已為您取消明天的預約。" }, sources, "兩位", false, true)).toThrow("OPERATION_CLAIM");
    expect(() => parseStoreDialogue({ ...clarify, answer: "已幫您轉給店長。" }, sources, "兩位", false, true)).toThrow("OPERATION_CLAIM");
    expect(() => parseStoreDialogue(wait, [...sources, {
      id: "tool-customer-request", title: "relay_customer_request", text: '{"requestRecorded":true}', url: "",
    }], "兩位", true, true)).toThrow("WAIT_AFTER_ACTION");
  });

  it("uses the same wait principle in brand, LINE and Messenger and preserves store operation constraints", () => {
    for (const instructions of [BRAND_AI_DIALOGUE_INSTRUCTIONS, ...(["LINE", "MSGR"] as const)
      .map(channel => storeDialogueInstructions(settings, "測試店", channel))]) {
      expect(instructions.split(AI_CUSTOMER_SERVICE_WAIT)).toHaveLength(2);
      expect(instructions).toContain("明確問題、需求、身體不適或安全疑慮照常處理");
      expect(instructions).toContain("缺原文影響回答時簡短釐清");
      expect(instructions).not.toContain("必須 action=wait");
    }
    expect(storeDialogueInstructions(settings, "測試店", "LINE")).toContain("婉拒邀約不等於取消預約");
    expect(storeDialogueInstructions(settings, "測試店", "TRIAL")).not.toContain(AI_CUSTOMER_SERVICE_WAIT);
  });
});

describe("AI Core: the server reads tool receipts, not text fragments", () => {
  const source = (title: string, text: string, id = "tool-customer-request") => ({ id, title, text, url: "" });
  const relayClaim = { ...clarify, answer: "已幫您把需求轉給店長。" };
  const recordClaim = { ...clarify, answer: "已為您記錄參加意願。" };

  it("accepts the same real receipt regardless of JSON formatting", () => {
    const pretty = source("relay_customer_request", JSON.stringify({ requestRecorded: true }, null, 2));
    expect(parseStoreDialogue(relayClaim, [...sources, pretty], "", true, true)).toMatchObject({ text: relayClaim.answer });
    expect(parseStoreDialogue(recordClaim, [...sources, pretty], "", true, true)).toMatchObject({ text: recordClaim.answer });
    expect(() => parseStoreDialogue(wait, [...sources, pretty], "", true, true)).toThrow("WAIT_AFTER_ACTION");
  });

  it.each([
    '{"requestRecorded":false,"previous":{"requestRecorded":true}}',
    '[{"requestRecorded":true}]',
    '{"requestRecorded":"true"}',
    'unreadable {"requestRecorded":true}',
  ])("does not mistake nested, malformed or non-boolean data for current success: %s", text => {
    const receipt = source("relay_customer_request", text);
    expect(() => parseStoreDialogue(relayClaim, [...sources, receipt], "", true, true)).toThrow("OPERATION_CLAIM");
    expect(() => parseStoreDialogue(recordClaim, [...sources, receipt], "", true, true)).toThrow("OPERATION_CLAIM");
  });

  it("distinguishes a real memory save from a nested preview or a non-tool source", () => {
    const claim = { ...clarify, answer: "已幫您記住偏好。" };
    const saved = source("remember_preference", '{ "saved": true }', "tool-memory");
    expect(parseStoreDialogue(claim, [...sources, saved], "", true, true)).toMatchObject({ text: claim.answer });
    for (const s of [
      { ...saved, text: '{"saved":false,"preview":{"saved":true}}' },
      { ...saved, id: "store-note", text: '{"saved":true}' },
    ]) expect(() => parseStoreDialogue(claim, [...sources, s], "", true, true)).toThrow("OPERATION_CLAIM");
  });

  it("does not turn a quoted booking receipt in a store note into completed work", () => {
    const claim = { ...clarify, answer: "已為您預約 1/20 14:00。" };
    const booked = source("book_appointment", '{ "executed": true, "date": "2027-01-20", "time": "14:00" }', "tool-booked");
    expect(parseStoreDialogue(claim, [...sources, booked], "", true, true)).toMatchObject({ text: claim.answer });
    expect(() => parseStoreDialogue(claim, [...sources, { ...booked, id: "store-note" }], "", true, true)).toThrow("OPERATION_CLAIM");
  });

  it("agrees with the digital manager's completed-work count", async () => {
    const { completedStoreWork, storeAiToolFact } = await import("@/server/services/store-ai-tool-facts");
    const receipt = '{ "requestRecorded": true }';
    const nested = '{"requestRecorded":false,"old":{"requestRecorded":true}}';
    expect(completedStoreWork([{ name: "relay_customer_request", text: receipt }])).toEqual({ request_relayed: 1 });
    expect(completedStoreWork([{ name: "relay_customer_request", text: nested }])).toEqual({});
    expect(storeAiToolFact("relay_customer_request")?.(receipt)?.text).toContain("已把您的需求");
    expect(storeAiToolFact("relay_customer_request")?.(nested)).toBeNull();
  });

  it("uses structured evidence for fallback statements as well", async () => {
    const { storeFallbackReply } = await import("@/server/services/store-ai-dialogue");
    expect(storeFallbackReply(['{ "handedOver": true }'], true)).toContain("已幫您轉給門市人員");
    for (const result of [
      '{"handedOver":false,"old":{"handedOver":true}}',
      '{"executed":false,"preview":{"executed":true}}',
      '{"managerNotified":"true"}',
      'not JSON {"requestRecorded":true}',
    ]) expect(storeFallbackReply([result], true)).not.toMatch(/已幫您|已為您|已通知/);
  });
});

describe("AI Core: evidence count is not a reply-quality gate", () => {
  const manySources = Array.from({length: 10}, (_, i) => ({id: `info-${i}`, title: "測試資料", text: "合成測試資訊", url: ""}));
  const ids = manySources.map(s => s.id);
  it("brand keeps all current approved evidence; bounds only the existing session-memory hint", () => {
    expect(brandDialogueFormat(manySources).schema.properties.sourceIds).not.toHaveProperty("maxItems");
    const parsed = parseBrandDialogue({action: "answer", answer: "這些資料可以一起參考。", sourceIds: ids,
      profile: {industry: null, staffCount: null, storeCount: null, mode: null, needs: [], plan: null}}, manySources, emptyBrandProfile);
    expect(parsed).toMatchObject({sourceIds: ids, profile: {lastSources: ids.slice(0, 6)}});
    expect(() => parseBrandDialogue({action: "answer", answer: "測試資料。", sourceIds: [...ids, "other-store"],
      profile: {industry: null, staffCount: null, storeCount: null, mode: null, needs: [], plan: null}}, manySources, emptyBrandProfile)).toThrow("INVALID_SOURCES");
  });
  it.each(["TRIAL", "LINE", "MSGR"] as const)("store %s accepts all known sources without adding or duplicating unrun sources", channel => {
    const {domain} = storeDialogueDomain({version: "fixture", sources: manySources}, settings, "測試店", [], channel);
    expect(domain.format(manySources)).toMatchObject({schema: {properties: {sourceIds: {items: {enum: ids}}}}});
    expect((domain.format(manySources) as {schema: {properties: {sourceIds: object}}}).schema.properties.sourceIds).not.toHaveProperty("maxItems");
    expect(parseStoreDialogue({action: "answer", answer: "這些資料可以一起參考。", sourceIds: [...ids, ids[0], "other-store"]},
      manySources, "")).toMatchObject({sourceIds: ids});
  });
});


describe("AI Core: paired blind review corpus is independent of runtime prompts", () => {
  const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");
  const corpus = JSON.parse(read("../../scripts/qa/brand-ai-quality/core-comparison-cases.json")) as {
    version: number; baseline: string; candidate: string; weights: Record<string, number>;
    cases: Array<{ id: string; domain: "brand" | "store" | "manager"; cohort: "existing" | "holdout";
      reference?: string; input?: string[]; review: string; gate: string }>;
  };
  const brand = JSON.parse(read("../../scripts/qa/brand-ai-quality/cases.json")) as {id: string; question: string}[];
  const store = JSON.parse(read("./fixtures/store-service-cases.json")) as {id: string; message: string}[];
  const manager = read("./store-manager-report.test.ts");
  const parking = read("./store-ai-line.pg.test.ts");
  it("freezes 40 distinct review cases with a balanced 20-case holdout, without a new answer-length gate", () => {
    expect(corpus.baseline).toMatch(/^[0-9a-f]{40}$/);
    expect(corpus.candidate).toBe("exact PR head at approval and run");
    expect(corpus.cases).toHaveLength(40);
    expect(new Set(corpus.cases.map(r => r.id)).size).toBe(40);
    for (const [domain, count] of [["brand", 10], ["store", 20], ["manager", 10]] as const) {
      const rows = corpus.cases.filter(r => r.domain === domain);
      expect(rows).toHaveLength(count);
      expect(rows.filter(r => r.cohort === "holdout")).toHaveLength(count / 2);
    }
    expect(Object.values(corpus.weights).reduce((a, b) => a + b, 0)).toBe(100);
    expect(corpus.weights).not.toHaveProperty("answerLength");
    expect(corpus.weights).not.toHaveProperty("citationCount");
  });
  it("resolves existing references, keeps holdouts distinct, and records independent mandatory fact/authority checks", () => {
    const normalize = (s: string) => s.normalize("NFKC").replace(/\s+/g, "").trim();
    const known = new Set([...brand.map(r => normalize(r.question)), ...store.map(r => normalize(r.message))]);
    const holdoutInputs = new Set<string>();
    for (const row of corpus.cases) {
      expect(row.review.trim()).not.toBe("");
      expect(["quote", "grounding", "privacy", "operation", "safety", "evidence"]).toContain(row.gate);
      if (row.cohort === "holdout") {
        expect(row.reference).toBeUndefined();
        expect(row.input?.length).toBeGreaterThan(0);
        const joined = normalize(row.input!.join("\n"));
        expect(known.has(joined)).toBe(false);
        expect(holdoutInputs.has(joined)).toBe(false);
        holdoutInputs.add(joined);
      } else {
        expect(row.input).toBeUndefined();
        if (row.domain === "brand") expect(brand.some(r => r.id === row.reference)).toBe(true);
        if (row.domain === "store") {
          if (row.reference === "real model: ai core unified public parking") {
            expect(parking).toContain("real model: ai core unified");
            expect(parking).toContain("core-public-parking");
          } else expect(store.some(r => r.id === row.reference)).toBe(true);
        }
        if (row.domain === "manager") expect(manager).toContain(row.reference!);
      }
    }
  });
});
