import { describe, expect, it } from "vitest";
import { resolveStoreProviderAcceptanceLiff, STORE_PROVIDER_ACCEPTANCE_BRANCH } from "@/lib/liff/central-member-config";
import { assertReviewedReleaseEnvironment } from "../../scripts/consultation-preview-scope.mjs";

const isolated = "postgresql://postgres.ttworfzgwejdeolegkxl:x@aws-1-ap-northeast-1.pooler.supabase.com:6543/postgres";
const env = {
  VERCEL: "1", VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: STORE_PROVIDER_ACCEPTANCE_BRANCH,
  VERCEL_GIT_REPO_OWNER: "rock7652-beep", VERCEL_GIT_REPO_SLUG: "steamfoot-booking",
  VERCEL_PROJECT_ID: "prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR",
  DATABASE_URL: isolated, DIRECT_URL: isolated,
};
const ids = { member: "2011147985-AccMem01", trial: "2011147985-AccTri01", central: "2010761154-AccCen01" };

describe("store-Provider acceptance LIFF (isolated Preview only)", () => {
  it("uses the acceptance apps only on the exact branch Preview with the isolated database", () => {
    expect(resolveStoreProviderAcceptanceLiff(env, ids)).toEqual(ids);
    expect(resolveStoreProviderAcceptanceLiff({ ...env, VERCEL_ENV: "production" }, ids)).toBeNull();
    expect(resolveStoreProviderAcceptanceLiff({ ...env, VERCEL_GIT_COMMIT_REF: "main" }, ids)).toBeNull();
    expect(resolveStoreProviderAcceptanceLiff({ ...env, VERCEL_GIT_COMMIT_REF: `${STORE_PROVIDER_ACCEPTANCE_BRANCH}-p1` }, ids)).toBeNull();
    expect(resolveStoreProviderAcceptanceLiff({ ...env, DATABASE_URL: "postgresql://postgres.qijlnhtpbintanzpxkvf:x@aws-1-ap-northeast-1.pooler.supabase.com:6543/postgres" }, ids)).toBeNull();
    expect(resolveStoreProviderAcceptanceLiff({ ...env, DIRECT_URL: undefined }, ids)).toBeNull();
  });

  it("never accepts production apps, wrong channels or missing ids", () => {
    expect(resolveStoreProviderAcceptanceLiff(env, { ...ids, member: "2011147985-FEmlGbUf" })).toBeNull();
    expect(resolveStoreProviderAcceptanceLiff(env, { ...ids, trial: "2011147985-tQ5wrAdH" })).toBeNull();
    expect(resolveStoreProviderAcceptanceLiff(env, { ...ids, central: "2010761154-duGBs1Ng" })).toBeNull();
    expect(resolveStoreProviderAcceptanceLiff(env, { ...ids, central: "2011147985-AccCen01" })).toBeNull();
    expect(resolveStoreProviderAcceptanceLiff(env, { ...ids, member: "" })).toBeNull();
    expect(resolveStoreProviderAcceptanceLiff(env, { ...ids, trial: ids.member })).toBeNull();
  });

  it("build gate: exact isolated Preview skips migrations; production database refused", () => {
    expect(assertReviewedReleaseEnvironment(env)).toBe("module-roster-preview");
    expect(() => assertReviewedReleaseEnvironment({ ...env, DIRECT_URL: "postgresql://postgres:x@db.qijlnhtpbintanzpxkvf.supabase.co:5432/postgres" })).toThrow();
    expect(() => assertReviewedReleaseEnvironment({ ...env, PRODUCTION_MIGRATION_TARGET: "1" })).toThrow();
    expect(() => assertReviewedReleaseEnvironment({ ...env, VERCEL_PROJECT_ID: "prj_other" })).toThrow();
  });
});

describe("store-Provider acceptance Preview packaging", () => {
  it("reuses the isolated Preview trace pruning, never on other refs or databases", async () => {
    const { TEACHING_PREVIEW_BRANCHES, assertTeachingPreviewPackaging } = await import("../../scripts/teaching-preview-packaging.mjs");
    expect(TEACHING_PREVIEW_BRANCHES).toContain(STORE_PROVIDER_ACCEPTANCE_BRANCH);
    expect(() => assertTeachingPreviewPackaging(env, "/vercel/path0")).not.toThrow();
    expect(() => assertTeachingPreviewPackaging({ ...env, DATABASE_URL: "postgresql://postgres.qijlnhtpbintanzpxkvf:x@aws-1-ap-northeast-1.pooler.supabase.com:6543/postgres" }, "/vercel/path0")).toThrow();
    expect(() => assertTeachingPreviewPackaging({ ...env, VERCEL_ENV: "production" }, "/vercel/path0")).toThrow();
  });
});

describe("configured acceptance apps", () => {
  it("are valid acceptance ids and active only on the isolated Preview", async () => {
    const { STORE_PROVIDER_ACCEPTANCE_LIFF } = await import("@/lib/liff/central-member-config");
    expect(resolveStoreProviderAcceptanceLiff(env, STORE_PROVIDER_ACCEPTANCE_LIFF)).toEqual(STORE_PROVIDER_ACCEPTANCE_LIFF);
    expect(resolveStoreProviderAcceptanceLiff({ ...env, VERCEL_ENV: "production" }, STORE_PROVIDER_ACCEPTANCE_LIFF)).toBeNull();
    expect(resolveStoreProviderAcceptanceLiff({}, STORE_PROVIDER_ACCEPTANCE_LIFF)).toBeNull();
  });
});

describe("trial entry encryption on the isolated acceptance Preview", () => {
  it("derives a test key only there; elsewhere a missing key still fails closed", async () => {
    const { encryptDigitalButlerValue, decryptDigitalButlerValue } = await import("@/lib/digital-butler-crypto");
    const saved = { ...process.env };
    try {
      delete process.env.DIGITAL_BUTLER_ENCRYPTION_KEY;
      Object.assign(process.env, env, { AUTH_SECRET: "preview-auth-secret-for-tests-0001" });
      const encrypted = encryptDigitalButlerValue("hello");
      expect(decryptDigitalButlerValue(encrypted)).toBe("hello");
      process.env.VERCEL_ENV = "production";
      expect(() => encryptDigitalButlerValue("hello")).toThrow("DIGITAL_BUTLER_ENCRYPTION_UNAVAILABLE");
      process.env.VERCEL_ENV = "preview";
      process.env.DATABASE_URL = "postgresql://postgres.qijlnhtpbintanzpxkvf:x@aws-1-ap-northeast-1.pooler.supabase.com:6543/postgres";
      expect(() => encryptDigitalButlerValue("hello")).toThrow("DIGITAL_BUTLER_ENCRYPTION_UNAVAILABLE");
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
      Object.assign(process.env, saved);
    }
  });
});
