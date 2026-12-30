import "server-only";
import { prisma } from "@/lib/db";
import { addFailure, type RunFailure, type RunReason } from "@/lib/ops-run";
import { lineReason } from "@/server/services/ops-diagnosis";
import { AppError } from "@/lib/errors";
import { courseStoresRequiringActivation } from "@/lib/sports-production-store";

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
  /** Reasons of the failed messages, for the ops center. */
  failures?: RunFailure[];
  /** Stores whose whole batch threw (not module-gated); the cron reports PARTIAL. */
  failedStores: number;
  stores: CourseReminderStoreOutcome[];
};

export function emptyCourseReminderSummary(): CourseReminderSummary {
  return { total: 0, sent: 0, skipped: 0, failed: 0, failedStores: 0, stores: [] };
}

/** Counts one refused message with the reason its own log keeps. */
export async function countCourseFailure(summary: CourseReminderSummary, messageId: string) {
  summary.failed++;
  let reason: RunReason = "UNKNOWN";
  try {
    const log = await prisma.messageLog.findUnique({ where: { id: messageId }, select: { errorMessage: true } });
    if (log) reason = lineReason({ error: log.errorMessage });
  } catch { /* The count stands; only its reason is unknown. */ }
  addFailure(summary.failures ??= [], "DELIVER", reason);
}

/** Activation rule lives beside the course gate (sports-production-store); the pg regression test keeps both forms in agreement. */
export { courseStoresRequiringActivation };

/**
 * Runs one store's batch; never throws. If the course gate rejects the store because it lost its module during
 * the run, it is SKIPPED (no retry needed). Any other error — including other FORBIDDEN errors — is FAILED for
 * that store only, so the cron reports PARTIAL and the 18:30 retry runs again.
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
    if (error instanceof AppError && error.code === "FORBIDDEN" && (await courseStoresRequiringActivation([storeId]).catch(() => new Set<string>())).has(storeId)) {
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
