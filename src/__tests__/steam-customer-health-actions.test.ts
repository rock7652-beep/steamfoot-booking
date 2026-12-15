import { beforeEach, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";
import { deleteSteamCustomerHealth, saveSteamCustomerHealth } from "@/server/actions/steam-customer-health";

const m = vi.hoisted(() => ({
  authorize: vi.fn(), canRead: vi.fn(), writeStore: vi.fn(), requireSteam: vi.fn(), feature: vi.fn(),
  customer: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), audit: vi.fn(), revalidate: vi.fn(),
}));
vi.mock("@/lib/permissions", () => ({ requireWritablePermission: m.authorize, checkPermission: m.canRead }));
vi.mock("@/lib/store", () => ({ resolveWriteStoreId: m.writeStore }));
vi.mock("@/lib/industry-module-server", () => ({ requireSteamfootStore: m.requireSteam }));
vi.mock("@/lib/feature-gate", () => ({ requireStoreFeature: m.feature }));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidate }));
vi.mock("@/lib/db", () => ({
  prisma: {
    $transaction: (work: (client: unknown) => unknown) => work({
      customer: { findFirst: m.customer },
      customerHealthRecord: { createManyAndReturn: m.create, updateMany: m.update, deleteMany: m.remove },
      auditLog: { create: m.audit },
    }),
  },
}));

const scope = { storeId: "store-a", customerId: "customer-a" };
const revision = { id: "record-a", updatedAt: "2025-01-01T00:00:00.000Z" };
function form(date = "2025-01-01") {
  const input = new FormData();
  input.set("requestId", "5d17ddb1-058b-462f-ba66-c1bf2c95ac68");
  input.set("measuredAt", date);
  input.set("weight", "60");
  return input;
}

beforeEach(() => {
  vi.resetAllMocks();
  m.authorize.mockResolvedValue({ id: "manager", role: "MANAGER", storeId: "store-a", staffId: "staff" });
  m.canRead.mockResolvedValue(true);
  m.writeStore.mockResolvedValue("store-a");
  m.customer.mockResolvedValue({ height: 160 });
  m.create.mockResolvedValue([{ id: "new-record" }]);
  m.update.mockResolvedValue({ count: 1 });
  m.remove.mockResolvedValue({ count: 1 });
});

it("creates a scoped native measurement and only audits the first submission", async () => {
  m.create.mockResolvedValueOnce([{ id: "new-record" }]).mockResolvedValueOnce([]);
  expect(await saveSteamCustomerHealth(scope, null, form())).toMatchObject({ saved: true });
  expect(await saveSteamCustomerHealth(scope, null, form())).toMatchObject({ saved: true });
  expect(m.create).toHaveBeenCalledWith(expect.objectContaining({
    skipDuplicates: true,
    data: expect.objectContaining({ ...scope, source: "STEAMFOOT", weight: 60, bmi: 23.4 }),
  }));
  expect(m.create.mock.calls[0]).toEqual(m.create.mock.calls[1]);
  expect(m.audit).toHaveBeenCalledExactlyOnceWith({ data: {
    actorUserId: "manager", storeId: "store-a", targetType: "CustomerHealthRecord", targetId: "new-record", action: "CREATE",
  } });
});

it("updates and deletes only the specified revision for the local customer", async () => {
  expect(await saveSteamCustomerHealth(scope, revision, form())).toMatchObject({ saved: true });
  expect(await deleteSteamCustomerHealth(scope, revision)).toMatchObject({ success: true });
  const where = expect.objectContaining({ ...scope, id: revision.id, updatedAt: new Date(revision.updatedAt) });
  expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ where }));
  expect(m.remove).toHaveBeenCalledWith({ where });
  expect(m.audit).toHaveBeenCalledTimes(2);
});

it("preserves newer and unrelated records when the requested revision does not match", async () => {
  m.update.mockResolvedValue({ count: 0 });
  m.remove.mockResolvedValue({ count: 0 });
  expect(await saveSteamCustomerHealth(scope, revision, form())).toMatchObject({ error: expect.stringContaining("已變更") });
  expect(await deleteSteamCustomerHealth(scope, revision)).toMatchObject({ success: false });
  expect(m.audit).not.toHaveBeenCalled();
});

it("rejects cross-store, missing customer, non-steamfoot, and read-only requests before writing", async () => {
  expect(await deleteSteamCustomerHealth({ ...scope, storeId: "other" }, revision)).toMatchObject({ success: false });
  m.customer.mockResolvedValueOnce(null);
  expect(await deleteSteamCustomerHealth(scope, revision)).toMatchObject({ success: false });
  m.requireSteam.mockRejectedValueOnce(new AppError("FORBIDDEN", "非蒸足門市"));
  expect(await deleteSteamCustomerHealth(scope, revision)).toMatchObject({ success: false });
  m.authorize.mockRejectedValueOnce(new AppError("FORBIDDEN", "查看模式下不可執行操作"));
  expect(await deleteSteamCustomerHealth(scope, revision)).toMatchObject({ success: false });
  expect(m.remove).not.toHaveBeenCalled();
});

it("rejects invalid calendar dates before touching the database", async () => {
  expect(await saveSteamCustomerHealth(scope, null, form("2025-02-30"))).toMatchObject({ error: expect.any(String) });
  expect(m.customer).not.toHaveBeenCalled();
});
