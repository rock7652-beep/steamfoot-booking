import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";

const OWNER = { id: "user-owner", storeId: "store-a", role: "OWNER", staffId: "staff-a" };

const mockRequirePermission = vi.fn();
const mockCustomerFindUnique = vi.fn();
const mockFollowUpCreate = vi.fn();
const mockFollowUpCreateMany = vi.fn();
const mockAssertStoreAccess = vi.fn();
const mockRevalidatePath = vi.fn();
const mockRequireStoreFeature = vi.fn();

vi.mock("@/lib/permissions", () => ({
  requireWritablePermission: (...args: unknown[]) => mockRequirePermission(...args),
}));

vi.mock("@/lib/manager-visibility", () => ({
  getManagerCustomerWhere: () => ({ storeId: "store-a" }),
  assertStoreAccess: (...args: unknown[]) => mockAssertStoreAccess(...args),
}));

vi.mock("@/lib/feature-gate", () => ({
  requireStoreFeature: (...args: unknown[]) => mockRequireStoreFeature(...args),
}));

vi.mock("@/lib/store", () => ({ resolveWriteStoreId: () => Promise.resolve("store-a") }));

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    customer: {
      findFirst: (...args: unknown[]) => mockCustomerFindUnique(...args),
    },
    customerFollowUp: {
      create: (...args: unknown[]) => mockFollowUpCreate(...args),
      createMany: (...args: unknown[]) => mockFollowUpCreateMany(...args),
    },
    $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
  },
}));

import { createCustomerFollowUpAction } from "@/server/actions/customer-follow-up";

beforeEach(() => {
  vi.clearAllMocks();
  mockRequirePermission.mockResolvedValue(OWNER);
  mockAssertStoreAccess.mockReturnValue(undefined);
  mockRequireStoreFeature.mockResolvedValue(undefined);
  mockCustomerFindUnique.mockResolvedValue({
    id: "customer-a",
    storeId: "store-a",
    mergedIntoCustomerId: null,
    user: { status: "ACTIVE" },
  });
  mockFollowUpCreate.mockResolvedValue({ id: "follow-up-a" });
});

describe("createCustomerFollowUpAction", () => {
  it("creates a follow-up with customer.update permission and customer store", async () => {
    const result = await createCustomerFollowUpAction({
      customerId: "customer-a",
      result: "NO_ANSWER",
      note: "  下午再打一次  ",
    });

    expect(result).toEqual({ success: true, data: { followUpId: "follow-up-a" } });
    expect(mockRequirePermission).toHaveBeenCalledWith("customer.update");
    expect(mockAssertStoreAccess).toHaveBeenCalledWith(OWNER, "store-a");
    expect(mockRequireStoreFeature).toHaveBeenCalledWith("store-a", "customer_care");
    expect(mockFollowUpCreate).toHaveBeenCalledWith({
      data: {
        customerId: "customer-a",
        storeId: "store-a",
        createdByUserId: "user-owner",
        result: "NO_ANSWER",
        note: "下午再打一次",
        careReason: null, careYear: null, nextFollowUpDate: null,
      },
      select: { id: true },
    });
    expect(mockRevalidatePath).toHaveBeenCalledWith("/dashboard/growth");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/dashboard/customers");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/dashboard/customers/customer-a");
  });

  it("stores blank note as null", async () => {
    await createCustomerFollowUpAction({
      customerId: "customer-a",
      result: "CONTACTED",
      note: "   ",
    });

    expect(mockFollowUpCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ note: null }),
      }),
    );
  });

  it("does not create when user lacks customer.update", async () => {
    mockRequirePermission.mockRejectedValueOnce(new AppError("FORBIDDEN", "無權限"));

    const result = await createCustomerFollowUpAction({
      customerId: "customer-a",
      result: "CONTACTED",
      note: null,
    });

    expect(result.success).toBe(false);
    expect(mockFollowUpCreate).not.toHaveBeenCalled();
  });

  it("does not create when customer_care is not enabled for the store", async () => {
    mockRequireStoreFeature.mockRejectedValueOnce(new AppError("FORBIDDEN", "未開通"));

    const result = await createCustomerFollowUpAction({
      customerId: "customer-a",
      result: "CONTACTED",
      note: null,
    });

    expect(result.success).toBe(false);
    expect(mockRequireStoreFeature).toHaveBeenCalledWith("store-a", "customer_care");
    expect(mockFollowUpCreate).not.toHaveBeenCalled();
  });

  it("does not create for merged customers", async () => {
    mockCustomerFindUnique.mockResolvedValueOnce({
      id: "customer-a",
      storeId: "store-a",
      mergedIntoCustomerId: "customer-b",
      user: { status: "ACTIVE" },
    });

    const result = await createCustomerFollowUpAction({
      customerId: "customer-a",
      result: "CONTACTED",
      note: null,
    });

    expect(result.success).toBe(false);
    expect(mockFollowUpCreate).not.toHaveBeenCalled();
  });
});


describe("reason-scoped tracking validation", () => {
  it("requires a future follow-up date for non-birthday care", async () => {
    const res = await createCustomerFollowUpAction({ customerId: "customer-a", result: "CONTACTED", careReason: "inactive" });
    expect(res.success).toBe(false);
    expect(mockFollowUpCreate).not.toHaveBeenCalled();
  });
  it("rejects impossible dates rather than silently rolling into another month", async () => {
    const res = await createCustomerFollowUpAction({ customerId: "customer-a", result: "CONTACTED", careReason: "low", nextFollowUpDate: "2099-02-31" });
    expect(res.success).toBe(false);
    expect(mockFollowUpCreate).not.toHaveBeenCalled();
  });
  it("persists a reason and scheduled date separately from the user's note", async () => {
    const res = await createCustomerFollowUpAction({ customerId: "customer-a", result: "CONTACTED", careReason: "expiring", nextFollowUpDate: "2099-10-13", note: "下次再關心" });
    expect(res.success).toBe(true);
    expect(mockFollowUpCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ careReason: "expiring", careYear: null, nextFollowUpDate: new Date("2099-10-13T00:00:00Z"), note: "下次再關心" }) }));
  });
  it("records the other reasons of a combined row with the same result and date, never a birthday", async () => {
    mockFollowUpCreateMany.mockResolvedValue({ count: 2 });
    const res = await createCustomerFollowUpAction({ customerId: "customer-a", result: "CONTACTED", careReason: "inactive", alsoCareReasons: ["cancelled", "birthday", "low", "inactive"], nextFollowUpDate: "2099-01-08" });
    expect(res).toEqual({ success: true, data: { followUpId: "follow-up-a" } });
    expect(mockFollowUpCreate.mock.calls[0][0].data).toMatchObject({ careReason: "inactive", storeId: "store-a", nextFollowUpDate: new Date("2099-01-08T00:00:00.000Z") });
    expect(mockFollowUpCreateMany.mock.calls[0][0].data.map((r: { careReason: string }) => r.careReason)).toEqual(["cancelled", "low"]);
    expect(mockFollowUpCreateMany.mock.calls[0][0].data[0]).toMatchObject({ customerId: "customer-a", storeId: "store-a", result: "CONTACTED", careYear: null, nextFollowUpDate: new Date("2099-01-08T00:00:00.000Z") });
  });
  it("keeps a birthday greeting as its own record", async () => {
    const year = Number(new Date().toLocaleString("en-CA", { timeZone: "Asia/Taipei" }).slice(0, 4));
    await createCustomerFollowUpAction({ customerId: "customer-a", result: "CONTACTED", careReason: "birthday", careYear: year, alsoCareReasons: ["low"] });
    expect(mockFollowUpCreateMany).not.toHaveBeenCalled();
  });
});
