import { createHash, randomBytes } from "node:crypto";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { addTaiwanDuration, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { runAsVerifiedChannelCustomer } from "@/lib/verified-channel-customer";
import { createOwnPgDatabase } from "./helpers/own-pg-database";
import { installCourseTables } from "./helpers/course-test-tables";
import { installBeautyTables } from "./helpers/beauty-test-tables";

const login = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ auth: login }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

describe.runIf(!!process.env.SHARED_QUERY_PG_URL)("private shared member queries", () => {
  let db: typeof import("@/lib/db").prisma;
  let GET: typeof import("@/app/api/v1/member/route").GET;
  const day = parseTaiwanDateToDbDate(addTaiwanDuration(toLocalDateStr(), 2, "DAY"));
  const stores = ["a", "b", "fitness", "music", "beauty"];
  const keys = new Map(stores.map(id => [id, randomBytes(32).toString("base64url")]));
  const grants = JSON.stringify(stores.map(storeId => ({
    storeId, sha256: createHash("sha256").update(keys.get(storeId)!).digest("hex"),
  })));
  const read = (view: string, store = "a") => GET(new Request("https://test.invalid/api/v1/member?view=" + view,
    { headers: { authorization: "Bearer " + keys.get(store), "x-customer-id": "other", "x-store-slug": "b" } }));
  const as = (id: string, fn: () => Promise<Response>, storeId = id) => runAsVerifiedChannelCustomer({
    userId: id, customerId: id, name: "PRIVATE", storeId, storeSlug: storeId,
  }, fn);
  beforeAll(async () => {
    if (!await createOwnPgDatabase(process.env.SHARED_QUERY_PG_URL, "memberquery")) throw Error("Local database required");
    vi.stubEnv("BEAUTY_MODULE_ENABLED", "1");
    vi.stubEnv("STEAMFOOT_MEMBER_QUERY_GRANTS", grants);
    db = (await import("@/lib/db")).prisma;
    GET = (await import("@/app/api/v1/member/route")).GET;
    await installCourseTables(db);
    await installBeautyTables(db);
    for (const id of stores) {
      const industryModule = id === "beauty" ? "BEAUTY" : id.length > 1 ? "COURSE" : "STEAMFOOT";
      await db.store.create({ data: { id, slug: id, name: id, industryModule, plan: "GROWTH" } });
      for (const featureKey of ["ai_butler", "member_portal", ...(industryModule === "COURSE" ? ["business." + id] : [])])
        await db.storeFeatureEntitlement.create({ data: { storeId: id, featureKey, status: "ENABLED" } });
      await db.storeAiButlerSetting.create({ data: { storeId: id, enabled: true, knowledge: {},
        serviceHours: { mode: "ALWAYS", custom: [] }, capabilities: { own_bookings: true, own_entitlements: true } } });
    }
    for (const [i,id] of [...stores,"other","revoked","disabled"].entries()) {
      const storeId = stores.includes(id) ? id : "a";
      await db.user.create({ data: { id, name: "PRIVATE", status: id === "disabled" ? "SUSPENDED" : "ACTIVE" } });
      await db.customer.create({ data: { id, storeId, userId: id === "revoked" ? null : id, name: "PRIVATE", phone: "090000000" + i } });
      if (storeId !== "a") continue;
      await db.booking.create({ data: { storeId, customerId: id, bookingDate: day, slotTime: "1" + i + ":00", people: 1 } });
      await db.servicePlan.create({ data: { id, storeId, category: "PACKAGE", name: id === "a" ? "套票" : "PRIVATE" + id, price: 50, sessionCount: 8 } });
      await db.customerPlanWallet.create({ data: { storeId, customerId: id, planId: id, purchasedPrice: 50, totalSessions: 8,
        remainingSessions: 3, startDate: parseTaiwanDateToDbDate(toLocalDateStr()) } });
    }
  }, 90000);
  afterAll(async () => {
    await db?.$disconnect();
    vi.unstubAllEnvs();
  });

  it("rejects anonymous, wrong key, extra fields and other stores", async () => {
    expect((await read("identity")).status).toBe(403);
    expect((await read("plans","unknown")).status).toBe(401);
    expect((await as("a", () => read("plans&customerId=other"))).status).toBe(400);
    expect((await as("a", () => read("plans","b"))).status).toBe(403);
  });
  it("checks authenticated sessions against the current membership", async () => {
    for (const [role, customerId, status] of [["CUSTOMER","a",200],["OWNER","a",403],["CUSTOMER","other",403]]) {
      login.mockResolvedValueOnce({ user: { role, customerId, id: "a", storeId: "a" } });
      expect((await read("identity")).status).toBe(status);
    }
  });
  it.each(["revoked","disabled"])("denies stale %s identities", async id => {
    expect((await as(id, () => read("plans"), "a")).status).toBe(403);
  });
  it("keeps simultaneous identities separate and omits private fields", async () => {
    const [a,b] = await Promise.all(["a","other"].map(id => as(id, () => read("bookings"), "a")));
    expect(a.headers.get("cache-control")).toContain("no-store");
    expect((await a.json()).bookings).toEqual([{ date: addTaiwanDuration(toLocalDateStr(), 2, "DAY"), time: "10:00", people: 1 }]);
    expect((await b.json()).bookings[0].time).toBe("15:00");
    expect((await (await as("a", () => read("plans"))).json()).plans).toEqual([
      { plan: "套票", remaining: 3, unit: "堂", expiryDate: "無期限" },
    ]);
  });
  it.each(["fitness","music","beauty"])("uses %s member reads", async id => {
    if (id === "beauty") {
      const { beautyPrisma } = await import("@/lib/beauty-db");
      await beautyPrisma.beautyCard.create({ data: { storeId: id, customerId: id, memberIds: [id], planId: id,
        name: "護理", sessions: 8, remaining: 5, listPrice: 50, paid: 50, serviceIds: [], allowShared: false, expiresAt: day } });
    } else {
      const { coursePrisma } = await import("@/lib/course-db");
      await coursePrisma.coursePointPlan.create({ data: { id, storeId: id, name: id, points: 8, price: 50, validDays: 30, unit: "SESSION" } });
      await coursePrisma.coursePointCard.create({ data: { id, storeId: id, planId: id, nameSnapshot: id, remaining: 5, unit: "SESSION",
        requestKey: id, expiresAt: day } });
      await coursePrisma.courseCardMember.create({ data: { cardId: id, storeId: id, customerId: id } });
    }
    expect(await (await as(id, () => read("plans",id))).json()).toMatchObject({
      verified: true, plans: [{ remaining: 5, available: 5, unit: id === "beauty" ? "次" : "堂" }],
    });
    expect(await (await as(id, () => read("bookings",id))).json()).toMatchObject({ verified: true, bookings: [] });
  });
  it("checks revocation on the next query", async () => {
    const call = () => as("other", () => read("identity"), "a");
    expect((await call()).status).toBe(200);
    await db.customer.update({ where: { id: "other" }, data: { userId: null } });
    expect((await call()).status).toBe(403);
  });
  it("honours independent store permissions", async () => {
    await db.storeAiButlerSetting.update({ where: { storeId: "a" }, data: {
      capabilities: { own_bookings: true, own_entitlements: false },
    } });
    expect((await as("a", () => read("plans"))).status).toBe(403);
    expect((await as("a", () => read("bookings"))).status).toBe(200);
  });
  it("enforces HQ lock", async () => {
    await db.storeFeatureEntitlement.updateMany({ where: { storeId: "b", featureKey: "member_portal" }, data: { status: "LOCKED" } });
    expect((await as("b", () => read("identity","b"))).status).toBe(403);
  });
});
