import { describe, expect, it } from "vitest";
import { listOncePerCustomer } from "@/lib/customer-care-lifecycle";
import type { CareSectionData } from "@/app/(dashboard)/dashboard/growth/_components/care-workspace";
import type { CareItem } from "@/app/(dashboard)/dashboard/growth/_components/care-section";

const item = (customerId: string, state: "pending" | "handled"): CareItem => ({ customerId, name: customerId, phoneLabel: "", reason: "", meta: null, staffName: null, lastFollowUpText: null, script: "", state });
const section = (title: string, items: CareItem[]): CareSectionData => ({ reason: "low", title, description: "", emptyText: "", items });

describe("each customer listed once per tab", () => {
  it("keeps the first section in priority order and lists the other matching reasons on that row", () => {
    const out = listOncePerCustomer([section("好久不見", [item("a", "pending")]), section("取消後未再預約", [item("a", "pending"), item("b", "pending")]), section("額度快用完", [item("a", "pending"), item("a", "pending")])], "pending");
    expect(out.map(s => s.items.map(i => i.customerId))).toEqual([["a"], ["b"], []]);
    expect(out[0].items[0].alsoReasons).toEqual(["取消後未再預約", "額度快用完"]);
    expect(out[1].items[0].alsoReasons).toEqual([]);
  });
  it("keeps each reason's own state: a reason handled elsewhere does not hide a pending one", () => {
    const sections = [section("好久不見", [item("a", "handled")]), section("額度快用完", [item("a", "pending")])];
    expect(listOncePerCustomer(sections, "pending").map(s => s.items.length)).toEqual([0, 1]);
    expect(listOncePerCustomer(sections, "handled").map(s => s.items.length)).toEqual([1, 0]);
    expect(sections[0].items[0].alsoReasons).toBeUndefined();
  });
});
describe("one contact on a combined row", () => {
  it("collects the other care reasons and records them with the row's reason, birthday apart", async () => {
    const { followUpReasons } = await import("@/lib/customer-care-lifecycle");
    const out = listOncePerCustomer([section("好久不見", [{ ...item("a", "pending"), careReason: "inactive" }]), section("額度快用完", [{ ...item("a", "pending"), careReason: "low" }]), section("本月生日", [{ ...item("a", "pending"), careReason: "birthday" }])], "pending");
    expect(out[0].items[0].alsoCareReasons).toEqual(["low", "birthday"]);
    expect(followUpReasons("inactive", out[0].items[0].alsoCareReasons)).toEqual(["inactive", "low"]);
    expect(followUpReasons("birthday", ["low"])).toEqual(["birthday"]);
  });
});
