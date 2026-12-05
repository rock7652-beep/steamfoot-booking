import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ order: [] as string[], staffView: vi.fn(), permission: vi.fn(), store: vi.fn(), find: vi.fn(), update: vi.fn(), staff: vi.fn(), user: vi.fn(), enabled: vi.fn(),
  tx: { queryRaw: vi.fn(), find: vi.fn(), update: vi.fn(), staff: vi.fn(), user: vi.fn() } }));
vi.mock("@/lib/permissions", () => ({ requirePermission: m.permission }));
vi.mock("@/lib/store", () => ({ getActiveStoreForRead: m.store }));
const industry = vi.hoisted(() => ({ module: "steamfoot" }));
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: async () => industry.module }));
vi.mock("@/server/services/course-access", () => ({ courseManager: async () => ({ storeId: "a" }) }));
vi.mock("@/lib/feature-gate", () => ({ requireStoreFeature: async () => undefined }));
vi.mock("@/lib/line-config", () => ({ getLineConfigForStore: () => ({ expectedBasicId: "@own-store" }) }));
vi.mock("@/server/services/manager-notification-delivery", () => ({ migrateManagerRecipients: vi.fn() }));
vi.mock("@/server/services/store-manager-report", () => ({ storeManagerReportEnabled: m.enabled, staffReportView: m.staffView }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {
  storeLineNotificationRecipient: { findFirst: m.find, updateMany: m.update }, staff: { findFirst: m.staff }, user: { findFirst: m.user },
  $transaction: async (fn: (tx: unknown) => unknown) => { m.order.push("transaction"); return fn({ $queryRaw: m.tx.queryRaw,
    storeLineNotificationRecipient: { findFirst: m.tx.find, update: m.tx.update }, staff: { findFirst: m.tx.staff }, user: { findFirst: m.tx.user }, account: { findFirst: async () => null } }); },
} }));
import { setManagerNotificationPreference } from "@/server/actions/store-line-notification-recipients";
import { managerNotificationOptions, managerPreferences } from "@/lib/manager-notification-preferences";

// AI 數位店長日報: its own preference (off by default), offered where the store's AI is live, authorised by the
// person who turns it on (no separate confirmation).
beforeEach(() => {
  vi.resetAllMocks();
  m.order.length = 0;
  industry.module = "steamfoot";
  m.permission.mockResolvedValue({ id: "u1", staffId: "st1", role: "OWNER" });
  m.store.mockResolvedValue("a");
  m.staff.mockResolvedValue({ id: "st1" });
  m.update.mockResolvedValue({ count: 1 });
  m.enabled.mockResolvedValue(true);
  m.staffView.mockResolvedValue({ revenue: false, bookings: true, plans: false, ai: false });
  m.tx.find.mockResolvedValue({ id: "r", isActive: true, lineUserId: "U1", staffId: null, legacyStaffId: null, preferences: {}, sameDayBookingEnabled: false });
  m.tx.staff.mockResolvedValue({ id: "st1", displayName: "店主", user: { role: "OWNER" } });
});

describe("AI store manager report preference", () => {
  it("is its own option, off by default, and only offered where the store's AI is live", () => {
    expect(managerPreferences({}).managerReport).toBe(false);
    expect(managerPreferences({}).digest).toBe(true);
    expect(managerNotificationOptions().some((o) => o.key === "managerReport")).toBe(false);
    expect(managerNotificationOptions(false, false, true).some((o) => o.key === "managerReport")).toBe(true);
    // P3-2: course stores whose store AI is live get the same report; P4-3: so do 美業 stores.
    expect(managerNotificationOptions(true, false, true).some((o) => o.key === "managerReport")).toBe(true);
    expect(managerNotificationOptions(true, false, false).some((o) => o.key === "managerReport")).toBe(false);
    expect(managerNotificationOptions(false, true, true).some((o) => o.key === "managerReport")).toBe(true);
    expect(managerNotificationOptions(false, true, false).some((o) => o.key === "managerReport")).toBe(false);
  });

  it("美業 offers the AI's 客人需求 notice only where its store AI is entitled (P4-1)", () => {
    const keys = (storeAi: boolean) => managerNotificationOptions(false, true, false, storeAi).map((o) => o.key);
    expect(keys(false)).not.toContain("support");
    expect(keys(true)).toContain("support");
    expect(keys(true).filter((k) => k !== "support")).toEqual(keys(false));
  });

  it("a course store can turn it on once its store AI is live (P3-2), and is refused while it is not", async () => {
    industry.module = "course";
    m.staff.mockImplementation(async ({ select }: { select: Record<string, unknown> }) => select.displayName ? { id: "st1", displayName: "店主", user: { role: "OWNER" } } : { id: "st1" });
    expect((await setManagerNotificationPreference("r", "managerReport", true, "a")).success).toBe(true);
    expect(m.tx.update).toHaveBeenCalledWith({ where: { id: "r" }, data: { preferences: expect.objectContaining({ managerReport: true }), staffId: "st1" } });
    m.tx.update.mockClear();
    m.enabled.mockResolvedValue(false);
    expect(await setManagerNotificationPreference("r", "managerReport", true, "a")).toMatchObject({ success: false });
    expect(m.tx.update).not.toHaveBeenCalled();
  });

  it("turning it on records the person who did so; turning it off clears them", async () => {
    m.staffView.mockResolvedValue({ revenue: true, bookings: true, plans: true, ai: true });
    m.staff.mockImplementation(async ({ select }: { select: Record<string, unknown> }) => select.displayName ? { id: "st1", displayName: "店主", user: { role: "OWNER" } } : { id: "st1" });
    // The receipt carries whose permissions the report now follows, so the card updates without a page refresh.
    expect(await setManagerNotificationPreference("r", "managerReport", true, "a")).toEqual({ success: true, data: { reportGrantedBy: "店主", reportIncludesRevenue: true } });
    expect(m.staff).toHaveBeenCalledWith({ where: { id: "st1", storeId: "a", status: "ACTIVE" }, select: { id: true } });
    expect(m.tx.update).toHaveBeenCalledWith({ where: { id: "r" }, data: { preferences: expect.objectContaining({ managerReport: true, digest: true }), staffId: "st1" } });
    // Another person turning it on becomes the new authoriser.
    m.tx.find.mockResolvedValue({ id: "r", isActive: true, lineUserId: "U1", staffId: "st-old", legacyStaffId: null, preferences: { managerReport: true }, sameDayBookingEnabled: false });
    expect((await setManagerNotificationPreference("r", "managerReport", true, "a")).success).toBe(true);
    expect(m.tx.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ staffId: "st1" }) }));
    expect((await setManagerNotificationPreference("r", "managerReport", false, "a")).success).toBe(true);
    expect(m.tx.update).toHaveBeenLastCalledWith({ where: { id: "r" }, data: { preferences: expect.objectContaining({ managerReport: false }), staffId: null } });
    expect(await setManagerNotificationPreference("r", "managerReport", false, "a")).toEqual({ success: true, data: { reportGrantedBy: null, reportIncludesRevenue: false } });
  });

  it("other preferences never overwrite or clear the report authoriser", async () => {
    m.tx.find.mockResolvedValue({ id: "r", isActive: true, lineUserId: "U1", staffId: "st-old", legacyStaffId: null, preferences: { managerReport: true }, sameDayBookingEnabled: false });
    for (const [key, on] of [["digest", false], ["sameDay", true], ["vip", true]] as const) {
      expect((await setManagerNotificationPreference("r", key, on, "a")).success).toBe(true);
      expect(m.tx.update.mock.lastCall![0].data).not.toHaveProperty("staffId");
    }
  });

  it("cannot be turned on without the store's AI, a bound active LINE, or an identity of the acting person here", async () => {
    m.enabled.mockResolvedValue(false);
    expect(await setManagerNotificationPreference("r", "managerReport", true, "a")).toMatchObject({ success: false, error: expect.stringContaining("AI 數位管家") });
    m.enabled.mockResolvedValue(true);
    m.tx.find.mockResolvedValue({ id: "r", isActive: true, lineUserId: null, staffId: null, legacyStaffId: null, preferences: {}, sameDayBookingEnabled: false });
    expect((await setManagerNotificationPreference("r", "managerReport", true, "a")).success).toBe(false);
    m.tx.find.mockResolvedValue({ id: "r", isActive: true, lineUserId: "U1", staffId: null, legacyStaffId: null, preferences: {}, sameDayBookingEnabled: false });
    m.permission.mockResolvedValue({ id: "u-x", staffId: "st-elsewhere", role: "MANAGER" });
    m.staff.mockResolvedValue(null);
    expect((await setManagerNotificationPreference("r", "managerReport", true, "a")).success).toBe(false);
    m.store.mockResolvedValue("b");
    expect((await setManagerNotificationPreference("r", "managerReport", true, "a")).success).toBe(false);
    expect(m.tx.update).not.toHaveBeenCalled();
  });

  it("an active HQ administrator authorises as themselves; an inactive one cannot", async () => {
    m.permission.mockResolvedValue({ id: "admin-u", staffId: null, role: "ADMIN" });
    m.user.mockResolvedValue({ id: "admin-u" });
    expect((await setManagerNotificationPreference("r", "managerReport", true, "a")).success).toBe(true);
    expect(m.user).toHaveBeenCalledWith({ where: { id: "admin-u", role: "ADMIN", status: "ACTIVE" }, select: { id: true } });
    expect(m.tx.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ staffId: "hq:admin-u" }) }));
    m.user.mockResolvedValue(null);
    m.tx.update.mockClear();
    expect((await setManagerNotificationPreference("r", "managerReport", true, "a")).success).toBe(false);
    expect(m.tx.update).not.toHaveBeenCalled();
  });

  it("store and actor checks run before the transaction, which only locks, reads and writes the row", async () => {
    m.enabled.mockImplementation(async () => { m.order.push("report_enabled"); return true; });
    m.staff.mockImplementation(async () => { m.order.push("actor"); return { id: "st1" }; });
    expect((await setManagerNotificationPreference("r", "managerReport", true, "a")).success).toBe(true);
    expect(m.order.indexOf("transaction")).toBeGreaterThan(Math.max(m.order.indexOf("report_enabled"), m.order.indexOf("actor")));
    // A refused check never opens the transaction (no row lock taken).
    m.order.length = 0;
    m.enabled.mockResolvedValue(false);
    expect((await setManagerNotificationPreference("r", "managerReport", true, "a")).success).toBe(false);
    expect(m.order).not.toContain("transaction");
    expect(m.tx.queryRaw).toHaveBeenCalledTimes(1);
  });
});
