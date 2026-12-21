import "server-only";
import { assertModuleRosterPreviewEnvironment, assertReviewedReleaseEnvironment, isIsolatedConsultationDatabaseUrl } from "../../../scripts/consultation-preview-scope.mjs";

/** Nonsecret LIFF IDs, limited to this exact isolated acceptance branch. The
 * production mappings never read these values, even if an env is mis-scoped. */
export function resolveLoginAcceptanceLiffId(storeSlug: string | null | undefined, kind: "trial" | "member") {
  const env = process.env;
  // #1799: only the dedicated staging member LIFF; never the shared production entry.
  if (storeSlug === "staging" && kind === "member" && env.VERCEL_ENV === "preview" &&
      env.VERCEL_GIT_COMMIT_REF === "fix/in-person-login-alert-20261220") {
    if (assertReviewedReleaseEnvironment(env) !== "module-roster-preview") {
      throw new Error("Login alert acceptance requires the isolated preview");
    }
    return "2010761154-DoNGpXyp";
  }

  if (storeSlug === "staging" && kind === "member" && env.VERCEL_ENV === "preview" &&
      env.VERCEL_GIT_COMMIT_REF === "fix/liff-health-timeout-20261214") {
    if (env.VERCEL !== "1" || env.VERCEL_GIT_REPO_OWNER !== "rock7652-beep" ||
        env.VERCEL_GIT_REPO_SLUG !== "steamfoot-booking" || env.WORKERS_CI_BRANCH || env.CF_PAGES_BRANCH ||
        !isIsolatedConsultationDatabaseUrl(env.DATABASE_URL) || !isIsolatedConsultationDatabaseUrl(env.DIRECT_URL)) {
      throw new Error("Health acceptance requires the isolated preview");
    }
    return "2010761154-DoNGpXyp";
  }
  if (storeSlug !== "zhubei" || process.env.VERCEL_ENV !== "preview" ||
      process.env.VERCEL_GIT_COMMIT_REF !== "fix/new-member-purchase-login-check-20261026") return null;
  assertModuleRosterPreviewEnvironment(process.env);
  const id = process.env[kind === "trial" ? "STEAMFOOT_TRIAL_ACCEPTANCE_LIFF_ID" : "STEAMFOOT_MEMBER_ACCEPTANCE_LIFF_ID"]?.trim();
  if (!id) return null;
  if (!/^2010761154-[A-Za-z0-9]+$/.test(id)) throw new Error("Invalid isolated Login acceptance LIFF ID");
  return id;
}
