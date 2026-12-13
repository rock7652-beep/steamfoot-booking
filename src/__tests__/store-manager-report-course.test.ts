import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ module: vi.fn(), feature: vi.fn(), presentation: vi.fn(), settings: vi.fn(), slots: vi.fn(),
  today: vi.fn(), receipts: vi.fn(), care: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/feature-gate", () => ({ hasStoreFeature: m.feature, getStoreFeaturePresentation: m.presentation }));
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: m.module }));
vi.mock("@/server/services/ai-butler-settings", () => ({ readAiButlerSettings: m.settings }));
vi.mock("@/server/services/day-slot-availability", () => ({ computeDaySlots: m.slots }));
const serving = vi.hoisted(() => ({ beauty: true }));
vi.mock("@/server/services/store-ai-module", () => ({ storeAiModuleServing: async () => serving.beauty }));
vi.mock("@/server/queries/course-home", () => ({ getCourseHomeToday: m.today, getCourseReceiptTotals: m.receipts, getCourseCareCounts: m.care }));
import { FEATURES } from "@/lib/feature-flags";
import { buildStoreManagerReport, formatStoreManagerReport, redactStoreManagerReport, staffReportView, storeManagerReportEnabled,
  type StoreManagerReport } from "@/server/services/store-manager-report";
import { courseReportMetrics } from "@/server/services/course-manager-report-metrics";

// P3-2: a course store's report reads its numbers from the course home's own services; layout and order are the 蒸足 report's.
const course: StoreManagerReport = {
  module: "course",
  yesterday: { date: "2026-12-04", revenue: 12000, visits: 18, day: "unknown" },
  today: { date: "2026-12-05", bookings: 12, people: 12, sessions: 3, nextOpenSlots: [], closed: false },
  requests: { open: 0, stale: 0, pending: 0, inProgress: 0, created: 0, closedYesterday: { handled: 0, dismissed: 0 }, items: [] },
  expiringPlans: { count: 4, items: [], days: 14 },
  ai: { turns: 5, answered: 5, undelivered: 0, images: 0, completed: {}, unresolved: { count: 0, names: [] } },
  attention: [],
  generatedAt: "2026-12-04 22:00",
};
const ALL = { revenue: true, bookings: true, plans: true, ai: true, payments: true };

beforeEach(() => {
  vi.resetAllMocks();
  m.feature.mockResolvedValue(true);
  m.settings.mockResolvedValue({ settings: { enabled: true } });
});

describe("course store report", () => {
  it("keeps the report's sections and order, in course wording, with no open-slot line", () => {
    expect(formatStoreManagerReport(course, ALL)).toEqual([
      "📊 AI 數位店長日報｜12/4（五）",
      "", "■ 今日營運（12/4 截至 22:00）", "營收 NT$12,000｜出席 18 人次",
      "", "■ AI 今日工作成果（12/4）", "完整回覆 5 輪",
      "", "■ 今日顧客關懷成果", "・4 位會員方案 14 天內到期", "→ 至顧客關懷查看名單，聯繫會員安排上課或續購",
      "", "■ 尚未完成・需店長處理", "目前無待處理事項",
      "", "■ 明日營運及預約（12/5）", "課堂 3 堂・預約 12 人",
      "", "資料統計：截至 12/4 22:00",
    ]);
  });

  it("tells zero apart from data that could not be read", () => {
    const zero = formatStoreManagerReport({ ...course, yesterday: { ...course.yesterday, revenue: 0, visits: 0 },
      today: { ...course.today, sessions: 0, bookings: 0, people: 0 }, expiringPlans: { count: 0, items: [], days: 14 } }, ALL);
    expect(zero).toEqual(expect.arrayContaining(["營收 NT$0｜出席 0 人次", "明日沒有排課"]));
    expect(zero.some((l) => l.startsWith("■ 今日顧客關懷成果"))).toBe(false);
    const unread = formatStoreManagerReport({ ...course, yesterday: { ...course.yesterday, revenue: null, visits: null },
      today: { ...course.today, sessions: null, bookings: null, people: null }, expiringPlans: { count: null, items: [], days: 14 } }, ALL);
    expect(unread).toEqual(expect.arrayContaining(["營收暫時無法取得｜出席人次暫時無法取得", "明日課堂暫時無法取得", "方案到期資料暫時無法取得"]));
    expect(unread.join("\n")).not.toMatch(/NT\$0|出席 0|沒有排課/);
  });

  it("shows only what the recipient may see, and a stored report is redacted the same way", () => {
    const view = { revenue: false, bookings: true, plans: false, ai: false, payments: false };
    const lines = formatStoreManagerReport(course, view);
    expect(lines).toContain("出席 18 人次");
    expect(lines.join("\n")).not.toMatch(/營收|顧客關懷|AI 今日成果/);
    const stored = formatStoreManagerReport(course, ALL).join("\n");
    expect(redactStoreManagerReport(stored, view)).toContain("出席 18 人次");
    expect(redactStoreManagerReport(stored, view)).not.toMatch(/營收|顧客關懷/);
  });
});

describe("course metrics come from the course home services", () => {
  const safe = <T,>(_part: string, run: () => Promise<T>) => run().catch(() => null);
  it("maps receipts, attendance, today's classes and the care count", async () => {
    m.receipts.mockResolvedValue({ net: 9500, gross: 10000 });
    m.today.mockImplementation(async (_s: string, date: string) => date === "2026-12-04" ? { attended: 7, sessions: 4, bookings: 9 } : { attended: 0, sessions: 2, bookings: 5 });
    m.care.mockResolvedValue({ expiring: 3 });
    const now = new Date("2026-12-05T01:00:00Z");
    expect(await courseReportMetrics("s", { today: "2026-12-05", yesterday: "2026-12-04", now }, safe)).toEqual({
      revenue: 9500, visits: 7, day: "unknown",
      today: { bookings: 5, people: 5, sessions: 2, nextOpenSlots: [], closed: false },
      expiringPlans: { count: 3, items: [], days: 14 },
    });
    expect(m.receipts).toHaveBeenCalledWith("s", "2026-12-04", "2026-12-04");
    // The store-wide care count (no staff scope): the report view decides who may see it.
    expect(m.care).toHaveBeenCalledWith("s", null, now);
  });

  it("a failed read is unavailable, never zero", async () => {
    m.receipts.mockRejectedValue(new Error("down"));
    m.today.mockRejectedValue(new Error("down"));
    m.care.mockRejectedValue(new Error("down"));
    expect(await courseReportMetrics("s", { today: "2026-12-05", yesterday: "2026-12-04", now: new Date() }, safe)).toMatchObject({
      revenue: null, visits: null, today: { bookings: null, sessions: null }, expiringPlans: { count: null } });
  });

  it("buildStoreManagerReport uses the course provider, not the 蒸足 booking engine", async () => {
    m.module.mockResolvedValue("course");
    m.receipts.mockResolvedValue({ net: 100 });
    m.today.mockResolvedValue({ attended: 1, sessions: 1, bookings: 1 });
    m.care.mockResolvedValue({ expiring: 0 });
    const report = await buildStoreManagerReport("s", new Date("2026-12-05T01:00:00Z"));
    expect(report).toMatchObject({ module: "course", yesterday: { revenue: 100, visits: 1 }, today: { sessions: 1, bookings: 1 } });
    expect(m.slots).not.toHaveBeenCalled();
  });
});

describe("who gets a course report", () => {
  it("course and 美業 stores need store AI and the LINE reminder feature; 美業 also its module open (P4-3)", async () => {
    m.module.mockResolvedValue("course");
    expect(await storeManagerReportEnabled("s")).toBe(true);
    m.feature.mockImplementation(async (_s: string, f: string) => f !== "line_reminder");
    expect(await storeManagerReportEnabled("s")).toBe(false);
    m.feature.mockResolvedValue(true);
    m.settings.mockResolvedValue({ settings: { enabled: false } });
    expect(await storeManagerReportEnabled("s")).toBe(false);
    m.module.mockResolvedValue("beauty");
    m.settings.mockResolvedValue({ settings: { enabled: true } });
    expect(await storeManagerReportEnabled("s")).toBe(true);
    m.feature.mockImplementation(async (_s: string, f: string) => f !== "line_reminder");
    expect(await storeManagerReportEnabled("s")).toBe(false);
    m.feature.mockResolvedValue(true);
    serving.beauty = false;
    try { expect(await storeManagerReportEnabled("s")).toBe(false); } finally { serving.beauty = true; }
    m.module.mockResolvedValue("spa");
    expect(await storeManagerReportEnabled("s")).toBe(false);
  });

  it("course plan data follows the care card: customer.read, care enabled, and every customer in view", async () => {
    m.module.mockResolvedValue("course");
    m.presentation.mockResolvedValue("ENABLED");
    const all = async () => true;
    expect((await staffReportView("s", { id: "o", role: "OWNER" }, all)).plans).toBe(true);
    m.presentation.mockResolvedValue("DISABLED");
    expect((await staffReportView("s", { id: "o", role: "OWNER" }, all)).plans).toBe(false);
    m.presentation.mockResolvedValue("ENABLED");
    expect((await staffReportView("s", { id: "o", role: "OWNER" }, async (_r, _s, code) => code !== "customer.read")).plans).toBe(false);
  });

  it("美業 plan data also needs the 美業 dashboard's plan access: wallet.read with 方案管理 and 顧客管理 (P4-3)", async () => {
    m.module.mockResolvedValue("beauty");
    m.presentation.mockResolvedValue("ENABLED");
    m.feature.mockResolvedValue(true);
    const all = async () => true;
    expect((await staffReportView("s", { id: "o", role: "OWNER" }, all)).plans).toBe(true);
    expect((await staffReportView("s", { id: "o", role: "OWNER" }, async (_r, _s, code) => code !== "wallet.read")).plans).toBe(false);
    m.feature.mockImplementation(async (_s: string, key: string) => key !== FEATURES.PLAN_MANAGEMENT);
    expect((await staffReportView("s", { id: "o", role: "OWNER" }, all)).plans).toBe(false);
    // 顧客管理 hidden or locked while 顧客經營 and 方案管理 stay on: the dashboard shows no plans, so neither does the report.
    m.feature.mockImplementation(async (_s: string, key: string) => key !== FEATURES.CUSTOMER_MANAGEMENT);
    expect((await staffReportView("s", { id: "o", role: "OWNER" }, all)).plans).toBe(false);
    m.feature.mockResolvedValue(true);
    m.presentation.mockResolvedValue("DISABLED");
    expect((await staffReportView("s", { id: "o", role: "OWNER" }, all)).plans).toBe(false);
  });
});

// P4-3: a 美業 store's report: the shared layout in 服務 wording, its 顧客關懷 count and visibility.
describe("美業 store report", () => {
  const beauty: StoreManagerReport = { ...course, module: "beauty", yesterday: { date: "2026-12-04", revenue: 8600, visits: 5, day: "unknown" },
    today: { date: "2026-12-05", bookings: 6, people: 6, nextOpenSlots: [], closed: false }, expiringPlans: { count: 2, items: [], days: 14 } };
  it("says 服務 and 預約 (no class or open-slot line), and points expiring plans to booking a service", () => {
    const lines = formatStoreManagerReport(beauty, ALL);
    expect(lines).toEqual(expect.arrayContaining(["營收 NT$8,600｜服務 5 人次", "預約 6 筆（6 人）", "・2 位會員方案 14 天內到期",
      "→ 至顧客關懷查看名單，聯繫會員安排服務或續購"]));
    expect(lines.join("\n")).not.toMatch(/課堂|出席|上課|可預約 \d+ 個時段|公休/);
  });
  it("plan data follows the 美業 care card's visibility, like a course store", async () => {
    m.module.mockResolvedValue("beauty");
    m.presentation.mockResolvedValue("ENABLED");
    expect((await staffReportView("s", { id: "o", role: "OWNER" }, async () => true)).plans).toBe(true);
    expect((await staffReportView("s", { id: "o", role: "OWNER" }, async (_r, _s, code) => code !== "customer.read")).plans).toBe(false);
    m.presentation.mockResolvedValue("DISABLED");
    expect((await staffReportView("s", { id: "o", role: "OWNER" }, async () => true)).plans).toBe(false);
  });
});
