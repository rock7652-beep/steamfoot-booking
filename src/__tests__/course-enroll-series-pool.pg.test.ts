// Production incident (2026-12-24..26 UTC): generating a month of ongoing classes in one transaction held the only pooled
// connection (connection_limit=1) for the full 15 s; every other query of that instance failed after 10 s with P2024.
// Generation now commits two lessons at a time. "Add a learner to following lessons" is still one transaction, so it must
// not repeat the catalog and module checks for every lesson. This runs both real paths, the real store transaction and the
// real catalog checks on PostgreSQL, one connection per client, with a delayed round trip.
// Needs ENROLL_SERIES_POOL_PG_URL (loopback or the acceptance runner's owned socket, may create databases); a database is created and dropped by this file.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { PrismaClient } from "../../generated/course-client";
import { installAuditOutboxTestSchema } from "./helpers/audit-outbox-test-schema";
import { withExplicitRelationJoins } from "@/lib/explicit-relation-joins";
import { startLatencyProxy } from "./helpers/latency-proxy";
import { isOwnedTestSocket } from "./helpers/owned-test-socket.mjs";

const adminUrl = process.env.ENROLL_SERIES_POOL_PG_URL;
const database = `enroll_series_${randomUUID().slice(0, 8)}_test`;
const STORE = "enroll-series-store", SUBJECT = "enroll-subject", COACH = "enroll-coach";
const state = vi.hoisted(() => ({ main: null as unknown, course: null as unknown, quota: 100000, nativeMusic:false }));
const bound = (key: "main" | "course") => new Proxy({}, { get: (_t, name) => {
  const value = Reflect.get(state[key] as object, name);
  return typeof value === "function" ? value.bind(state[key]) : value;
} });
vi.mock("@/lib/db", () => ({ prisma: bound("main") }));
vi.mock("@/lib/course-db", () => ({ coursePrisma: bound("course") }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, unstable_cache: <T>(fn: T) => fn }));
vi.mock("next/server", () => ({ after: () => undefined }));
vi.mock("@/lib/error-logger", () => ({ logError: vi.fn(), categorizeError: () => "UNKNOWN" }));
vi.mock("@/lib/feature-gate", () => ({ getStoreLimitsByStoreId: async () => ({ maxMonthlyBookings: state.quota }) }));
vi.mock("@/server/services/course-coach-notification-kick", () => ({ kickCoachNotifications: () => undefined }));
vi.mock("@/lib/session", () => ({ requireSession: vi.fn(), getCurrentUser: vi.fn() }));
vi.mock("@/lib/permissions", () => ({ requirePermission: vi.fn() }));
vi.mock("@/lib/store", () => ({ resolveWriteStoreId: vi.fn(), getActiveStoreForRead: vi.fn() }));
vi.mock("@/lib/subscription-guard", () => ({ assertStoreSubscriptionWritable: async () => undefined, isStoreSubscriptionWriteBlocked: async () => false }));
// Session authorization only; courseTransaction (lock, 15 s limit) stays real.
vi.mock("@/server/services/course-access", async original => ({
  ...await original<typeof import("@/server/services/course-access")>(),
  courseManager: async () => ({ storeId: "enroll-series-store", user: { id: "manager", name: "隔離店長", role: "OWNER" } }),
}));
// The deployment identity (project, branch) cannot exist here; everything it gates runs for real.
vi.mock("@/server/services/music-native-workflow",()=>({musicNativeWorkflowEnabled:(id:string)=>state.nativeMusic&&id==="enroll-series-store"}));
vi.mock("../../scripts/sports-production-scope.mjs", () => ({
  sportsProductionEnabled: (id?: string) => Boolean(id), sportsProductionRulesEnvironment: () => true,
}));

let course: PrismaClient, main: PrismaClient, direct: PrismaClient, proxy: Awaited<ReturnType<typeof startLatencyProxy>>;
let roundTripMs = 0;
let queries: string[] = [], mainQueries = 0;
const templateId = () => import("@/server/services/sports-teaching-rule").then(m => m.sportsTeachingTemplateId(STORE, SUBJECT));

beforeAll(async () => {
  if (!adminUrl) return;
  const base = new URL(adminUrl);
  if (!["127.0.0.1", "localhost"].includes(base.hostname)) throw Error("Only a disposable loopback PostgreSQL is permitted");
  const socket = base.searchParams.get("host");
  if (socket && !isOwnedTestSocket(socket, process.env.QA_OWNED_PG_SOCKET)) throw Error("Only the owned disposable socket is permitted");
  vi.stubEnv("VERCEL_ENV", "production");
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${database}"`);
  for (const role of ["anon", "authenticated", "service_role", "enroll_series_app"])
    await admin.query(`DO $$ BEGIN CREATE ROLE ${role} ${role === "enroll_series_app" ? "LOGIN" : "NOLOGIN"}; EXCEPTION WHEN duplicate_object THEN NULL; END $$`);
  await admin.end();
  base.pathname = `/${database}`; base.search = socket ? `?host=${encodeURIComponent(socket)}` : "";
  const ddl = new Client({ connectionString: base.toString() });
  await ddl.connect();
  await ddl.query(execFileSync("node_modules/.bin/prisma", ["migrate", "diff", "--from-empty", "--to-schema-datamodel", "course-prisma/schema.prisma", "--script"], { encoding: "utf8" }));
  await ddl.query(`
    CREATE TABLE "Store" (id text PRIMARY KEY,"industryModule" text DEFAULT 'COURSE',"operatingStatus" text DEFAULT 'ACTIVE',slug text);
    CREATE TABLE "Customer" (id text PRIMARY KEY,"storeId" text,name text,"mergedIntoCustomerId" text,UNIQUE(id,"storeId"));
    CREATE TABLE "StoreFeatureEntitlement" ("storeId" text,"featureKey" text,status text);
    CREATE TABLE "BusinessHours" ("storeId" text,"dayOfWeek" int,"isOpen" boolean);
    CREATE TABLE "SpecialBusinessDay" ("storeId" text,date date,type text);
    CREATE TABLE "MusicOperationalArchive" ("batchId" text,"storeId" text,"entityType" text,"rowKey" text);
    CREATE TABLE "AuditLog" (id text PRIMARY KEY,"storeId" text,"targetType" text,"targetId" text,action text,"afterJson" jsonb,"createdAt" timestamptz DEFAULT now());
    INSERT INTO "Store"(id,slug) VALUES ('store-lubymusic','lubymusic');
    INSERT INTO "MusicOperationalArchive" VALUES ('music-operational-retirement-20261023','store-lubymusic','sentinel','sealed');`);
  const ledger = readFileSync("prisma/migrations/20261003105340_course_companion_booking/migration.sql", "utf8").match(/ALTER TABLE "CoursePointEntry" ADD CONSTRAINT "CoursePointEntry_values" CHECK \([\s\S]*?\n\);/)?.[0];
  if (!ledger) throw Error("Missing actual ledger constraint");
  await ddl.query(ledger);
  await ddl.query(readFileSync("scripts/qa/sports-migration-rehearsal/up.sql", "utf8"));
  await ddl.query("SET sports_migration.app_role='enroll_series_app'");
  await ddl.query(readFileSync("scripts/sql/sports-permanent-series-candidate.sql", "utf8"));
  await ddl.query(readFileSync("scripts/music-fixed-periods.sql","utf8"));
  await ddl.end();
  const port = Number(base.port || 5432);
  proxy = await startLatencyProxy(socket ? { path: `${socket}/.s.PGSQL.${port}` } : { host: "127.0.0.1", port }, () => roundTripMs);
  direct = new PrismaClient({ datasourceUrl: base.toString() });
  await installAuditOutboxTestSchema(base.toString(), direct);
  base.hostname = "127.0.0.1"; base.port = String(proxy.port);
  base.search = "?connection_limit=1&pool_timeout=10";
  const logged = new PrismaClient({ datasourceUrl: base.toString(), log: [{ emit: "event", level: "query" }] });
  logged.$on("query", event => { queries.push(event.query); });
  course = withExplicitRelationJoins(logged as unknown as PrismaClient); 
  const mainLogged = new PrismaClient({ datasourceUrl: base.toString(), log: [{ emit: "event", level: "query" }] });
  mainLogged.$on("query", () => { mainQueries++; });
  main = mainLogged as unknown as PrismaClient;
  state.course = course; state.main = main;
  await direct.$executeRaw`INSERT INTO "Store" (id) VALUES (${STORE})`;
  await direct.$executeRaw`INSERT INTO "StoreFeatureEntitlement" VALUES (${STORE},'business.fitness','ENABLED')`;
  await direct.musicSubject.create({ data: { id: SUBJECT, storeId: STORE, name: "合成項目" } });
  await direct.courseTemplate.create({ data: { id: await templateId(), storeId: STORE, musicSubjectId: SUBJECT, name: "合成課程", durationMinutes: 60, pointCost: 1, capacity: 8 } });
  await direct.courseRoom.create({ data: { id: "room", storeId: STORE, name: "合成教室" } });
  await direct.courseBookingRule.create({ data: { storeId: STORE, selfBookingEnabled: true, assignedSchedulingEnabled: true } });
}, 120000);
afterAll(async () => {
  await Promise.all([course?.$disconnect(), main?.$disconnect(), direct?.$disconnect()]);
  await proxy?.close();
  if (adminUrl) {
    const admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    await admin.end();
  }
  vi.unstubAllEnvs();
}, 30000);
beforeEach(() => { roundTripMs = 0; state.quota=100000; state.nativeMusic=false; });

/** A continuous weekly series, one learner to add, optionally a paid plan that covers every lesson. */
async function series(lessons: number, withCard = false, sports = true) {
  const id = randomUUID(), customerId = `learner-${id}`, template = await templateId();
  await direct.$executeRaw`INSERT INTO "Customer" VALUES (${customerId},${STORE},'合成學員',NULL)`;
  const first = Date.UTC(2099, 0, 5, 2) + Math.floor(Math.random() * 5000) * 60000;
  const sessionIds = Array.from({ length: lessons }, (_, i) => `${id}-${String(i).padStart(3, "0")}`);
  await direct.courseSession.createMany({ data: sessionIds.map((sessionId, i) => {
    const startsAt = new Date(first + i * 7 * 86400000);
    return { id: sessionId, storeId: STORE, templateId: template, roomId: "room", coachId: COACH, nameSnapshot: "合成課程", startsAt, endsAt: new Date(+startsAt + 3600000), pointCost: 1, capacity: 8, requestKey: id, requestIndex: i, createdById: "manager" };
  }) });
  if (sports) await direct.$executeRaw`INSERT INTO "SportsStagingSessionRule" SELECT unnest(${sessionIds}::text[]),${STORE},'WEEKLY','OPEN',NULL,0,'{}'::jsonb`;
  if (withCard) {
    await direct.coursePointPlan.create({ data: { id: `plan-${id}`, storeId: STORE, name: `合成方案 ${id}`, unit: "SESSION", points: lessons, validDays: 90, templateIds: [template] } });
    await direct.coursePointCard.create({ data: { id: `card-${id}`, storeId: STORE, planId: `plan-${id}`, nameSnapshot: "合成方案", unit: "SESSION", remaining: lessons, expiresAt: new Date("2200-01-01"), templateIds: [template], requestKey: `purchase-${id}`, members: { create: { customerId } } } });
  }
  return { customerId, sessionIds, input: { sessionId: sessionIds[0], customerId, sessionIds, requestKey: randomUUID(), ...(withCard ? { cardId: `card-${id}` } : { autoCard: true }) } };
}
async function enroll(input: unknown) {
  // Cleared before the first await: untilLocked must never see the store lock of an earlier enrollment.
  queries = []; mainQueries = 0;
  const { enrollCourseSeries } = await import("@/server/actions/course-roster-enrollment");
  const started = performance.now(), result = await enrollCourseSeries(input);
  await new Promise(resolve => setTimeout(resolve, 20));
  return { result, ms: Math.round(performance.now() - started), queries: [...queries], mainQueries };
}

/** Ongoing weekly classes whose first lesson exists; the rest of the month still has to be generated. */
async function ongoingClasses(count: number, learners: number) {
  const template = await templateId(), monday = Date.UTC(2098, 0, 6, 1);
  for (let c = 0; c < count; c++) {
    const id = randomUUID(), startsAt = new Date(monday + (c % 7) * 86400000 + Math.floor(c / 7) * 7200000), endsAt = new Date(+startsAt + 3600000);
    const students = Array.from({ length: learners }, (_, i) => ({ customerId: `fixed-${id}-${i}`, cardId: null }));
    for (const s of students) await direct.$executeRaw`INSERT INTO "Customer" VALUES (${s.customerId},${STORE},'合成學員',NULL)`;
    const room = await direct.courseRoom.create({ data: { storeId: STORE, name: `教室 ${id}` } });
    await direct.courseSession.create({ data: { id: `${id}-0`, storeId: STORE, templateId: template, roomId: room.id, coachId: `coach-${id}`, nameSnapshot: "合成固定課", startsAt, endsAt, pointCost: 1, capacity: 8, requestKey: id, requestIndex: 0, createdById: "manager" } });
    const rule = JSON.stringify({ planId: null, enrollment: "ASSIGNED", frequency: "WEEKLY", trialPrice: 0, perpetual: true, students });
    await direct.$executeRaw`INSERT INTO "SportsStagingSessionRule" VALUES (${`${id}-0`},${STORE},'WEEKLY','ASSIGNED',NULL,0,${rule}::jsonb)`;
    await direct.$executeRaw`INSERT INTO "SportsScheduleSeries" (id,"storeId","requestKey","templateId","nameSnapshot","roomId","coachId","startsAt","endsAt","pointCost",capacity,frequency,"enrollmentMode","learnerSnapshot","generatedThrough","createdById") VALUES (${`sports-series:${id}`},${STORE},${id},${template},'合成固定課',${room.id},${`coach-${id}`},${startsAt},${endsAt},1,8,'WEEKLY','ASSIGNED',${JSON.stringify(students)}::jsonb,'2098-01-06'::date,'manager')`;
  }
}
const catalogChecks = (list: string[]) => list.filter(q => q.includes("pg_get_constraintdef")).length;
/** Queries of each transaction, in order. One pooled connection, so transactions never interleave. */
function transactions(list: string[]) {
  const all: string[][] = [];
  let open: string[] | null = null;
  for (const q of list) {
    if (q === "BEGIN") all.push(open = []);
    else if (q === "COMMIT" || q === "ROLLBACK") open = null;
    else open?.push(q);
  }
  return all;
}
const untilLocked = async () => { while (!queries.some(q => q.includes('FROM "Store"') && q.includes("FOR UPDATE"))) await new Promise(resolve => setTimeout(resolve, 5)); };

it.skipIf(!adminUrl).each([false, true])("adding a learner checks the catalog and module once, however many lessons (paid plan: %s)", async card => {
  const short = await series(4, card), long = await series(12, card);
  const four = await enroll(short.input), twelve = await enroll(long.input);
  expect(four.result).toEqual({ success: true, count: 4 });
  expect(twelve.result).toEqual({ success: true, count: 12 });
  // Two different catalog statements (lesson rules, ongoing series), each exactly once per transaction.
  expect([catalogChecks(four.queries), catalogChecks(twelve.queries)]).toEqual([2, 2]);
  expect(twelve.mainQueries).toBe(four.mainQueries);
  // Before batching, 24 queries/paid lesson kept the connection for 11 seconds and waiting reads failed.
  expect((twelve.queries.length - four.queries.length) / 8).toBeLessThanOrEqual(card ? 2 : 1);
  const saved = await direct.courseBooking.findMany({ where: { storeId: STORE, customerId: long.customerId } });
  expect(saved.map(b => b.sessionId).sort()).toEqual(long.sessionIds);
  expect(await direct.coursePointEntry.count({ where: { storeId: STORE, bookingId: { in: saved.map(b => b.id) }, kind: "RESERVE" } })).toBe(card ? 12 : 0);
}, 30000);

it.skipIf(!adminUrl)("every new transaction checks the catalog again and writes nothing when it changed", async () => {
  const first = await series(2), second = await series(2);
  expect((await enroll(first.input)).result).toEqual({ success: true, count: 2 });
  const [{ comment }] = await direct.$queryRaw<Array<{ comment: string }>>`SELECT obj_description('public."SportsScheduleSeries"'::regclass,'pg_class') AS comment`;
  await direct.$executeRawUnsafe(`COMMENT ON TABLE public."SportsScheduleSeries" IS 'changed'`);
  try { expect((await enroll(second.input)).result).toMatchObject({ success: false }); }
  finally { await direct.$executeRawUnsafe(`COMMENT ON TABLE public."SportsScheduleSeries" IS '${comment}'`); }
  expect(await direct.courseBooking.count({ where: { customerId: second.customerId } })).toBe(0);
  expect((await enroll(second.input)).result).toEqual({ success: true, count: 2 });
}, 30000);

it.skipIf(!adminUrl)("reads that arrive during the enrollment get the single connection afterwards", async () => {
  const s = await series(15);
  roundTripMs = 10;
  const saving = enroll(s.input);
  await untilLocked();
  const reads = Promise.all(Array.from({ length: 5 }, () => course.courseSession.count({ where: { storeId: STORE } })));
  expect((await saving).result).toEqual({ success: true, count: 15 });
  expect(new Set(await reads).size).toBe(1);
}, 30000);

it.skipIf(!adminUrl)("generating a month of ongoing classes keeps each transaction to two lessons and lets reads in between", async () => {
  const { ensureSportsMonth } = await import("@/server/services/sports-permanent-series");
  await ongoingClasses(6, 2);
  queries = []; roundTripMs = 5;
  let generated = false;
  const month = ensureSportsMonth({ storeId: STORE, userId: "manager", name: "隔離店長" }, "2098-02-03", "2098-03-02").then(value => { generated = true; return value; });
  await untilLocked();
  expect(await course.courseSession.count({ where: { storeId: STORE } })).toBeGreaterThan(0);
  expect(generated).toBe(false);
  expect(await month).toBeUndefined();
  await new Promise(resolve => setTimeout(resolve, 20));
  const writing = transactions(queries).filter(list => list.some(q => q.includes('INSERT INTO "public"."CourseSession"')));
  expect(writing).toHaveLength(12);
  for (const list of writing) {
    expect(list.filter(q => q.includes('INSERT INTO "public"."CourseSession"')).length).toBe(2);
    expect(list.filter(q => q.includes("ledgerCheck")).length).toBe(1);
  }
  expect(await direct.courseBooking.count({ where: { storeId: STORE, requestKey: { startsWith: "sports-fixed:" } } })).toBe(48);
}, 60000);

// Long-course acceptance: real 24/48-lesson series, not inferred from the 15-lesson baseline.
// The client pool still has one connection, 10 s pool timeout, and 15 s transaction timeout.
it.skipIf(!adminUrl).each([
  [24, false], [24, true], [48, false], [48, true],
] as const)("long series: %i lessons, paid plan %s, concurrent reads and independent balance", async (lessons, paid) => {
  const s = await series(lessons, paid);
  roundTripMs = 10;
  const saving = enroll(s.input);
  await untilLocked();
  const readStarted = performance.now();
  const reads = Promise.allSettled(Array.from({ length: 5 }, async () => ({
    count: await course.courseSession.count({ where: { storeId: STORE } }),
    elapsedMs: Math.round(performance.now() - readStarted),
  })));
  const saved = await saving;
  const readResults = await reads;
  const failedReads = readResults.filter(r => r.status === "rejected");
  console.info("[long-series-acceptance]", { lessons, paid, saveMs: saved.ms, failedReads: failedReads.length,
    readMs: readResults.map(r => r.status === "fulfilled" ? r.value.elapsedMs : "failed"), queries: saved.queries.length });
  expect(saved.result).toEqual({ success: true, count: lessons });
  expect(failedReads).toHaveLength(0);
  expect(readResults.every(r=>r.status==="fulfilled"&&r.value.elapsedMs<3000)).toBe(true);
  // Real 10 ms RTT fixture, fixed query budget and full durable result, not a spinner or an increased timeout.
  expect(saved.queries.length).toBeLessThanOrEqual((paid?2:1)*lessons+55);
  expect(saved.ms).toBeLessThanOrEqual(lessons===24?1500:2000);
  roundTripMs = 0;
  const bookings = await direct.courseBooking.findMany({ where: { storeId: STORE, customerId: s.customerId } });
  expect(bookings.map(b => b.sessionId).sort()).toEqual(s.sessionIds);
  expect(bookings.every(b => b.bookingKind === (paid ? "CARD" : "UNPAID") && b.status === "RESERVED")).toBe(true);
  const entries = await direct.coursePointEntry.findMany({ where: { storeId: STORE, bookingId: { in: bookings.map(b => b.id) } } });
  expect(entries).toHaveLength(paid ? lessons : 0);
  expect(entries.every(e => e.kind === "RESERVE" && e.points === 1)).toBe(true);
  const [{count:auditCount}]=await direct.$queryRaw<Array<{count:bigint}>>`SELECT count(*) FROM "OperationAuditOutbox" WHERE payload->>'targetType'='CourseBooking' AND payload->>'action'='CREATE' AND payload->>'targetId'=ANY(${bookings.map(b=>b.id)}::text[])`;
  expect(Number(auditCount)).toBe(lessons);
  if ("cardId" in s.input && s.input.cardId) {
    const card = await direct.coursePointCard.findUniqueOrThrow({ where: { id: s.input.cardId } });
    expect(card.remaining).toBe(lessons);
    expect(card.remaining - bookings.reduce((sum, b) => sum + b.pointCost, 0)).toBe(0);
  }
  // Replaying the same authorized request must not create extra bookings or holds.
  expect((await enroll(s.input)).result).toEqual({ success: true, count: lessons });
  expect(await direct.courseBooking.count({ where: { storeId: STORE, customerId: s.customerId } })).toBe(lessons);
  if ("cardId" in s.input && s.input.cardId) expect(await direct.coursePointEntry.count({ where: { storeId: STORE, cardId: s.input.cardId } })).toBe(lessons);
}, 45000);

it.skipIf(!adminUrl)("48-lesson series rolls back every booking and reserve when the final lesson exceeds the card balance", async () => {
  const s = await series(48, true);
  if (!("cardId" in s.input) || !s.input.cardId) throw Error("Missing paid fixture");
  const cardId = s.input.cardId;
  await direct.coursePointCard.update({ where: { id: cardId }, data: { remaining: 47 } });
  expect((await enroll(s.input)).result).toMatchObject({ success: false });
  expect(await direct.courseBooking.count({ where: { storeId: STORE, customerId: s.customerId } })).toBe(0);
  expect(await direct.coursePointEntry.count({ where: { storeId: STORE, cardId } })).toBe(0);
  expect((await direct.coursePointCard.findUniqueOrThrow({ where: { id: cardId } })).remaining).toBe(47);
}, 30000);

it.skipIf(!adminUrl).each([24, 48])("music course: %i paid lessons with concurrent reads and exactly one hold per lesson", async (lessons) => {
  await direct.$executeRaw`UPDATE "StoreFeatureEntitlement" SET "featureKey"='business.music' WHERE "storeId"=${STORE}`;
  try {
    const s = await series(lessons, true, false);
    if (!("cardId" in s.input) || !s.input.cardId) throw Error("Missing paid fixture");
    const cardId = s.input.cardId;
    roundTripMs = 10;
    const saving = enroll(s.input);
    await untilLocked();
    const reads = Promise.allSettled(Array.from({ length: 5 }, () => course.courseSession.count({ where: { storeId: STORE } })));
    const saved = await saving;
    const readResults = await reads;
    console.info("[long-music-series-acceptance]", { lessons, saveMs: saved.ms, failedReads: readResults.filter(r => r.status === "rejected").length, queries: saved.queries.length });
    expect(saved.result).toEqual({ success: true, count: lessons });
    expect(readResults.every(r => r.status === "fulfilled")).toBe(true);
    expect(saved.queries.length).toBeLessThanOrEqual(2*lessons+55);
    expect(saved.ms).toBeLessThanOrEqual(lessons===24?1500:2000);
    roundTripMs = 0;
    const bookings = await direct.courseBooking.findMany({ where: { storeId: STORE, customerId: s.customerId } });
    expect(bookings.map(b => b.sessionId).sort()).toEqual(s.sessionIds);
    expect(bookings.every(b => b.cardId === cardId && b.bookingKind === "CARD" && b.status === "RESERVED")).toBe(true);
    expect(await direct.coursePointEntry.count({ where: { storeId: STORE, cardId, kind: "RESERVE", points: 1 } })).toBe(lessons);
    expect((await direct.coursePointCard.findUniqueOrThrow({ where: { id: cardId } })).remaining).toBe(lessons);
    expect((await enroll(s.input)).result).toEqual({ success: true, count: lessons });
    expect(await direct.courseBooking.count({ where: { storeId: STORE, customerId: s.customerId } })).toBe(lessons);
    expect(await direct.coursePointEntry.count({ where: { storeId: STORE, cardId } })).toBe(lessons);
  } finally {
    roundTripMs = 0;
    await direct.$executeRaw`UPDATE "StoreFeatureEntitlement" SET "featureKey"='business.fitness' WHERE "storeId"=${STORE}`;
  }
}, 45000);

it.skipIf(!adminUrl)("an overlap introduced by the last lesson of the same series rolls back the entire operation", async()=>{
  const s=await series(24,true);
  const previous=await direct.courseSession.findUniqueOrThrow({where:{id:s.sessionIds[22]}});
  const startsAt=new Date(+previous.startsAt+30*60000);
  await direct.courseSession.update({where:{id:s.sessionIds[23]},data:{startsAt,endsAt:new Date(+startsAt+60*60000)}});
  expect((await enroll(s.input)).result).toMatchObject({success:false});
  expect(await direct.courseBooking.count({where:{storeId:STORE,customerId:s.customerId}})).toBe(0);
  if(!("cardId" in s.input)||!s.input.cardId)throw Error("Missing paid fixture");
  expect(await direct.coursePointEntry.count({where:{storeId:STORE,cardId:s.input.cardId}})).toBe(0);
},30000);

it.skipIf(!adminUrl)("an exhausted monthly creation quota in the final lesson rolls back every prior reservation",async()=>{
  const s=await series(24,true);
  const {courseMonthlyBookingWhere}=await import("@/lib/course-usage");
  state.quota=await direct.courseBooking.count({where:courseMonthlyBookingWhere(STORE)})+23;
  expect((await enroll(s.input)).result).toMatchObject({success:false});
  expect(await direct.courseBooking.count({where:{storeId:STORE,customerId:s.customerId}})).toBe(0);
  if(!("cardId" in s.input)||!s.input.cardId)throw Error("Missing paid fixture");
  expect(await direct.coursePointEntry.count({where:{storeId:STORE,cardId:s.input.cardId}})).toBe(0);
},30000);

it.skipIf(!adminUrl).each([24,48])("native music period allocation: %i lessons preserves every original slot, including first-use validity",async lessons=>{
  await direct.$executeRaw`UPDATE "StoreFeatureEntitlement" SET "featureKey"='business.music' WHERE "storeId"=${STORE}`;
  state.nativeMusic=true;
  try{
    const s=await series(lessons,true,false);
    if(!("cardId" in s.input)||!s.input.cardId)throw Error("Missing paid fixture");
    const cardId=s.input.cardId;
    await direct.coursePointCard.update({where:{id:cardId},data:{musicTermSizes:Array.from({length:lessons/8},()=>8),musicValidityDays:370}});
    roundTripMs=10;
    const saving=enroll(s.input);
    await untilLocked();
    const reads=Promise.allSettled(Array.from({length:5},()=>course.courseSession.count({where:{storeId:STORE}})));
    const saved=await saving;
    const readResults=await reads;
    console.info("[long-native-music-series-acceptance]",{lessons,saveMs:saved.ms,queries:saved.queries.length,failedReads:readResults.filter(r=>r.status==="rejected").length});
    expect(saved.result).toEqual({success:true,count:lessons});
    expect(readResults.every(r=>r.status==="fulfilled")).toBe(true);
    expect(saved.queries.length).toBeLessThanOrEqual(3*lessons+65);
    expect(saved.ms).toBeLessThanOrEqual(lessons===24?1500:2000);
    roundTripMs=0;
    const assignments=await direct.$queryRaw<Array<{period:number;ordinal:number}>>`SELECT period,ordinal FROM "CourseMusicLessonAssignment" WHERE "storeId"=${STORE} AND "cardId"=${cardId} AND "customerId"=${s.customerId} AND "releasedAt" IS NULL ORDER BY period,ordinal`;
    expect(assignments).toEqual(Array.from({length:lessons},(_,i)=>({period:Math.floor(i/8)+1,ordinal:i%8+1})));
    expect(await direct.coursePointEntry.count({where:{storeId:STORE,cardId,kind:"RESERVE",points:1}})).toBe(lessons);
    expect((await direct.coursePointCard.findUniqueOrThrow({where:{id:cardId}})).remaining).toBe(lessons);
    expect((await enroll(s.input)).result).toEqual({success:true,count:lessons});
    expect(await direct.courseBooking.count({where:{storeId:STORE,customerId:s.customerId}})).toBe(lessons);
  }finally{
    roundTripMs=0;state.nativeMusic=false;
    await direct.$executeRaw`UPDATE "StoreFeatureEntitlement" SET "featureKey"='business.fitness' WHERE "storeId"=${STORE}`;
  }
},45000);

it.skipIf(!adminUrl)("native music period shortage in the final slot rolls back bookings, holds and assignments",async()=>{
  await direct.$executeRaw`UPDATE "StoreFeatureEntitlement" SET "featureKey"='business.music' WHERE "storeId"=${STORE}`;
  state.nativeMusic=true;
  try{
    const s=await series(24,true,false);
    if(!("cardId" in s.input)||!s.input.cardId)throw Error("Missing paid fixture");
    const cardId=s.input.cardId;
    await direct.coursePointCard.update({where:{id:cardId},data:{musicTermSizes:[8,8,7],musicValidityDays:370}});
    expect((await enroll(s.input)).result).toMatchObject({success:false});
    expect(await direct.courseBooking.count({where:{storeId:STORE,customerId:s.customerId}})).toBe(0);
    expect(await direct.coursePointEntry.count({where:{storeId:STORE,cardId}})).toBe(0);
    const [{count}]=await direct.$queryRaw<Array<{count:bigint}>>`SELECT count(*) FROM "CourseMusicLessonAssignment" WHERE "storeId"=${STORE} AND "cardId"=${cardId}`;
    expect(Number(count)).toBe(0);
  }finally{
    state.nativeMusic=false;
    await direct.$executeRaw`UPDATE "StoreFeatureEntitlement" SET "featureKey"='business.fitness' WHERE "storeId"=${STORE}`;
  }
},30000);
