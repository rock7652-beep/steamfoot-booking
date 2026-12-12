import { describe, expect, it } from 'vitest';
import { assertSportsSharedCardPreviewEnvironment } from '../../scripts/sports-shared-card-preview-scope.mjs';

const env = () => ({
  VERCEL: '1',
  VERCEL_ENV: 'preview',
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
