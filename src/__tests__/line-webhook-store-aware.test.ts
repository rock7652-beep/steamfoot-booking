import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SIX_LINKS, SIX_TEXT } from "./fixtures/six-color-sweat-rule";
import { randomUUID } from "node:crypto";
import { BRAND_AI_FAQ } from "@/lib/brand-ai-faq";
vi.mock("@/server/services/brand-ai-quota", () => ({
  reserveBrandAiCall: vi.fn(async () => "allowed"), releaseBrandAiCall: vi.fn(async () => undefined),
}));
vi.mock("@/lib/line-delivery-pause", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/line-delivery-pause")>(), isSystemLineDeliveryPaused: () => false,
}));
vi.mock("@/lib/runtime-env", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/runtime-env")>(), isPreviewExternalIntegrationBlocked: () => false,
}));
vi.mock("@/lib/line-config", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/line-config")>(), getSteamButlerLineAccessToken: () => "synthetic",
}));

const verifyLineSignatureMock = vi.fn(
  (_storeId: string, _body: string, _signature: string) => true,
);
type LineReplyResult = {
  success: boolean;
  error?: string;
  httpStatus?: number | null;
  errorType?: string;
};
const replyMessageMock = vi.fn(
  async (
    _storeId: string,
    _replyToken: string,
    _messages: unknown[],
  ): Promise<LineReplyResult> => ({ success: true }),
);
const verifySteamButlerLineSignatureMock = vi.fn(
  (_body: string, _signature: string) => true,
);
const replySteamButlerMessageMock = vi.fn(
  async (
    _replyToken: string,
    _messages: unknown[],
  ): Promise<LineReplyResult> => ({ success: true }),
);
const bindLineToCustomerInStoreMock = vi.fn();
const probeStoreLineRecipientMock = vi.fn();
const captureStoreMemberConnectionMock = vi.fn();
const completePhoneLineRebindMock = vi.fn<(...args: unknown[]) => Promise<"not_requested" | "linked" | "conflict">>().mockResolvedValue("not_requested");
vi.mock("@/server/services/phone-line-rebind", () => ({ completePhoneLineRebind: (...args: unknown[]) => completePhoneLineRebindMock(...args) }));
vi.mock("@/server/services/store-member-connection", () => ({ captureStoreMemberConnection: (...args: unknown[]) => captureStoreMemberConnectionMock(...args), connectionReplyText: async (result: string) => result === "pending" ? "已收到電話，請門市核對本人後確認；尚未完成綁定。" : "資料需要確認" }));
const captureLineRebindCandidateMock = vi.fn();
const claimTrialNotificationSetupMock = vi.fn();
const createTrialBookingChatLinkMock = vi.fn();
vi.mock("@/server/services/trial-booking-chat-link", () => ({
  createTrialBookingChatLink: (...args: unknown[]) => createTrialBookingChatLinkMock(...args),
}));
vi.mock("@/server/services/trial-notification-binding", () => ({
  claimTrialNotificationSetup: (...args: unknown[]) => claimTrialNotificationSetupMock(...args),
}));
const digitalButlerHandleTextMock = vi.fn(
  async (_input: unknown): Promise<{
    handled: boolean;
    messages: unknown[];
    outcome: string;
    replyGuard?: { conversationId: string; requiresActiveConversation: true };
    pendingQuestion?: string;
    fallbackMessages?: unknown[];
  }> => ({
    handled: false,
    messages: [],
    outcome: "NO_MATCH",
  }),
);
const digitalButlerDeliverReplyIfActiveMock = vi.fn(
  async (_storeId: string, _conversationId: string, deliver: () => Promise<void>) => {
    await deliver();
    return true;
  },
);
let consoleLogSpy: ReturnType<typeof vi.spyOn>;
let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

const mockPrisma = {
  brandAiControl: { findUnique: vi.fn(async () => null) },
  brandAiReplyLog: {
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
  },
  store: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
  },
  customer: {
    findMany: vi.fn(async (): Promise<Record<string, unknown>[]> => []),
    findFirst: vi.fn(async (): Promise<Record<string, unknown> | null> => null),
    findUnique: vi.fn(async (): Promise<Record<string, unknown> | null> => null),
    update: vi.fn(),
    updateMany: vi.fn(async () => ({ count: 0 })),
  },
};

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

vi.mock("@/lib/line", () => ({
  startLineLoadingAnimation: async () => ({ started: true }),
  verifyLineSignature: (storeId: string, body: string, signature: string) =>
    verifyLineSignatureMock(storeId, body, signature),
  replyMessage: (storeId: string, replyToken: string, messages: unknown[]) =>
    replyMessageMock(storeId, replyToken, messages),
  verifySteamButlerLineSignature: (body: string, signature: string) =>
    verifySteamButlerLineSignatureMock(body, signature),
  replySteamButlerMessage: (replyToken: string, messages: unknown[]) =>
    replySteamButlerMessageMock(replyToken, messages),
  probeStoreLineRecipient: (...args: unknown[]) =>
    probeStoreLineRecipientMock(...args),
}));

vi.mock("@/server/services/line-account-sync", () => ({
  syncLineAccountForUser: vi.fn(),
}));

vi.mock("@/server/services/customer-identity-link", () => ({
  upsertCustomerIdentityLink: vi.fn(),
}));

vi.mock("@/server/services/bind-line-to-customer", () => ({
  bindLineToCustomerInStore: (...args: unknown[]) =>
    bindLineToCustomerInStoreMock(...args),
}));

vi.mock("@/server/services/line-rebind", () => ({
  captureLineRebindCandidate: (...args: unknown[]) => captureLineRebindCandidateMock(...args),
  lineWebhookEventKey: ({ webhookEventId, messageId }: { webhookEventId?: string; messageId?: string }) =>
    webhookEventId ? `line:${webhookEventId}` : messageId ? `test:${messageId}` : null,
}));

vi.mock("@/lib/line-bind-log", () => ({
  logLineBindEvent: vi.fn(),
  maskLineUserId: (value: string | null | undefined) => value ? "masked" : "(none)",
}));

const storeAiLineWillAnswerMock = vi.fn(async (..._args: unknown[]): Promise<boolean> => false);
const handleStoreAiLineTextMock = vi.fn(async (..._args: unknown[]) => "NOT_SERVING");
vi.mock("@/server/services/store-ai-line", () => ({
  storeAiLineWillAnswer: (...args: unknown[]) => storeAiLineWillAnswerMock(...args),
  handleStoreAiLineText: (...args: unknown[]) => handleStoreAiLineTextMock(...args),
}));

vi.mock("@/server/services/digital-butler-runtime", () => ({
  DigitalButlerRuntime: class {
    handleText = (input: unknown) => digitalButlerHandleTextMock(input);
    deliverReplyIfActive = (
      storeId: string,
      conversationId: string,
      deliver: () => Promise<void>,
    ) => digitalButlerDeliverReplyIfActiveMock(storeId, conversationId, deliver);
  },
}));

function postReq(body: unknown, signature = "line-signature") {
  return new Request("https://example.test/api/line/webhook", {
    method: "POST",
    headers: { "x-line-signature": signature },
    body: JSON.stringify(body),
  });
}

function brandLogEvents() {
  return consoleLogSpy.mock.calls
    .map((call: unknown[]) => {
      const [message] = call;
      if (typeof message !== "string") return null;
      try {
        const parsed: unknown = JSON.parse(message);
        return typeof parsed === "object" && parsed !== null && "event" in parsed
          ? parsed
          : null;
      } catch {
        return null;
      }
    })
    .filter((event: unknown): event is Record<string, unknown> => event !== null);
}

describe("LINE webhook store-aware signature and reply", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    consoleLogSpy.mockRestore();
    consoleErrorSpy.mockRestore();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("BRAND_AI_ENABLED", "");
    mockPrisma.customer.findMany.mockReset();
    mockPrisma.customer.findMany.mockResolvedValue([]);
    mockPrisma.customer.updateMany.mockReset();
    mockPrisma.customer.updateMany.mockResolvedValue({ count: 0 });
    captureStoreMemberConnectionMock.mockResolvedValue("pending");
    mockPrisma.store.findMany.mockImplementation(async (arg: unknown) => { const value = await mockPrisma.store.findFirst(arg); return value ? [value] : []; });
    mockPrisma.store.findUnique.mockResolvedValue({lineDestination:"D_hsinchu"});
    verifyLineSignatureMock.mockReturnValue(true);
    replyMessageMock.mockResolvedValue({ success: true });
    verifySteamButlerLineSignatureMock.mockReturnValue(false);
    replySteamButlerMessageMock.mockResolvedValue({ success: true });
    bindLineToCustomerInStoreMock.mockReset();
    probeStoreLineRecipientMock.mockReset();
    captureLineRebindCandidateMock.mockReset();
    captureLineRebindCandidateMock.mockResolvedValue({ status: "not_eligible" });
    digitalButlerHandleTextMock.mockReset();
    digitalButlerHandleTextMock.mockResolvedValue({
      handled: false,
      messages: [],
      outcome: "NO_MATCH",
    });
    digitalButlerDeliverReplyIfActiveMock.mockReset();
    digitalButlerDeliverReplyIfActiveMock.mockImplementation(async (_storeId, _conversationId, deliver) => {
      await deliver();
      return true;
    });
    mockPrisma.store.findFirst.mockResolvedValue({ id: "store-hsinchu" });
    mockPrisma.store.findUnique.mockResolvedValue({ slug: "hsinchu", lineDestination: "D_hsinchu" });
    mockPrisma.customer.findMany.mockResolvedValue([]);
    consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it.each(["faq", "plan", "human", "image", "outsider", "disabled", "group", "room"])(
    "routes brand whitelist %s without changing existing fixed or store flows",
    async (kind) => {
      const userId = `synthetic-${randomUUID()}`;
      vi.stubEnv("BRAND_AI_ENABLED", kind === "disabled" ? "" : "1");
      vi.stubEnv("BRAND_AI_ALLOWED_LINE_USER_IDS", userId);
      vi.stubEnv("OPENAI_API_KEY", randomUUID());
      const transport = vi.fn(async () => Response.json({
        status: "completed",
        usage: { input_tokens: 100, output_tokens: 10 },
        output: [{ type: "message", content: [{
          type: "output_text", text: JSON.stringify({ action: "answer", faqIds: ["Q1"] }),
        }] }],
      }));
      vi.stubGlobal("fetch", transport);
      verifySteamButlerLineSignatureMock.mockReturnValue(true);
      const event = {
        webhookEventId: randomUUID(), type: "message", replyToken: randomUUID(),
        source: { type: kind === "group" || kind === "room" ? kind : "user", userId: kind === "outsider" ? `synthetic-${randomUUID()}` : userId },
        message: {
          type: kind === "image" ? "image" : "text",
          text: kind === "plan" ? "找到適合方案" : kind === "human" ? "我想了解適合我的方案" : "蒸管家是什麼？",
        },
      };
      const { POST } = await import("@/app/api/line/webhook/route");
      expect((await POST(postReq({ events: [event] }))).status).toBe(200);
      expect(replyMessageMock).not.toHaveBeenCalled();
      if (kind === "faq") {
        expect(transport).toHaveBeenCalledTimes(1);
        expect(replySteamButlerMessageMock).toHaveBeenCalledExactlyOnceWith(
          event.replyToken, [{ type: "text", text: BRAND_AI_FAQ[0].answer }],
        );
        expect(mockPrisma.brandAiReplyLog.create).toHaveBeenCalledTimes(1);
      } else {
        expect(transport).not.toHaveBeenCalled();
        expect(mockPrisma.brandAiReplyLog.create).not.toHaveBeenCalled();
        expect(replySteamButlerMessageMock).toHaveBeenCalledTimes(kind === "plan" ? 1 : 0);
        if (kind === "plan") expect(replySteamButlerMessageMock.mock.calls[0][1][0]).toMatchObject({ type: "flex" });
      }
      expect(JSON.stringify(consoleLogSpy.mock.calls)).not.toContain(userId);
    },
  );

  it.each([["linked", "LINE 綁定已完成。"], ["conflict", "目前無法完成綁定，請聯繫門市確認資料。"]] as const)("uses the authorized phone rebind result %s before the old phone workflow", async (status, expected) => {
    completePhoneLineRebindMock.mockResolvedValueOnce(status);
    const { POST } = await import("@/app/api/line/webhook/route");
    const response = await POST(postReq({ destination: "D_hsinchu", events: [{ type: "message", replyToken: "phone-rebind", source: { type: "user", userId: "U-hsinchu-store" }, message: { type: "text", text: "0912345678" }, timestamp: Date.now() }] }));
    expect(response.status).toBe(200);
    expect(completePhoneLineRebindMock).toHaveBeenCalledWith(expect.objectContaining({ storeIds: ["store-hsinchu"], phone: "0912345678" }));
    expect(replyMessageMock).toHaveBeenCalledWith("store-hsinchu", "phone-rebind", [{ type: "text", text: expected }]);
    expect(mockPrisma.customer.updateMany).not.toHaveBeenCalled();
  });

  it("sanitizes an invisible Digital Butler quick reply carrier and logs a safe failed reply diagnostic", async () => {
    digitalButlerHandleTextMock.mockResolvedValueOnce({
      handled: true,
      outcome: "WAITING_INPUT",
      messages: [
        { type: "text", text: "歡迎來到暖暖蒸足竹北店！" },
        {
          type: "text",
          text: "\u200B",
          choices: [{ label: "我想預約體驗", value: "我想預約體驗" }],
        },
      ],
      replyGuard: undefined,
    });
    replyMessageMock.mockResolvedValueOnce({
      success: false,
      error: "LINE API response includes sensitive detail",
      httpStatus: 400,
      errorType: "line_api_rejected",
    });
    const body = {
      destination: "D_hsinchu",
      events: [{
        type: "message",
        replyToken: "reply-token-sensitive",
        source: { type: "user", userId: "U_hsinchu_customer" },
        message: { type: "text", id: "message-trigger", text: "我想了解蒸足" },
        timestamp: 1_721_234_567_890,
      }],
    };

    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq(body));

    expect(res.status).toBe(200);
    expect(replyMessageMock).toHaveBeenCalledWith("store-hsinchu", "reply-token-sensitive", [{
      type: "text",
      text: "歡迎來到暖暖蒸足竹北店！",
      quickReply: expect.any(Object),
    }]);
    const diagnostics = consoleErrorSpy.mock.calls
      .map((call: unknown[]) => {
        const [message] = call;
        return typeof message === "string" ? JSON.parse(message) as Record<string, unknown> : null;
      })
      .find((entry: Record<string, unknown> | null) => entry?.event === "digital_butler_reply");
    expect(diagnostics).toEqual({
      event: "digital_butler_reply",
      storeId: "store-hsinchu",
      outcome: "WAITING_INPUT",
      messageCount: 1,
      hasQuickReply: true,
      success: false,
      httpStatus: 400,
      errorType: "line_api_rejected",
    });
    const output = JSON.stringify(consoleErrorSpy.mock.calls);
    expect(output).not.toContain("reply-token-sensitive");
    expect(output).not.toContain("LINE API response includes sensitive detail");
    expect(output).not.toContain("我想了解蒸足");
  });

  it("resolves and verifies the follow store, updates friendship there and sends no welcome", async () => {
    const body = {
      destination: "D_hsinchu",
      events: [
        {
          type: "follow",
          replyToken: "reply-token-1",
          source: { type: "user", userId: "U_hsinchu_customer" },
        },
      ],
    };

    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq(body));

    expect(res.status).toBe(200);
    expect(mockPrisma.store.findMany).toHaveBeenCalledWith({
      where: { lineDestination: "D_hsinchu" },
      select: { id: true }, take: 2,
    });
    expect(verifyLineSignatureMock).toHaveBeenCalledWith(
      "store-hsinchu",
      JSON.stringify(body),
      "line-signature",
    );
    expect(mockPrisma.customer.findFirst).toHaveBeenCalledWith({where:{lineUserId:'U_hsinchu_customer',storeId:'store-hsinchu',lineLinkStatus:'BLOCKED'}});
    expect(replyMessageMock).not.toHaveBeenCalled();
  });

  it.each([
    { lineUserId: "U-hsinchu-store", probe: null, count: 1, expected: "通知設定完成", updates: 1 },
    { lineUserId: "U-other", probe: "COMPATIBLE", count: 1, expected: "已綁定其他 LINE", updates: 0 },
    { lineUserId: "U-other", probe: "UNAVAILABLE", count: 1, expected: "已綁定其他 LINE", updates: 0 },
    { lineUserId: "U-old-login", probe: "INCOMPATIBLE", count: 1, expected: "通知設定完成", updates: 1 },
    { lineUserId: null, probe: null, count: 0, expected: "已綁定其他 LINE", updates: 1 },
  ])("handles repeated or conflicting phone notification binding: $expected / $probe", async ({ lineUserId, probe, count, expected, updates }) => {
    mockPrisma.customer.findMany.mockResolvedValueOnce([{ id: "customer-hsinchu", userId: null, lineUserId }]);
    mockPrisma.customer.updateMany.mockResolvedValueOnce({ count });
    if (probe) probeStoreLineRecipientMock.mockResolvedValueOnce({ status: probe });
    const { POST } = await import("@/app/api/line/webhook/route");
    await POST(postReq({ destination: "D_hsinchu", events: [{ type: "message", replyToken: "phone-retry", source: { userId: "U-hsinchu-store" }, message: { type: "text", id: "retry", text: "0912345678" } }] }));
    expect(mockPrisma.customer.updateMany).toHaveBeenCalledTimes(updates);
    expect(replyMessageMock).toHaveBeenCalledWith("store-hsinchu", "phone-retry", [{ type: "text", text: expect.stringContaining(expected) }]);
    expect(captureStoreMemberConnectionMock).not.toHaveBeenCalled();
    expect(bindLineToCustomerInStoreMock).not.toHaveBeenCalled();
    if (!probe) expect(probeStoreLineRecipientMock).not.toHaveBeenCalled();
  });

  it("restores notification binding for a supplied phone", async () => {
    mockPrisma.customer.findMany.mockResolvedValueOnce([{ id: "customer-hsinchu", userId: null, lineUserId: null }]);
    mockPrisma.customer.updateMany.mockResolvedValueOnce({ count: 1 });
    const { POST } = await import("@/app/api/line/webhook/route");
    const response = await POST(postReq({ destination: "D_hsinchu", events: [{ type: "message", replyToken: "reply-token-phone", source: { type: "user", userId: "U-hsinchu-store" }, message: { type: "text", text: "0912345678" }, timestamp: Date.now() }] }));
    expect(response.status).toBe(200);
    expect(captureStoreMemberConnectionMock).not.toHaveBeenCalled();
    expect(mockPrisma.customer.updateMany).toHaveBeenCalledOnce();
    expect(replyMessageMock).toHaveBeenCalledWith("store-hsinchu", "reply-token-phone", [{type:"text",text:expect.stringContaining("通知設定完成")}]);
  });
  it('keeps verified incoming phone processing independent from the outgoing pause',async()=>{
    vi.stubEnv('LINE_DELIVERY_RESUME_AT',new Date(Date.now()+60_000).toISOString());
    try{
      completePhoneLineRebindMock.mockResolvedValueOnce('linked');
      const timestamp=Date.now(),{POST}=await import('@/app/api/line/webhook/route');
      const response=await POST(postReq({destination:'D_hsinchu',events:[{type:'message',replyToken:'reply',source:{type:'user',userId:'U-hsinchu-store'},message:{type:'text',text:'0912345678'},timestamp}]}));
      expect(response.status).toBe(200);
      expect(completePhoneLineRebindMock).toHaveBeenCalledWith(expect.objectContaining({storeIds:['store-hsinchu'],phone:'0912345678',timestamp}));
    }finally{vi.unstubAllEnvs();}
  });

  it.each([
    { candidates: [{ id: "customer-hsinchu", userId: null, lineUserId: null }], expected: "通知設定完成", updates: 1 },
    { candidates: [], expected: "查無顧客資料", updates: 0 },
    { candidates: [{ id: "one", userId: null, lineUserId: null }, { id: "two", userId: null, lineUserId: null }], expected: "多筆相同手機", updates: 0 },
  ])("reports binding result instead of menu validation: $expected", async ({ candidates, expected, updates }) => {
    digitalButlerHandleTextMock.mockResolvedValueOnce({
      handled: true,
      messages: [{ type: "text", text: "請點選下方提供的選項。" }],
      outcome: "VALIDATION_FAILED",
    });
    captureStoreMemberConnectionMock.mockResolvedValueOnce(candidates.length === 1 ? "pending" : "review");
    mockPrisma.customer.findMany.mockResolvedValueOnce(candidates);
    mockPrisma.customer.updateMany.mockResolvedValueOnce({ count: 1 });
    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq({
      destination: "D_hsinchu",
      events: [{
        type: "message", replyToken: "reply-token-phone",
        source: { type: "user", userId: "U-hsinchu-store" },
        message: { type: "text", id: "message-phone-menu", text: "0912345678" },
        timestamp: 1_721_234_567_890,
      }],
    }));
    expect(res.status).toBe(200);
    expect(mockPrisma.customer.updateMany).toHaveBeenCalledTimes(updates);
    expect(replyMessageMock).toHaveBeenCalledTimes(1);
    expect(replyMessageMock).toHaveBeenCalledWith("store-hsinchu", "reply-token-phone", [
      { type: "text", text: expect.stringContaining(expected) },
    ]);
    expect(bindLineToCustomerInStoreMock).not.toHaveBeenCalled();
  });

  it.each([true, false])("issues a store-signed trial entry independently of Butler, success=%s", async success => {
    mockPrisma.store.findUnique.mockResolvedValue({ slug: "zhubei" });
    if (success) createTrialBookingChatLinkMock.mockResolvedValueOnce({ url: "https://example.com/book?entry=opaque" });
    else createTrialBookingChatLinkMock.mockRejectedValueOnce(new Error("unavailable"));
    const { POST } = await import("@/app/api/line/webhook/route");
    await POST(postReq({ destination: "D_hsinchu", events: [{ type: "message", replyToken: "reply-entry", source: { type: "user", userId: "U-hsinchu-store" }, message: { type: "text", id: "entry", text: "開始體驗預約" } }] }));
    expect(createTrialBookingChatLinkMock).toHaveBeenCalledWith({ storeId: "store-hsinchu", channel: "LINE", chatIdentity: "U-hsinchu-store" });
    expect(digitalButlerHandleTextMock).not.toHaveBeenCalled();
    expect(replyMessageMock).toHaveBeenCalledTimes(1);
    const reply = JSON.stringify(replyMessageMock.mock.calls);
    // The chat entry continues into LINE Login so the booking joins both identities.
    expect(reply).toContain(success ? "https://liff.line.me/2010761154-i4DO3oFO?chat=opaque" : "暫時無法建立專屬預約連結");
    // The LINE Login bridge adds the pilot flag after login (public-trial-liff-bridge).
    if (success) expect(reply).not.toContain("example.com/book");
  });

  it("hands a free-form message from an active guidance flow to the store AI with the pending question", async () => {
    storeAiLineWillAnswerMock.mockResolvedValueOnce(true);
    handleStoreAiLineTextMock.mockResolvedValueOnce("REPLIED");
    digitalButlerHandleTextMock.mockImplementationOnce(async (raw: unknown) => {
      const input = raw as { deferToAi?: () => Promise<boolean> };
      // The flow asks whether the AI serves only when it would otherwise reject the message.
      expect(await input.deferToAi?.()).toBe(true);
      return { handled: false, messages: [], outcome: "DEFERRED_TO_AI", pendingQuestion: "可選：蒸足如何進行、轉接客服" };
    });
    const { POST } = await import("@/app/api/line/webhook/route");
    await POST(postReq({ destination: "D_hsinchu", events: [{ webhookEventId: "evt-free", type: "message", replyToken: "reply-free",
      source: { type: "user", userId: "U-hsinchu-store" }, message: { type: "text", id: "free", text: "我上次的預約還在嗎？" } }] }));
    // Eligibility of this very message and customer, not only the store gates (Codex P2).
    expect(storeAiLineWillAnswerMock).toHaveBeenCalledWith(expect.objectContaining({
      storeId: "store-hsinchu", lineUserId: "U-hsinchu-store", text: "我上次的預約還在嗎？", sourceType: "user", webhookEventId: "evt-free" }));
    expect(handleStoreAiLineTextMock).toHaveBeenCalledWith(expect.objectContaining({
      storeId: "store-hsinchu", text: "我上次的預約還在嗎？", pendingQuestion: "可選：蒸足如何進行、轉接客服" }));
    expect(replyMessageMock).not.toHaveBeenCalled();
  });

  it("does not send a second reply when the AI answered with its own limit notice (LIMITED)", async () => {
    handleStoreAiLineTextMock.mockResolvedValueOnce("LIMITED");
    digitalButlerHandleTextMock.mockResolvedValueOnce({ handled: false, messages: [], outcome: "DEFERRED_TO_AI",
      pendingQuestion: "可選：A、B", fallbackMessages: [{ type: "text", text: "請點選下方提供的選項。" }] });
    const { POST } = await import("@/app/api/line/webhook/route");
    await POST(postReq({ destination: "D_hsinchu", events: [{ webhookEventId: "evt-fb-limited", type: "message", replyToken: "reply-fb",
      source: { type: "user", userId: "U-hsinchu-store" }, message: { type: "text", id: "fb-limited", text: "隨便問問" } }] }));
    expect(replyMessageMock).not.toHaveBeenCalled(); // the store AI already replied with the limit notice
  });

  it.each(["NOT_SERVING", "FAILED_BEFORE_ANSWER"])("sends the flow's own reply when the AI ends up not answering (%s)", async (outcome) => {
    handleStoreAiLineTextMock.mockResolvedValueOnce(outcome);
    digitalButlerHandleTextMock.mockResolvedValueOnce({ handled: false, messages: [], outcome: "DEFERRED_TO_AI",
      pendingQuestion: "可選：A、B", fallbackMessages: [{ type: "text", text: "請點選下方提供的選項。" }] });
    const { POST } = await import("@/app/api/line/webhook/route");
    await POST(postReq({ destination: "D_hsinchu", events: [{ webhookEventId: `evt-fb-${outcome}`, type: "message", replyToken: "reply-fb",
      source: { type: "user", userId: "U-hsinchu-store" }, message: { type: "text", id: `fb-${outcome}`, text: "隨便問問" } }] }));
    expect(replyMessageMock).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(replyMessageMock.mock.calls[0])).toContain("請點選下方提供的選項。");
  });

  // 六色汗案例 (#1717): a keyword moved into a LINE 自動回覆 flow is answered by the flow once; the store AI is not asked.
  it("answers a rule keyword with the flow's reply only, never also with the store AI", async () => {
    digitalButlerHandleTextMock.mockResolvedValueOnce({ handled: true, outcome: "COMPLETED", messages: [{ type: "text", text: SIX_TEXT }] });
    const { POST } = await import("@/app/api/line/webhook/route");
    await POST(postReq({ destination: "D_hsinchu", events: [{ webhookEventId: "evt-rule", type: "message", replyToken: "reply-rule",
      source: { type: "user", userId: "U-hsinchu-store" }, message: { type: "text", id: "rule", text: "六色汗案例" } }] }));
    expect(replyMessageMock).toHaveBeenCalledTimes(1);
    expect(replyMessageMock.mock.calls[0][2]).toEqual([{ type: "text", text: SIX_TEXT }]);
    for (const link of SIX_LINKS) expect(JSON.stringify(replyMessageMock.mock.calls[0][2])).toContain(JSON.stringify(link).slice(1, -1));
    expect(handleStoreAiLineTextMock).not.toHaveBeenCalled();
  });

  // Once the model was asked a tool may have run, and a reply attempt may have used the token: nothing more is sent.
  it.each(["ERROR", "REPLY_FAILED", "WAITED", "HUMAN_HANDOFF", "DUPLICATE"])("sends no second reply after the AI took the message (%s)", async (outcome) => {
    handleStoreAiLineTextMock.mockResolvedValueOnce(outcome);
    digitalButlerHandleTextMock.mockResolvedValueOnce({ handled: false, messages: [], outcome: "DEFERRED_TO_AI",
      pendingQuestion: "可選：A、B", fallbackMessages: [{ type: "text", text: "請點選下方提供的選項。" }] });
    const { POST } = await import("@/app/api/line/webhook/route");
    await POST(postReq({ destination: "D_hsinchu", events: [{ webhookEventId: `evt-nofb-${outcome}`, type: "message", replyToken: "reply-fb",
      source: { type: "user", userId: "U-hsinchu-store" }, message: { type: "text", id: `nofb-${outcome}`, text: "隨便問問" } }] }));
    expect(replyMessageMock).not.toHaveBeenCalled();
  });

  it("never offers the AI hand-over in a group chat", async () => {
    const { POST } = await import("@/app/api/line/webhook/route");
    await POST(postReq({ destination: "D_hsinchu", events: [{ webhookEventId: "evt-group", type: "message", replyToken: "reply-group",
      source: { type: "group", groupId: "G1", userId: "U-hsinchu-store" }, message: { type: "text", id: "g", text: "有人在嗎" } }] }));
    const call = digitalButlerHandleTextMock.mock.calls.at(-1)?.[0] as { deferToAi?: unknown } | undefined;
    expect(call?.deferToAi).toBeUndefined();
    expect(handleStoreAiLineTextMock).not.toHaveBeenCalled();
  });

  it("C: a customer's image in a one-to-one chat goes to the store AI; groups and external content do not", async () => {
    const { POST } = await import("@/app/api/line/webhook/route");
    handleStoreAiLineTextMock.mockResolvedValueOnce("REPLIED");
    await POST(postReq({ destination: "D_hsinchu", events: [{ webhookEventId: "evt-img", type: "message", replyToken: "reply-img", timestamp: 1,
      source: { type: "user", userId: "U-hsinchu-store" }, message: { type: "image", id: "600001", contentProvider: { type: "line" } } }] }));
    expect(handleStoreAiLineTextMock).toHaveBeenCalledWith(expect.objectContaining({ image: { messageId: "600001" }, replyToken: "reply-img",
      webhookEventId: "evt-img", sourceType: "user" }));
    handleStoreAiLineTextMock.mockClear();
    await POST(postReq({ destination: "D_hsinchu", events: [
      { webhookEventId: "evt-img-g", type: "message", replyToken: "r", source: { type: "group", groupId: "G1", userId: "U-hsinchu-store" }, message: { type: "image", id: "600002" } },
      { webhookEventId: "evt-img-x", type: "message", replyToken: "r", source: { type: "user", userId: "U-hsinchu-store" },
        message: { type: "image", id: "600003", contentProvider: { type: "external" } } },
    ] }));
    expect(handleStoreAiLineTextMock).not.toHaveBeenCalled();
  });

  it("keeps other stores on their existing Butler flow", async () => {
    const { POST } = await import("@/app/api/line/webhook/route");
    await POST(postReq({ destination: "D_hsinchu", events: [{ type: "message", replyToken: "reply-entry", source: { type: "user", userId: "U-hsinchu-store" }, message: { type: "text", id: "entry", text: "開始體驗預約" } }] }));
    expect(createTrialBookingChatLinkMock).not.toHaveBeenCalled();
    expect(digitalButlerHandleTextMock).toHaveBeenCalled();
  });

  it.each(["linked", "invalid", "conflict", "unavailable"])("handles trial notification setup before Digital Butler: %s", async status => {
    mockPrisma.store.findUnique.mockResolvedValue({ slug: "zhubei" });
    claimTrialNotificationSetupMock.mockResolvedValueOnce(status);
    const token = "ab".repeat(32);
    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq({
      destination: "D_hsinchu",
      events: [{ type: "message", replyToken: "reply-setup", source: { type: "user", userId: "U-hsinchu-store" }, message: { type: "text", id: "setup", text: `體驗通知 ${token}` } }],
    }));
    expect(res.status).toBe(200);
    expect(claimTrialNotificationSetupMock).toHaveBeenCalledWith("store-hsinchu", "U-hsinchu-store", token);
    expect(digitalButlerHandleTextMock).not.toHaveBeenCalled();
    expect(replyMessageMock).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(consoleLogSpy.mock.calls)).not.toContain(token);
  });

  it("continues an active Digital Butler flow after synchronizing phone binding", async () => {
    digitalButlerHandleTextMock.mockResolvedValueOnce({
      handled: true,
      messages: [{ type: "text", text: "請問您想了解哪一項服務？" }],
      outcome: "WAITING_INPUT",
    });
    mockPrisma.customer.findMany.mockResolvedValueOnce([{
      id: "customer-hsinchu",
      userId: null,
      lineUserId: null,
    }]);
    mockPrisma.customer.updateMany.mockResolvedValueOnce({ count: 1 });

    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq({
      destination: "D_hsinchu",
      events: [{
        type: "message",
        replyToken: "reply-token-phone",
        source: { type: "user", userId: "U-hsinchu-store" },
        message: { type: "text", id: "message-phone-answer", text: "0912345678" },
        timestamp: 1_721_234_567_890,
      }],
    }));

    expect(res.status).toBe(200);
    expect(digitalButlerHandleTextMock).toHaveBeenCalledWith({
      storeId: "store-hsinchu",
      provider: "LINE",
      channelAccountId: "D_hsinchu",
      senderId: "U-hsinchu-store",
      text: "0912345678",
      webhookEventId: undefined,
      messageId: "message-phone-answer",
      occurredAt: new Date(1_721_234_567_890),
      beforeFixedReply: expect.any(Function),
    });
    expect(bindLineToCustomerInStoreMock).not.toHaveBeenCalled();
    expect(replyMessageMock).toHaveBeenCalledTimes(1);
    expect(replyMessageMock).toHaveBeenCalledWith(
      "store-hsinchu",
      "reply-token-phone",
      [{ type: "text", text: "請問您想了解哪一項服務？",
        quickReply: { items: expect.arrayContaining([
          expect.objectContaining({ action: { type: "message", label: "聯絡真人", text: "真人客服" } }),
          expect.objectContaining({ action: { type: "message", label: "結束自動回覆", text: "結束" } }),
        ]) },
      }],
    );
  });

  it("drops an already-prepared active-flow reply after cancellation wins the outbound guard", async () => {
    digitalButlerHandleTextMock.mockResolvedValueOnce({
      handled: true,
      messages: [{ type: "text", text: "舊的下一題" }],
      outcome: "WAITING_INPUT",
      replyGuard: { conversationId: "conversation-1", requiresActiveConversation: true },
    });
    digitalButlerDeliverReplyIfActiveMock.mockResolvedValueOnce(false);
    const body = {
      destination: "D_hsinchu",
      events: [{
        type: "message",
        replyToken: "reply-token-old-question",
        source: { userId: "U-hsinchu-store" },
        message: { id: "message-old-question", type: "text", text: "繼續" },
        timestamp: 1_721_234_567_890,
      }],
    };

    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq(body));

    expect(res.status).toBe(200);
    expect(digitalButlerDeliverReplyIfActiveMock).toHaveBeenCalledWith(
      "store-hsinchu",
      "conversation-1",
      expect.any(Function),
    );
    expect(replyMessageMock).not.toHaveBeenCalled();
  });

  it("sends a successful cancellation acknowledgement once without applying the active-flow reply guard", async () => {
    digitalButlerHandleTextMock.mockResolvedValueOnce({
      handled: true,
      messages: [{ type: "text", text: "好的，已停止目前流程。" }],
      outcome: "CANCELLED_BY_USER",
    });
    const body = {
      destination: "D_hsinchu",
      events: [{
        type: "message",
        replyToken: "reply-token-cancel",
        source: { userId: "U-hsinchu-store" },
        message: { id: "message-cancel", type: "text", text: "停" },
        timestamp: 1_721_234_567_890,
      }],
    };

    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq(body));

    expect(res.status).toBe(200);
    expect(digitalButlerDeliverReplyIfActiveMock).not.toHaveBeenCalled();
    expect(replyMessageMock).toHaveBeenCalledTimes(1);
    expect(replyMessageMock).toHaveBeenCalledWith(
      "store-hsinchu",
      "reply-token-cancel",
      [{ type: "text", text: "好的，已停止目前流程。" }],
    );
  });

  it("keeps standalone phone binding behavior when Digital Butler does not handle the message", async () => {
    digitalButlerHandleTextMock.mockResolvedValueOnce({
      handled: false,
      messages: [],
      outcome: "NO_MATCH",
    });
    mockPrisma.customer.findMany.mockResolvedValueOnce([{
      id: "customer-hsinchu",
      userId: null,
      lineUserId: null,
    }]);
    mockPrisma.customer.updateMany.mockResolvedValueOnce({ count: 1 });

    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq({
      destination: "D_hsinchu",
      events: [{
        type: "message",
        replyToken: "reply-token-phone",
        source: { type: "user", userId: "U-hsinchu-store" },
        message: { type: "text", id: "message-standalone-phone", text: "0912345678" },
        timestamp: 1_721_234_567_890,
      }],
    }));

    expect(res.status).toBe(200);
    expect(replyMessageMock).toHaveBeenCalledTimes(1);
    expect(replyMessageMock).toHaveBeenCalledWith(
      "store-hsinchu",
      "reply-token-phone",
      [{ type: "text", text: "LINE 通知設定完成！請保持本店官方帳號為好友且未封鎖，以接收預約提醒與方案通知。" }],
    );
  });

  it("binds notifications for an unregistered customer without mutating login identity", async () => {
    mockPrisma.customer.findMany.mockResolvedValueOnce([{
      id: "customer-hsinchu",
      userId: null,
      lineUserId: null,
    }]);
    mockPrisma.customer.updateMany.mockResolvedValueOnce({ count: 1 });

    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq({
      destination: "D_hsinchu",
      events: [{
        type: "message",
        replyToken: "reply-token-phone",
        source: { type: "user", userId: "U-hsinchu-store" },
        message: { type: "text", id: "message-1", text: "0912345678" },
        timestamp: 1_721_234_567_890,
      }],
    }));

    expect(res.status).toBe(200);
    expect(bindLineToCustomerInStoreMock).not.toHaveBeenCalled();
    expect(captureStoreMemberConnectionMock).not.toHaveBeenCalled();
    expect(mockPrisma.customer.updateMany).toHaveBeenCalledOnce();
    expect(replyMessageMock).toHaveBeenCalledWith(
      "store-hsinchu",
      "reply-token-phone",
      [{ type: "text", text: "LINE 通知設定完成！請保持本店官方帳號為好友且未封鎖，以接收預約提醒與方案通知。" }],
    );
  });

  it("phone binding is recorded as phone-only and its reply carries no member link", async () => {
    mockPrisma.customer.findMany.mockResolvedValueOnce([{ id: "customer-hsinchu", userId: "member-user", lineUserId: null }]);
    mockPrisma.customer.updateMany.mockResolvedValueOnce({ count: 1 });

    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq({
      destination: "D_hsinchu",
      events: [{ type: "message", replyToken: "reply-token-phone", source: { type: "user", userId: "U-hsinchu-store" },
        message: { type: "text", id: "message-member-phone", text: "0912345678" }, timestamp: 1_721_234_567_890 }],
    }));

    expect(res.status).toBe(200);
    expect(mockPrisma.customer.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ lineUserId: "U-hsinchu-store", lineLinkStatus: "LINKED", lineLinkSource: "PHONE" }) }));
    const text = (replyMessageMock.mock.calls.at(-1)![2] as Array<{ text: string }>)[0].text;
    expect(text).toContain("LINE 通知設定完成！");
    expect(text).not.toContain("liff.line.me");
  });

  it("re-sending the phone from the same LINE never downgrades an existing trusted source", async () => {
    mockPrisma.customer.findMany.mockResolvedValueOnce([{ id: "customer-hsinchu", userId: null, lineUserId: "U-hsinchu-store" }]);
    mockPrisma.customer.updateMany.mockResolvedValueOnce({ count: 1 });
    const { POST } = await import("@/app/api/line/webhook/route");
    await POST(postReq({
      destination: "D_hsinchu",
      events: [{ type: "message", replyToken: "reply-token-phone", source: { type: "user", userId: "U-hsinchu-store" },
        message: { type: "text", id: "message-resend-phone", text: "0912345678" }, timestamp: 1_721_234_567_890 }],
    }));
    expect(mockPrisma.customer.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.not.objectContaining({ lineLinkSource: expect.anything() }) }));
  });

  it("rejects invalid per-store signatures before handling events", async () => {
    verifyLineSignatureMock.mockReturnValueOnce(false);
    const body = {
      destination: "D_hsinchu",
      events: [
        {
          type: "follow",
          replyToken: "reply-token-1",
          source: { type: "user", userId: "U_hsinchu_customer" },
        },
      ],
    };

    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq(body));

    expect(res.status).toBe(401);
    expect(replyMessageMock).not.toHaveBeenCalled();
  });

  it("replies with the plan Flex Message for the exact trigger text", async () => {
    const body = {
      destination: "D_hsinchu",
      events: [
        {
          type: "message",
          replyToken: "reply-token-plan",
          source: { type: "user", userId: "U_hsinchu_customer" },
          message: { type: "text", id: "message-plan", text: "找到適合方案" },
        },
      ],
    };

    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq(body));

    expect(res.status).toBe(200);
    expect(replyMessageMock).toHaveBeenCalledWith("store-hsinchu", "reply-token-plan", [
      expect.objectContaining({
        type: "flex",
        altText: "找到適合你的方案",
        contents: expect.objectContaining({
          body: expect.objectContaining({
            contents: expect.arrayContaining([
              expect.objectContaining({ text: "找到適合你的方案" }),
            ]),
          }),
          footer: expect.objectContaining({
            contents: expect.arrayContaining([
              expect.objectContaining({
                action: expect.objectContaining({ uri: "https://steam-butler-check.vercel.app/" }),
              }),
              expect.objectContaining({
                action: expect.objectContaining({ text: "我想了解適合我的方案" }),
              }),
            ]),
          }),
        }),
      }),
    ]);
  });

  it("returns 200 for LINE webhook verification events without replying", async () => {
    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq({ destination: "D_hsinchu", events: [] }));

    expect(res.status).toBe(200);
    expect(replyMessageMock).not.toHaveBeenCalled();
  });

  it("handles the brand destination without querying a Store", async () => {
    vi.stubEnv("STEAM_BUTLER_LINE_DESTINATION", "D_brand_support");
    vi.stubEnv("STEAM_BUTLER_LINE_CHANNEL_SECRET", "brand-secret-value");
    vi.stubEnv("STEAM_BUTLER_LINE_CHANNEL_ACCESS_TOKEN", "brand-access-token-value");
    verifySteamButlerLineSignatureMock.mockReturnValueOnce(true);
    const body = {
      destination: "D_brand_support",
      events: [
        {
          type: "message",
          replyToken: "reply-token-brand-plan",
          message: { type: "text", id: "message-brand-plan", text: "找到適合方案" },
        },
      ],
    };

    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq(body, "brand-signature"));

    expect(res.status).toBe(200);
    expect(verifySteamButlerLineSignatureMock).toHaveBeenCalledWith(JSON.stringify(body), "brand-signature");
    expect(mockPrisma.store.findFirst).not.toHaveBeenCalled();
    expect(replySteamButlerMessageMock).toHaveBeenCalledWith("reply-token-brand-plan", [
      expect.objectContaining({ type: "flex", altText: "找到適合你的方案" }),
    ]);
    expect(brandLogEvents()).toEqual(expect.arrayContaining([
      { event: "brand_line_destination_matched" },
      { event: "brand_line_signature_valid" },
      { event: "brand_line_text_received", textLength: "找到適合方案".length },
      { event: "brand_line_command_matched", command: "show_plan" },
      { event: "brand_line_reply_attempted" },
      { event: "brand_line_reply_success" },
    ]));

    const logs = JSON.stringify(brandLogEvents());
    expect(logs).not.toContain("D_brand_support");
    expect(logs).not.toContain("reply-token-brand-plan");
    expect(logs).not.toContain("找到適合方案");
    expect(logs).not.toContain("brand-secret-value");
    expect(logs).not.toContain("brand-access-token-value");
  });

  it("falls back to the existing Store flow when the brand signature is invalid", async () => {
    vi.stubEnv("STEAM_BUTLER_LINE_DESTINATION", "D_brand_support");
    const body = {
      destination: "D_hsinchu",
      events: [{
        type: "follow",
        replyToken: "reply-token",
        source: { type: "user", userId: "U_hsinchu_customer" },
      }],
    };

    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq(body, "store-signature"));

    expect(res.status).toBe(200);
    expect(mockPrisma.store.findMany).toHaveBeenCalledWith({
      where: { lineDestination: "D_hsinchu" },
      select: { id: true }, take: 2,
    });
    expect(verifyLineSignatureMock).toHaveBeenCalledWith(
      "store-hsinchu",
      JSON.stringify(body),
      "store-signature",
    );
    expect(replySteamButlerMessageMock).not.toHaveBeenCalled();
  });

  it("handles a valid brand signature even when destination does not match", async () => {
    vi.stubEnv("STEAM_BUTLER_LINE_DESTINATION", "D_brand_support");
    verifySteamButlerLineSignatureMock.mockReturnValueOnce(true);
    const body = {
      destination: "D_stale_brand_destination",
      events: [{
        type: "message",
        replyToken: "reply-token-brand-plan",
        message: { type: "text", text: "找到適合方案" },
      }],
    };

    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq(body, "brand-signature"));

    expect(res.status).toBe(200);
    expect(mockPrisma.store.findFirst).not.toHaveBeenCalled();
    expect(replySteamButlerMessageMock).toHaveBeenCalledOnce();
    expect(brandLogEvents()).toEqual(expect.arrayContaining([
      { event: "brand_line_signature_valid" },
      { event: "brand_line_destination_mismatch", destination: "masked" },
      { event: "brand_line_command_matched", command: "show_plan" },
      { event: "brand_line_reply_success" },
    ]));
    expect(JSON.stringify(brandLogEvents())).not.toContain("D_stale_brand_destination");
  });

  it("does not reply to non-whitelisted brand text", async () => {
    vi.stubEnv("STEAM_BUTLER_LINE_DESTINATION", "D_brand_support");
    verifySteamButlerLineSignatureMock.mockReturnValueOnce(true);
    const body = {
      destination: "D_brand_support",
      events: [{ type: "message", replyToken: "reply-token", message: { type: "text", text: "其他文字" } }],
    };

    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq(body));

    expect(res.status).toBe(200);
    expect(mockPrisma.store.findFirst).not.toHaveBeenCalled();
    expect(replySteamButlerMessageMock).not.toHaveBeenCalled();
    expect(brandLogEvents()).toEqual(expect.arrayContaining([
      { event: "brand_line_text_received", textLength: "其他文字".length },
      { event: "brand_line_command_ignored" },
    ]));
    expect(JSON.stringify(brandLogEvents())).not.toContain("其他文字");
  });

  it("logs only sanitized status and error type when a brand reply fails", async () => {
    vi.stubEnv("STEAM_BUTLER_LINE_DESTINATION", "D_brand_support");
    verifySteamButlerLineSignatureMock.mockReturnValueOnce(true);
    replySteamButlerMessageMock.mockResolvedValueOnce({
      success: false,
      error: "sensitive upstream response body",
      httpStatus: 401,
      errorType: "line_api_rejected",
    });
    const body = {
      destination: "D_brand_support",
      events: [{
        type: "message",
        replyToken: "reply-token-brand-plan",
        message: { type: "text", text: "找到適合方案" },
      }],
    };

    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq(body));

    expect(res.status).toBe(200);
    expect(brandLogEvents()).toContainEqual({
      event: "brand_line_reply_failed",
      httpStatus: 401,
      errorType: "line_api_rejected",
    });
    const logs = JSON.stringify(brandLogEvents());
    expect(logs).not.toContain("sensitive upstream response body");
    expect(logs).not.toContain("D_brand_support");
    expect(logs).not.toContain("reply-token-brand-plan");
    expect(logs).not.toContain("找到適合方案");
  });

  it("returns 200 for signed brand verification events without querying a Store", async () => {
    vi.stubEnv("STEAM_BUTLER_LINE_DESTINATION", "D_brand_support");
    verifySteamButlerLineSignatureMock.mockReturnValueOnce(true);
    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq({ destination: "D_brand_support", events: [] }));

    expect(res.status).toBe(200);
    expect(mockPrisma.store.findFirst).not.toHaveBeenCalled();
    expect(replySteamButlerMessageMock).not.toHaveBeenCalled();
  });

  it("safely ignores events whose destination does not map to a store", async () => {
    mockPrisma.store.findFirst.mockResolvedValueOnce(null);
    const body = {
      destination: "D_unmapped",
      events: [
        {
          type: "message",
          replyToken: "reply-token-plan",
          source: { type: "user", userId: "U_customer" },
          message: { type: "text", id: "message-plan", text: "找到適合方案" },
        },
      ],
    };

    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq(body));

    expect(res.status).toBe(200);
    expect(verifyLineSignatureMock).not.toHaveBeenCalled();
    expect(replyMessageMock).not.toHaveBeenCalled();
  });

  it("does not enter phone binding when the hsinchu signature is unavailable", async () => {
    verifyLineSignatureMock.mockReturnValueOnce(false);
    const body = {
      destination: "D_hsinchu",
      events: [
        {
          type: "message",
          replyToken: "reply-token-phone",
          source: { type: "user", userId: "U_hsinchu_customer" },
          message: { type: "text", text: "0912345678" },
        },
      ],
    };

    const { POST } = await import("@/app/api/line/webhook/route");
    const res = await POST(postReq(body));

    expect(res.status).toBe(401);
    expect(bindLineToCustomerInStoreMock).not.toHaveBeenCalled();
    expect(replyMessageMock).not.toHaveBeenCalled();
  });
  it.each(["group", "room"])("never starts fixed reply ownership or AI for a %s message", async (sourceType) => {
    digitalButlerHandleTextMock.mockImplementationOnce(async (input) => {
      expect(await (input as { beforeFixedReply: () => Promise<boolean> }).beforeFixedReply()).toBe(false);
      return { handled: false, messages: [], outcome: "FIXED_REPLY_NOT_OWNED" };
    });
    const { POST } = await import("@/app/api/line/webhook/route");
    const result = await POST(postReq({ destination: "D_hsinchu", events: [{ type: "message", webhookEventId: "fixed-group", replyToken: "not-used",
      source: { type: sourceType, userId: "U-hsinchu-store" }, message: { type: "text", id: "123456789", text: "服務案例" } }] }));
    expect(result.status).toBe(200);
    expect(handleStoreAiLineTextMock).not.toHaveBeenCalled(); expect(replyMessageMock).not.toHaveBeenCalled();
  });

});
