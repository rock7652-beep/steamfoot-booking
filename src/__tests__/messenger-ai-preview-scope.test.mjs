import { describe, expect, it } from 'vitest';
import { assertSportsSharedCardPreviewEnvironment } from '../../scripts/sports-shared-card-preview-scope.mjs';

import { assertReviewedReleaseEnvironment } from '../../scripts/consultation-preview-scope.mjs';
import { assertTeachingPreviewPackaging } from '../../scripts/teaching-preview-packaging.mjs';

const env = () => ({
  VERCEL: '1',
  VERCEL_ENV: 'preview',
  VERCEL_PROJECT_ID: 'prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR',
  BRAND_AI_ENABLED: '0',
  BEAUTY_NOTIFICATIONS_ENABLED: '0',
  BEAUTY_DATABASE_MODE: 'legacy',
  VERCEL_GIT_COMMIT_REF: 'fix/messenger-ai-runtime',
  VERCEL_GIT_REPO_OWNER: 'rock7652-beep',
  VERCEL_GIT_REPO_SLUG: 'steamfoot-booking',
  DATABASE_URL: 'postgresql://postgres.ttworfzgwejdeolegkxl:synthetic-password@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=1',
  DIRECT_URL: 'postgresql://postgres:synthetic-password@db.ttworfzgwejdeolegkxl.supabase.co:5432/postgres?connection_limit=1',
});

describe('Messenger AI isolated preview admission', () => {
  it('admits the exact candidate branch only with isolated connections and Preview provenance', () => {
    expect(() => assertSportsSharedCardPreviewEnvironment(env())).not.toThrow();
  });
  it.each([
    { VERCEL_ENV: 'production' },
    { VERCEL_GIT_COMMIT_REF: 'fix/messenger-ai-runtime-other' },
    { VERCEL_GIT_REPO_OWNER: 'other-owner' },
    { VERCEL_GIT_REPO_SLUG: 'other-repo' },
    { WORKERS_CI_BRANCH: 'fix/messenger-ai-runtime' },
    { CF_PAGES_BRANCH: 'fix/messenger-ai-runtime' },
    { DATABASE_URL: 'postgresql://postgres:synthetic-password@db.qijlnhtpbintanzpxkvf.supabase.co:5432/postgres' },
    { DIRECT_URL: 'postgresql://postgres:synthetic-password@db.qijlnhtpbintanzpxkvf.supabase.co:5432/postgres' },
    { DATABASE_URL: env().DATABASE_URL + '&schema=other' },
  ])('rejects invalid provenance or database overrides %j', overrides => {
    expect(() => assertSportsSharedCardPreviewEnvironment({ ...env(), ...overrides })).toThrow();
  });
});

describe('Messenger AI central build and packaging admission', () => {
  it('uses the migration-free module preview path and accepts the same packaging guard', () => {
    expect(assertReviewedReleaseEnvironment(env())).toBe('module-roster-preview');
    expect(() => assertTeachingPreviewPackaging(env(), '/vercel/path0')).not.toThrow();
  });
  it.each([
    { BRAND_AI_ENABLED: '1' },
    { BEAUTY_NOTIFICATIONS_ENABLED: '1' },
    { BEAUTY_DATABASE_MODE: 'separate' },
    { BEAUTY_DATABASE_URL: 'postgresql://synthetic@other.invalid/postgres' },
    { PRODUCTION_MIGRATION_TARGET: 'any-migration' },
    { LINE_DELIVERY_RESUME_AT: '2026-12-12T00:00:00Z' },
    { VERCEL_PROJECT_ID: 'other-project' },
    { VERCEL_ENV: 'production' },
    { DATABASE_URL: 'postgresql://postgres:synthetic@db.qijlnhtpbintanzpxkvf.supabase.co:5432/postgres' },
    { DIRECT_URL: 'postgresql://postgres:synthetic@db.qijlnhtpbintanzpxkvf.supabase.co:5432/postgres' },
    { WORKERS_CI_BRANCH: 'fix/messenger-ai-runtime' },
    { CF_PAGES_BRANCH: 'fix/messenger-ai-runtime' },
    { BRAND_AI_ENABLED: '1', SUBSCRIPTION_REFERRAL_QA: '1' },
  ])('rejects unsafe settings before any other QA path %j', overrides => {
    const unsafe = { ...env(), ...overrides };
    expect(() => assertReviewedReleaseEnvironment(unsafe)).toThrow();
    expect(() => assertTeachingPreviewPackaging(unsafe, '/vercel/path0')).toThrow();
  });
  it('does not allow another packaging directory or QA override', () => {
    expect(() => assertTeachingPreviewPackaging(env(), '/tmp/review')).toThrow();
    expect(() => assertTeachingPreviewPackaging({ ...env(), SUBSCRIPTION_REFERRAL_QA: '1' }, '/vercel/path0')).toThrow();
  });
});
