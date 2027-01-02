import {courseCompensationTestSchema} from "./helpers/course-compensation-test-schema";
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
import { PrismaClient as MainPrismaClient } from "@prisma/client";
import { installAuditOutboxTestSchema } from "./helpers/audit-outbox-test-schema";
import { withExplicitRelationJoins } from "@/lib/explicit-relation-joins";
import { startLatencyProxy } from "./helpers/latency-proxy";
import { isOwnedTestSocket } from "./helpers/owned-test-socket.mjs";

const adminUrl = process.env.ENROLL_SERIES_POOL_PG_URL;
const database = `enroll_series_${randomUUID().slice(0, 8)}_test`;
const STORE = "enroll-series-store", SUBJECT = "enroll-subject";
const state = vi.hoisted(() => ({ main: null as unknown, course: null as unknown, quota: 100000, nativeMusic:false, realAuth:false, claims:null as Record<string,unknown>|null, route:null as string|null }));
const bound = (key: "main" | "course") => new Proxy({}, { get: (_t, name) => {
  const value = Reflect.get(state[key] as object, name);
  return typeof value === "function" ? value.bind(state[key]) : value;
} });
vi.mock("@/lib/db", () => ({ prisma: bound("main") }));
vi.mock("@/lib/course-db", () => ({ coursePrisma: bound("course") }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, unstable_cache: <T>(fn: T) => fn }));
vi.mock("next/server", () => ({ after: () => undefined }));
vi.mock("@/lib/error-logger", () => ({ logError: vi.fn(), categorizeError: () => "UNKNOWN" }));
vi.mock("@/lib/feature-gate", async original => {
  const actual=await original<typeof import("@/lib/feature-gate")>();
  return {...actual,getStoreLimitsByStoreId:async (storeId:string)=>state.realAuth?actual.getStoreLimitsByStoreId(storeId):({maxMonthlyBookings:state.quota})};
});
vi.mock("@/server/services/course-coach-notification-kick", () => ({ kickCoachNotifications: () => undefined }));
// Signed-session transport is the only identity boundary substituted in the role case.
// Actual session, permission, store-scope, subscription and industry-module guards run.
vi.mock("@/lib/auth",()=>({auth:async()=>state.claims?{user:state.claims}:null}));
vi.mock("next/headers",()=>({
  cookies:async()=>({get:()=>undefined}),
  headers:async()=>({get:(key:string)=>key==="x-next-pathname"&&state.route?`/s/${state.route}/admin/dashboard/courses`:key==="x-store-slug"?state.route:null}),
}));
vi.mock("@/lib/subscription-guard",async original=>{
  const actual=await original<typeof import("@/lib/subscription-guard")>();
  return {...actual,assertStoreSubscriptionWritable:async(...args:Parameters<typeof actual.assertStoreSubscriptionWritable>)=>{if(state.realAuth)await actual.assertStoreSubscriptionWritable(...args);},
    isStoreSubscriptionWriteBlocked:async(...args:Parameters<typeof actual.isStoreSubscriptionWriteBlocked>)=>state.realAuth?actual.isStoreSubscriptionWriteBlocked(...args):false};
});
// Session authorization only; courseTransaction (lock, 15 s limit) stays real.
vi.mock("@/server/services/course-access", async original => {
  const actual=await original<typeof import("@/server/services/course-access")>();
  return {...actual,courseManager:async (...args:Parameters<typeof actual.courseManager>)=>state.realAuth?actual.courseManager(...args):({storeId:"enroll-series-store",user:{id:"manager",name:"隔離店長",role:"OWNER"}})};
});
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
  await ddl.query(courseCompensationTestSchema());
  await ddl.query(`
    CREATE TABLE "Store" (id text PRIMARY KEY,"industryModule" text DEFAULT 'COURSE',"operatingStatus" text DEFAULT 'ACTIVE',slug text);
    CREATE TABLE "Customer" (id text PRIMARY KEY,"storeId" text,name text,"mergedIntoCustomerId" text,UNIQUE(id,"storeId"));
    CREATE TABLE "Staff" (id text PRIMARY KEY,"storeId" text,status text,"courseCoachEnabled" boolean,"courseQualificationsConfirmed" boolean,"courseQualifiedTemplateIds" text[]);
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
  const first = Date.UTC(2099, 0, 5, 2);
  const room=await direct.courseRoom.create({data:{storeId:STORE,name:`合成教室 ${id}`}});
  const sessionIds = Array.from({ length: lessons }, (_, i) => `${id}-${String(i).padStart(3, "0")}`);
  await direct.courseSession.createMany({ data: sessionIds.map((sessionId, i) => {
    const startsAt = new Date(first + i * 7 * 86400000);
    return { id: sessionId, storeId: STORE, templateId: template, roomId: room.id, coachId: `coach-${id}`, nameSnapshot: "合成課程", startsAt, endsAt: new Date(+startsAt + 3600000), pointCost: 1, capacity: 8, requestKey: id, requestIndex: i, createdById: "manager" };
  }) });
  if (sports) await direct.$executeRaw`INSERT INTO "SportsStagingSessionRule" SELECT unnest(${sessionIds}::text[]),${STORE},'WEEKLY','OPEN',NULL,0,'{}'::jsonb`;
  if (withCard) {
    await direct.coursePointPlan.create({ data: { id: `plan-${id}`, storeId: STORE, name: `合成方案 ${id}`, unit: "SESSION", points: lessons, validDays: 90, templateIds: [template] } });
    await direct.coursePointCard.create({ data: { id: `card-${id}`, storeId: STORE, planId: `plan-${id}`, nameSnapshot: "合成方案", unit: "SESSION", remaining: lessons, expiresAt: new Date("2200-01-01"), templateIds: [template], requestKey: `purchase-${id}`, members: { create: { customerId } } } });
  }
  return { customerId, sessionIds, input: { sessionId: sessionIds[0], customerId, sessionIds, requestKey: randomUUID(), ...(withCard ? { cardId: `card-${id}` } : { autoCard: true }) } };
}
async function enroll(input: unknown) {
  // Clear synchronously BEFORE the first await: otherwise untilLocked() can
  // observe the preceding test's lock while the dynamic import is still pending.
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
const untilLocked = async () => { const until=performance.now()+5000; while (!queries.some(q => q.includes('FROM "Store"') && q.includes("FOR UPDATE"))) { if(performance.now()>until)throw Error("Enrollment did not obtain the store lock"); await new Promise(resolve => setTimeout(resolve, 5)); } };

it.skipIf(!adminUrl).each([false, true])("adding a learner checks the catalog and module once, however many lessons (paid plan: %s)", async card => {
  const short = await series(4, card), long = await series(12, card);
  const four = await enroll(short.input), twelve = await enroll(long.input);
  expect(four.result).toEqual({ success: true, count: 4 });
  expect(twelve.result).toEqual({ success: true, count: 12 });
  // Two different catalog statements (lesson rules, ongoing series), each exactly once per transaction.
  expect([catalogChecks(four.queries), catalogChecks(twelve.queries)]).toEqual([2, 2]);
  expect(twelve.mainQueries).toBe(four.mainQueries);
  // Was 22 and 30 queries per lesson, plus two to three on the main client's connection.
  expect((twelve.queries.length - four.queries.length) / 8).toBeLessThanOrEqual(card ? 2 : 1);
  const saved = await direct.courseBooking.findMany({ where: { storeId: STORE, customerId: long.customerId } });
  expect(saved.map(b => b.sessionId).sort()).toEqual(long.sessionIds);
  expect(await direct.coursePointEntry.count({ where: { storeId: STORE, bookingId: { in: saved.map(b => b.id) }, kind: "RESERVE" } })).toBe(card ? 12 : 0);
}, 30000);

it.skipIf(!adminUrl)("late plan binding captures only missing fee rules in one pooled transaction for the whole series", async () => {
  const s = await series(4, true);
  if(!("cardId" in s.input)||!s.input.cardId)throw Error("Missing paid fixture");
  const card = await direct.coursePointCard.findUniqueOrThrow({where:{id:s.input.cardId}});
  const sessions = await direct.courseSession.findMany({where:{id:{in:s.sessionIds}}});
  const initial = {mode:"SHARE",value:60,calculationVersion:3,planRuleVersion:1,planRules:{previous:{mode:"SHARE",value:70}}};
  await direct.courseCompensationSnapshot.createMany({data:sessions.map(session=>({
    sessionId:session.id,storeId:STORE,staffId:session.coachId,revision:1,durationMinutes:60,rule:initial,
  }))});
  await direct.$executeRaw`INSERT INTO "CourseTeacherCompensationSetting" ("storeId","staffId","subjectRules") VALUES (${STORE},${sessions[0].coachId},${JSON.stringify({[`plan:${card.planId}`]:{mode:"SHARE",value:60}})}::jsonb)`;
  const result = await enroll(s.input);
  expect(result.result).toEqual({success:true,count:4});
  expect(result.queries.filter(q=>q.includes('UPDATE "CourseCompensationSnapshot"'))).toHaveLength(1);
  const read=()=>direct.courseCompensationSnapshot.findMany({where:{sessionId:{in:s.sessionIds}}});
  const captured=await read();
  expect(captured).toHaveLength(4);
  for(const snap of captured)expect(snap.rule).toEqual({...initial,planRules:{...initial.planRules,[card.planId]:{mode:"SHARE",value:60}}});
  await direct.$executeRaw`UPDATE "CourseTeacherCompensationSetting" SET "subjectRules"=${JSON.stringify({[`plan:${card.planId}`]:{mode:"SHARE",value:80}})}::jsonb WHERE "storeId"=${STORE} AND "staffId"=${sessions[0].coachId}`;
  await enroll(s.input);
  expect(await read()).toEqual(captured);
  expect(await direct.courseBooking.count({where:{customerId:s.customerId}})).toBe(4);
},30000);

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
  [24, false], [24, true], [48, false], [48, true], [96,true], [100,true],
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
  // Guard against a false pass if prior lock telemetry or an idle connection was observed.
  expect(readResults.every(r=>r.status==="fulfilled"&&r.value.elapsedMs>=saved.ms*0.5)).toBe(true);
  // Real 10 ms RTT fixture, fixed query budget and full durable result, not a spinner or an increased timeout.
  expect(saved.queries.length).toBeLessThanOrEqual((paid?2:1)*lessons+55);
  expect(saved.ms).toBeLessThanOrEqual(lessons===24?1500:lessons===48?2000:5000);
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

it.skipIf(!adminUrl).each([24, 48, 100])("music course: %i paid lessons with concurrent reads and exactly one hold per lesson", async (lessons) => {
  await direct.$executeRaw`UPDATE "StoreFeatureEntitlement" SET "featureKey"='business.music' WHERE "storeId"=${STORE}`;
  try {
    const s = await series(lessons, true, false);
    if (!("cardId" in s.input) || !s.input.cardId) throw Error("Missing paid fixture");
    const cardId = s.input.cardId;
    roundTripMs = 10;
    const saving = enroll(s.input);
    await untilLocked();
    const readStarted=performance.now();
    const reads = Promise.allSettled(Array.from({ length: 5 }, async () => ({count:await course.courseSession.count({ where: { storeId: STORE } }), elapsedMs:Math.round(performance.now()-readStarted)})));
    const saved = await saving;
    const readResults = await reads;
    console.info("[long-music-series-acceptance]", { lessons, saveMs: saved.ms, failedReads: readResults.filter(r => r.status === "rejected").length, readMs:readResults.map(r=>r.status==="fulfilled"?r.value.elapsedMs:"failed"),queries: saved.queries.length });
    expect(saved.result).toEqual({ success: true, count: lessons });
    expect(readResults.every(r=>r.status==="fulfilled"&&r.value.elapsedMs>=saved.ms*0.5)).toBe(true);
    expect(saved.queries.length).toBeLessThanOrEqual(2*lessons+55);
    expect(saved.ms).toBeLessThanOrEqual(lessons===24?1500:lessons===48?2000:5000);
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

it.skipIf(!adminUrl).each([24,48,96])("native music period allocation: %i lessons preserves every original slot, including first-use validity",async lessons=>{
  await direct.$executeRaw`UPDATE "StoreFeatureEntitlement" SET "featureKey"='business.music' WHERE "storeId"=${STORE}`;
  state.nativeMusic=true;
  try{
    const s=await series(lessons,true,false);
    if(!("cardId" in s.input)||!s.input.cardId)throw Error("Missing paid fixture");
    const cardId=s.input.cardId;
    await direct.coursePointCard.update({where:{id:cardId},data:{musicTermSizes:Array.from({length:lessons/8},()=>8),musicValidityDays:lessons>48?800:370}});
    roundTripMs=10;
    const saving=enroll(s.input);
    await untilLocked();
    const readStarted=performance.now();
    const reads=Promise.allSettled(Array.from({length:5},async()=>({count:await course.courseSession.count({where:{storeId:STORE}}),elapsedMs:Math.round(performance.now()-readStarted)})));
    const saved=await saving;
    const readResults=await reads;
    console.info("[long-native-music-series-acceptance]",{lessons,saveMs:saved.ms,queries:saved.queries.length,failedReads:readResults.filter(r=>r.status==="rejected").length,readMs:readResults.map(r=>r.status==="fulfilled"?r.value.elapsedMs:"failed")});
    expect(saved.result).toEqual({success:true,count:lessons});
    expect(readResults.every(r=>r.status==="fulfilled"&&r.value.elapsedMs>=saved.ms*0.5)).toBe(true);
    expect(saved.queries.length).toBeLessThanOrEqual(3*lessons+65);
    // 96 slots may legitimately cross the 3s warning; must not reach the existing 10s pool limit.
    expect(saved.ms).toBeLessThanOrEqual(lessons===24?1500:lessons===48?2000:5000);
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



// Independent accounting oracle: expected values come from the purchased fixture
// and specified operations, not the production balance/summary calculation.
it.skipIf(!adminUrl)("native reservation, actual debit and release reconcile to the independent SQL ledger",async()=>{
  const s=await series(24,true);
  if(!("cardId" in s.input)||!s.input.cardId)throw Error("Missing finance fixture");
  const cardId=s.input.cardId;
  await direct.coursePointEntry.create({data:{storeId:STORE,cardId,kind:"GRANT",points:24,actorUserId:"manager"}});
  expect((await enroll(s.input)).result).toEqual({success:true,count:24});
  const rows=await direct.courseBooking.findMany({where:{storeId:STORE,customerId:s.customerId},orderBy:{sessionId:"asc"}});
  expect(rows).toHaveLength(24);
  const {courseTransaction}=await import("@/server/services/course-access");
  const {settleCourseBooking}=await import("@/server/services/course-booking");
  const actor={storeId:STORE,userId:"manager",name:"合成店長"};
  const settle=(bookingId:string,target:"ATTENDED"|"CANCELLED")=>courseTransaction(STORE,tx=>settleCourseBooking(tx,actor,bookingId,target,"DEDUCTED",{suppressNotice:true}));
  await settle(rows[0].id,"ATTENDED");
  await settle(rows[0].id,"ATTENDED"); // retry must not debit twice
  await settle(rows[1].id,"ATTENDED");
  await settle(rows[2].id,"CANCELLED");
  await settle(rows[2].id,"CANCELLED"); // retry must not release twice
  const finance=await direct.$queryRawUnsafe<Array<{kind:string;entries:number;points:number}>>(
    'SELECT kind,count(*)::int entries,sum(points)::int points FROM "CoursePointEntry" WHERE "storeId"=$1 AND "cardId"=$2 GROUP BY kind ORDER BY kind',STORE,cardId);
  expect(finance).toEqual([{kind:"DEBIT",entries:2,points:2},{kind:"GRANT",entries:1,points:24},{kind:"RELEASE",entries:1,points:1},{kind:"RESERVE",entries:24,points:24}]);
  const [balance]=await direct.$queryRawUnsafe<Array<{remaining:number;held:number;available:number}>>(
    "SELECT c.remaining,(SELECT count(*)::int FROM \"CourseBooking\" b WHERE b.\"cardId\"=c.id AND b.\"storeId\"=c.\"storeId\" AND b.status='RESERVED') held,c.remaining-(SELECT COALESCE(sum(b.\"pointCost\"),0)::int FROM \"CourseBooking\" b WHERE b.\"cardId\"=c.id AND b.\"storeId\"=c.\"storeId\" AND b.status='RESERVED') available FROM \"CoursePointCard\" c WHERE c.id=$1 AND c.\"storeId\"=$2",cardId,STORE);
  expect(balance).toEqual({remaining:22,held:21,available:1});
  const audit=await direct.$queryRawUnsafe<Array<{n:number}>>("SELECT count(*)::int n FROM \"OperationAuditOutbox\" WHERE payload->>'targetType'='CourseBooking' AND payload->>'action'='CREATE' AND payload->>'targetId'=ANY($1::text[])",rows.map(b=>b.id));
  expect(audit).toEqual([{n:24}]);
  // Replay after attendance/cancellation must remain the original immutable enrollment, not recreate holds.
  expect((await enroll(s.input)).result).toEqual({success:true,count:24});
  expect(await direct.coursePointEntry.count({where:{storeId:STORE,cardId}})).toBe(28);
  console.info("[independent-finance-acceptance]",{grant:24,reserved:24,debit:2,release:1,remaining:22,held:21,available:1});
},45000);

// Native authorization: create actual User/Staff/StaffPermission/Store rows using
// the exact main Prisma schema in a second disposable database. A synthetic
// signed-session result substitutes only Auth.js transport; all application
// authorization code and scoped course transactions are the real functions.
it.skipIf(!adminUrl)("native roles and store isolation: owner, permitted manager, denied staff/customer/inactive/foreign and child read-only",async()=>{
  const authDatabase=database.replace("_test","_auth_test");
  const admin=new Client({connectionString:adminUrl});
  let authDb:MainPrismaClient|undefined;
  await admin.connect();
  try{
    await admin.query('CREATE DATABASE "'+authDatabase+'"');
    const url=new URL(adminUrl!);
    url.pathname="/"+authDatabase;
    const ddl=new Client({connectionString:url.toString()});
    await ddl.connect();
    try{
      await ddl.query(execFileSync("node_modules/.bin/prisma",["migrate","diff","--from-empty","--to-schema-datamodel","prisma/schema.prisma","--script"],{encoding:"utf8",maxBuffer:8*1024*1024}));
    }finally{await ddl.end();}
    authDb=new MainPrismaClient({datasourceUrl:url.toString()});
    const foreign="enroll-foreign-store",parent="enroll-parent-store";
    const stores=[{id:parent,slug:"qa-parent"},{id:foreign,slug:"qa-foreign"},{id:STORE,slug:"qa-own",parentStoreId:parent}];
    const {FEATURES}=await import("@/lib/feature-flags");
    for(const store of stores){
      await authDb.store.create({data:{...store,name:"合成測試店",industryModule:"COURSE",maxMonthlyBookingsOverride:100000}});
      await authDb.storeFeatureEntitlement.createMany({data:[{storeId:store.id,featureKey:"business.fitness"},{storeId:store.id,featureKey:FEATURES.BASIC_BOOKING},{storeId:store.id,featureKey:FEATURES.MULTI_STORE}]});
    }
    await direct.$executeRawUnsafe('INSERT INTO "Store"(id) VALUES ($1),($2)',foreign,parent);
    type Role="OWNER"|"MANAGER"|"STAFF"|"CUSTOMER";
    const actor=async (id:string,role:Role,storeId:string,grant:boolean,inactive=false)=>{
      const user=await authDb!.user.create({data:{id,name:"合成演員",role}});
      const staff=role==="CUSTOMER"?null:await authDb!.staff.create({data:{id:"staff-"+id,userId:user.id,storeId,displayName:"合成員工",status:inactive?"INACTIVE":"ACTIVE"}});
      if(staff&&grant)await authDb!.staffPermission.create({data:{staffId:staff.id,permission:"booking.create",granted:true}});
      return {id:user.id,name:user.name,role:user.role,staffId:staff?.id??null,customerId:null,storeId,storeSlug:stores.find(s=>s.id===storeId)!.slug};
    };
    const owner=await actor("qa-owner","OWNER",STORE,false);
    const manager=await actor("qa-manager","MANAGER",STORE,true);
    const ungranted=await actor("qa-ungranted","STAFF",STORE,false);
    const customer=await actor("qa-customer","CUSTOMER",STORE,false);
    const inactive=await actor("qa-inactive","MANAGER",STORE,true,true);
    const outsider=await actor("qa-foreign-manager","MANAGER",foreign,true);
    const parentOwner=await actor("qa-parent-owner","OWNER",parent,false);
    state.main=authDb;state.realAuth=true;
    const attempt=async (claims:Record<string,unknown>,route:string,success:boolean,denial?:string)=>{
      const s=await series(2,true);
      state.claims={...claims};state.route=route;
      const result=(await enroll(s.input)).result;
      expect(result.success,JSON.stringify({actor:claims.id,route,result})).toBe(success);
      if(denial)expect(result).toMatchObject({success:false,error:expect.stringContaining(denial)});
      const bookings=await direct.courseBooking.findMany({where:{customerId:s.customerId}});
      expect(bookings).toHaveLength(success?2:0);
      if(success)expect(bookings.every(b=>b.storeId===STORE&&b.operatorUserId===claims.id)).toBe(true);
      if(!("cardId" in s.input)||!s.input.cardId)throw Error("Missing role fixture");
      expect(await direct.coursePointEntry.count({where:{cardId:s.input.cardId}})).toBe(success?2:0);
    };
    // Authorized writes and denial before any bookings, ledgers or foreign changes.
    await attempt(owner,"qa-own",true);
    await attempt(manager,"qa-own",true);
    await attempt(ungranted,"qa-own",false,"目前無法完成此操作");
    await attempt(customer,"qa-own",false,"目前無法完成此操作");
    await attempt(inactive,"qa-own",false,"本店工作權限已停用");
    await attempt(outsider,"qa-foreign",false,"找不到可加入的本堂課程"); // payload belongs to own store, not the authorized foreign store
    await attempt(outsider,"qa-own",false,"店舖不存在、已停用或無權存取"); // forged route
    await attempt(parentOwner,"qa-own",false,"子店查看模式僅供查閱"); // permitted descendant read is not write authority
    console.info("[native-role-acceptance]",{authorized:2,denied:6,actualPermissionAndScope:true});
  }finally{
    state.realAuth=false;state.claims=null;state.route=null;state.main=main;
    await authDb?.$disconnect();
    await admin.query('DROP DATABASE IF EXISTS "'+authDatabase+'" WITH (FORCE)');
    await admin.end();
  }
},120000);

it.skipIf(!adminUrl)("the existing 100-lesson action boundary rejects 101 without writing bookings or holds",async()=>{
 const s=await series(101,true);
 expect((await enroll(s.input)).result).toMatchObject({success:false});
 expect(await direct.courseBooking.count({where:{customerId:s.customerId}})).toBe(0);
 if(!("cardId" in s.input)||!s.input.cardId)throw Error("Missing 101 fixture");
 expect(await direct.coursePointEntry.count({where:{cardId:s.input.cardId}})).toBe(0);
},30000);

it.skipIf(!adminUrl)("legacy calendar qualification reads use one batch of authorized coaches with a single real PostgreSQL connection",async()=>{
  const {coursePrisma}=await import("@/lib/course-db");
  const {withCourseCalendarRead,courseCalendarRead}=await import("@/server/services/course-calendar-read-scope");
  const {readCourseSessionDetail}=await import("@/server/queries/course-session-detail");
  const {collectCalendarRosters}=await import("@/server/services/calendar-roster-preload");
  const {sportsCardCoachCheck}=await import("@/server/services/sports-card-coach");
  const marker=randomUUID(),store=STORE,otherStore="other-"+marker,coaches=Array.from({length:12},(_,i)=>marker+"-"+i);
  const allowed=await templateId(),denied=marker+"-denied",ids=Array.from({length:153},(_,i)=>marker+"-class-"+i);
  const foreignId=marker+"-foreign",notVisible=marker+"-not-visible";
  await direct.courseTemplate.create({data:{id:denied,storeId:store,musicSubjectId:SUBJECT,name:marker+" denied",durationMinutes:60,pointCost:1,capacity:8}});
  for(const [i,id] of coaches.entries()){
    await direct.$executeRaw`INSERT INTO "Staff" VALUES (${id},${store},${i===1?'INACTIVE':'ACTIVE'},${i!==2},${i!==3},ARRAY[${allowed}]::text[])`;
  }
  // Other-store and same-store-but-not-visible coaches must not be returned by the batch.
  await direct.$executeRaw`INSERT INTO "Staff" VALUES (${foreignId},${otherStore},'ACTIVE',true,true,ARRAY[${allowed}]::text[]),(${notVisible},${store},'ACTIVE',true,true,ARRAY[${allowed}]::text[])`;
  await direct.courseSession.createMany({data:ids.map((id,i)=>{
    const startsAt=new Date(Date.UTC(2190,0,1,0)+i*7200000);
    return {id,storeId:store,templateId:i%5===0?denied:allowed,roomId:"room",coachId:coaches[i%12],nameSnapshot:"synthetic calendar",startsAt,endsAt:new Date(+startsAt+3600000),pointCost:1,capacity:8,requestKey:marker,requestIndex:i,createdById:"manager"};
  })});
  const original={kind:"plan",durationMinutes:60,trialPrice:null,trialDuration:null,providerIds:["old-coach"]};
  const legacy={chargeSettingsSnapshot:original,plan:{chargeSettings:{...original,providerScope:"QUALIFIED",providerIds:[]}}};
  const matches=(list:string[])=>list.filter(q=>q.includes('"courseQualifiedTemplateIds"')&&q.includes('"Staff"')).length;
  // Prisma query events may arrive after the query promise resolves. Fence each
  // sample on this same single connection, outside the measured interval. Wait
  // for the marker, never for a desired count (duplicates must still fail).
  const flushQueryEvents=async()=>{
    const start=queries.length;
    await coursePrisma.$queryRaw`SELECT 1 AS "calendar_sample_end"`;
    await vi.waitFor(()=>expect(queries.slice(start).some(q=>q.includes('"calendar_sample_end"'))).toBe(true));
  };
  const expected=(i:number)=>i%12!==1&&i%12!==2&&i%12!==3&&i%5!==0;
  try{
    roundTripMs=6;
    for(const n of [24,48,153]){
      const visible=ids.slice(0,n);
      const read=async(id:string,check:ReturnType<typeof sportsCardCoachCheck>)=>{
        const session=await readCourseSessionDetail(store,id);
        if(!session)throw new Error("Missing synthetic real course session");
        return {success:true as const,data:await check(legacy,session)};
      };
      // All three approaches share the same real session query and preserve the same template decisions.
      queries=[];const start=performance.now();
      const before=await withCourseCalendarRead(store,visible,()=>collectCalendarRosters(visible,id=>read(id,sportsCardCoachCheck(coursePrisma,store))));
      const beforeMs=performance.now()-start;
      await flushQueryEvents();expect(matches(queries)).toBe(n);
      queries=[];const middleAt=performance.now(),perCoach=sportsCardCoachCheck(coursePrisma,store);
      const middle=await withCourseCalendarRead(store,visible,()=>collectCalendarRosters(visible,id=>read(id,perCoach)));
      const middleMs=performance.now()-middleAt;
      await flushQueryEvents();expect(matches(queries)).toBe(12);
      queries=[];const at=performance.now();
      const after=await withCourseCalendarRead(store,visible,()=>collectCalendarRosters(visible,id=>read(id,sportsCardCoachCheck(coursePrisma,store,id))));
      const afterMs=performance.now()-at;
      expect(after).toEqual(before);expect(after).toEqual(middle);expect(Object.values(after)).toEqual(visible.map((_,i)=>expected(i)));
      await flushQueryEvents();
      expect(matches(queries)).toBe(1);
      expect(queries.filter(q=>q.includes('FROM "public"."CourseSession"')||q.includes('FROM "CourseSession"'))).toHaveLength(1);
      console.info("[calendar-coach-qualification-isolated]",{classes:n,beforeQueries:n,perCoachQueries:12,afterQueries:1,beforeMs:Math.round(beforeMs),perCoachMs:Math.round(middleMs),afterMs:Math.round(afterMs)});
      expect(afterMs).toBeLessThan(middleMs);expect(afterMs).toBeLessThan(beforeMs);
    }
    const id=ids[12],check=(s:string,sessionId:string,reader=coursePrisma,coachId=coaches[0])=>sportsCardCoachCheck(reader,s,sessionId)(legacy,{coachId,templateId:allowed});
    queries=[];
    await Promise.all([
      withCourseCalendarRead(store,[id],async()=>{
        expect(await check(store,id)).toBe(true);expect(await check(store,id)).toBe(true);
        expect(await check(store,id,coursePrisma,notVisible)).toBe(false);
        expect(await check(store,id,coursePrisma,foreignId)).toBe(false);
        expect(courseCalendarRead(coursePrisma,store,id)!.sharedReadTimings().find(row=>row.stage==="sports-coach-qualifications")).toMatchObject({uses:4,ok:true});
      }),
      withCourseCalendarRead(otherStore,[id],async()=>{expect(await check(otherStore,id,coursePrisma,foreignId)).toBe(false);}),
    ]);
    await flushQueryEvents();
    expect(matches(queries)).toBe(1); // otherStore has no authorized session, thus no Staff read.
    await direct.$executeRaw`UPDATE "Staff" SET "courseQualificationsConfirmed"=false WHERE id=${coaches[0]}`;
    expect(await withCourseCalendarRead(store,[id],()=>check(store,id))).toBe(false);
    await direct.$executeRaw`UPDATE "Staff" SET "courseQualificationsConfirmed"=true WHERE id=${coaches[0]}`;
    await flushQueryEvents();
    queries=[];
    await withCourseCalendarRead(store,[id],async()=>{
      await coursePrisma.$transaction(async tx=>{
        const readTx=()=>sportsCardCoachCheck(tx,store,id)(legacy,{coachId:coaches[0],templateId:allowed});
        expect(await readTx()).toBe(true);expect(await readTx()).toBe(true);
      });
      await flushQueryEvents();
      expect(matches(queries)).toBe(2);
      expect(queries.filter(q=>q.includes('FROM "public"."CourseSession"')||q.includes('FROM "CourseSession"'))).toHaveLength(0);
      expect(await check(store,id)).toBe(true);
      expect(await check(store,ids[24])).toBe(true); // outside scope cannot reuse the batch
    });
    await flushQueryEvents();
    expect(matches(queries)).toBe(4);
  }finally{
    roundTripMs=0;
    await direct.courseSession.deleteMany({where:{id:{in:ids}}});
    await direct.courseTemplate.deleteMany({where:{id:denied}});
    await direct.$executeRaw`DELETE FROM "Staff" WHERE id=ANY(${[...coaches,foreignId,notVisible]}::text[])`;
  }
},60000);
