import { describe, expect, it, vi } from "vitest";
import { defaultAiButlerSettings } from "@/lib/ai-butler-settings";
import { AI_CUSTOMER_SERVICE_WAIT } from "@/server/services/ai-customer-service-framework";
import { parseStoreDialogue, storeDialogueDomain, storeDialogueInstructions } from "@/server/services/store-ai-dialogue";
import { BRAND_AI_DIALOGUE_INSTRUCTIONS } from "@/server/services/brand-ai-dialogue";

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
