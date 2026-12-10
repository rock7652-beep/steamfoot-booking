// E4 個人化回流預警：曾有套票、目前沒有有效方案的熟客，在真實 PostgreSQL 上的邊界驗收。
// 純讀查詢、合成資料；不發送任何通知。
// Run: CUSTOMER_CARE_PG_URL=postgresql://…@127.0.0.1/postgres npx vitest run src/__tests__/customer-care-return.pg.test.ts
import { afterAll, beforeAll, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined }));

const { createOwnPgDatabase } = await import("./helpers/own-pg-database");
const enabled = await createOwnPgDatabase(process.env.CUSTOMER_CARE_PG_URL, "customer_return") || process.env.STORE_AI_WORK_PG_TESTS === "1";
const { prisma } = await import("@/lib/db");
const { getCustomerCareOverview, getCustomerCareSummary } = await import("@/server/queries/customer-care");
const { getStoreCarePendingSummary } = await import("@/server/queries/customer-care-summary");
const { addTaiwanDuration, toLocalDateStr } = await import("@/lib/date-utils");

const today = toLocalDateStr();
const day = (offset: number) => new Date(`${addTaiwanDuration(today, offset, "DAY")}T00:00:00.000Z`);
const owner = { role: "OWNER", storeId: "ret-a", staffId: null };

let seq = 0;
async function seed() {
  await prisma.$executeRawUnsafe(`TRUNCATE "Store" CASCADE`);
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
  for (const id of ["ret-a", "ret-b"]) await prisma.store.create({ data: { id, slug: id, name: id, industryModule: "STEAMFOOT", plan: "GROWTH" } });
  await prisma.user.create({ data: { id: "owner-u", email: "owner@example.invalid", name: "店長", role: "OWNER" } });
  const plans: Record<string, string> = {};
  for (const storeId of ["ret-a", "ret-b"]) {
    plans[`${storeId}:PACKAGE`] = (await prisma.servicePlan.create({ data: { storeId, name: "十堂", category: "PACKAGE", price: 5000, sessionCount: 10 } })).id;
    plans[`${storeId}:SINGLE`] = (await prisma.servicePlan.create({ data: { storeId, name: "單次", category: "SINGLE", price: 600, sessionCount: 1 } })).id;
  }
  const customer = async (id: string, opts: {
    visitsAgo: number[]; storeId?: string;
    wallet?: { status: "ACTIVE" | "USED_UP" | "EXPIRED" | "CANCELLED"; remaining: number; expiryAgo?: number; category?: "PACKAGE" | "SINGLE" };
    mergedInto?: string;
  }) => {
    const storeId = opts.storeId ?? "ret-a";
    await prisma.customer.create({ data: { id, storeId, name: id, phone: `09${String(++seq).padStart(8, "0")}`, mergedIntoCustomerId: opts.mergedInto ?? null } });
    for (const [i, ago] of opts.visitsAgo.entries()) {
      await prisma.booking.create({ data: { id: `${id}-v${i}`, customerId: id, storeId, bookingDate: day(-ago), slotTime: "14:00", bookingType: "PACKAGE_SESSION", bookingStatus: "COMPLETED" } });
    }
    if (opts.wallet) {
      const w = opts.wallet;
      await prisma.customerPlanWallet.create({ data: {
        customerId: id, storeId, planId: plans[`${storeId}:${w.category ?? "PACKAGE"}`], purchasedPrice: 5000, totalSessions: 10,
        remainingSessions: w.remaining, startDate: day(-200), expiryDate: w.expiryAgo == null ? null : day(-w.expiryAgo), status: w.status,
      } });
    }
  };
  const weekly = (last: number, n = 5) => Array.from({ length: n }, (_, i) => last + i * 7);
  const usedUp = { status: "USED_UP" as const, remaining: 0 };

  // Listed (no usable plan, regular, overdue by their own cycle):
  await customer("usedup-weekly", { visitsAgo: weekly(20), wallet: usedUp });                                         // weekly, 20 days > 14
  await customer("expired-10day", { visitsAgo: [25, 35, 45, 55], wallet: { status: "ACTIVE", remaining: 3, expiryAgo: 30 } }); // 10-day, 25 > 20
  await customer("irregular-35", { visitsAgo: [35, 38, 78, 83, 85], wallet: usedUp });                              // irregular, 35 > 30
  await customer("booked-ahead", { visitsAgo: weekly(20), wallet: usedUp });                                         // listed, but has a future booking
  await customer("deferred", { visitsAgo: weekly(20), wallet: usedUp });                                             // listed, follow-up deferred
  // Not listed:
  await customer("usedup-recent", { visitsAgo: weekly(10), wallet: usedUp });                                        // 10 days ≤ 14
  await customer("irregular-25", { visitsAgo: [25, 28, 68, 73, 75], wallet: usedUp });                              // irregular, 25 ≤ 30
  await customer("new-two-visits", { visitsAgo: [40, 47], wallet: usedUp });                                         // new customer
  await customer("too-long-ago", { visitsAgo: weekly(100), wallet: usedUp });                                        // beyond 90 days
  await customer("single-only", { visitsAgo: weekly(40), wallet: { status: "USED_UP", remaining: 0, category: "SINGLE" } }); // never had a package
  await customer("no-wallet", { visitsAgo: weekly(40) });                                                            // walk-in only
  await customer("cancelled-pkg", { visitsAgo: weekly(40), wallet: { status: "CANCELLED", remaining: 10 } });       // refunded package
  await customer("active-weekly-20", { visitsAgo: weekly(20), wallet: { status: "ACTIVE", remaining: 5 } });        // active plan keeps 30 days
  await customer("other-store", { storeId: "ret-b", visitsAgo: weekly(20), wallet: usedUp });                        // other store
  await customer("merged-target", { visitsAgo: [] });
  await customer("merged", { visitsAgo: weekly(20), wallet: usedUp, mergedInto: "merged-target" });                 // merged
  // Active-plan customer over 30 days: existing rule unchanged.
  await customer("active-35", { visitsAgo: weekly(35), wallet: { status: "ACTIVE", remaining: 5 } });

  await prisma.booking.create({ data: { id: "booked-ahead-next", customerId: "booked-ahead", storeId: "ret-a", bookingDate: day(3), slotTime: "15:00", bookingType: "SINGLE", bookingStatus: "CONFIRMED" } });
  await prisma.customerFollowUp.create({ data: { customerId: "deferred", storeId: "ret-a", createdByUserId: "owner-u", result: "NO_ANSWER", careReason: "inactive", nextFollowUpDate: day(5) } });
}

beforeAll(async () => { if (enabled) await seed(); });
afterAll(async () => { if (enabled) await prisma.$disconnect(); });

it.skipIf(!enabled)("lists regulars without a usable plan by their own cycle; active plans keep 30 days", async () => {
  const { inactiveCustomers } = await getCustomerCareOverview(owner, "ret-a");
  const rows = Object.fromEntries(inactiveCustomers.map((r) => [r.customerId, r]));
  expect(Object.keys(rows).sort()).toEqual(["active-35", "booked-ahead", "deferred", "expired-10day", "irregular-35", "usedup-weekly"]);
  expect(rows["usedup-weekly"]).toMatchObject({ planState: "usedUp", usualGapDays: 7, cycleStable: true, alertAfterDays: 14, daysSinceLastVisit: 20, validPackageSessions: 0 });
  expect(rows["expired-10day"]).toMatchObject({ planState: "expired", usualGapDays: 10, cycleStable: true, alertAfterDays: 20 });
  expect(rows["irregular-35"]).toMatchObject({ planState: "usedUp", cycleStable: false, alertAfterDays: 30 });
  expect(rows["active-35"]).toMatchObject({ planState: "active", alertAfterDays: 30, validPackageSessions: 5 });
});

it.skipIf(!enabled)("home summary, page and daily report share one count; future bookings and deferrals are handled", async () => {
  const overview = await getCustomerCareOverview(owner, "ret-a");
  const summary = await getCustomerCareSummary(owner, "ret-a");
  expect(summary.inactiveCustomers).toBe(overview.inactiveCustomers.length);
  const report = await getStoreCarePendingSummary("ret-a", "steamfoot");
  // booked-ahead (已預約) and deferred (再追蹤) are listed but not pending.
  expect(report?.reasons.find((r) => r.title === "好久不見")?.count).toBe(4);
});

it.skipIf(!enabled)("store isolation: the other store only sees its own customer", async () => {
  const other = await getCustomerCareOverview({ role: "OWNER", storeId: "ret-b", staffId: null }, "ret-b");
  expect(other.inactiveCustomers.map((r) => r.customerId)).toEqual(["other-store"]);
});
