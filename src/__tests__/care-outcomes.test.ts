import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/base-url", () => ({ deriveBaseUrl: () => "https://www.steamfoot.com" }));
vi.mock("@/lib/line", () => ({ pushMessage: vi.fn() }));
vi.mock("@/lib/feature-gate", () => ({ hasStoreFeature: vi.fn(), getStoreFeaturePresentation: vi.fn() }));
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: vi.fn() }));
vi.mock("@/server/services/ai-butler-settings", () => ({ readAiButlerSettings: vi.fn() }));
vi.mock("@/server/services/day-slot-availability", () => ({ computeDaySlots: vi.fn() }));

import {
  CARE_OUTCOME_MIN_SAMPLE, careDeliveryIssue, careEpisodeStarts, careOutcomeValue, summarizeCareOutcomes,
  type CareBooking, type CareTouch,
} from "@/lib/care-outcomes";
import { getSteamfootCareOutcomes, getSteamfootLineUnreachable } from "@/server/queries/care-outcomes";
import { formatStoreManagerReport, redactStoreManagerReport, type ReportView, type StoreManagerReport } from "@/server/services/store-manager-report";
import { buildStoreManagerNotificationMessage } from "@/server/services/store-manager-line-notifications";
import { readReportGuides } from "@/server/services/store-manager-report-guides";
import { getStoreFeaturePresentation } from "@/lib/feature-gate";
import { toLocalDateStr } from "@/lib/date-utils";

// E5 關懷成果追蹤：口徑、去重、觀察期、對照與日報呈現。資料皆為合成。
const now = new Date("2026-12-10T01:00:00Z"); // 台北 12/10 09:00
const at = (s: string) => new Date(s);
const touch = (customerId: string, when: string, source: CareTouch["source"] = "auto"): CareTouch => ({ customerId, at: at(when), source });
const booking = (customerId: string, createdAt: string, date: string, over: Partial<CareBooking> = {}): CareBooking =>
  ({ customerId, createdAt: at(createdAt), date, cancelled: false, completed: false, selfBooked: true, ...over });
const run = (o: Partial<Parameters<typeof summarizeCareOutcomes>[0]>) => summarizeCareOutcomes({
  touches: [], unreached: [], bookings: [], companions: [], purchases: [],
  range: { startDate: "2026-10-01", endDate: "2026-10-31" }, now, dateOf: (d) => toLocalDateStr(d), ...o,
});

describe("首次關懷時間與觀察期", () => {
  it("a touch within 30 days of an episode start joins it; one 30 or more days later starts a new episode", () => {
    const starts = careEpisodeStarts([touch("a", "2026-10-01T02:00:00Z"), touch("a", "2026-10-20T02:00:00Z"), touch("a", "2026-10-31T02:00:00Z")]);
    expect(starts.get("a")!.map((t) => t.at.toISOString())).toEqual(["2026-10-01T02:00:00.000Z", "2026-10-31T02:00:00.000Z"]);
  });

  it("a touch inside the period that continues an episode started before it is not a new first care", () => {
    const s = run({ touches: [touch("a", "2026-09-20T02:00:00Z"), touch("a", "2026-10-05T02:00:00Z")] });
    expect(s.total).toBe(0);
  });

  it("counts each customer once, attributed to the first touch of the episode (manual beats a same-time notice)", () => {
    const s = run({ touches: [touch("a", "2026-10-02T02:00:00Z", "auto"), touch("a", "2026-10-03T02:00:00Z", "manual"),
      touch("b", "2026-10-04T02:00:00Z", "auto"), touch("b", "2026-10-04T02:00:00Z", "manual"), touch("c", "2026-10-05T02:00:00Z", "ai")] });
    expect(s.total).toBe(3);
    expect([s.bySource.auto.customers, s.bySource.manual.customers, s.bySource.ai.customers]).toEqual([1, 1, 1]);
    expect(s.all.customers).toBe(3);
  });

  it("a first care less than 30 days ago is observing and stays out of the outcome base", () => {
    const s = run({ range: { startDate: "2026-11-01", endDate: "2026-12-09" }, touches: [touch("a", "2026-11-05T02:00:00Z"), touch("b", "2026-11-20T02:00:00Z")] });
    expect(s).toMatchObject({ total: 2, observing: 1 });
    expect(s.all.customers).toBe(1);
  });
});

describe("成果口徑", () => {
  const care = [touch("a", "2026-10-10T02:00:00Z")];
  it("only bookings created after the first care count; self-booked and store-booked are told apart", () => {
    const s = run({ touches: care, bookings: [
      booking("a", "2026-10-01T00:00:00Z", "2026-10-12", { completed: true }), // booked before the care: not its outcome
      booking("a", "2026-10-11T00:00:00Z", "2026-10-15", { selfBooked: false, completed: true }),
    ] });
    expect(s.all).toMatchObject({ customers: 1, selfBooked: 0, staffBooked: 1, rebooked: 1, visited: 1 });
  });

  it("a cancelled booking is not a rebooking; a booking after the 30 days is not counted", () => {
    const s = run({ touches: care, bookings: [booking("a", "2026-10-12T00:00:00Z", "2026-10-20", { cancelled: true }),
      booking("a", "2026-11-12T00:00:00Z", "2026-11-20")] });
    expect(s.all).toMatchObject({ rebooked: 0, visited: 0 });
  });

  it("a visit as a companion in someone else's booking made after the care counts as a visit", () => {
    const s = run({ touches: care, companions: [{ customerId: "a", bookingCreatedAt: at("2026-10-12T00:00:00Z"), date: "2026-10-14" }] });
    expect(s.all).toMatchObject({ rebooked: 0, visited: 1 });
  });

  it("a confirmed plan purchase within 30 days is a repurchase", () => {
    expect(run({ touches: care, purchases: [{ customerId: "a", at: at("2026-10-20T00:00:00Z") }] }).all.repurchased).toBe(1);
    expect(run({ touches: care, purchases: [{ customerId: "a", at: at("2026-10-01T00:00:00Z") }] }).all.repurchased).toBe(0);
  });

  it("below 20 customers only the count is shown", () => {
    expect(careOutcomeValue(3, 10)).toBe("3 位");
    expect(careOutcomeValue(5, CARE_OUTCOME_MIN_SAMPLE)).toBe("5 位（25%）");
  });
});

describe("自然回流對照（僅供參考）", () => {
  const many = (prefix: string, n: number, when: string) => Array.from({ length: n }, (_, i) => ({ customerId: `${prefix}${i}`, at: at(when) }));
  it("compares only when both groups are large enough and were similarly active before", () => {
    const touches = many("c", 20, "2026-10-10T02:00:00Z").map((t) => ({ ...t, source: "auto" as const }));
    const unreached = many("u", 20, "2026-10-10T02:00:00Z");
    expect(run({ touches, unreached }).comparison?.status).toBe("shown");
    // The cared group visited much more before the care: not comparable.
    const prior = touches.map((t) => booking(t.customerId, "2026-09-01T00:00:00Z", "2026-09-20", { completed: true }));
    expect(run({ touches, unreached, bookings: prior }).comparison?.status).toBe("different");
    expect(run({ touches: touches.slice(0, 5), unreached }).comparison?.status).toBe("small");
  });

  it("a customer who also got a delivered care near the missed one is not in the comparison group", () => {
    const s = run({ touches: [touch("a", "2026-10-15T02:00:00Z")], unreached: [{ customerId: "a", at: at("2026-10-10T02:00:00Z") }] });
    expect(s.comparison).toBeNull();
  });
});

describe("沒送達原因的分類（日報只引導可由綁定改善的顧客）", () => {
  it("unbound, rebind and everything else (handled by operations)", () => {
    expect(careDeliveryIssue("NO_CENTRAL_LINE")).toBe("unbound");
    expect(careDeliveryIssue("NO_CENTRAL_USER")).toBe("unbound");
    expect(careDeliveryIssue("未綁定本店 LINE")).toBe("unbound");
    expect(careDeliveryIssue("CENTRAL_LINE_NOT_MESSAGING_REACHABLE")).toBe("rebind");
    expect(careDeliveryIssue("LINE API 400: {\"message\":\"Failed to send messages\"}")).toBe("rebind");
    expect(careDeliveryIssue("本店 LINE 綁定尚未確認或無法傳送")).toBe("rebind");
    expect(careDeliveryIssue("LINE API 429: quota")).toBe("other");
    expect(careDeliveryIssue("系統 LINE 發送已全面暫停，須店主確認後才能恢復")).toBe("other");
    expect(careDeliveryIssue("CENTRAL_LINE_CONFLICT")).toBe("other");
    expect(careDeliveryIssue(null)).toBe("other");
  });
});

describe("讀取（getSteamfootCareOutcomes／getSteamfootLineUnreachable）", () => {
  it("follows merged customers to their surviving record so one person is counted once", async () => {
    const none = { findMany: vi.fn(async () => []) };
    const db = {
      customer: { findMany: vi.fn(async () => [{ id: "old", mergedIntoCustomerId: "new" }]) },
      sessionBalanceNotification: { findMany: vi.fn(async (q: { where: { status: unknown } }) => q.where.status === "SENT"
        ? [{ customerId: "old", sentAt: at("2026-10-10T02:00:00Z") }] : []) },
      messageLog: { findMany: vi.fn(async (q: { where: { status: unknown } }) => q.where.status === "SENT"
        ? [{ customerId: "new", sentAt: at("2026-10-12T02:00:00Z") }] : []) },
      trialCareLog: none, careAutomationLog: none, customerFollowUp: none, storeCustomerRequest: none,
      booking: { findMany: vi.fn(async () => [{ customerId: "old", createdAt: at("2026-10-11T00:00:00Z"), bookingDate: at("2026-10-13T00:00:00Z"), bookingStatus: "COMPLETED", bookedByType: "CUSTOMER" }]) },
      transaction: none,
      $queryRaw: vi.fn(async () => []),
    } as never;
    const s = await getSteamfootCareOutcomes("s", { startDate: "2026-10-01", endDate: "2026-10-31" }, now, db);
    expect(s.all).toMatchObject({ customers: 1, selfBooked: 1, visited: 1 });
  });

  it("reads care history before the period and after it, so episodes and the comparison group do not depend on the selected dates", async () => {
    // 8/20 → 9/10 屬同一段；10/5 才是新的起點。另一位 10/25 沒送達、11/2 有人工關懷，不能算進對照組。
    const filter = (rows: Array<{ at: Date }>, q: { where: Record<string, { gte?: Date; lt?: Date; lte?: Date } | unknown> }) => {
      const w = (q.where.sentAt ?? q.where.createdAt) as { gte?: Date; lt?: Date; lte?: Date };
      return rows.filter((r) => (!w.gte || r.at >= w.gte) && (!w.lt || r.at < w.lt) && (!w.lte || r.at <= w.lte));
    };
    const sent = [at("2026-08-20T02:00:00Z"), at("2026-09-10T02:00:00Z"), at("2026-10-05T02:00:00Z")].map((d) => ({ customerId: "a", sentAt: d, at: d }));
    const missed = Array.from({ length: 21 }, (_, i) => ({ customerId: `m${i}`, createdAt: at("2026-10-25T02:00:00Z"), at: at("2026-10-25T02:00:00Z") }));
    const follow = [{ customerId: "m0", createdAt: at("2026-11-02T02:00:00Z"), at: at("2026-11-02T02:00:00Z") }];
    const none = { findMany: vi.fn(async () => []) };
    const db = {
      customer: none, trialCareLog: none, careAutomationLog: none, storeCustomerRequest: none, booking: none, transaction: none, messageLog: none,
      sessionBalanceNotification: { findMany: vi.fn(async (q: { where: { status: unknown } }) => filter(q.where.status === "SENT" ? sent : missed, q as never)) },
      customerFollowUp: { findMany: vi.fn(async (q: never) => filter(follow, q)) },
      $queryRaw: vi.fn(async () => []),
    } as never;
    const s = await getSteamfootCareOutcomes("s", { startDate: "2026-10-01", endDate: "2026-10-31" }, at("2026-12-31T00:00:00Z"), db);
    expect(s.total).toBe(1);
    expect(s.comparison?.counts.customers).toBe(20);
  });

  it("uses each participant's own completion for split group bookings, not the group's status", async () => {
    // 預約人 a 沒到、同行 b 完成，整組被標為完成：a 不算回店；c 的分組預約本人完成，只算一次。
    const none = { findMany: vi.fn(async () => []) };
    const sent = ["a", "c"].map((customerId) => ({ customerId, sentAt: at("2026-10-10T02:00:00Z") }));
    const group = (customerId: string) => ({ customerId, createdAt: at("2026-10-11T00:00:00Z"), bookingDate: at("2026-10-13T00:00:00Z"),
      bookingStatus: "COMPLETED", bookedByType: "CUSTOMER", participantGroup: { id: `g-${customerId}` } });
    const db = {
      customer: none, messageLog: none, trialCareLog: none, careAutomationLog: none, customerFollowUp: none, storeCustomerRequest: none, transaction: none,
      sessionBalanceNotification: { findMany: vi.fn(async (q: { where: { status: unknown } }) => q.where.status === "SENT" ? sent : []) },
      booking: { findMany: vi.fn(async () => [group("a"), group("c")]) },
      $queryRaw: vi.fn(async () => [{ customerId: "b", createdAt: at("2026-10-11T00:00:00Z"), bookingDate: at("2026-10-13T00:00:00Z") },
        { customerId: "c", createdAt: at("2026-10-11T00:00:00Z"), bookingDate: at("2026-10-13T00:00:00Z") }]),
    } as never;
    const s = await getSteamfootCareOutcomes("s", { startDate: "2026-10-01", endDate: "2026-10-31" }, now, db);
    expect(s.all).toMatchObject({ customers: 2, selfBooked: 2, rebooked: 2, visited: 1 });
  });

  it("counts only customers a LINE binding can help: not blocked, not stopped, not reached later", async () => {
    const db = {
      sessionBalanceNotification: { findMany: vi.fn(async () => [
        { customerId: "a", createdAt: at("2026-12-01T00:00:00Z"), status: "SKIPPED", errorMessage: "NO_CENTRAL_LINE" },
        { customerId: "b", createdAt: at("2026-12-01T00:00:00Z"), status: "SKIPPED", errorMessage: "CENTRAL_LINE_NOT_MESSAGING_REACHABLE" },
        { customerId: "c", createdAt: at("2026-12-01T00:00:00Z"), status: "SKIPPED", errorMessage: "NO_CENTRAL_LINE" },
        { customerId: "c", createdAt: at("2026-12-05T00:00:00Z"), status: "SENT", errorMessage: null },
        { customerId: "d", createdAt: at("2026-12-01T00:00:00Z"), status: "FAILED", errorMessage: "LINE API 429: quota" },
        { customerId: "e", createdAt: at("2026-12-01T00:00:00Z"), status: "SKIPPED", errorMessage: "NO_CENTRAL_LINE" },
        { customerId: "f", createdAt: at("2026-12-01T00:00:00Z"), status: "SKIPPED", errorMessage: "NO_CENTRAL_LINE" },
      ]) },
      messageLog: { findMany: vi.fn(async () => []) },
      trialCareLog: { findMany: vi.fn(async () => [{ customerId: "g", createdAt: at("2026-12-02T00:00:00Z"), status: "SKIPPED", reason: "已購買方案或儲值" }]) },
      // e blocked the store's LINE (filtered by the query), f stopped trial care.
      customer: { findMany: vi.fn(async () => [{ id: "a" }, { id: "b" }, { id: "f" }]) },
      trialCarePreference: { findMany: vi.fn(async () => [{ customerId: "f" }]) },
    } as never;
    expect(await getSteamfootLineUnreachable("s", now, db)).toEqual({ unbound: 1, rebind: 1 });
  });
});

const report: StoreManagerReport = {
  module: "steamfoot",
  yesterday: { date: "2026-12-06", revenue: 1000, visits: 3, day: "open" },
  today: { date: "2026-12-07", bookings: 2, people: 2, nextOpenSlots: [] },
  requests: { open: 0, stale: 0 },
  expiringPlans: { count: 0 },
  ai: null,
  attention: [],
  carePending: { pending: 4, notified: 0, reasons: [{ title: "好久不見", count: 4 }] },
  guides: [{ kind: "line-unreachable", count: 5, parts: { unbound: 3, rebind: 2 } }],
  careOutcomes: {
    total: 6, observing: 0,
    bySource: { auto: { customers: 4, selfBooked: 2, staffBooked: 0, rebooked: 2, visited: 2, repurchased: 1 },
      manual: { customers: 2, selfBooked: 0, staffBooked: 1, rebooked: 1, visited: 1, repurchased: 0 },
      ai: { customers: 0, selfBooked: 0, staffBooked: 0, rebooked: 0, visited: 0, repurchased: 0 } },
    all: { customers: 6, selfBooked: 2, staffBooked: 1, rebooked: 3, visited: 3, repurchased: 1 },
    comparison: null,
  },
};
const view = (over: Partial<ReportView>): ReportView => ({ revenue: false, bookings: false, plans: false, ai: false, payments: false, care: false, ...over });

describe("日報：每週一的關懷成果與綁定引導", () => {
  it("shows counts only (no rates or amounts), the source split, and the binding guide", () => {
    const lines = formatStoreManagerReport(report, view({ care: true }));
    expect(lines).toContain("關懷成果｜上週滿 30 天 6 位：自行預約 2・店長代約 1・回店 3・確認收款續購 1（關懷後的行為，不代表關懷造成）");
    expect(lines).toContain("關懷來源｜自動通知 4・人工關懷 2");
    expect(lines).toContain("💡 部分顧客收不到 LINE 關懷｜近 30 天 5 位（未綁定 3、需重新綁定 2）");
    expect(lines.join("\n")).not.toMatch(/%|NT\$/);
  });

  it("the LINE message links the binding guide to 會員綁定狀態; nothing for someone without the store's customers", () => {
    const text = (v: ReportView) => buildStoreManagerNotificationMessage({ type: "STORE_MANAGER_REPORT", eventKey: "k", storeId: "s", storeSlug: "nuan", report },
      formatStoreManagerReport(report, v))[0]?.text ?? "";
    expect(text(view({ care: true }))).toContain("前往會員綁定狀態：https://www.steamfoot.com/s/nuan/admin/dashboard/customers/central-binding");
    expect(text(view({ bookings: true }))).not.toMatch(/關懷成果|前往會員綁定狀態|收不到 LINE/);
  });

  it("a stored report shown to another user drops the outcome lines and binding link without care access", () => {
    const body = buildStoreManagerNotificationMessage({ type: "STORE_MANAGER_REPORT", eventKey: "k", storeId: "s", storeSlug: "nuan", report },
      formatStoreManagerReport(report, view({ care: true, bookings: true })))[0].text;
    const other = redactStoreManagerReport(body, view({ bookings: true }));
    expect(other).not.toMatch(/關懷成果|關懷來源|收不到 LINE|前往會員綁定狀態/);
    expect(redactStoreManagerReport(body, view({ care: true, bookings: true }))).toContain("關懷成果｜上週滿 30 天 6 位");
  });

  it("nothing is shown when no customer finished the 30 days last week", () => {
    const lines = formatStoreManagerReport({ ...report, careOutcomes: { ...report.careOutcomes!, all: { ...report.careOutcomes!.all, customers: 0 } } }, view({ care: true }));
    expect(lines.some((l) => l.startsWith("關懷成果｜"))).toBe(false);
  });
});

describe("綁定引導的情境（readReportGuides，蒸足）", () => {
  it("suggests it only with at least 3 customers a binding can help; a failed read only drops this guide", async () => {
    vi.mocked(getStoreFeaturePresentation).mockResolvedValue("ENABLED");
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ customerId: `c${i}`, createdAt: at("2026-12-01T00:00:00Z"), status: "SKIPPED", errorMessage: "NO_CENTRAL_LINE" }));
    const db = (n: number) => ({
      trialCareSetting: { findUnique: vi.fn(async () => ({ storeId: "s" })) },
      booking: { count: vi.fn(async () => 0) },
      customerFollowUp: { count: vi.fn(async () => 1) },
      sessionBalanceNotification: { findMany: vi.fn(async () => rows(n)) },
      messageLog: { findMany: vi.fn(async () => []) },
      trialCareLog: { findMany: vi.fn(async () => []) },
      customer: { findMany: vi.fn(async () => rows(n).map((r) => ({ id: r.customerId }))) },
      trialCarePreference: { findMany: vi.fn(async () => []) },
    }) as never;
    const care = { pending: 4, notified: 0, reasons: [] };
    expect(await readReportGuides("s", "steamfoot", care, now, db(3))).toEqual([{ kind: "line-unreachable", count: 3, parts: { unbound: 3, rebind: 0 } }]);
    expect(await readReportGuides("s", "steamfoot", care, now, db(2))).toEqual([]);
    expect(await readReportGuides("s", "course", care, now, db(5))).toEqual([]);
    const broken = { ...(db(5) as object), sessionBalanceNotification: { findMany: vi.fn(async () => { throw new Error("x"); }) },
      customerFollowUp: { count: vi.fn(async () => 0) } } as never;
    expect(await readReportGuides("s", "steamfoot", care, now, broken)).toEqual([{ kind: "care-record", count: 4 }]);
  });
});
