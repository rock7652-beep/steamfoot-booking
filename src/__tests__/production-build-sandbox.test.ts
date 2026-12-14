import { describe, expect, it } from 'vitest';
const modulePath = '../../scripts/production-postgres-packaging.mjs';
const { assertProductionPackaging: verify } = await import(modulePath);
const env = { VERCEL:'1', VERCEL_ENV:'production', VERCEL_PROJECT_ID:'prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR',
  VERCEL_GIT_COMMIT_REF:'main', VERCEL_GIT_REPO_OWNER:'rock7652-beep', VERCEL_GIT_REPO_SLUG:'steamfoot-booking' };
describe('production build sandbox', () => {
  it.each(['/vercel/path0','/vercel/path123','/vercel/build'])('accepts %s', root => expect(() => verify(env,root)).not.toThrow());
  it.each(['/vercel/build/tmp','/vercel/build2','/vercel/build/','/tmp/vercel/build','/vercel/path','/vercel/build/../build'])('rejects %s', root => expect(() => verify(env,root)).toThrow());
  it.each([...Object.keys(env),'WORKERS_CI_BRANCH','CF_PAGES_BRANCH','SUBSCRIPTION_REFERRAL_QA','MARKETING_PUBLICATION_LOCAL_QA'])('retains %s guard', key => {
    expect(() => verify({...env,[key]:'wrong'},'/vercel/build')).toThrow();
  });
});
