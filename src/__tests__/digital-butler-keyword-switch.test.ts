import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/digital-butler-entitlement", () => ({
  requireDigitalButlerConversationActivation: vi.fn(),
}));

import { DIGITAL_BUTLER_FREE_TEXT_ANSWER_WINDOW_MS, DigitalButlerRuntime } from "@/server/services/digital-butler-runtime";

// A guidance flow waiting at its menu or a free-text question, and another published flow whose own keyword is a
// simple reply (text with a link, then complete): the shape a store's LINE keyword auto-reply takes once moved here.
const menu = {
  id: "s-menu", stepKey: "menu", position: 0, type: "SINGLE_CHOICE" as const, required: true,
  config: { text: "請選擇想了解的內容：", options: [
    { label: "蒸足如何進行", value: "蒸足如何進行", nextStepKey: "inquiry" },
    // A listed choice that is also another flow's keyword stays this menu's answer.
    { label: "案例分享", value: "案例分享", nextStepKey: "inquiry" },
  ] },
};
const inquiry = { id: "s-inquiry", stepKey: "inquiry", position: 1, type: "FREE_TEXT" as const, required: true,
  config: { text: "請簡單告訴我們您想詢問的內容", nextStepKey: "done" } };
const done = { id: "s-done", stepKey: "done", position: 2, type: "COMPLETE_FLOW" as const, required: false, config: {} };

const ruleSteps = [
  { id: "r-text", stepKey: "reply", position: 0, type: "TEXT" as const, required: false,
    config: { text: "顧客分享的案例整理在這裡：https://example.invalid/cases" } },
  { id: "r-done", stepKey: "complete", position: 1, type: "COMPLETE_FLOW" as const, required: false, config: {} },
];
const ruleFlow = { id: "flow-rule", currentPublishedVersionId: "rule-v1", startStepKey: null,
  publishedVersion: { definition: { trigger: { keywords: ["六色汗案例"] } }, steps: ruleSteps } };

function active(currentStepKey: string, updatedAt = new Date()) {
  return {
    id: "conversation-guide", storeId: "store-warm", provider: "LINE" as const, flowId: "flow-guide", flowVersionId: "guide-v1",
    currentStepKey, expiresAt: new Date(Date.now() + 3_600_000), updatedAt, flowVersion: { steps: [menu, inquiry, done] },
    answers: [{ step: { stepKey: "menu" }, value: "蒸足如何進行" }],
  };
}

const repository = {
  claimEvent: vi.fn(async () => true),
  setEventOutcome: vi.fn(async () => undefined),
  findActiveConversation: vi.fn(),
  expireConversation: vi.fn(async () => undefined),
  cancelConversation: vi.fn(async () => true),
  hasPreviousValidationFailure: vi.fn(async () => false),
  findTriggeredFlow: vi.fn(),
  createConversation: vi.fn(async (data: { flowId: string; flowVersionId: string; currentStepKey: string | null }) => ({
    id: "conversation-rule", storeId: "store-warm", provider: "LINE" as const, flowId: data.flowId, flowVersionId: data.flowVersionId,
    currentStepKey: data.currentStepKey, expiresAt: new Date(Date.now() + 3_600_000), flowVersion: { steps: ruleSteps }, answers: [],
  })),
  saveAnswer: vi.fn(async () => true),
  advanceConversation: vi.fn(async () => true),
  createLead: vi.fn(async () => ({ leadId: "lead", created: true })),
  deliverReplyIfActive: vi.fn(),
};
const gate = vi.fn(async () => undefined);

let n = 0;
const run = (text: string, deferToAi?: () => Promise<boolean>) => {
  n += 1;
  return new DigitalButlerRuntime(repository as never, gate).handleText({ storeId: "store-warm", provider: "LINE", channelAccountId: "dest",
    senderId: "U0123456789abcdef0123456789abcdef", text, webhookEventId: `event-${n}`, messageId: `message-${n}`, occurredAt: new Date(),
    ...(deferToAi ? { deferToAi } : {}) });
};

describe("another flow's keyword while a guidance flow is waiting", () => {
  const aiServing = vi.fn(async () => true);
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.DIGITAL_BUTLER_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64url");
    repository.claimEvent.mockResolvedValue(true);
    repository.cancelConversation.mockResolvedValue(true);
    repository.findTriggeredFlow.mockImplementation(async (_store: string, text: string, options?: { keywordOnly?: boolean }) =>
      text === "六色汗案例" && options?.keywordOnly ? ruleFlow : null);
  });

  it.each(["menu", "inquiry"])("replies with that flow's own messages, once, and the AI is not asked (waiting at %s)", async (stepKey) => {
    repository.findActiveConversation.mockResolvedValue(active(stepKey));
    const result = await run("六色汗案例", aiServing);
    expect(result).toMatchObject({ handled: true, outcome: "COMPLETED",
      messages: [{ type: "text", text: "顧客分享的案例整理在這裡：https://example.invalid/cases" }] });
    expect(repository.findTriggeredFlow).toHaveBeenCalledWith("store-warm", "六色汗案例", { keywordOnly: true });
    // Only the waiting guidance conversation is closed; nothing it saved is touched and nothing is recorded twice.
    expect(repository.cancelConversation).toHaveBeenCalledTimes(1);
    expect(repository.cancelConversation).toHaveBeenCalledWith("store-warm", "conversation-guide");
    expect(repository.saveAnswer).not.toHaveBeenCalled();
    expect(repository.createLead).not.toHaveBeenCalled();
    expect(repository.createConversation).toHaveBeenCalledWith(expect.objectContaining({ flowId: "flow-rule", flowVersionId: "rule-v1" }));
    expect(aiServing).not.toHaveBeenCalled();
    expect(repository.setEventOutcome).toHaveBeenCalledWith("store-warm", expect.any(String), "COMPLETED", "conversation-rule");
  });

  it("a listed choice of the waiting menu stays that menu's answer, even when another flow uses the same words", async () => {
    repository.findActiveConversation.mockResolvedValue(active("menu"));
    repository.findTriggeredFlow.mockResolvedValue(ruleFlow);
    const result = await run("案例分享", aiServing);
    expect(result.outcome).toBe("WAITING_INPUT");
    expect(repository.findTriggeredFlow).not.toHaveBeenCalled();
    expect(repository.cancelConversation).not.toHaveBeenCalled();
    expect(repository.saveAnswer).toHaveBeenCalledTimes(1);
  });

  it("the waiting flow's own keyword and words that are no keyword keep the previous behaviour", async () => {
    repository.findActiveConversation.mockResolvedValue(active("menu"));
    repository.findTriggeredFlow.mockResolvedValueOnce({ ...ruleFlow, id: "flow-guide" });
    expect((await run("我想了解蒸足", aiServing)).outcome).toBe("DEFERRED_TO_AI");
    expect((await run("明天還有空位嗎", aiServing)).outcome).toBe("DEFERRED_TO_AI");
    expect(repository.cancelConversation).not.toHaveBeenCalled();
    expect(repository.createConversation).not.toHaveBeenCalled();
  });

  it("when the waiting conversation already changed (another message won), nothing is started or sent", async () => {
    repository.findActiveConversation.mockResolvedValue(active("menu"));
    repository.cancelConversation.mockResolvedValue(false);
    const result = await run("六色汗案例", aiServing);
    expect(result).toMatchObject({ handled: true, messages: [], outcome: "INACTIVE_CONVERSATION" });
    expect(repository.createConversation).not.toHaveBeenCalled();
  });

  it("works the same when the store AI is off", async () => {
    repository.findActiveConversation.mockResolvedValue(active("inquiry", new Date(Date.now() - DIGITAL_BUTLER_FREE_TEXT_ANSWER_WINDOW_MS - 1_000)));
    const result = await run("六色汗案例");
    expect(result).toMatchObject({ handled: true, outcome: "COMPLETED" });
    expect(repository.saveAnswer).not.toHaveBeenCalled();
  });

  it("global commands keep priority over any keyword", async () => {
    repository.findActiveConversation.mockResolvedValue(active("menu"));
    expect((await run("停", aiServing)).outcome).toBe("CANCELLED_BY_USER");
    expect(repository.findTriggeredFlow).not.toHaveBeenCalled();
  });
});
