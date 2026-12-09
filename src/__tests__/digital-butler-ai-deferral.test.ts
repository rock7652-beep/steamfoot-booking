import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/digital-butler-entitlement", () => ({
  requireDigitalButlerConversationActivation: vi.fn(),
}));

import { DIGITAL_BUTLER_FREE_TEXT_ANSWER_WINDOW_MS, DigitalButlerRuntime } from "@/server/services/digital-butler-runtime";

// Shape of 暖暖蒸足's published flow (production, read-only 2026-12-02): a menu whose prompt is a zero-width
// placeholder, an information step, a free-text inquiry and a phone step.
const menu = {
  id: "s-menu", stepKey: "想了解的內容", position: 1, type: "SINGLE_CHOICE" as const, required: true,
  config: { text: "​", options: [
    { label: "蒸足如何進行", value: "蒸足如何進行", nextStepKey: "process-info" },
    { label: "地址與營業時間", value: "地址與營業時間", nextStepKey: "location-info" },
    { label: "轉接客服", value: "轉接客服", nextStepKey: "inquiry" },
  ] },
};
const processInfo = { id: "s-process", stepKey: "process-info", position: 2, type: "TEXT" as const, required: false,
  config: { text: "蒸足是一種輕鬆的日常保養方式。", nextStepKey: "想了解的內容" } };
const locationInfo = { id: "s-location", stepKey: "location-info", position: 3, type: "TEXT" as const, required: false,
  config: { text: "暖暖蒸足竹北店\n週一至週六營業", nextStepKey: "想了解的內容" } };
const inquiry = { id: "s-inquiry", stepKey: "inquiry", position: 4, type: "FREE_TEXT" as const, required: true,
  config: { text: "請簡單告訴我們您想詢問的內容", maxLength: 500, nextStepKey: "phone" } };
const phone = { id: "s-phone", stepKey: "phone", position: 5, type: "TAIWAN_MOBILE" as const, required: true,
  config: { text: "請留下手機號碼", nextStepKey: "done" } };
const steps = [menu, processInfo, locationInfo, inquiry, phone];

function conversation(currentStepKey: string, updatedAt = new Date()) {
  return {
    id: "conversation-1", storeId: "store-warm", provider: "LINE" as const, flowId: "flow-1", flowVersionId: "version-1",
    currentStepKey, expiresAt: new Date(Date.now() + 3_600_000), updatedAt, flowVersion: { steps }, answers: [],
  };
}

const repository = {
  claimEvent: vi.fn(async () => true),
  setEventOutcome: vi.fn(async () => undefined),
  findActiveConversation: vi.fn(),
  expireConversation: vi.fn(async () => undefined),
  cancelConversation: vi.fn(async () => true),
  hasPreviousValidationFailure: vi.fn(async () => true),
  findTriggeredFlow: vi.fn(async () => null),
  createConversation: vi.fn(),
  saveAnswer: vi.fn(async () => true),
  advanceConversation: vi.fn(async () => true),
  createLead: vi.fn(async () => true),
  deliverReplyIfActive: vi.fn(),
};
const gate = vi.fn(async () => undefined);

let n = 0;
function input(text: string, deferToAi?: () => Promise<boolean>) {
  n += 1;
  return { storeId: "store-warm", provider: "LINE" as const, channelAccountId: "dest", senderId: "U0123456789abcdef0123456789abcdef",
    text, webhookEventId: `event-${n}`, messageId: `message-${n}`, occurredAt: new Date(), ...(deferToAi ? { deferToAi } : {}) };
}
const run = (text: string, deferToAi?: () => Promise<boolean>) =>
  new DigitalButlerRuntime(repository as never, gate).handleText(input(text, deferToAi));

describe("an active guidance flow hands the customer's own words to the store AI", () => {
  const aiServing = vi.fn(async () => true);
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.DIGITAL_BUTLER_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64url");
    repository.claimEvent.mockResolvedValue(true);
    repository.hasPreviousValidationFailure.mockResolvedValue(true);
    repository.cancelConversation.mockResolvedValue(true);
    aiServing.mockResolvedValue(true);
  });

  it("a free question at a menu goes to the AI with the pending choices, never a rejection or a human case", async () => {
    repository.findActiveConversation.mockResolvedValue(conversation("想了解的內容"));
    const result = await run("我上次的預約還在嗎？", aiServing);
    expect(result).toMatchObject({ handled: false, messages: [], outcome: "DEFERRED_TO_AI" });
    expect(result.pendingQuestion).toBe("可選：蒸足如何進行、地址與營業時間、轉接客服");
    // If the AI ends up not answering, the flow's own prompt is still available to send.
    expect(result.fallbackMessages).toEqual([expect.objectContaining({ type: "text", text: "請點選下方提供的選項。" })]);
    // The menu stays usable: the flow is neither cancelled nor turned into a support case after a previous miss.
    expect(repository.cancelConversation).not.toHaveBeenCalled();
    expect(repository.createLead).not.toHaveBeenCalled();
    expect(repository.saveAnswer).not.toHaveBeenCalled();
    expect(repository.setEventOutcome).toHaveBeenCalledWith("store-warm", expect.any(String), "DEFERRED_TO_AI", "conversation-1");
  });

  it("a tapped quick reply still runs the flow, including an option that reads like an information question", async () => {
    repository.findActiveConversation.mockResolvedValue(conversation("想了解的內容"));
    for (const tap of ["蒸足如何進行", "地址與營業時間"]) {
      const result = await run(tap, aiServing);
      expect(result.handled).toBe(true);
      expect(result.outcome).not.toBe("DEFERRED_TO_AI");
    }
    expect(aiServing).not.toHaveBeenCalled();
  });

  it("global commands keep priority", async () => {
    repository.findActiveConversation.mockResolvedValue(conversation("想了解的內容"));
    expect((await run("停", aiServing)).outcome).toBe("CANCELLED_BY_USER");
    expect(aiServing).not.toHaveBeenCalled();
  });

  it("a valid phone is the answer; anything else at the phone step goes to the AI", async () => {
    repository.findActiveConversation.mockResolvedValue(conversation("phone"));
    expect((await run("0912345678", aiServing)).outcome).not.toBe("DEFERRED_TO_AI");
    expect((await run("可以刷卡嗎", aiServing)).outcome).toBe("DEFERRED_TO_AI");
  });

  it("a just-asked free-text question takes the answer; an old one closes and lets the AI answer", async () => {
    repository.findActiveConversation.mockResolvedValue(conversation("inquiry"));
    expect((await run("想問孕婦可以蒸嗎", aiServing)).outcome).not.toBe("DEFERRED_TO_AI");
    expect(repository.saveAnswer).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    repository.claimEvent.mockResolvedValue(true);
    repository.cancelConversation.mockResolvedValue(true);
    repository.findActiveConversation.mockResolvedValue(
      conversation("inquiry", new Date(Date.now() - DIGITAL_BUTLER_FREE_TEXT_ANSWER_WINDOW_MS - 1_000)));
    const result = await run("明天還有空位嗎", aiServing);
    expect(result).toMatchObject({ handled: false, outcome: "DEFERRED_TO_AI", pendingQuestion: "請簡單告訴我們您想詢問的內容",
      fallbackMessages: [] });
    expect(repository.saveAnswer).not.toHaveBeenCalled();
    expect(repository.cancelConversation).toHaveBeenCalledWith("store-warm", "conversation-1");
  });

  it("an information question at a fresh free-text step goes to the AI without closing the question", async () => {
    repository.findActiveConversation.mockResolvedValue(conversation("inquiry"));
    expect((await run("營業時間到幾點", aiServing)).outcome).toBe("DEFERRED_TO_AI");
    expect(repository.saveAnswer).not.toHaveBeenCalled();
    expect(repository.cancelConversation).not.toHaveBeenCalled();
  });

  it("when the AI does not serve (off, off duty, other store), the flow behaves exactly as before", async () => {
    repository.findActiveConversation.mockResolvedValue(conversation("想了解的內容"));
    for (const deferToAi of [undefined, vi.fn(async () => false), vi.fn(async () => { throw Error("gate"); })]) {
      vi.clearAllMocks();
      repository.claimEvent.mockResolvedValue(true);
      repository.cancelConversation.mockResolvedValue(true);
      repository.hasPreviousValidationFailure.mockResolvedValue(false);
      const result = await run("我上次的預約還在嗎？", deferToAi);
      expect(result).toMatchObject({ handled: true, outcome: "VALIDATION_FAILED" });
    }
  });

  it("a menu keyword without an active flow still starts the store's flow (rich menu unchanged)", async () => {
    repository.findActiveConversation.mockResolvedValue(null);
    expect((await run("隨便聊聊", aiServing)).outcome).toBe("NO_MATCH");
    expect(aiServing).not.toHaveBeenCalled();
  });
});
