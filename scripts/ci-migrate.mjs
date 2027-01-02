// Review-only: connected build providers must stop before accessing any database.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("fix/dashboard-module-read-20261231")) {
  throw Error("Dashboard module read review cannot deploy or access hosted databases");
}
// LINE identity-source review: only the exact integration branch may build, as an isolated
// Vercel Preview (checked by assertReviewedReleaseEnvironment, migrations skipped). Its schema
// was applied to steamfoot-preview separately (2026-12-04, user authorized). Other refs stop.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].some(ref => typeof ref === "string" && ref.startsWith("claude/steamfoot-line-binding-ai-fix-7npsxm")) &&
    !(process.env.VERCEL === "1" && process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === "claude/steamfoot-line-binding-ai-fix-7npsxm")) {
  throw Error("LINE identity-source review cannot deploy or access hosted databases");
}
// P0 review remains local/CI until its exact migration and release are approved.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("fix/brand-ai-p0-quality")) {
  throw Error("Brand AI P0 review cannot deploy or access databases");
}
// Communication-framework review is local/CI only until a release is approved.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("feat/ai-customer-service-framework")) {
  throw Error("AI customer service review branch cannot deploy or access databases");
}
// V2 is local/CI review only; no hosted writes or deployments authorized.
if ([process.env.VERCEL_GIT_COMMIT_REF,process.env.WORKERS_CI_BRANCH,process.env.CF_PAGES_BRANCH].includes("feat/brand-line-ai-v2")) throw Error("Brand AI V2 review branch cannot deploy or access databases");
// Fee-list release review uses an isolated local UI preview only.
// Stop connected build providers before any database work on this branch.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].some(ref=>["feat/course-fee-groups-20261111","feat/course-multi-subject-fees-20261111","fix/course-review-image-build-inputs-20261111"].includes(ref))) {
  throw new Error("Fee-list review cannot deploy or execute migrations; use the isolated local preview.");
}

// Exact, loopback-only rehearsal of this dispatcher. It cannot use deployed metadata.
if (process.env.DIGITAL_MANAGER_MIGRATION_QA === '1') {
  const {assertDigitalManagerLocalEnvironment,runDigitalManagerLocalRehearsal}=await import('./digital-manager-migration-review.mjs');
  assertDigitalManagerLocalEnvironment(process.env);
  const {PrismaClient}=await import('@prisma/client');
  const {execFileSync}=await import('node:child_process');
  const qaClient=new PrismaClient({datasources:{db:{url:process.env.DIRECT_URL}}});
  try {
    const result=await runDigitalManagerLocalRehearsal(qaClient,args=>{
      try{execFileSync('npx',['prisma',...args],{stdio:['ignore','pipe','pipe'],env:process.env});return {exitCode:0};}
      catch(error){return {exitCode:error.status??1};}
    },process.env);
    console.info(`digital-manager-local: ${result}`);
  } finally {await qaClient.$disconnect();}
  process.exit(0);
}

// A not-yet-provisioned, dedicated test branch must fail closed until its
// source-controlled project ref is reviewed and pinned. Never run migrations.
import {assertBeautyPurchaseIsolatedPreview,BEAUTY_PURCHASE_QA_BRANCH} from './beauty-purchase-isolated-preview-scope.mjs';
if (process.env.BEAUTY_ISOLATED_PURCHASE_QA === '1' || [process.env.VERCEL_GIT_COMMIT_REF,process.env.WORKERS_CI_BRANCH,process.env.CF_PAGES_BRANCH].includes(BEAUTY_PURCHASE_QA_BRANCH)) {
  await assertBeautyPurchaseIsolatedPreview(process.env);
  console.info('[beauty-purchase-isolated-preview] isolated_database=true migrations_skipped=true notifications_blocked=true');
  process.exit(0);
}

// Explicitly authorized test deployment; schema installation remains separate.
import { assertBeautyHostedPreviewEnvironment, BEAUTY_HOSTED_PREVIEW_BRANCH } from './consultation-preview-scope.mjs';
if (process.env.BEAUTY_HOSTED_PREVIEW === '1' || [process.env.VERCEL_GIT_COMMIT_REF,process.env.WORKERS_CI_BRANCH,process.env.CF_PAGES_BRANCH].includes(BEAUTY_HOSTED_PREVIEW_BRANCH)) {
  assertBeautyHostedPreviewEnvironment(process.env);
  console.info('[beauty-hosted-preview] isolated_database=true migrations_skipped=true notifications_blocked=true');
  process.exit(0);
}

// Historical implementation branch stays review-only; deploy only the clean Preview branch.
if ([process.env.VERCEL_GIT_COMMIT_REF,process.env.WORKERS_CI_BRANCH,process.env.CF_PAGES_BRANCH].includes("feat/beauty-module-20261020")) throw new Error("Beauty review cannot deploy or execute migrations.");

// Release candidates are read-only isolated previews; never apply pending migrations.
if ([process.env.VERCEL_GIT_COMMIT_REF,process.env.WORKERS_CI_BRANCH,process.env.CF_PAGES_BRANCH].includes("release/music-production-20261023")) {
 const {runMusicNativeSchemaPreflight}=await import("./music-release-preflight.mjs");
 await runMusicNativeSchemaPreflight(process.env);
 console.info("[music-release-preview] isolated_database=true migrations_skipped=true");
 process.exit(0);
}

// Isolated feature review: hosted builds must stop before migrations or deployment.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("feat/image-announcements")) {
  throw new Error("Image announcements review cannot deploy or execute migrations; use the isolated local Preview.");
}

// Review-only branch: reject hosted builds before database work.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("fix/sports-series-capacity-isolation-20261019")) {
  throw new Error("Sports series isolation review cannot deploy or execute migrations.");
}

// Review-only branch: reject hosted builds before database work.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("fix/sports-permanent-capacity-20261019")) {
  throw new Error("Sports capacity review cannot deploy or execute migrations.");
}

// Review-only branch: reject hosted builds before database work.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("fix/sports-subscription-expansion-20261019")) {
  throw new Error("Sports subscription review cannot deploy or execute migrations.");
}

// Review-only branch: never deploy or access a database.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("fix/sports-onboarding-flow-20261019")) {
  throw new Error("Sports onboarding review cannot deploy or execute migrations.");
}

// Entry review only: reject hosted builds before any database or migration work.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("codex/sports-native-entry-20261019")) {
  throw new Error("Sports native entry review cannot deploy or execute migrations.");
}

// Review only: stop before a client or migration subprocess can be constructed.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("codex/sports-formalization-20261019")) {
  throw new Error("Sports formalization review cannot deploy or execute migrations.");
}

// Integration review is never a deployment or a database execution path.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("codex/sports-integration-review-20261019")) {
  throw new Error("Sports integration review cannot deploy or execute migrations.");
}

// Review implementation only. No deployment or database work.
if([process.env.VERCEL_GIT_COMMIT_REF,process.env.WORKERS_CI_BRANCH,process.env.CF_PAGES_BRANCH].includes("codex/sports-production-enable")){
 throw new Error("Sports enablement review branch deployment is disabled.");
}

// Registration/review only: never deploy or access a database on this branch.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("codex/sports-production-migration-review")) {
  throw new Error("Sports production migration review branch deployment is disabled; database execution is not authorized.");
}

// Migration candidates are review-only: stop hosted builds before database work.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("codex/sports-cancel-migration-rehearsal")) {
  throw new Error("Sports migration rehearsal review branch deployment is disabled; no database work is authorized.");
}

// Public article review must not trigger a preview build or database work.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("content/approved-business-guides-20261008")) {
  throw new Error("Public article review branch deployment is disabled; production main remains enabled.");
}

// Store-view verification must never migrate or query the live database.
if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === "feat/hq-store-real-view-20261007") {
  if (![process.env.DATABASE_URL, process.env.DIRECT_URL].every(isIsolatedCourseConnection))
    throw new Error("HQ store-view Preview requires isolated database overrides for both connections.");
}

// This review branch must not deploy or access a database before separate approval.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("fix/public-seo-crawlers-20261007")) {
  throw new Error("SEO review branch deployment is disabled; use local verification.");
}

// HQ ordering preview requires the same isolated test database as archive verification.
if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === "feat/hq-store-organization-order") {
  if (![process.env.DATABASE_URL, process.env.DIRECT_URL].every(isIsolatedCourseConnection))
    throw new Error("HQ organization Preview requires the isolated database for both connections.");
}

// Archive preview must use the isolated database; never migrate production here.
if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === "fix/hq-store-archive") {
  if (!isIsolatedCourseConnection(process.env.DATABASE_URL) || !isIsolatedCourseConnection(process.env.DIRECT_URL))
    throw new Error("Store archive Preview requires the isolated preview database.");
}

import { assertCourseBusinessBoundariesPreview } from "./course-business-boundaries-preview-scope.mjs";
if (assertCourseBusinessBoundariesPreview(process.env)) {
  console.info("[course-business-boundaries-preview] isolated_database=true migrations_skipped=true notifications_blocked=true");
  process.exit(0);
}

import { isGuideUiPreview } from "./guide-ui-preview-scope.mjs";
if (isGuideUiPreview()) {
  console.info("[guide-ui-preview] database_disabled=true migrations_skipped=true");
  process.exit(0);
}

import { assertReviewedReleaseEnvironment } from "./consultation-preview-scope.mjs";

// Validate the exact release mode before any migration subprocess or DB client.
const releaseMode = assertReviewedReleaseEnvironment(process.env);
if(releaseMode==="subscription-referral-qa"){console.info("[referral-qa] restricted_isolated_role=true migrations_skipped=true deliveries_blocked=true");process.exit(0);}
const { assertCourseAgreementsBuildConfiguration } = await import('./course-agreements-build-readiness.mjs');
assertCourseAgreementsBuildConfiguration(process.env);
if (releaseMode === 'course-agreements-preview') {
  console.info('[course-agreements-preview] isolated_database=true migrations_skipped=true notifications_blocked=true');
  process.exit(0);
}
if(releaseMode==="compact-operations-preview"){console.info("[compact-operations-preview] isolated_database=true restricted_role=true migrations_skipped=true notifications_blocked=true");process.exit(0);}
if (releaseMode === "beauty-release-qa") {
  console.info("[beauty-release-qa] isolated_database=true migrations_skipped=true notifications_blocked=true");
  process.exit(0);
}
if (releaseMode === "beauty-production-qa") {
  console.info("[beauty-production-qa] local_production_runtime=true isolated_database=true migrations_skipped=true module_closed=true notifications_blocked=true");
  process.exit(0);
}
if (releaseMode === "sports-redesign-preview") {
  console.info("[sports-redesign-preview] isolated_database=true migrations_skipped=true notifications_blocked=true");
  process.exit(0);
}
if (process.env.VERCEL_GIT_COMMIT_REF === "feat/customer-unified-detail-20261012") {
  const { verifyBookingParticipantsPreviewReadiness } = await import("./booking-participants-preview-readiness.mjs");
  await verifyBookingParticipantsPreviewReadiness(process.env);
  const { verifyUnregisteredParticipantSchema } = await import("./booking-unregistered-payment-readiness.mjs");
  await verifyUnregisteredParticipantSchema(process.env);
}
if (releaseMode === "member-workorder-preview") {
  const { verifyStoreMemberWorkorderSchema } = await import("./store-member-workorder-review-gate.mjs");
  await verifyStoreMemberWorkorderSchema(process.env);
  process.exit(0); // Only separately authorized SQL; never run pending migrations.
}
if (process.env.VERCEL_GIT_COMMIT_REF === "fix/unregistered-companion-payment-20261011") {
  const { verifyUnregisteredParticipantSchema } = await import("./booking-unregistered-payment-readiness.mjs");
  await verifyUnregisteredParticipantSchema(process.env);
}
if (releaseMode === "production" && process.env.BOOKING_PARTICIPANTS_ENABLED === "true") {
  const { verifyBookingParticipantsProductionReadiness } = await import("./booking-participants-preview-readiness.mjs");
  await verifyBookingParticipantsProductionReadiness(process.env);
}
if (releaseMode === "booking-participants-preview") {
  const { verifyBookingParticipantsPreviewReadiness } = await import("./booking-participants-preview-readiness.mjs");
  await verifyBookingParticipantsPreviewReadiness(process.env);
  process.exit(0); // DDL and test fixtures need a separate reviewed operation.
}
if (releaseMode === "operation-guide-preview") {
  console.info("[operation-guide-preview] isolated_database=true notifications_blocked=true migrations_skipped=true");
  process.exit(0);
}
if (releaseMode === "hq-legacy-import-preview") {
  console.info("[hq-legacy-import-preview] isolated_database=true notifications_blocked=true public_intake_disabled=true migrations_skipped=true");
  process.exit(0);
}
if (releaseMode === "hq-intake-list-preview") {
  console.info("[hq-intake-list-preview] isolated_database=true notifications_blocked=true public_intake_disabled=true migrations_skipped=true");
  process.exit(0);
}
if (releaseMode === "music-opening-preview") {
  // Opening schema is separately approved and checked by the read-only preflight.
  // Never apply unrelated pending migrations in this isolated Preview.
  console.info("[music-opening-preview-preflight] isolated_database=true notifications_blocked=true migrations_skipped=true");
  process.exit(0);
}
if (releaseMode === "course-self-booking-preview") {
  const { verifyCourseSelfBookingPreviewReadiness } = await import("./course-self-booking-preview-scope.mjs");
  await verifyCourseSelfBookingPreviewReadiness(process.env);
  process.exit(0); // Only the separately approved two-column DDL may run.
}
if (releaseMode === "module-roster-preview") {
  console.info("[module-roster-preview] isolated_database=true notifications_blocked=true migrations_skipped=true");
  process.exit(0);
}
if (releaseMode === "sports-roster-preview") {
  // Visual checks reuse existing test records. No schema or fixture writes.
  console.info("[sports-roster-preview] isolated_database=true notifications_blocked=true migrations_skipped=true");
  process.exit(0);
}
if (releaseMode === "consultation-preview") {
  // Consultation uses only its separately approved two-table DDL. Never run
  // unrelated pending migrations for this isolated candidate.
  console.info("[consultation-preview-preflight] isolated_database=true notifications_blocked=true flags_enabled=true migrations_skipped=true");
  process.exit(0);
}
if (releaseMode === "store-operation-audit-preview") {
  console.info("[store-operation-audit-preview-preflight] isolated_database=true; notifications_blocked=true; environment=preview");
}
if (releaseMode === "sports-shared-card-preview") {
  console.info("[sports-shared-card-preview-preflight] isolated_database=true; notifications_blocked=true; environment=preview");
}

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { IMAGE_ANNOUNCEMENTS_MIGRATION, IMAGE_ANNOUNCEMENTS_MIGRATION_FILE, IMAGE_ANNOUNCEMENTS_CHECKSUM, runImageAnnouncementsMigration } from "./image-announcements-production-migration.mjs";
import { REMINDER_DIAGNOSTIC_MIGRATION, REMINDER_DIAGNOSTIC_MIGRATION_FILE, REMINDER_DIAGNOSTIC_CHECKSUM, isReminderDiagnosticDirectConnection, runReminderDiagnosticMigration } from "./reminder-diagnostic-production-migration.mjs";
import { DIGITAL_MANAGER_REVIEW_TARGET, DIGITAL_MANAGER_REVIEW_FILE, DIGITAL_MANAGER_REVIEW_CHECKSUM, runDigitalManagerProductionCandidate } from "./digital-manager-migration-review.mjs";
import { requiresCoursePreviewCheck, isIsolatedCourseConnection } from "./course-preview-scope.mjs";
import { buildAuditPreviewMigrationSql } from "./audit-preview-migrations.mjs";

// Guide acceptance must fail closed before build queries if either connection is not isolated.
// All three business clients use DATABASE_URL; Prisma schemas use DIRECT_URL.
if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === "docs/operation-guide-audit-20261004") {
  if (![process.env.DATABASE_URL, process.env.DIRECT_URL].every(isIsolatedCourseConnection))
    throw new Error("Operation guide Preview requires the existing isolated test database for both connections.");
  console.info("[operation-guide-preview-preflight] isolated_database=true");
}

// Inventory preview must never migrate the live database.
if (process.env.VERCEL_ENV === "preview" && ["feat/inventory-workspace-20261005", "fix/staff-account-editor-20261005", "feat/inventory-returns-20261007"].includes(process.env.VERCEL_GIT_COMMIT_REF)) {
  if (![process.env.DATABASE_URL, process.env.DIRECT_URL].every(isIsolatedCourseConnection))
    throw new Error("Inventory preview requires the isolated database for both connections.");
}

// Care lifecycle has additive schema fields: preview may only migrate the isolated database.
if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === "feat/customer-care-lifecycle-20261006") {
  if (![process.env.DATABASE_URL, process.env.DIRECT_URL].every(isIsolatedCourseConnection))
    throw new Error("Customer care Preview requires isolated database overrides before migration.");
  // Apply only this additive migration; do not deploy unrelated pending migrations.
  execFileSync("npx", ["prisma", "db", "execute", "--file", "prisma/migrations/20261006070000_customer_care_lifecycle/migration.sql", "--schema", "prisma"], { stdio: "inherit" });
}

// Unified operation-audit preview must never read from or write to production.
// Fail the deployment before Prisma migrations/build queries when the branch
// override is missing or points at any non-isolated database.
if (
  process.env.VERCEL_ENV === "preview" &&
  (process.env.VERCEL_GIT_COMMIT_REF === "feat/unified-operation-audit-center" || process.env.VERCEL_GIT_COMMIT_REF === "feat/hq-login-operation-audit")
) {
  if (
    !isIsolatedCourseConnection(process.env.DATABASE_URL) ||
    !isIsolatedCourseConnection(process.env.DIRECT_URL)
  ) {
    throw new Error("Operation audit Preview requires the isolated preview database for both connections.");
  }
  console.info("[operation-audit-preview-preflight] isolated_database=true");
  if (process.env.VERCEL_GIT_COMMIT_REF === "feat/hq-login-operation-audit") {
    execFileSync("npx", ["prisma", "db", "execute", "--stdin", "--schema", "prisma"], {
      input: buildAuditPreviewMigrationSql(), stdio: ["pipe", "inherit", "inherit"],
    });
    console.info("[operation-audit-preview-migration] audit_schema_ready=true");
  }
}

// Transaction-panel verification must stop before any database access if isolation is missing.
if (process.env.VERCEL_ENV === "preview" && ["fix/transaction-panel-intent-retry-20261005", "fix/course-growth-panel-retry-20261005", "fix/quick-cashbook-panel-reader-20261005", "fix/quick-cashbook-read-latency-20261005"].includes(process.env.VERCEL_GIT_COMMIT_REF)) {
  if (!isIsolatedCourseConnection(process.env.DATABASE_URL) || !isIsolatedCourseConnection(process.env.DIRECT_URL))
    throw new Error("Transaction panel Preview requires the isolated preview database.");
  console.info("[transaction-panel-preview-preflight] isolated_database=true");
}

// Creation-sheet and drag-order verification must use the isolated preview database.
if (process.env.VERCEL_ENV === "preview" && ["fix/steam-booking-create-sheets", "fix/shared-label-sort-motion", "fix/label-sync-sequence", "fix/booking-header-density", "fix/shared-panel-loading", "fix/customer-drawer-list-sync-20261005", "fix/panel-acceptance-collection-summary", "fix/booking-form-filter-rwd", "fix/cash-payment-form-rwd", "fix/customer-plan-form-rwd", "fix/settings-form-rwd", "fix/rwd-entry-review"].includes(process.env.VERCEL_GIT_COMMIT_REF)) {
  if (!isIsolatedCourseConnection(process.env.DATABASE_URL) || !isIsolatedCourseConnection(process.env.DIRECT_URL))
    throw new Error("Booking sheets Preview requires the isolated preview database.");
  console.info("[booking-sheets-preview-preflight] isolated_database=true");
}

// Shared labels preview is restricted to the isolated test database.
if (process.env.VERCEL_ENV === "preview" && ["feat/shared-customer-labels", "feat/hq-feature-three-state", "feat/shared-admin-visual-alignment"].includes(process.env.VERCEL_GIT_COMMIT_REF)) {
  if (!isIsolatedCourseConnection(process.env.DATABASE_URL) || !isIsolatedCourseConnection(process.env.DIRECT_URL))
    throw new Error("Customer labels Preview requires the isolated preview database for both connections.");
}

// Steamfoot rent preview must never run against the production database.
if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === "codex/steamfoot-rent-monthly") {
  if (!isIsolatedCourseConnection(process.env.DATABASE_URL) || !isIsolatedCourseConnection(process.env.DIRECT_URL))
    throw new Error("Steamfoot rent Preview requires the isolated preview database for both connections.");
}

// Course acceptance preflight: read-only and restricted to this Preview branch.
// Never print connection strings, credentials, or raw database errors.
if (requiresCoursePreviewCheck(process.env)) {
  const target = {
    databaseIsTest: isIsolatedCourseConnection(process.env.DATABASE_URL),
    directIsTest: isIsolatedCourseConnection(process.env.DIRECT_URL),
  };
  console.info("[course-preview-preflight] target", target);
  if (!target.databaseIsTest || !target.directIsTest)
    throw new Error("Course Preview requires the isolated test database for both connections.");
  const checkedUrl = new URL(process.env.DATABASE_URL);
  checkedUrl.searchParams.set("connection_limit", "1");
  checkedUrl.searchParams.set("connect_timeout", "10");
  checkedUrl.searchParams.set("pool_timeout", "10");
  if (checkedUrl.hostname.endsWith(".pooler.supabase.com"))
    checkedUrl.searchParams.set("pgbouncer", "true");
  const checkClient = new PrismaClient({
    datasources: { db: { url: checkedUrl.toString() } },
    log: [],
  });
  try {
    await checkClient.$queryRawUnsafe('SELECT 1 FROM "CourseSession" LIMIT 1');
    await checkClient.$queryRawUnsafe('SELECT "remaining", "expiresAt", "closedAt" FROM "CoursePointCard" LIMIT 1');
    await checkClient.$queryRawUnsafe('SELECT "operatorCustomerId", "status", "checkedInAt", notes FROM "CourseBooking" LIMIT 1');
    await checkClient.$queryRawUnsafe('SELECT "capacity", "details" FROM "CourseRoom" LIMIT 1');
    if(process.env.VERCEL_GIT_COMMIT_REF === "feat/shared-customer-labels") {
      await checkClient.$queryRawUnsafe('SELECT "rentalEnabled", "rentalHourlyRate", "rentalBufferMinutes" FROM "CourseRoom" LIMIT 1');
      await checkClient.$queryRawUnsafe('SELECT "isTrial" FROM "CourseSession" LIMIT 1');
      await checkClient.$queryRawUnsafe('SELECT id, revision FROM "CourseRental" LIMIT 1');
      await checkClient.$queryRawUnsafe('SELECT id, status FROM "CourseRentalPayment" LIMIT 1');
      await checkClient.$queryRawUnsafe('SELECT id, kind, status FROM "CourseCoachNotification" LIMIT 1');
    }
    await checkClient.$queryRawUnsafe('SELECT "courseMemberEnabled" FROM "StaffMemberLink" LIMIT 1');
    await checkClient.$queryRawUnsafe('SELECT phone, "emergencyContactName", "emergencyContactPhone" FROM "Staff" LIMIT 1');
    await checkClient.$queryRawUnsafe('SELECT "unit", "templateIds" FROM "CoursePointCard" LIMIT 1');
    await checkClient.$queryRawUnsafe('SELECT id, note, "revenueStaffId", "voidedAt" FROM "CoursePurchase" LIMIT 1');
    await checkClient.$queryRawUnsafe('SELECT id, amount, method FROM "CoursePurchaseRefund" LIMIT 1');
    await checkClient.$queryRawUnsafe('SELECT "emergencyContactName", "emergencyContactPhone" FROM "Customer" LIMIT 1');
    await checkClient.$queryRawUnsafe('SELECT "courseBookingId", "courseCardId" FROM "MessageLog" LIMIT 1');
    await checkClient.$queryRawUnsafe('SELECT "lowBalanceEnabled", "lowBalanceThreshold" FROM "CoursePointPlan" LIMIT 1');
    await checkClient.$queryRawUnsafe('SELECT id, "stoppedAt" FROM "CourseBalanceReminderPreference" LIMIT 1');
    await checkClient.$queryRawUnsafe('SELECT "bookingKind", "trialPrice" FROM "CourseBooking" LIMIT 1');
    await checkClient.$queryRawUnsafe('SELECT id, "paymentSplits", "voidedAt" FROM "CourseTrialPayment" LIMIT 1');
    await checkClient.$queryRawUnsafe('SELECT "storeCost", "termSessionIds" FROM "CoursePointPlan" LIMIT 1');
    await checkClient.$queryRawUnsafe('SELECT "storeCostSnapshot", "developerProfitSnapshot" FROM "CoursePurchase" LIMIT 1');
    if(["codex/course-monthly-settlement", "codex/course-monthly-usability", "codex/course-monthly-notifications"].includes(process.env.VERCEL_GIT_COMMIT_REF)) {
      await checkClient.$queryRawUnsafe('SELECT "profitEnabled", "feeEnabled", revision FROM "CourseSettlementSetting" LIMIT 1');
      await checkClient.$queryRawUnsafe('SELECT fingerprint, snapshot FROM "CourseMonthlySettlement" LIMIT 1');
      await checkClient.$queryRawUnsafe('SELECT amount, "purchaseId" FROM "CourseProfitPayment" LIMIT 1');
    }
    if(process.env.VERCEL_GIT_COMMIT_REF === "codex/course-monthly-usability") {
      await checkClient.$queryRawUnsafe('SELECT "personalIncomeEnabled" FROM "CourseSettlementSetting" LIMIT 1');
    }
    if(process.env.VERCEL_GIT_COMMIT_REF === "codex/course-monthly-notifications") {
      await checkClient.$queryRawUnsafe('SELECT "personalIncomeEnabled" FROM "CourseSettlementSetting" LIMIT 1');
      await checkClient.$queryRawUnsafe('SELECT "retryKey", status, "leaseUntil" FROM "CourseMonthlyNotification" LIMIT 1');
    }
    console.info("[course-preview-preflight] course_schema_readable=true; points_schema=20260917094700; trial_schema=20260917143018");
  } catch {
    throw new Error("Course Preview test database connection or course schema check failed.");
  } finally { await checkClient.$disconnect(); }
}


const EXPECTED_ENVIRONMENT = "production";
const EXPECTED_PROJECT_REF = "qijlnhtpbintanzpxkvf";
export const MESSENGER_MIGRATION =
  "20260729090000_add_messenger_audit_runs";
export const PAYMENT_SPLIT_MIGRATION =
  "20260801090000_add_transaction_payment_splits";
export const HUMAN_SUPPORT_SUMMARY_MIGRATION =
  "20260802090000_add_digital_butler_human_support_summary";
export const PAYMENT_SPLIT_RLS_MIGRATION =
  "20260808090000_enable_transaction_payment_split_rls";
export const TRANSACTION_CONVERSION_SNAPSHOT_MIGRATION =
  "20260814183000_add_transaction_conversion_snapshot";
export const RECURRING_CONFIRMATION_MIGRATION =
  "20260826143000_add_recurring_confirmation_notification";
export const STAFF_MEMBER_LINK_MIGRATION =
  "20260913090000_add_staff_member_link";
export const SPA_MEMBER_STAFF_RELEASE_TARGET =
  "spa_member_staff_release_20260914";
export const PRODUCTION_MIGRATION_TARGET_ENV = "PRODUCTION_MIGRATION_TARGET";
export const APPROVED_PRODUCTION_MIGRATION_TARGETS = [
  IMAGE_ANNOUNCEMENTS_MIGRATION,
  PAYMENT_SPLIT_MIGRATION,
  HUMAN_SUPPORT_SUMMARY_MIGRATION,
  PAYMENT_SPLIT_RLS_MIGRATION,
  TRANSACTION_CONVERSION_SNAPSHOT_MIGRATION,
  DIGITAL_MANAGER_REVIEW_TARGET,
  REMINDER_DIAGNOSTIC_MIGRATION,
];
export const MESSENGER_CHECKSUM =
  "6edbd88d9fd2ab9e368b963d21f7d90ef2ed1f8e8c467a29c20f9a3c8d8e1488";
export const PAYMENT_SPLIT_CHECKSUM =
  "74750d2d3f24dba84a4f58380a8ed9868734500ddd50e8d632d223cefeb07287";
export const HUMAN_SUPPORT_SUMMARY_CHECKSUM =
  "9218b485f642748141666778d7643bc5ba1aee27541ae8dc17461dacd3884ad5";
export const PAYMENT_SPLIT_RLS_CHECKSUM =
  "bdc2cd86ea67507df334271b3589c7e416bad4ec2c1cddc96da23b7f3d0f2064";
export const TRANSACTION_CONVERSION_SNAPSHOT_CHECKSUM =
  "71f451fb1a4830543ab32c6d7f6ed2ef88be7b0fd6a9bbd5ffe69e0e50148e13";
export const RECURRING_CONFIRMATION_CHECKSUM =
  "c1acba47d93b5f2b0e0e5f8fb1dbc54837640d8c2b2f64b2da0a2366ee74fa2c";
export const STAFF_MEMBER_LINK_CHECKSUM =
  "97bc01e987723d307f895f54282636c441919a70584a660f6ab9f45c6b3be180";
const PENDING_MIGRATIONS_HEADER =
  /Following migrations? have not yet been applied:/;
const MESSENGER_MIGRATION_FILE =
  `prisma/migrations/${MESSENGER_MIGRATION}/migration.sql`;
const PAYMENT_SPLIT_MIGRATION_FILE =
  `prisma/migrations/${PAYMENT_SPLIT_MIGRATION}/migration.sql`;
const HUMAN_SUPPORT_SUMMARY_MIGRATION_FILE =
  `prisma/migrations/${HUMAN_SUPPORT_SUMMARY_MIGRATION}/migration.sql`;
const PAYMENT_SPLIT_RLS_MIGRATION_FILE =
  `prisma/migrations/${PAYMENT_SPLIT_RLS_MIGRATION}/migration.sql`;
const TRANSACTION_CONVERSION_SNAPSHOT_MIGRATION_FILE =
  `prisma/migrations/${TRANSACTION_CONVERSION_SNAPSHOT_MIGRATION}/migration.sql`;
const RECURRING_CONFIRMATION_MIGRATION_FILE =
  `prisma/migrations/${RECURRING_CONFIRMATION_MIGRATION}/migration.sql`;
const STAFF_MEMBER_LINK_MIGRATION_FILE =
  `prisma/migrations/${STAFF_MEMBER_LINK_MIGRATION}/migration.sql`;
const recurringConfirmationColumns = [
  "confirmationNotificationClaimedAt",
  "confirmationNotificationError",
  "confirmationNotificationSentAt",
  "confirmationNotificationStatus",
];
const expectedStaffMemberLinkColumns = [
  ["createdAt", "timestamp without time zone", "timestamp", "NO", "CURRENT_TIMESTAMP"],
  ["id", "text", "text", "NO", null],
  ["linkedAt", "timestamp without time zone", "timestamp", "NO", "CURRENT_TIMESTAMP"],
  ["linkedByUserId", "text", "text", "YES", null],
  ["revokedAt", "timestamp without time zone", "timestamp", "YES", null],
  ["staffId", "text", "text", "NO", null],
  ["storeId", "text", "text", "NO", null],
  ["updatedAt", "timestamp without time zone", "timestamp", "NO", null],
  ["userId", "text", "text", "NO", null],
];
const expectedStaffMemberLinkConstraints = [
  "StaffMemberLink_linkedByUserId_fkey",
  "StaffMemberLink_pkey",
  "StaffMemberLink_staffId_storeId_fkey",
  "StaffMemberLink_storeId_fkey",
  "StaffMemberLink_userId_fkey",
];
const expectedStaffMemberLinkIndexes = [
  "StaffMemberLink_storeId_revokedAt_idx",
  "StaffMemberLink_userId_idx",
  "uq_staff_member_link_staff_store",
  "uq_staff_member_link_user_store",
];
const transactionConversionSnapshotColumns = [
  "conversionEffectsApplied", "conversionSnapshotCaptured",
  "firstTopupRewardsApplied", "firstTopupReferrerRewardApplied",
  "firstTopupSelfRewardApplied", "preConversionCustomerStage",
  "preConversionSelfBookingEnabled", "preConversionConvertedAt",
  "conversionAppliedConvertedAt",
];

const expectedMessengerColumns = [
  ["id", "text", "text", "NO", null],
  ["storeId", "text", "text", "NO", null],
  ["requestedByUserId", "text", "text", "NO", null],
  ["createdAt", "timestamp without time zone", "timestamp", "NO", "CURRENT_TIMESTAMP"],
  ["completedAt", "timestamp without time zone", "timestamp", "YES", null],
  ["status", "USER-DEFINED", "MessengerAuditStatus", "NO", "'RUNNING'::\"MessengerAuditStatus\""],
  ["appValidated", "boolean", "bool", "YES", null],
  ["pageTokenMatches", "boolean", "bool", "YES", null],
  ["callbackMatches", "boolean", "bool", "YES", null],
  ["configuredFields", "ARRAY", "_text", "NO", "ARRAY[]::text[]"],
  ["missingFields", "ARRAY", "_text", "NO", "ARRAY[]::text[]"],
  ["pageAttached", "boolean", "bool", "YES", null],
  ["callsSafeSummary", "jsonb", "jsonb", "YES", null],
  ["errorCode", "text", "text", "YES", null],
];
const expectedPaymentMethodValues = [
  "CASH", "TRANSFER", "LINE_PAY", "CREDIT_CARD", "OTHER", "UNPAID",
];
const expectedMessengerForeignKeys = [
  "MessengerAuditRun_requestedByUserId_fkey",
  "MessengerAuditRun_storeId_fkey",
];
const expectedMessengerIndexes = [
  "MessengerAuditRun_requestedByUserId_createdAt_idx",
  "MessengerAuditRun_storeId_createdAt_idx",
];
const expectedPaymentSplitConstraints = [
  "TransactionPaymentSplit_pkey",
  "TransactionPaymentSplit_transactionId_fkey",
];
const expectedPaymentSplitIndexes = [
  "TransactionPaymentSplit_paymentMethod_idx",
  "TransactionPaymentSplit_transactionId_idx",
];
const expectedPaymentSplitColumns = [
  ["id", "text", "text", "NO", null],
  ["transactionId", "text", "text", "NO", null],
  ["paymentMethod", "USER-DEFINED", "PaymentMethod", "NO", null],
  ["amount", "numeric", "numeric", "NO", null],
  ["createdAt", "timestamp without time zone", "timestamp", "NO", "CURRENT_TIMESTAMP"],
];
const expectedHumanSupportSummaryColumns = [
  ["customerDisplayName", "text", "text", "YES", null],
  ["customerAvatarUrl", "text", "text", "YES", null],
  ["customerReference", "text", "text", "YES", null],
  ["lastMessageCiphertext", "bytea", "bytea", "YES", null],
  ["lastMessageIv", "bytea", "bytea", "YES", null],
  ["lastMessageAuthTag", "bytea", "bytea", "YES", null],
  ["lastMessageAt", "timestamp without time zone", "timestamp", "YES", null],
];
const HUMAN_SUPPORT_SUMMARY_INDEX =
  "DigitalButlerLead_handoff_lookup_idx";
const expectedHumanSupportSummaryIndexColumns = [
  "storeId", "completionActionKey", "assignedStaffId",
];

function log(event) {
  console.log(`ci-migrate: ${event}`);
}

function abort(code) {
  console.error(`ci-migrate: recovery_aborted code=${code}`);
  process.exit(1);
}

export function projectRefFromConnectionString(value, expectedPort) {
  if (!value) return null;

  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.port !== expectedPort) {
    return null;
  }

  const poolerMatch = url.username.match(/^postgres\.([a-z0-9]+)$/);
  if (poolerMatch) return poolerMatch[1];

  if (url.username !== "postgres") return null;
  const directHostMatch = url.hostname.match(
    /^db\.([a-z0-9]+)\.supabase\.co$/,
  );
  return directHostMatch?.[1] ?? null;
}

function assertProductionConnection() {
  const databaseRef = projectRefFromConnectionString(
    process.env.DATABASE_URL,
    "6543",
  );
  const directRef = projectRefFromConnectionString(
    process.env.DIRECT_URL,
    "5432",
  );
  if (
    databaseRef !== EXPECTED_PROJECT_REF ||
    directRef !== EXPECTED_PROJECT_REF
  ) {
    abort("production_connection_rejected");
  }
  log("production_connection_verified");
}

/** Production builds are database-free unless deployment config names one exact approved migration. */
export function resolveProductionMigrationTarget(value) {
  if (!value) return null;
  return APPROVED_PRODUCTION_MIGRATION_TARGETS.includes(value) ? value : null;
}

function assertApprovedMigrationTarget(value) {
  if (!resolveProductionMigrationTarget(value)) {
    abort("migration_target_rejected");
  }
  const targetFiles = {
    [REMINDER_DIAGNOSTIC_MIGRATION]: [REMINDER_DIAGNOSTIC_MIGRATION_FILE, REMINDER_DIAGNOSTIC_CHECKSUM],
    [IMAGE_ANNOUNCEMENTS_MIGRATION]: [IMAGE_ANNOUNCEMENTS_MIGRATION_FILE, IMAGE_ANNOUNCEMENTS_CHECKSUM],
    [PAYMENT_SPLIT_MIGRATION]: [PAYMENT_SPLIT_MIGRATION_FILE, PAYMENT_SPLIT_CHECKSUM],
    [HUMAN_SUPPORT_SUMMARY_MIGRATION]: [HUMAN_SUPPORT_SUMMARY_MIGRATION_FILE, HUMAN_SUPPORT_SUMMARY_CHECKSUM],
    [PAYMENT_SPLIT_RLS_MIGRATION]: [PAYMENT_SPLIT_RLS_MIGRATION_FILE, PAYMENT_SPLIT_RLS_CHECKSUM],
    [TRANSACTION_CONVERSION_SNAPSHOT_MIGRATION]: [TRANSACTION_CONVERSION_SNAPSHOT_MIGRATION_FILE, TRANSACTION_CONVERSION_SNAPSHOT_CHECKSUM],
    [DIGITAL_MANAGER_REVIEW_TARGET]: [DIGITAL_MANAGER_REVIEW_FILE, DIGITAL_MANAGER_REVIEW_CHECKSUM],
  };
  const target = targetFiles[value];
  if (target && migrationChecksum(target[0]) !== target[1]) {
    abort("migration_target_checksum_mismatch");
  }

}

function runPrisma(args) {
  try {
    return {
      exitCode: 0,
      output: execFileSync("npx", ["prisma", ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          PGOPTIONS: "-c lock_timeout=5s -c statement_timeout=120s",
        },
      }),
    };
  } catch (error) {
    return {
      exitCode: error.status ?? 1,
      output: `${error.stdout ?? ""}${error.stderr ?? ""}`,
    };
  }
}

export function migrationChecksum(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function pendingMigrations(statusOutput) {
  const header = statusOutput.match(PENDING_MIGRATIONS_HEADER);
  if (!header || header.index === undefined) return [];

  const pendingSection = statusOutput.slice(
    header.index + header[0].length,
  );
  return pendingSection
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^\d{14}_[A-Za-z0-9_-]+$/.test(line));
}

export function hasOnlyPaymentSplitPending(statusOutput) {
  const pending = pendingMigrations(statusOutput);
  return pending.length === 1 && pending[0] === PAYMENT_SPLIT_MIGRATION;
}

export function hasOnlyHumanSupportSummaryPending(statusOutput) {
  const pending = pendingMigrations(statusOutput);
  return pending.length === 1 && pending[0] === HUMAN_SUPPORT_SUMMARY_MIGRATION;
}

export function hasOnlyPaymentSplitRlsPending(statusOutput) {
  const pending = pendingMigrations(statusOutput);
  return pending.length === 1 && pending[0] === PAYMENT_SPLIT_RLS_MIGRATION;
}

export function hasOnlyTransactionConversionSnapshotPending(statusOutput) {
  const pending = pendingMigrations(statusOutput);
  return pending.length === 1 && pending[0] === TRANSACTION_CONVERSION_SNAPSHOT_MIGRATION;
}

export function hasAllowedSpaMemberStaffReleasePending(statusOutput) {
  const pending = pendingMigrations(statusOutput);
  return (
    pending.length === 2 &&
    pending[0] === RECURRING_CONFIRMATION_MIGRATION &&
    pending[1] === STAFF_MEMBER_LINK_MIGRATION
  ) || (
    pending.length === 1 && pending[0] === STAFF_MEMBER_LINK_MIGRATION
  );
}

export function classifyMessengerMigration(input, failedMigrationNames) {
  const rows = (Array.isArray(input) ? input : [input]).filter(Boolean);
  if (rows.length === 0 || rows.some((row) => row.checksum !== MESSENGER_CHECKSUM)) {
    return "invalid";
  }

  const activeRows = rows.filter((row) => row.rolledBackAt === null);
  const rolledBackRows = rows.filter((row) => row.rolledBackAt !== null);
  if (activeRows.length !== 1 || rolledBackRows.length > 1) return "invalid";

  const row = activeRows[0];
  const validRolledBackHistory = rolledBackRows.length === 0 || (
    rolledBackRows[0].finishedAt === null &&
    rolledBackRows[0].appliedStepsCount === 0 &&
    rolledBackRows[0].logs?.includes("MessengerAuditStatus")
  );
  if (!validRolledBackHistory) return "invalid";

  if (
    row.finishedAt !== null &&
    failedMigrationNames.length === 0 &&
    row.appliedStepsCount === 0
  ) return "applied";
  if (
    rolledBackRows.length === 0 &&
    row.finishedAt === null &&
    row.appliedStepsCount === 0 &&
    row.logs?.includes("MessengerAuditStatus") &&
    failedMigrationNames.length === 1 &&
    failedMigrationNames[0] === MESSENGER_MIGRATION
  ) {
    return "failed";
  }
  return "invalid";
}

export function awaitsManualReconciliation(state) {
  return state === "failed";
}

function normalizeDefault(value) {
  return value?.replaceAll(" ", "") ?? null;
}

export function hasExpectedMessengerSchema(snapshot) {
  if (snapshot.enumValues.join("|") !== "RUNNING|COMPLETED|COMPLETED_WITH_ERRORS|FAILED") {
    return false;
  }
  if (snapshot.columns.length !== expectedMessengerColumns.length) return false;

  const columnsMatch = expectedMessengerColumns.every((expected, index) => {
    const actual = snapshot.columns[index];
    return actual &&
      actual.columnName === expected[0] &&
      actual.dataType === expected[1] &&
      actual.udtName === expected[2] &&
      actual.isNullable === expected[3] &&
      normalizeDefault(actual.columnDefault) === normalizeDefault(expected[4]);
  });
  return columnsMatch &&
    snapshot.primaryKey === "MessengerAuditRun_pkey" &&
    sameValues(snapshot.foreignKeys, expectedMessengerForeignKeys) &&
    sameValues(snapshot.indexes, expectedMessengerIndexes);
}

export function hasExpectedMessengerRls(snapshot) {
  const disabledBaseline =
    snapshot.rlsEnabled === false && snapshot.rlsForced === false;
  const repairedServerOnly =
    snapshot.rlsEnabled === true && snapshot.rlsForced === true;
  return (disabledBaseline || repairedServerOnly) &&
    snapshot.policyCount === 0 &&
    snapshot.clientGrantCount === 0;
}

export function hasNoPaymentSplitObjects(snapshot) {
  return snapshot.tableExists === false &&
    snapshot.columns.length === 0 &&
    snapshot.constraints.length === 0 &&
    snapshot.indexes.length === 0 &&
    sameValues(snapshot.paymentMethodValues, expectedPaymentMethodValues);
}

export function hasExpectedPaymentSplitSchema(snapshot) {
  const columnsMatch = snapshot.columns.length === expectedPaymentSplitColumns.length &&
    expectedPaymentSplitColumns.every((expected, index) => {
      const actual = snapshot.columns[index];
      return actual &&
        actual.columnName === expected[0] &&
        actual.dataType === expected[1] &&
        actual.udtName === expected[2] &&
        actual.isNullable === expected[3] &&
        normalizeDefault(actual.columnDefault) === normalizeDefault(expected[4]);
    });
  return snapshot.tableExists === true &&
    columnsMatch &&
    sameValues(snapshot.constraints, expectedPaymentSplitConstraints) &&
    sameValues(snapshot.indexes, expectedPaymentSplitIndexes);
}

export function hasNoHumanSupportSummaryObjects(snapshot) {
  return snapshot.columns.length === 0 && snapshot.indexes.length === 0;
}

export function hasExpectedHumanSupportSummarySchema(snapshot) {
  const columnsMatch = snapshot.columns.length === expectedHumanSupportSummaryColumns.length &&
    expectedHumanSupportSummaryColumns.every((expected, index) => {
      const actual = snapshot.columns[index];
      return actual &&
        actual.columnName === expected[0] &&
        actual.dataType === expected[1] &&
        actual.udtName === expected[2] &&
        actual.isNullable === expected[3] &&
        normalizeDefault(actual.columnDefault) === normalizeDefault(expected[4]);
    });
  return columnsMatch &&
    snapshot.indexes.length === 1 &&
    snapshot.indexes[0].name === HUMAN_SUPPORT_SUMMARY_INDEX &&
    snapshot.indexes[0].isUnique === false &&
    snapshot.indexes[0].columns.length === expectedHumanSupportSummaryIndexColumns.length &&
    snapshot.indexes[0].columns.every(
      (column, index) => column === expectedHumanSupportSummaryIndexColumns[index],
    );
}

function sameValues(actual, expected) {
  return actual.length === expected.length &&
    [...actual].sort().every((value, index) => value === [...expected].sort()[index]);
}

async function readMessengerSnapshot(prisma) {
  const [enumValues, columns, primaryKey, foreignKeys, indexes, rls, policies, clientGrants] = await Promise.all([
    prisma.$queryRaw`SELECT e.enumlabel AS "value" FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid WHERE t.typname = 'MessengerAuditStatus' ORDER BY e.enumsortorder`,
    prisma.$queryRaw`SELECT column_name AS "columnName", data_type AS "dataType", udt_name AS "udtName", is_nullable AS "isNullable", column_default AS "columnDefault" FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'MessengerAuditRun' ORDER BY ordinal_position`,
    prisma.$queryRaw`SELECT conname AS "name" FROM pg_constraint WHERE conrelid = 'public."MessengerAuditRun"'::regclass AND contype = 'p'`,
    prisma.$queryRaw`SELECT conname AS "name" FROM pg_constraint WHERE conrelid = 'public."MessengerAuditRun"'::regclass AND contype = 'f' ORDER BY conname`,
    prisma.$queryRaw`SELECT indexname AS "name" FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'MessengerAuditRun' AND indexname <> 'MessengerAuditRun_pkey' ORDER BY indexname`,
    prisma.$queryRaw`SELECT c.relrowsecurity AS "enabled", c.relforcerowsecurity AS "forced" FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'MessengerAuditRun' AND c.relkind = 'r'`,
    prisma.$queryRaw`SELECT count(*)::int AS "count" FROM pg_policies WHERE schemaname = 'public' AND tablename = 'MessengerAuditRun'`,
    prisma.$queryRaw`SELECT count(*)::int AS "count" FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'MessengerAuditRun' AND grantee IN ('anon', 'authenticated')`,
  ]);
  return {
    enumValues: enumValues.map((row) => row.value),
    columns,
    primaryKey: primaryKey.length === 1 ? primaryKey[0].name : null,
    foreignKeys: foreignKeys.map((row) => row.name),
    indexes: indexes.map((row) => row.name),
    rlsEnabled: rls.length === 1 ? rls[0].enabled : null,
    rlsForced: rls.length === 1 ? rls[0].forced : null,
    policyCount: policies.length === 1 ? policies[0].count : null,
    clientGrantCount: clientGrants.length === 1 ? clientGrants[0].count : null,
  };
}

async function readPaymentSplitSnapshot(prisma) {
  const [table, constraints, indexes, paymentMethodValues, columns, rls, policies, clientGrants] = await Promise.all([
    prisma.$queryRaw`SELECT to_regclass('public."TransactionPaymentSplit"') IS NOT NULL AS "exists"`,
    prisma.$queryRaw`SELECT conname AS "name" FROM pg_constraint WHERE conrelid = to_regclass('public."TransactionPaymentSplit"') ORDER BY conname`,
    prisma.$queryRaw`SELECT indexname AS "name" FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'TransactionPaymentSplit' AND indexname <> 'TransactionPaymentSplit_pkey' ORDER BY indexname`,
    prisma.$queryRaw`SELECT e.enumlabel AS "value" FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid WHERE t.typname = 'PaymentMethod' ORDER BY e.enumsortorder`,
    prisma.$queryRaw`SELECT column_name AS "columnName", data_type AS "dataType", udt_name AS "udtName", is_nullable AS "isNullable", column_default AS "columnDefault" FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'TransactionPaymentSplit' ORDER BY ordinal_position`,
    prisma.$queryRaw`SELECT c.relrowsecurity AS "enabled", c.relforcerowsecurity AS "forced" FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'TransactionPaymentSplit' AND c.relkind = 'r'`,
    prisma.$queryRaw`SELECT count(*)::int AS "count" FROM pg_policies WHERE schemaname = 'public' AND tablename = 'TransactionPaymentSplit'`,
    prisma.$queryRaw`SELECT count(*)::int AS "count" FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'TransactionPaymentSplit' AND grantee IN ('anon', 'authenticated')`,
  ]);
  return {
    tableExists: table.length === 1 && table[0].exists === true,
    constraints: constraints.map((row) => row.name),
    indexes: indexes.map((row) => row.name),
    paymentMethodValues: paymentMethodValues.map((row) => row.value),
    columns,
    rlsEnabled: rls.length === 1 ? rls[0].enabled : null,
    rlsForced: rls.length === 1 ? rls[0].forced : null,
    policyCount: policies.length === 1 ? policies[0].count : null,
    clientGrantCount: clientGrants.length === 1 ? clientGrants[0].count : null,
  };
}

export function hasExpectedPaymentSplitRls(snapshot, enabled) {
  return snapshot.rlsEnabled === enabled &&
    snapshot.rlsForced === false &&
    snapshot.policyCount === 0 &&
    snapshot.clientGrantCount === 0;
}

async function readHumanSupportSummarySnapshot(prisma) {
  const [columns, indexes] = await Promise.all([
    prisma.$queryRaw`SELECT column_name AS "columnName", data_type AS "dataType", udt_name AS "udtName", is_nullable AS "isNullable", column_default AS "columnDefault" FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'DigitalButlerLead' AND column_name IN ('customerDisplayName', 'customerAvatarUrl', 'customerReference', 'lastMessageCiphertext', 'lastMessageIv', 'lastMessageAuthTag', 'lastMessageAt') ORDER BY ordinal_position`,
    prisma.$queryRaw`SELECT i.relname AS "name", ix.indisunique AS "isUnique", array_agg(a.attname ORDER BY keys.ordinality) AS "columns" FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace JOIN pg_index ix ON t.oid = ix.indrelid JOIN pg_class i ON i.oid = ix.indexrelid JOIN unnest(ix.indkey) WITH ORDINALITY AS keys(attnum, ordinality) ON true JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = keys.attnum WHERE n.nspname = 'public' AND t.relname = 'DigitalButlerLead' AND i.relname = ${HUMAN_SUPPORT_SUMMARY_INDEX} GROUP BY i.relname, ix.indisunique`,
  ]);
  return { columns, indexes };
}

async function readTransactionConversionSnapshot(prisma) {
  return prisma.$queryRaw`SELECT column_name AS "columnName", data_type AS "dataType", udt_name AS "udtName", is_nullable AS "isNullable", column_default AS "columnDefault", datetime_precision AS "datetimePrecision" FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'Transaction' AND column_name IN ('conversionEffectsApplied', 'conversionSnapshotCaptured', 'firstTopupRewardsApplied', 'firstTopupReferrerRewardApplied', 'firstTopupSelfRewardApplied', 'preConversionCustomerStage', 'preConversionSelfBookingEnabled', 'preConversionConvertedAt', 'conversionAppliedConvertedAt') ORDER BY column_name`;
}

export function hasNoTransactionConversionSnapshotColumns(columns) {
  return columns.length === 0;
}

export function hasExpectedTransactionConversionSnapshotColumns(columns) {
  if (columns.length !== transactionConversionSnapshotColumns.length) return false;
  const byName = new Map(columns.map((column) => [column.columnName, column]));
  return transactionConversionSnapshotColumns.every((name) => byName.has(name)) &&
    ["conversionEffectsApplied", "conversionSnapshotCaptured", "firstTopupRewardsApplied", "firstTopupReferrerRewardApplied", "firstTopupSelfRewardApplied"].every((name) => {
      const column = byName.get(name);
      return column.dataType === "boolean" && column.udtName === "bool" &&
        column.isNullable === "NO" && column.columnDefault === "false";
    }) &&
    byName.get("preConversionCustomerStage")?.udtName === "CustomerStage" &&
    byName.get("preConversionCustomerStage")?.isNullable === "YES" &&
    byName.get("preConversionCustomerStage")?.columnDefault === null &&
    byName.get("preConversionSelfBookingEnabled")?.dataType === "boolean" &&
    byName.get("preConversionSelfBookingEnabled")?.isNullable === "YES" &&
    byName.get("preConversionSelfBookingEnabled")?.columnDefault === null &&
    ["preConversionConvertedAt", "conversionAppliedConvertedAt"].every((name) =>
      byName.get(name)?.dataType === "timestamp without time zone" &&
      byName.get(name)?.isNullable === "YES" && byName.get(name)?.columnDefault === null &&
      byName.get(name)?.datetimePrecision === 3
    );
}

async function readMessengerLedger(prisma) {
  const [rows, failedRows] = await Promise.all([
    prisma.$queryRaw`SELECT migration_name AS "migrationName", checksum, finished_at AS "finishedAt", rolled_back_at AS "rolledBackAt", applied_steps_count::int AS "appliedStepsCount", logs FROM "_prisma_migrations" WHERE migration_name = ${MESSENGER_MIGRATION}`,
    prisma.$queryRaw`SELECT migration_name AS "migrationName" FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL ORDER BY migration_name`,
  ]);
  return { rows, failedMigrationNames: failedRows.map((row) => row.migrationName) };
}

async function readPaymentSplitLedger(prisma) {
  const rows = await prisma.$queryRaw`SELECT checksum, finished_at AS "finishedAt", rolled_back_at AS "rolledBackAt" FROM "_prisma_migrations" WHERE migration_name = ${PAYMENT_SPLIT_MIGRATION}`;
  return rows.length === 1 ? rows[0] : null;
}

export function isAppliedPaymentSplitMigration(row) {
  return row?.checksum === PAYMENT_SPLIT_CHECKSUM &&
    row.finishedAt !== null &&
    row.rolledBackAt === null;
}

export function isAppliedHumanSupportSummaryMigration(row) {
  return row?.checksum === HUMAN_SUPPORT_SUMMARY_CHECKSUM &&
    row.finishedAt !== null &&
    row.rolledBackAt === null;
}

async function readHumanSupportSummaryLedger(prisma) {
  const rows = await prisma.$queryRaw`SELECT checksum, finished_at AS "finishedAt", rolled_back_at AS "rolledBackAt" FROM "_prisma_migrations" WHERE migration_name = ${HUMAN_SUPPORT_SUMMARY_MIGRATION}`;
  return rows.length === 1 ? rows[0] : null;
}

async function readPaymentSplitRlsLedger(prisma) {
  const rows = await prisma.$queryRaw`SELECT checksum, finished_at AS "finishedAt", rolled_back_at AS "rolledBackAt" FROM "_prisma_migrations" WHERE migration_name = ${PAYMENT_SPLIT_RLS_MIGRATION}`;
  return rows.length === 1 ? rows[0] : null;
}

async function readTransactionConversionSnapshotLedger(prisma) {
  const rows = await prisma.$queryRaw`SELECT checksum, finished_at AS "finishedAt", rolled_back_at AS "rolledBackAt" FROM "_prisma_migrations" WHERE migration_name = ${TRANSACTION_CONVERSION_SNAPSHOT_MIGRATION}`;
  return rows.length === 1 ? rows[0] : null;
}

async function readNamedMigrationLedger(prisma, migrationName) {
  const rows = await prisma.$queryRaw`SELECT checksum, finished_at AS "finishedAt", rolled_back_at AS "rolledBackAt" FROM "_prisma_migrations" WHERE migration_name = ${migrationName}`;
  return rows.length === 1 ? rows[0] : null;
}

async function readRecurringConfirmationSnapshot(prisma) {
  return prisma.$queryRaw`SELECT column_name AS "columnName", data_type AS "dataType", udt_name AS "udtName", is_nullable AS "isNullable", column_default AS "columnDefault", datetime_precision AS "datetimePrecision" FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'BookingRecurrenceGroup' AND column_name IN ('confirmationNotificationStatus', 'confirmationNotificationClaimedAt', 'confirmationNotificationSentAt', 'confirmationNotificationError') ORDER BY column_name`;
}

export function hasNoRecurringConfirmationColumns(columns) {
  return columns.length === 0;
}

export function hasExpectedRecurringConfirmationColumns(columns) {
  if (columns.length !== recurringConfirmationColumns.length) return false;
  const byName = new Map(columns.map((column) => [column.columnName, column]));
  return recurringConfirmationColumns.every((name) => byName.has(name)) &&
    ["confirmationNotificationClaimedAt", "confirmationNotificationSentAt"].every((name) => {
      const column = byName.get(name);
      return column.dataType === "timestamp without time zone" &&
        column.udtName === "timestamp" && column.isNullable === "YES" &&
        column.columnDefault === null && column.datetimePrecision === 3;
    }) &&
    byName.get("confirmationNotificationError")?.dataType === "text" &&
    byName.get("confirmationNotificationError")?.isNullable === "YES" &&
    byName.get("confirmationNotificationError")?.columnDefault === null &&
    byName.get("confirmationNotificationStatus")?.dataType === "text" &&
    byName.get("confirmationNotificationStatus")?.isNullable === "NO" &&
    normalizeDefault(byName.get("confirmationNotificationStatus")?.columnDefault) === "'PENDING'::text";
}

async function readStaffMemberLinkSnapshot(prisma) {
  const table = await prisma.$queryRaw`SELECT to_regclass('public."StaffMemberLink"') IS NOT NULL AS "exists"`;
  const tableExists = table[0]?.exists === true;
  const [columns, constraints, indexes, rls, policies, clientGrants, rows, prerequisiteColumns, staffUniqueIndex, invalidStaffRows] = await Promise.all([
    prisma.$queryRaw`SELECT column_name AS "columnName", data_type AS "dataType", udt_name AS "udtName", is_nullable AS "isNullable", column_default AS "columnDefault" FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'StaffMemberLink' ORDER BY column_name`,
    prisma.$queryRaw`SELECT conname AS "name" FROM pg_constraint WHERE conrelid = to_regclass('public."StaffMemberLink"') ORDER BY conname`,
    prisma.$queryRaw`SELECT indexname AS "name" FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'StaffMemberLink' AND indexname <> 'StaffMemberLink_pkey' ORDER BY indexname`,
    prisma.$queryRaw`SELECT c.relrowsecurity AS "enabled", c.relforcerowsecurity AS "forced" FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'StaffMemberLink' AND c.relkind = 'r'`,
    prisma.$queryRaw`SELECT count(*)::int AS "count" FROM pg_policies WHERE schemaname = 'public' AND tablename = 'StaffMemberLink'`,
    prisma.$queryRaw`SELECT count(*)::int AS "count" FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'StaffMemberLink' AND grantee IN ('anon', 'authenticated')`,
    tableExists ? prisma.$queryRaw`SELECT count(*)::int AS "count" FROM "StaffMemberLink"` : Promise.resolve([{ count: 0 }]),
    prisma.$queryRaw`SELECT table_name AS "tableName", column_name AS "columnName", data_type AS "dataType", is_nullable AS "isNullable" FROM information_schema.columns WHERE table_schema = 'public' AND ((table_name = 'User' AND column_name = 'id') OR (table_name = 'Store' AND column_name = 'id') OR (table_name = 'Staff' AND column_name IN ('id', 'storeId'))) ORDER BY table_name, column_name`,
    prisma.$queryRaw`SELECT count(*)::int AS "count" FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'Staff' AND indexname = 'Staff_id_storeId_key' AND indexdef LIKE 'CREATE UNIQUE INDEX%'`,
    prisma.$queryRaw`SELECT (count(*) FILTER (WHERE "storeId" IS NULL) + count(*) - count(DISTINCT (id, "storeId")))::int AS "count" FROM "Staff"`,
  ]);
  return {
    tableExists,
    columns,
    constraints: constraints.map((row) => row.name),
    indexes: indexes.map((row) => row.name),
    rlsEnabled: rls[0]?.enabled ?? null,
    rlsForced: rls[0]?.forced ?? null,
    policyCount: policies[0]?.count ?? null,
    clientGrantCount: clientGrants[0]?.count ?? null,
    rowCount: rows[0]?.count ?? null,
    prerequisiteValid:
      prerequisiteColumns.length === 4 &&
      prerequisiteColumns.every((column) => column.dataType === "text" && column.isNullable === "NO") &&
      staffUniqueIndex[0]?.count === 1 && invalidStaffRows[0]?.count === 0,
  };
}

export function hasNoStaffMemberLinkObjects(snapshot) {
  return snapshot.tableExists === false && snapshot.columns.length === 0 &&
    snapshot.constraints.length === 0 && snapshot.indexes.length === 0 &&
    snapshot.rowCount === 0 && snapshot.prerequisiteValid === true;
}

export function hasExpectedStaffMemberLinkSchema(snapshot) {
  const columnsMatch = snapshot.columns.length === expectedStaffMemberLinkColumns.length &&
    expectedStaffMemberLinkColumns.every((expected, index) => {
      const actual = snapshot.columns[index];
      return actual?.columnName === expected[0] && actual.dataType === expected[1] &&
        actual.udtName === expected[2] && actual.isNullable === expected[3] &&
        normalizeDefault(actual.columnDefault) === normalizeDefault(expected[4]);
    });
  return snapshot.tableExists === true && columnsMatch &&
    sameValues(snapshot.constraints, expectedStaffMemberLinkConstraints) &&
    sameValues(snapshot.indexes, expectedStaffMemberLinkIndexes) &&
    snapshot.rlsEnabled === true && snapshot.rlsForced === false &&
    snapshot.policyCount === 0 && snapshot.clientGrantCount === 0 &&
    snapshot.prerequisiteValid === true;
}

function isAppliedNamedMigration(row, checksum) {
  return row?.checksum === checksum && row.finishedAt !== null && row.rolledBackAt === null;
}

export function isAppliedTransactionConversionSnapshotMigration(row) {
  return row?.checksum === TRANSACTION_CONVERSION_SNAPSHOT_CHECKSUM &&
    row.finishedAt !== null && row.rolledBackAt === null;
}

export function isAppliedPaymentSplitRlsMigration(row) {
  return row?.checksum === PAYMENT_SPLIT_RLS_CHECKSUM &&
    row.finishedAt !== null && row.rolledBackAt === null;
}

async function runPaymentSplitRlsMigration(prisma) {
  const initialStatus = runPrisma(["migrate", "status"]);
  if (isStatusUpToDate(initialStatus)) {
    const [current, ledger] = await Promise.all([
      readPaymentSplitSnapshot(prisma), readPaymentSplitRlsLedger(prisma),
    ]);
    if (!hasExpectedPaymentSplitSchema(current) ||
        !hasExpectedPaymentSplitRls(current, true) ||
        !isAppliedPaymentSplitRlsMigration(ledger)) {
      abort("payment_split_rls_applied_state_rejected");
    }
    log("payment_split_rls_already_applied_verified");
    return;
  }
  if (initialStatus.exitCode !== 1 || !hasOnlyPaymentSplitRlsPending(initialStatus.output)) {
    abort("payment_split_rls_pending_allowlist_rejected");
  }
  const before = await readPaymentSplitSnapshot(prisma);
  if (!hasExpectedPaymentSplitSchema(before) || !hasExpectedPaymentSplitRls(before, false)) {
    abort("payment_split_rls_preflight_rejected");
  }
  log("payment_split_rls_preflight_verified");
  log("payment_split_rls_deploy_started");
  if (runPrisma(["migrate", "deploy"]).exitCode !== 0) abort("payment_split_rls_deploy_failed");
  log("payment_split_rls_deploy_succeeded");
  const finalStatus = runPrisma(["migrate", "status"]);
  if (!isStatusUpToDate(finalStatus)) abort("payment_split_rls_final_status_rejected");
  const [after, ledger] = await Promise.all([
    readPaymentSplitSnapshot(prisma), readPaymentSplitRlsLedger(prisma),
  ]);
  if (!hasExpectedPaymentSplitSchema(after) ||
      !hasExpectedPaymentSplitRls(after, true) ||
      !isAppliedPaymentSplitRlsMigration(ledger)) {
    abort("payment_split_rls_final_schema_rejected");
  }
  log("payment_split_rls_final_schema_verified");
}

async function runHumanSupportSummaryMigration(prisma) {
  const initialStatus = runPrisma(["migrate", "status"]);
  if (isStatusUpToDate(initialStatus)) {
    const [current, ledger] = await Promise.all([
      readHumanSupportSummarySnapshot(prisma),
      readHumanSupportSummaryLedger(prisma),
    ]);
    if (
      !hasExpectedHumanSupportSummarySchema(current) ||
      !isAppliedHumanSupportSummaryMigration(ledger)
    ) {
      abort("human_support_applied_state_rejected");
    }
    log("human_support_already_applied_verified");
    return;
  }
  if (initialStatus.exitCode !== 1 || !hasOnlyHumanSupportSummaryPending(initialStatus.output)) {
    abort("human_support_pending_allowlist_rejected");
  }
  const before = await readHumanSupportSummarySnapshot(prisma);
  if (!hasNoHumanSupportSummaryObjects(before)) {
    abort("human_support_preflight_rejected");
  }
  log("human_support_preflight_verified");
  log("human_support_deploy_started");
  if (runPrisma(["migrate", "deploy"]).exitCode !== 0) {
    abort("human_support_deploy_failed");
  }
  log("human_support_deploy_succeeded");
  const finalStatus = runPrisma(["migrate", "status"]);
  if (!isStatusUpToDate(finalStatus)) abort("human_support_final_status_rejected");
  const [after, ledger] = await Promise.all([
    readHumanSupportSummarySnapshot(prisma),
    readHumanSupportSummaryLedger(prisma),
  ]);
  if (
    !hasExpectedHumanSupportSummarySchema(after) ||
    !isAppliedHumanSupportSummaryMigration(ledger)
  ) {
    abort("human_support_final_schema_rejected");
  }
  log("human_support_final_schema_verified");
}

async function runTransactionConversionSnapshotMigration(prisma) {
  const initialStatus = runPrisma(["migrate", "status"]);
  if (isStatusUpToDate(initialStatus)) {
    const [columns, ledger] = await Promise.all([
      readTransactionConversionSnapshot(prisma),
      readTransactionConversionSnapshotLedger(prisma),
    ]);
    if (!hasExpectedTransactionConversionSnapshotColumns(columns) ||
        !isAppliedTransactionConversionSnapshotMigration(ledger)) {
      abort("transaction_conversion_snapshot_applied_state_rejected");
    }
    log("transaction_conversion_snapshot_already_applied_verified");
    return;
  }
  if (initialStatus.exitCode !== 1 ||
      !hasOnlyTransactionConversionSnapshotPending(initialStatus.output)) {
    abort("transaction_conversion_snapshot_pending_allowlist_rejected");
  }
  const before = await readTransactionConversionSnapshot(prisma);
  if (!hasNoTransactionConversionSnapshotColumns(before)) {
    abort("transaction_conversion_snapshot_preflight_rejected");
  }
  log("transaction_conversion_snapshot_preflight_verified");
  log("transaction_conversion_snapshot_deploy_started");
  if (runPrisma(["migrate", "deploy"]).exitCode !== 0) {
    abort("transaction_conversion_snapshot_deploy_failed");
  }
  log("transaction_conversion_snapshot_deploy_succeeded");
  const finalStatus = runPrisma(["migrate", "status"]);
  if (!isStatusUpToDate(finalStatus)) abort("transaction_conversion_snapshot_final_status_rejected");
  const [after, ledger] = await Promise.all([
    readTransactionConversionSnapshot(prisma),
    readTransactionConversionSnapshotLedger(prisma),
  ]);
  if (!hasExpectedTransactionConversionSnapshotColumns(after) ||
      !isAppliedTransactionConversionSnapshotMigration(ledger)) {
    abort("transaction_conversion_snapshot_final_schema_rejected");
  }
  log("transaction_conversion_snapshot_final_schema_verified");
}

function isStatusUpToDate(result) {
  return result.exitCode === 0 && result.output.includes("Database schema is up to date");
}

async function main() {
  if (process.env.VERCEL_ENV !== EXPECTED_ENVIRONMENT) {
    log("recovery_skipped_outside_production");
    return;
  }

  const target = process.env[PRODUCTION_MIGRATION_TARGET_ENV];
  if (!target) {
    log("migration_skipped_no_target");
    return;
  }

  assertApprovedMigrationTarget(target);

  log("recovery_preflight_started");
  assertProductionConnection();
  if (target === REMINDER_DIAGNOSTIC_MIGRATION
    && !isReminderDiagnosticDirectConnection(process.env.DIRECT_URL, EXPECTED_PROJECT_REF)) {
    abort("reminder_diagnostic_direct_connection_rejected");
  }
  if (
    migrationChecksum(MESSENGER_MIGRATION_FILE) !== MESSENGER_CHECKSUM ||
    migrationChecksum(PAYMENT_SPLIT_MIGRATION_FILE) !== PAYMENT_SPLIT_CHECKSUM
  ) {
    abort("migration_checksum_mismatch");
  }


  const prisma = new PrismaClient({
    datasources: { db: { url: process.env.DIRECT_URL } },
  });
  try {
    if (target === REMINDER_DIAGNOSTIC_MIGRATION) {
      try {
        await runReminderDiagnosticMigration(prisma, runPrisma, log);
      } catch (error) {
        if (error instanceof Error && /^reminder_diagnostic_[a-z_]+$/.test(error.message)) abort(error.message);
        throw error;
      }
      return;
    }
    if (target === DIGITAL_MANAGER_REVIEW_TARGET) {
      try {
        await runDigitalManagerProductionCandidate(prisma, runPrisma, process.env, log);
      } catch (error) {
        if (error instanceof Error && /^digital_manager_[a-z_]+$/.test(error.message)) abort(error.message);
        throw error;
      }
      return;
    }
    if (target === IMAGE_ANNOUNCEMENTS_MIGRATION) {
      try {
        await runImageAnnouncementsMigration(prisma, runPrisma, log);
      } catch (error) {
        if (error instanceof Error && /^image_announcements_[a-z_]+$/.test(error.message)) abort(error.message);
        throw error;
      }
      return;
    }
    if (target === HUMAN_SUPPORT_SUMMARY_MIGRATION) {
      await runHumanSupportSummaryMigration(prisma);
      return;
    }
    if (target === PAYMENT_SPLIT_RLS_MIGRATION) {
      await runPaymentSplitRlsMigration(prisma);
      return;
    }
    if (target === TRANSACTION_CONVERSION_SNAPSHOT_MIGRATION) {
      await runTransactionConversionSnapshotMigration(prisma);
      return;
    }
    const ledger = await readMessengerLedger(prisma);
    const messengerState = classifyMessengerMigration(
      ledger.rows,
      ledger.failedMigrationNames,
    );
    if (messengerState === "invalid") abort("messenger_state_rejected");

    const messengerSnapshot = await readMessengerSnapshot(prisma);
    if (!hasExpectedMessengerRls(messengerSnapshot)) abort("messenger_rls_rejected");

    const initialStatus = runPrisma(["migrate", "status"]);
    if (messengerState === "applied" && isStatusUpToDate(initialStatus)) {
      const [paymentSnapshot, paymentLedger] = await Promise.all([
        readPaymentSplitSnapshot(prisma),
        readPaymentSplitLedger(prisma),
      ]);
      if (
        !hasExpectedPaymentSplitSchema(paymentSnapshot) ||
        !isAppliedPaymentSplitMigration(paymentLedger)
      ) {
        abort("final_schema_verification_failed");
      }
      log("recovery_final_status_verified");
      return;
    }

    if (messengerState === "failed") {
      if (!hasExpectedMessengerSchema(messengerSnapshot)) {
        abort("messenger_schema_fingerprint_mismatch");
      }
      log("messenger_state_failed_verified");
      log("manual_reconciliation_required");
      return;
    } else {
      log("messenger_state_applied");
      await prisma.$disconnect();
    }

    const afterMessenger = messengerState === "applied" ? initialStatus : runPrisma(["migrate", "status"]);
    if (afterMessenger.exitCode !== 1 || !hasOnlyPaymentSplitPending(afterMessenger.output)) {
      abort("pending_migration_allowlist_rejected");
    }

    const paymentPrisma = new PrismaClient({
      datasources: { db: { url: process.env.DIRECT_URL } },
    });
    try {
      const paymentSnapshot = await readPaymentSplitSnapshot(paymentPrisma);
      if (!hasNoPaymentSplitObjects(paymentSnapshot)) {
        abort("payment_split_preflight_rejected");
      }
    } finally {
      await paymentPrisma.$disconnect();
    }
    log("payment_split_preflight_verified");
    log("payment_split_deploy_started");
    if (runPrisma(["migrate", "deploy"]).exitCode !== 0) {
      abort("payment_split_deploy_failed");
    }
    log("payment_split_deploy_succeeded");

    const finalStatus = runPrisma(["migrate", "status"]);
    if (!isStatusUpToDate(finalStatus)) abort("final_status_not_up_to_date");

    const finalPrisma = new PrismaClient({
      datasources: { db: { url: process.env.DIRECT_URL } },
    });
    try {
      const [finalLedger, finalPaymentLedger, finalPayment, finalMessenger] = await Promise.all([
        readMessengerLedger(finalPrisma),
        readPaymentSplitLedger(finalPrisma),
        readPaymentSplitSnapshot(finalPrisma),
        readMessengerSnapshot(finalPrisma),
      ]);
      if (
        classifyMessengerMigration(finalLedger.rows, finalLedger.failedMigrationNames) !== "applied" ||
        !isAppliedPaymentSplitMigration(finalPaymentLedger) ||
        !hasExpectedPaymentSplitSchema(finalPayment) ||
        !hasExpectedMessengerRls(finalMessenger)
      ) {
        abort("final_schema_verification_failed");
      }
    } finally {
      await finalPrisma.$disconnect();
    }
    log("recovery_final_status_verified");
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(() => abort("unexpected_recovery_error"));
}
