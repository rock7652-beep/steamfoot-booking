import { beforeEach, describe, expect, it, vi } from "vitest";

const { pushMessage, recipientFindMany, supportLead } = vi.hoisted(() => ({
  pushMessage: vi.fn(),
  recipientFindMany: vi.fn(),
  supportLead: vi.fn(),
}));

vi.mock("@/server/services/human-support-handoff", () => ({
  HUMAN_SUPPORT_COMPLETION_ACTION_KEY: "__human_support_handoff__",
}));
vi.mock("@/lib/base-url", () => ({ deriveBaseUrl: () => "https://www.steamfoot.com" }));
vi.mock("@/lib/line", () => ({ pushMessage }));
vi.mock("@/lib/db", () => ({
  prisma: {
    store: { findUnique: vi.fn(async () => ({ managerRecipientsMigrated: true })) },
    storeLineNotificationRecipient: {
      findMany: recipientFindMany,
      findFirst: vi.fn(async () => ({ lineUserId: "Umanager123", displayName: "店長", preferences: {} })),
    },
    digitalButlerLead: { findFirst: supportLead },
    managerNotificationLog: { create: vi.fn(async ({ data }) => ({...data,createdAt:new Date()})), update: vi.fn() },
  },
}));

import {
  buildStoreManagerNotificationMessage,
  notifyStoreManagerOnLine,
  resolveStoreManagerLineRecipient,
} from "@/server/services/store-manager-line-notifications";

describe("store manager LINE notifications", () => {
  it("course attendance and digest link to the same course store without implying a deduction", () => {
    const reminder = buildStoreManagerNotificationMessage({ type: "INCOMPLETE_SERVICE_REMINDER", courseSessionId: "class-a", eventKey: "test", storeId: "course", storeSlug: "course-store", bookingId: "booking-a", customerName: "Test learner", bookingDate: "2026-09-17", slotTime: "09:00" })[0].text;
    expect(reminder).toContain("課程出席尚未處理");
    expect(reminder).toContain("/s/course-store/admin/dashboard/courses?date=2026-09-17");
    expect(reminder).not.toContain("/bookings?"); expect(reminder).not.toContain("扣點");
    const digest = buildStoreManagerNotificationMessage({ type: "DAILY_ACTION_DIGEST", course: true, eventKey: "digest", storeId: "course", storeSlug: "course-store", pendingPaymentCount: 2, incompleteServiceCount: 3 })[0].text;
    expect(digest).toContain("昨日待處理出席：3 人次");
    expect(digest).toContain("/s/course-store/admin/dashboard/courses");
  });
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.LINE_MANAGER_USER_ID_ZHUBEI;
    recipientFindMany.mockResolvedValue([]);
  });

  it.each([
    [{ customerDisplayName: "測試顧客", customerReference: "客服-1234", submittedAnswers: { handoffReason: "STEAMFOOT_POST_VISIT_CARE", note: "test private feedback" } }, "顧客：測試顧客"],
    [{ customerDisplayName: null, customerReference: "客服-1234", submittedAnswers: null }, "顧客：客服-1234"],
  ])("identifies the pending support customer and links straight to their case", async (lead, label) => {
    supportLead.mockResolvedValueOnce(lead);
    recipientFindMany.mockResolvedValueOnce([{ id: "manager", lineUserId: "Umanager123", preferences: { support: true } }]);
    pushMessage.mockResolvedValueOnce({ success: true });
    await notifyStoreManagerOnLine({
      type: "HUMAN_SUPPORT_REQUESTED", storeId: "store-a", storeSlug: "taichung",
      leadId: "test-case", provider: "LINE", eventKey: "human-support-requested:test-case",
    });
    expect(supportLead).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "test-case", storeId: "store-a", completionActionKey: "__human_support_handoff__" },
      select: { customerDisplayName: true, customerReference: true, submittedAnswers: true },
    }));
    const card = JSON.stringify(pushMessage.mock.lastCall?.[2]);
    expect(card).toContain(label);
    if (lead.submittedAnswers) expect(card).toContain("需求：體驗後關懷，顧客已同意由店長一對一回覆");
    expect(card).not.toContain("test private feedback");
    expect(card).toContain("/s/taichung/admin/dashboard/digital-butler/leads?leadId=test-case");
    expect(card).not.toContain("handoff=waiting");
  });

  it("resolves one store-scoped manager recipient", () => {
    process.env.LINE_MANAGER_USER_ID_ZHUBEI = " Umanager123 ";
    expect(resolveStoreManagerLineRecipient("zhubei")).toBe("Umanager123");
    expect(resolveStoreManagerLineRecipient("taichung")).toBeNull();
  });

  it("renders a public trial notification with an actionable deep link", () => {
    const messages = buildStoreManagerNotificationMessage({
      type: "PUBLIC_TRIAL_BOOKING_CREATED",
      eventKey: "booking:booking_1",
      storeId: "store_1",
      storeSlug: "zhubei",
      customerName: "王小美",
      phone: "0912345678",
      bookingId: "booking_1",
      bookingDate: "2026-07-30",
      slotTime: "14:00",
      people: 2,
      expectedAmount: 998,
    });

    expect(messages).toEqual([{
      type: "text",
      text: expect.stringContaining("🎉 新體驗預約"),
    }]);
    expect(messages[0]).toMatchObject({
      text: expect.stringContaining("應收：NT$998"),
    });
    expect(messages[0]).toMatchObject({
      text: expect.stringContaining("/s/zhubei/admin/dashboard/bookings?bookingId=booking_1"),
    });
  });

  it("renders a lead notification with a direct store-scoped deep link", () => {
    const [message] = buildStoreManagerNotificationMessage({
      type: "DIGITAL_BUTLER_LEAD_CREATED",
      eventKey: "lead:lead_1",
      storeId: "store_1",
      storeSlug: "zhubei",
      customerName: "蔡小姐",
      phone: "0934487682",
      leadId: "lead_1",
      provider: "LINE",
      requestType: "預約體驗",
      storeName: "暖暖蒸足",
    });

    expect(message).toMatchObject({
      text: expect.stringContaining("/s/zhubei/admin/dashboard/digital-butler/leads?leadId=lead_1"),
    });
  });

  it("skips safely when the manager recipient is not configured", async () => {
    const result = await notifyStoreManagerOnLine({
      type: "DIGITAL_BUTLER_LEAD_CREATED",
      eventKey: "lead:lead_1",
      storeId: "store_1",
      storeSlug: "zhubei",
      customerName: "王小美",
      phone: "0912345678",
      leadId: "lead_1",
      provider: "LINE",
      requestType: "預約體驗",
      storeName: "竹北店",
    });

    expect(result).toEqual({ status: "skipped", reason: "recipient_not_configured" });
    expect(pushMessage).not.toHaveBeenCalled();
  });

  it("sends through the booking store LINE channel", async () => {
    process.env.LINE_MANAGER_USER_ID_ZHUBEI = "Umanager123";
    recipientFindMany.mockResolvedValue([{ id: "r1", lineUserId: "Umanager123", preferences: {} }]);
    pushMessage.mockResolvedValue({ success: true });

    const result = await notifyStoreManagerOnLine({
      type: "TRANSFER_PENDING_CONFIRMATION",
      eventKey: "payment:payment_1",
      storeId: "store_1",
      storeSlug: "zhubei",
      customerName: "林小姐",
      paymentId: "payment_1",
      planName: "首次體驗",
      amount: 499,
      lastFourDigits: "1234",
    });

    expect(result).toEqual({ status: "sent", sentCount: 1, failedCount: 0 });
    expect(pushMessage).toHaveBeenCalledWith(
      "store_1",
      "Umanager123",
      [expect.objectContaining({ type: "flex", altText: expect.stringContaining("💰 等待確認入帳") })],
      expect.any(String),
      expect.any(Date),
    );
  });

  it("notifies every active recipient in the same store", async () => {
    recipientFindMany.mockResolvedValue([
      { lineUserId: "Uowner" },
      { lineUserId: "Upartner" },
    ]);
    pushMessage.mockResolvedValue({ success: true });

    const result = await notifyStoreManagerOnLine({
      type: "DIGITAL_BUTLER_LEAD_CREATED",
      eventKey: "lead:lead_1",
      storeId: "store_1",
      storeSlug: "zhubei",
      customerName: "王小美",
      phone: "0912345678",
      leadId: "lead_1",
      provider: "LINE",
      requestType: "預約體驗",
      storeName: "竹北店",
    });

    expect(result).toEqual({ status: "sent", sentCount: 2, failedCount: 0 });
    expect(pushMessage).toHaveBeenCalledTimes(2);
    expect(recipientFindMany).toHaveBeenCalledWith({ where: { storeId: "store_1", isActive: true, lineUserId: { not: null } } });
  });

  it("returns failed without throwing into the business flow", async () => {
    process.env.LINE_MANAGER_USER_ID_ZHUBEI = "Umanager123";
    recipientFindMany.mockResolvedValue([{ id: "r1", preferences: {} }]);
    pushMessage.mockResolvedValue({ success: false, error: "LINE API 400" });

    const result = await notifyStoreManagerOnLine({
      type: "DIGITAL_BUTLER_LEAD_CREATED",
      eventKey: "lead:lead_1",
      storeId: "store_1",
      storeSlug: "zhubei",
      customerName: "王小美",
      phone: "0912345678",
      leadId: "lead_1",
      provider: "LINE",
      requestType: "預約體驗",
      storeName: "竹北店",
    });

    expect(result).toEqual({ status: "failed", error: "LINE 傳送失敗，請查看發送紀錄", reasons: ["LINE_REJECTED"], attempted: true });
  });

  it("uses the Messenger source in a Messenger lead notification", () => {
    const messages = buildStoreManagerNotificationMessage({
      type: "DIGITAL_BUTLER_LEAD_CREATED",
      eventKey: "lead:lead_messenger",
      storeId: "store_1",
      storeSlug: "zhubei",
      customerName: "王小美",
      phone: "0912345678",
      leadId: "lead_messenger",
      provider: "MESSENGER",
      requestType: "請店家聯絡",
      storeName: "竹北店",
    });

    expect(messages[0]).toMatchObject({
      text: expect.stringContaining("來源：Messenger 自動回覆"),
    });
    expect(messages[0]).not.toMatchObject({
      text: expect.stringContaining("來源：LINE 自動回覆"),
    });
    expect(messages[0]).toMatchObject({
      text: expect.stringContaining("需求：請店家聯絡"),
    });
    expect(messages[0]).toMatchObject({
      text: expect.stringContaining("店別：竹北店"),
    });
  });

  it("links unresolved human-support notifications directly to the waiting-support list", () => {
    const messages = buildStoreManagerNotificationMessage({
      type: "DAILY_ACTION_DIGEST",
      eventKey: "daily-action-digest:store_1:2026-08-01",
      storeId: "store_1",
      storeSlug: "zhubei",
      pendingPaymentCount: 0,
      incompleteServiceCount: 0,
      waitingSupportCount: 1,
    });

    expect(messages[0]).toMatchObject({
      text: expect.stringContaining("/s/zhubei/admin/dashboard/digital-butler/leads?handoff=waiting"),
    });
  });

  it("includes at most five safe human-support details in the daily digest", () => {
    const details = Array.from({ length: 6 }, (_, index) => ({
      name: `顧客 #${index + 1}`,
      provider: index % 2 ? "MESSENGER" : "LINE",
      lastMessageAt: new Date("2026-08-02T15:05:00.000Z"),
    }));
    const [message] = buildStoreManagerNotificationMessage({
      type: "DAILY_ACTION_DIGEST", eventKey: "digest", storeId: "store_1", storeSlug: "zhubei",
      pendingPaymentCount: 0, incompleteServiceCount: 0, waitingSupportCount: 6, waitingSupportDetails: details,
    });
    expect(message).toMatchObject({ type: "text", text: expect.stringContaining("顧客 #1") });
    const text = (message as { type: "text"; text: string }).text;
    expect(text).not.toContain("顧客 #6");
    expect(text).toContain("想找真人客服");
    expect(text).not.toContain("U123");
  });
});

describe("AI butler manager notice", () => {
  it("leads with the event, then customer, booking, request, result and next step; no audit details", async () => {
    const { buildStoreManagerNotificationMessage } = await import("@/server/services/store-manager-line-notifications");
    const { toLocalDateStr } = await import("@/lib/date-utils");
    const [message] = buildStoreManagerNotificationMessage({ type: "AI_BUTLER_BOOKING_CHANGE", eventKey: "ai-late:bk:10", storeId: "s", storeSlug: "zhubei",
      bookingId: "bk", customerName: "王小明", bookingDate: toLocalDateStr(), slotTime: "16:00", people: 2, title: "顧客晚到通知",
      reason: "晚到 10 分鐘", outcome: "原預約維持不變", needsManager: true });
    expect(message.text.split("\n")).toEqual(["顧客晚到通知", "", "顧客：王小明", "今日 16:00・2 位", "晚到 10 分鐘", "原預約維持不變", "",
      "查看預約：https://www.steamfoot.com/s/zhubei/admin/dashboard/bookings?bookingId=bk"]);
    expect(message.text).not.toContain("操作者");
  });

  it("a customer need: category, who (non-member marked), what, recorded only, next step, where to look", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T04:00:00Z"));
    try {
    const { buildStoreManagerNotificationMessage } = await import("@/server/services/store-manager-line-notifications");
    const [guest] = buildStoreManagerNotificationMessage({ type: "CUSTOMER_REQUEST", eventKey: "customer-request:r1", storeId: "s", storeSlug: "zhubei",
      requestId: "r1", customerName: "謝小姐", categoryLabel: "活動報名", summary: "12/13 週年慶想參加", preferredDate: "2026-12-13", people: 2, updated: false });
    expect(guest.text.split("\n")).toEqual(["顧客需求｜活動報名", "", "顧客：謝小姐（尚未綁定會員）", "需求：12/13 週年慶想參加",
      "希望日期：12/13・2 位", "AI 已記錄需求，未承諾任何結果", "下一步：請在 LINE 官方帳號與顧客聯繫確認", "",
      "查看門市提醒：https://www.steamfoot.com/s/zhubei/admin/dashboard"]);
    const [member] = buildStoreManagerNotificationMessage({ type: "CUSTOMER_REQUEST", eventKey: "customer-request:r2:r1", storeId: "s", storeSlug: "zhubei",
      requestId: "r2", customerId: "c1", customerName: "王小明", categoryLabel: "特殊需求", summary: "想指定女性技師", updated: true });
    expect(member.text.split("\n")).toEqual(["顧客需求更新｜特殊需求", "", "顧客：王小明", "需求：想指定女性技師",
      "AI 已記錄需求，未承諾任何結果", "下一步：請與顧客聯繫確認", "", "查看顧客：https://www.steamfoot.com/s/zhubei/admin/dashboard/customers/c1"]);
    } finally { vi.useRealTimers(); }
  });

  it("a member's login confirmation is its own notice, never an AI-recorded customer need", async () => {
    const { buildStoreManagerNotificationMessage } = await import("@/server/services/store-manager-line-notifications");
    const [login] = buildStoreManagerNotificationMessage({ type: "CUSTOMER_REQUEST", eventKey: "customer-request:r3", storeId: "s", storeSlug: "zhubei",
      requestId: "r3", customerId: "c1", customerName: "王小明", categoryLabel: "會員登入待核對", summary: "請當面核對本人", updated: false, memberLoginReview: true });
    expect(login.text.split("\n")).toEqual(["會員登入待核對", "", "會員：王小明", "系統無法自動確認此 LINE 為本人，需門市當面核對",
      "下一步：請當面核對本人", "", "查看顧客：https://www.steamfoot.com/s/zhubei/admin/dashboard/customers/c1"]);
    expect(login.text).not.toMatch(/顧客需求|AI 已記錄/);
  });
});
