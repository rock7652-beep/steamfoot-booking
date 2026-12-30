import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveCentralMembershipsForUser, resolveCentralMemberCustomerForStore, type CentralMemberLinkRow } from "@/server/services/central-member-resolver";

const defaultReader = vi.hoisted(() => ({
  customerIdentityLink: { findMany: vi.fn() },
  customer: { findMany: vi.fn() },
  centralMemberLinkReviewRequest: { findMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: defaultReader }));

const userId = "legacy-user";
const customer = (id: string, storeId: string) => ({
  id, storeId, name: "合成會員", store: { id: storeId, name: storeId, slug: storeId, operatingStatus: "ACTIVE" },
});
const verified = (id: string, row: ReturnType<typeof customer>): CentralMemberLinkRow => ({
  id, userId, storeId: row.storeId, provider: "line", customer: { ...row, userId, mergedIntoCustomerId: null },
});

function reader(links: CentralMemberLinkRow[], legacy: ReturnType<typeof customer>[], unlinks: { storeId: string; customerId: string }[] = []) {
  const mock = {
    customerIdentityLink: { findMany: vi.fn().mockResolvedValue(links) },
    customer: { findMany: vi.fn().mockResolvedValue(legacy) },
    centralMemberLinkReviewRequest: { findMany: vi.fn().mockResolvedValue(unlinks) },
  };
  const database = mock as unknown as NonNullable<Parameters<typeof resolveCentralMembershipsForUser>[1]>;
  return { mock, database };
}

beforeEach(() => {
  vi.resetAllMocks();
  defaultReader.customerIdentityLink.findMany.mockResolvedValue([]);
  defaultReader.customer.findMany.mockResolvedValue([]);
  defaultReader.centralMemberLinkReviewRequest.findMany.mockResolvedValue([]);
});

describe("legacy paper customer login hotfix", () => {
  it("accepts an existing same-user Customer.userId when no identity link exists", async () => {
    const row = customer("legacy-member", "store-a");
    defaultReader.customer.findMany.mockResolvedValue([row]);
    const result = await resolveCentralMembershipsForUser(userId);
    expect(defaultReader.customer.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId, mergedIntoCustomerId: null } }));
    expect(result).toMatchObject({ memberships: [{ userId, storeId: "store-a", customerId: row.id, providers: ["legacy_user_id"] }], conflicts: [] });
  });

  it("does not override verified links or conflicts and fails closed on duplicate legacy customers", async () => {
    const linked = customer("verified-member", "store-a");
    const a = customer("conflict-a", "store-b"), b = customer("conflict-b", "store-b");
    const { database } = reader([verified("link", linked), verified("link-a", a), verified("link-b", b)], [
      customer("legacy-a", "store-a"), customer("legacy-b", "store-b"),
      customer("duplicate-1", "store-c"), customer("duplicate-2", "store-c"),
    ]);
    const result = await resolveCentralMembershipsForUser(userId, database);
    expect(result.memberships).toMatchObject([{ storeId: "store-a", customerId: linked.id, providers: ["line"] }]);
    expect(result.conflicts).toEqual([
      { storeId: "store-b", reason: "multiple_customers_in_store" },
      { storeId: "store-c", reason: "multiple_customers_in_store" },
    ]);
  });

  it("does not restore a legacy membership after an approved unlink", async () => {
    const revoked = customer("revoked", "store-a"), other = customer("other", "store-b");
    const { mock, database } = reader([], [revoked, other], [{ storeId: revoked.storeId, customerId: revoked.id }]);
    const result = await resolveCentralMembershipsForUser(userId, database);
    expect(mock.centralMemberLinkReviewRequest.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId, type: "UNLINK_REQUEST", status: "APPROVED" },
    }));
    expect(result.memberships).toMatchObject([{ storeId: "store-b", customerId: other.id, providers: ["legacy_user_id"] }]);
    expect(await resolveCentralMemberCustomerForStore(userId, "store-a", database)).toBeNull();
    expect(await resolveCentralMemberCustomerForStore(userId, "store-b", database)).toMatchObject({ customerId: other.id });
  });

  it("reads all ownership evidence from the supplied transaction instead of the global client", async () => {
    const { mock, database } = reader([], [customer("member", "store-a")]);
    expect(await resolveCentralMemberCustomerForStore(userId, "store-a", database)).toMatchObject({ customerId: "member" });
    expect(mock.customerIdentityLink.findMany).toHaveBeenCalledTimes(1);
    expect(mock.customer.findMany).toHaveBeenCalledTimes(1);
    expect(mock.centralMemberLinkReviewRequest.findMany).toHaveBeenCalledTimes(1);
    expect(defaultReader.customerIdentityLink.findMany).not.toHaveBeenCalled();
    expect(defaultReader.customer.findMany).not.toHaveBeenCalled();
    expect(defaultReader.centralMemberLinkReviewRequest.findMany).not.toHaveBeenCalled();
  });

  it("shows an explicit recovery message instead of a blank member page", () => {
    const page = readFileSync("src/app/store-select/page.tsx", "utf8");
    expect(page).toContain("無法確認店舖資訊");
    expect(page).toContain("目前找不到可選擇的門市");
    expect(page).toContain("請聯絡店家協助確認會員資料");
  });
});
