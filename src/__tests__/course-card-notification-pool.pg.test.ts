// Production incident (2026-12-18, 12-22, 12-27): every course low-balance and used-up reminder ended as
// 「發送結果未確認」 (5 of 5, none ever sent). The delivery holds the only pooled connection (connection_limit=1) in
// its store-locked transaction and then asked the outer client for the plan and LINE identity, waiting for its own
// connection until the 10 s pool timeout. Runs the real reminder on real PostgreSQL with production pool settings.
// Needs PLAN_REMINDER_POOL_PG_URL (a disposable database; a new schema is used). LINE is always simulated.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { PrismaClient as CoursePrismaClient } from "../../generated/course-client";

const baseUrl = process.env.PLAN_REMINDER_POOL_PG_URL;
const schema = `card_notice_pool_${Date.now()}`;
const STORE = "card-pool-store";
const url = (() => {
  if (!baseUrl) return "";
  const u = new URL(baseUrl);
  u.searchParams.set("schema", schema); u.searchParams.set("connection_limit", "1"); u.searchParams.set("pool_timeout", "3");
  return u.toString();
})();
const m = vi.hoisted(() => ({ main: null as unknown, course: null as unknown, push: vi.fn(), central: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, unstable_cache: <T>(fn: T) => fn }));
vi.mock("@/lib/db", () => ({ get prisma() { return m.main; } }));
vi.mock("@/lib/course-db", () => ({ get coursePrisma() { return m.course; } }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/base-url", () => ({ deriveBaseUrl: () => "https://example.test" }));
vi.mock("@/lib/feature-gate", () => ({ hasStoreFeature: async () => true }));
vi.mock("@/lib/runtime-env", () => ({ isPreviewExternalIntegrationBlocked: () => false }));
vi.mock("@/server/services/care-notice-quotes", () => ({ rememberDeliveredNoticeQuotesLater: async () => undefined }));
vi.mock("@/lib/line", () => ({
  pushMessage: m.push, pushSteamButlerMessage: m.central,
  probeStoreLineRecipient: async () => ({ status: "COMPATIBLE" }), probeSteamButlerLineRecipient: async () => ({ status: "COMPATIBLE" }),
}));

let main: PrismaClient, course: CoursePrismaClient;
beforeAll(async () => {
  if (!baseUrl) return;
  const admin = new PrismaClient({ datasourceUrl: baseUrl });
  await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  await admin.$disconnect();
  const ddlClient = new PrismaClient({ datasourceUrl: url.replace("connection_limit=1", "connection_limit=2") });
  for (const file of ["prisma/schema.prisma", "course-prisma/schema.prisma"]) {
    const ddl = execFileSync("node_modules/.bin/prisma", ["migrate", "diff", "--from-empty", "--to-schema-datamodel", file, "--script"], { encoding: "utf8", maxBuffer: 8000000 });
    for (const statement of ddl.split(";").map(s => s.trim()).filter(Boolean)) await ddlClient.$executeRawUnsafe(statement);
  }
  await ddlClient.$disconnect();
  m.main = main = new PrismaClient({ datasourceUrl: url }); m.course = course = new CoursePrismaClient({ datasourceUrl: url });
  await main.store.create({ data: { id: STORE, slug: STORE, name: "合成店", industryModule: "COURSE", plan: "GROWTH" } as never });
  await main.customer.create({ data: { id: "card-pool-person", storeId: STORE, name: "合成學員", phone: "0900000000", lineUserId: "U-synthetic", lineLinkStatus: "LINKED" } as never });
  await course.coursePointPlan.create({ data: { id: "card-pool-plan", storeId: STORE, name: "合成方案", points: 10, validDays: 90, unit: "SESSION", lowBalanceEnabled: true, lowBalanceThreshold: 2 } });
  for (const [id, remaining] of [["low", 1], ["used", 0]] as const) {
    await course.$executeRawUnsafe(`INSERT INTO "CoursePointCard"(id,"storeId","planId","nameSnapshot",unit,remaining,"requestKey","expiresAt") VALUES ($1,$2,'card-pool-plan','合成方案','SESSION',$3,$1,now()+interval '30 days')`, id, STORE, remaining);
    await course.$executeRawUnsafe(`INSERT INTO "CourseCardMember"("cardId","storeId","customerId") VALUES ($1,$2,'card-pool-person')`, id, STORE);
  }
}, 240000);
beforeEach(() => { m.push.mockReset(); m.central.mockReset(); });
afterAll(async () => {
  await course?.$disconnect();
  await main?.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await main?.$disconnect();
});

it.skipIf(!baseUrl)("low-balance and used-up reminders are delivered once without waiting for their own connection", async () => {
  const { runCourseLowBalanceReminders } = await import("@/server/services/course-low-balance-reminders");
  m.push.mockResolvedValue({ success: true });
  const started = Date.now();
  expect(await runCourseLowBalanceReminders(new Date(), STORE)).toEqual({ total: 2, sent: 2, skipped: 0, failed: 0 });
  expect(Date.now() - started).toBeLessThan(3000);
  expect(await main.messageLog.count({ where: { storeId: STORE, status: "SENT" } })).toBe(2);
  // Same card and phase again: never a second message.
  expect(await runCourseLowBalanceReminders(new Date(), STORE)).toMatchObject({ sent: 0, skipped: 2 });
  expect(m.push).toHaveBeenCalledTimes(2);
}, 60000);

it.skipIf(!baseUrl)("a LINE rejection keeps its real reason instead of an unconfirmed result", async () => {
  const { runCourseLowBalanceReminders } = await import("@/server/services/course-low-balance-reminders");
  await main.messageLog.deleteMany({ where: { storeId: STORE } });
  m.push.mockResolvedValue({ success: false, httpStatus: 429, error: "LINE API 429: monthly limit" });
  expect(await runCourseLowBalanceReminders(new Date(), STORE, ["low"])).toMatchObject({ failed: 1 });
  expect(await main.messageLog.findFirst({ where: { storeId: STORE } })).toMatchObject({ status: "FAILED", errorMessage: "LINE API 429: monthly limit" });
}, 60000);
