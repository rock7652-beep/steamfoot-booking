import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { assertSportsSharedCardPreviewEnvironment } from '../../scripts/sports-shared-card-preview-scope.mjs';

import { assertReviewedReleaseEnvironment } from '../../scripts/consultation-preview-scope.mjs';
import { assertTeachingPreviewPackaging, messengerPreviewFailureDiagnostic } from '../../scripts/teaching-preview-packaging.mjs';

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

describe('Messenger preview failure diagnostics', () => {
  it('keeps the real build entry failing closed and prints only the bounded diagnostic', () => {
    const result = spawnSync(process.execPath, ['scripts/music-release-preflight.mjs'], {
      env: { ...env(), NODE_ENV: 'test', PATH: process.env.PATH, DATABASE_URL: 'postgresql://private-user:do-not-log@private.invalid/postgres' },
      encoding: 'utf8', timeout: 10_000,
    });
    expect(result.status).toBe(1);
    const output = result.stdout + result.stderr;
    expect(output).toContain('[messenger-preview-preflight]');
    expect(output).toContain('"code":"PACKAGING_SCOPE"');
    expect(output).toContain('"root":false');
    expect(output).toContain('no migrations applied');
    expect(output).not.toMatch(/private-user|do-not-log|private.invalid|postgresql/);
  });
  function failure(settings: ReturnType<typeof env>, root = '/vercel/path0') {
    try { assertTeachingPreviewPackaging(settings, root); } catch (error) { return error; }
    throw new Error('Expected the unchanged guard to reject');
  }
  it('identifies a refused database without disclosing credentials or connection strings', () => {
    const unsafe = { ...env(), DATABASE_URL: 'postgresql://private-user:do-not-log@private.invalid/postgres' };
    const diagnostic = messengerPreviewFailureDiagnostic(failure(unsafe), unsafe, '/vercel/path0');
    expect(diagnostic).toMatchObject({ code: 'DATABASE_SCOPE', checks: { runtimeDatabase: false, directDatabase: true } });
    expect(JSON.stringify(diagnostic)).not.toMatch(/private-user|do-not-log|private.invalid|postgresql/);
  });
  it('identifies root provenance without disclosing a private filesystem path', () => {
    const diagnostic = messengerPreviewFailureDiagnostic(failure(env(), '/tmp/private-checkout'), env(), '/tmp/private-checkout');
    expect(diagnostic).toMatchObject({ code: 'PACKAGING_SCOPE', checks: { root: false } });
    expect(JSON.stringify(diagnostic)).not.toContain('private-checkout');
  });
  it('identifies an unsafe switch while retaining the actual rejection', () => {
    const unsafe = { ...env(), BRAND_AI_ENABLED: '1' };
    expect(messengerPreviewFailureDiagnostic(failure(unsafe), unsafe, '/vercel/path0')).toMatchObject({ code: 'PREVIEW_SWITCHES', checks: { aiOff: false } });
  });
  it('does not echo arbitrary errors or filesystem details', () => {
    expect(messengerPreviewFailureDiagnostic(new Error('Bearer do-not-log'), env(), '/vercel/path0')).toBeNull();
    expect(messengerPreviewFailureDiagnostic({ code: 'EACCES', message: 'private path' }, env(), '/vercel/path0')).toMatchObject({ code: 'ARCHIVE_IO' });
  });
  it.each([{ VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'other-branch' }])('does not add diagnostics outside this Preview %j', overrides => {
    expect(messengerPreviewFailureDiagnostic(new Error('Teaching packaging requires exact isolated Preview build'), { ...env(), ...overrides }, '/vercel/path0')).toBeNull();
  });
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
  it('accepts the observed Vercel build root only through the full existing Messenger Preview guard', () => {
    expect(() => assertTeachingPreviewPackaging(env(), '/vercel/build')).not.toThrow();
    expect(() => assertTeachingPreviewPackaging({ ...env(), BRAND_AI_ENABLED: '1' }, '/vercel/build')).toThrow();
    expect(() => assertTeachingPreviewPackaging({ ...env(), VERCEL_ENV: 'production' }, '/vercel/build')).toThrow();
  });
  it.each(['/vercel/build/subdir', '/vercel/build-other', '/tmp/build', '/vercel/build/../build'])('rejects a non-exact build directory %s', root => {
    expect(() => assertTeachingPreviewPackaging(env(), root)).toThrow();
  });
  it.each(['feat/messenger-store-onboarding', 'fix/line-reply-content-context-20261209'])('does not expand the new root to another branch %s', branch => {
    expect(() => assertTeachingPreviewPackaging({ ...env(), VERCEL_GIT_COMMIT_REF: branch }, '/vercel/build')).toThrow();
  });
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

describe('Messenger member pilot preview', () => {
  const pilot = { ...env(), VERCEL_GIT_COMMIT_REF: 'feat/messenger-member-pilot-v4' };
  it('reports only safe preview diagnostics', () => {
    const result = messengerPreviewFailureDiagnostic(new Error('Teaching packaging requires exact isolated Preview build'), pilot, '/tmp');
    expect(result?.code).toBe('PACKAGING_SCOPE');
    expect(JSON.stringify(result)).not.toContain('postgresql');
  });
  it('requires isolated packaging with migration-free deployment', () => {
    expect(assertReviewedReleaseEnvironment(pilot)).toBe('module-roster-preview');
    expect(() => assertTeachingPreviewPackaging(pilot, '/vercel/build')).not.toThrow();
    expect(() => assertTeachingPreviewPackaging(pilot, '/vercel/path0')).not.toThrow();
  });
  it.each([
    { BRAND_AI_ENABLED: '1' }, { BEAUTY_NOTIFICATIONS_ENABLED: '1' }, { PRODUCTION_MIGRATION_TARGET: 'main' },
    { VERCEL_ENV: 'production' }, { VERCEL_PROJECT_ID: 'other' }, { DIRECT_URL: 'postgresql://invalid/db' },
    { VERCEL_GIT_COMMIT_REF: 'feat/messenger-member-pilot-v4-other' },
  ])('rejects unsafe or unrelated preview %j', overrides => {
    expect(() => assertTeachingPreviewPackaging({ ...pilot, ...overrides }, '/vercel/build')).toThrow();
  });
});
