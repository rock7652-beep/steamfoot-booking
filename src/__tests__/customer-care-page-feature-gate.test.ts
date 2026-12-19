import { CareSection, type CareItem } from "@/app/(dashboard)/dashboard/growth/_components/care-section";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockModule = vi.fn().mockResolvedValue("steamfoot");
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: (...args: unknown[]) => mockModule(...args) }));

const mockGetCurrentUser = vi.fn();
const mockCheckPermission = vi.fn();
const mockGetActiveStoreForRead = vi.fn();
const mockHasStoreFeature = vi.fn();
const mockGetCustomerCareOverview = vi.fn();
const mockGetMonthlyUnconvertedCustomers = vi.fn();
const mockGetBirthdayCustomersForMonth = vi.fn();
const mockGetCustomerKpiSegmentCustomers = vi.fn();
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

vi.mock("@/lib/permissions", () => ({
  checkPermission: (...args: unknown[]) => mockCheckPermission(...args),
}));

vi.mock("@/lib/store", () => ({
  getActiveStoreForRead: (...args: unknown[]) => mockGetActiveStoreForRead(...args),
}));

vi.mock("@/lib/feature-gate", () => ({
  hasStoreFeature: (...args: unknown[]) => mockHasStoreFeature(...args),
}));

vi.mock("@/server/queries/customer-care", () => ({
  getCustomerCareOverview: (...args: unknown[]) => mockGetCustomerCareOverview(...args),
}));

vi.mock("@/server/queries/customer-care-cancelled", () => ({
  CANCELLED_SOURCE_LABELS: { customer: "顧客取消", store: "門市取消", unknown: "取消來源未記錄" },
  getCancelledWithoutRebookCustomers: async () => [],
}));
vi.mock("@/server/queries/conversion-metrics", () => ({
  getMonthlyUnconvertedCustomers: (...args: unknown[]) =>
    mockGetMonthlyUnconvertedCustomers(...args),
}));

vi.mock("@/server/queries/customer-birthday", () => ({
  getBirthdayCustomersForMonth: (...args: unknown[]) =>
    mockGetBirthdayCustomersForMonth(...args),
}));

vi.mock("@/server/queries/customer-kpi-segments", () => ({
  CUSTOMER_KPI_SEGMENTS: {
    "monthly-unconverted": {
      title: "本月體驗未購買方案",
      description: "本月完成體驗但未於當天開卡的顧客。",
    },
    "monthly-new": { title: "本月新客", description: "首次完成服務發生在本月的顧客。" },
  },
  isCustomerKpiSegment: (value: string | undefined) =>
    value === "monthly-unconverted" || value === "monthly-new",
  getCustomerKpiSegmentCustomers: (...args: unknown[]) =>
    mockGetCustomerKpiSegmentCustomers(...args),
}));

vi.mock("@/lib/store-view-context-server", () => ({
  resolveStoreViewContextFromCookie: vi.fn().mockResolvedValue(null),
  storeIdForViewContext: (storeId: string | null) => storeId,
  userForViewContext: (user: unknown) => user,
}));

vi.mock("@/app/(dashboard)/dashboard/growth/_components/care-workspace-server", () => ({ CareWorkspaceServer: ({ sections }: { sections: Array<{title:string;description:string;emptyText:string;items: CareItem[]}> }) => React.createElement("div", null, sections.map(s => React.createElement(CareSection, { ...s, key: s.title, totalCount: s.items.length }))) }));
vi.mock("@/app/(dashboard)/dashboard/growth/_components/care-row-actions", () => ({ CareRowActions: () => React.createElement("div", null, "查看顧客 建立預約 複製話術 追蹤") }));

vi.mock("@/server/actions/customer-follow-up", () => ({
  createCustomerFollowUpAction: vi.fn(),
}));

vi.mock("@/components/dashboard-link", () => ({
  DashboardLink: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) =>
    React.createElement("a", { href, className }, children),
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
  KpiStrip: ({ items }: { items: Array<{ label: string; value: number }> }) =>
    React.createElement("section", null, items.map((item) => `${item.label}:${item.value}`).join(",")),
  DataTable: ({
    rows,
    columns,
    empty,
  }: {
    rows: Array<Record<string, unknown>>;
    columns: Array<{ key: string; accessor?: (row: Record<string, unknown>) => React.ReactNode }>;
    empty?: React.ReactNode;
  }) =>
    rows.length === 0
      ? React.createElement("div", null, empty)
      : React.createElement(
          "table",
          null,
          React.createElement(
            "tbody",
            null,
            rows.map((row, index) =>
              React.createElement(
                "tr",
                { key: String(row.customerId ?? index) },
                columns.map((column) =>
                  React.createElement(
                    "td",
                    { key: column.key },
                    column.accessor?.(row) ?? String(row[column.key] ?? ""),
                  ),
                ),
              ),
            ),
          ),
        ),
}));

import CustomerCarePage from "@/app/(dashboard)/dashboard/growth/page";

const OWNER = { id: "user-1", role: "OWNER", staffId: "staff-1", storeId: "store-1" };

beforeEach(() => {
  vi.clearAllMocks();
  mockGetCurrentUser.mockResolvedValue(OWNER);
  mockCheckPermission.mockResolvedValue(true);
  mockGetActiveStoreForRead.mockResolvedValue("store-1");
  mockHasStoreFeature.mockResolvedValue(true);
  mockGetCustomerCareOverview.mockResolvedValue({
    trialFollowUps: [],
    inactiveCustomers: [],
    lowSessionCustomers: [],
    expiringPlanCustomers: [],
    summary: {
      trialFollowUps: 0,
      inactiveCustomers: 0,
      lowSessionCustomers: 0,
      expiringPlanCustomers: 0,
    },
  });
  mockGetMonthlyUnconvertedCustomers.mockResolvedValue([]);
  mockGetBirthdayCustomersForMonth.mockResolvedValue([]);
  mockGetCustomerKpiSegmentCustomers.mockResolvedValue([]);
});

describe("CustomerCarePage feature gate", () => {
  it("renders a friendly locked state instead of throwing when customer_care is disabled", async () => {
    mockHasStoreFeature.mockResolvedValueOnce(false);

    const html = renderToStaticMarkup(await CustomerCarePage());

    expect(mockHasStoreFeature).toHaveBeenCalledWith("store-1", "customer_care");
    expect(mockGetCustomerCareOverview).not.toHaveBeenCalled();
    expect(html).toContain("此功能尚未開通");
    expect(html).toContain("請聯絡總部加購或升級方案");
    expect(html).toContain("返回儀表板");
  });

  it("parses the monthly-unconverted segment and renders only its dedicated customer list", async () => {
    mockGetCustomerKpiSegmentCustomers.mockResolvedValueOnce([
      {
        customerId: "customer-b",
        customerName: "測試顧客 B",
        customerPhone: "0911000002",
        assignedStaffName: "測試店長",
        lastFollowUp: null,
      },
    ]);

    const html = renderToStaticMarkup(
      await CustomerCarePage({
        searchParams: Promise.resolve({
          segment: "monthly-unconverted",
          month: "2026-07",
        }),
      }),
    );

    expect(mockGetCustomerKpiSegmentCustomers).toHaveBeenCalledWith(
      "store-1",
      "2026-07",
      "monthly-unconverted",
    );
    expect(html).toContain("本月體驗未購買方案");
    expect(html).toContain("測試顧客 B");
    expect(html).toContain("0911000002");
    expect(html).toContain("本月完成體驗但未於當天開卡的顧客");
    expect(html).not.toContain("從未追蹤");
    expect(html).toContain("查看顧客");
    expect(html).toContain("建立預約");
    expect(html).toContain("複製話術");
    expect(html).toContain("追蹤");
    expect(html).not.toContain("測試顧客 E");
    expect(mockGetCustomerCareOverview).not.toHaveBeenCalled();
  });

  it("renders another KPI customer segment through the shared workspace route", async () => {
    mockGetCustomerKpiSegmentCustomers.mockResolvedValueOnce([
      {
        customerId: "new-customer",
        customerName: "本月新客 A",
        customerPhone: "0911000010",
        assignedStaffName: null,
        lastFollowUp: null,
      },
    ]);

    const html = renderToStaticMarkup(
      await CustomerCarePage({
        searchParams: Promise.resolve({ segment: "monthly-new", month: "2026-07" }),
      }),
    );

    expect(html).toContain("本月新客");
    expect(html).toContain("本月新客 A");
    expect(html).toContain("返回營運分析");
  });

  it("keeps real follow-up information when a record exists", async () => {
    mockGetMonthlyUnconvertedCustomers.mockResolvedValueOnce([
      {
        customerId: "customer-b",
        customerName: "測試顧客 B",
        customerPhone: "0911000002",
        trialCompletedAt: new Date("2026-07-13T00:00:00.000Z"),
        assignedStaffName: "測試店長",
        lastFollowUp: {
          createdAt: new Date("2026-07-12T04:00:00.000Z"),
          createdByName: "追蹤店長",
        },
      },
    ]);

    const html = renderToStaticMarkup(await CustomerCarePage());

    expect(html).toContain("最後追蹤：追蹤店長");
    expect(html).not.toContain("從未追蹤");
  });

  it("orders the workspace by birthday, unconverted, honest inactive, return, and renewal work", async () => {
    mockGetBirthdayCustomersForMonth.mockResolvedValueOnce([
      {
        customerId: "birthday-customer",
        customerName: "生日顧客",
        customerPhone: "0911000009",
        birthday: new Date("1970-07-20T00:00:00.000Z"),
        assignedStaffName: null,
        lastFollowUp: null,
      },
    ]);

    const html = renderToStaticMarkup(await CustomerCarePage());

    expect(mockGetBirthdayCustomersForMonth).toHaveBeenCalledWith("store-1", expect.any(String));
    expect(html).toContain("生日顧客");
    expect(html).not.toContain("本月未回流");
    const orderedTitles = [
      "本月生日",
      "本月體驗未購買方案",
      "好久不見",
      "取消後未再預約",
      "額度快用完",
      "方案快到期",
    ];
    for (let index = 1; index < orderedTitles.length; index += 1) {
      expect(html.indexOf(orderedTitles[index])).toBeGreaterThan(
        html.indexOf(orderedTitles[index - 1]),
      );
    }
    expect(html).not.toMatch(/[🎂🟡💤📦⏰]/u);
  });
});
