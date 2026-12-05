// P3-1 shared reminder center (提醒中心) on a disposable full-schema PostgreSQL: one customer-request mechanism for
// steamfoot, course and Beauty. Each module keeps its own access check, client, transaction and notice table.
// Run: STORE_AI_WORK_PG_TESTS=1 DATABASE_URL=... npx vitest run --no-file-parallelism src/__tests__/store-notice-center.pg.test.ts
// (also with DATABASE_URL ...?connection_limit=1: module lookups happen before each transaction).
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

const current = vi.hoisted(() => ({ store: "req-s" }));
const owner = { id: "owner-u", role: "OWNER", staffId: "staff-1", name: "店長" };

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock("@/server/services/store-receivable-notices", () => ({ readReceivableNoticeState: async () => new Map() }));
// Steamfoot access (same store as the signed-in owner).
vi.mock("@/lib/permissions", async (load) => ({ ...(await load<typeof import("@/lib/permissions")>()),
  requirePermission: async () => ({ ...owner, storeId: current.store }), requireWritablePermission: async () => ({ ...owner, storeId: current.store }),
  checkPermission: async () => true }));
vi.mock("@/lib/store", async (load) => ({ ...(await load<typeof import("@/lib/store")>()),
  getActiveStoreForRead: async () => current.store, resolveWriteStoreId: async () => current.store }));
// Course access and transaction (the course client is the same database here).
vi.mock("@/lib/course-db", async () => ({ coursePrisma: (await import("@/lib/db")).prisma }));
vi.mock("@/server/services/course-access", async () => {
  const { prisma } = await import("@/lib/db");
  const access = async () => ({ storeId: current.store, user: owner, isChildStoreView: false });
  return { courseManagerRead: access, courseManager: access, courseTransaction: (_s: string, work: (tx: unknown) => unknown) => prisma.$transaction(work as never) };
});
// Beauty access and transaction (legacy mode: the Beauty client uses the same database; its own audit table is not under test).
const beautyAudit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/beauty-db", async () => ({ beautyPrisma: (await import("@/lib/db")).prisma }));
vi.mock("@/server/beauty/access", async () => {
  const { prisma } = await import("@/lib/db");
  return { beautyManager: async () => ({ storeId: current.store, userId: owner.id, name: owner.name }),
    beautyTransaction: (_a: unknown, work: (tx: unknown) => unknown) => prisma.$transaction(work as never), audit: beautyAudit };
});
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => owner }));
vi.mock("@/lib/feature-gate", async (load) => ({ ...(await load<typeof import("@/lib/feature-gate")>()), hasStoreFeature: async () => true }));
vi.mock("@/lib/store-view-context-server", () => ({ resolveStoreViewContextFromCookie: async () => null }));
vi.mock("@/lib/store-read-only", () => ({ isReadOnlyStoreTarget: () => false }));

const enabled = process.env.STORE_AI_WORK_PG_TESTS === "1";
const { prisma } = await import("@/lib/db");
const { installDigitalManagerNoticeTable } = await import("./helpers/digital-manager-notice-test-table");
const { relayCustomerRequest } = await import("@/server/services/store-customer-requests");
const steam = await import("@/server/actions/steamfoot-store-notices");
const course = await import("@/server/actions/course-digital-manager-notices");
const beauty = await import("@/server/actions/beauty-store-notices");
import type { StoreNoticeItem, StoreNoticeLoadResult, StoreNoticeRequestStatusResult } from "@/lib/store-notices";

type Loader = (input: unknown) => Promise<StoreNoticeLoadResult>;
const MODULES: Array<{ store: string; industry: "STEAMFOOT" | "COURSE" | "BEAUTY"; audit: string; load: Loader;
  setStatus: (input: unknown) => Promise<StoreNoticeRequestStatusResult>;
  mark: (input: { storeId: string; id: string; handled: boolean; revision: number }) => Promise<{ success: boolean }>;
  markAll: (input: unknown) => Promise<{ success: boolean }> }> = [
  { store: "req-s", industry: "STEAMFOOT", audit: "STEAM", load: steam.loadSteamfootStoreNotices, setStatus: steam.setSteamfootCustomerRequestStatus,
    mark: steam.markSteamfootStoreNotice, markAll: steam.markAllSteamfootStoreNotices },
  // The course bell marks digital notices by their bare id.
  { store: "req-c", industry: "COURSE", audit: "FITNESS", load: course.loadCombinedCourseStoreNotices, setStatus: course.setCourseCustomerRequestStatus,
    mark: (i) => course.markCourseDigitalManagerNotice({ ...i, id: i.id.slice(8) }), markAll: course.markAllCourseStoreNotices },
  { store: "req-b", industry: "BEAUTY", audit: "SHARED", load: beauty.loadBeautyStoreNotices, setStatus: beauty.setBeautyCustomerRequestStatus,
    mark: beauty.markBeautyStoreNotice, markAll: beauty.markAllBeautyStoreNotices },
];
const notify = vi.fn(async () => ({ status: "sent" as const, sentCount: 1, failedCount: 0 }));
const requester = (n: number) => n.toString(16).padStart(64, "a");

async function seed() {
  await prisma.$executeRawUnsafe(`TRUNCATE "Store" CASCADE`);
  await prisma.$executeRawUnsafe(`TRUNCATE "DigitalManagerNotice"`);
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
  await prisma.$executeRawUnsafe(`TRUNCATE "AuditLog"`);
  await prisma.$executeRawUnsafe(`TRUNCATE "OperationAuditOutbox"`);
  await prisma.user.create({ data: { id: owner.id, email: "owner@example.invalid", name: owner.name, role: "OWNER" } });
  await prisma.user.create({ data: { id: "cust-u", email: "cust@example.invalid", name: "王小明", role: "CUSTOMER" } });
  for (const m of MODULES) {
    await prisma.store.create({ data: { id: m.store, slug: m.store, name: m.store, industryModule: m.industry, plan: "GROWTH" } });
    await prisma.customer.create({ data: { id: `cust-${m.store}`, storeId: m.store, name: "王小明", phone: `09000000${m.store.slice(-1) === "s" ? 1 : m.store.slice(-1) === "c" ? 2 : 3}` } });
  }
  await prisma.staff.create({ data: { id: owner.staffId, userId: owner.id, storeId: "req-s", displayName: owner.name, isOwner: true } });
  // A sports course store: its records are 運動教室.
  await prisma.storeFeatureEntitlement.create({ data: { storeId: "req-c", featureKey: "business.fitness", status: "ENABLED" } });
}
const relay = (store: string, n: number, summary: string, member = false) => relayCustomerRequest({ storeId: store, storeSlug: store, requesterKey: requester(n),
  member: member ? { customerId: `cust-${store}`, userId: "cust-u", name: "王小明" } : null, category: "OTHER", summary,
  preferredDate: null, people: null, updatesRequestId: null, notify: notify as never });
async function latest(m: (typeof MODULES)[number]) {
  current.store = m.store;
  const r = await m.load({ storeId: m.store, handled: false });
  if (!r.success) throw Error(r.error);
  return r;
}

beforeAll(async () => { if (enabled) { await prisma.$connect(); await installDigitalManagerNoticeTable(prisma); } });
afterAll(async () => { if (enabled) await prisma.$disconnect(); });
beforeEach(async () => { if (enabled) { await seed(); notify.mockClear(); beautyAudit.mockClear(); } });

it.skipIf(!enabled).each(MODULES)("$industry: the same request lifecycle in the reminder center (pinned, status, history, read state)", async (m) => {
  expect(await relay(m.store, 1, "想報名活動")).toMatchObject({ requestRecorded: true });
  await relay(m.store === "req-s" ? "req-c" : "req-s", 2, "他店需求");
  // 最新消息: pinned, counted on the badge, never in the paged list; other stores' requests never appear.
  let r = await latest(m);
  expect(r.requests).toHaveLength(1);
  expect(r.requestCount).toBe(1);
  expect(r.count).toBe(1);
  expect(r.items.some((n) => n.kind === "REQUEST")).toBe(false);
  const [item] = r.requests as StoreNoticeItem[];
  expect(item).toMatchObject({ kind: "REQUEST", requestStatus: "PENDING" });
  expect(item.customerName).toContain("想報名活動");
  const summary = await m.load({ storeId: m.store, handled: false, summaryOnly: true });
  expect(summary).toMatchObject({ success: true, count: 1, items: [] });

  // Read state only: reading never completes a request; the item stays pinned.
  expect(await m.mark({ storeId: m.store, id: item.id, handled: true, revision: item.revision })).toMatchObject({ success: true });
  r = await latest(m);
  expect(r.requests?.[0]).toMatchObject({ id: item.id, requestStatus: "PENDING" });
  expect(r.requests?.[0].handledAt).not.toBeNull();

  // 開始處理 → 已處理, from the module's own action; the operation record names the store's actual module.
  const working = await m.setStatus({ storeId: m.store, id: item.id, status: "IN_PROGRESS", revision: item.requestRevision });
  expect(working).toMatchObject({ success: true, data: { requestStatus: "IN_PROGRESS" } });
  const stale = await m.setStatus({ storeId: m.store, id: item.id, status: "DONE", revision: item.requestRevision });
  expect(stale).toMatchObject({ success: false });
  expect(await m.setStatus({ storeId: m.store, id: item.id, status: "DONE", revision: (working as { data: { requestRevision: number } }).data.requestRevision }))
    .toMatchObject({ success: true, data: { requestStatus: "DONE" } });
  const audits = await prisma.auditLog.findMany({ where: { storeId: m.store, targetType: "StoreCustomerRequest" }, select: { module: true, action: true } });
  expect(audits).toHaveLength(2);
  expect(audits.every((a) => a.module === m.audit && a.action === "SET_CUSTOMER_REQUEST_STATUS")).toBe(true);

  // Closed: gone from 最新消息 and the badge, listed in 歷史訊息.
  r = await latest(m);
  expect(r.requests).toEqual([]);
  expect(r.count).toBe(0);
  const history = await m.load({ storeId: m.store, handled: true });
  if (!history.success) throw Error(history.error);
  expect(history.items.filter((n) => n.kind === "REQUEST")).toEqual([expect.objectContaining({ id: item.id, requestStatus: "DONE" })]);
  // No raw event reference leaves the server.
  expect(JSON.stringify(history)).not.toContain("eventKey");
  expect(JSON.stringify(history)).not.toContain("customer-request:");
});

it.skipIf(!enabled).each(MODULES)("$industry: 全部標為已讀 reaches open request items too, and other stores are untouched", async (m) => {
  await relay(m.store, 3, "想改時間");
  await relay("req-s" === m.store ? "req-b" : "req-s", 4, "他店需求");
  current.store = m.store;
  expect(await m.markAll({ storeId: m.store })).toMatchObject({ success: true });
  const r = await latest(m);
  expect(r.requests).toHaveLength(1);
  expect(r.requests?.[0].handledAt).not.toBeNull();
  const unread = await prisma.$queryRawUnsafe<{ storeId: string }[]>(`SELECT "storeId" FROM "DigitalManagerNotice" WHERE "readAt" IS NULL`);
  expect(unread.map((n) => n.storeId)).toEqual([m.store === "req-s" ? "req-b" : "req-s"]);
});

it.skipIf(!enabled)("a module's actions never reach another store's request", async () => {
  await relay("req-s", 5, "蒸足店需求");
  const [{ id }] = await prisma.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM "DigitalManagerNotice" WHERE "storeId"='req-s'`);
  const [{ revision }] = await prisma.storeCustomerRequest.findMany({ where: { storeId: "req-s" }, select: { revision: true } });
  current.store = "req-b";
  expect(await beauty.setBeautyCustomerRequestStatus({ storeId: "req-b", id: `digital:${id}`, status: "DONE", revision })).toMatchObject({ success: false });
  expect(await beauty.markBeautyStoreNotice({ storeId: "req-b", id: `digital:${id}`, handled: true, revision: 0 })).toMatchObject({ success: false });
  current.store = "req-c";
  expect(await course.setCourseCustomerRequestStatus({ storeId: "req-c", id: `digital:${id}`, status: "DONE", revision })).toMatchObject({ success: false });
  expect((await prisma.storeCustomerRequest.findFirstOrThrow({ where: { storeId: "req-s" } })).status).toBe("PENDING");
});

it.skipIf(!enabled)("a member's relayed request is recorded under the store's actual module (no longer always 蒸足)", async () => {
  for (const m of MODULES) await relay(m.store, 10, "會員需求", true);
  const audits = await prisma.auditLog.findMany({ where: { action: "AUTO_AI_CUSTOMER_REQUEST" }, select: { storeId: true, module: true } });
  expect(Object.fromEntries(audits.map((a) => [a.storeId, a.module]))).toEqual({ "req-s": "STEAM", "req-c": "FITNESS", "req-b": "SHARED" });
});
