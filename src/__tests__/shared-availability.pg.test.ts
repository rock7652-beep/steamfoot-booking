import { createHash, randomBytes } from "node:crypto";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { addTaiwanDuration, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { createOwnPgDatabase } from "./helpers/own-pg-database";
import { installCourseTables } from "./helpers/course-test-tables";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

describe.runIf(!!process.env.SHARED_QUERY_PG_URL)("shared availability / disposable PostgreSQL", () => {
  let prisma: typeof import("@/lib/db").prisma;
  let course: typeof import("@/lib/course-db").coursePrisma;
  let GET: typeof import("@/app/api/v1/availability/route").GET;
  const date = addTaiwanDuration(toLocalDateStr(), 1, "DAY");
  const day = parseTaiwanDateToDbDate(date);
  const ids = ["a", "b", "music", "fitness", "beauty"];
  const keys = new Map(ids.map(id => [id, randomBytes(32).toString("base64url")]));
  const read = (id: string) => GET(new Request("https://test.invalid/api/v1/availability?date=" + date, {
    headers: { authorization: "Bearer " + keys.get(id), "x-store-slug": "b" },
  }));

  beforeAll(async () => {
    if (!await createOwnPgDatabase(process.env.SHARED_QUERY_PG_URL, "query")) throw Error("Local PostgreSQL required");
    vi.stubEnv("BEAUTY_MODULE_ENABLED", "1");
    vi.stubEnv("STEAMFOOT_QUERY_GRANTS", JSON.stringify(ids.map(storeId => ({
      storeId, sha256: createHash("sha256").update(keys.get(storeId)!).digest("hex"),
    }))));
    prisma = (await import("@/lib/db")).prisma;
    course = (await import("@/lib/course-db")).coursePrisma;
    GET = (await import("@/app/api/v1/availability/route")).GET;
    await installCourseTables(prisma);
    for (const id of ids) {
      const industryModule = id === "beauty" ? "BEAUTY" : id.length > 1 ? "COURSE" : "STEAMFOOT";
      await prisma.store.create({ data: { id, slug: id, name: id, industryModule, plan: "GROWTH" } });
      await prisma.storeFeatureEntitlement.create({ data: { storeId: id, featureKey: "ai_butler", status: "ENABLED" } });
      await prisma.storeAiButlerSetting.create({ data: { storeId: id, enabled: true, knowledge: {},
        serviceHours: { mode: "ALWAYS", custom: [] }, capabilities: { availability: true } } });
      await prisma.businessHours.create({ data: { storeId: id, dayOfWeek: day.getUTCDay(), openTime: "10:00",
        closeTime: "12:00", defaultCapacity: id === "b" ? 7 : 2 } });
    }
  }, 90000);
  afterAll(async () => {
    await prisma?.$disconnect();
    await course?.$disconnect();
    vi.unstubAllEnvs();
  });

  it("scopes slots to the key, refreshes capacity and excludes sold-out times", async () => {
    const first = await read("a");
    expect(first.status).toBe(200);
    expect((await first.json()).slots).toEqual([{ start: "10:00", seatsLeft: 2 }, { start: "11:00", seatsLeft: 2 }]);
    const customer = await prisma.customer.create({ data: { storeId: "a", name: "PRIVATE", phone: "0900000001" } });
    await prisma.booking.create({ data: { storeId: "a", customerId: customer.id, bookingDate: day, slotTime: "10:00", people: 2 } });
    const body = await (await read("a")).json();
    expect(body.slots).toEqual([{ start: "11:00", seatsLeft: 2 }]);
    expect(JSON.stringify(body)).not.toContain("PRIVATE");
    expect((await (await read("b")).json()).slots[0].seatsLeft).toBe(7);
    expect(await prisma.booking.count()).toBe(1);
  });

  it("honors a holiday, then only explicitly opened slots, without disclosing the reason", async () => {
    await prisma.specialBusinessDay.create({ data: { storeId: "b", date: day, type: "closed", reason: "PRIVATE" } });
    expect((await (await read("b")).json()).slots).toEqual([]);
    await prisma.slotOverride.create({ data: { storeId: "b", date: day, type: "enabled", startTime: "15:00", capacity: 3 } });
    const result = await (await read("b")).json();
    expect(result.slots.map((s: { start: string }) => s.start)).toEqual(["15:00"]);
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
  });

  it.each(["fitness", "music"])("returns only open %s sessions and stops booking for teacher leave", async storeId => {
    await prisma.storeFeatureEntitlement.create({ data: { storeId, featureKey: "business." + storeId, status: "ENABLED" } });
    await prisma.user.create({ data: { id: storeId, name: "PRIVATE", role: "OWNER", email: storeId + "@example.invalid" } });
    await prisma.staff.create({ data: { id: storeId, userId: storeId, storeId, displayName: "老師" + storeId } });
    await course.courseRoom.create({ data: { id: storeId, storeId, name: "A" } });
    await course.courseTemplate.create({ data: { id: storeId, storeId, name: storeId, durationMinutes: 60, pointCost: 1, capacity: 4 } });
    for (const [i, state] of ["open", "leave", "private", "cancelled"].entries()) {
      const startsAt = new Date(date + "T" + (10 + i) + ":00:00+08:00");
      await course.courseSession.create({ data: { storeId, roomId: storeId, templateId: storeId, coachId: storeId,
        nameSnapshot: state, startsAt, endsAt: new Date(+startsAt + 3600000), pointCost: 1, capacity: 4,
        teacherAttendance: state === "leave" ? "LEAVE" : "SCHEDULED", teacherNote: "PRIVATE",
        bookingAudience: state === "private" ? "ASSIGNED" : "OPEN", cancelledAt: state === "cancelled" ? day : null,
        requestKey: storeId + i, requestIndex: 0, createdById: storeId } });
    }
    const body = await (await read(storeId)).json();
    expect(body.classes).toMatchObject([
      { name: "open", start: "10:00", teacher: "老師" + storeId, seatsLeft: 4, selfBookable: true },
      { name: "leave", seatsLeft: 0, stopped: true, selfBookable: false },
    ]);
    expect(JSON.stringify(body)).not.toContain("PRIVATE");
    await course.courseBookingRule.create({ data: { storeId, bookingLeadMinutes: 4320 } });
    expect((await (await read(storeId)).json()).classes[0]).toMatchObject({ seatsLeft: 4, selfBookable: false });
  });

  it("does not infer beauty appointment times from business hours", async () => {
    expect(await (await read("beauty")).json()).toMatchObject({ availability: "MEMBER_REQUIRED",
      hours: { periods: [{ openTime: "10:00", closeTime: "12:00" }] } });
  });
  it.each(["HIDDEN", "LOCKED"] as const)("denies HQ %s even with a valid key", async status => {
    await prisma.storeFeatureEntitlement.updateMany({ where: { storeId: "a", featureKey: "ai_butler" }, data: { status } });
    expect((await read("a")).status).toBe(403);
  });
  it("checks store capability and operating status", async () => {
    await prisma.storeAiButlerSetting.update({ where: { storeId: "b" }, data: { capabilities: { availability: false } } });
    expect((await read("b")).status).toBe(403);
    await prisma.store.update({ where: { id: "beauty" }, data: { operatingStatus: "PAUSED" } });
    expect((await read("beauty")).status).toBe(403);
  });
});
