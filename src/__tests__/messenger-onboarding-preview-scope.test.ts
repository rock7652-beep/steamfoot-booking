import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { assertReviewedReleaseEnvironment, MESSENGER_ONBOARDING_PREVIEW_BRANCH } from '../../scripts/consultation-preview-scope.mjs';
import { assertTeachingPreviewPackaging } from '../../scripts/teaching-preview-packaging.mjs';
import { isPreviewExternalIntegrationBlocked } from '@/lib/runtime-env';
const isolated = 'postgresql://postgres.ttworfzgwejdeolegkxl:synthetic@aws-1-ap-northeast-1.pooler.supabase.com:6543/postgres';
const production = 'postgresql://postgres.qijlnhtpbintanzpxkvf:synthetic@aws-1-ap-northeast-1.pooler.supabase.com:6543/postgres';
const env = { VERCEL:'1', VERCEL_ENV:'preview', VERCEL_GIT_COMMIT_REF:MESSENGER_ONBOARDING_PREVIEW_BRANCH, VERCEL_GIT_REPO_OWNER:'rock7652-beep', VERCEL_GIT_REPO_SLUG:'steamfoot-booking', VERCEL_PROJECT_ID:'prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR', DATABASE_URL:isolated, DIRECT_URL:isolated, BRAND_AI_ENABLED:'0', BEAUTY_NOTIFICATIONS_ENABLED:'0', BEAUTY_DATABASE_MODE:'legacy' };
afterEach(() => vi.unstubAllEnvs());
describe('User-authorized isolated Messenger hosted Preview', () => {
  it('selects only the no-migration module preview and preserves main deployment control', () => {
    expect(MESSENGER_ONBOARDING_PREVIEW_BRANCH).toBe('feat/messenger-store-onboarding');
    expect(assertReviewedReleaseEnvironment(env)).toBe('module-roster-preview');
    expect(JSON.parse(readFileSync('vercel.json','utf8')).git.deploymentEnabled.main).toBe(false);
  });
  it.each(['DATABASE_URL','DIRECT_URL'])('rejects production or redirected %s before migration dispatch', key => {
    expect(()=>assertReviewedReleaseEnvironment({...env,[key]:production})).toThrow();
    expect(()=>assertReviewedReleaseEnvironment({...env,[key]:isolated+'?host=untrusted.invalid'})).toThrow();
  });
  it('rejects other refs, projects, providers and deployment modes', () => {
    for(const patch of [{VERCEL_GIT_COMMIT_REF:MESSENGER_ONBOARDING_PREVIEW_BRANCH+'-x'},{VERCEL_PROJECT_ID:'prj_other'},{VERCEL_ENV:'production'},{WORKERS_CI_BRANCH:MESSENGER_ONBOARDING_PREVIEW_BRANCH},{CF_PAGES_BRANCH:MESSENGER_ONBOARDING_PREVIEW_BRANCH}]) expect(()=>assertReviewedReleaseEnvironment({...env,...patch})).toThrow();
  });
  it('rejects migration opt-ins, separate Beauty connections and enabled delivery', () => {
    for(const patch of [{PRODUCTION_MIGRATION_TARGET:'1'},{BRAND_AI_ENABLED:'1'},{BEAUTY_NOTIFICATIONS_ENABLED:'1'},{LINE_DELIVERY_RESUME_AT:'2026-12-11'},{BEAUTY_DATABASE_MODE:'separate'},{BEAUTY_DATABASE_URL:production}]) expect(()=>assertReviewedReleaseEnvironment({...env,...patch})).toThrow();
  });
  it('preserves packaging checks and blocks outbound integrations at runtime', () => {
    expect(()=>assertTeachingPreviewPackaging(env,'/vercel/path0')).not.toThrow();
    expect(()=>assertTeachingPreviewPackaging({...env,DATABASE_URL:production},'/vercel/path0')).toThrow();
    for(const [key,value]of Object.entries(env))vi.stubEnv(key,value);
    expect(isPreviewExternalIntegrationBlocked()).toBe(true);
  });
});
