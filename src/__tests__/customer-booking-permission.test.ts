/**
 * Regression: 顧客自助預約流程不可觸發 staff guard
 *
 * 防止以下歷史 bug 復發：
 *   - 顧客前台 /book/new 看到紅框「此功能僅限員工使用」
 *
 * 守則：
 *   1. fetchMonthAvailability / fetchDaySlots / createBooking
 *      於 CUSTOMER 角色呼叫時，不可拋 staff-only AppError
 *   2. handleActionError 不可把「此功能僅限員工使用」原文傳回客戶端
 *      （萬一上游真有員工守門誤用時，顧客 UI 也得到顧客語意的訊息）
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/industry-module-server", () => ({
  getStoreIndustryModule: vi.fn(async () => "steamfoot"),
}));

// ── Mock prisma ──
const mockBusinessHoursFindMany = vi.fn();
const mockBusinessHoursFindFirst = vi.fn();
const mockSpecialDayFindMany = vi.fn();
const mockSpecialDayFindFirst = vi.fn();
const mockSlotOverrideFindMany = vi.fn();
const mockBookingGroupBy = vi.fn();
const mockBookingCount = vi.fn();
const mockBookingAggregate = vi.fn();
const mockBookingFindMany = vi.fn();
const mockBookingCreate = vi.fn();
const mockDutyFindMany = vi.fn();
const mockDutyCount = vi.fn();
const mockCustomerFindUnique = vi.fn();
const mockMakeupFindUnique = vi.fn();
const mockShopConfigFindUnique = vi.fn();
const mockTransaction = vi.fn();
const mockStoreFindUnique = vi.fn();

vi.mock("@/lib/db", () => ({
  prisma: {
    store: {
      findUnique: (...a: unknown[]) => mockStoreFindUnique(...a),
    },
    businessHours: {
      findMany: (...a: unknown[]) => mockBusinessHoursFindMany(...a),
      findFirst: (...a: unknown[]) => mockBusinessHoursFindFirst(...a),
    },
    specialBusinessDay: {
      findMany: (...a: unknown[]) => mockSpecialDayFindMany(...a),
      findFirst: (...a: unknown[]) => mockSpecialDayFindFirst(...a),
    },
    slotOverride: {
      findMany: (...a: unknown[]) => mockSlotOverrideFindMany(...a),
    },
    booking: {
      groupBy: (...a: unknown[]) => mockBookingGroupBy(...a),
      count: (...a: unknown[]) => mockBookingCount(...a),
      aggregate: (...a: unknown[]) => mockBookingAggregate(...a),
      findMany: (...a: unknown[]) => mockBookingFindMany(...a),
      create: (...a: unknown[]) => mockBookingCreate(...a),
    },
    dutyAssignment: {
      findMany: (...a: unknown[]) => mockDutyFindMany(...a),
      count: (...a: unknown[]) => mockDutyCount(...a),
    },
    customer: {
      findUnique: (...a: unknown[]) => mockCustomerFindUnique(...a),
    },
    shopConfig: {
      findUnique: (...a: unknown[]) => mockShopConfigFindUnique(...a),
    },
    makeupCredit: {
      findUnique: (...a: unknown[]) => mockMakeupFindUnique(...a),
    },
    $transaction: (cb: (tx: unknown) => Promise<unknown>) => mockTransaction(cb),
  },
}));

vi.mock("@/lib/store-view-context-server", () => ({
  resolveStoreViewContextFromCookie: vi.fn(async () => null),
  storeIdForViewContext: (storeId: string) => storeId,
  userForViewContext: (user: unknown) => user,
}));

// ── Mock session：CUSTOMER 角色（自助預約） ──
const STORE_A = "store-zhubei";
const CUSTOMER_ID = "ck0000000000000000000001";
const USER_ID = "ck0000000000000000000002";
const WALLET_ID = "ck0000000000000000000003";
const mockRequireSession = vi.fn();

vi.mock("@/lib/session", () => ({
  requireSession: vi.fn(async () => mockRequireSession()),
  requireStaffSession: vi.fn(async () => {
    // 顧客若觸發 staff guard 視為紅燈
    throw new Error("CUSTOMER hit requireStaffSession — must not happen");
  }),
}));

vi.mock("@/lib/store", () => ({
  currentStoreId: (u: { storeId?: string | null }) => u.storeId ?? "default",
  resolveWriteStoreId: async (u: { storeId?: string | null }) => u.storeId ?? "default",
  getActiveStoreForRead: vi.fn(),
  DEFAULT_STORE_ID: "default-store",
}));

vi.mock("@/lib/manager-visibility", () => ({
  getStoreFilter: (u: { storeId?: string | null }) => ({ storeId: u.storeId ?? null }),
  assertStoreAccess: vi.fn(), // CUSTOMER 走自助路徑時不會呼叫到
}));

vi.mock("@/lib/permissions", () => ({
  requireWritablePermission: async () => { const user = await mockRequireSession(); if (user.role === "CUSTOMER") throw new Error("CUSTOMER must not hit staff permission guard"); return user; },
  // 顧客流程不該呼叫 requirePermission；若有，視為紅燈
  requirePermission: vi.fn(async () => {
    throw new Error("CUSTOMER hit requirePermission — must not happen");
  }),
}));

vi.mock("@/lib/shop-config", () => ({
  isDutySchedulingEnabled: vi.fn(async () => false),
  checkBookingLimit: vi.fn(async () => ({ allowed: true, current: 0, limit: 100 })),
  resolveBookableUntilDate: (bookableUntilDate: Date | null | undefined) =>
    bookableUntilDate ? bookableUntilDate.toISOString().slice(0, 10) : "2026-05-10",
  resolveCustomerBookableUntilDate: () => "2026-05-10",
  isCustomerSlotWithinBookingWindow: () => true,
}));

vi.mock("@/lib/usage-gate", () => ({
  checkMonthlyBookingLimitOrThrow: vi.fn(async () => undefined),
}));

vi.mock("@/lib/date-utils", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/date-utils")>(),
  toLocalDateStr: () => "2026-04-26",
  getNowTaipeiHHmm: () => "00:00",
  dayRange: (dateStr: string) => ({
    start: new Date(dateStr + "T00:00:00.000Z"),
    end: new Date(dateStr + "T23:59:59.999Z"),
  }),
}));

vi.mock("@/lib/booking-constants", () => ({
  PENDING_STATUSES: ["PENDING", "CONFIRMED"] as const,
  STEAM_CUSTOMER_SELF_SERVICE_HOURS: 12,
  steamCustomerSelfServiceOpen: () => true,
  getBookingDateTime: (d: Date, t: string) => {
    const [h, m] = t.split(":").map(Number);
    const dd = new Date(d);
    dd.setUTCHours(h, m, 0, 0);
    return dd;
  },
}));

vi.mock("@/lib/revalidation", () => ({
  revalidateBookings: vi.fn(),
  revalidateBusinessHours: vi.fn(),
  revalidateSpecialDays: vi.fn(),
}));

vi.mock("@/server/services/referral-events", () => ({
  createBookingCreatedEvent: vi.fn(async () => undefined),
  createBookingCompletedEvent: vi.fn(async () => undefined),
}));
vi.mock("@/server/services/referral-points", () => ({
  awardFirstBookingReferralPointsIfEligible: vi.fn(async () => undefined),
}));

vi.mock("@/lib/errors", async () => {
  const actual = await vi.importActual<typeof import("@/lib/errors")>("@/lib/errors");
  return actual; // 用真的 handleActionError，這正是要驗證守門有效
});

beforeEach(() => {
  vi.clearAllMocks();

  // BusinessHours：5/5 週二營業
  mockBusinessHoursFindMany.mockResolvedValue(
    [0, 1, 2, 3, 4, 5, 6].map((dow) => ({
      dayOfWeek: dow,
      isOpen: true,
      openTime: "10:00",
      closeTime: "22:00",
      slotInterval: 60,
      defaultCapacity: 6,
    })),
  );
  mockBusinessHoursFindFirst.mockResolvedValue({
    dayOfWeek: 2,
    isOpen: true,
    openTime: "10:00",
    closeTime: "22:00",
    slotInterval: 60,
    defaultCapacity: 6,
  });
  mockSpecialDayFindMany.mockResolvedValue([]);
  mockSpecialDayFindFirst.mockResolvedValue(null);
  mockSlotOverrideFindMany.mockResolvedValue([]);
  mockBookingGroupBy.mockResolvedValue([]);
  mockBookingCount.mockResolvedValue(0);
  mockBookingAggregate.mockResolvedValue({ _sum: { people: 0 } });
  mockBookingFindMany.mockResolvedValue([]);
  mockDutyFindMany.mockResolvedValue([]);
  mockDutyCount.mockResolvedValue(0);
  mockStoreFindUnique.mockResolvedValue({ operatingStatus: "ACTIVE" });
  mockShopConfigFindUnique.mockResolvedValue({
    bookableUntilDate: new Date("2026-05-10T00:00:00.000Z"),
  });
  mockRequireSession.mockResolvedValue({
    role: "CUSTOMER",
    storeId: STORE_A,
    staffId: null,
    customerId: CUSTOMER_ID,
    id: USER_ID,
  });
  mockCustomerFindUnique.mockResolvedValue({
    id: CUSTOMER_ID,
    storeId: STORE_A,
    selfBookingEnabled: true,
    assignedStaffId: null,
    sponsorId: null,
    planWallets: [
      { id: WALLET_ID, remainingSessions: 5, expiryDate: null },
    ],
  });
  mockBookingCreate.mockResolvedValue({
    id: "bk1",
    storeId: STORE_A,
    customerId: CUSTOMER_ID,
  });
  mockTransaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
    cb({
      booking: { create: mockBookingCreate },
      makeupCredit: { update: vi.fn() },
    }),
  );
});

// ── 測試 ──

describe("CUSTOMER 自助預約：不可觸發 staff guard", () => {
  it("fetchMonthAvailability(CUSTOMER) 不報 staff-only 訊息", async () => {
    const { fetchMonthAvailability } = await import("@/server/actions/slots");
    const result = await fetchMonthAvailability(2026, 5);
    // 不該丟例外（測試正常完成即代表沒走到 requireStaffSession 的 throw）
    expect(Object.keys(result.days).length).toBeGreaterThan(0);
  });

  it("fetchDaySlots(CUSTOMER) 不報 staff-only 訊息", async () => {
    const { fetchDaySlots } = await import("@/server/actions/slots");
    const result = await fetchDaySlots("2026-05-05");
    expect(result.slots.length).toBeGreaterThan(0);
  });

  it("keeps the slot visible at the customer deadline and leaves the manager's capacity available", async () => {
    const { fetchDaySlots } = await import("@/server/actions/slots");
    const deadline = Date.parse("2026-05-05T02:30:00.000Z");
    const now = vi.spyOn(Date, "now").mockReturnValue(deadline);
    try {
      const loadSlot = async () => (await fetchDaySlots("2026-05-05")).slots.find((slot) => slot.startTime === "11:00");
      expect(await loadSlot()).toMatchObject({ bookingTimeLeftMs: 0, available: 6 });
      now.mockReturnValue(deadline + 1);
      expect(await loadSlot()).toMatchObject({ bookingTimeLeftMs: -1, available: 0 });
      mockRequireSession.mockResolvedValue({ role: "OWNER", storeId: STORE_A, id: USER_ID });
      const managerSlot = await loadSlot();
      expect(managerSlot).toMatchObject({ available: 6 });
      expect(managerSlot).not.toHaveProperty("bookingTimeLeftMs");
    } finally {
      now.mockRestore();
    }
  });

  it("createBooking(CUSTOMER 自己預約) 不報 staff-only 訊息", async () => {
    const { createBooking } = await import("@/server/actions/booking");
    const result = await createBooking({
      customerId: CUSTOMER_ID,
      bookingDate: "2026-05-05",
      slotTime: "11:00",
      bookingType: "PACKAGE_SESSION",
      customerPlanWalletId: WALLET_ID,
      people: 1,
    });
    // success 與否由業務規則決定，但 error 絕不可是 staff-only 訊息
    if (!result.success) {
      expect(result.error).not.toMatch(/僅限員工|僅限.*管理者|僅限店主|沒有此操作的權限/);
    }
  });

  it("createBooking(CUSTOMER) 在店舖 PAUSED 時拒絕新預約", async () => {
    mockStoreFindUnique.mockResolvedValue({ operatingStatus: "PAUSED" });

    const { createBooking } = await import("@/server/actions/booking");
    const result = await createBooking({
      customerId: CUSTOMER_ID,
      bookingDate: "2026-05-05",
      slotTime: "11:00",
      bookingType: "PACKAGE_SESSION",
      customerPlanWalletId: WALLET_ID,
      people: 1,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toMatch(/暫停營業/);
    }
    expect(mockBookingCreate).not.toHaveBeenCalled();
  });
});

describe("createBooking — 店鋪開放日期上限", () => {
  it("後台角色手動送超過 bookableUntilDate 的日期會被拒絕", async () => {
    mockRequireSession.mockResolvedValue({
      role: "OWNER",
      storeId: STORE_A,
      staffId: "staff-1",
      customerId: null,
      id: "owner-1",
    });
    mockShopConfigFindUnique.mockResolvedValue({
      bookableUntilDate: new Date("2026-07-31T00:00:00.000Z"),
    });

    const { createBooking } = await import("@/server/actions/booking");
    const result = await createBooking({
      customerId: CUSTOMER_ID,
      bookingDate: "2026-08-01",
      slotTime: "11:00",
      bookingType: "PACKAGE_SESSION",
      customerPlanWalletId: WALLET_ID,
      people: 1,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toContain("僅開放預約至 2026-07-31");
    }
    expect(mockBookingCreate).not.toHaveBeenCalled();
  });
});

describe("handleActionError 守門：staff-only 訊息不外洩到顧客 UI", () => {
  it("AppError(\"FORBIDDEN\", \"此功能僅限員工使用\") 被替換為顧客語意訊息", async () => {
    const { handleActionError, AppError } = await import("@/lib/errors");
    const result = handleActionError(new AppError("FORBIDDEN", "此功能僅限員工使用"));
    if (result.success) throw new Error("expected failure result");
    expect(result.error).not.toBe("此功能僅限員工使用");
    expect(result.error).toMatch(/重新整理|聯繫店家/);
  });

  it("AppError(\"FORBIDDEN\", \"您沒有此操作的權限\") 被替換為顧客語意訊息", async () => {
    const { handleActionError, AppError } = await import("@/lib/errors");
    const result = handleActionError(new AppError("FORBIDDEN", "您沒有此操作的權限"));
    if (result.success) throw new Error("expected failure result");
    expect(result.error).not.toBe("您沒有此操作的權限");
    expect(result.error).toMatch(/重新整理|聯繫店家/);
  });

  it("一般 AppError（業務規則）原樣回傳，不被誤殺", async () => {
    const { handleActionError, AppError } = await import("@/lib/errors");
    const result = handleActionError(new AppError("BUSINESS_RULE", "該時段已額滿，請選擇其他時段"));
    if (result.success) throw new Error("expected failure result");
    expect(result.error).toBe("該時段已額滿，請選擇其他時段");
  });
});
