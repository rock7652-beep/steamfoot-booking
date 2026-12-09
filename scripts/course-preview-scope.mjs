const COURSE_PREVIEW_BRANCHES = new Set([
  "fix/financial-history-recalculation-20261203",
  "feat/course-line-reminder-parity",
  "feat/course-companion-booking",
  "codex/music-catalog-20260928",
  "codex/course-scheduling-stage1",
  "codex/course-liff-ui-20260922",
  "codex/course-monthly-settlement",
  "codex/course-monthly-usability",
  "codex/course-monthly-notifications",
  "codex/course-trial-retention-30-days",
]);

export function requiresCoursePreviewCheck(env) {
  return env.VERCEL_ENV === "preview" && COURSE_PREVIEW_BRANCHES.has(env.VERCEL_GIT_COMMIT_REF);
}

export function isIsolatedCourseConnection(value) {
  const testRef = "ttworfzgwejdeolegkxl";
  try {
    const u = new URL(value ?? "");
    return ["postgres:", "postgresql:"].includes(u.protocol) && (
      u.hostname === `db.${testRef}.supabase.co` ||
      (/^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(u.hostname) &&
       u.username === `postgres.${testRef}`)
    );
  } catch { return false; }
}

export function assertCourseFinancialPreview(env) {
  const branch = "fix/financial-history-recalculation-20261203";
  if (![env.VERCEL_GIT_COMMIT_REF, env.WORKERS_CI_BRANCH, env.CF_PAGES_BRANCH].includes(branch)) return;
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "preview" ||
      ![env.DATABASE_URL,env.DIRECT_URL].every(isIsolatedCourseConnection)) {
    throw new Error("Course financial history review requires Vercel Preview and steamfoot-preview for both connections");
  }
}
