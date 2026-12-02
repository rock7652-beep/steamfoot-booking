import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ permission: vi.fn(), store: vi.fn(), find: vi.fn(), update: vi.fn(), staff: vi.fn(), user: vi.fn(), enabled: vi.fn(),
  tx: { queryRaw: vi.fn(), find: vi.fn(), update: vi.fn(), staff: vi.fn(), user: vi.fn() } }));
vi.mock("@/lib/permissions", () => ({ requirePermission: m.permission }));
vi.mock("@/lib/store", () => ({ getActiveStoreForRead: m.store }));
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: async () => "steamfoot" }));
vi.mock("@/lib/line-config", () => ({ getLineConfigForStore: () => ({ expectedBasicId: "@own-store" }) }));
vi.mock("@/server/services/manager-notification-delivery", () => ({ migrateManagerRecipients: vi.fn() }));
vi.mock("@/server/services/store-manager-report", () => ({ storeManagerReportEnabled: m.enabled }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {
  storeLineNotificationRecipient: { findFirst: m.find, updateMany: m.update }, staff: { findFirst: m.staff }, user: { findFirst: m.user },
  $transaction: async (fn: (tx: unknown) => unknown) => fn({ $queryRaw: m.tx.queryRaw,
    storeLineNotificationRecipient: { findFirst: m.tx.find, update: m.tx.update }, staff: { findFirst: m.tx.staff }, user: { findFirst: m.tx.user }, account: { findFirst: async () => null } }),
} }));
import { confirmStoreLineNotificationRecipientStaff, setManagerNotificationPreference } from "@/server/actions/store-line-notification-recipients";
import { managerNotificationOptions, managerPreferences } from "@/lib/manager-notification-preferences";

// AI 數位店長日報: its own preference (off by default), offered where the store's AI is live, for a LINE confirmed as
// a staff member's own back-office account.
beforeEach(() => {
  vi.resetAllMocks();
  m.permission.mockResolvedValue({ id: "u1", staffId: "st1", role: "OWNER" });
  m.store.mockResolvedValue("a");
  m.staff.mockResolvedValue({ id: "st1" });
  m.update.mockResolvedValue({ count: 1 });
  m.enabled.mockResolvedValue(true);
  m.tx.find.mockResolvedValue({ id: "r", isActive: true, lineUserId: "U1", staffId: "st1", legacyStaffId: null, preferences: {}, sameDayBookingEnabled: false });
  m.tx.staff.mockResolvedValue({ id: "st1", displayName: "店主", user: { role: "OWNER" } });
});

describe("AI store manager report preference", () => {
  it("is its own option, off by default, and only offered where the store's AI is live", () => {
    expect(managerPreferences({}).managerReport).toBe(false);
    expect(managerPreferences({}).digest).toBe(true);
    expect(managerNotificationOptions().some((o) => o.key === "managerReport")).toBe(false);
    expect(managerNotificationOptions(false, false, true).some((o) => o.key === "managerReport")).toBe(true);
    expect(managerNotificationOptions(true, false, true).some((o) => o.key === "managerReport")).toBe(false);
    expect(managerNotificationOptions(false, true, true).some((o) => o.key === "managerReport")).toBe(false);
  });

  it("turns on only for a confirmed account of this store where the store's AI is live", async () => {
    expect((await setManagerNotificationPreference("r", "managerReport", true, "a")).success).toBe(true);
    expect(m.tx.update).toHaveBeenCalledWith({ where: { id: "r" }, data: { preferences: expect.objectContaining({ managerReport: true, digest: true }) } });
    m.tx.find.mockResolvedValue({ id: "r", isActive: true, lineUserId: "U1", staffId: null, legacyStaffId: null, preferences: {}, sameDayBookingEnabled: false });
    expect(await setManagerNotificationPreference("r", "managerReport", true, "a")).toMatchObject({ success: false, error: expect.stringContaining("確認") });
    m.tx.find.mockResolvedValue({ id: "r", isActive: true, lineUserId: "U1", staffId: "st-gone", legacyStaffId: null, preferences: {}, sameDayBookingEnabled: false });
    m.tx.staff.mockResolvedValue(null);
    expect((await setManagerNotificationPreference("r", "managerReport", true, "a")).success).toBe(false);
    m.enabled.mockResolvedValue(false);
    expect(await setManagerNotificationPreference("r", "managerReport", true, "a")).toMatchObject({ success: false, error: expect.stringContaining("AI 數位管家") });
    // Turning it off is always possible.
    expect((await setManagerNotificationPreference("r", "managerReport", false, "a")).success).toBe(true);
  });
});

describe("confirm the recipient's own back-office account", () => {
  it("issues a code owned by the acting staff member for the LINE already bound", async () => {
    m.find.mockResolvedValue({ lineUserId: "U1" });
    const result = await confirmStoreLineNotificationRecipientStaff("r", "a");
    expect(result.success).toBe(true);
    if (result.success) expect(decodeURIComponent(result.data.bindUrl)).toMatch(/綁定通知 [A-F0-9]{10}$/);
    expect(m.staff).toHaveBeenCalledWith({ where: { id: "st1", storeId: "a", status: "ACTIVE" }, select: { id: true } });
    expect(m.update).toHaveBeenCalledWith({ where: { id: "r", storeId: "a", lineUserId: "U1" },
      data: { bindingCode: expect.stringMatching(/^[A-F0-9]{10}$/), bindingCodeExpiresAt: expect.any(Date), bindingStaffId: "st1" } });
  });

  it("refuses someone who is not staff of this store, an unbound recipient, or another store", async () => {
    m.staff.mockResolvedValue(null);
    expect((await confirmStoreLineNotificationRecipientStaff("r", "a")).success).toBe(false);
    m.staff.mockResolvedValue({ id: "st1" });
    m.find.mockResolvedValue({ lineUserId: null });
    expect((await confirmStoreLineNotificationRecipientStaff("r", "a")).success).toBe(false);
    m.store.mockResolvedValue("b");
    expect((await confirmStoreLineNotificationRecipientStaff("r", "a")).success).toBe(false);
    expect(m.update).not.toHaveBeenCalled();
  });
});

// HQ administrators (no staff record in the store) confirm their own LINE as themselves.
describe("HQ administrator's own confirmation", () => {
  it("an active HQ administrator gets a code of their own; nobody else's identity is used", async () => {
    m.permission.mockResolvedValue({ id: "admin-u", staffId: null, role: "ADMIN" });
    m.user.mockResolvedValue({ id: "admin-u" });
    m.find.mockResolvedValue({ lineUserId: "U1" });
    expect((await confirmStoreLineNotificationRecipientStaff("r", "a")).success).toBe(true);
    expect(m.user).toHaveBeenCalledWith({ where: { id: "admin-u", role: "ADMIN", status: "ACTIVE" }, select: { id: true } });
    expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ bindingStaffId: "hq:admin-u" }) }));
  });

  it("an inactive administrator, or a store role without a staff record here, cannot confirm", async () => {
    m.find.mockResolvedValue({ lineUserId: "U1" });
    m.permission.mockResolvedValue({ id: "admin-u", staffId: null, role: "ADMIN" });
    m.user.mockResolvedValue(null);
    expect((await confirmStoreLineNotificationRecipientStaff("r", "a")).success).toBe(false);
    m.permission.mockResolvedValue({ id: "mgr-u", staffId: "st-elsewhere", role: "MANAGER" });
    m.staff.mockResolvedValue(null);
    m.user.mockResolvedValue({ id: "mgr-u" });
    expect((await confirmStoreLineNotificationRecipientStaff("r", "a")).success).toBe(false);
    expect(m.update).not.toHaveBeenCalled();
  });

  it("a recipient confirmed as an HQ administrator can turn the report on while that administrator is active", async () => {
    m.tx.find.mockResolvedValue({ id: "r", isActive: true, lineUserId: "U1", staffId: "hq:admin-u", legacyStaffId: null, preferences: {}, sameDayBookingEnabled: false });
    m.tx.user.mockResolvedValue({ name: "System Admin" });
    expect((await setManagerNotificationPreference("r", "managerReport", true, "a")).success).toBe(true);
    expect(m.tx.staff).not.toHaveBeenCalled();
    m.tx.user.mockResolvedValue(null); // no longer an active administrator
    expect((await setManagerNotificationPreference("r", "managerReport", true, "a")).success).toBe(false);
  });
});
