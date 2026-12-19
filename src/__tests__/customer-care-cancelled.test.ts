import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ cancelled: vi.fn(), others: vi.fn(), completed: vi.fn(), wallets: vi.fn(), audits: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {
  booking: { findMany: vi.fn((args: { where: { bookingStatus: unknown } }) => (args.where.bookingStatus === "CANCELLED" ? m.cancelled(args) : m.others(args))), groupBy: m.completed },
  customerPlanWallet: { findMany: m.wallets }, auditLog: { findMany: m.audits },
} }));
vi.mock("@/lib/date-utils", async (orig) => ({ ...(await orig<typeof import("@/lib/date-utils")>()), todayRange: () => ({ start: new Date("2026-12-08T16:00:00Z"), end: new Date("2026-12-09T15:59:59Z"), dateStr: "2026-12-09" }) }));
import { cancelledSource, getCancelledWithoutRebookCustomers, rebookedAfter } from "@/server/queries/customer-care-cancelled";

const owner = { role: "OWNER", storeId: "store-a", staffId: null };
const cancel = (over: Record<string, unknown>) => ({ id: "c1", customerId: "a", storeId: "store-a", bookingType: "FIRST_TRIAL", bookingDate: new Date("2026-11-20T00:00:00Z"), slotTime: "14:00",
  createdAt: new Date("2026-11-10T02:00:00Z"), customerCancelledAt: null, customer: { name: "顧客", phone: "0900", assignedStaff: null }, ...over });
beforeEach(() => {
  vi.clearAllMocks();
  m.cancelled.mockResolvedValue([]); m.others.mockResolvedValue([]); m.completed.mockResolvedValue([]); m.wallets.mockResolvedValue([]); m.audits.mockResolvedValue([]);
});

describe("cancelled without rebooking (steamfoot, read-only)", () => {
  it("looks back 60 days to 7 days ago, in the viewed store only, excluding merged and suspended customers", async () => {
    await getCancelledWithoutRebookCustomers(owner, "store-a");
    expect(m.cancelled.mock.calls[0][0].where).toEqual({ storeId: "store-a", bookingStatus: "CANCELLED",
      bookingDate: { gte: new Date("2026-10-10T00:00:00.000Z"), lte: new Date("2026-12-02T00:00:00.000Z") },
      customer: { mergedIntoCustomerId: null, NOT: { user: { is: { status: "SUSPENDED" } } } } });
    expect(m.others).not.toHaveBeenCalled();
  });
  it("lists a cancelled trial that never visited, with the recorded source only", async () => {
    m.cancelled.mockResolvedValue([cancel({})]);
    m.audits.mockResolvedValue([{ targetId: "c1", actorRoleSnapshot: null, actor: { role: "CUSTOMER" } }]);
    const rows = await getCancelledWithoutRebookCustomers(owner, "store-a");
    expect(rows).toEqual([{ customerId: "a", customerName: "顧客", phone: "0900", assignedStaffName: null, kind: "trial", bookingDate: "2026-11-20", slotTime: "14:00", source: "customer", cancelledCount: 1 }]);
    for (const q of [m.others, m.wallets]) expect(q.mock.calls[0][0].where).toMatchObject({ storeId: "store-a", customerId: { in: ["a"] } });
  });
  it("excludes customers who rebooked or came back after the cancellation", async () => {
    m.cancelled.mockResolvedValue([cancel({})]);
    m.others.mockResolvedValue([{ customerId: "a", bookingDate: new Date("2026-12-20T00:00:00Z"), createdAt: new Date("2026-12-01T02:00:00Z"), bookingStatus: "PENDING" }]);
    expect(await getCancelledWithoutRebookCustomers(owner, "store-a")).toEqual([]);
  });
  it("excludes members who still have a usable plan; lists members without one", async () => {
    m.cancelled.mockResolvedValue([cancel({ bookingType: "PACKAGE_SESSION" }), cancel({ id: "c2", customerId: "b", bookingType: "PACKAGE_SESSION" })]);
    m.completed.mockResolvedValue([{ customerId: "a", _count: { _all: 3 } }, { customerId: "b", _count: { _all: 5 } }]);
    m.wallets.mockResolvedValue([{ customerId: "a" }]);
    const rows = await getCancelledWithoutRebookCustomers(owner, "store-a");
    expect(rows.map(r => [r.customerId, r.kind, r.source])).toEqual([["b", "member", "unknown"]]);
  });
  it("judges a trial that already visited by the member rule, and lists each customer once with the cancellation count", async () => {
    m.cancelled.mockResolvedValue([cancel({}), cancel({ id: "c0", bookingDate: new Date("2026-11-01T00:00:00Z") })]);
    m.completed.mockResolvedValue([{ customerId: "a", _count: { _all: 1 } }]);
    const rows = await getCancelledWithoutRebookCustomers(owner, "store-a");
    expect(rows).toMatchObject([{ kind: "member", bookingDate: "2026-11-20", cancelledCount: 2 }]);
  });
  it("only an older cancellation is ignored once the latest one is resolved", async () => {
    m.cancelled.mockResolvedValue([cancel({}), cancel({ id: "c0", bookingDate: new Date("2026-11-01T00:00:00Z"), createdAt: new Date("2026-10-20T02:00:00Z") })]);
    m.others.mockResolvedValue([{ customerId: "a", bookingDate: new Date("2026-11-25T00:00:00Z"), createdAt: new Date("2026-11-21T02:00:00Z"), bookingStatus: "COMPLETED" }]);
    expect(await getCancelledWithoutRebookCustomers(owner, "store-a")).toEqual([]);
  });
});

describe("helpers", () => {
  it("counts only non-cancelled bookings made later or on/after the original date", () => {
    const c = { bookingDate: new Date("2026-11-20T00:00:00Z"), createdAt: new Date("2026-11-10T02:00:00Z") };
    const b = (status: string, date: string, created: string) => ({ customerId: "a", bookingStatus: status, bookingDate: new Date(`${date}T00:00:00Z`), createdAt: new Date(created) });
    expect(rebookedAfter(c, [b("CANCELLED", "2026-11-25", "2026-11-21T00:00:00Z")])).toBe(false);
    expect(rebookedAfter(c, [b("COMPLETED", "2026-11-01", "2026-10-01T00:00:00Z")])).toBe(false);
    expect(rebookedAfter(c, [b("COMPLETED", "2026-11-20", "2026-10-01T00:00:00Z")])).toBe(true);
    expect(rebookedAfter(c, [b("NO_SHOW", "2026-11-05", "2026-11-11T00:00:00Z")])).toBe(true);
  });
  it("never guesses a source", () => {
    expect(cancelledSource({ customerCancelledAt: new Date() }, [])).toBe("customer");
    expect(cancelledSource({ customerCancelledAt: null }, ["CUSTOMER"])).toBe("customer");
    expect(cancelledSource({ customerCancelledAt: null }, ["OWNER"])).toBe("store");
    expect(cancelledSource({ customerCancelledAt: null }, [null])).toBe("unknown");
    expect(cancelledSource({ customerCancelledAt: null }, [])).toBe("unknown");
  });
});
