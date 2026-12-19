import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runAsVerifiedChannelCustomer } from "@/lib/verified-channel-customer";
import { addTaiwanDuration, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { installDigitalManagerNoticeTable } from "./helpers/digital-manager-notice-test-table";
import { installCourseTables } from "./helpers/course-test-tables";
import { installBeautyTables } from "./helpers/beauty-test-tables";
import { createOwnPgDatabase } from "./helpers/own-pg-database";

vi.mock("next/server", async original => ({ ...await original<typeof import("next/server")>(), after: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/beauty/notification-policy", async (original) => ({
  ...(await original<typeof import("@/lib/beauty/notification-policy")>()), beautyNotificationDeliveryBlocked: () => true,
}));

describe.runIf(!!process.env.SHARED_QUERY_PG_URL)("shared booking operations", () => {
  let db: typeof import("@/lib/db").prisma;
  let course: typeof import("@/lib/course-db").coursePrisma;
  let beauty: typeof import("@/lib/beauty-db").beautyPrisma;
  let POST: typeof import("@/app/api/v1/bookings/route").POST;
  const date = addTaiwanDuration(toLocalDateStr(), 4, "DAY");
  const slot = (hour: number) => ({ date, time: hour + ":00" });
  const create = { action: "create", to: slot(11) };
  const stores = ["steam", "fitness", "music", "beauty"];
  const keys = new Map(stores.map(id => [id, randomBytes(32).toString("base64url")]));
  const grants = JSON.stringify(stores.map(storeId => ({ storeId, sha256: createHash("sha256").update(keys.get(storeId)!).digest("hex") })));
  const send = async (operation: object, confirmation?: string, id = "steam", key?: string) => {
    const storeId = id === "other" ? "steam" : id;
    const call = () => POST(new Request("https://test.invalid/api/v1/bookings", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + keys.get(key ?? storeId) },
      body: JSON.stringify({ operation, confirmation }),
    }));
    const response = await (id === "anonymous" ? call() : runAsVerifiedChannelCustomer({
      userId: id, customerId: id, name: "PRIVATE", storeId, storeSlug: storeId,
    }, call));
    return { status: response.status, ...await response.json() };
  };
  const preview = async (op: object, id = "steam") => {
    const result = await send(op, undefined, id);
    expect(result).toMatchObject({ status: 200, executed: false, confirmation: expect.any(String) });
    expect(JSON.stringify(result)).not.toMatch(/bookingId|customerId|PRIVATE/);
    return result.confirmation as string;
  };
  const execute = async (op: object, id: string) => {
    const token = await preview(op,id);
    expect(await send(op, token, id)).toMatchObject({ status: 200, executed: true });
    expect(await send(op, token, id)).toMatchObject({ executed: true, replay: true });
  };

  beforeAll(async () => {
    if (!await createOwnPgDatabase(process.env.SHARED_QUERY_PG_URL, "sharedbooking")) throw Error("Local database required");
    vi.stubEnv("BEAUTY_MODULE_ENABLED", "1");
    vi.stubEnv("STEAMFOOT_BOOKING_GRANTS", grants);
    db = (await import("@/lib/db")).prisma;
    course = (await import("@/lib/course-db")).coursePrisma;
    beauty = (await import("@/lib/beauty-db")).beautyPrisma;
    POST = (await import("@/app/api/v1/bookings/route")).POST;
    await db.$executeRawUnsafe('DROP TABLE "SharedBookingConfirmation"');
    await db.$executeRawUnsafe(readFileSync("prisma/migrations/20261217070000_shared_booking_confirmation/migration.sql","utf8"));
    await installDigitalManagerNoticeTable(db);
    await installCourseTables(db);
    await installBeautyTables(db);
    for (const storeId of stores) {
      const industryModule = storeId === "steam" ? "STEAMFOOT" : storeId === "beauty" ? "BEAUTY" : "COURSE";
      await db.store.create({ data: { id: storeId, slug: storeId, name: storeId, industryModule, plan: "GROWTH" } });
      for (const featureKey of ["ai_butler","member_portal", ...(industryModule === "COURSE" ? ["business."+storeId] : [])])
        await db.storeFeatureEntitlement.create({ data: { storeId, featureKey, status: "ENABLED" } });
      await db.storeAiButlerSetting.create({ data: { storeId, enabled: true, knowledge: {}, serviceHours: { mode: "ALWAYS", custom: [] },
        capabilities: { own_bookings: true, own_entitlements: true, availability: true, create_booking: true, reschedule_booking: true, cancel_booking: true } } });
      await db.user.create({ data: { id: "owner"+storeId, role: "OWNER", name: "店長" } });
      await db.staff.create({ data: { id: storeId, userId: "owner"+storeId, storeId, displayName: "店長", isOwner: true } });
      for (let dayOfWeek=0;dayOfWeek<7;dayOfWeek++)
        await db.businessHours.create({ data: { storeId, dayOfWeek, openTime: "10:00", closeTime: "18:00", defaultCapacity: 1, slotInterval: 60 } });
      for (const id of storeId === "steam" ? ["steam","other"] : [storeId]) {
        await db.user.create({ data: { id, name: "PRIVATE", role: "CUSTOMER" } });
        await db.customer.create({ data: { id, storeId, userId: id, name: "PRIVATE", phone: id === "other" ? "0900000002" : "0900000001" } });
        if (storeId !== "steam") continue;
        await db.servicePlan.create({ data: { id, storeId, name: id, category: "PACKAGE", price: 100, sessionCount: 5 } });
        await db.customerPlanWallet.create({ data: { id, storeId, customerId: id, planId: id, purchasedPrice: 100, totalSessions: 5,
          remainingSessions: 5, startDate: parseTaiwanDateToDbDate(toLocalDateStr()) } });
        await db.walletSession.createMany({ data: [1,2,3,4,5].map(sessionNo => ({ walletId: id, sessionNo })) });
      }
      if (storeId === "steam") continue;
      const id = storeId;
      await course.courseRoom.create({ data: { id, storeId, name: "A" } });
      if (id === "beauty") {
        await beauty.beautyService.create({ data: { id, storeId, name: "護理", category: "臉部", duration: 60, price: 1200,
          defaultRate: { mode: "PERCENT", value: 40, base: "PAID" } } });
        await beauty.beautyTechnician.create({ data: { id, storeId, name: "Amy", gender: "FEMALE", serviceIds: [id], weekly: { inheritStore: true } } });
        await beauty.beautySetting.create({ data: { storeId, selfBooking: true, selfCancel: true, selfReschedule: true, cancelLeadMinutes: 60, bookableDays: 30, leadMinutes: 60 } });
        continue;
      }
      await course.courseBookingRule.create({ data: { storeId, selfBookingEnabled: true, selfLeaveEnabled: true, selfRescheduleEnabled: true } });
      await course.courseTemplate.create({ data: { id, storeId, name: "課程", durationMinutes: 60, pointCost: 1, capacity: 4 } });
      await course.coursePointPlan.create({ data: { id, storeId, name: id, points: 5, price: 100, validDays: 30, unit: "SESSION" } });
      await course.coursePointCard.create({ data: { id, storeId, planId: id, nameSnapshot: id, remaining: 5, unit: "SESSION",
        requestKey: id, expiresAt: parseTaiwanDateToDbDate(addTaiwanDuration(date, 30, "DAY")) } });
      await course.courseCardMember.create({ data: { cardId: id, storeId, customerId: id } });
      for (const hour of [11,13]) {
        const startsAt = new Date(date+"T"+hour+":00:00+08:00");
        await course.courseSession.create({ data: { storeId, templateId: id, roomId: id, coachId: id, nameSnapshot: "課程",
          startsAt, endsAt: new Date(+startsAt+3600000), pointCost: 1, capacity: 4, requestKey: id+hour, requestIndex: 0, createdById: "owner"+id } });
      }
    }
  }, 120000);
  afterAll(async () => {
    await Promise.all([db?.$disconnect(), course?.$disconnect(), beauty?.$disconnect()]);
    vi.unstubAllEnvs();
  });

  it("rejects unverified, cross-store, malformed and forged requests", async () => {
    expect((await send(create,undefined,"anonymous","steam")).status).toBe(403);
    expect((await send(create,undefined,"steam","fitness")).status).toBe(403);
    expect((await send(create,undefined,"steam","unknown")).status).toBe(401);
    expect((await send({ ...create, customerId: "other" })).status).toBe(400);
    expect((await send(create,"a".repeat(43))).status).toBe(409);
  });
  it("rejects changed details, another member and expired confirmations without booking", async () => {
    const token = await preview(create);
    expect((await send({ ...create, to: slot(12) },token)).status).toBe(409);
    expect((await send(create, token, "other")).status).toBe(409);
    await db.sharedBookingConfirmation.updateMany({ data: { expiresAt: new Date(0) } });
    expect((await send(create, token)).status).toBe(409);
    expect(await db.booking.count()).toBe(0);
  });
  it("invalidates replaced tokens and rechecks HQ before execution", async () => {
    const old = await preview(create);
    const token = await preview(create);
    expect((await send(create,old)).status).toBe(409);
    const where = { storeId: "steam", featureKey: "ai_butler" };
    await db.storeFeatureEntitlement.updateMany({ where, data: { status: "LOCKED" } });
    expect((await send(create,token)).status).toBe(403);
    await db.storeFeatureEntitlement.updateMany({ where, data: { status: "ENABLED" } });
    expect(await db.booking.count()).toBe(0);
  });
  it("does not allow a second member to target another booking", async () => {
    const op = { ...create, to: slot(14) };
    await execute(op,"other");
    const cancel = { action: "cancel", from: slot(14) };
    expect((await send(cancel)).status).toBe(409);
    expect((await send({ ...cancel, bookingId: "other" })).status).toBe(400);
    await execute(cancel,"other");
  });
  it.each(stores)("creates, moves and cancels once for %s", async id => {
    await execute(id === "beauty" ? { ...create, serviceName: "護理" } : create, id);
    await execute({ action: "reschedule", from: slot(11), to: slot(13) },id);
    await execute({ action: "cancel", from: slot(13) },id);
    if (id === "steam") expect(await db.walletSession.count({ where: { status: "RESERVED" } })).toBe(0);
    if (id === "beauty") expect(await beauty.beautyAppointment.count({ where: { status: "RESERVED" } })).toBe(0);
    if (id === "fitness" || id === "music") expect(await course.courseBooking.count({ where: { storeId: id, status: "RESERVED" } })).toBe(0);
  }, 30000);
  it("leaves a late cancellation untouched, without a debit or a manager notice", async () => {
    const from = { date: toLocalDateStr(), time: "00:00" };
    const late = await db.booking.create({ data: { storeId: "steam", customerId: "steam",
      bookingDate: parseTaiwanDateToDbDate(from.date), slotTime: from.time, people: 1 } });
    expect(await send({ action: "cancel", from })).toMatchObject({ status: 409, error: "MEMBER_PORTAL_REQUIRED" });
    expect((await db.booking.findUniqueOrThrow({ where: { id: late.id } })).bookingStatus).toBe("PENDING");
    expect(await db.$queryRawUnsafe('SELECT count(*)::int AS n FROM "DigitalManagerNotice"')).toEqual([{ n: 0 }]);
  });
  it("rejects a changed price and keeps the earlier beauty confirmation from charging", async () => {
    const op = { action: "create", serviceName: "護理", to: slot(15) };
    const token = await preview(op, "beauty");
    await beauty.beautyService.updateMany({ where: { storeId: "beauty" }, data: { price: 1600 } });
    expect(await send(op,token,"beauty")).toMatchObject({ status: 409, error: "REVIEW_REQUIRED" });
    expect(await beauty.beautyAppointment.count({ where: { status: "RESERVED" } })).toBe(0);
  });
  it("handles concurrent delivery of one confirmation", async () => {
    const op = { action: "create", to: slot(15) };
    const token = await preview(op);
    const results = await Promise.all([send(op,token),send(op,token)]);
    expect(results.some(r => r.executed)).toBe(true);
    expect(await db.booking.count({ where: { slotTime: "15:00" } })).toBe(1);
  });
  it("two members compete for one remaining seat", async () => {
    const op = { action: "create", to: slot(16) };
    const a = await preview(op), b = await preview(op,"other");
    const results = await Promise.all([send(op,a),send(op,b,"other")]);
    expect(results.filter(r => r.executed)).toHaveLength(1);
    expect(await db.booking.count({ where: { slotTime: "16:00" } })).toBe(1);
  });
});
