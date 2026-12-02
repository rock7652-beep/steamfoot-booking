import "server-only";
import { hasStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { courseModuleActivationRequired } from "@/lib/sports-production-store";

/**
 * Per-store gate for course reminder jobs. A store whose course module is not activated is skipped (it would make
 * the feature check throw in production and stop every other store's reminders: reminders cron, 2026-09-28 to
 * 2026-12-02). Uses only existing rules: module activation, then the LINE reminder entitlement.
 */
export type CourseReminderStoreGate = "READY" | "NOT_ACTIVATED" | "NO_LINE_REMINDER";
export async function courseReminderStoreGate(storeId: string): Promise<CourseReminderStoreGate> {
  if (await courseModuleActivationRequired(storeId)) return "NOT_ACTIVATED";
  return (await hasStoreFeature(storeId, FEATURES.LINE_REMINDER)) ? "READY" : "NO_LINE_REMINDER";
}

/** Store-level counters reported with the job result (never customer data). */
export type CourseStoreIssues = { storesNotActivated: number; storeErrors: number };
