import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { verifyPinnedCheckout, pinnedPreviewValidator } from './hosted-source.mjs';
import { readHostedProfile } from './hosted-profile.mjs';
import { syntheticEmailAllowed } from './database.mjs';
import { browserProcessEnvironment, run } from './run.mjs';
import { Blocked } from './core.mjs';

function sourceFixture() {
  const cwd = mkdtempSync(join(tmpdir(), 'qa-source-contract-'));
  const git = args => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git(['init']); git(['remote', 'add', 'origin', 'https://github.com/rock7652-beep/steamfoot-booking.git']);
  mkdirSync(join(cwd, 'scripts'));
  writeFileSync(join(cwd, 'scripts/sports-shared-card-preview-scope.mjs'), 'export function assertSportsSharedCardPreviewEnvironment(env) { if(env.VERCEL_GIT_COMMIT_REF!=="approved-contract-branch") throw Error("rejected"); }\n');
  git(['add', '.']); git(['-c', 'user.name=QA Contract', '-c', 'user.email=qa@example.invalid', 'commit', '-m', 'contract fixture']);
  return { cwd, git, sha: git(['rev-parse', 'HEAD']), close: () => rmSync(cwd, { recursive: true, force: true }) };
}
test('pinned checkout rejects mismatched SHA, foreign repo and modified or untracked guard sources', () => {
  const f = sourceFixture();
  try {
    assert.equal(verifyPinnedCheckout(f.cwd, f.sha), f.cwd);
    assert.throws(() => verifyPinnedCheckout(f.cwd, 'a'.repeat(40)), Blocked);
    writeFileSync(join(f.cwd, 'scripts/unreviewed.mjs'), 'export const x=1;');
    assert.throws(() => verifyPinnedCheckout(f.cwd, f.sha), Blocked); rmSync(join(f.cwd, 'scripts/unreviewed.mjs'));
    writeFileSync(join(f.cwd, 'scripts/sports-shared-card-preview-scope.mjs'), 'export const x=1;');
    assert.throws(() => verifyPinnedCheckout(f.cwd, f.sha), Blocked); f.git(['restore', 'scripts']);
    f.git(['remote', 'set-url', 'origin', 'https://github.com/other/repo.git']);
    assert.throws(() => verifyPinnedCheckout(f.cwd, f.sha), Blocked);
  } finally { f.close(); }
});
test('delegates to unchanged exact app guard and refuses production before loading source', async () => {
  const f = sourceFixture();
  try {
    const target = { profile: 'hosted', sha: f.sha, deploymentId: 'dpl_contract' };
    const evidence = { ...target, branch: 'approved-contract-branch', vercel: { id: target.deploymentId, target: null, gitSource: { sha: f.sha }, meta: { githubCommitRef: 'approved-contract-branch' } } };
    const env = { VERCEL_ENV: 'preview', QA_APP_SOURCE_CHECKOUT: f.cwd };
    const validate = await pinnedPreviewValidator({ target }, env, evidence);
    validate({ VERCEL_GIT_COMMIT_REF: 'approved-contract-branch' });
    assert.throws(() => validate({ VERCEL_GIT_COMMIT_REF: 'other-branch' }));
    await assert.rejects(pinnedPreviewValidator({ target }, { ...env, NODE_ENV: 'production' }, evidence), Blocked);
    await assert.rejects(pinnedPreviewValidator({ target }, env, { ...evidence, sha: 'b'.repeat(40) }), Blocked);
  } finally { f.close(); }
});
function profile() {
  return { manifest: { target: { profile: 'hosted' }, identities: [{ login: { identifierEnv: 'QA_HQ_IDENTIFIER', passwordEnv: 'QA_HQ_PASSWORD' } }] }, evidence: {}, env: { QA_HQ_IDENTIFIER: 'contract@example.invalid', QA_HQ_PASSWORD: 'contract-secret-never-log', VERCEL_ENV: 'preview' } };
}
test('profile envelope is consumed in memory and removed from inherited process environment', () => {
  const env = { QA_HOSTED_PROFILE: JSON.stringify(profile()), QA_APP_SOURCE_CHECKOUT: '/trusted/checkout' };
  const p = readHostedProfile(env);
  assert.equal(env.QA_HOSTED_PROFILE, undefined);
  assert.equal(p.env.QA_HQ_PASSWORD, 'contract-secret-never-log');
  assert.equal(p.env.QA_APP_SOURCE_CHECKOUT, '/trusted/checkout');
});
test('profile rejects session injection, executable/Node overrides and reserved credential refs', () => {
  for (const mutate of [p => p.session = 'not-a-session', p => p.env.NODE_OPTIONS = '--inspect', p => p.env.QA_CHROMIUM_PATH = '/unreviewed/binary', p => p.manifest.identities[0].login.passwordEnv = 'QA_APP_SOURCE_CHECKOUT']) {
    const p = profile(); mutate(p); assert.throws(() => readHostedProfile({ QA_HOSTED_PROFILE: JSON.stringify(p) }), Blocked);
  }
  assert.throws(() => readHostedProfile({ QA_HOSTED_PROFILE: '{private-value-invalid-json' }), e => e instanceof Blocked && !e.message.includes('private-value'));
  for (const key of ['DEBUG', 'PWDEBUG', 'NODE_DEBUG']) assert.throws(() => readHostedProfile({ QA_HOSTED_PROFILE: JSON.stringify(profile()), [key]: 'enabled' }), Blocked);
});
test('browser process does not inherit credential envelope, database URLs or platform tokens', () => {
  const env = browserProcessEnvironment({ PATH: '/bin', QA_HOSTED_PROFILE: 'private', QA_HQ_PASSWORD: 'private', DATABASE_URL: 'private', GH_TOKEN: 'private', AUTH_SECRET: 'private' });
  assert.deepEqual(env, { PATH: '/bin' });
});
test('existing staging HQ requires exact native ID, isolated project and role; no domain-wide exception', () => {
  const u = { id: 'usr-admin-staging-local', email: 'contract-admin@staging.local' };
  const i = { userId: u.id, synthetic: true, role: 'ADMIN', storeId: null };
  const env = { VERCEL_ENV: 'preview', DATABASE_URL: 'postgresql://postgres@db.ttworfzgwejdeolegkxl.supabase.co/postgres', DIRECT_URL: 'postgresql://postgres@db.ttworfzgwejdeolegkxl.supabase.co/postgres' };
  assert.equal(syntheticEmailAllowed(u, i, env), true);
  for (const [user, identity, runtime] of [[{ ...u, id: 'unknown' }, i, env], [u, { ...i, role: 'OWNER' }, env], [u, i, { ...env, VERCEL_ENV: 'production' }], [u, i, { ...env, DATABASE_URL: 'postgresql://localhost/production' }]]) assert.ok(!syntheticEmailAllowed(user, identity, runtime));
});
test('nine-role gate keeps all identities first and blocks business work before any browser starts', async () => {
  const out = mkdtempSync(join(tmpdir(), 'qa-role-gate-'));
  const mods = ['steam', 'sports', 'music', 'beauty'];
  const identity = (key, role, module) => ({ key, role, module, synthetic: true, userId: key, storeId: role === 'ADMIN' ? null : module, customerId: role === 'CUSTOMER' ? module + '-member' : null, login: { kind: 'email', path: '/hq/login', identifierEnv: 'QA_IDENTIFIER', passwordEnv: 'QA_PASSWORD' } });
  const manifest = { version: 1, target: { profile: 'local', sha: 'a'.repeat(40), origin: 'http://localhost:3107', fixtureRevision: 'contract', deploymentId: 'local-contract' }, identities: [identity('hq', 'ADMIN'), ...mods.flatMap(m => [identity(m+'-owner', 'OWNER',m), identity(m+'-member', 'CUSTOMER',m)])], fixtures: Object.fromEntries(mods.map(m => [m, { storeId: m, customerId: m+'-member', cardId: m+'-card', month: '2026-11' }])) };
  const env = { NODE_ENV: 'development', SPORTS_LIVE_FLOW_QA: '1', AUTH_URL: manifest.target.origin, NEXTAUTH_URL: manifest.target.origin, DATABASE_URL: 'postgresql://postgres@127.0.0.1:55438/sports_live_flow_test', DIRECT_URL: 'postgresql://postgres@127.0.0.1:55438/sports_live_flow_test', QA_IDENTIFIER: 'contract@example.invalid', QA_PASSWORD: 'contract-only' };
  const evidence = { ...manifest.target, ready: true, notificationsBlocked: true, migrationsSkipped: true, expiresAt: '2099-01-01' };
  let calls = 0, closed = false;
  try {
    const report = await run({ manifest, evidence, env, out, identityGate: true, dependencies: { openDatabase: async () => ({ query: async () => { calls++; return { rows: [] }; }, end: async () => { closed = true; } }) } });
    assert.equal(calls, 1); assert.equal(closed, true);
    assert.equal(report.summary.counts.BLOCKED, 113);
    assert.ok(report.results.slice(0,9).every(c => c.kind === 'identity'));
  } finally { rmSync(out, { recursive: true, force: true }); }
});
