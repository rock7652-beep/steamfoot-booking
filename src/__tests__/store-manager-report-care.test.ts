import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/base-url", () => ({ deriveBaseUrl: () => "https://www.steamfoot.com" }));
vi.mock("@/lib/line", () => ({ pushMessage: vi.fn() }));
vi.mock("@/lib/feature-gate", () => ({ hasStoreFeature: vi.fn(), getStoreFeaturePresentation: vi.fn() }));
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: vi.fn() }));
vi.mock("@/server/services/ai-butler-settings", () => ({ readAiButlerSettings: vi.fn() }));
vi.mock("@/server/services/day-slot-availability", () => ({ computeDaySlots: vi.fn() }));
vi.mock("@/server/queries/customer-care-activity", () => ({ getCustomerCareActivity: vi.fn() }));
vi.mock("@/server/queries/customer-care", () => ({ getCustomerCareOverview: vi.fn() }));
vi.mock("@/server/queries/customer-care-cancelled", () => ({ getCancelledWithoutRebookCustomers: vi.fn() }));
vi.mock("@/server/queries/conversion-metrics", () => ({ getMonthlyUnconvertedCustomers: vi.fn() }));
vi.mock("@/server/queries/customer-birthday", () => ({ getBirthdayCustomersForMonth: vi.fn() }));
vi.mock("@/server/queries/course-customer-care", () => ({ getCourseCustomerCare: vi.fn() }));

import { formatStoreManagerReport, redactStoreManagerReport, type ReportView, type StoreManagerReport } from "@/server/services/store-manager-report";
import { buildStoreManagerNotificationMessage } from "@/server/services/store-manager-line-notifications";
import { getStoreCarePendingSummary, summarizeCarePending } from "@/server/queries/customer-care-summary";
import { pickReportGuide, reportGuideKindOf, type ReportGuide } from "@/lib/store-manager-report-guides";
import { readReportGuides } from "@/server/services/store-manager-report-guides";
import { recentReportGuides } from "@/server/services/daily-report-merge";
import { getStoreFeaturePresentation } from "@/lib/feature-gate";
import type { CareActivity, CareNoticeState } from "@/lib/customer-care-lifecycle";

// E3: 日報顧客關懷（待關懷人數與顧客經營頁同一判斷）與每份最多一項的既有功能建議。資料皆為合成。
const now = new Date("2026-12-10T01:00:00Z"); // 台北 12/10 09:00
const today = "2026-12-10";
const empty = () => ({ latest: new Map<string, CareActivity>(), nextBookings: new Map<string, string>(), notices: new Map<string, CareNoticeState>() });
const activity = (reason: CareActivity["reason"], nextDate: string | null): CareActivity =>
  ({ id: "f", reason, year: 2026, result: "CONTACTED", note: null, date: "", createdAt: "", by: "", nextDate });

describe("待關懷人數（summarizeCarePending）", () => {
  const sections = [
    { reason: "birthday" as const, title: "本月生日", customerIds: ["b"] },
    { reason: "inactive" as const, title: "好久不見", customerIds: ["a", "c", "d"] },
    { reason: "cancelled" as const, title: "取消後未再預約", customerIds: ["a", "e"] },
    { reason: "low" as const, title: "額度快用完", customerIds: ["c", "f"] },
  ];

  it("counts each customer once, under the first section, so the reasons add up to the total", () => {
    const s = summarizeCarePending(sections, empty(), 2026, today, now);
    expect(s.reasons).toEqual([{ title: "本月生日", count: 1 }, { title: "好久不見", count: 3 }, { title: "取消後未再預約", count: 1 }, { title: "額度快用完", count: 1 }]);
    expect(s.pending).toBe(6);
    expect(s.notified).toBe(0);
  });

  it("leaves out customers already booked, recorded with a later follow-up date, or greeted", () => {
    const a = empty();
    a.nextBookings.set("d", "12/12 10:00");
    a.latest.set("e:cancelled", activity("cancelled", "2026-12-20"));
    a.latest.set("b:birthday", { ...activity("birthday", null), year: 2026 });
    const s = summarizeCarePending(sections, a, 2026, today, now);
    expect(s.reasons).toEqual([{ title: "好久不見", count: 2 }, { title: "額度快用完", count: 1 }]);
    expect(s.pending).toBe(3);
  });

  it("a section with nobody pending is not listed", () => {
    expect(summarizeCarePending([{ reason: "expiring", title: "方案快到期", customerIds: [] }], empty(), 2026, today, now))
      .toEqual({ pending: 0, notified: 0, reasons: [] });
  });

  it("holds back a customer who got the matching automatic notice in the last 7 days (sent is not a completed contact)", () => {
    const a = empty();
    const notice = (reason: "low" | "expiring", daysAgo: number) => ({ label: "x", date: "", at: new Date(now.getTime() - daysAgo * 86_400_000).toISOString(), reason });
    a.notices.set("f", { notices: [notice("low", 2)], stopped: [] });
    a.notices.set("c", { notices: [notice("low", 3)], stopped: [] }); // c is listed under 好久不見 and also matches 額度快用完
    a.notices.set("e", { notices: [notice("low", 1)], stopped: [] }); // a notice for another reason does not cover 取消後未再預約
    a.notices.set("d", { notices: [notice("expiring", 9)], stopped: [] });
    const s = summarizeCarePending(sections, a, 2026, today, now);
    expect(s.notified).toBe(2);
    expect(s.pending).toBe(4);
    expect(s.reasons).toEqual([{ title: "本月生日", count: 1 }, { title: "好久不見", count: 2 }, { title: "取消後未再預約", count: 1 }]);
  });

  it("美業 is not computed in the report (its care lists follow the signed-in user's beauty access)", async () => {
    expect(await getStoreCarePendingSummary("s", "beauty", now)).toBeUndefined();
  });
});

const report: StoreManagerReport = {
  module: "steamfoot",
  yesterday: { date: "2026-12-09", revenue: 1000, visits: 3, day: "open" },
  today: { date: "2026-12-10", bookings: 2, people: 2, nextOpenSlots: [] },
  requests: { open: 0, stale: 0 },
  expiringPlans: { count: 1, items: [{ name: "王小明", plan: "10堂", total: 10, remaining: 1, booked: 0, expiry: "2026-12-14", businessDays: 3 }] },
  ai: null,
  attention: [],
  carePending: { pending: 5, notified: 1, reasons: [{ title: "好久不見", count: 3 }, { title: "取消後未再預約", count: 2 }] },
  guides: [{ kind: "trial-care", count: 12 }, { kind: "care-record", count: 5 }],
};
const view = (over: Partial<ReportView>): ReportView => ({ revenue: false, bookings: false, plans: false, ai: false, payments: false, care: false, ...over });
const careSection = (lines: string[]) => {
  const start = lines.indexOf("■ 今日顧客關懷成果");
  const end = lines.indexOf("", start);
  return lines.slice(start, end < 0 ? undefined : end);
};

describe("日報顧客關懷", () => {
  it("shows the pending count by reason, the held-back notices, the plans and one guide", () => {
    const lines = careSection(formatStoreManagerReport(report, view({ care: true, plans: true, ai: true })));
    expect(lines).toEqual([
      "■ 今日顧客關懷成果",
      "待關懷 5 位｜好久不見 3、取消後未再預約 2",
      "另 1 位近 7 天已收到自動通知，暫不列入（已發送不等於已完成關懷）",
      "→ 至「顧客經營」查看名單，聯繫後按「關懷」記錄結果",
      "・王小明｜10 堂方案｜未使用 1 堂・皆未安排｜12/14 到期",
      "→ 關懷使用狀況及續約意願",
      "💡 體驗後關懷尚未設定｜近 30 天 12 位完成首次體驗",
      "→ 可到「提醒管理」設定體驗後的 LINE 關懷；是否開啟由門市決定",
    ]);
  });

  it("at most one guide, only one the recipient may act on, and not one they received in the last 7 days", () => {
    const one = (v: ReportView, recent?: Set<"trial-care" | "care-record">) =>
      formatStoreManagerReport(report, v, { recentGuides: recent }).filter((l) => reportGuideKindOf(l));
    expect(one(view({ care: true, ai: true }))).toEqual(["💡 體驗後關懷尚未設定｜近 30 天 12 位完成首次體驗"]);
    expect(one(view({ care: true }))).toEqual(["💡 顧客經營可記錄關懷結果｜近 30 天尚未有關懷紀錄"]);
    expect(one(view({ care: true, ai: true }), new Set(["trial-care"]))).toEqual(["💡 顧客經營可記錄關懷結果｜近 30 天尚未有關懷紀錄"]);
    expect(one(view({ care: true, ai: true }), new Set(["trial-care", "care-record"]))).toEqual([]);
    expect(one(view({ plans: true }))).toEqual([]);
  });

  it("nothing about care for someone who cannot see the store's customers; unavailable data is said, never shown as zero", () => {
    expect(formatStoreManagerReport({ ...report, expiringPlans: { count: 0 } }, view({ bookings: true })).some((l) => l.startsWith("■ 今日顧客關懷成果"))).toBe(false);
    expect(careSection(formatStoreManagerReport({ ...report, carePending: null, guides: [], expiringPlans: { count: 0 } }, view({ care: true }))))
      .toEqual(["■ 今日顧客關懷成果", "待關懷名單暫時無法取得"]);
    expect(formatStoreManagerReport({ ...report, carePending: { pending: 0, notified: 0, reasons: [] }, guides: [], expiringPlans: { count: 0 } }, view({ care: true, bookings: true }))
      .some((l) => l.startsWith("■ 今日顧客關懷成果"))).toBe(false);
  });

  it("the LINE message links to 顧客經營 and 提醒管理 only for the lines that need them", () => {
    const text = (v: ReportView) => buildStoreManagerNotificationMessage({ type: "STORE_MANAGER_REPORT", eventKey: "k", storeId: "s", storeSlug: "nuan", report },
      formatStoreManagerReport(report, v))[0]?.text ?? "";
    expect(text(view({ care: true, ai: true }))).toContain("前往顧客經營：https://www.steamfoot.com/s/nuan/admin/dashboard/growth");
    expect(text(view({ care: true, ai: true }))).toContain("前往提醒管理：https://www.steamfoot.com/s/nuan/admin/dashboard/reminders");
    expect(text(view({ plans: true }))).not.toContain("前往顧客經營");
    expect(text(view({ care: true }))).not.toContain("前往提醒管理");
  });

  it("a stored report shown to another user keeps only the care lines (and links) they may see", () => {
    const body = buildStoreManagerNotificationMessage({ type: "STORE_MANAGER_REPORT", eventKey: "k", storeId: "s", storeSlug: "nuan", report },
      formatStoreManagerReport(report, view({ care: true, plans: true, ai: true, bookings: true })))[0].text;
    const plansOnly = redactStoreManagerReport(body, view({ plans: true, bookings: true }));
    expect(plansOnly).toContain("・王小明｜10 堂方案");
    expect(plansOnly).not.toContain("待關懷 5 位");
    expect(plansOnly).not.toContain("→ 至「顧客經營」");
    expect(plansOnly).not.toContain("💡");
    expect(plansOnly).not.toContain("前往顧客經營");
    expect(plansOnly).not.toContain("前往提醒管理");
    const careOnly = redactStoreManagerReport(body, view({ care: true, bookings: true }));
    expect(careOnly).toContain("待關懷 5 位");
    expect(careOnly).toContain("前往顧客經營");
    expect(careOnly).not.toContain("王小明");
    expect(careOnly).not.toContain("💡 體驗後關懷尚未設定");
    expect(careOnly).not.toContain("前往提醒管理");
  });
});

describe("日報 AI 關懷（E6-AI，#1729 2026-12-15）", () => {
  // 蒸足日報不再帶顧客名單的待關懷總數（carePending 只有課程提供）。
  const auto = { ...report, carePending: undefined, guides: [], expiringPlans: { count: 0 } };
  const recent = (o: Partial<import("@/lib/care-automation").CareAutoOutcomeCounts> = {}) => ({ sent: 0, ai: 0, template: 0, unknownWriter: 0, replied: 0, booked: 0, visited: 0, repurchased: 0, stopped: 0, skipped: 0, failed: 0, needsYou: 0, ...o });
  it("lists today's AI care, the 14-day outcomes counted independently, and only the count that needs the manager", () => {
    expect(careSection(formatStoreManagerReport({ ...auto, careAuto: { sentDay: { sent: 4, ai: 3, template: 1 }, recent: recent({ sent: 11, replied: 2, booked: 1, visited: 1, stopped: 1, skipped: 8, needsYou: 1 }) } }, view({ care: true }))))
      .toEqual(["■ 今日顧客關懷成果", "AI 關懷｜今日AI自主關懷：送出 4 位（AI 撰寫 3・固定模板備援 1）",
        "AI 關懷｜近 14 天關懷成果：已關懷 11 位・回覆 2・預約 1・回店 1・續購 0・停收 1・略過 8（關懷後的行為，不代表關懷造成）",
        "AI 關懷｜需要店長處理 1 位：顧客需求已列在「尚未完成・需店長處理」"]);
    expect(careSection(formatStoreManagerReport({ ...auto, careAuto: { sentDay: { sent: 0, ai: 0, template: 0 }, recent: recent() } }, view({ care: true }))))
      .toEqual(["■ 今日顧客關懷成果", "AI 關懷｜今日AI自主關懷：送出 0 位", "AI 關懷｜近 14 天關懷成果：已關懷 0 位・回覆 0・預約 0・回店 0・續購 0・停收 0（關懷後的行為，不代表關懷造成）"]);
    expect(careSection(formatStoreManagerReport({ ...auto, careAuto: null }, view({ care: true })))).toEqual(["■ 今日顧客關懷成果", "AI 關懷資料暫時無法取得"]);
    // 未開啟、近 14 天也沒送出：不出現。
    expect(formatStoreManagerReport(auto, view({ care: true, bookings: true })).some((l) => l.startsWith("AI 關懷"))).toBe(false);
  });
  it("links to 顧客經營, and is hidden with its link from someone who cannot see the store's customers", () => {
    const r = { ...auto, careAuto: { sentDay: { sent: 1, ai: 1, template: 0 }, recent: recent({ sent: 1, needsYou: 1 }) } };
    const body = buildStoreManagerNotificationMessage({ type: "STORE_MANAGER_REPORT", eventKey: "k", storeId: "s", storeSlug: "nuan", report: r },
      formatStoreManagerReport(r, view({ care: true, bookings: true })))[0].text;
    expect(body).toContain("前往顧客經營：");
    const hidden = redactStoreManagerReport(body, view({ bookings: true }));
    expect(hidden).not.toContain("AI 關懷");
    expect(hidden).not.toContain("需要店長處理");
    expect(hidden).not.toContain("前往顧客經營");
    expect(redactStoreManagerReport(body, view({ care: true, bookings: true }))).toContain("AI 關懷｜今日AI自主關懷：送出 1 位");
  });
});

describe("功能善用建議的情境（readReportGuides）", () => {
  const db = (o: { setting?: object | null; trials?: number; records?: number }) => ({
    trialCareSetting: { findUnique: vi.fn(async () => o.setting ?? null) },
    booking: { count: vi.fn(async () => o.trials ?? 0) },
    customerFollowUp: { count: vi.fn(async () => o.records ?? 0) },
  }) as never;
  const care = { pending: 4, notified: 0, reasons: [] };

  it("suggests trial care only when the feature is open, the store never set it up, and trials actually happened", async () => {
    vi.mocked(getStoreFeaturePresentation).mockResolvedValue("ENABLED");
    expect(await readReportGuides("s", "steamfoot", care, now, db({ trials: 5, records: 1 }))).toEqual([{ kind: "trial-care", count: 5 }]);
    expect(await readReportGuides("s", "steamfoot", care, now, db({ trials: 2, records: 1 }))).toEqual([]);
    // A store that set it up (and turned it off) made its own decision.
    expect(await readReportGuides("s", "steamfoot", care, now, db({ setting: { storeId: "s" }, trials: 9, records: 1 }))).toEqual([]);
    vi.mocked(getStoreFeaturePresentation).mockResolvedValue("LOCKED");
    expect(await readReportGuides("s", "steamfoot", care, now, db({ trials: 9, records: 1 }))).toEqual([]);
  });

  it("course and 美業 reminders have their own settings: the steamfoot trial-care rule is not applied", async () => {
    vi.mocked(getStoreFeaturePresentation).mockResolvedValue("ENABLED");
    expect(await readReportGuides("s", "course", care, now, db({ trials: 9, records: 1 }))).toEqual([]);
  });

  it("suggests recording care results only when several customers wait and the store has no record in 30 days", async () => {
    vi.mocked(getStoreFeaturePresentation).mockResolvedValue("ENABLED");
    expect(await readReportGuides("s", "course", care, now, db({ records: 0 }))).toEqual([{ kind: "care-record", count: 4 }]);
    expect(await readReportGuides("s", "course", care, now, db({ records: 2 }))).toEqual([]);
    expect(await readReportGuides("s", "course", { ...care, pending: 2 }, now, db({ records: 0 }))).toEqual([]);
    expect(await readReportGuides("s", "course", null, now, db({ records: 0 }))).toEqual([]);
  });
});

describe("同類建議間隔 7 天（沿用既有日報發送紀錄）", () => {
  it("reads the guides from this recipient's sent reports of the last 7 days, today's excluded", async () => {
    const findMany = vi.fn(async () => [{ renderedBody: "📊 AI 數位店長日報\n■ 顧客關懷\n💡 體驗後關懷尚未設定｜近 30 天 5 位完成首次體驗\n→ x" }]);
    const recent = await recentReportGuides("s", "r1", "store-manager-report:s:2026-12-10", now, { managerNotificationLog: { findMany } } as never);
    expect([...recent]).toEqual(["trial-care"]);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ storeId: "s", recipientId: "r1", type: "STORE_MANAGER_REPORT",
      status: "SENT", eventKey: { not: "store-manager-report:s:2026-12-10" }, createdAt: { gte: new Date("2026-12-03T01:00:00Z") } }) }));
  });

  it("picks nothing when no guide is visible", () => {
    const guides: ReportGuide[] = [{ kind: "trial-care", count: 3 }];
    expect(pickReportGuide(guides, { ai: false, care: true })).toBeNull();
    expect(pickReportGuide(undefined, { ai: true, care: true })).toBeNull();
  });
});
