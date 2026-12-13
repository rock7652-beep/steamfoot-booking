import { beforeEach, describe, expect, it, vi } from "vitest";

// AI 數位管家 × AI 數位店長 工作閉環: closing outcomes, 建議結案 evidence, one daily notification, the shared LINE card.
const h = vi.hoisted(() => ({ deliver: vi.fn(), findUnique: vi.fn(), staffFindMany: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { managerNotificationLog: { findUnique: h.findUnique }, staff: { findMany: h.staffFindMany } } }));
vi.mock("@/lib/base-url", () => ({ deriveBaseUrl: () => "https://www.steamfoot.com" }));
vi.mock("@/server/services/manager-notification-delivery", () => ({ deliverManagerNotification: h.deliver }));

import { customerRequestOutcome, customerRequestRestoreStatus, customerRequestStatusLabel } from "@/lib/customer-request-categories";
import { matchClosureEvidence, requestActionKinds, closureEvidenceText, requestedPlan } from "@/server/services/store-customer-request-evidence";
import { buildManagerNotificationCard } from "@/lib/manager-notification-card";
import { reportDelivered } from "@/server/services/daily-report-merge";
import { notifyStoreManagerOnLine } from "@/server/services/store-manager-line-notifications";
import type { StoreActionFact } from "@/server/services/store-ai-store-actions";

beforeEach(() => { vi.clearAllMocks(); });

describe("customer request closing outcome", () => {
  const closing = (from: string, outcome?: string) => ({ at: "2026-12-03T01:00:00.000Z", kind: "status", from, to: "DONE", by: "店長", ...(outcome ? { outcome } : {}) });
  it("reads the latest closing; older DONE without an outcome is 已處理", () => {
    expect(customerRequestOutcome([closing("PENDING")])).toBe("HANDLED");
    expect(customerRequestOutcome([closing("PENDING", "HANDLED"), { kind: "status", from: "DONE", to: "PENDING" }, closing("PENDING", "DISMISSED")])).toBe("DISMISSED");
    expect(customerRequestOutcome(null)).toBe("HANDLED");
    expect(customerRequestStatusLabel("DONE", [closing("IN_PROGRESS", "DISMISSED")])).toBe("無需處理");
    expect(customerRequestStatusLabel("IN_PROGRESS", [])).toBe("處理中");
  });
  it("復原 goes back to the status the request was closed from", () => {
    expect(customerRequestRestoreStatus([closing("IN_PROGRESS", "HANDLED")])).toBe("IN_PROGRESS");
    expect(customerRequestRestoreStatus([closing("PENDING", "DISMISSED")])).toBe("PENDING");
    expect(customerRequestRestoreStatus("bad")).toBe("PENDING");
  });
});

describe("建議結案 evidence", () => {
  const created = new Date("2026-12-02T00:25:00+08:00");
  const ONE = ["3堂"]; // the member holds one plan
  const fact = (kind: StoreActionFact["kind"], at: string, text = "x"): StoreActionFact =>
    ({ kind, at: new Date(at), text, ...(kind === "PLAN_EXPIRY_CHANGED" ? { expiry: { from: "2026-12-31", to: "2027-01-31", plan: "3堂", now: "2027-01-31" } } : {}) });
  it("only a stated need the system records can be matched", () => {
    expect(requestActionKinds("課卡延期")).toEqual(["PLAN_EXPIRY_CHANGED"]);
    expect(requestActionKinds("想延長使用期限")).toEqual(["PLAN_EXPIRY_CHANGED"]);
    expect(requestActionKinds("取消明天的預約")).toEqual(["BOOKING_CANCELLED_BY_STORE"]);
    // A reschedule has no audit with its old and new date: a later booking creation is not proof (Codex P2).
    expect(requestActionKinds("明天的預約想改期到週五")).toEqual([]);
    // A payment claim, an event sign-up or a screenshot has no executed action that could prove it.
    expect(requestActionKinds("已轉帳 5,591，請確認")).toEqual([]);
    expect(requestActionKinds("傳了付款截圖")).toEqual([]);
    expect(requestActionKinds("12/13 週年派對報名")).toEqual([]);
  });
  it("needs the matching action after the request: same customer or nearby time alone is not evidence", () => {
    const extended = fact("PLAN_EXPIRY_CHANGED", "2026-12-02T15:00:00+08:00", "方案「3堂」使用期限由 2026-12-31 調整為 2027-01-31");
    expect(matchClosureEvidence({ summary: "課卡延期", createdAt: created }, [extended], ONE)).toBe(extended);
    // Before the request, or a different kind of action right after it: no hint.
    expect(matchClosureEvidence({ summary: "課卡延期", createdAt: created }, [fact("PLAN_EXPIRY_CHANGED", "2026-12-01T23:00:00+08:00")])).toBeNull();
    expect(matchClosureEvidence({ summary: "課卡延期", createdAt: created }, [fact("BOOKING_CREATED_BY_STORE", "2026-12-02T00:30:00+08:00")])).toBeNull();
    expect(matchClosureEvidence({ summary: "已轉帳 5,591", createdAt: created }, [extended, fact("BOOKING_CREATED_BY_STORE", "2026-12-02T01:00:00+08:00")])).toBeNull();
    // The customer revised the open request after the extension (a further one): the earlier action is not evidence.
    const revised = { summary: "課卡再延期一個月", createdAt: created, history: [{ at: "2026-12-02T16:00:00+08:00", kind: "update", summary: "課卡延期", preferredDate: null, people: null }] };
    expect(matchClosureEvidence(revised, [extended], ONE)).toBeNull();
    const later = fact("PLAN_EXPIRY_CHANGED", "2026-12-02T17:00:00+08:00");
    expect(matchClosureEvidence(revised, [extended, later], ONE)).toBe(later);
    // A status change (start, close, restore) is not a new need.
    expect(matchClosureEvidence({ ...revised, history: [{ at: "2026-12-02T16:00:00+08:00", kind: "status", from: "PENDING", to: "IN_PROGRESS", by: "店長" }] }, [extended], ONE)).toBe(extended);
    // A cancellation proves the request only for the booking date it named (Codex P2).
    const cancelled = (date?: string, now = "CANCELLED"): StoreActionFact => ({ kind: "BOOKING_CANCELLED_BY_STORE", at: new Date("2026-12-02T15:00:00+08:00"), text: "x",
      ...(date ? { bookingDate: date } : {}), bookingStatusNow: now });
    const cancel = { summary: "取消預約（12/10 那堂）", createdAt: created, preferredDate: "2026-12-10" };
    expect(requestActionKinds(cancel.summary)).toEqual(["BOOKING_CANCELLED_BY_STORE"]);
    expect(matchClosureEvidence(cancel, [cancelled("2026-12-20")])).toBeNull();
    expect(matchClosureEvidence(cancel, [cancelled()])).toBeNull();
    expect(matchClosureEvidence(cancel, [cancelled("2026-12-20"), cancelled("2026-12-10")])?.bookingDate).toBe("2026-12-10");
    expect(matchClosureEvidence({ ...cancel, preferredDate: null }, [cancelled("2026-12-10")])).toBeNull();
    // The store restored the booking after cancelling it: the cancellation no longer proves anything (Codex P2).
    expect(matchClosureEvidence(cancel, [cancelled("2026-12-10", "PENDING")])).toBeNull();
    // An expiry change proves an extension only when the date moved later (Codex P2).
    const shortened: StoreActionFact = { ...extended, expiry: { from: "2027-01-31", to: "2026-12-31", plan: "3堂", now: "2026-12-31" } };
    expect(matchClosureEvidence({ summary: "課卡延期", createdAt: created }, [shortened], ONE)).toBeNull();
    expect(matchClosureEvidence({ summary: "課卡延期", createdAt: created }, [{ ...extended, expiry: undefined }], ONE)).toBeNull();
    // Extended, then put back to the original expiry: no longer evidence (Codex P2).
    expect(matchClosureEvidence({ summary: "課卡延期", createdAt: created }, [{ ...extended, expiry: { ...extended.expiry!, now: "2026-12-31" } }], ONE)).toBeNull();
    // Extending another of the member's plans is not evidence for this one (Codex P2).
    const tenExtended: StoreActionFact = { ...extended, expiry: { from: "2026-12-31", to: "2027-01-31", plan: "10堂", now: "2027-01-31" } };
    expect(matchClosureEvidence({ summary: "3堂課卡延期", createdAt: created }, [tenExtended], ["3堂", "10堂"])).toBeNull();
    expect(matchClosureEvidence({ summary: "3堂課卡延期", createdAt: created }, [tenExtended, extended], ["3堂", "10堂"])).toBe(extended);
    // Several plans and none named, or two plans of the same name: the plan cannot be verified, so no hint.
    expect(matchClosureEvidence({ summary: "課卡延期", createdAt: created }, [extended], ["3堂", "10堂"])).toBeNull();
    expect(matchClosureEvidence({ summary: "3堂課卡延期", createdAt: created }, [extended], ["3堂", "3堂"])).toBeNull();
    expect(requestedPlan("13堂想延期", ["3堂", "13堂"])).toBe("13堂");
    expect(requestedPlan("3堂和10堂都延期", ["3堂", "10堂"])).toBeNull();
    expect(requestedPlan("課卡延期", [])).toBeNull();
    expect(closureEvidenceText(extended)).toBe("系統紀錄 2026-12-02 15:00 已執行：方案「3堂」使用期限由 2026-12-31 調整為 2027-01-31。如確認已滿足需求，可標為已處理。");
  });
});

describe("one daily notification", () => {
  it("the digest is skipped for a recipient whose report reached them; anything else keeps the digest (fallback)", async () => {
    h.findUnique.mockResolvedValueOnce({ status: "SENT" });
    expect(await reportDelivered("s", "r1", "store-manager-report:s:2026-12-03")).toBe(true);
    h.findUnique.mockResolvedValueOnce({ status: "FAILED" });
    expect(await reportDelivered("s", "r1", "k")).toBe(false);
    h.findUnique.mockResolvedValueOnce({ status: "PENDING" });
    expect(await reportDelivered("s", "r1", "k")).toBe(false);
    h.findUnique.mockResolvedValueOnce(null);
    expect(await reportDelivered("s", "r1", "k")).toBe(false);
    h.findUnique.mockRejectedValueOnce(new Error("db"));
    expect(await reportDelivered("s", "r1", "k")).toBe(false);
  });
  it("the next morning's digest is skipped only by the 22:00 report, not by a 09:00 report of the switch day", async () => {
    const evening = new Date("2026-12-03T13:00:00Z"); // 台北 12/3 21:00
    h.findUnique.mockResolvedValueOnce({ status: "SENT", createdAt: new Date("2026-12-03T14:00:05Z") });
    expect(await reportDelivered("s", "r1", "k", undefined, evening)).toBe(true);
    h.findUnique.mockResolvedValueOnce({ status: "SENT", createdAt: new Date("2026-12-03T01:00:05Z") });
    expect(await reportDelivered("s", "r1", "k", undefined, evening)).toBe(false);
    h.findUnique.mockResolvedValueOnce({ status: "FAILED", createdAt: new Date("2026-12-03T14:00:05Z") });
    expect(await reportDelivered("s", "r1", "k", undefined, evening)).toBe(false);
  });

  it("the merged digest checks each recipient; a store without a report keeps the plain digest", async () => {
    h.deliver.mockResolvedValue({ status: "sent", sentCount: 1, failedCount: 0 });
    const digest = { type: "DAILY_ACTION_DIGEST" as const, eventKey: "daily-action-digest:s:2026-12-03", storeId: "s", storeSlug: "s", pendingPaymentCount: 2, incompleteServiceCount: 0 };
    await notifyStoreManagerOnLine(digest);
    expect(h.deliver.mock.calls[0][0].messagesFor).toBeUndefined();
    await notifyStoreManagerOnLine({ ...digest, mergedReportEventKey: "store-manager-report:s:2026-12-03" });
    const messagesFor = h.deliver.mock.calls[1][0].messagesFor;
    h.findUnique.mockResolvedValueOnce({ status: "SENT" });
    expect(await messagesFor({ id: "r1" })).toEqual([]);
    h.findUnique.mockResolvedValueOnce(null);
    expect(await messagesFor({ id: "r2" })).toBeNull();
    expect(h.findUnique).toHaveBeenLastCalledWith(expect.objectContaining({ where: { storeId_recipientId_eventKey: { storeId: "s", recipientId: "r2", eventKey: "store-manager-report:s:2026-12-03" } } }));
  });

  it("the report always carries the to-dos, within the linked account's permissions; no linked account, the 精簡版", async () => {
    h.deliver.mockResolvedValue({ status: "sent", sentCount: 1, failedCount: 0 });
    const report = { yesterday: { date: "2026-12-02", revenue: 0, visits: 1 }, today: { date: "2026-12-03", bookings: 0, people: 0, openSlots: 0, nextOpenSlots: [] },
      requests: { open: 0, stale: 0 }, expiringPlans: { count: 0, earliest: null }, ai: { turns: 0, answered: 0, undelivered: 0, images: 0, completed: {} }, attention: [],
      todo: { pendingPayment: 2, incompleteService: 0, waitingSupport: 0, waitingSupportNames: [] } };
    const { recipientReportIdentityValue } = await vi.importActual<typeof import("@/server/services/manager-report-identity")>("@/server/services/manager-report-identity");
    vi.doMock("@/server/services/manager-report-identity", () => ({ recipientReportIdentityValue, resolveReportIdentity: async (_s: string, value: string | null) => value ? ({ staffId: "st1", role: "MANAGER", check: async () => true }) : null }));
    vi.doMock("@/lib/feature-gate", () => ({ hasStoreFeature: async () => true }));
    await notifyStoreManagerOnLine({ type: "STORE_MANAGER_REPORT", eventKey: "k", storeId: "s", storeSlug: "s", report });
    const messagesFor = h.deliver.mock.calls[0][0].messagesFor;
    const linked = (await messagesFor({ id: "r1", staffId: "st1", legacyStaffId: null }))[0].text;
    expect(linked).toContain("・待確認付款 2 筆");
    expect(linked).toContain("查看待辦：https://www.steamfoot.com/s/s/admin/dashboard?notices=open");
    // The store account the recipient was created from stands in when nobody authorised the report.
    expect((await messagesFor({ id: "r2", staffId: null, legacyStaffId: "st1" }))[0].text).toContain("・待確認付款 2 筆");
    // Neither stored: the one active staff member signing in with the recipient's LINE account, else no report.
    h.staffFindMany.mockResolvedValueOnce([{ id: "st1" }]);
    expect((await messagesFor({ id: "r3", lineUserId: "U3", staffId: null, legacyStaffId: null }))[0].text).toContain("・待確認付款 2 筆");
    // No linked account at all: the 精簡版, counts only.
    h.staffFindMany.mockResolvedValueOnce([]);
    const summary = (await messagesFor({ id: "r4", lineUserId: "U4", staffId: null, legacyStaffId: null }))[0].text;
    expect(summary).toContain("・待確認付款 2 筆");
    expect(summary).not.toMatch(/營收|NT\$/);
  });
});

describe("shared LINE card", () => {
  it("■ lines are section headings and ・ lines are items; buttons stay in the footer", () => {
    const card = buildManagerNotificationCard("📊 AI 數位店長日報｜12/3（四）\n\n■ 昨日營運（12/2）\n營收 NT$18,389\n\n■ 顧客需求\n・孫雅亭｜課卡延期\n\n查看待辦：https://example.com/s/a/admin/dashboard?notices=open", "暖暖蒸足", "a");
    const body = (card.contents.body as { contents: Array<Record<string, unknown>> }).contents;
    expect(body[0]).toMatchObject({ text: "昨日營運（12/2）", weight: "bold" });
    expect(body[0]).not.toHaveProperty("margin");
    expect(body[2]).toMatchObject({ text: "顧客需求", weight: "bold", margin: "xl" });
    expect(body[3]).toMatchObject({ text: "・孫雅亭｜課卡延期", size: "sm", wrap: true });
    expect(JSON.stringify(card.contents.footer)).toContain("notices=open");
    expect(JSON.stringify(card.contents.footer)).toContain("查看待辦");
    expect(JSON.stringify(body)).not.toContain("https://");
  });
});
