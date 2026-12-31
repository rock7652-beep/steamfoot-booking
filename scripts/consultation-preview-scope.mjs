import { COURSE_SERIES_PERFORMANCE_PREVIEW_BRANCH, CALENDAR_COACH_QUALIFICATION_PREVIEW_BRANCH, OPS_CENTER_PREVIEW_BRANCH,SHARED_TRIAL_FEE_PREVIEW_BRANCH,MUSIC_TRIAL_FEE_PREVIEW_BRANCH } from "./sports-shared-card-preview-scope.mjs";
import {assertSubscriptionReferralQa} from './subscription-referral-qa-scope.mjs';
import {assertCompactOperationsPreview} from "./compact-operations-preview-scope.mjs";
import {isMarketingPublicationLocalQa} from './marketing-publication-local-qa.mjs';
import {assertCourseAgreementsPreviewEnvironment} from './course-agreements-preview-scope.mjs';
import {assertBeautySharedPagesLocalQaEnvironment,assertBeautySharedPagesBuildQaEnvironment} from "./beauty-shared-pages-local-qa-scope.mjs";
import {MUSIC_RELEASE_BRANCH,assertMusicNativeReleaseEnvironment} from "./music-native-workflow-scope.mjs";
import { assertImageAnnouncementsAcceptance } from "./image-announcements-acceptance-scope.mjs";
import { assertBeautyLocalQaEnvironment } from "./beauty-local-qa-scope.mjs";
import { assertBeautySandboxQaEnvironment } from "./beauty-sandbox-qa-scope.mjs";
import { assertBeautyReleaseQaEnvironment } from "./beauty-release-qa-scope.mjs";
import { assertBeautyProductionQaEnvironment } from "./beauty-production-qa-scope.mjs";
import { assertSportsRedesignPreviewEnvironment, MIXED_ENROLLMENT_PREVIEW_BRANCHES, SILVERLILY_CALENDAR_PREVIEW_BRANCH, SPORTS_REDESIGN_PREVIEW_BRANCH, SPORTS_CARD_MODES_PREVIEW_BRANCH, SPORTS_OPENING_GUIDE_PREVIEW_BRANCH, SPORTS_COACH_COMPENSATION_PREVIEW_BRANCH, SETTINGS_OUTCOMES_PREVIEW_BRANCH, YOUNGSKY_SETTINGS_PREVIEW_BRANCH } from "./sports-redesign-preview-scope.mjs";
export const MEMBER_BOOKING_USAGE_PREVIEW_BRANCH = "fix/member-booking-usage-20261209";
export const RESTORE_BOOKING_DISPLAY_PREVIEW_BRANCH = "fix/restore-booking-session-display-20261015";
import { assertSportsLiveFlowQaEnvironment } from "./sports-live-flow-qa-scope.mjs";
import { MUSIC_OPENING_BRANCH, assertMusicOpeningPreviewEnvironment } from "./music-opening-preview-scope.mjs";
import { assertCourseSelfBookingPreviewEnvironment, COURSE_SELF_BOOKING_PREVIEW_BRANCH } from "./course-self-booking-preview-scope.mjs";
import { assertStoreNoticeReviewBuild, STORE_NOTICE_REVIEW_BRANCH } from "./store-notices-preview-preflight.mjs";
import { assertStoreMemberWorkorderReviewOnly, STORE_MEMBER_WORKORDER_REVIEW_BRANCH } from "./store-member-workorder-review-gate.mjs";
import {
  TRIAL_VOID_PREVIEW_BRANCH, SINGLE_SERVICE_VOID_PREVIEW_BRANCH, COURSE_DATE_PICKER_PREVIEW_BRANCH, assertSportsSharedCardPreviewEnvironment, STEAM_TRANSACTION_REPLACEMENT_PREVIEW_BRANCH,CUSTOMER_PROFILE_MOBILE_PREVIEW_BRANCH,CUSTOMER_PROFILE_DENSITY_PREVIEW_BRANCH,CUSTOMER_PROFILE_PREVIEW_BRANCH,ANALYSIS_CUSTOMER_PREVIEW_BRANCH, PLAN_GRID_MAKEUP_PREVIEW_BRANCH,CUSTOMER_PRIMARY_PREVIEW_BRANCH,CUSTOMER_PARALLEL_PREVIEW_BRANCH,
  SCHEDULE_CONFLICT_PREVIEW_BRANCH, CALENDAR_PHASE_PREVIEW_BRANCH,
  isSportsSharedCardProductionRelease,
  TRIAL_BOOKING_PHOTO_PREVIEW_BRANCH,
} from "./sports-shared-card-preview-scope.mjs";

import {
  assertStoreOperationAuditPreviewEnvironment,
  STORE_OPERATION_AUDIT_PREVIEW_BRANCH,
} from "./store-operation-audit-preview-scope.mjs";

const PREVIEW_PROJECT = "ttworfzgwejdeolegkxl";
const PREVIEW_POOLER_HOSTS = new Set([
  "aws-0-ap-northeast-1.pooler.supabase.com",
  "aws-1-ap-northeast-1.pooler.supabase.com",
]);

/** @param {string} value @param {number} min @param {number} max */
function integerInRange(value, min, max) {
  return /^(0|[1-9]\d*)$/.test(value) && Number(value) >= min && Number(value) <= max;
}

// Only supported non-routing Prisma parameters are allowed. In particular,
// host/port/user/dbname/options/search_path cannot override the checked target.
/** @type {Record<string, (value: string) => boolean>} */
const PREVIEW_PARAMETERS = {
  schema: (value) => value === "public",
  sslmode: (value) => ["require", "verify-ca", "verify-full"].includes(value),
  sslaccept: (value) => value === "strict",
  pgbouncer: (value) => value === "true" || value === "false",
  connection_limit: (value) => integerInRange(value, 1, 100),
  connect_timeout: (value) => integerInRange(value, 0, 300),
  pool_timeout: (value) => integerInRange(value, 0, 300),
  socket_timeout: (value) => integerInRange(value, 0, 300),
  statement_cache_size: (value) => integerInRange(value, 0, 1000),
};

/** @param {string | undefined} value */
export function isIsolatedConsultationDatabaseUrl(value) {
  if (!value || /[\s\\\u0000-\u001f\u007f]/.test(value)) return false;
  try {
    const url = new URL(value);
    if (!["postgres:", "postgresql:"].includes(url.protocol)
      || url.pathname !== "/postgres" || url.hash) return false;
    const direct = url.hostname === `db.${PREVIEW_PROJECT}.supabase.co`
      && url.username === "postgres" && ["", "5432"].includes(url.port);
    const pooled = PREVIEW_POOLER_HOSTS.has(url.hostname)
      && url.username === `postgres.${PREVIEW_PROJECT}`
      && ["", "5432", "6543"].includes(url.port);
    if (!direct && !pooled) return false;
    const seen = new Set();
    for (const [key, parameter] of url.searchParams) {
      if (seen.has(key) || !Object.hasOwn(PREVIEW_PARAMETERS, key)
        || !PREVIEW_PARAMETERS[key](parameter)) return false;
      seen.add(key);
    }
    return true;
  } catch {
    return false;
  }
}

/** User-authorized (2026-12-04) LINE store-Provider login acceptance Preview. */
export const LINE_STORE_PROVIDER_PREVIEW_BRANCH = "claude/steamfoot-line-binding-ai-fix-7npsxm";
// LINE rule-reply / AI duplicate-reply fix (#1717): same isolated Preview, no migration.
export const DUPLICATE_REPLY_PREVIEW_BRANCH = "claude/steamfoot-duplicate-reply-audit-xodz03";
// AI reschedule authorization / request closure (#1723): same isolated Preview, no migration.
export const AI_RESCHEDULE_PREVIEW_BRANCH = "claude/ai-rescheduling-optimization-ysf4tx";
// User-authorized fixed reply media acceptance: isolated database, no automatic migrations or delivery.
// User-authorized (2026-12-11): Messenger hosted acceptance, isolated DB and blocked delivery.
export const MESSENGER_ONBOARDING_PREVIEW_BRANCH = "feat/messenger-store-onboarding";
export const MESSENGER_AI_PREVIEW_BRANCH = "fix/messenger-ai-runtime";
export const LINE_STAFF_INVITATION_PREVIEW_BRANCH = "fix/line-staff-invitation-context";
export const LINE_REPLY_CONTENT_PREVIEW_BRANCH = "fix/line-reply-content-context-20261209";
export const BEAUTY_HOSTED_PREVIEW_BRANCH = 'preview/beauty-hosted-20261021';
/** User-authorized Beauty Preview: existing test database, no automatic DDL or LINE. */
export function assertBeautyHostedPreviewEnvironment(env) {
  if (env.VERCEL !== '1' || env.VERCEL_ENV !== 'preview' ||
      env.BEAUTY_HOSTED_PREVIEW !== '1' ||
      ![BEAUTY_HOSTED_PREVIEW_BRANCH,'preview/beauty-ui-alignment-20261021'].includes(env.VERCEL_GIT_COMMIT_REF ?? '') ||
      env.VERCEL_GIT_REPO_OWNER !== 'rock7652-beep' || env.VERCEL_GIT_REPO_SLUG !== 'steamfoot-booking' ||
      env.WORKERS_CI_BRANCH || env.CF_PAGES_BRANCH ||
      env.BEAUTY_SHARED_PAGES_BUILD_QA || env.BEAUTY_SHARED_PAGES_LOCAL_QA || env.BEAUTY_RELEASE_QA || env.BEAUTY_LOCAL_QA || env.BEAUTY_SANDBOX_QA || env.BEAUTY_PRODUCTION_QA ||
      !['0','1'].includes(env.BEAUTY_MODULE_ENABLED) || env.BEAUTY_NOTIFICATIONS_ENABLED !== '0' ||
      (env.BEAUTY_DATABASE_MODE && env.BEAUTY_DATABASE_MODE !== 'legacy') || env.BEAUTY_DATABASE_URL ||
      !isIsolatedConsultationDatabaseUrl(env.DATABASE_URL) || !env.AUTH_SECRET ||
      env.LINE_CHANNEL_ACCESS_TOKEN || env.WEB_LINE_LOGIN_CHANNEL_SECRET || env.PREVIEW_LINE_ACCEPTANCE_ENABLED === '1')
    throw Error('Beauty hosted Preview requires its exact branch, isolated database, existing connection mode and disabled LINE.');
}

export const COURSE_BUSINESS_BOUNDARIES_BRANCH = "codex/course-business-boundaries-20261014";
export const CONSULTATION_PREVIEW_BRANCH = "feat/hq-consultation-intake-20261008";
export const HQ_INTAKE_LIST_PREVIEW_BRANCH = "feat/hq-intake-list-live-filter-20261008";
export const HQ_PHONE_REVIEW_PREVIEW_BRANCH = "fix/hq-reviewed-phone-prefix";
export const HQ_INTAKE_DETAIL_PREVIEW_BRANCH = "fix/hq-intake-compact-details-20261009";
export const HQ_LEGACY_IMPORT_PREVIEW_BRANCH = "feat/hq-legacy-consultation-import-20261009";
export const SPORTS_ROSTER_PREVIEW_BRANCH = "fix/course-roster-two-line-20261008";
export const STEAM_BOOKING_COMPACT_PREVIEW_BRANCH = "feat/steam-booking-compact-20261109";
export const BOOKING_PERSON_CARD_PREVIEW_BRANCH = "fix/booking-person-card-20261011";
export const BOOKING_CUSTOMER_PLANS_PREVIEW_BRANCH = "fix/booking-customer-valid-plans-20261011";
export const RETENTION_CLARITY_PREVIEW_BRANCH = "feat/customer-retention-clarity-20261012";
export const RETENTION_PREVIEW_BRANCH = "fix/monthly-retention-cohort-20261011";
export const CANCEL_MISTAKEN_PLAN_PREVIEW_BRANCH = "fix/cancel-mistaken-plan-20261012";
export const MEMBER_LOGIN_UNTIL_USED_PREVIEW_BRANCH = "fix/member-login-until-used-20261018";
export const NEW_MEMBER_PURCHASE_LOGIN_PREVIEW_BRANCH = "fix/new-member-purchase-login-check-20261026";
export const MEMBER_LOGIN_RECOVERY_PREVIEW_BRANCH = "fix/member-login-recovery-20261017";
export const TRIAL_MEMBER_LOGIN_PREVIEW_BRANCH = "fix/trial-first-member-login-20261013";
export const ALLIANCE_ANNUAL_PRICE_PREVIEW_BRANCH = "feat/alliance-annual-price-2980-20261013";
export const PRICING_PLAN_CLARITY_PREVIEW_BRANCH = "fix/pricing-plan-annual-clarity-20261013";
export const UNLIMITED_GROWTH_PREVIEW_BRANCH = "feat/unlimited-store-growth-20261013";
export const MODULE_ROSTER_PREVIEW_BRANCH = "fix/unify-module-notes-density";
export const UI_OPERATION_PREVIEW_BRANCH = "fix/ui-operation-consistency-20261011";
export const INLINE_BOOKING_NOTES_PREVIEW_BRANCH = "feat/inline-booking-notes-local-20261009";
export const CUSTOMER_COURSE_PORTAL_PREVIEW_BRANCH = "feat/customer-course-portal-simplify-20261009";
export const SETTINGS_PERFORMANCE_PREVIEW_BRANCH = "fix/module-settings-save-latency-20261010";
export const ROOM_PERFORMANCE_PREVIEW_BRANCH = "fix/course-room-save-performance-20261010";
export const MUSIC_TEACHER_SIMPLIFY_PREVIEW_BRANCH = "fix/music-teacher-editor-simplify-20261011";
export const CUSTOMER_UNIFIED_DETAIL_PREVIEW_BRANCH = "feat/customer-unified-detail-20261012";
export const CUSTOMER_NOTE_PREVIEW_BRANCH = "fix/customer-note-pending-preview-20261012";
export { YOUNGSKY_SETTINGS_PREVIEW_BRANCH };
export const COURSE_SETTINGS_THREE_STATE_PREVIEW_BRANCH = "fix/course-settings-three-state-20261012";
export const SPA_CUSTOMER_HEADER_PREVIEW_BRANCH = "fix/spa-customer-drawer-header-offset-20261012";
export const NOTE_REMINDER_PREVIEW_BRANCH = "fix/note-reminder-feedback-20261011";
export const COURSE_PLAN_TEACHING_PREVIEW_BRANCH = "fix/course-plan-teaching-clarity-20261012";
export const TEACHER_SESSION_PREVIEW_BRANCH = "feat/teacher-own-session-20261012";
export const COURSE_PEOPLE_PREVIEW_BRANCH = "fix/course-people-unified-20261011";
export const COURSE_SIDEBAR_PREVIEW_BRANCH = "fix/course-sidebar-setup-order-20261011";
export const TEACHER_OWN_INCOME_PREVIEW_BRANCH = "feat/teacher-own-income-20261011";
export const MUSIC_TEACHER_TERMS_PREVIEW_BRANCH = "fix/music-teacher-fee-terms-20261011";
export const MUSIC_TEACHER_EDITOR_PREVIEW_BRANCH = "fix/music-teacher-editor-ui-20261010";
export const MUSIC_SETUP_PREVIEW_BRANCH = "fix/music-teacher-terminology-20261009";
export const PARTICIPANT_DAY_LIST_PREVIEW_BRANCH = "fix/participant-day-list-20261011";
export const PARTICIPANT_LIFECYCLE_PREVIEW_BRANCH = "fix/trial-plan-status-20261011";
export const BOOKING_PARTICIPANTS_PREVIEW_BRANCH = "feat/booking-participants-20261010";

/** @param {Readonly<Record<string, string | undefined>>} env */
export function assertBookingParticipantsPreviewEnvironment(env) {
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "preview" ||
      ![STEAM_BOOKING_COMPACT_PREVIEW_BRANCH, CUSTOMER_UNIFIED_DETAIL_PREVIEW_BRANCH, BOOKING_PARTICIPANTS_PREVIEW_BRANCH, PARTICIPANT_LIFECYCLE_PREVIEW_BRANCH, PARTICIPANT_DAY_LIST_PREVIEW_BRANCH].includes(env.VERCEL_GIT_COMMIT_REF ?? "") ||
      env.VERCEL_GIT_REPO_OWNER !== "rock7652-beep" || env.VERCEL_GIT_REPO_SLUG !== "steamfoot-booking" ||
      Boolean(env.WORKERS_CI_BRANCH) || Boolean(env.CF_PAGES_BRANCH)) {
    throw new Error("Booking participants requires its exact authorized Vercel Preview branch and repository.");
  }
  if (env.BOOKING_PARTICIPANTS_ENABLED !== "true" || env.CONSULTATION_PREVIEW_INTAKE_ENABLED === "true") {
    throw new Error("Booking participants Preview requires its own opt-in flag and no public consultation intake.");
  }
  if (![env.DATABASE_URL, env.DIRECT_URL].every(isIsolatedConsultationDatabaseUrl)) {
    throw new Error("Booking participants Preview requires the existing isolated database for both connections.");
  }
}
export const AUDIT_READABLE_PREVIEW_BRANCH = "fix/audit-readable-details-20261106";
export const HQ_AUDIT_REFRESH_PREVIEW_BRANCH = "fix/hq-audit-auto-refresh-20261010";
export const UNREGISTERED_PARTICIPANT_PREVIEW_BRANCH = "fix/unregistered-companion-payment-20261011";
export const WALK_IN_PARTICIPANT_PREVIEW_BRANCH = "fix/steamfoot-walk-in-participant-removal-20261013";
export const COMPANION_INTAKE_PREVIEW_BRANCH = "fix/companion-inline-intake-20261011";
export const BOOKING_DETAIL_CLARITY_PREVIEW_BRANCH = "fix/steam-booking-detail-clarity-20261011";
export const TRIAL_PLAN_OPTIONS_PREVIEW_BRANCH = "fix/hide-trial-plan-options-20261010";
export const TODO_DISMISS_PREVIEW_BRANCH = "fix/instant-todo-dismiss-20261010";
export const LOCAL_REFRESH_PREVIEW_BRANCH = "fix/full-site-local-refresh-20261230";
export const STEAM_ROSTER_LEGACY_IPAD_PREVIEW_BRANCH = "fix/steam-roster-legacy-ipad-20261010";
export const STEAM_ROSTER_DENSITY_PREVIEW_BRANCH = "fix/steam-roster-ipad-density-20261010";

export const OPERATION_GUIDE_PREVIEW_BRANCH = "docs/operation-guide-audit-20261012";

/** Read-only documentation candidate against the existing isolated test database. */
export function assertOperationGuidePreviewEnvironment(env) {
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "preview" ||
      env.VERCEL_GIT_COMMIT_REF !== OPERATION_GUIDE_PREVIEW_BRANCH ||
      env.VERCEL_GIT_REPO_OWNER !== "rock7652-beep" || env.VERCEL_GIT_REPO_SLUG !== "steamfoot-booking" ||
      Boolean(env.WORKERS_CI_BRANCH) || Boolean(env.CF_PAGES_BRANCH)) {
    throw new Error("Operation guide Preview requires its exact authorized Vercel branch and repository.");
  }
  if (![env.DATABASE_URL, env.DIRECT_URL].every(isIsolatedConsultationDatabaseUrl)) {
    throw new Error("Operation guide Preview requires the existing isolated database for both connections.");
  }
}

/** Read existing isolated intake rows; no synthetic intake or migrations.
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function assertHqIntakeListPreviewEnvironment(env) {
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "preview" ||
      ![HQ_INTAKE_LIST_PREVIEW_BRANCH, HQ_INTAKE_DETAIL_PREVIEW_BRANCH, HQ_PHONE_REVIEW_PREVIEW_BRANCH].includes(env.VERCEL_GIT_COMMIT_REF ?? "") ||
      env.VERCEL_GIT_REPO_OWNER !== "rock7652-beep" || env.VERCEL_GIT_REPO_SLUG !== "steamfoot-booking" ||
      Boolean(env.WORKERS_CI_BRANCH) || Boolean(env.CF_PAGES_BRANCH)) {
    throw new Error("HQ intake list requires its exact authorized Vercel Preview branch and repository.");
  }
  if (env.CONSULTATION_HQ_ENABLED !== "true" || env.CONSULTATION_PREVIEW_INTAKE_ENABLED !== "false") {
    throw new Error("HQ intake list Preview requires HQ enabled and public Preview intake explicitly disabled.");
  }
  if (![env.DATABASE_URL, env.DIRECT_URL].every(isIsolatedConsultationDatabaseUrl)) {
    throw new Error("HQ intake list Preview requires the existing isolated database for both connections.");
  }
}

/** Historical import UI review uses synthetic rows in the existing isolated DB.
 * Schema and fixture operations are separately controlled; a build never runs them.
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function assertHqLegacyImportPreviewEnvironment(env) {
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "preview" ||
      env.VERCEL_GIT_COMMIT_REF !== HQ_LEGACY_IMPORT_PREVIEW_BRANCH ||
      env.VERCEL_GIT_REPO_OWNER !== "rock7652-beep" || env.VERCEL_GIT_REPO_SLUG !== "steamfoot-booking" ||
      Boolean(env.WORKERS_CI_BRANCH) || Boolean(env.CF_PAGES_BRANCH)) {
    throw new Error("Legacy consultation review requires its exact Vercel Preview branch and repository.");
  }
  if (env.CONSULTATION_HQ_ENABLED !== "true" || env.CONSULTATION_PREVIEW_INTAKE_ENABLED !== "false" ||
      ![env.DATABASE_URL, env.DIRECT_URL].every(isIsolatedConsultationDatabaseUrl)) {
    throw new Error("Legacy consultation Preview requires isolated connections, HQ enabled, and public intake disabled.");
  }
}

/** Existing sports test data only; no new flags, credentials or migration path.
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function assertSportsRosterPreviewEnvironment(env) {
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "preview" ||
      env.VERCEL_GIT_COMMIT_REF !== SPORTS_ROSTER_PREVIEW_BRANCH ||
      env.VERCEL_GIT_REPO_OWNER !== "rock7652-beep" || env.VERCEL_GIT_REPO_SLUG !== "steamfoot-booking" ||
      Boolean(env.WORKERS_CI_BRANCH) || Boolean(env.CF_PAGES_BRANCH)) {
    throw new Error("Sports roster requires its exact authorized Vercel Preview branch and repository.");
  }
  if (![env.DATABASE_URL, env.DIRECT_URL].every(isIsolatedConsultationDatabaseUrl)) {
    throw new Error("Sports roster Preview requires the existing isolated database for both connections.");
  }
}

/** Four-module UI review reuses the same isolated data and blocks migrations.
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function assertModuleRosterPreviewEnvironment(env) {
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "preview" ||
      ![MESSENGER_AI_PREVIEW_BRANCH,MESSENGER_ONBOARDING_PREVIEW_BRANCH,LINE_STAFF_INVITATION_PREVIEW_BRANCH,LINE_REPLY_CONTENT_PREVIEW_BRANCH,TRIAL_VOID_PREVIEW_BRANCH,SINGLE_SERVICE_VOID_PREVIEW_BRANCH,LINE_STORE_PROVIDER_PREVIEW_BRANCH,DUPLICATE_REPLY_PREVIEW_BRANCH,AI_RESCHEDULE_PREVIEW_BRANCH,"feat/customer-message-entry-20261117",COURSE_DATE_PICKER_PREVIEW_BRANCH,"feat/customer-messages-20261117",STEAM_TRANSACTION_REPLACEMENT_PREVIEW_BRANCH,CUSTOMER_PROFILE_MOBILE_PREVIEW_BRANCH,CUSTOMER_PROFILE_DENSITY_PREVIEW_BRANCH,CUSTOMER_PROFILE_PREVIEW_BRANCH,ANALYSIS_CUSTOMER_PREVIEW_BRANCH, PLAN_GRID_MAKEUP_PREVIEW_BRANCH,"fix/steam-group-partial-makeup",CUSTOMER_PRIMARY_PREVIEW_BRANCH,CUSTOMER_PARALLEL_PREVIEW_BRANCH, STEAM_BOOKING_COMPACT_PREVIEW_BRANCH, NEW_MEMBER_PURCHASE_LOGIN_PREVIEW_BRANCH, SETTINGS_OUTCOMES_PREVIEW_BRANCH,YOUNGSKY_SETTINGS_PREVIEW_BRANCH, MEMBER_LOGIN_UNTIL_USED_PREVIEW_BRANCH, MEMBER_LOGIN_RECOVERY_PREVIEW_BRANCH, RESTORE_BOOKING_DISPLAY_PREVIEW_BRANCH, MEMBER_BOOKING_USAGE_PREVIEW_BRANCH, COURSE_BUSINESS_BOUNDARIES_BRANCH, TRIAL_MEMBER_LOGIN_PREVIEW_BRANCH, ALLIANCE_ANNUAL_PRICE_PREVIEW_BRANCH, PRICING_PLAN_CLARITY_PREVIEW_BRANCH, UNLIMITED_GROWTH_PREVIEW_BRANCH, CUSTOMER_UNIFIED_DETAIL_PREVIEW_BRANCH, CANCEL_MISTAKEN_PLAN_PREVIEW_BRANCH, COURSE_SETTINGS_THREE_STATE_PREVIEW_BRANCH, COURSE_PLAN_TEACHING_PREVIEW_BRANCH, TEACHER_SESSION_PREVIEW_BRANCH, SPA_CUSTOMER_HEADER_PREVIEW_BRANCH, CUSTOMER_NOTE_PREVIEW_BRANCH, NOTE_REMINDER_PREVIEW_BRANCH, COURSE_PEOPLE_PREVIEW_BRANCH, BOOKING_PERSON_CARD_PREVIEW_BRANCH, COURSE_SIDEBAR_PREVIEW_BRANCH, BOOKING_CUSTOMER_PLANS_PREVIEW_BRANCH, TEACHER_OWN_INCOME_PREVIEW_BRANCH, RETENTION_CLARITY_PREVIEW_BRANCH, RETENTION_PREVIEW_BRANCH, MODULE_ROSTER_PREVIEW_BRANCH, UI_OPERATION_PREVIEW_BRANCH, INLINE_BOOKING_NOTES_PREVIEW_BRANCH, CUSTOMER_COURSE_PORTAL_PREVIEW_BRANCH, MUSIC_SETUP_PREVIEW_BRANCH, MUSIC_TEACHER_EDITOR_PREVIEW_BRANCH, MUSIC_TEACHER_SIMPLIFY_PREVIEW_BRANCH, MUSIC_TEACHER_TERMS_PREVIEW_BRANCH, ROOM_PERFORMANCE_PREVIEW_BRANCH, SETTINGS_PERFORMANCE_PREVIEW_BRANCH, STEAM_ROSTER_DENSITY_PREVIEW_BRANCH, STEAM_ROSTER_LEGACY_IPAD_PREVIEW_BRANCH, HQ_AUDIT_REFRESH_PREVIEW_BRANCH, AUDIT_READABLE_PREVIEW_BRANCH, TODO_DISMISS_PREVIEW_BRANCH, LOCAL_REFRESH_PREVIEW_BRANCH, TRIAL_PLAN_OPTIONS_PREVIEW_BRANCH, BOOKING_DETAIL_CLARITY_PREVIEW_BRANCH, COMPANION_INTAKE_PREVIEW_BRANCH, UNREGISTERED_PARTICIPANT_PREVIEW_BRANCH, WALK_IN_PARTICIPANT_PREVIEW_BRANCH].includes(env.VERCEL_GIT_COMMIT_REF ?? "") ||
      env.VERCEL_GIT_REPO_OWNER !== "rock7652-beep" || env.VERCEL_GIT_REPO_SLUG !== "steamfoot-booking" ||
      Boolean(env.WORKERS_CI_BRANCH) || Boolean(env.CF_PAGES_BRANCH)) {
    throw new Error("Module roster requires its exact authorized Vercel Preview branch and repository.");
  }
  if (![env.DATABASE_URL, env.DIRECT_URL].every(isIsolatedConsultationDatabaseUrl)) {
    throw new Error("Module roster Preview requires the existing isolated database for both connections.");
  }
}

/**
 * Existing unit tests mock the migration runner and business clients. This
 * narrowly scoped exception is never available on a deployed Vercel runtime.
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function isConsultationMockedUnitTest(env) {
  return env.NODE_ENV === "test" && env.VITEST === "true" &&
    Boolean(env.VITEST_WORKER_ID) && env.VERCEL !== "1";
}

/**
 * Strict consultation Preview gate, retained alongside the reviewed shared-card
 * Preview and positively identified production main. Never expose connections.
 * The release dispatcher below must run before build or database work.
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function assertConsultationPreviewEnvironment(env) {
  if (env.VERCEL_ENV !== "preview") {
    throw new Error("Consultation checkout requires VERCEL_ENV=preview with outbound notifications blocked.");
  }
  if (env.VERCEL_GIT_COMMIT_REF !== CONSULTATION_PREVIEW_BRANCH ||
      env.VERCEL_GIT_REPO_OWNER !== "rock7652-beep" || env.VERCEL_GIT_REPO_SLUG !== "steamfoot-booking" ||
      Boolean(env.WORKERS_CI_BRANCH) || Boolean(env.CF_PAGES_BRANCH)) {
    throw new Error("Consultation checkout requires its exact authorized Preview branch and repository metadata.");
  }
  if (env.CONSULTATION_HQ_ENABLED !== "true" || env.CONSULTATION_PREVIEW_INTAKE_ENABLED !== "true") {
    throw new Error("Consultation Preview requires both existing opt-in flags to be true.");
  }
  if (![env.DATABASE_URL, env.DIRECT_URL].every(isIsolatedConsultationDatabaseUrl)) {
    throw new Error("Consultation Preview requires the existing isolated database for both connections.");
  }
}

/**
 * Compose the exact Preview gates without allowing any to become a
 * fallback for malformed metadata. Production requires the reviewed full
 * provider provenance; the Preview-only intake flag must never leak there.
 * The existing no-database guide sandbox is handled before this dispatcher.
 * @param {Readonly<Record<string, string | undefined>>} env
 * @returns {"subscription-referral-qa" | "marketing-local-qa" | "compact-operations-preview" | "beauty-hosted-preview" | "mocked-unit-test" | "production" | "music-opening-preview" | "beauty-release-qa" | "beauty-production-qa" | "local-beauty-qa" | "beauty-sandbox-qa" | "local-image-announcements-qa" | "local-sports-qa" | "member-workorder-preview" | "consultation-preview" | "sports-shared-card-preview" | "sports-roster-preview" | "course-self-booking-preview" | "module-roster-preview" | "hq-intake-list-preview" | "hq-legacy-import-preview" | "operation-guide-preview" | "store-operation-audit-preview" | "booking-participants-preview"}
 */
export function assertReviewedReleaseEnvironment(env) {
  if ([env.VERCEL_GIT_COMMIT_REF, env.WORKERS_CI_BRANCH, env.CF_PAGES_BRANCH].some(ref => ref === COURSE_SERIES_PERFORMANCE_PREVIEW_BRANCH || ref === CALENDAR_COACH_QUALIFICATION_PREVIEW_BRANCH)) {
    assertSportsSharedCardPreviewEnvironment(env);
    if (env.VERCEL !== "1" || env.VERCEL_PROJECT_ID !== "prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR" ||
        env.PRODUCTION_MIGRATION_TARGET || env.LINE_DELIVERY_RESUME_AT || env.OPENAI_API_KEY ||
        env.BRAND_AI_ENABLED !== "0" || env.BEAUTY_NOTIFICATIONS_ENABLED !== "0" ||
        (env.BEAUTY_DATABASE_MODE ?? "legacy") !== "legacy" || env.BEAUTY_DATABASE_URL) {
      throw new Error("Course series performance Preview requires its exact isolated project with migrations, AI and outbound delivery disabled.");
    }
    return "module-roster-preview";
  }

  if ([env.VERCEL_GIT_COMMIT_REF, env.WORKERS_CI_BRANCH, env.CF_PAGES_BRANCH].some(ref => ref === OPS_CENTER_PREVIEW_BRANCH || ref === "fix/in-person-login-alert-20261220")) {
    assertSportsSharedCardPreviewEnvironment(env);
    if (env.VERCEL !== "1" || env.VERCEL_PROJECT_ID !== "prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR" ||
        env.PRODUCTION_MIGRATION_TARGET || env.LINE_DELIVERY_RESUME_AT || env.OPENAI_API_KEY ||
        env.BRAND_AI_ENABLED !== "0" || env.BEAUTY_NOTIFICATIONS_ENABLED !== "0" ||
        (env.BEAUTY_DATABASE_MODE ?? "legacy") !== "legacy" || env.BEAUTY_DATABASE_URL) {
      throw new Error("Member login alert Preview requires its exact isolated project with migrations, AI and outbound delivery disabled.");
    }
    return "module-roster-preview";
  }

  if (env.VERCEL_GIT_COMMIT_REF === "perf/line-cache-probe-20261215") {
    assertSportsSharedCardPreviewEnvironment(env);
    if (env.VERCEL_PROJECT_ID !== "prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR" || env.PRODUCTION_MIGRATION_TARGET ||
        env.BRAND_AI_ENABLED !== "0" || env.BEAUTY_NOTIFICATIONS_ENABLED !== "0" || env.OPENAI_API_KEY ||
        env.LINE_DELIVERY_RESUME_AT || env.BEAUTY_DATABASE_URL) {
      throw new Error("Cache probe requires isolated Preview without external delivery, model keys or migrations.");
    }
    return "module-roster-preview";
  }
  if ([env.VERCEL_GIT_COMMIT_REF, env.WORKERS_CI_BRANCH, env.CF_PAGES_BRANCH].some(branch => [MESSENGER_ONBOARDING_PREVIEW_BRANCH, MESSENGER_AI_PREVIEW_BRANCH].includes(branch))) {
    assertModuleRosterPreviewEnvironment(env);
    if (env.VERCEL_PROJECT_ID !== "prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR" || env.PRODUCTION_MIGRATION_TARGET ||
        env.BRAND_AI_ENABLED !== "0" || env.BEAUTY_NOTIFICATIONS_ENABLED !== "0" ||
        (env.BEAUTY_DATABASE_MODE ?? "legacy") !== "legacy" || env.BEAUTY_DATABASE_URL || env.LINE_DELIVERY_RESUME_AT) {
      throw new Error("Messenger onboarding Preview requires its exact isolated project with migrations, AI and outbound delivery disabled.");
    }
    return "module-roster-preview";
  }
  if ([env.VERCEL_GIT_COMMIT_REF, env.WORKERS_CI_BRANCH, env.CF_PAGES_BRANCH].includes(MEMBER_BOOKING_USAGE_PREVIEW_BRANCH)) {
    assertModuleRosterPreviewEnvironment(env);
    if (env.VERCEL_PROJECT_ID !== "prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR" || env.PRODUCTION_MIGRATION_TARGET ||
        (env.BEAUTY_DATABASE_MODE ?? "legacy") !== "legacy" ||
        [env.BEAUTY_DATABASE_URL, env.BEAUTY_DATABASE_ROLE, env.BEAUTY_DATABASE_PASSWORD].some(value => value !== undefined)) {
      throw new Error("Member booking usage Preview requires the isolated project and its shared Beauty connection.");
    }
    return "module-roster-preview";
  }
  if ([TRIAL_VOID_PREVIEW_BRANCH, SINGLE_SERVICE_VOID_PREVIEW_BRANCH].includes(env.VERCEL_GIT_COMMIT_REF)) {
    assertModuleRosterPreviewEnvironment(env);
    if (env.VERCEL_PROJECT_ID !== "prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR" || env.PRODUCTION_MIGRATION_TARGET ||
        env.BEAUTY_MODULE_ENABLED !== "1" || env.BEAUTY_DATABASE_MODE !== "legacy" || env.BEAUTY_DATABASE_URL || env.BEAUTY_NOTIFICATIONS_ENABLED !== "0") {
      throw new Error("Trial void Preview requires the exact isolated project, shared test database and disabled notifications without migrations.");
    }
    if (env.SPORTS_REDESIGN_PREVIEW) assertSportsRedesignPreviewEnvironment(env);
    return "module-roster-preview";
  }

  // Exact feature Preview only: existing isolated data, no migrations or external delivery.
  // LINE store-Provider login acceptance: existing isolated data, schema applied separately.
  if (env.VERCEL_GIT_COMMIT_REF === LINE_STORE_PROVIDER_PREVIEW_BRANCH || env.VERCEL_GIT_COMMIT_REF === DUPLICATE_REPLY_PREVIEW_BRANCH || env.VERCEL_GIT_COMMIT_REF === AI_RESCHEDULE_PREVIEW_BRANCH || env.VERCEL_GIT_COMMIT_REF === LINE_STAFF_INVITATION_PREVIEW_BRANCH || env.VERCEL_GIT_COMMIT_REF === LINE_REPLY_CONTENT_PREVIEW_BRANCH) {
    assertModuleRosterPreviewEnvironment(env);
    if (env.VERCEL_PROJECT_ID !== "prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR" || env.PRODUCTION_MIGRATION_TARGET) {
      throw new Error("LINE store-Provider Preview requires its exact isolated project without migrations.");
    }
    return "module-roster-preview";
  }
  if ([COURSE_DATE_PICKER_PREVIEW_BRANCH,"feat/customer-messages-20261117","feat/customer-message-entry-20261117"].includes(env.VERCEL_GIT_COMMIT_REF)) {
    assertModuleRosterPreviewEnvironment(env);
    if (env.SPORTS_REDESIGN_PREVIEW) assertSportsRedesignPreviewEnvironment(env);
    if (env.PRODUCTION_MIGRATION_TARGET) throw new Error("Calendar/customer Preview cannot run production migrations.");
    return "module-roster-preview";
  }
  // This review must use the existing isolated database and skip all migration
  // modes before any other QA opt-in can select a dispatcher path.
  if ([env.VERCEL_GIT_COMMIT_REF, env.WORKERS_CI_BRANCH, env.CF_PAGES_BRANCH].some(branch => [ANALYSIS_CUSTOMER_PREVIEW_BRANCH,STEAM_TRANSACTION_REPLACEMENT_PREVIEW_BRANCH].includes(branch))) {
    assertModuleRosterPreviewEnvironment(env);
    if (env.VERCEL_PROJECT_ID !== "prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR" || env.PRODUCTION_MIGRATION_TARGET) {
      throw new Error("Analysis/customer Preview requires its exact isolated project without migrations.");
    }
    return "module-roster-preview";
  }
  if(assertSubscriptionReferralQa(env))return "subscription-referral-qa";
  if(isMarketingPublicationLocalQa(env))return 'marketing-local-qa';
  if (assertCourseAgreementsPreviewEnvironment(env)) return 'course-agreements-preview';
  if(assertCompactOperationsPreview(env))return "compact-operations-preview";
  if(env.BEAUTY_SHARED_PAGES_BUILD_QA==='1'){assertBeautySharedPagesBuildQaEnvironment(env);return 'local-beauty-qa';}
  if(env.BEAUTY_SHARED_PAGES_LOCAL_QA==='1'){assertBeautySharedPagesLocalQaEnvironment(env);return 'local-beauty-qa';}
  if (env.BEAUTY_HOSTED_PREVIEW === '1' || env.VERCEL_GIT_COMMIT_REF === BEAUTY_HOSTED_PREVIEW_BRANCH) {
    assertBeautyHostedPreviewEnvironment(env);
    return 'beauty-hosted-preview';
  }
  if (env.BEAUTY_RELEASE_QA === "1") {
    assertBeautyReleaseQaEnvironment(env);
    return "beauty-release-qa";
  }
  if (env.BEAUTY_PRODUCTION_QA === "1") {
    assertBeautyProductionQaEnvironment(env);
    return "beauty-production-qa";
  }
  if (env.BEAUTY_SANDBOX_QA === "1") {
    assertBeautySandboxQaEnvironment(env);
    return "beauty-sandbox-qa";
  }
  if (env.BEAUTY_LOCAL_QA === "1") {
    assertBeautyLocalQaEnvironment(env);
    return "local-beauty-qa";
  }
  if (env.IMAGE_ANNOUNCEMENTS_ACCEPTANCE === "1") {
    assertImageAnnouncementsAcceptance(env);
    return "local-image-announcements-qa";
  }
  // Native runtime opt-ins must never select the migration-enabled sports build mode.
  if ([PLAN_GRID_MAKEUP_PREVIEW_BRANCH,"fix/steam-group-partial-makeup",CUSTOMER_PRIMARY_PREVIEW_BRANCH,CUSTOMER_PARALLEL_PREVIEW_BRANCH,STEAM_TRANSACTION_REPLACEMENT_PREVIEW_BRANCH,CUSTOMER_PROFILE_MOBILE_PREVIEW_BRANCH,CUSTOMER_PROFILE_DENSITY_PREVIEW_BRANCH,CUSTOMER_PROFILE_PREVIEW_BRANCH].includes(env.VERCEL_GIT_COMMIT_REF)) {
    assertModuleRosterPreviewEnvironment(env);
    if (env.SPORTS_REDESIGN_PREVIEW) assertSportsRedesignPreviewEnvironment(env);
    return "module-roster-preview";
  }
  if ([...MIXED_ENROLLMENT_PREVIEW_BRANCHES,SCHEDULE_CONFLICT_PREVIEW_BRANCH,CALENDAR_PHASE_PREVIEW_BRANCH].includes(env.VERCEL_GIT_COMMIT_REF) || env.SPORTS_REDESIGN_PREVIEW || [env.VERCEL_GIT_COMMIT_REF, env.WORKERS_CI_BRANCH, env.CF_PAGES_BRANCH].some(branch=>[SILVERLILY_CALENDAR_PREVIEW_BRANCH,SETTINGS_OUTCOMES_PREVIEW_BRANCH,YOUNGSKY_SETTINGS_PREVIEW_BRANCH,SPORTS_REDESIGN_PREVIEW_BRANCH,SPORTS_CARD_MODES_PREVIEW_BRANCH,SPORTS_OPENING_GUIDE_PREVIEW_BRANCH,SPORTS_COACH_COMPENSATION_PREVIEW_BRANCH].includes(branch))) {
    assertSportsRedesignPreviewEnvironment(env);
    if ([SETTINGS_OUTCOMES_PREVIEW_BRANCH,YOUNGSKY_SETTINGS_PREVIEW_BRANCH].includes(env.VERCEL_GIT_COMMIT_REF)) assertModuleRosterPreviewEnvironment(env);
    return "sports-redesign-preview";
  }
  if (env.SPORTS_LIVE_FLOW_QA === "1") {
    assertSportsLiveFlowQaEnvironment(env);
    return "local-sports-qa";
  }
  if ([env.VERCEL_GIT_COMMIT_REF, env.WORKERS_CI_BRANCH, env.CF_PAGES_BRANCH].includes(STORE_MEMBER_WORKORDER_REVIEW_BRANCH)) {
    assertStoreMemberWorkorderReviewOnly(env);
    return "member-workorder-preview";
  }
  assertStoreNoticeReviewBuild(env);
  if (env.VERCEL_GIT_COMMIT_REF === STORE_NOTICE_REVIEW_BRANCH) return "module-roster-preview";
  if (isConsultationMockedUnitTest(env)) return "mocked-unit-test";
  if (isSportsSharedCardProductionRelease(env)) {
    if (env.CONSULTATION_PREVIEW_INTAKE_ENABLED === "true") {
      throw new Error("Consultation Preview intake flag must be disabled on production main.");
    }
    return "production";
  }
  if (env.VERCEL_GIT_COMMIT_REF === OPERATION_GUIDE_PREVIEW_BRANCH) {
    assertOperationGuidePreviewEnvironment(env);
    return "operation-guide-preview";
  }
  if ([BOOKING_PARTICIPANTS_PREVIEW_BRANCH, PARTICIPANT_LIFECYCLE_PREVIEW_BRANCH, PARTICIPANT_DAY_LIST_PREVIEW_BRANCH].includes(env.VERCEL_GIT_COMMIT_REF ?? "")) {
    assertBookingParticipantsPreviewEnvironment(env);
    return "booking-participants-preview";
  }
  if ([STEAM_TRANSACTION_REPLACEMENT_PREVIEW_BRANCH,CUSTOMER_PROFILE_MOBILE_PREVIEW_BRANCH,CUSTOMER_PROFILE_DENSITY_PREVIEW_BRANCH,CUSTOMER_PROFILE_PREVIEW_BRANCH,ANALYSIS_CUSTOMER_PREVIEW_BRANCH, PLAN_GRID_MAKEUP_PREVIEW_BRANCH,"fix/steam-group-partial-makeup",CUSTOMER_PRIMARY_PREVIEW_BRANCH,CUSTOMER_PARALLEL_PREVIEW_BRANCH, STEAM_BOOKING_COMPACT_PREVIEW_BRANCH, NEW_MEMBER_PURCHASE_LOGIN_PREVIEW_BRANCH, SETTINGS_OUTCOMES_PREVIEW_BRANCH,YOUNGSKY_SETTINGS_PREVIEW_BRANCH, MEMBER_LOGIN_UNTIL_USED_PREVIEW_BRANCH, MEMBER_LOGIN_RECOVERY_PREVIEW_BRANCH, RESTORE_BOOKING_DISPLAY_PREVIEW_BRANCH, COURSE_BUSINESS_BOUNDARIES_BRANCH, TRIAL_MEMBER_LOGIN_PREVIEW_BRANCH, ALLIANCE_ANNUAL_PRICE_PREVIEW_BRANCH, PRICING_PLAN_CLARITY_PREVIEW_BRANCH, UNLIMITED_GROWTH_PREVIEW_BRANCH, CUSTOMER_UNIFIED_DETAIL_PREVIEW_BRANCH, CANCEL_MISTAKEN_PLAN_PREVIEW_BRANCH, COURSE_SETTINGS_THREE_STATE_PREVIEW_BRANCH, COURSE_PLAN_TEACHING_PREVIEW_BRANCH, TEACHER_SESSION_PREVIEW_BRANCH, SPA_CUSTOMER_HEADER_PREVIEW_BRANCH, CUSTOMER_NOTE_PREVIEW_BRANCH, NOTE_REMINDER_PREVIEW_BRANCH, COURSE_PEOPLE_PREVIEW_BRANCH, BOOKING_PERSON_CARD_PREVIEW_BRANCH, COURSE_SIDEBAR_PREVIEW_BRANCH, BOOKING_CUSTOMER_PLANS_PREVIEW_BRANCH, TEACHER_OWN_INCOME_PREVIEW_BRANCH, RETENTION_CLARITY_PREVIEW_BRANCH, RETENTION_PREVIEW_BRANCH, MODULE_ROSTER_PREVIEW_BRANCH, UI_OPERATION_PREVIEW_BRANCH, INLINE_BOOKING_NOTES_PREVIEW_BRANCH, CUSTOMER_COURSE_PORTAL_PREVIEW_BRANCH, MUSIC_SETUP_PREVIEW_BRANCH, MUSIC_TEACHER_EDITOR_PREVIEW_BRANCH, MUSIC_TEACHER_SIMPLIFY_PREVIEW_BRANCH, MUSIC_TEACHER_TERMS_PREVIEW_BRANCH, ROOM_PERFORMANCE_PREVIEW_BRANCH, SETTINGS_PERFORMANCE_PREVIEW_BRANCH, STEAM_ROSTER_DENSITY_PREVIEW_BRANCH, STEAM_ROSTER_LEGACY_IPAD_PREVIEW_BRANCH, HQ_AUDIT_REFRESH_PREVIEW_BRANCH, AUDIT_READABLE_PREVIEW_BRANCH, TODO_DISMISS_PREVIEW_BRANCH, LOCAL_REFRESH_PREVIEW_BRANCH, TRIAL_PLAN_OPTIONS_PREVIEW_BRANCH, BOOKING_DETAIL_CLARITY_PREVIEW_BRANCH, COMPANION_INTAKE_PREVIEW_BRANCH, UNREGISTERED_PARTICIPANT_PREVIEW_BRANCH, WALK_IN_PARTICIPANT_PREVIEW_BRANCH].includes(env.VERCEL_GIT_COMMIT_REF ?? "")) {
    if (env.VERCEL_GIT_COMMIT_REF === STEAM_BOOKING_COMPACT_PREVIEW_BRANCH) assertBookingParticipantsPreviewEnvironment(env);
    assertModuleRosterPreviewEnvironment(env);
    return "module-roster-preview";
  }
  if ([HQ_INTAKE_LIST_PREVIEW_BRANCH, HQ_INTAKE_DETAIL_PREVIEW_BRANCH, HQ_PHONE_REVIEW_PREVIEW_BRANCH].includes(env.VERCEL_GIT_COMMIT_REF ?? "")) {
    assertHqIntakeListPreviewEnvironment(env);
    return "hq-intake-list-preview";
  }
  if (env.VERCEL_GIT_COMMIT_REF === HQ_LEGACY_IMPORT_PREVIEW_BRANCH) {
    assertHqLegacyImportPreviewEnvironment(env);
    return "hq-legacy-import-preview";
  }
  if (env.VERCEL_GIT_COMMIT_REF === SPORTS_ROSTER_PREVIEW_BRANCH) {
    assertSportsRosterPreviewEnvironment(env);
    return "sports-roster-preview";
  }
  if (env.VERCEL_GIT_COMMIT_REF === CONSULTATION_PREVIEW_BRANCH) {
    assertConsultationPreviewEnvironment(env);
    return "consultation-preview";
  }
  if (env.VERCEL_GIT_COMMIT_REF === STORE_OPERATION_AUDIT_PREVIEW_BRANCH) {
    assertStoreOperationAuditPreviewEnvironment(env);
    return "store-operation-audit-preview";
  }
  if (env.VERCEL_GIT_COMMIT_REF === MUSIC_RELEASE_BRANCH) {
    assertMusicNativeReleaseEnvironment(env);
    return "music-opening-preview";
  }
  if (env.VERCEL_GIT_COMMIT_REF === MUSIC_OPENING_BRANCH) {
    assertMusicOpeningPreviewEnvironment(env);
    return "music-opening-preview";
  }
  if (env.VERCEL_GIT_COMMIT_REF === COURSE_SELF_BOOKING_PREVIEW_BRANCH) {
    assertCourseSelfBookingPreviewEnvironment(env);
    return "course-self-booking-preview";
  }
  if ([SHARED_TRIAL_FEE_PREVIEW_BRANCH,MUSIC_TRIAL_FEE_PREVIEW_BRANCH].includes(env.VERCEL_GIT_COMMIT_REF)) {
    assertSportsSharedCardPreviewEnvironment(env);
    return "module-roster-preview";
  }
  if (env.VERCEL_GIT_COMMIT_REF === TRIAL_BOOKING_PHOTO_PREVIEW_BRANCH) {
    assertSportsSharedCardPreviewEnvironment(env);
    return "sports-shared-card-preview";
  }
  if (["fix/liff-health-timeout-20261214", "fix/customer-line-binding-management-20261029", "fix/plan-card-management-20261029", "perf/digital-manager-initial-count-20261031", "feat/plan-session-adjustment-20261030", "feat/store-manager-bell-20261030"].includes(env.VERCEL_GIT_COMMIT_REF ?? "")) {
    // Same exact repository, isolated connection and notification gates. This
    // customer-only review must never apply unrelated pending migrations.
    assertSportsSharedCardPreviewEnvironment(env);
    return "module-roster-preview";
  }
  assertSportsSharedCardPreviewEnvironment(env);
  return "sports-shared-card-preview";
}
