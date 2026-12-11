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
