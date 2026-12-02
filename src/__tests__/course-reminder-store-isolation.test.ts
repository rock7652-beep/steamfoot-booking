import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Regression: since 2026-10-25 every `reminders` cron run was FAILED with
// 「請先開通運動或音樂模組，才能使用課程功能。」. A COURSE store with an enabled
// COURSE_NEXT_DAY rule but neither business.fitness nor business.music made the
// real course gate (sportsProductionStore, reached via hasStoreFeature →
// sportsNativePreview) throw, aborting runCourseReminders for every store.
//
// The gate below is the real module; only its DB read is mocked.
const m = vi.hoisted(() => ({
  rules: vi.fn(), notActivated: vi.fn(), store: vi.fn(), customers: vi.fn(), bookings: vi.fn(),
  gateRows: vi.fn(), txRaw: vi.fn(), existing: vi.fn(), upsert: vi.fn(), update: vi.fn(), count: vi.fn(),
  currentRule: vi.fn(), route: vi.fn(), push: vi.fn(), feature: vi.fn(), templates: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    reminderRule: { findMany: m.rules },
    shopConfig: { findUnique: async () => null },
    // Shared activation rule (sports-production-store): COURSE stores with neither module.
    store: { findFirst: m.store, findMany: async ({ where }: { where: { id: { in: string[] } } }) => (await m.notActivated()).filter((id: string) => where.id.in.includes(id)).map((id: string) => ({ id })) },
    customer: { findMany: m.customers },
    messageTemplate: { findMany: m.templates },
    messageLog: { upsert: vi.fn(), updateMany: vi.fn() },
    $queryRaw: m.gateRows,
    $transaction: async (fn: (tx: unknown) => unknown) => fn({
      $queryRaw: m.txRaw,
      reminderRule: { findFirst: m.currentRule },
      messageLog: { findUnique: m.existing, upsert: m.upsert, update: m.update, count: m.count },
    }),
  },
}));
vi.mock("@/lib/course-db", () => ({ coursePrisma: { courseBooking: { findMany: m.bookings }, coursePointCard: { findMany: async () => [] } } }));
vi.mock("../../scripts/sports-production-scope.mjs", () => ({ sportsProductionEnabled: () => true }));
vi.mock("@/lib/feature-gate", async () => {
  // Same chain as production: the LINE reminder check first resolves the course gate.
  const { sportsProductionStore } = await import("@/lib/sports-production-store");
  return { hasStoreFeature: async (storeId: string, feature: string) => { await sportsProductionStore(storeId); return m.feature(storeId, feature); } };
});
vi.mock("@/lib/base-url", () => ({ deriveBaseUrl: () => "https://example.test" }));
vi.mock("@/lib/usage-gate", () => ({ checkReminderSendLimit: () => ({ allowed: true }) }));
vi.mock("@/lib/store-plan", () => ({ getStoreForPlanByStoreId: async () => ({}) }));
vi.mock("@/lib/runtime-env", async (importOriginal) => ({ ...await importOriginal<object>(), isPreviewExternalIntegrationBlocked: () => false }));
vi.mock("@/lib/line", () => ({ pushMessage: m.push, pushSteamButlerMessage: vi.fn() }));
vi.mock("@/server/services/central-line-recipient-loader", () => ({ resolveCentralLineRecipientForCustomer: async () => null }));
vi.mock("@/server/services/verified-reminder-line-route", () => ({ resolveVerifiedReminderLineRoute: m.route }));

import { runCourseReminders } from "@/server/services/course-reminders";
import { runCourseExpiryReminders } from "@/server/services/course-expiry-reminders";
import { hasStoreFeature } from "@/lib/feature-gate";

const GATE_MESSAGE = "請先開通運動或音樂模組，才能使用課程功能。";
const GATED = "store-gated"; // COURSE store, no fitness/music, rule still enabled
const OPEN = "store-open"; // COURSE store with business.fitness
const now = new Date("2026-12-01T18:00:00+08:00");

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("VERCEL_ENV", "production");
  // Gated store listed first: before the fix it aborted the loop before OPEN ran.
  m.rules.mockResolvedValue([
    { id: "rule-gated", storeId: GATED, templateId: null, template: null },
    { id: "rule-open", storeId: OPEN, templateId: null, template: null },
  ]);
  m.notActivated.mockResolvedValue([GATED]);
  m.gateRows.mockImplementation(async (_sql: unknown, ...values: unknown[]) =>
    values.includes(GATED) ? [{ enabled: false, activationRequired: true }] : [{ enabled: true, activationRequired: false }]);
  m.feature.mockResolvedValue(true);
  m.store.mockImplementation(async ({ where }: { where: { id: string } }) => ({ id: where.id, name: "課程店", slug: where.id }));
  m.bookings.mockImplementation(async ({ where }: { where: { storeId: string } }) => [{
    id: `booking-${where.storeId}`, customerId: "c1", session: { startsAt: new Date("2026-12-02T10:00:00+08:00"), endsAt: new Date("2026-12-02T11:00:00+08:00"), nameSnapshot: "瑜伽" },
  }]);
  m.customers.mockResolvedValue([{ id: "c1", name: "學員", lineUserId: "line-c1" }]);
  m.txRaw.mockResolvedValue([{ id: "row" }]);
  m.currentRule.mockResolvedValue({ id: "rule" });
  m.existing.mockResolvedValue(null);
  m.count.mockResolvedValue(0);
  m.route.mockResolvedValue({ status: "READY", channel: "STORE", recipientLineUserId: "verified-c1" });
  m.push.mockResolvedValue({ success: true });
  m.templates.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());

it("reproduces the production gate error for a COURSE store without fitness/music", async () => {
  await expect(hasStoreFeature(GATED, "line_reminder" as never)).rejects.toThrow(GATE_MESSAGE);
});

it("skips the gated store with a reason and still sends for the enabled store", async () => {
  const result = await runCourseReminders(now);
  expect(result).toMatchObject({ total: 1, sent: 1, failed: 0, failedStores: 0 });
  expect(result.stores).toEqual(expect.arrayContaining([
    { storeId: GATED, batch: "NEXT_DAY", status: "SKIPPED", reason: expect.stringContaining("未開通運動或音樂模組") },
    { storeId: OPEN, batch: "NEXT_DAY", status: "PROCESSED" },
  ]));
  expect(m.push).toHaveBeenCalledTimes(1);
  expect(m.push.mock.calls[0][0]).toBe(OPEN);
  // Gated store is never touched: no bookings read, no message log, no send.
  expect(m.bookings).not.toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ storeId: GATED }) }));
  expect(m.upsert).not.toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ storeId: GATED }) }));
});

it("if the gate still throws for a store (entitlement changed mid-run), that store is skipped, not the whole run", async () => {
  // Activated when the batch starts, module removed before the store is processed.
  m.notActivated.mockResolvedValueOnce([]).mockResolvedValue([GATED]);
  const result = await runCourseReminders(now);
  expect(result).toMatchObject({ sent: 1, failedStores: 0 });
  expect(result.stores).toEqual(expect.arrayContaining([
    { storeId: GATED, batch: "NEXT_DAY", status: "SKIPPED", reason: GATE_MESSAGE },
    { storeId: OPEN, batch: "NEXT_DAY", status: "PROCESSED" },
  ]));
});

it("an unexpected error in one store is reported per store and other stores continue", async () => {
  m.notActivated.mockResolvedValue([]);
  m.gateRows.mockResolvedValue([{ enabled: true, activationRequired: false }]);
  m.bookings.mockImplementation(async ({ where }: { where: { storeId: string } }) => {
    if (where.storeId === GATED) throw new Error("course DB timeout");
    return [{ id: "booking-open", customerId: "c1", session: { startsAt: new Date("2026-12-02T10:00:00+08:00"), endsAt: new Date("2026-12-02T11:00:00+08:00"), nameSnapshot: "瑜伽" } }];
  });
  const result = await runCourseReminders(now);
  expect(result).toMatchObject({ sent: 1, failedStores: 1 });
  expect(result.stores).toEqual(expect.arrayContaining([
    { storeId: GATED, batch: "NEXT_DAY", status: "FAILED", reason: "course DB timeout" },
    { storeId: OPEN, batch: "NEXT_DAY", status: "PROCESSED" },
  ]));
});

it("course expiry reminders skip the gated store the same way", async () => {
  m.templates.mockResolvedValue([
    { id: `course-expiry-reminder-enabled:${GATED}`, store: { id: GATED, slug: GATED, name: "未開通" } },
    { id: `course-expiry-reminder-enabled:${OPEN}`, store: { id: OPEN, slug: OPEN, name: "已開通" } },
  ]);
  const result = await runCourseExpiryReminders(now);
  expect(result.failedStores).toBe(0);
  expect(result.stores).toEqual(expect.arrayContaining([
    { storeId: GATED, batch: "EXPIRY", status: "SKIPPED", reason: expect.stringContaining("未開通運動或音樂模組") },
    { storeId: OPEN, batch: "EXPIRY", status: "PROCESSED" },
  ]));
  expect(m.feature).not.toHaveBeenCalledWith(GATED, expect.anything());
});

it("a FORBIDDEN error that is not the module gate is a store failure (retried), not a silent skip", async () => {
  m.notActivated.mockResolvedValue([]);
  m.gateRows.mockResolvedValue([{ enabled: true, activationRequired: false }]);
  const { AppError } = await import("@/lib/errors");
  m.feature.mockImplementation(async (storeId: string) => { if (storeId === GATED) throw new AppError("FORBIDDEN", "其他權限錯誤"); return true; });
  const result = await runCourseReminders(now);
  expect(result).toMatchObject({ sent: 1, failedStores: 1 });
  expect(result.stores).toEqual(expect.arrayContaining([
    { storeId: GATED, batch: "NEXT_DAY", status: "FAILED", reason: "其他權限錯誤" },
    { storeId: OPEN, batch: "NEXT_DAY", status: "PROCESSED" },
  ]));
});
