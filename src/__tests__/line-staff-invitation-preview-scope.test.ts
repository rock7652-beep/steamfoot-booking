import { afterEach, describe, expect, it, vi } from "vitest";
import { assertReviewedReleaseEnvironment, LINE_STAFF_INVITATION_PREVIEW_BRANCH } from "../../scripts/consultation-preview-scope.mjs";
import { resolveStoreProviderAcceptanceLiff } from "@/lib/liff/central-member-config";
import { isPreviewExternalIntegrationBlocked } from "@/lib/runtime-env";

const isolated = "postgresql://postgres.ttworfzgwejdeolegkxl:x@aws-1-ap-northeast-1.pooler.supabase.com:6543/postgres";
const production = "postgresql://postgres.qijlnhtpbintanzpxkvf:x@aws-1-ap-northeast-1.pooler.supabase.com:6543/postgres";
const baseEnv = {
  VERCEL: "1", VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: LINE_STAFF_INVITATION_PREVIEW_BRANCH,
  VERCEL_GIT_REPO_OWNER: "rock7652-beep", VERCEL_GIT_REPO_SLUG: "steamfoot-booking",
  VERCEL_PROJECT_ID: "prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR",
  DATABASE_URL: isolated, DIRECT_URL: isolated,
};

describe.each(["fix/line-staff-invitation-context", "fix/activity-relay-evidence-20261217"])("LINE isolated Preview %s", (branch) => {
  const env = { ...baseEnv, VERCEL_GIT_COMMIT_REF: branch };
  afterEach(() => { vi.unstubAllEnvs(); });

  it("builds only as the exact isolated Preview, without migrations", () => {
    expect(LINE_STAFF_INVITATION_PREVIEW_BRANCH).toBe("fix/line-staff-invitation-context");
    expect(assertReviewedReleaseEnvironment(env)).toBe("module-roster-preview");
  });

  it("refuses production databases, other projects, migrations, other refs and non-Preview builds", () => {
    expect(() => assertReviewedReleaseEnvironment({ ...env, DATABASE_URL: production })).toThrow();
    expect(() => assertReviewedReleaseEnvironment({ ...env, DIRECT_URL: production })).toThrow();
    expect(() => assertReviewedReleaseEnvironment({ ...env, VERCEL_PROJECT_ID: "prj_other" })).toThrow();
    expect(() => assertReviewedReleaseEnvironment({ ...env, PRODUCTION_MIGRATION_TARGET: "1" })).toThrow();
    expect(() => assertReviewedReleaseEnvironment({ ...env, VERCEL_GIT_COMMIT_REF: `${branch}-x` })).toThrow();
    expect(() => assertReviewedReleaseEnvironment({ ...env, WORKERS_CI_BRANCH: branch })).toThrow();
    expect(() => assertReviewedReleaseEnvironment({ ...env, VERCEL_GIT_REPO_OWNER: "someone" })).toThrow();
  });

  it("packages like the other isolated Previews and never on production", async () => {
    const { TEACHING_PREVIEW_BRANCHES, assertTeachingPreviewPackaging } = await import("../../scripts/teaching-preview-packaging.mjs");
    expect(TEACHING_PREVIEW_BRANCHES).toContain(branch);
    expect(() => assertTeachingPreviewPackaging(env, "/vercel/build")).not.toThrow();
    expect(() => assertTeachingPreviewPackaging(env, "/vercel/build/subdir")).toThrow();
    expect(() => assertTeachingPreviewPackaging({ ...env, DIRECT_URL: production }, "/vercel/build")).toThrow();
    expect(() => assertTeachingPreviewPackaging(env, "/vercel/path0")).not.toThrow();
    expect(() => assertTeachingPreviewPackaging({ ...env, DATABASE_URL: production }, "/vercel/path0")).toThrow();
    expect(() => assertTeachingPreviewPackaging({ ...env, VERCEL_ENV: "production" }, "/vercel/path0")).toThrow();
  });

  it("keeps LINE/AI delivery blocked and does not borrow the store-Provider acceptance apps", () => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    expect(isPreviewExternalIntegrationBlocked()).toBe(true);
    expect(resolveStoreProviderAcceptanceLiff(env, { member: "2011147985-AccMem01", trial: "2011147985-AccTri01", central: "2010761154-AccCen01" })).toBeNull();
  });
});
