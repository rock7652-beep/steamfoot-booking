import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/queries/monthly-visitor-overview", () => ({ getMonthlyVisitorOverview: vi.fn().mockResolvedValue([]) }));

const mockGetStoreIndustryModule = vi.fn();
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: (...args: unknown[]) => mockGetStoreIndustryModule(...args) }));
vi.mock("@/app/(dashboard)/dashboard/reports/spa-analysis-page", () => ({ SpaAnalysisPage: ({ storeId }: { storeId: string }) => React.createElement("div", { "data-spa-store": storeId }, "SPA analysis") }));

const mockGetPeriodMetrics = vi.fn();
const mockGetCurrentUser = vi.fn();
const mockCheckPermission = vi.fn();
const mockGetActiveStoreForRead = vi.fn();
const mockResolveStoreViewContextFromCookie = vi.fn();
const mockStoreIdForViewContext = vi.fn();
const mockGetCachedStorePlan = vi.fn();
const mockHasStoreFeature = vi.fn();
const mockGetStoreFeaturePresentation = vi.fn();
const mockGetSteamfootCareOutcomes = vi.fn();
const mockHasDataExportFeature = vi.fn();
const mockMonthlyStoreSummary = vi.fn();
const mockMonthlyRevenueByCategory = vi.fn();
const mockGetCustomerFlowMetrics = vi.fn();
const mockGetConversionMetrics = vi.fn();
const mockGetRetentionMetrics = vi.fn();
const mockGetTrialSourceMetrics = vi.fn();
const mockGetRevenueMix = vi.fn();
const mockGetStorePerformanceTrends = vi.fn();
const mockGetReportSnapshotWithMeta = vi.fn();
const mockUpsertReportSnapshot = vi.fn();
const mockRedirect = vi.fn((href: string) => {
  throw new Error(`redirect:${href}`);
});

vi.mock("next/navigation", () => ({
  redirect: (href: string) => mockRedirect(href),
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/lib/session", () => ({
  getCurrentUser: () => mockGetCurrentUser(),
}));

vi.mock("@/lib/permissions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/permissions")>()),
  checkPermission: (...args: unknown[]) => mockCheckPermission(...args),
}));

vi.mock("@/lib/store", () => ({
  getActiveStoreForRead: (...args: unknown[]) => mockGetActiveStoreForRead(...args),
}));

vi.mock("@/lib/store-view-context-server", () => ({
  resolveStoreViewContextFromCookie: (...args: unknown[]) =>
    mockResolveStoreViewContextFromCookie(...args),
  storeIdForViewContext: (...args: unknown[]) => mockStoreIdForViewContext(...args),
  userForViewContext: (user: unknown) => user,
}));

vi.mock("@/lib/query-cache", () => ({
  getCachedStorePlan: (...args: unknown[]) => mockGetCachedStorePlan(...args),
}));

vi.mock("@/lib/feature-gate", () => ({
  hasStoreFeature: (...args: unknown[]) => mockHasStoreFeature(...args),
  getStoreFeaturePresentation: (...args: unknown[]) => mockGetStoreFeaturePresentation(...args),
}));
vi.mock("@/server/queries/care-outcomes", () => ({ getSteamfootCareOutcomes: (...args: unknown[]) => mockGetSteamfootCareOutcomes(...args) }));

vi.mock("@/lib/data-export-gate", () => ({
  DATA_EXPORT_LOCKED_MESSAGE: "資料匯出尚未開通",
  DATA_EXPORT_SELECT_STORE_MESSAGE: "請先選擇店舖",
  hasDataExportFeature: (...args: unknown[]) => mockHasDataExportFeature(...args),
}));

vi.mock("@/server/queries/analysis-period", () => ({ getAnalysisPeriodMetrics: (...args: unknown[]) => mockGetPeriodMetrics(...args) }));
vi.mock("@/server/queries/customer-care", () => ({ getCustomerCareSummary: async () => ({ inactiveCustomers: 0, expiringPlanCustomers: 0 }) }));
vi.mock("@/app/(dashboard)/dashboard/reports/analysis-detail-link", () => ({ AnalysisDetailLink: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement("a", { href }, children) }));
vi.mock("@/server/queries/report", () => ({
  monthlyStoreSummary: (...args: unknown[]) => mockMonthlyStoreSummary(...args),
  monthlyRevenueByCategory: (...args: unknown[]) => mockMonthlyRevenueByCategory(...args),
}));

vi.mock("@/server/queries/customer-flow-metrics", () => ({
  getCustomerFlowMetrics: (...args: unknown[]) => mockGetCustomerFlowMetrics(...args),
}));

vi.mock("@/server/queries/conversion-metrics", () => ({
  getMonthlyUnconvertedCustomers: async () => [],
  getConversionMetrics: (...args: unknown[]) => mockGetConversionMetrics(...args),
}));

vi.mock("@/server/queries/industry-revenue-mix", () => ({
  getIndustryRevenueMix: (...args: unknown[]) => mockGetRevenueMix(...args),
  getIndustrySixMonthRevenueMixTrend: () => Promise.resolve([]),
}));

vi.mock("@/server/queries/trial-source-metrics", () => ({
  getTrialSourceMetrics: (...args: unknown[]) => mockGetTrialSourceMetrics(...args),
}));

vi.mock("@/server/queries/retention-metrics", () => ({
  getRetentionMetrics: (...args: unknown[]) => mockGetRetentionMetrics(...args),
}));

vi.mock("@/server/queries/performance-trends", () => ({
  getStorePerformanceTrends: (...args: unknown[]) => mockGetStorePerformanceTrends(...args),
}));

vi.mock("@/server/queries/report-snapshot", () => ({
  getReportSnapshotWithMeta: (...args: unknown[]) => mockGetReportSnapshotWithMeta(...args),
  upsertReportSnapshot: (...args: unknown[]) => mockUpsertReportSnapshot(...args),
}));

vi.mock("@/components/report-date-range", () => ({
  default: () => React.createElement("form", null, "date range"),
}));

vi.mock("@/components/dashboard-link", () => ({
  DashboardLink: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
  }) => React.createElement("a", { href, className }, children),
}));

vi.mock("@/components/feature-gate", () => ({
  FeatureGate: ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
}));

vi.mock("@/components/desktop", () => ({
  PageShell: ({ children }: { children: React.ReactNode }) =>
    React.createElement("main", null, children),
  PageHeader: ({
    title,
    subtitle,
    actions,
  }: {
    title: string;
    subtitle?: string;
    actions?: React.ReactNode;
  }) =>
    React.createElement(
      "header",
      null,
      React.createElement("h1", null, title),
      subtitle ? React.createElement("p", null, subtitle) : null,
      actions,
    ),
  KpiStrip: ({ items }: { items: Array<{ label: string; value: string }> }) =>
    React.createElement(
      "section",
      null,
      items.map((item) => `${item.label}:${item.value}`).join(","),
    ),
  DataTable: () => React.createElement("table", null),
  EmptyRow: ({ title, hint }: { title: string; hint?: string }) =>
    React.createElement("div", null, `${title}${hint ?? ""}`),
}));

vi.mock("@/lib/perf", () => ({
  ServerTiming: class {
    cacheStatus() {}
    finish() {}
  },
  withTiming: (_label: string, _timer: unknown, fn: () => unknown) => fn(),
}));

import ReportsPage from "@/app/(dashboard)/dashboard/reports/page";

const OWNER = {
  id: "user-1",
  role: "OWNER",
  staffId: "staff-1",
  storeId: "store-own",
};

const STORE_SUMMARY = {
  netCourseRevenue: 12000,
  cashbookIncome: 0,
  completedBookings: 3,
  totalRefund: 0,
  staffBreakdown: [],
};

const REVENUE_BY_CATEGORY: unknown[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  mockGetStoreIndustryModule.mockResolvedValue("steamfoot");
  mockGetCurrentUser.mockResolvedValue(OWNER);
  mockCheckPermission.mockResolvedValue(true);
  mockGetActiveStoreForRead.mockResolvedValue("store-active");
  mockResolveStoreViewContextFromCookie.mockResolvedValue(null);
  mockStoreIdForViewContext.mockImplementation((fallbackStoreId: string | null) => fallbackStoreId);
  mockGetCachedStorePlan.mockResolvedValue("GROWTH");
  mockHasStoreFeature.mockResolvedValue(true);
  mockGetStoreFeaturePresentation.mockResolvedValue("ENABLED");
  mockGetSteamfootCareOutcomes.mockResolvedValue(null);
  mockHasDataExportFeature.mockResolvedValue(false);
  mockMonthlyStoreSummary.mockResolvedValue(STORE_SUMMARY);
  mockMonthlyRevenueByCategory.mockResolvedValue(REVENUE_BY_CATEGORY);
  mockGetCustomerFlowMetrics.mockResolvedValue({
    month: "2026-07",
    uniqueVisitors: {
      current: 8,
      mom: { difference: 2, percentage: 33.3 },
      yoy: { difference: 3, percentage: 60 },
    },
    newVisitors: {
      current: 3,
      mom: { difference: 1, percentage: 50 },
      yoy: { difference: 0, percentage: 0 },
    },
    returningVisitors: {
      current: 5,
      mom: { difference: 1, percentage: 25 },
      yoy: { difference: 3, percentage: 150 },
    },
    trialCustomers: {
      current: 2,
      mom: { difference: 2, percentage: null },
      yoy: { difference: 1, percentage: 100 },
    },
    trialAttendees: {
      current: 2,
      mom: { difference: 2, percentage: null },
      yoy: { difference: 1, percentage: 100 },
    },
    trialBookingGroups: {
      current: 2,
      mom: { difference: 2, percentage: null },
      yoy: { difference: 1, percentage: 100 },
    },
  });
  mockGetConversionMetrics.mockResolvedValue({
    month: "2026-07",
    unidentifiedTrialVisits: {
      current: 0,
      mom: { difference: 0, percentage: null },
      yoy: { difference: 0, percentage: null },
    },
    trialCustomers: { current: 2, mom: { difference: 2, percentage: null }, yoy: { difference: 1, percentage: 100 } },
    trialAttendees: {
      current: 2,
      mom: { difference: 2, percentage: null },
      yoy: { difference: 1, percentage: 100 },
    },
    currentTrialConversions: {
      current: 1,
      mom: { difference: 1, percentage: null },
      yoy: { difference: 0, percentage: 0 },
    },
    trackedConversions: {
      current: 0,
      mom: { difference: 0, percentage: null },
      yoy: { difference: 0, percentage: null },
    },
    renewedCustomers: { current: 3, mom: { difference: 1, percentage: 50 }, yoy: { difference: 3, percentage: null } },
    observingTrialCustomers: { current: 1, mom: { difference: 0, percentage: 0 }, yoy: { difference: 1, percentage: null } },
    cohortConvertedCustomers: { current: 1, mom: { difference: 1, percentage: null }, yoy: { difference: 0, percentage: 0 } },
    convertedCustomers: {
      current: 2,
      mom: { difference: 1, percentage: null },
      yoy: { difference: 0, percentage: 0 },
    },
    conversionRate: {
      current: 50,
      mom: { difference: 50, percentage: null },
      yoy: { difference: 0, percentage: 0 },
    },
    unconvertedCustomers: {
      current: 1,
      mom: { difference: 0, percentage: 0 },
      yoy: { difference: 0, percentage: 0 },
    },
  });
  mockGetStorePerformanceTrends.mockResolvedValue([]);
  mockGetRetentionMetrics.mockResolvedValue({
    month: "2026-07",
    returnedCustomers: {
      current: 2,
      mom: { difference: 1, percentage: 100 },
      yoy: { difference: 2, percentage: null },
    },
    retentionRate: {
      current: 50,
      mom: { difference: 25, percentage: 100 },
      yoy: { difference: 50, percentage: null },
    },
    unreturnedCustomers: {
      current: 2,
      mom: { difference: 1, percentage: 100 },
      yoy: { difference: 0, percentage: 0 },
    },
  });
  mockGetTrialSourceMetrics.mockResolvedValue([]);
  mockGetRevenueMix.mockResolvedValue(null);
  mockGetReportSnapshotWithMeta.mockResolvedValue(null);
  mockUpsertReportSnapshot.mockResolvedValue(undefined);
  mockGetPeriodMetrics.mockImplementation(async () => ({ metrics: {
    ...await mockGetCustomerFlowMetrics(), ...await mockGetConversionMetrics(), ...await mockGetRetentionMetrics(),
    completedServices: { current: 3, mom: { difference: 1, percentage: 50 }, yoy: { difference: 3, percentage: null } },
  }}));
});

describe("ReportsPage basic_reports entitlement gate", () => {
  it("shows care outcomes after retention only for steamfoot stores whose managers can see every customer", async () => {
    const z = { customers: 0, selfBooked: 0, staffBooked: 0, rebooked: 0, visited: 0, repurchased: 0 };
    mockGetSteamfootCareOutcomes.mockResolvedValue({ total: 3, observing: 0, bySource: { auto: { ...z, customers: 3, visited: 2 }, manual: z, ai: z },
      all: { ...z, customers: 3, visited: 2 }, comparison: null });
    const render = async () => renderToStaticMarkup(await ReportsPage({ searchParams: Promise.resolve({ preset: "month" }) }));
    const html = await render();
    expect(html).toContain("關懷後成果");
    expect(html.indexOf("關懷後成果")).toBeGreaterThan(html.indexOf("顧客回流"));
    expect(mockGetSteamfootCareOutcomes).toHaveBeenCalledWith("store-active", expect.objectContaining({ startDate: expect.any(String) }));

    mockGetSteamfootCareOutcomes.mockClear();
    mockGetStoreFeaturePresentation.mockResolvedValue("LOCKED");
    expect(await render()).not.toContain("關懷後成果");
    mockGetStoreFeaturePresentation.mockResolvedValue("ENABLED");
    mockGetCurrentUser.mockResolvedValue({ ...OWNER, role: "PARTNER" });
    expect(await render()).toContain("關懷後成果");
    mockGetSteamfootCareOutcomes.mockClear();
    vi.stubEnv("MANAGER_VISIBILITY_MODE", "SELF_ONLY");
    expect(await render()).not.toContain("關懷後成果");
    vi.unstubAllEnvs();
    expect(mockGetSteamfootCareOutcomes).not.toHaveBeenCalled();
  });

  it("keeps the rest of the analysis page when care outcomes cannot be read", async () => {
    mockGetSteamfootCareOutcomes.mockRejectedValue(new Error("db down"));
    const html = renderToStaticMarkup(await ReportsPage({ searchParams: Promise.resolve({ preset: "month" }) }));
    expect(html).toContain("關懷成果暫時無法取得");
    expect(html).toContain("顧客回流");
  });

  it("keeps existing data and entries while presenting the new information hierarchy", async () => {
    const html = renderToStaticMarkup(
      await ReportsPage({ searchParams: Promise.resolve({ preset: "today" }) }),
    );

    expect(html).toContain("營運分析");
    expect(html).not.toContain('aria-label="分析檢視"');
    expect(html).not.toContain('aria-label="詳細分析分類"');
    expect(html).toContain("營運摘要");
    expect(html).toContain("已收營收");
    expect(html).toContain("完成服務");
    expect(html).toContain("訂單");
    expect(html).toContain("退款");
    expect(html).toContain('id="revenue-mix-title"');
    expect(html).toContain("店長分析");
    expect(html).not.toContain("店長明細");
    expect(html).not.toContain("收入類型</h2>");
    expect(html).not.toMatch(/基本報表|進階報表/);
    expect(html).not.toContain("經營診斷 →");
    expect(html).toContain("月結管理 →");
    expect(html).toContain("轉化率");
    expect(html).toContain("所選期間的來客去重計算");
    expect(html).toContain("date range");
    expect(mockMonthlyStoreSummary).toHaveBeenCalledTimes(1);
    expect(mockMonthlyRevenueByCategory).toHaveBeenCalledTimes(1);
    expect(mockGetTrialSourceMetrics).toHaveBeenCalledTimes(1);

  });

  it("shows scoped customer-flow comparisons on the single analysis page", async () => {
    const html = renderToStaticMarkup(
      await ReportsPage({ searchParams: Promise.resolve({ preset: "month", view: "detail", category: "customers" }) }),
    );

    expect(mockGetPeriodMetrics).toHaveBeenCalledWith("store-active", expect.objectContaining({ startDate: expect.any(String), endDate: expect.any(String) }), expect.any(String), true);
    expect(html).toContain("客流分析");
    expect(html).toContain("本月來客數");
    expect(html).toContain("新客數");
    expect(html).toContain("舊客數");
    expect(html).toContain("體驗人次");
    expect(html).toContain("體驗組數");
    expect(html).toContain("較前期");
    expect(html).toContain("去年同期");
    expect(html).toContain("基期為 0，無法比較");
    expect(html).toContain("所選期間的來客去重計算");
    expect(html).not.toContain("客單價");
    expect(html).toMatch(/segment=monthly-customers/);
    expect(html).toMatch(/segment=monthly-new/);
    expect(html).toMatch(/segment=monthly-returning/);
    expect(html).toMatch(/segment=monthly-trial/);
  });

  it("does not query or aggregate customer flow for the HQ all-store view", async () => {
    mockGetActiveStoreForRead.mockResolvedValueOnce(null);
    mockStoreIdForViewContext.mockReturnValueOnce(null);

    const html = renderToStaticMarkup(
      await ReportsPage({ searchParams: Promise.resolve({ preset: "month" }) }),
    );

    expect(mockGetCustomerFlowMetrics).not.toHaveBeenCalled();
    expect(mockGetConversionMetrics).not.toHaveBeenCalled();
    expect(mockGetRetentionMetrics).not.toHaveBeenCalled();
    expect(html).toContain("請先選擇店舖，避免跨店重複顧客被錯誤加總");
    expect(mockGetPeriodMetrics).not.toHaveBeenCalled();
  });

  it("uses five shared business metrics with 30-day openings and renewals", async () => {
    const html = renderToStaticMarkup(
      await ReportsPage({ searchParams: Promise.resolve({ preset: "month", view: "detail", category: "customers" }) }),
    );

    expect(mockGetPeriodMetrics).toHaveBeenCalledWith("store-active", expect.objectContaining({ startDate: expect.any(String), endDate: expect.any(String) }), expect.any(String), true);
    expect(html).toContain("成交分析");
    const conversionSection = html.match(/<section aria-labelledby="conversion-analysis-title"[\s\S]*?<\/section>/)?.[0] ?? "";
    for (const label of ["來客人次", "體驗人數", "新卡人數", "續卡人數", "體驗開卡率"]) expect(conversionSection).toContain(label);
    expect(conversionSection.match(/min-h-20 rounded-xl border border-earth-200 bg-white p-3/g)).toHaveLength(5);
    expect(conversionSection).not.toMatch(/本月體驗開卡|追蹤開卡|本月總開卡|未開卡顧客/);
    expect(conversionSection).toMatch(/segment=monthly-conversion-trial/);
    expect(conversionSection).toMatch(/segment=monthly-converted/);
    expect(conversionSection).toMatch(/segment=monthly-renewed/);
    expect(conversionSection).not.toMatch(/segment=monthly-current-trial-converted|segment=monthly-tracked-converted/);
    if (process.env.ANALYSIS_REVIEW_DIR) {
      fs.mkdirSync(process.env.ANALYSIS_REVIEW_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.ANALYSIS_REVIEW_DIR, "report.html"), html);
    }
    expect(html).toContain("仍在 30 天觀察期");
    expect(html.indexOf("成交分析")).toBeLessThan(html.indexOf("營運摘要"));
    expect(conversionSection).toContain("未體驗直接開卡依首次付款日計入新卡");
    expect(conversionSection).toContain("即使跨月也回計體驗期間");
    expect(conversionSection).toContain("1 / 2 位體驗者");
    expect(html).toContain("基期為 0，無法比較");
    expect(html).not.toMatch(/成交率|客單價|來源分析/);
  });

  it("shows candidate-B retention KPIs and the plain-language question", async () => {
    const html = renderToStaticMarkup(
      await ReportsPage({ searchParams: Promise.resolve({ preset: "month", view: "detail", category: "retention" }) }),
    );

    expect(mockGetPeriodMetrics).toHaveBeenCalledWith("store-active", expect.objectContaining({ startDate: expect.any(String), endDate: expect.any(String) }), expect.any(String), true);
    expect(html).toContain("顧客回流");
    expect(html).toContain("回流率");
    expect(html).toContain("已回訪");
    expect(html).toContain("回流率");
    expect(html).toContain("尚未回訪");
    expect(html).toContain("較前期");
    expect(html).toContain("去年同期");
    expect(html).toContain("基期為 0，無法比較");
    expect(html).not.toMatch(/續約率|平均回店天數|人員回流|Benchmark|健康值/);
    expect(html).not.toMatch(/segment=monthly-(?:not-)?returned/);
    expect(html).toContain("上月 4 人");
    expect(html).toContain("客流分析");
  });

  it("shows all analysis sections with the same range even for an old tab URL", async () => {
    const range = { preset: "custom", startDate: "2026-09-01", endDate: "2026-09-07", view: "detail", category: "sources" };
    const html = renderToStaticMarkup(await ReportsPage({ searchParams: Promise.resolve(range) }));
    expect(mockGetTrialSourceMetrics).toHaveBeenCalledWith("store-active", range.startDate, range.endDate);
    expect(mockMonthlyRevenueByCategory).toHaveBeenCalledWith("2026-09", expect.objectContaining({ startDate: range.startDate, endDate: range.endDate }));
    for (const heading of ["營運摘要", "營收結構與收支", "客流分析", "成交分析", "體驗預約來源", "顧客回流", "店長分析"]) expect(html).toContain(heading);
    expect(html).not.toContain('aria-label="分析檢視"');
    expect(html).not.toContain('aria-label="詳細分析分類"');
    expect(html).toContain("startDate=2026-09-01&amp;endDate=2026-09-07&amp;preset=custom");
    expect(html.indexOf("營運摘要")).toBeLessThan(html.indexOf('id="revenue-mix-title"'));
    expect(html).toContain("轉化率");
  });

  it("keeps the original percentage cards and source conversion rates for a custom range", async () => {
    mockGetTrialSourceMetrics.mockResolvedValueOnce([{
      source: "LINE", label: "LINE", bookings: 2, sourceShare: 100,
      bookedPeople: 4, attendees: 3, attendanceRate: 75,
      assignedCustomers: 2, planRate: 66.7,
    }]);
    const html = renderToStaticMarkup(await ReportsPage({ searchParams: Promise.resolve({ startDate: "2026-09-01", endDate: "2026-09-07" }) }));
    expect(html).toContain("轉化率");
    expect(html).toContain("50.0%");
    expect(html).toContain("整體體驗到店率");
    expect(html).toContain("75.0%");
    expect(html).toContain("方案轉換率");
    expect(html).toContain("66.7%");
    expect(mockGetPeriodMetrics).toHaveBeenCalledWith("store-active", expect.objectContaining({ startDate: "2026-09-01", endDate: "2026-09-07" }), "custom", true);
  });

  it("allows a GROWTH store even when advanced_reports is unavailable", async () => {
    mockHasStoreFeature.mockImplementation(
      async (_storeId: string, feature: string) => feature !== "advanced_reports",
    );

    const html = renderToStaticMarkup(
      await ReportsPage({ searchParams: Promise.resolve({ preset: "today" }) }),
    );

    expect(mockGetCachedStorePlan).toHaveBeenCalled();
    expect(mockHasStoreFeature).toHaveBeenCalledWith("store-active", "basic_reports");
    expect(mockHasStoreFeature).not.toHaveBeenCalledWith("store-active", "advanced_reports");
    expect(mockMonthlyStoreSummary).toHaveBeenCalled();
    expect(html).toContain("營運分析");
    expect(html).not.toContain("營運分析尚未開通");
    expect(html).not.toContain("經營診斷尚未開通");
  });

  it("uses the currently active store id for ADMIN-selected store gating", async () => {
    await ReportsPage({ searchParams: Promise.resolve({ preset: "today" }) });

    expect(mockHasStoreFeature).toHaveBeenCalledWith("store-active", "basic_reports");
    expect(mockHasStoreFeature).not.toHaveBeenCalledWith("store-own", "basic_reports");
    expect(mockMonthlyStoreSummary).toHaveBeenCalled();
    expect(mockGetPeriodMetrics).toHaveBeenCalledWith("store-active", expect.objectContaining({ startDate: expect.any(String), endDate: expect.any(String) }), expect.any(String), true);
    expect(mockGetPeriodMetrics).toHaveBeenCalledWith("store-active", expect.objectContaining({ startDate: expect.any(String), endDate: expect.any(String) }), expect.any(String), true);
    expect(mockGetPeriodMetrics).toHaveBeenCalledWith("store-active", expect.objectContaining({ startDate: expect.any(String), endDate: expect.any(String) }), expect.any(String), true);
  });

  it("uses the viewed store id in multi-store view mode", async () => {
    mockResolveStoreViewContextFromCookie.mockResolvedValueOnce({
      isViewMode: true,
      viewedStoreId: "store-viewed",
    });
    mockStoreIdForViewContext.mockReturnValueOnce("store-viewed");

    await ReportsPage({ searchParams: Promise.resolve({ preset: "today" }) });

    expect(mockHasStoreFeature).toHaveBeenCalledWith("store-viewed", "basic_reports");
    expect(mockGetPeriodMetrics).toHaveBeenCalledWith("store-viewed", expect.any(Object), expect.any(String), true);
    expect(mockGetPeriodMetrics).toHaveBeenCalledWith("store-viewed", expect.any(Object), expect.any(String), true);
    expect(mockGetPeriodMetrics).toHaveBeenCalledWith("store-viewed", expect.any(Object), expect.any(String), true);
  });

  it("renders the store-aware locked copy and does not load report data when blocked", async () => {
    mockHasStoreFeature.mockResolvedValueOnce(false);

    const html = renderToStaticMarkup(
      await ReportsPage({ searchParams: Promise.resolve({ preset: "today" }) }),
    );

    expect(mockMonthlyStoreSummary).not.toHaveBeenCalled();
    expect(mockMonthlyRevenueByCategory).not.toHaveBeenCalled();
    expect(html).toContain("營運分析尚未開通");
    expect(html).toContain("分析可依方案選用或加購；目前門市尚未開通，請聯絡總部確認任選名額與開通設定。");
    expect(html).not.toContain("經營診斷");
    expect(html).not.toContain("成長版");
  });

  it("skips single-store snapshots for the HQ monthly all-store view", async () => {
    mockGetActiveStoreForRead.mockResolvedValueOnce(null);
    mockStoreIdForViewContext.mockReturnValueOnce(null);
    await ReportsPage({ searchParams: Promise.resolve({ preset: "month" }) });
    expect(mockGetReportSnapshotWithMeta).not.toHaveBeenCalled();
    expect(mockUpsertReportSnapshot).not.toHaveBeenCalled();
    expect(mockMonthlyStoreSummary).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ activeStoreId: null }));
  });

  it("keeps the HQ all-store report view available when there is no concrete store id to gate", async () => {
    mockGetActiveStoreForRead.mockResolvedValueOnce(null);
    mockStoreIdForViewContext.mockReturnValueOnce(null);

    await ReportsPage({ searchParams: Promise.resolve({ preset: "today" }) });

    expect(mockHasStoreFeature).not.toHaveBeenCalled();
    expect(mockMonthlyStoreSummary).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ activeStoreId: null }),
    );
  });
});

describe("reports basic_reports source audit", () => {
  const repoRoot = process.cwd();

  it("gates /dashboard/reports with BASIC_REPORTS, never ADVANCED_REPORTS", () => {
    const source = fs.readFileSync(
      path.join(repoRoot, "src/app/(dashboard)/dashboard/reports/page.tsx"),
      "utf8",
    );

    expect(source).toContain("hasStoreFeature(gateStoreId, FEATURES.BASIC_REPORTS)");
    expect(source).not.toContain("hasStoreFeature(gateStoreId, FEATURES.ADVANCED_REPORTS)");
    expect(source).not.toContain("經營診斷尚未開通");
    expect(source).not.toContain("成長版");
  });

  it("keeps the existing report queries, feature gate, and entitlement checks", () => {
    const source = fs.readFileSync(
      path.join(repoRoot, "src/app/(dashboard)/dashboard/reports/page.tsx"),
      "utf8",
    );

    expect(source).toContain("monthlyStoreSummary");
    expect(source).toContain("monthlyRevenueByCategory");
    expect(source).toContain("getAnalysisPeriodMetrics");
    expect(source).not.toContain("getReportSnapshotWithMeta");
    expect(source).toContain("hasDataExportFeature");
    expect(source).toContain("hasStoreFeature(gateStoreId, FEATURES.BASIC_REPORTS)");
    expect(source).toContain("<FeatureGate plan={plan} feature={FEATURES.BASIC_REPORTS} enabled={true}>");
  });

  it("keeps related revenue report pages store-aware for advanced_reports", () => {
    for (const filePath of [
      "src/app/(dashboard)/dashboard/store-revenue/workspace.tsx",
      "src/app/(dashboard)/dashboard/coach-revenue/page.tsx",
    ]) {
      const source = fs.readFileSync(path.join(repoRoot, filePath), "utf8");

      expect(source).toContain("hasStoreFeature(gateStoreId, FF.BASIC_REPORTS)");
      expect(source).not.toContain("hasPricingFeature(pricingPlan, FF.ADVANCED_REPORTS)");
      expect(source).not.toContain("需要 PRO 方案");
    }
  });
});

describe("report module routing", () => {
  it("stops before financial queries when the viewed store resolves to a retired module", async () => {
    mockStoreIdForViewContext.mockReturnValue("spa-viewed");
    mockGetStoreIndustryModule.mockRejectedValueOnce(new Error("SPA 模組已移除"));
    await expect(ReportsPage({searchParams:Promise.resolve({preset:"month"})})).rejects.toThrow("SPA 模組已移除");
    expect(mockGetStoreIndustryModule).toHaveBeenCalledWith("spa-viewed");
    expect(mockGetPeriodMetrics).not.toHaveBeenCalled();
    expect(mockMonthlyStoreSummary).not.toHaveBeenCalled();
    expect(mockMonthlyRevenueByCategory).not.toHaveBeenCalled();
  });

  it("routes course reports with their selected period before legacy queries", async () => {
    mockGetStoreIndustryModule.mockResolvedValue("course");
    await expect(ReportsPage({ searchParams: Promise.resolve({ preset: "custom", startDate: "2026-09-01", endDate: "2026-09-07" }) })).rejects.toThrow("redirect:");
    expect(mockRedirect).toHaveBeenCalledWith(expect.stringContaining("view=analytics"));
    expect(mockRedirect).toHaveBeenCalledWith(expect.stringContaining("startDate=2026-09-01"));
    expect(mockRedirect).toHaveBeenCalledWith(expect.stringContaining("endDate=2026-09-07"));
    expect(mockGetPeriodMetrics).not.toHaveBeenCalled();
    expect(mockMonthlyStoreSummary).not.toHaveBeenCalled();
  });
});
