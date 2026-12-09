// Isolated acceptance of「取消後未再預約」and the shared care notices on a disposable full-schema PostgreSQL.
// Read-only queries over synthetic data; nothing is sent.
// Run: CUSTOMER_CARE_PG_URL=postgresql://…@127.0.0.1/postgres npx vitest run src/__tests__/customer-care-cancelled.pg.test.ts
import { afterAll, beforeAll, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined }));

const { createOwnPgDatabase } = await import("./helpers/own-pg-database");
const enabled = await createOwnPgDatabase(process.env.CUSTOMER_CARE_PG_URL, "customer_care") || process.env.STORE_AI_WORK_PG_TESTS === "1";
const { prisma } = await import("@/lib/db");
const { getCancelledWithoutRebookCustomers } = await import("@/server/queries/customer-care-cancelled");
const { getCareNotices } = await import("@/server/queries/customer-care-activity");
const { addTaiwanDuration, toLocalDateStr } = await import("@/lib/date-utils");

const today = toLocalDateStr();
const day = (offset: number) => new Date(`${addTaiwanDuration(today, offset, "DAY")}T00:00:00.000Z`);
const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
const owner = { role: "OWNER", storeId: "care-a", staffId: null };

async function seed() {
  await prisma.$executeRawUnsafe(`TRUNCATE "Store" CASCADE`);
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
  for (const id of ["care-a", "care-b"]) await prisma.store.create({ data: { id, slug: id, name: id, industryModule: "STEAMFOOT", plan: "GROWTH" } });
  await prisma.user.create({ data: { id: "owner-u", email: "owner@example.invalid", name: "店長", role: "OWNER" } });
  await prisma.user.create({ data: { id: "cust-u", email: "cust@example.invalid", name: "顧客", role: "CUSTOMER" } });
  const plan = await prisma.servicePlan.create({ data: { storeId: "care-a", name: "十堂", category: "PACKAGE", price: 5000, sessionCount: 10 } });
  let phone = 0;
  const customer = (id: string, storeId = "care-a") => prisma.customer.create({ data: { id, storeId, name: id, phone: `09${String(++phone).padStart(8, "0")}` } });
  const booking = (id: string, customerId: string, data: Record<string, unknown>) => prisma.booking.create({ data: {
    id, customerId, storeId: "care-a", bookingDate: day(-20), slotTime: "14:00", bookingType: "FIRST_TRIAL", bookingStatus: "CANCELLED", ...data } });
  // 1. Trial cancelled 20 days ago by the customer, never visited → listed (customer source).
  await customer("trial-never");
  await booking("b-trial-never", "trial-never", { createdAt: ago(30) });
  await prisma.auditLog.create({ data: { actorUserId: "cust-u", actorRoleSnapshot: "CUSTOMER", storeId: "care-a", module: "STEAM", targetType: "Booking", targetId: "b-trial-never", action: "CANCEL" } });
  // 2. Trial cancelled, then rebooked → not listed.
  await customer("trial-rebooked");
  await booking("b-trial-rebooked", "trial-rebooked", { createdAt: ago(30) });
  await booking("b-trial-rebooked-2", "trial-rebooked", { bookingDate: day(3), bookingStatus: "CONFIRMED", createdAt: ago(10) });
  // 3. Member cancelled with a usable plan → not listed (covered by 好久不見 later).
  await customer("member-plan");
  await booking("b-member-plan-visit", "member-plan", { bookingType: "PACKAGE_SESSION", bookingStatus: "COMPLETED", bookingDate: day(-40), createdAt: ago(45) });
  await booking("b-member-plan", "member-plan", { bookingType: "PACKAGE_SESSION", createdAt: ago(25) });
  await prisma.customerPlanWallet.create({ data: { customerId: "member-plan", storeId: "care-a", planId: plan.id, purchasedPrice: 5000, totalSessions: 10, remainingSessions: 4, startDate: day(-60), status: "ACTIVE" } });
  // 4. Member cancelled by the store, no usable plan → listed (store source).
  await customer("member-noplan");
  await booking("b-member-noplan-visit", "member-noplan", { bookingType: "PACKAGE_SESSION", bookingStatus: "COMPLETED", bookingDate: day(-40), createdAt: ago(45) });
  await booking("b-member-noplan", "member-noplan", { bookingType: "PACKAGE_SESSION", createdAt: ago(25) });
  await prisma.auditLog.create({ data: { actorUserId: "owner-u", actorRoleSnapshot: "OWNER", storeId: "care-a", module: "STEAM", targetType: "Booking", targetId: "b-member-noplan", action: "CANCEL" } });
  // 5. Cancelled only 3 days ago → waits (not listed yet); 6. cancelled 70 days ago → out of window.
  await customer("too-recent"); await booking("b-too-recent", "too-recent", { bookingDate: day(-3), createdAt: ago(10) });
  await customer("too-old"); await booking("b-too-old", "too-old", { bookingDate: day(-70), createdAt: ago(80) });
  // 7. Another store's cancellation → never visible from care-a.
  await customer("other-store", "care-b");
  await prisma.booking.create({ data: { id: "b-other", customerId: "other-store", storeId: "care-b", bookingDate: day(-20), slotTime: "14:00", bookingType: "FIRST_TRIAL", bookingStatus: "CANCELLED" } });
  // 8. Merged customer → excluded.
  await customer("merged-target");
  await prisma.customer.create({ data: { id: "merged", storeId: "care-a", name: "merged", phone: "0999999999", mergedIntoCustomerId: "merged-target" } });
  await booking("b-merged", "merged", { createdAt: ago(30) });

  // Automatic notices for E2: one sent, one skipped, one older than 30 days, and a stop choice.
  await prisma.trialCareLog.create({ data: { storeId: "care-a", customerId: "trial-never", module: "STEAMFOOT", bookingId: "b-trial-never", stage: 1, dueAt: ago(5), status: "SENT", sentAt: ago(5) } });
  await prisma.trialCareLog.create({ data: { storeId: "care-a", customerId: "trial-never", module: "STEAMFOOT", bookingId: "b-trial-never", stage: 2, dueAt: ago(2), status: "SKIPPED", reason: "booked" } });
  await prisma.trialCareLog.create({ data: { storeId: "care-a", customerId: "member-noplan", module: "STEAMFOOT", bookingId: "b-member-noplan", stage: 1, dueAt: ago(40), status: "SENT", sentAt: ago(40) } });
  await prisma.trialCarePreference.create({ data: { storeId: "care-a", customerId: "trial-never", token: "t1", stoppedAt: ago(1) } });
}

beforeAll(async () => { if (enabled) await seed(); });
afterAll(async () => { if (enabled) await prisma.$disconnect(); });

it.skipIf(!enabled)("lists only trials that never visited and members without a usable plan, in the viewed store", async () => {
  const rows = await getCancelledWithoutRebookCustomers(owner, "care-a");
  expect(rows.map(r => [r.customerId, r.kind, r.source]).sort()).toEqual([
    ["member-noplan", "member", "store"],
    ["trial-never", "trial", "customer"],
  ]);
  expect(rows.find(r => r.customerId === "trial-never")).toMatchObject({ bookingDate: toLocalDateStr(day(-20)), slotTime: "14:00", cancelledCount: 1 });
  expect((await getCancelledWithoutRebookCustomers({ role: "OWNER", storeId: "care-b", staffId: null }, "care-b")).map(r => r.customerId)).toEqual(["other-store"]);
});

it.skipIf(!enabled)("shows sent notices of the last 30 days and the stop choice; skipped and older ones stay hidden", async () => {
  const notices = await getCareNotices("care-a", "steamfoot", ["trial-never", "member-noplan"]);
  expect(notices.get("trial-never")).toMatchObject({ notices: [{ label: "體驗後關懷・體驗後關心" }], stopped: ["體驗後關懷"] });
  expect(notices.get("trial-never")!.notices).toHaveLength(1);
  expect(notices.has("member-noplan")).toBe(false);
  expect((await getCareNotices("care-b", "steamfoot", ["trial-never"])).size).toBe(0);
});
