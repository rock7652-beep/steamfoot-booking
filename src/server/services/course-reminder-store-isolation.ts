import "server-only";
import { prisma } from "@/lib/db";
import { AppError } from "@/lib/app-error";

/**
 * Per-store isolation for the course reminder batches (next-day + plan expiry).
 *
 * 2026-10-25 起 `reminders` cron 每次 FAILED：一家 industryModule=COURSE、但未開通
 * business.fitness／business.music 的店家仍保留已啟用的課程提醒規則，
 * `hasStoreFeature()` → `sportsNativePreview()` → `sportsProductionStore()` 對該店
 * 拋出「請先開通運動或音樂模組…」，整個 runCourseReminders() 中斷，連其他已開通
 * 店家與方案到期提醒也一起停擺。
 *
 * 規則：每家店獨立處理；未開通課程模組的店家略過並記錄原因，不嘗試發送、
 * 不修改設定（停發中的通知不得自行恢復）；其他店家照常處理。
 */

export const COURSE_MODULE_FEATURE_KEYS = ["business.fitness", "business.music"] as const;
export const COURSE_MODULE_NOT_ENABLED_REASON = "未開通運動或音樂模組，略過課程提醒";

export type CourseReminderBatch = "NEXT_DAY" | "EXPIRY";
export type CourseReminderStoreOutcome = {
  storeId: string;
  batch: CourseReminderBatch;
  status: "PROCESSED" | "SKIPPED" | "FAILED";
  reason?: string;
};
export type CourseReminderSummary = {
  total: number;
  sent: number;
  skipped: number;
  failed: number;
  /** Stores whose whole batch threw (not module-gated); the cron reports PARTIAL. */
  failedStores: number;
  stores: CourseReminderStoreOutcome[];
};

export function emptyCourseReminderSummary(): CourseReminderSummary {
  return { total: 0, sent: 0, skipped: 0, failed: 0, failedStores: 0, stores: [] };
}

/** Stores (of the given ids) with an ENABLED fitness or music entitlement — same test as the course gate. */
export async function courseModuleEnabledStoreIds(storeIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(storeIds)];
  if (ids.length === 0) return new Set();
  const rows = await prisma.storeFeatureEntitlement.findMany({
    where: { storeId: { in: ids }, featureKey: { in: [...COURSE_MODULE_FEATURE_KEYS] }, status: "ENABLED" },
    select: { storeId: true },
  });
  return new Set(rows.map((row) => row.storeId));
}

/** The course feature gate (and other permission gates) throw AppError FORBIDDEN: skip that store, never fail the run. */
export function isCourseModuleGateError(error: unknown): error is AppError {
  return error instanceof AppError && error.code === "FORBIDDEN";
}

/**
 * Runs one store's batch. Gate errors become SKIPPED with the gate's reason;
 * anything else becomes FAILED for that store only. Never throws.
 */
export async function runIsolatedCourseStore(
  summary: CourseReminderSummary,
  storeId: string,
  batch: CourseReminderBatch,
  work: () => Promise<void>,
): Promise<void> {
  try {
    await work();
    summary.stores.push({ storeId, batch, status: "PROCESSED" });
  } catch (error) {
    if (isCourseModuleGateError(error)) {
      summary.stores.push({ storeId, batch, status: "SKIPPED", reason: error.message });
      return;
    }
    summary.failedStores++;
    const reason = error instanceof Error && error.message ? error.message : "Unknown error";
    summary.stores.push({ storeId, batch, status: "FAILED", reason });
    console.error("[Course reminders] store batch failed", { storeId, batch, error: error instanceof Error ? error.name : "Unknown" });
  }
}

export function skipCourseStore(summary: CourseReminderSummary, storeId: string, batch: CourseReminderBatch, reason: string) {
  summary.stores.push({ storeId, batch, status: "SKIPPED", reason });
}

/** Short per-store reason line for CronRunLog.errorMessage on a PARTIAL run. */
export function courseStoreFailureMessage(summary: { stores?: CourseReminderStoreOutcome[] } | null | undefined): string | null {
  const failed = summary?.stores?.filter((row) => row.status === "FAILED") ?? [];
  if (failed.length === 0) return null;
  return failed.map((row) => `${row.storeId}(${row.batch}): ${row.reason ?? "Unknown error"}`).join("; ");
}
