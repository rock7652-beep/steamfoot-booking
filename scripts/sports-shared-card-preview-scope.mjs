import { isIsolatedCourseConnection } from "./course-preview-scope.mjs";

/** Ops center acceptance: isolated Preview only, no AI, outbound delivery or migrations. */
export const SHARED_SHEET_PREVIEW_BRANCH = "fix/shared-sheet-overflow-20270101"; // Exact isolated RWD acceptance only.
export const COURSE_SERIES_PERFORMANCE_PREVIEW_BRANCH = "claude/clever-hamilton-j4l9v7"; // #1809, exact isolated acceptance only.
export const CALENDAR_COACH_QUALIFICATION_PREVIEW_BRANCH = "fix/calendar-coach-qualification-read-20261231"; // #1811, exact isolated acceptance only.
export const OPS_CENTER_PREVIEW_BRANCH = "claude/funny-edison-vh0lvo";
export const SINGLE_SERVICE_VOID_PREVIEW_BRANCH = "fix/shared-single-service-void-restore-20261118";
export const TRIAL_VOID_PREVIEW_BRANCH = "fix/shared-trial-void-restore-20261118";
export const SPORTS_SHARED_CARD_PREVIEW_BRANCH = "feat/sports-shared-card-controls-20261007";
export const COURSE_DATE_PICKER_PREVIEW_BRANCH = "fix/course-date-picker-sync-20261117";
export const CUSTOMER_MESSAGES_PREVIEW_BRANCH = "feat/customer-messages-20261117";
export const CUSTOMER_MESSAGE_ENTRY_PREVIEW_BRANCH = "feat/customer-message-entry-20261117";
export const CALENDAR_PHASE_PREVIEW_BRANCH = "chore/calendar-phase-timing-20261103";
export const SCHEDULE_CONFLICT_PREVIEW_BRANCH = "fix/schedule-conflicts-20261103";
export const TRIAL_BOOKING_PHOTO_PREVIEW_BRANCH = "content/zhubei-trial-booking-photo-20261016";
export const ANALYSIS_CUSTOMER_PREVIEW_BRANCH = "fix/analysis-30day-renewals-20261114";
export const CUSTOMER_PROFILE_MOBILE_PREVIEW_BRANCH = "fix/customer-profile-mobile-20261115";
export const CUSTOMER_PROFILE_DENSITY_PREVIEW_BRANCH = "feat/customer-profile-density-20261114";
export const CUSTOMER_PROFILE_PREVIEW_BRANCH = "feat/customer-profile-simplification-20261114";
export const CUSTOMER_PARALLEL_PREVIEW_BRANCH = "fix/customer-parallel-read-20261114";
export const PLAN_GRID_MAKEUP_PREVIEW_BRANCH = "codex/plan-grid-makeup-status";
export const CUSTOMER_PRIMARY_PREVIEW_BRANCH = "fix/customer-primary-read-priority";
export const STEAM_TRANSACTION_REPLACEMENT_PREVIEW_BRANCH = "fix/steam-transaction-replacement";
export const STEAM_CUSTOMER_BOOKING_CUTOFF_PREVIEW_BRANCH = "fix/steam-customer-booking-cutoff-20261125";
export const SHARED_TRIAL_FEE_PREVIEW_BRANCH = "fix/course-trial-basis-fitness-20261130";
export const RECALCULATE_TRIAL_FEE_PREVIEW_BRANCH = "fix/trial-fee-recalculate-open-months";
export const MUSIC_TRIAL_FEE_PREVIEW_BRANCH = "feat/music-trial-fee-basis-20261130";
export const TRIAL_TEACHER_PREVIEW_BRANCH = "fix/existing-trial-teacher-qualification";
const AUTHORIZED_SPORTS_SHARED_CARD_PREVIEW_BRANCHES = [
  SHARED_SHEET_PREVIEW_BRANCH,
  COURSE_SERIES_PERFORMANCE_PREVIEW_BRANCH,
  CALENDAR_COACH_QUALIFICATION_PREVIEW_BRANCH,
  "fix/messenger-ai-runtime", // User-authorized 2026-12-12; isolated Preview only, existing outbound block retained.
  "feat/messenger-store-onboarding", // User-authorized 2026-12-11; central dispatcher enforces isolated/no-delivery mode.
  // LINE store-Provider login acceptance (2026-12-04): reuses the isolated Preview packaging.
  "claude/steamfoot-line-binding-ai-fix-7npsxm",
  // LINE rule-reply / AI duplicate-reply fix (#1717): same isolated Preview packaging.
  "claude/steamfoot-duplicate-reply-audit-xodz03",
  // AI reschedule authorization / request closure (#1723): same isolated Preview packaging.
  "claude/ai-rescheduling-optimization-ysf4tx",
  TRIAL_TEACHER_PREVIEW_BRANCH,
  "fix/financial-history-recalculation-20261203",
  "fix/course-expiry-preview-units-20261202",
  SHARED_TRIAL_FEE_PREVIEW_BRANCH,
  RECALCULATE_TRIAL_FEE_PREVIEW_BRANCH,
  MUSIC_TRIAL_FEE_PREVIEW_BRANCH,
  "fix/steam-refresh-store-cutoff",
  "fix/cash-withdrawal-correction",
  STEAM_CUSTOMER_BOOKING_CUTOFF_PREVIEW_BRANCH,
  TRIAL_VOID_PREVIEW_BRANCH,
  SINGLE_SERVICE_VOID_PREVIEW_BRANCH,
  COURSE_DATE_PICKER_PREVIEW_BRANCH,
  CUSTOMER_MESSAGES_PREVIEW_BRANCH,
  CUSTOMER_MESSAGE_ENTRY_PREVIEW_BRANCH,
  STEAM_TRANSACTION_REPLACEMENT_PREVIEW_BRANCH,
  ANALYSIS_CUSTOMER_PREVIEW_BRANCH,
  PLAN_GRID_MAKEUP_PREVIEW_BRANCH,
  "fix/steam-group-partial-makeup",
  CUSTOMER_PRIMARY_PREVIEW_BRANCH,
  CUSTOMER_PARALLEL_PREVIEW_BRANCH,
  CUSTOMER_PROFILE_MOBILE_PREVIEW_BRANCH,
  CUSTOMER_PROFILE_DENSITY_PREVIEW_BRANCH,
  CUSTOMER_PROFILE_PREVIEW_BRANCH,
  "fix/plan-name-conflict-20261112",
  "fix/course-retained-store-route-20261112",
  "fix/course-plan-classification-sync-20261112",
  "fix/teaching-item-qualifications-20261112",
  "fix/beauty-service-hours-revision-20261110",
  "feat/mixed-course-enrollment-20261109",
  "fix/course-single-charge-validation-20261109",
  "fix/calendar-customer-preload-20261109",
  "fix/calendar-retained-months-20261109",
  "fix/calendar-preload-window-20261109",
  "fix/production-review-screenshot-trace-20261109",
  "feat/record-list-density",
  "fix/monthly-adjustment-feedback-density",
  "fix/liff-health-change-range-20261104",
  "fix/liff-health-timeout-20261214",
  OPS_CENTER_PREVIEW_BRANCH,
  "fix/in-person-login-alert-20261220", // #1799: exact user-authorized isolated Preview only.
  "perf/line-cache-probe-20261215",
  SCHEDULE_CONFLICT_PREVIEW_BRANCH, CALENDAR_PHASE_PREVIEW_BRANCH,
  "feat/closed-day-slot-additions-20261101",
  "fix/silverlily-calendar-loading-20261031",
  "fix/plan-card-management-20261029",
  "perf/digital-manager-initial-count-20261031", "feat/plan-session-adjustment-20261030",
  "perf/sports-course-loading",
  "review/plan-management-sports-performance",
  "feat/store-manager-bell-20261030",
  "fix/calendar-restored-month-consistency",
  "fix/beauty-collection-calendar-remount",
  "fix/customer-line-binding-management-20261029",
  "fix/calendar-visible-legend-actions-20261029",
  "release/day-beauty-polish-20261029",
  "release/beauty-calendar-finance-20261029",
  "codex/beauty-public-booking-ux",
  "codex/soulife-line-additional-config",
  "perf/reminder-feature-reads-20261022",
  "perf/reminder-panel-reader-20261022",
  "fix/reminder-tab-feedback-density-20261022",
  "fix/manager-toggle-transport-20261022",
  "fix/reminder-panel-reconciliation-20261022",
  "fix/reminder-optimistic-switches-20261022",
  "feat/line-quota-email-alerts-20261022",
  "fix/line-quota-manager-tab-20261022",
  "fix/manager-line-binding-beauty-reminders",
  "fix/beauty-reminder-panel-navigation",
  SPORTS_SHARED_CARD_PREVIEW_BRANCH,
  "codex/sports-background-refresh",
  TRIAL_BOOKING_PHOTO_PREVIEW_BRANCH,
  "codex-announcement-image-layouts",
];

/**
 * Existing mocked Vitest tests import the migration runner and business clients.
 * This exception is unavailable on deployed Vercel, even if test flags are set.
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function isSportsSharedCardMockedUnitTest(env) {
  return env.NODE_ENV === "test" && env.VITEST === "true" &&
    Boolean(env.VITEST_WORKER_ID) && env.VERCEL !== "1";
}

/**
 * Keep the existing project allowlist and also reject Prisma connection-string
 * overrides that could escape that host or change the selected schema.
 * @param {string | undefined} value
 */
export function isSportsSharedCardIsolatedConnection(value) {
  if (!isIsolatedCourseConnection(value)) return false;
  try {
    const url = new URL(value ?? "");
    if (url.pathname !== "/postgres" || url.hash) return false;
    const direct = url.hostname === "db.ttworfzgwejdeolegkxl.supabase.co";
    if (url.username !== (direct ? "postgres" : "postgres.ttworfzgwejdeolegkxl")) return false;
    if (!(direct ? ["", "5432"] : ["", "5432", "6543"]).includes(url.port)) return false;
    const allowedOptions = new Set(["schema", "pgbouncer", "sslmode", "connection_limit", "pool_timeout", "connect_timeout", "socket_timeout", "statement_cache_size"]);
    for (const [key, option] of url.searchParams) {
      if (!allowedOptions.has(key) || url.searchParams.getAll(key).length !== 1) return false;
      if (key === "schema" && option !== "public") return false;
      if (key === "pgbouncer" && !["true", "false"].includes(option)) return false;
      if (key === "sslmode" && !["disable", "prefer", "require"].includes(option)) return false;
      if (!["schema", "pgbouncer", "sslmode"].includes(key) && !/^\d+$/.test(option)) return false;
      if (key === "connection_limit" && Number(option) < 1) return false;
    }
    return true;
  } catch { return false; }
}

/**
 * The reviewed release may use ordinary production behavior only on the exact
 * main deployment. Missing or conflicting provider provenance never grants it.
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function isSportsSharedCardProductionRelease(env) {
  return env.VERCEL === "1" && env.VERCEL_ENV === "production" &&
    env.VERCEL_GIT_COMMIT_REF === "main" &&
    env.VERCEL_GIT_REPO_OWNER === "rock7652-beep" &&
    env.VERCEL_GIT_REPO_SLUG === "steamfoot-booking" &&
    !env.WORKERS_CI_BRANCH && !env.CF_PAGES_BRANCH;
}

/**
 * Strict Preview build/runtime preflight. Callers exempt only positively
 * identified production main; unknown deployments must still pass this gate.
 * Missing metadata never falls back to another branch.
 * VERCEL_ENV=preview also activates the existing runtime-env notification
 * suppression policy; there is no separate notification override to enable.
 * Never include connection values or credentials in an error.
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function assertSportsSharedCardPreviewEnvironment(env) {
  if (env.VERCEL_ENV !== "preview") {
    throw new Error("Sports shared-card branch requires VERCEL_ENV=preview with outbound notifications blocked.");
  }
  if (!AUTHORIZED_SPORTS_SHARED_CARD_PREVIEW_BRANCHES.includes(env.VERCEL_GIT_COMMIT_REF ?? "") ||
      env.VERCEL_GIT_REPO_OWNER !== "rock7652-beep" || env.VERCEL_GIT_REPO_SLUG !== "steamfoot-booking" ||
      Boolean(env.WORKERS_CI_BRANCH) || Boolean(env.CF_PAGES_BRANCH)) {
    throw new Error("Sports shared-card checkout requires its exact authorized Preview branch and repository metadata.");
  }
  if (![env.DATABASE_URL, env.DIRECT_URL].every(isSportsSharedCardIsolatedConnection)) {
    throw new Error("Sports shared-card Preview requires the existing isolated database for both connections.");
  }
}

/** One shared no-delivery guard for the two exact course performance Previews.
 * @param {Readonly<Record<string,string|undefined>>} env
 */
export function assertCourseSeriesPerformancePreviewEnvironment(env) {
  assertSportsSharedCardPreviewEnvironment(env);
  if (![SHARED_SHEET_PREVIEW_BRANCH,COURSE_SERIES_PERFORMANCE_PREVIEW_BRANCH,CALENDAR_COACH_QUALIFICATION_PREVIEW_BRANCH].includes(env.VERCEL_GIT_COMMIT_REF??"") || env.VERCEL !== "1" || env.VERCEL_PROJECT_ID !== "prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR" ||
      env.PRODUCTION_MIGRATION_TARGET || env.LINE_DELIVERY_RESUME_AT || env.OPENAI_API_KEY ||
      env.BRAND_AI_ENABLED !== "0" || env.BEAUTY_NOTIFICATIONS_ENABLED !== "0" ||
      (env.BEAUTY_DATABASE_MODE ?? "legacy") !== "legacy" || env.BEAUTY_DATABASE_URL) {
    throw new Error("Course series performance Preview requires its exact isolated project with migrations, AI and outbound delivery disabled.");
  }
}

/** Native fitness acceptance only for #1811's two synthetic stores, never a live store.
 * @param {string|undefined} storeId
 * @param {Readonly<Record<string,string|undefined>>} env
 */
export function calendarCoachQualificationSportsPreview(storeId,env=process.env){
 if(env.VERCEL_GIT_COMMIT_REF!==CALENDAR_COACH_QUALIFICATION_PREVIEW_BRANCH||
    !["calendar-coach-qa-1811-parent","calendar-coach-qa-1811-child"].includes(storeId??"")||
    env.SPORTS_LIVE_FLOW_QA||env.SPORTS_REDESIGN_STAGING||env.SPORTS_REDESIGN_PREVIEW||env.SPORTS_REDESIGN_PRODUCTION)return false;
 try{assertCourseSeriesPerformancePreviewEnvironment(env);return true;}catch{return false;}
}
