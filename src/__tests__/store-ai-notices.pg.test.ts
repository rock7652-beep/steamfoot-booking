// Isolated acceptance on a disposable PostgreSQL with the full schema (prisma db push):
// a request the AI hands to the manager appears in the steamfoot reminder center with the
// customer and request summary, opens its booking, and closes when the customer changes it.
import { afterAll, beforeAll, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined, updateTag: () => undefined }));
vi.mock("@/lib/permissions", () => ({
  requirePermission: vi.fn(async () => ({ id: "owner-u", name: "店長", role: "OWNER", storeId: "ai-notice-store", staffId: "staff-1" })),
  requireWritablePermission: vi.fn(async () => ({ id: "owner-u", name: "店長", role: "OWNER", storeId: "ai-notice-store", staffId: "staff-1" })),
  checkPermission: vi.fn(async () => true),
}));
vi.mock("@/lib/store", () => ({ getActiveStoreForRead: vi.fn(async () => "ai-notice-store"), resolveWriteStoreId: vi.fn(async () => "ai-notice-store") }));
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: vi.fn(async () => "steamfoot") }));

const enabled = process.env.STORE_AI_WORK_PG_TESTS === "1";
const { prisma } = await import("@/lib/db");
const { installDigitalManagerNoticeTable } = await import("./helpers/digital-manager-notice-test-table");
const { askStoreManager, closeStoreManagerRequests } = await import("@/server/services/store-ai-customer-tools");
const { loadSteamfootStoreNotices } = await import("@/server/actions/steamfoot-store-notices");
const { parseTaiwanDateToDbDate, addTaiwanDuration, toLocalDateStr } = await import("@/lib/date-utils");

const STORE = "ai-notice-store";
beforeAll(async () => { if (enabled) { await prisma.$connect(); await installDigitalManagerNoticeTable(prisma); } });
afterAll(async () => { if (enabled) await prisma.$disconnect(); });

it.skipIf(!enabled)("a manager request shows the customer and request, opens its booking, and closes when the customer changes it (Codex P2)", async () => {
  await prisma.$executeRawUnsafe(`TRUNCATE "Store" CASCADE`);
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
  await prisma.$executeRawUnsafe(`TRUNCATE "DigitalManagerNotice"`);
  await prisma.store.create({ data: { id: STORE, slug: STORE, name: "通知驗收店", industryModule: "STEAMFOOT", plan: "GROWTH" } });
  await prisma.user.create({ data: { id: "cust-u", email: "cust@example.invalid", name: "王小明", role: "CUSTOMER" } });
  await prisma.customer.create({ data: { id: "cust", storeId: STORE, name: "王小明", phone: "0912345678", userId: "cust-u" } });
  await prisma.booking.create({ data: { id: "bk", customerId: "cust", storeId: STORE,
    bookingDate: parseTaiwanDateToDbDate(addTaiwanDuration(toLocalDateStr(), 2, "DAY")), slotTime: "15:00", people: 2 } });
  const notify = vi.fn(async () => { throw new Error("LINE down"); }); // the LINE notice fails: the back office still has it
  expect(await askStoreManager({ storeId: STORE, storeSlug: STORE, eventKey: "ai-request:bk:1", bookingId: "bk", customerName: "王小明",
    bookingDate: "2026-12-01", slotTime: "15:00", reason: "顧客需求（2 位）：一位改到 19:30", outcome: "AI 未變更預約，請店長確認後回覆顧客",
    actorUserId: "cust-u", notify: notify as never })).toBe(false);
  await new Promise((resolve) => setTimeout(resolve, 1000)); // allow for runner/database clock skew

  const read = await loadSteamfootStoreNotices({ storeId: STORE, handled: false });
  expect(read.success).toBe(true);
  const item = read.success ? read.items.find((n) => n.kind === "SUPPORT") : undefined;
  expect(item).toMatchObject({ kind: "SUPPORT", targetId: "bk" }); // opens the booking, not the support-case list
  expect(item!.customerName).toContain("王小明｜顧客需求（2 位）：一位改到 19:30");

  await closeStoreManagerRequests(STORE, "bk");
  const after = await loadSteamfootStoreNotices({ storeId: STORE, handled: false });
  expect(after.success && after.items.some((n) => n.kind === "SUPPORT")).toBe(false);

  // The same request again after it closed is a new pending item; a retry while it is pending is not (Codex P2).
  const sent = vi.fn(async () => ({ status: "sent" as const, sentCount: 1, failedCount: 0 }));
  const ask = () => askStoreManager({ storeId: STORE, storeSlug: STORE, eventKey: "ai-request:bk:1", bookingId: "bk", customerName: "王小明",
    bookingDate: "2026-12-01", slotTime: "15:00", reason: "顧客需求（2 位）：一位改到 19:30", outcome: "AI 未變更預約", actorUserId: "cust-u", notify: sent as never });
  await ask(); await ask();
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const again = await loadSteamfootStoreNotices({ storeId: STORE, handled: false });
  expect(again.success && again.items.filter((n) => n.kind === "SUPPORT")).toHaveLength(1);
  expect(again.success && again.items.find((n) => n.kind === "SUPPORT")!.customerName).toContain("王小明｜顧客需求");
  expect((sent.mock.calls as unknown as [{ eventKey: string }][]).map(([e]) => e.eventKey)).toEqual(["ai-request:bk:1:r2", "ai-request:bk:1:r2"]);
});

it.skipIf(!enabled)("a member without a login account still gets an actionable item, without inventing an audit actor (Codex P2)", async () => {
  await prisma.$executeRawUnsafe(`TRUNCATE "DigitalManagerNotice"`);
  const sent = vi.fn(async () => ({ status: "sent" as const, sentCount: 1, failedCount: 0 }));
  await askStoreManager({ storeId: STORE, storeSlug: STORE, eventKey: "ai-late:bk:15", bookingId: "bk", customerName: "王小明",
    bookingDate: "2026-12-01", slotTime: "15:00", reason: "顧客告知約晚到 15 分鐘", outcome: "AI 未變更預約", actorUserId: null, notify: sent as never });
  // The reader shows items published up to its own clock; allow for clock skew between the runner and the database.
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const read = await loadSteamfootStoreNotices({ storeId: STORE, handled: false });
  const item = read.success ? read.items.find((n) => n.kind === "SUPPORT") : undefined;
  const rows = await prisma.$queryRawUnsafe(`SELECT "eventKey","eventType","targetId","publishedAt",now() AS "dbNow" FROM "DigitalManagerNotice"`);
  expect(item, JSON.stringify({ read, rows, jsNow: new Date() })).toMatchObject({ targetId: "bk" });
  expect(item!.customerName).toBe("王小明｜顧客告知約晚到 15 分鐘，請門市安排");
  expect(await prisma.auditLog.count({ where: { action: "AUTO_AI_MANAGER_REQUEST", targetId: "bk", afterJson: { path: ["eventKey"], equals: "ai-late:bk:15" } } })).toBe(0);
});
