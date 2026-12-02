import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ requirePermission: vi.fn(), assertStoreAccess: vi.fn(), forget: vi.fn(async () => 1), audit: vi.fn(),
  customer: { id: "c1", storeId: "s1" } as { id: string; storeId: string } | null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { customer: { findUnique: async () => m.customer }, auditLog: { create: m.audit } } }));
vi.mock("@/lib/permissions", () => ({ requirePermission: m.requirePermission }));
vi.mock("@/lib/manager-visibility", () => ({ assertStoreAccess: m.assertStoreAccess }));
vi.mock("@/server/services/store-ai-customer-memory", () => ({ forgetStoreAiMemories: m.forget,
  STORE_AI_MEMORY_KEYS: ["preferred_time", "party_size", "preferred_name", "communication"] }));
import { deleteCustomerAiMemory } from "@/server/actions/customer-ai-memory";
import { AppError } from "@/lib/errors";

// D: the store removes what the AI remembers, under customer.update and its own store scope.
describe("delete customer AI memory", () => {
  beforeEach(() => { vi.clearAllMocks(); m.customer = { id: "c1", storeId: "s1" }; m.requirePermission.mockResolvedValue({ id: "u1", role: "OWNER" }); });

  it("removes one item or all, in the member's own store, with an audit record", async () => {
    expect(await deleteCustomerAiMemory("c1", "party_size")).toEqual({ success: true, data: { removed: 1 } });
    expect(m.requirePermission).toHaveBeenCalledWith("customer.update");
    expect(m.assertStoreAccess).toHaveBeenCalledWith({ id: "u1", role: "OWNER" }, "s1");
    expect(m.forget).toHaveBeenCalledWith("s1", "c1", "party_size");
    expect(m.audit).toHaveBeenCalledWith({ data: expect.objectContaining({ action: "DELETE_CUSTOMER_AI_MEMORY", targetId: "c1" }) });
    await deleteCustomerAiMemory("c1", null);
    expect(m.forget).toHaveBeenLastCalledWith("s1", "c1", undefined);
  });

  it("refuses without permission, another store's member, or an unknown key", async () => {
    m.requirePermission.mockRejectedValueOnce(new AppError("FORBIDDEN", "no"));
    expect(await deleteCustomerAiMemory("c1", "party_size")).toMatchObject({ success: false });
    m.assertStoreAccess.mockImplementationOnce(() => { throw new AppError("FORBIDDEN", "other store"); });
    expect(await deleteCustomerAiMemory("c1", "party_size")).toMatchObject({ success: false });
    expect(await deleteCustomerAiMemory("c1", "health")).toMatchObject({ success: false });
    expect(m.forget).not.toHaveBeenCalled();
  });
});
