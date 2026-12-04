/**
 * booking-mark-completed-attended-people.test.ts (PR-3d)
 *
 * 鎖定 markCompleted 對 attendedPeople 的寫入語意：
 *   - FIRST_TRIAL people=2 + attendedPeople=1 → 寫入 attendedPeople=1
 *   - FIRST_TRIAL people=2 + attendedPeople=2 → 寫入 attendedPeople=2（Decision D：明確寫入）
 *   - FIRST_TRIAL people=2 + 無 attendedPeople → 不寫此欄位（向後相容）
 *   - attendedPeople > booking.people → VALIDATION 拒絕
 *   - PACKAGE_SESSION + attendedPeople < people → 必須選未到處理方式
 *   - PACKAGE_SESSION 部分到店可選只扣堂或扣堂＋補課
 *   - PACKAGE_SESSION + attendedPeople == people → 接受（完整到店允許所有型別）
 *
 * Mock 策略：unit-style；FIRST_TRIAL 無 wallet → wallet 分支 skip，
 * @/lib/db mock 只暴露 booking.{findUnique,update} + transaction.{findFirst}
 * + $transaction；其餘依賴最小化 mock。
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

// Authentication is stubbed for this business unit test; audit DB writes remain real mocks.
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));
import { after } from "next/server";
import { enqueueSessionBalanceNotifications, dispatchSessionBalanceNotifications } from "@/server/services/session-balance-notifications";

vi.mock("next/server", () => ({ after: vi.fn() }));

const STORE = "store_1";

const mockBookingFindUnique = vi.fn();
const mockDeductionCreate = vi.fn();
const mockTxBookingUpdate = vi.fn();
const mockTxBookingUpdateMany = vi.fn();
const mockTxTransactionFindFirst = vi.fn();
const mockTransaction = vi.fn();
const mockMakeupCreate = vi.fn();
const mockMakeupFindMany = vi.fn();
const mockMakeupDeleteMany = vi.fn();
const mockWalletFindUnique = vi.fn();
const mockReservedSessions = vi.fn();

vi.mock("@/lib/db", () => ({
  prisma: {
    auditLog: { create: vi.fn(async () => ({ id: "audit-test" })) },
    booking: {
      findUnique: (...a: unknown[]) => mockBookingFindUnique(...a),
    },
    transaction: {
      findFirst: (...a: unknown[]) => mockTxTransactionFindFirst(...a),
    },
    customerPlanWallet: { findMany: vi.fn(async () => []) },
    $transaction: (cb: (tx: unknown) => Promise<unknown>) => mockTransaction(cb),
  },
}));

vi.mock("@/lib/session", () => ({
  requireSession: vi.fn(async () => ({ id: "u1", role: "OWNER", storeId: STORE, staffId: "s1" })),
}));
vi.mock("@/lib/permissions", () => ({
  requirePermission: vi.fn(async () => ({ id: "u1", role: "OWNER", storeId: STORE, staffId: "s1" })),
  requireWritablePermission: vi.fn(async () => ({ id: "u1", role: "OWNER", storeId: STORE, staffId: "s1" })),
}));
vi.mock("@/lib/store", () => ({
  currentStoreId: (u: { storeId?: string | null }) => u.storeId ?? STORE,
  DEFAULT_STORE_ID: "default",
}));
vi.mock("@/lib/manager-visibility", () => ({ assertStoreAccess: vi.fn() }));
vi.mock("@/lib/revalidation", () => ({ revalidateBookings: vi.fn() }));
vi.mock("@/lib/business-hours-resolver", () => ({
  loadDayBusinessHoursContext: vi.fn(async () => ({ rule: { closed: false }, slotOverrides: [] })),
  applySlotOverrides: () => [],
}));
vi.mock("@/lib/date-utils", () => ({
  toLocalDateStr: () => "2026-06-07",
  getNowTaipeiHHmm: () => "10:00",
}));
vi.mock("@/lib/booking-constants", () => ({
  PENDING_STATUSES: ["PENDING", "CONFIRMED"] as const,
  STEAM_CUSTOMER_SELF_SERVICE_HOURS: 12,
  steamCustomerSelfServiceOpen: () => true,
  ACTIVE_BOOKING_STATUSES: ["PENDING", "CONFIRMED"] as const,
  getBookingDateTime: (d: Date) => d,
  NO_SHOW_MAKEUP_VALID_DAYS: 7,
}));
vi.mock("@/lib/shop-config", () => ({
  checkBookingLimit: vi.fn(async () => undefined),
  resolveBookableUntilDate: vi.fn(async () => null),
}));
vi.mock("@/lib/wallet-sort", () => ({ sortWalletsByFEFO: (x: unknown[]) => x }));
vi.mock("@/server/services/wallet-session", () => ({
  allocateSessionsFefo: vi.fn(),
  releaseSessions: vi.fn(),
  partialReleaseSessions: vi.fn(),
  // 對 FIRST_TRIAL 不會被呼叫；PACKAGE_SESSION 完整到店時會呼叫但回 zero items
  // 讓 legacy fallback 走 wallet.update（亦 mock 為 noop）。
  completeSessions: vi.fn(async () => ({ completed: 0, items: [] })),
  uncompleteSessions: vi.fn(async () => ({ uncompleted: 0 })),
  reReserveSessionsFefo: vi.fn(),
  voidSessionDeductionTxs: vi.fn(),
}));
vi.mock("@/server/services/referral-points", () => ({
  awardFirstBookingReferralPointsIfEligible: vi.fn(),
}));
// 通知發送另有專屬測試；本檔只驗證完成、扣堂及補課分流。
vi.mock("@/server/services/session-balance-notifications", () => ({
  enqueueSessionBalanceNotifications: vi.fn(async () => []),
  dispatchSessionBalanceNotifications: vi.fn(),
}));
vi.mock("./booking-helpers", () => ({
  snapshotRevenueStaffForBooking: (s: string | null) => s ?? null,
}));
vi.mock("@/lib/errors", () => ({
  AppError: class AppError extends Error {
    code: string;
    constructor(code: string, msg: string) {
      super(msg);
      this.code = code;
    }
  },
  handleActionError: (e: unknown) => ({
    success: false,
    error: e instanceof Error ? e.message : "err",
  }),
}));

import { markCompleted, revertBookingStatus } from "@/server/actions/booking";

type UpdateArg = { where: Record<string, unknown>; data: Record<string, unknown> };
const lastUpdateData = (): Record<string, unknown> => {
  const calls = mockTxBookingUpdateMany.mock.calls.length
    ? mockTxBookingUpdateMany.mock.calls
    : mockTxBookingUpdate.mock.calls;
  return (calls.at(-1) as unknown as [UpdateArg])[0].data;
};

beforeEach(() => {
  vi.clearAllMocks();
  mockTxBookingUpdate.mockResolvedValue({});
  mockTxBookingUpdateMany.mockResolvedValue({ count: 1 });
  // FIRST_TRIAL 必須已有成功收款，才能單獨走 markCompleted（提前收款情境）。
  mockTxTransactionFindFirst.mockResolvedValue({ id: "tx_paid" });
  mockMakeupFindMany.mockResolvedValue([]);
  mockMakeupDeleteMany.mockResolvedValue({ count: 0 });
  mockWalletFindUnique.mockResolvedValue({ status: "ACTIVE", remainingSessions: 5, expiryDate: null });
  mockReservedSessions.mockResolvedValue([]);
  mockTransaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
    return cb({
      auditLog: { create: vi.fn(async () => ({ id: "audit-test" })) },
      booking: { update: mockTxBookingUpdate, updateMany: mockTxBookingUpdateMany, findUnique: vi.fn() },
      transaction: { create: mockDeductionCreate, findMany: vi.fn(async () => []) },
      walletSession: { findMany: mockReservedSessions },
      customer: { update: vi.fn() },
      customerPlanWallet: { update: vi.fn(), findUnique: mockWalletFindUnique, count: vi.fn(async () => 1) },
      makeupCredit: {
        create: mockMakeupCreate,
        findMany: mockMakeupFindMany,
        deleteMany: mockMakeupDeleteMany,
      },
    });
  });
});

function trialBooking(people: number) {
  return {
    id: "bk_1",
    bookingType: "FIRST_TRIAL",
    bookingStatus: "PENDING",
    people,
    isMakeup: false,
    customerId: "c1",
    customer: { id: "c1", customerStage: "LEAD" },
    customerPlanWallet: null,
    storeId: STORE,
    serviceStaffId: null,
    revenueStaffId: "s1",
    bookingDate: new Date("2026-06-07"),
    slotTime: "10:00",
  };
}

function packageBooking(people: number) {
  return {
    id: "bk_pkg",
    bookingType: "PACKAGE_SESSION",
    bookingStatus: "PENDING",
    people,
    isMakeup: false,
    customerId: "c1",
    customer: { id: "c1", customerStage: "ACTIVE" },
    customerPlanWalletId: "w1",
    // 必須有 wallet，否則 P0 guard 會拒絕完成 PACKAGE_SESSION
    customerPlanWallet: {
      id: "w1",
      remainingSessions: 5,
      status: "ACTIVE",
      customerId: "c1",
    },
    storeId: STORE,
    serviceStaffId: null,
    revenueStaffId: "s1",
    bookingDate: new Date("2026-06-07"),
    slotTime: "10:00",
  };
}

describe("markCompleted — PR-3d attendedPeople write semantics", () => {
  it("returns completion before sending notifications and schedules only after commit", async () => {
    mockBookingFindUnique.mockResolvedValue(packageBooking(1));
    vi.mocked(enqueueSessionBalanceNotifications).mockResolvedValueOnce(["n1"]);
    const result = await markCompleted("bk_pkg");
    expect(result.success).toBe(true);
    expect(dispatchSessionBalanceNotifications).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledTimes(1);
    const callback = vi.mocked(after).mock.calls[0][0] as () => Promise<void>;
    await callback();
    expect(dispatchSessionBalanceNotifications).toHaveBeenCalledWith(["n1"]);
  });

  it("does not schedule notifications after a transaction failure", async () => {
    mockBookingFindUnique.mockResolvedValue(packageBooking(1));
    mockTransaction.mockRejectedValueOnce(new Error("rollback"));
    expect((await markCompleted("bk_pkg")).success).toBe(false);
    expect(after).not.toHaveBeenCalled();
  });

  it("records deductions in the authorized booking store, not the session store", async () => {
    mockBookingFindUnique.mockResolvedValue({ ...packageBooking(1), storeId: "selected-store" });
    const result = await markCompleted("bk_pkg");
    expect(result.success).toBe(true);
    expect(mockDeductionCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ storeId: "selected-store", transactionType: "SESSION_DEDUCTION" }) }));
  });

  it.each([
    ["方案過期", { status: "ACTIVE", remainingSessions: 5, expiryDate: new Date("2026-06-06") }],
    ["堂數不足", { status: "ACTIVE", remainingSessions: 1, expiryDate: null }],
  ])("%s → 拒絕完成且不發補課", async (_label, wallet) => {
    mockBookingFindUnique.mockResolvedValue(packageBooking(2));
    mockWalletFindUnique.mockResolvedValue(wallet);
    const r = await markCompleted("bk_pkg", {
      attendedPeople: 1,
      partialNoShowChoice: "DEDUCTED_WITH_MAKEUP",
    });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error).toMatch(/失效、堂數不足/);
    expect(mockTxBookingUpdateMany).not.toHaveBeenCalled();
    expect(mockMakeupCreate).not.toHaveBeenCalled();
  });

  it("保留堂數與方案人數不符 → 拒絕完成", async () => {
    mockBookingFindUnique.mockResolvedValue(packageBooking(2));
    mockReservedSessions.mockResolvedValue([{
      walletId: "w1",
      wallet: { status: "ACTIVE", remainingSessions: 5, expiryDate: null },
    }]);
    const r = await markCompleted("bk_pkg", { attendedPeople: 2 });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error).toMatch(/應扣 2 堂.*只保留 1 堂/);
    expect(mockTxBookingUpdateMany).not.toHaveBeenCalled();
  });

  it("FIRST_TRIAL people=2 + attendedPeople=1 → writes attendedPeople=1", async () => {
    mockBookingFindUnique.mockResolvedValue(trialBooking(2));
    const r = await markCompleted("bk_1", { attendedPeople: 1 });
    expect(r.success).toBe(true);
    const data = lastUpdateData();
    expect(data.attendedPeople).toBe(1);
    expect(data.bookingStatus).toBe("COMPLETED");
  });

  it("FIRST_TRIAL people=2 + attendedPeople=2 → writes attendedPeople=2 (Decision D)", async () => {
    mockBookingFindUnique.mockResolvedValue(trialBooking(2));
    const r = await markCompleted("bk_1", { attendedPeople: 2 });
    expect(r.success).toBe(true);
    expect(lastUpdateData().attendedPeople).toBe(2);
  });

  it("FIRST_TRIAL people=2 + omit attendedPeople → not written (back-compat)", async () => {
    mockBookingFindUnique.mockResolvedValue(trialBooking(2));
    const r = await markCompleted("bk_1");
    expect(r.success).toBe(true);
    expect(lastUpdateData()).not.toHaveProperty("attendedPeople");
  });

  it("FIRST_TRIAL people=2 + attendedPeople=3 → VALIDATION reject, no update", async () => {
    mockBookingFindUnique.mockResolvedValue(trialBooking(2));
    const r = await markCompleted("bk_1", { attendedPeople: 3 });
    expect(r.success).toBe(false);
    expect(mockTxBookingUpdateMany).not.toHaveBeenCalled();
  });

  it("PACKAGE_SESSION people=2 + attendedPeople=1 without policy → rejects", async () => {
    mockBookingFindUnique.mockResolvedValue(packageBooking(2));
    const r = await markCompleted("bk_pkg", { attendedPeople: 1 });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error).toMatch(/未到者/);
    expect(mockTxBookingUpdateMany).not.toHaveBeenCalled();
  });

  it("PACKAGE_SESSION 2 人實到 1 人＋只扣堂 → 完成且不發補課", async () => {
    mockBookingFindUnique.mockResolvedValue(packageBooking(2));
    const r = await markCompleted("bk_pkg", {
      attendedPeople: 1,
      partialNoShowChoice: "DEDUCTED",
    });
    expect(r.success).toBe(true);
    expect(lastUpdateData()).toMatchObject({
      bookingStatus: "COMPLETED",
      attendedPeople: 1,
      noShowPolicy: "DEDUCTED",
      noShowMakeupGranted: false,
    });
    expect(mockMakeupCreate).not.toHaveBeenCalled();
  });

  it("PACKAGE_SESSION 2 人實到 1 人＋補課 → 只發未到 1 張", async () => {
    mockBookingFindUnique.mockResolvedValue(packageBooking(2));
    const r = await markCompleted("bk_pkg", {
      attendedPeople: 1,
      partialNoShowChoice: "DEDUCTED_WITH_MAKEUP",
    });
    expect(r.success).toBe(true);
    expect(mockMakeupCreate).toHaveBeenCalledTimes(1);
  });

  it("部分到店回退 → 移除未使用補課並清空部分到店欄位", async () => {
    mockBookingFindUnique.mockResolvedValue({
      ...packageBooking(2),
      bookingStatus: "COMPLETED",
      attendedPeople: 1,
      noShowPolicy: "DEDUCTED",
      noShowMakeupGranted: true,
      makeupCreditLinks: [],
    });
    mockMakeupFindMany.mockResolvedValue([{ id: "credit-1", isUsed: false }]);
    const r = await revertBookingStatus("bk_pkg");
    expect(r.success).toBe(true);
    expect(mockMakeupDeleteMany).toHaveBeenCalledWith({
      where: { originalBookingId: "bk_pkg" },
    });
    expect(lastUpdateData()).toMatchObject({
      bookingStatus: "PENDING",
      attendedPeople: null,
      noShowPolicy: null,
      noShowMakeupGranted: null,
    });
  });

  it("部分到店補課已被使用 → 拒絕回退", async () => {
    mockBookingFindUnique.mockResolvedValue({
      ...packageBooking(2),
      bookingStatus: "COMPLETED",
      attendedPeople: 1,
      noShowPolicy: "DEDUCTED",
      noShowMakeupGranted: true,
      makeupCreditLinks: [],
    });
    mockMakeupFindMany.mockResolvedValue([{ id: "credit-1", isUsed: true }]);
    const r = await revertBookingStatus("bk_pkg");
    expect(r.success).toBe(false);
    expect(mockMakeupDeleteMany).not.toHaveBeenCalled();
  });
});
