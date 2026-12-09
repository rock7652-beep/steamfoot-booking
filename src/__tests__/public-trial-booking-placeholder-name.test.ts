import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const STORE_ID = "store-zhubei";
const LINE_USER_ID = "U-line-customer";
const CUSTOMER_ID = "customer-gaoqiao";
const BOOKING_ID = "booking-gaoqiao";
const loginCustomer = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/public-trial-login-customer", () => ({ resolvePublicTrialLoginCustomer: loginCustomer }));

const state = vi.hoisted(() => ({
  customerName: "顧客",
  customerPhone: "0911689313",
  customerStoreId: "store-zhubei",
  customerLineUserId: "U-line-customer",
  customerLineLinkStatus: "LINKED",
  customerUpdateMany: vi.fn(),
  customerFindFirst: vi.fn(),
  customerCreate: vi.fn(),
  bookingFindFirst: vi.fn(),
  bookingAggregate: vi.fn(),
  bookingCreate: vi.fn(),
  lead: 30,
  transactionLead: 30,
  trialLinkUpdateMany: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    store: { findUnique: vi.fn(async () => ({ id: STORE_ID, slug: "zhubei" })) },
    customer: {
      findFirst: state.customerFindFirst,
      create: state.customerCreate,
      updateMany: state.customerUpdateMany,
    },
    booking: { findFirst: state.bookingFindFirst },
    shopConfig: { findUnique: vi.fn(async () => ({ customerBookingLeadMinutes: state.lead, bookingWindowDays: 14, bookingOpensAt: null, bookableUntilDate: null })) },
    $transaction: vi.fn(async (callback) => callback({
      shopConfig: { findUnique: vi.fn(async () => ({ customerBookingLeadMinutes: state.transactionLead })) },
      customer: { updateMany: state.customerUpdateMany },
      booking: { aggregate: state.bookingAggregate, create: state.bookingCreate },
      trialBookingLink: { updateMany: state.trialLinkUpdateMany },
    })),
  },
}));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: vi.fn(() => undefined),
    delete: vi.fn(),
  })),
}));
vi.mock("@/lib/date-utils", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/date-utils")>(),
  getNowTaipeiHHmm: () => "09:00",
  toLocalDateStr: () => "2026-08-13",
}));
vi.mock("@/lib/business-hours-resolver", () => ({
  applySlotOverrides: (rule: { slots: Array<{ startTime: string; capacity: number; isEnabled: boolean }> }) => rule.slots,
  loadDayBusinessHoursContext: vi.fn(async () => ({
    dateObj: new Date("2026-08-19T00:00:00.000Z"),
    rule: { closed: false, slots: [{ startTime: "10:00", capacity: 2, isEnabled: true }] },
    slotOverrides: [],
  })),
  enumerateMonthDates: vi.fn(),
  loadMonthBusinessHoursContext: vi.fn(),
}));
vi.mock("@/lib/shop-config", () => ({
  checkBookingLimit: vi.fn(async () => ({ allowed: true })),
  checkCustomerLimit: vi.fn(async () => ({ allowed: true })),
  getTrialSettings: vi.fn(async () => ({ trialEnabled: true, trialDefaultPrice: 499 })),
  isDutySchedulingEnabled: vi.fn(async () => false),
  isCustomerSlotWithinBookingWindow: vi.fn(() => true),
}));
vi.mock("@/lib/subscription-guard", () => ({ isStoreSubscriptionWriteBlocked: vi.fn(async () => false) }));
vi.mock("@/lib/store-operating-status", () => ({ isStoreBookable: vi.fn(async () => true) }));
vi.mock("@/server/services/public-trial-manager-notification", () => ({ notifyManagerOfPublicTrialBooking: vi.fn(async () => undefined) }));
vi.mock("@/server/services/trial-plan", () => ({ ensureTrialPlan: vi.fn(async () => ({ id: "trial-plan" })) }));
vi.mock("@/server/services/trial-booking-chat-link", () => ({
  resolveTrialBookingChatLink: vi.fn(async () => ({
    linkId: "trial-link",
    storeId: STORE_ID,
    channel: "LINE",
    chatIdentity: LINE_USER_ID,
  })),
}));
vi.mock("@/server/services/public-trial-line-customer", () => ({
  resolvePublicTrialLineCustomer: vi.fn(async () => ({
    status: "matched",
    customer: customer(),
  })),
}));

import { submitPublicTrialBooking } from "@/server/actions/public-trial-booking";

function customer() {
  return {
    id: CUSTOMER_ID,
    name: state.customerName,
    assignedStaffId: null,
    lineUserId: state.customerLineUserId,
    lineLinkStatus: state.customerLineLinkStatus,
  };
}

const input = {
  noticeAccepted: true,
  name: "高巧",
  phone: "0911689313",
  bookingDate: "2026-08-19",
  slotTime: "10:00",
  people: 1,
  entry: "valid-line-entry",
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-08-13T01:00:00.000Z"));
  vi.clearAllMocks();
  state.customerName = "顧客";
  state.customerPhone = "0911689313";
  state.customerStoreId = STORE_ID;
  state.customerLineUserId = LINE_USER_ID;
  state.customerLineLinkStatus = "LINKED";
  state.customerFindFirst.mockImplementation(async () => customer());
  state.customerUpdateMany.mockImplementation(async ({ where, data }) => {
    if (
      where.id === CUSTOMER_ID &&
      where.storeId === STORE_ID &&
      (where.lineUserId === LINE_USER_ID || where.phone === state.customerPhone) &&
      where.name.in.includes(state.customerName)
    ) {
      state.customerName = data.name;
      return { count: 1 };
    }
    return { count: 0 };
  });
  state.bookingFindFirst.mockResolvedValue(null);
  state.bookingAggregate.mockResolvedValue({ _sum: { people: 0 } });
  state.lead = 30; state.transactionLead = 30;
  state.bookingCreate.mockResolvedValue({ id: BOOKING_ID });
  state.trialLinkUpdateMany.mockResolvedValue({ count: 1 });
});

describe("submitPublicTrialBooking — LINE placeholder customer name", () => {
  it("preserves the verified Login owner when the OA subject belongs to another Provider", async () => {
    const { resolveTrialBookingChatLink } = await import("@/server/services/trial-booking-chat-link");
    const { resolvePublicTrialLineCustomer } = await import("@/server/services/public-trial-line-customer");
    const setup = vi.spyOn(await import("@/server/services/trial-notification-binding"), "prepareTrialNotificationSetup").mockResolvedValueOnce({ status: "needs_help" });
    state.customerName = input.name;
    vi.mocked(resolveTrialBookingChatLink).mockResolvedValueOnce({ linkId: "trial-link", storeId: STORE_ID, channel: "LINE", chatIdentity: "U" + "a".repeat(32),
      verifiedLogin: { channelId: "2010761154", lineUserId: "U" + "a".repeat(32) }, notificationVerified: false });
    loginCustomer.mockResolvedValueOnce({ status: "resolved", customer: { ...customer(), lineUserId: null, lineLinkStatus: "UNLINKED" }, ownerId: "verified-owner", customerCreated: true });
    const result = await submitPublicTrialBooking(input);
    expect(result).toMatchObject({ status: "ok", bookingId: BOOKING_ID, notificationSetup: { status: "needs_help" } });
    expect(resolvePublicTrialLineCustomer).not.toHaveBeenCalled();
    expect(state.customerCreate).not.toHaveBeenCalled();
    expect(state.bookingCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ customerId: CUSTOMER_ID, trialBookingChannel: "LINE" }) }));
    expect(setup).toHaveBeenCalledWith(expect.objectContaining({ customerId: CUSTOMER_ID, customerCreated: true, linked: false, loginOwnerId: "verified-owner" }));
    setup.mockRestore();
  });
  it("does not create a booking after verified Login ownership conflicts", async () => {
    const { resolveTrialBookingChatLink } = await import("@/server/services/trial-booking-chat-link");
    vi.mocked(resolveTrialBookingChatLink).mockResolvedValueOnce({ linkId: "trial-link", storeId: STORE_ID, channel: "LINE", chatIdentity: "U" + "a".repeat(32),
      verifiedLogin: { channelId: "2010761154", lineUserId: "U" + "a".repeat(32) }, notificationVerified: false });
    loginCustomer.mockResolvedValueOnce({ status: "conflict" });
    expect((await submitPublicTrialBooking(input)).status).toBe("invalid_input");
    expect(state.bookingCreate).not.toHaveBeenCalled();
  });
  it.each(["zhubei", "hsinchu", "taichung"])("reports verified LINE linkage without a pilot flag for %s", async storeSlug => {
    const { prisma } = await import("@/lib/db");
    vi.mocked(prisma.store.findUnique).mockResolvedValueOnce({ id: STORE_ID, slug: storeSlug } as never);
    const result = await submitPublicTrialBooking({ ...input, storeSlug });
    expect(result).toMatchObject({ status: "ok", notificationSetup: { status: "linked" } });
    expect(state.customerCreate).not.toHaveBeenCalled();
  });

  it.each(["hsinchu", "taichung"])("rejects a signed entry belonging to another store on %s", async storeSlug => {
    const result = await submitPublicTrialBooking({ ...input, storeSlug });
    expect(result.status).toBe("invalid_input");
    expect(state.bookingCreate).not.toHaveBeenCalled();
    expect(state.customerCreate).not.toHaveBeenCalled();
  });

  it("does not claim notification linkage for a phone-only public booking", async () => {
    const result = await submitPublicTrialBooking({ ...input, entry: undefined });
    expect(result.status).toBe("ok");
    if (result.status === "ok") expect(result.notificationSetup).toBeUndefined();
  });

  it("creates a simulated new pilot customer already bound to the signed store LINE identity", async () => {
    const { resolvePublicTrialLineCustomer } = await import("@/server/services/public-trial-line-customer");
    vi.mocked(resolvePublicTrialLineCustomer).mockResolvedValueOnce({ status: "not_found" });
    state.customerCreate.mockResolvedValueOnce({ ...customer(), name: "測試新客" });
    const result = await submitPublicTrialBooking({ ...input, name: "測試新客", lineTrialPilot: true });
    expect(result).toMatchObject({ status: "ok", notificationSetup: { status: "linked" } });
    expect(state.customerCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      storeId: STORE_ID, phone: input.phone, lineUserId: LINE_USER_ID, lineLinkStatus: "LINKED",
    }) }));
    expect(state.bookingCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      storeId: STORE_ID, customerId: CUSTOMER_ID, bookingType: "FIRST_TRIAL", trialBookingChannel: "LINE",
    }) }));
    expect(state.trialLinkUpdateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
      id: "trial-link", storeId: STORE_ID, consumedAt: null,
    }) }));
  });

  it("does not create a second customer for a bound returning pilot customer", async () => {
    const result = await submitPublicTrialBooking({ ...input, lineTrialPilot: true });
    expect(result).toMatchObject({ status: "ok", notificationSetup: { status: "linked" } });
    expect(state.customerCreate).not.toHaveBeenCalled();
  });

  it("requires a verified entry only on the explicitly selected pilot", async () => {
    const result = await submitPublicTrialBooking({ ...input, entry: undefined, lineTrialPilot: true });
    expect(result.status).toBe("invalid_input");
    expect(state.bookingCreate).not.toHaveBeenCalled();
  });

  it("does not bind or create a booking for an invalid pilot entry", async () => {
    const { resolveTrialBookingChatLink } = await import("@/server/services/trial-booking-chat-link");
    vi.mocked(resolveTrialBookingChatLink).mockResolvedValueOnce(null);
    const result = await submitPublicTrialBooking({ ...input, lineTrialPilot: true });
    expect(result.status).toBe("invalid_input");
    expect(state.customerCreate).not.toHaveBeenCalled();
    expect(state.bookingCreate).not.toHaveBeenCalled();
  });

  it("keeps a LINE or phone ownership conflict unchanged", async () => {
    const { resolvePublicTrialLineCustomer } = await import("@/server/services/public-trial-line-customer");
    vi.mocked(resolvePublicTrialLineCustomer).mockResolvedValueOnce({ status: "conflict" });
    const result = await submitPublicTrialBooking({ ...input, lineTrialPilot: true });
    expect(result.status).toBe("invalid_input");
    expect(state.customerCreate).not.toHaveBeenCalled();
    expect(state.customerUpdateMany).not.toHaveBeenCalled();
    expect(state.bookingCreate).not.toHaveBeenCalled();
  });
  it("replaces a same-store LINE placeholder with 高巧 and preserves the booking identity fields", async () => {
    const result = await submitPublicTrialBooking(input);

    expect(result).toMatchObject({
      status: "ok",
      bookingId: BOOKING_ID,
      bookingDate: "2026-08-19",
      slotTime: "10:00",
      people: 1,
      expectedAmount: 499,
    });
    expect(state.customerName).toBe("高巧");
    expect(state.customerUpdateMany).toHaveBeenCalledWith({
      where: {
        id: CUSTOMER_ID,
        storeId: STORE_ID,
        lineUserId: LINE_USER_ID,
        mergedIntoCustomerId: null,
        name: { in: ["顧客", "LINE 用戶", "Google 用戶", "未命名"] },
      },
      data: { name: "高巧" },
    });
    expect(state.customerPhone).toBe("0911689313");
    expect(result).toHaveProperty("notificationSetup.status", "linked");
    expect(state.customerStoreId).toBe(STORE_ID);
    expect(state.customerLineUserId).toBe(LINE_USER_ID);
    expect(state.bookingCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ customerId: CUSTOMER_ID, people: 1, expectedAmount: 499 }),
    }));
  });

  it("never overwrites a formal existing name", async () => {
    state.customerName = "既有正式姓名";

    const result = await submitPublicTrialBooking(input);

    expect(result.status).toBe("ok");
    expect(state.customerName).toBe("既有正式姓名");
    expect(state.customerUpdateMany).not.toHaveBeenCalled();
  });

  it("replaces a same-store phone placeholder for a plain public booking", async () => {
    const { resolveTrialBookingChatLink } = await import("@/server/services/trial-booking-chat-link");
    vi.mocked(resolveTrialBookingChatLink).mockResolvedValueOnce(null);

    const result = await submitPublicTrialBooking({ ...input, entry: undefined });

    expect(result.status).toBe("ok");
    expect(state.customerName).toBe("高巧");
    expect(state.customerUpdateMany).toHaveBeenCalledWith({
      where: {
        id: CUSTOMER_ID,
        storeId: STORE_ID,
        phone: "0911689313",
        mergedIntoCustomerId: null,
        name: { in: ["顧客", "LINE 用戶", "Google 用戶", "未命名"] },
      },
      data: { name: "高巧" },
    });
  });

  it.each(["顧客", "LINE 用戶", "Google 用戶", "未命名"])(
    "rejects the system placeholder name %s before any customer or booking write",
    async (name) => {
      const result = await submitPublicTrialBooking({ ...input, name });

      expect(result).toEqual({ status: "invalid_input", message: "請輸入您的真實姓名" });
      expect(state.customerUpdateMany).not.toHaveBeenCalled();
      expect(state.bookingCreate).not.toHaveBeenCalled();
    },
  );

  it("never overwrites a formal name on a plain public phone match", async () => {
    const { resolveTrialBookingChatLink } = await import("@/server/services/trial-booking-chat-link");
    vi.mocked(resolveTrialBookingChatLink).mockResolvedValueOnce(null);
    state.customerName = "既有正式姓名";

    const result = await submitPublicTrialBooking({ ...input, entry: undefined });

    expect(result.status).toBe("ok");
    expect(state.customerName).toBe("既有正式姓名");
    expect(state.customerUpdateMany).not.toHaveBeenCalled();
  });

  it("does not rename a plain public phone placeholder when the slot became full", async () => {
    const { resolveTrialBookingChatLink } = await import("@/server/services/trial-booking-chat-link");
    vi.mocked(resolveTrialBookingChatLink).mockResolvedValueOnce(null);
    state.bookingAggregate.mockResolvedValueOnce({ _sum: { people: 2 } });

    const result = await submitPublicTrialBooking({ ...input, entry: undefined });

    expect(result.status).toBe("slot_full");
    expect(state.customerName).toBe("顧客");
    expect(state.customerUpdateMany).not.toHaveBeenCalled();
    expect(state.bookingCreate).not.toHaveBeenCalled();
  });
});

 describe("public trial notice confirmation", () => {
  it.each([undefined, false, "true", 1, null])("rejects unconfirmed or invalid acknowledgement %s before creating a booking", async (noticeAccepted) => {
    const result = await submitPublicTrialBooking({ ...input, noticeAccepted });
    expect(result).toEqual({ status: "invalid_input", message: "請先閱讀並勾選蒸足前須知與貼心提醒。" });
    expect(state.bookingCreate).not.toHaveBeenCalled();
    expect(state.customerUpdateMany).not.toHaveBeenCalled();
  });
});

describe("public trial booking cutoff", () => {
  it("accepts exactly 30 minutes before the slot", async () => {
    vi.setSystemTime(new Date("2026-08-19T01:30:00.000Z"));
    await expect(submitPublicTrialBooking({ ...input, entry: undefined })).resolves.toMatchObject({ status: "ok" });
  });

  it("checks the deadline again before writing if availability was read earlier", async () => {
    vi.setSystemTime(new Date("2026-08-19T01:30:00.000Z"));
    state.bookingAggregate.mockImplementationOnce(async () => {
      vi.setSystemTime(new Date("2026-08-19T01:30:00.001Z"));
      return { _sum: { people: 0 } };
    });
    await expect(submitPublicTrialBooking({ ...input, entry: undefined })).resolves.toEqual({ status: "slot_closed" });
    expect(state.bookingCreate).not.toHaveBeenCalled();
  });
});

afterEach(() => vi.useRealTimers());


describe("store-specific public customer cutoff", () => {
  it.each([0, 15, 60, 120])("accepts exactly %i minutes before and rejects one millisecond later", async minutes => {
    state.lead = minutes; state.transactionLead = minutes;
    const deadline = new Date("2026-08-19T02:00:00Z").getTime() - minutes * 60_000;
    vi.setSystemTime(deadline);
    expect(await submitPublicTrialBooking({ ...input, entry: undefined })).toMatchObject({status:"ok"});
    state.bookingCreate.mockClear();
    vi.setSystemTime(deadline + 1);
    expect(await submitPublicTrialBooking({ ...input, entry: undefined })).toMatchObject({status:"slot_closed"});
    expect(state.bookingCreate).not.toHaveBeenCalled();
  });
  it("uses the latest setting at the final write even if it changed after the form loaded", async () => {
    state.lead = 30; state.transactionLead = 60;
    vi.setSystemTime(new Date("2026-08-19T01:30:00Z"));
    expect(await submitPublicTrialBooking({...input,entry:undefined})).toMatchObject({status:"slot_closed"});
    expect(state.bookingCreate).not.toHaveBeenCalled();
  });
});
