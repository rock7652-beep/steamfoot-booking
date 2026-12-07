import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Blocked, requireThat } from './core.mjs';
import { run } from './run.mjs';

const runtimeNames = new Set(['DATABASE_URL', 'DIRECT_URL', 'NODE_ENV', 'ENVIRONMENT', 'VERCEL_ENV', 'VERCEL_GIT_COMMIT_REF', 'VERCEL_GIT_REPO_OWNER', 'VERCEL_GIT_REPO_SLUG', 'QA_VERCEL_PROTECTION_BYPASS']);
const reserved = new Set(['QA_HOSTED_PROFILE', 'QA_APP_SOURCE_CHECKOUT', 'QA_CHROMIUM_PATH', 'QA_LOGIN_TIMEOUT_MS', 'QA_VERCEL_PROTECTION_BYPASS']);
export function readHostedProfile(sourceEnv) {
  const raw = sourceEnv.QA_HOSTED_PROFILE;
  // Remove the envelope before any browser/child is started. No plaintext profile file is made.
  delete sourceEnv.QA_HOSTED_PROFILE;
  requireThat(typeof raw === 'string' && raw.length > 0, 'Protected hosted profile not bound');
  requireThat(!['DEBUG', 'PWDEBUG', 'NODE_DEBUG'].some(k => sourceEnv[k]), 'Verbose process/network logging must be disabled for hosted credentials');
  let p;
  try { p = JSON.parse(raw); } catch { throw new Blocked('Protected profile is not valid JSON'); }
  requireThat(p && Object.keys(p).every(k => ['manifest', 'evidence', 'env'].includes(k)) && p.manifest?.target?.profile === 'hosted' && p.evidence && p.env, 'Invalid protected hosted profile shape');
  const refs = new Set();
  for (const i of p.manifest.identities ?? []) for (const ref of [i.login?.identifierEnv, i.login?.passwordEnv]) {
    requireThat(/^QA_[A-Z0-9_]+$/.test(ref ?? '') && !reserved.has(ref), 'Invalid protected credential reference'); refs.add(ref);
  }
  requireThat(Object.entries(p.env).every(([k,v]) => (refs.has(k) || runtimeNames.has(k)) && typeof v === 'string'), 'Unexpected protected runtime binding');
  const env = { ...p.env };
  for (const key of ['QA_APP_SOURCE_CHECKOUT', 'QA_CHROMIUM_PATH', 'QA_LOGIN_TIMEOUT_MS']) if (sourceEnv[key]) env[key] = sourceEnv[key];
  return { manifest: p.manifest, evidence: p.evidence, env };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const profile = readHostedProfile(process.env);
    // One run: validate all registry rows, then authenticate all nine identities before business
    // cases; reuse those same in-memory contexts rather than logging in a second time.
    const matrix = process.argv.includes('--matrix');
    const report = await run({ ...profile, identityGate: true, out: resolve('artifacts/shared-acceptance/hosted-' + (matrix ? 'matrix' : 'identities')), only: matrix ? undefined : 'identity', resume: process.argv.includes('--resume') });
    const roles = report.results.filter(c => c.kind === 'identity');
    process.stdout.write(JSON.stringify({ stage: matrix ? 'hosted-matrix' : 'native-identities', counts: report.summary.counts }) + '\n');
    process.exitCode = matrix ? (report.summary.complete ? 0 : 1) : (roles.length === 9 && roles.every(r => r.status === 'PASS') ? 0 : 1);
  } catch { process.stderr.write('BLOCKED: protected hosted profile or prerequisites unavailable; no secret values logged.\n'); process.exitCode = 2; }
}
