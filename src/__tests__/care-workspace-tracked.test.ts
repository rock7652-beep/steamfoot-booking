// E6-AI：已不在提醒分區、但仍由 AI 關懷追蹤的顧客要列在顧客經營，「需要你處理」放在待關懷。
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined, unstable_cache: <T>(fn: T) => fn }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/dashboard/growth", useSearchParams: () => new URLSearchParams() }));

const { CareWorkspace } = await import("@/app/(dashboard)/dashboard/growth/_components/care-workspace");
type Item = import("@/app/(dashboard)/dashboard/growth/_components/care-section").CareItem;

const row = (customerId: string, status: "needs_you" | "replied"): Item => ({
  customerId, name: customerId, phoneLabel: "未提供電話", reason: "回店關懷・提醒條件已解除", meta: null, lastFollowUpText: null, script: "",
  state: status === "needs_you" ? "pending" : "handled", label: status === "needs_you" ? "需要你處理" : "AI 追蹤中",
  careReason: "inactive", careYear: 2026, readOnly: true, canFollowUp: false, canBook: false, module: "steamfoot",
  autoCare: { status, sentDate: "2026/12/01" },
} as Item);

describe("CareWorkspace tracked AI care rows", () => {
  it("lists a needs-you customer under 待關懷 even when no reminder section has them", () => {
    const html = renderToStaticMarkup(createElement(CareWorkspace, { sections: [{ reason: "inactive", title: "久未回店", description: "", emptyText: "", items: [] }],
      history: [], tracked: [row("buyer-a", "needs_you"), row("buyer-b", "replied")], today: "2026-12-10" }));
    expect(html).toContain("AI 關懷：需要你處理");
    expect(html).toContain("buyer-a");
    expect(html).not.toContain("目前沒有待關懷的顧客");
    expect(html).toMatch(/待關懷 <span[^>]*>1 位/);
    expect(html).toMatch(/已處理／已安排 <span[^>]*>1 位/);
    expect(html).not.toContain("buyer-b"); // 非需處理的追蹤列在「已處理」分頁
  });

  it("keeps a needs-you customer in 待關懷 even when their reminder row is handled by an upcoming booking", () => {
    const booked = { ...row("booked-a", "needs_you"), reason: "已 20 天未到店", nextBooking: "12/12 15:00", state: "handled", label: "已安排" } as Item;
    const html = renderToStaticMarkup(createElement(CareWorkspace, { sections: [{ reason: "inactive", title: "久未回店", description: "", emptyText: "", items: [booked] }],
      history: [], tracked: [], today: "2026-12-10" }));
    expect(html).toMatch(/待關懷 <span[^>]*>1 位/);
    expect(html).toContain("booked-a");
  });
});

describe("CareWorkspace 蒸足三個工作區（#1729 2026-12-15）", () => {
  const aiCare = { on: true, days: 14, needsYou: 1, cared: 3, visited: 1 };
  const listRow = (customerId: string): Item => ({ ...row(customerId, "replied"), reason: "體驗已收款但尚未購買正式方案", careReason: "trial", state: "pending", label: "待關懷", autoCare: null } as Item);
  const render = () => renderToStaticMarkup(createElement(CareWorkspace, {
    sections: [{ reason: "inactive", title: "好久不見", description: "", emptyText: "", items: [{ ...row("lapsed-a", "replied"), state: "pending", label: "待關懷" } as Item] },
      { reason: "trial", title: "歷史體驗未購買方案", description: "", emptyText: "", items: [listRow("trial-a"), listRow("trial-b")] }],
    history: [], tracked: [row("buyer-a", "needs_you")], today: "2026-12-10", aiCare }));

  it("shows the shared summary, the AI switch as status only, and counts the three areas without double listing", () => {
    const html = render();
    expect(html).toContain("需要你處理");
    expect(html).toContain("AI 已關懷（近 14 天）");
    expect(html).toContain("關懷後回店（近 14 天）");
    expect(html).toContain("AI 自動關懷：開啟中");
    expect(html).not.toContain('role="switch"');
    // 需要處理只有真正需要店長的人；AI 關懷含 AI 處理中的顧客；顧客名單含全部分類。
    expect(html).toMatch(/需要處理 <span[^>]*>1 位/);
    expect(html).toMatch(/AI 關懷 <span[^>]*>2 位/);
    expect(html).toMatch(/顧客名單 <span[^>]*>3 位/);
    expect(html).toContain("buyer-a");
    expect(html).not.toContain("trial-a"); // 名單在「顧客名單」分頁，不是待辦
    expect(html).not.toContain("待關懷 <span");
  });

  it("keeps the old two tabs for other modules (no aiCare)", () => {
    const html = renderToStaticMarkup(createElement(CareWorkspace, { sections: [{ reason: "trial", title: "體驗未購買方案", description: "", emptyText: "", items: [listRow("trial-a")] }], history: [], tracked: [], today: "2026-12-10" }));
    expect(html).toMatch(/待關懷 <span[^>]*>1 位/);
    expect(html).not.toContain("AI 已關懷");
  });
});

describe("首頁顧客經營摘要（#1729）", async () => {
  const { CustomerCareSummaryCard } = await import("@/app/(dashboard)/dashboard/customer-care-summary-card");
  const summary = { birthdayCustomers: 1, monthlyUnconvertedCustomers: 4, inactiveCustomers: 11, lowSessionCustomers: 12, expiringPlanCustomers: 2, totalReminders: 30 };
  it("leads with the same AI care summary as 顧客經營 and calls the lists lists, not today's to-dos", () => {
    const html = renderToStaticMarkup(createElement(CustomerCareSummaryCard, { summary, aiCare: { needsYou: 1, cared: 11, visited: 1, days: 14 } }));
    expect(html).toMatch(/需要你處理 <strong[^>]*>1<\/strong> 位・AI 已關懷 <strong[^>]*>11<\/strong> 位・關懷後回店 <strong[^>]*>1<\/strong> 位/);
    expect(html).toContain("近 14 天");
    expect(html).toContain("顧客名單 30 項，供篩選與人工聯絡");
    expect(html).not.toContain("今天有 30 個提醒項目");
  });
  it("keeps the old wording when the AI summary is unavailable", () => {
    expect(renderToStaticMarkup(createElement(CustomerCareSummaryCard, { summary, aiCare: null }))).toContain("今天有 30 個提醒項目");
  });
});

describe("CareWorkspace 蒸足三區的防呆（Codex #1782）", () => {
  it("shows unavailable instead of zero when AI care tracking could not be read, and keeps the lists usable", () => {
    const html = renderToStaticMarkup(createElement(CareWorkspace, { sections: [{ reason: "inactive", title: "好久不見", description: "", emptyText: "", items: [{ ...row("lapsed-a", "replied"), state: "pending", label: "待關懷", autoCare: null } as Item] }],
      history: [], tracked: [], today: "2026-12-10", aiCare: { on: null, days: 14, needsYou: 0, cared: 0, visited: 0, available: false } }));
    expect(html).toContain("AI 關懷紀錄暫時無法取得");
    expect(html).toContain("暫時無法確認 AI 關懷與需要你處理的顧客");
    expect(html).not.toContain("目前沒有需要你處理的顧客");
    expect(html).not.toContain(">0 位<");
    expect(html).toMatch(/顧客名單 <span[^>]*>1 位/);
  });

  it("lists a customer under their outstanding care reason, not a handled birthday, so the care action stays available", async () => {
    const birthday = { ...row("both-a", "replied"), careReason: "birthday", reason: "本月生日", state: "handled", label: "已祝福", autoCare: null } as Item;
    const care = { ...row("both-a", "replied"), careReason: "inactive", reason: "已 40 天未到店", state: "pending", label: "待關懷", autoCare: null } as Item;
    const sections = [{ reason: "birthday" as const, title: "本月生日", description: "", emptyText: "", items: [birthday] }, { reason: "inactive" as const, title: "好久不見", description: "", emptyText: "", items: [care] }];
    const { listOncePerCustomer } = await import("@/lib/customer-care-lifecycle");
    // 與元件相同的合併規則：待處理原因優先。
    const pending = listOncePerCustomer(sections, "pending");
    expect(pending[0].items).toHaveLength(0);
    expect(pending[1].items.map(i => i.careReason)).toEqual(["inactive"]);
    const html = renderToStaticMarkup(createElement(CareWorkspace, { sections, history: [], tracked: [], today: "2026-12-10", aiCare: { on: true, days: 14, needsYou: 0, cared: 0, visited: 0 } }));
    expect(html).toMatch(/顧客名單 <span[^>]*>1 位/);
  });
});
