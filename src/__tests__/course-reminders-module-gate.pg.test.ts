// Reminders cron (2026-09-28〜12-02): in production, a course store with neither the fitness nor the music module
// made the LINE reminder feature check throw 「請先開通運動或音樂模組…」, which stopped the course reminder batch for
// every other store and marked the whole daily run FAILED. Real database, real feature gate, production mode.
// Run: STORE_AI_WORK_PG_TESTS=1 DATABASE_URL=... npx vitest run --config vitest.pg.config.ts <this file>
import { afterAll, beforeAll, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined }));
// Deployment metadata (main branch, production project) cannot exist in a test; the module activation rule and the
// feature gate itself run for real against the database.
vi.mock("../../scripts/sports-production-scope.mjs", () => ({ sportsProductionEnabled: () => false }));

const enabled = process.env.STORE_AI_WORK_PG_TESTS === "1";
const { prisma } = await import("@/lib/db");
const OFF = "gate-course-not-activated", ON = "gate-course-fitness";
const previousEnv = process.env.VERCEL_ENV;

beforeAll(async () => {
  if (!enabled) return;
  for (const id of [OFF, ON]) {
    await prisma.reminderRule.deleteMany({ where: { storeId: id } });
    await prisma.messageTemplate.deleteMany({ where: { storeId: id } });
    await prisma.storeFeatureEntitlement.deleteMany({ where: { storeId: id } });
    await prisma.store.deleteMany({ where: { id } });
    await prisma.store.create({ data: { id, slug: id, name: id, industryModule: "COURSE", plan: "GROWTH" } });
    await prisma.reminderRule.create({ data: { storeId: id, name: "課程前一日", triggerType: "COURSE_NEXT_DAY", isEnabled: true, channel: "LINE" } as never });
  }
  // The not-activated store also has course expiry reminders on. (The disposable database has no course-schema
  // tables, so the activated store's expiry path is covered by the unit tests instead.)
  await prisma.messageTemplate.create({ data: { id: `course-expiry-reminder-enabled:${OFF}`, storeId: OFF, name: "課程到期提醒", body: "enabled" } as never });
  // Created after the not-activated store, so the old code reached it only after the failing store.
  await prisma.storeFeatureEntitlement.create({ data: { storeId: ON, featureKey: "business.fitness", status: "ENABLED" } });
  process.env.VERCEL_ENV = "production";
});
afterAll(async () => {
  process.env.VERCEL_ENV = previousEnv;
  if (enabled) await prisma.$disconnect();
});

it.skipIf(!enabled)("the shared activation rule agrees with the gate: only the store without a module needs activation", async () => {
  const { courseStoresRequiringActivation } = await import("@/lib/sports-production-store");
  // Music alone activates; a fitness entitlement that is not ENABLED does not.
  const MUSIC = "gate-course-music", DISABLED = "gate-course-fitness-disabled";
  try {
    for (const [id, featureKey, status] of [[MUSIC, "business.music", "ENABLED"], [DISABLED, "business.fitness", "DISABLED"]] as const) {
      await prisma.storeFeatureEntitlement.deleteMany({ where: { storeId: id } });
      await prisma.store.deleteMany({ where: { id } });
      await prisma.store.create({ data: { id, slug: id, name: id, industryModule: "COURSE", plan: "GROWTH" } });
      await prisma.storeFeatureEntitlement.create({ data: { storeId: id, featureKey, status } });
    }
    expect([...await courseStoresRequiringActivation([OFF, ON, MUSIC, DISABLED, "missing-store"])].sort()).toEqual([DISABLED, OFF].sort());
    const { hasStoreFeature } = await import("@/lib/feature-gate");
    await expect(hasStoreFeature(DISABLED, "line_reminder" as never)).rejects.toThrow("請先開通運動或音樂模組");
  } finally {
    for (const id of [MUSIC, DISABLED]) {
      await prisma.storeFeatureEntitlement.deleteMany({ where: { storeId: id } });
      await prisma.store.deleteMany({ where: { id } });
    }
  }
});

it.skipIf(!enabled)("the root cause: in production the feature check throws for a course store without a module", async () => {
  const { hasStoreFeature } = await import("@/lib/feature-gate");
  await expect(hasStoreFeature(OFF, "line_reminder" as never)).rejects.toThrow("請先開通運動或音樂模組");
});

it.skipIf(!enabled)("course reminders skip the not-activated store and still process the activated one", async () => {
  const { runCourseReminders } = await import("@/server/services/course-reminders");
  // A fixed time before the 18:00 cutoff: candidate loading (course-schema tables, absent in this database) is out of
  // scope here, so the result never depends on when CI runs (Codex P2).
  const morning = new Date("2026-12-02T09:00:00+08:00");
  const results = [await runCourseReminders(morning, OFF), await runCourseReminders(morning, ON), await runCourseReminders(morning)];
  // Next-day rule and expiry setting of the not-activated store are both skipped with a reason, never thrown, and
  // never counted as a store failure (so the 18:30 retry is not triggered by it).
  expect(results[0]).toMatchObject({ failed: 0, failedStores: 0 });
  expect(results[0].stores).toEqual([
    { storeId: OFF, batch: "NEXT_DAY", status: "SKIPPED", reason: expect.stringContaining("未開通運動或音樂模組") },
    { storeId: OFF, batch: "EXPIRY", status: "SKIPPED", reason: expect.stringContaining("未開通運動或音樂模組") },
  ]);
  expect(results[1]).toMatchObject({ failedStores: 0, stores: [{ storeId: ON, batch: "NEXT_DAY", status: "PROCESSED" }] });
  // The whole batch (all stores) completes; the not-activated store is reported, not fatal.
  expect(results[2].failedStores).toBe(0);
  expect(results[2].stores).toEqual(expect.arrayContaining([
    { storeId: OFF, batch: "NEXT_DAY", status: "SKIPPED", reason: expect.any(String) },
    { storeId: ON, batch: "NEXT_DAY", status: "PROCESSED" },
  ]));
});

it.skipIf(!enabled)("18:30 retry: a PARTIAL run is retried only when a course store really failed, never for module skips", async () => {
  const { decideReminderRetry } = await import("@/server/reminder-cron-retry");
  const { runCourseReminders } = await import("@/server/services/course-reminders");
  const { dayRange } = await import("@/lib/date-utils");
  // A dedicated day so other suites' cron rows cannot interfere.
  const day = "2030-01-15", retryAt = new Date(`${day}T18:30:00+08:00`), mainAt = new Date(`${day}T18:00:00+08:00`);
  const range = dayRange(day);
  const clear = () => prisma.cronRunLog.deleteMany({ where: { jobName: "reminders", startedAt: { gte: range.start, lte: range.end } } });
  const record = async (courseReminders: unknown) => {
    await clear();
    return prisma.cronRunLog.create({ data: { jobName: "reminders", startedAt: mainAt, finishedAt: mainAt, status: "PARTIAL", summary: { courseReminders } as never } });
  };
  try {
    // Real summary of a run where the only course issue is the not-activated store.
    const skippedOnly = await runCourseReminders(new Date("2026-12-02T09:00:00+08:00"), OFF);
    await record(skippedOnly);
    expect(await decideReminderRetry(retryAt)).toMatchObject({ action: "noop", reason: "ALREADY_PARTIAL" });
    // Same run, but one activated store's batch threw: the backup run retries it (sent messages are deduplicated).
    const failedRun = await record({ ...skippedOnly, failedStores: 1, stores: [...skippedOnly.stores, { storeId: ON, batch: "NEXT_DAY", status: "FAILED", reason: "timeout" }] });
    expect(await decideReminderRetry(retryAt)).toEqual({ action: "retry", reason: "PRIOR_COURSE_STORE_FAILED", retryOf: failedRun.id });
  } finally {
    await clear();
  }
});

it.skipIf(!enabled).each(["runDailyActionDigest", "runStoreManagerReports"] as const)("%s leaves out a course store the module gate rejects instead of failing every day", async (job) => {
  const notify = vi.fn(async () => ({ status: "skipped", reason: "recipient_not_configured" }));
  vi.doMock("@/server/services/store-manager-line-notifications", () => ({ notifyStoreManagerOnLine: notify }));
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const { dailyTodoCounts } = await import("@/server/services/daily-todo");
    // The read that used to fail: production mode, real gate.
    await expect(dailyTodoCounts("course", OFF, new Date())).rejects.toThrow("請先開通運動或音樂模組");
    const scanned = vi.spyOn(prisma.store, "findMany");
    await (await import("@/server/services/daily-action-digest"))[job]();
    const stores = await scanned.mock.results[0].value as Array<{ id: string }>;
    expect(stores.map((s) => s.id)).toContain(ON);
    expect(stores.map((s) => s.id)).not.toContain(OFF);
    expect(JSON.stringify(errors.mock.calls)).not.toContain(OFF);
    scanned.mockRestore();
  } finally { errors.mockRestore(); vi.doUnmock("@/server/services/store-manager-line-notifications"); }
});
