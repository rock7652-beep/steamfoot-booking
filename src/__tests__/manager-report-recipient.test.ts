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

// AI 數位店長日報 is the AI 數位管家's own daily work: no switch, no authoriser set by a switch; other preferences keep any
// stored legacy value (the former managerReport switch and its authoriser) untouched.
beforeEach(() => {
  vi.resetAllMocks();
  m.order.length = 0;
  industry.module = "steamfoot";
  m.permission.mockResolvedValue({ id: "u1", staffId: "st1", role: "OWNER" });
  m.store.mockResolvedValue("a");
  m.staff.mockResolvedValue({ id: "st1" });
  m.update.mockResolvedValue({ count: 1 });
  m.enabled.mockResolvedValue(true);
  m.tx.find.mockResolvedValue({ id: "r", isActive: true, lineUserId: "U1", staffId: null, legacyStaffId: null, preferences: {}, sameDayBookingEnabled: false });
});

describe("AI store manager report needs no switch", () => {
  it("is not a preference any module offers or can set", async () => {
    expect(managerPreferences({ managerReport: true })).not.toHaveProperty("managerReport");
    expect(managerPreferences({}).digest).toBe(true);
    for (const [course, beauty, storeAi] of [[false, false, true], [true, false, true], [false, true, true], [false, false, false]] as const)
      expect(managerNotificationOptions(course, beauty, storeAi).some((o) => (o.key as string) === "managerReport")).toBe(false);
    expect(await setManagerNotificationPreference("r", "managerReport", true, "a")).toMatchObject({ success: false });
    expect(m.tx.update).not.toHaveBeenCalled();
  });

  it("美業 offers the AI's 客人需求 notice only where its store AI is entitled (P4-1)", () => {
    const keys = (storeAi: boolean) => managerNotificationOptions(false, true, storeAi).map((o) => o.key);
    expect(keys(false)).not.toContain("support");
    expect(keys(true)).toContain("support");
    expect(keys(true).filter((k) => k !== "support")).toEqual(keys(false));
  });

  it("other preferences keep the stored legacy value and its authoriser as they were", async () => {
    m.tx.find.mockResolvedValue({ id: "r", isActive: true, lineUserId: "U1", staffId: "st-old", legacyStaffId: null, preferences: { managerReport: true }, sameDayBookingEnabled: false });
    for (const [key, on] of [["digest", false], ["sameDay", true], ["vip", true]] as const) {
      expect((await setManagerNotificationPreference("r", key, on, "a")).success).toBe(true);
      const data = m.tx.update.mock.lastCall![0].data;
      expect(data).not.toHaveProperty("staffId");
      expect(data.preferences).toMatchObject({ managerReport: true, [key]: on });
    }
  });

  it("the transaction only locks, reads and writes the row", async () => {
    expect((await setManagerNotificationPreference("r", "digest", false, "a")).success).toBe(true);
    expect(m.tx.queryRaw).toHaveBeenCalledTimes(1);
    expect(m.enabled).not.toHaveBeenCalled();
  });
});
