import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { assertReviewedReleaseEnvironment } from "../../scripts/consultation-preview-scope.mjs";
import { assertTeachingPreviewPackaging } from "../../scripts/teaching-preview-packaging.mjs";
import { resolveLoginAcceptanceLiffId } from "@/lib/liff/member-login-acceptance-preview";
const db = "postgresql://postgres:synthetic@db.ttworfzgwejdeolegkxl.supabase.co:5432/postgres";
beforeEach(() => {
  for (const [key, value] of Object.entries({ VERCEL: "1", VERCEL_ENV: "preview",
    VERCEL_GIT_COMMIT_REF: "fix/new-member-purchase-login-check-20261026",
    VERCEL_GIT_REPO_OWNER: "rock7652-beep", VERCEL_GIT_REPO_SLUG: "steamfoot-booking",
    DATABASE_URL: db, DIRECT_URL: db, STEAMFOOT_TRIAL_ACCEPTANCE_LIFF_ID: "2010761154-TrialTest",
    STEAMFOOT_MEMBER_ACCEPTANCE_LIFF_ID: "2010761154-MemberTest", WORKERS_CI_BRANCH: "", CF_PAGES_BRANCH: "" })) vi.stubEnv(key, value);
});
afterEach(() => vi.unstubAllEnvs());
it("selects only the two nonsecret LIFF IDs on the exact isolated branch", () => {
  expect(resolveLoginAcceptanceLiffId("zhubei", "trial")).toBe("2010761154-TrialTest");
  expect(resolveLoginAcceptanceLiffId("zhubei", "member")).toBe("2010761154-MemberTest");
  expect(resolveLoginAcceptanceLiffId("hsinchu", "member")).toBeNull();
});
it.each(["production", "development"])("never changes LIFF mappings in %s", environment => {
  vi.stubEnv("VERCEL_ENV", environment);
  expect(resolveLoginAcceptanceLiffId("zhubei", "member")).toBeNull();
});
it("never enables a different branch", () => {
  vi.stubEnv("VERCEL_GIT_COMMIT_REF", "main");
  expect(resolveLoginAcceptanceLiffId("zhubei", "member")).toBeNull();
});
it.each(["DATABASE_URL", "DIRECT_URL"])("refuses a non-isolated %s", key => {
  vi.stubEnv(key, db.replace("ttworfzgwejdeolegkxl", "qijlnhtpbintanzpxkvf"));
  expect(() => resolveLoginAcceptanceLiffId("zhubei", "member")).toThrow();
});
it("refuses an unexpected Login channel", () => {
  vi.stubEnv("STEAMFOOT_MEMBER_ACCEPTANCE_LIFF_ID", "otherchannel-Test");
  expect(() => resolveLoginAcceptanceLiffId("zhubei", "member")).toThrow();
});
it("limits the health LIFF to staging members on the isolated health branch", () => {
  vi.stubEnv("VERCEL_GIT_COMMIT_REF", "fix/liff-health-timeout-20261214");
  expect(resolveLoginAcceptanceLiffId("staging", "member")).toBe("2010761154-DoNGpXyp");
  expect(resolveLoginAcceptanceLiffId("staging", "trial")).toBeNull();
  expect(resolveLoginAcceptanceLiffId("taichung", "member")).toBeNull();
  vi.stubEnv("DIRECT_URL", "");
  expect(() => resolveLoginAcceptanceLiffId("staging", "member")).toThrow();
  vi.stubEnv("VERCEL_ENV", "production");
  expect(resolveLoginAcceptanceLiffId("staging", "member")).toBeNull();
});

it("admits only the authorized #1799 isolated preview without migration, AI or delivery", () => {
  const env = { VERCEL: "1", VERCEL_ENV: "preview", VERCEL_PROJECT_ID: "prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR",
    VERCEL_GIT_COMMIT_REF: "fix/in-person-login-alert-20261220", VERCEL_GIT_REPO_OWNER: "rock7652-beep",
    VERCEL_GIT_REPO_SLUG: "steamfoot-booking", DATABASE_URL: db, DIRECT_URL: db,
    BRAND_AI_ENABLED: "0", BEAUTY_NOTIFICATIONS_ENABLED: "0", BEAUTY_DATABASE_MODE: "legacy" };
  expect(assertReviewedReleaseEnvironment(env)).toBe("module-roster-preview");
  expect(() => assertTeachingPreviewPackaging(env, "/vercel/build")).not.toThrow();
  for (const bad of [
    { VERCEL_ENV: "production" }, { VERCEL: "0" }, { VERCEL_PROJECT_ID: "other" },
    { VERCEL_GIT_REPO_OWNER: "other" }, { VERCEL_GIT_REPO_SLUG: "other" }, { VERCEL_GIT_COMMIT_REF: "other" },
    { WORKERS_CI_BRANCH: env.VERCEL_GIT_COMMIT_REF }, { CF_PAGES_BRANCH: env.VERCEL_GIT_COMMIT_REF },
    { DATABASE_URL: db.replace("ttworfzgwejdeolegkxl", "qijlnhtpbintanzpxkvf") },
    { DIRECT_URL: db.replace("ttworfzgwejdeolegkxl", "qijlnhtpbintanzpxkvf") },
    { PRODUCTION_MIGRATION_TARGET: "forbidden" }, { LINE_DELIVERY_RESUME_AT: "forbidden" },
    { OPENAI_API_KEY: "fixture" }, { BRAND_AI_ENABLED: "1" },
    { BEAUTY_NOTIFICATIONS_ENABLED: "1" }, { BEAUTY_DATABASE_MODE: "native" }, { BEAUTY_DATABASE_URL: "fixture" }
  ]) {
    expect(() => assertReviewedReleaseEnvironment({ ...env, ...bad })).toThrow();
    expect(() => assertTeachingPreviewPackaging({ ...env, ...bad }, "/vercel/build")).toThrow();
  }
  expect(() => assertTeachingPreviewPackaging(env, "/tmp/build")).toThrow();
});

it("uses the dedicated testing LIFF only for staging members on #1799", () => {
  for (const [key, value] of Object.entries({ VERCEL_GIT_COMMIT_REF: "fix/in-person-login-alert-20261220",
    VERCEL_PROJECT_ID: "prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR", BRAND_AI_ENABLED: "0",
    BEAUTY_NOTIFICATIONS_ENABLED: "0", BEAUTY_DATABASE_MODE: "legacy",
    OPENAI_API_KEY: "", PRODUCTION_MIGRATION_TARGET: "", LINE_DELIVERY_RESUME_AT: "", BEAUTY_DATABASE_URL: "" })) vi.stubEnv(key, value);
  expect(resolveLoginAcceptanceLiffId("staging", "member")).toBe("2010761154-DoNGpXyp");
  expect(resolveLoginAcceptanceLiffId("staging", "trial")).toBeNull();
  expect(resolveLoginAcceptanceLiffId("zhubei", "member")).toBeNull();
  vi.stubEnv("DIRECT_URL", db.replace("ttworfzgwejdeolegkxl", "qijlnhtpbintanzpxkvf"));
  expect(() => resolveLoginAcceptanceLiffId("staging", "member")).toThrow();
  vi.stubEnv("VERCEL_ENV", "production");
  expect(resolveLoginAcceptanceLiffId("staging", "member")).toBeNull();
});
