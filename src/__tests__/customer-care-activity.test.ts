import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ customers: vi.fn(), records: vi.fn(), steam: vi.fn(), course: vi.fn(), spa: vi.fn(), beauty: vi.fn(), trialLogs: vi.fn(), trialStops: vi.fn(), messages: vi.fn(), balance: vi.fn(), templates: vi.fn(), courseStops: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { customer: { findMany: m.customers }, customerFollowUp: { findMany: m.records }, booking: { findMany: m.steam }, trialCareLog: { findMany: m.trialLogs }, careAutomationLog: { findMany: async () => [] }, trialCarePreference: { findMany: m.trialStops }, messageLog: { findMany: m.messages }, sessionBalanceNotification: { findMany: m.balance }, messageTemplate: { findMany: m.templates } } }));
vi.mock("@/lib/course-db", () => ({ coursePrisma: { courseBooking: { findMany: m.course }, courseBalanceReminderPreference: { findMany: m.courseStops } } }));
vi.mock("@/lib/spa-db", () => ({ spaPrisma: { spaBooking: { findMany: m.spa } } }));
vi.mock("@/lib/beauty-db", () => ({ beautyPrisma: { beautyAppointment: { findMany: m.beauty } } }));
import { getCustomerCareActivity } from "@/server/queries/customer-care-activity";
beforeEach(() => {
  vi.clearAllMocks(); m.customers.mockResolvedValue([{ id: "a", name: "顧客", phone: null, assignedStaff: null }]); m.records.mockResolvedValue([]); m.steam.mockResolvedValue([]); m.course.mockResolvedValue([]); m.spa.mockResolvedValue([]); m.beauty.mockResolvedValue([]);
  for (const q of [m.trialLogs, m.trialStops, m.messages, m.balance, m.templates, m.courseStops]) q.mockResolvedValue([]);
});
describe("module-isolated care activity", () => {
  it("reads course reservations only, excludes cancelled sessions, and scopes customer history", async () => {
    m.course.mockResolvedValue([{ customerId: "a", session: { startsAt: new Date("2026-10-15T02:00:00Z") } }]);
    const result = await getCustomerCareActivity("store-a", "course", "coach-a", 2026, new Date("2026-10-06T02:00:00Z"));
    expect(result.nextBookings.get("a")).toContain("10/15");
    expect(m.customers.mock.calls[0][0].where).toMatchObject({ storeId: "store-a", assignedStaffId: "coach-a" });
    expect(m.records.mock.calls[0][0].where).toMatchObject({ storeId: "store-a", customerId: { in: ["a"] } });
    expect(m.course.mock.calls[0][0].where).toMatchObject({ storeId: "store-a", status: "RESERVED", session: { storeId: "store-a", cancelledAt: null } });
    expect(m.steam).not.toHaveBeenCalled(); expect(m.spa).not.toHaveBeenCalled();
  });
  it("reads only scoped Beauty reservations and keeps the first upcoming service", async () => {
    const now = new Date("2026-10-06T02:00:00Z");
    m.beauty.mockResolvedValue([{customerId:"a",startsAt:new Date("2026-10-15T02:00:00Z")},{customerId:"a",startsAt:new Date("2026-10-16T02:00:00Z")}]);
    const result = await getCustomerCareActivity("store-a", "beauty", "manager-a", 2026, now);
    expect(result.nextBookings.get("a")).toContain("10/15");
    expect(m.beauty.mock.calls[0][0].where).toEqual({storeId:"store-a",customerId:{in:["a"]},status:"RESERVED",startsAt:{gte:now}});
    expect(m.customers.mock.calls[0][0].where.assignedStaffId).toBe("manager-a");
    expect(m.steam).not.toHaveBeenCalled(); expect(m.course).not.toHaveBeenCalled(); expect(m.spa).not.toHaveBeenCalled();
  });
  it("rejects a retired SPA care request before reading any module's customer or booking data", async () => {
    await expect(getCustomerCareActivity("store-a","spa",null,2026)).rejects.toMatchObject({code:"FORBIDDEN",message:"SPA 模組已移除"});
    for(const query of Object.values(m))expect(query).not.toHaveBeenCalled();
  });
  it("keeps birthday and renewal contacts independent and ignores other birthday years", async () => {
    const common = { customerId: "a", result: "CONTACTED", note: null, createdAt: new Date("2026-10-06T02:00:00Z"), nextFollowUpDate: null, createdBy: { name: "店長" } };
    m.records.mockResolvedValue([{ ...common, id: "renew", careReason: "expiring", careYear: null }, { ...common, id: "old-birthday", careReason: "birthday", careYear: 2025 }, { ...common, id: "birthday", careReason: "birthday", careYear: 2026 }]);
    const result = await getCustomerCareActivity("store-a", "steamfoot", null, 2026);
    expect(result.latest.get("a:birthday")?.id).toBe("birthday"); expect(result.latest.get("a:expiring")?.id).toBe("renew");
  });
  it("labels trial care by the zero-based stage the senders store", async () => {
    m.trialLogs.mockResolvedValue([0, 1, 2].map(stage => ({ customerId: "a", stage, sentAt: new Date(Date.UTC(2026, 11, 1 + stage)) })));
    const result = await getCustomerCareActivity("store-a", "steamfoot", null, 2026, new Date("2026-12-09T02:00:00Z"));
    expect(result.notices.get("a")!.notices.map(n => n.label)).toEqual(["體驗後關懷・最後一次邀請", "體驗後關懷・第一次回訪邀請", "體驗後關懷・體驗後關心"]);
  });
  it("shows only sent automatic notices of the last 30 days and per-type stops, without changing care state", async () => {
    const now = new Date("2026-12-09T02:00:00Z");
    m.trialLogs.mockResolvedValue([{ customerId: "a", stage: 0, sentAt: new Date("2026-12-05T02:00:00Z") }]);
    m.trialStops.mockResolvedValue([{ customerId: "a" }]);
    m.messages.mockResolvedValue([{ customerId: "a", id: "plan-expiry-7-days:w1", templateId: null, sentAt: new Date("2026-12-07T02:00:00Z") }]);
    m.balance.mockResolvedValue([{ customerId: "a", type: "PLAN_USED_UP", sentAt: new Date("2026-12-01T02:00:00Z"), responseAction: "LATER" }]);
    const result = await getCustomerCareActivity("store-a", "steamfoot", null, 2026, now);
    const state = result.notices.get("a")!;
    expect(state.notices.map(n => n.label)).toEqual(["方案到期提醒", "體驗後關懷・體驗後關心", "方案用完通知"]);
    expect(state.notices[2].response).toBe("顧客點選：之後再看看");
    expect(state.stopped).toEqual(["體驗後關懷"]);
    const since = new Date(now.getTime() - 30 * 86_400_000);
    for (const q of [m.trialLogs, m.messages, m.balance]) expect(q.mock.calls[0][0].where).toMatchObject({ storeId: "store-a", customerId: { in: ["a"] }, status: "SENT", sentAt: { gte: since } });
    expect(m.messages.mock.calls[0][0].where.OR).toEqual([{ id: { startsWith: "plan-expiry-" } }]);
    expect(m.courseStops).not.toHaveBeenCalled(); expect(m.templates).not.toHaveBeenCalled();
    // A sent notice is not a contact: the reminder stays pending.
    expect(result.latest.size).toBe(0);
  });
  it("reads course card notices and the course balance stop only for course stores", async () => {
    m.messages.mockResolvedValue([{ customerId: "a", id: "course-low:1", templateId: "course-low-balance:store-a", sentAt: new Date("2026-12-07T02:00:00Z") }]);
    m.courseStops.mockResolvedValue([{ customerId: "a" }]);
    const result = await getCustomerCareActivity("store-a", "course", null, 2026, new Date("2026-12-09T02:00:00Z"));
    expect(result.notices.get("a")).toMatchObject({ notices: [{ label: "課程額度提醒" }], stopped: ["課程額度提醒"] });
    expect(m.messages.mock.calls[0][0].where.OR).toEqual([{ courseCardId: { not: null } }]);
    expect(m.courseStops.mock.calls[0][0].where).toEqual({ storeId: "store-a", customerId: { in: ["a"] }, stoppedAt: { not: null } });
    expect(m.balance).not.toHaveBeenCalled();
  });
  it("reads beauty care notices and plan stops, leaving beauty trial care to the trial log", async () => {
    m.messages.mockResolvedValue([
      { customerId: "a", id: "x", templateId: "beauty-care-kind:store-a:PLAN_EXPIRY:14", sentAt: new Date("2026-12-07T02:00:00Z") },
      { customerId: "a", id: "z", templateId: "beauty-care-kind:store-a:LOW_BALANCE", sentAt: new Date("2026-12-05T02:00:00Z") },
      { customerId: "a", id: "y", templateId: "beauty-care-kind:store-a:TRIAL_CARE:1", sentAt: new Date("2026-12-06T02:00:00Z") },
    ]);
    m.templates.mockResolvedValue([{ id: "beauty-plan-preference:store-a:a", body: "stopped" }]);
    const result = await getCustomerCareActivity("store-a", "beauty", null, 2026, new Date("2026-12-09T02:00:00Z"));
    expect(result.notices.get("a")).toMatchObject({ notices: [{ label: "方案到期提醒" }, { label: "剩餘次數提醒" }], stopped: ["方案提醒"] });
    expect(result.notices.get("a")!.notices).toHaveLength(2);
    expect(m.messages.mock.calls[0][0].where.OR).toEqual([{ templateId: { startsWith: "beauty-care-kind:store-a:" } }]);
    expect(m.templates.mock.calls[0][0].where).toEqual({ storeId: "store-a", id: { in: ["beauty-plan-preference:store-a:a"] } });
  });
});
