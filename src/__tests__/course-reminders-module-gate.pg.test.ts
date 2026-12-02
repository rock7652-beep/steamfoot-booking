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
  // Next-day rule and expiry setting of the not-activated store are both skipped, never thrown.
  expect(results[0]).toMatchObject({ storesNotActivated: 2, storeErrors: 0, failed: 0 });
  expect(results[1]).toMatchObject({ storesNotActivated: 0, storeErrors: 0 });
  // The whole batch (all stores) completes; the not-activated store is counted, not fatal.
  expect(results[2].storesNotActivated).toBeGreaterThanOrEqual(2);
  expect(results[2].storeErrors).toBe(0);
});
