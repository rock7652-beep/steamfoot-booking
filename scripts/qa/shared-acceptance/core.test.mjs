import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preflight, caseMatrix, summarize, reusable, cacheable, publicFailure, Blocked, localPath } from './core.mjs';
import { reconcile, snapshot } from './database.mjs';
import { run } from './run.mjs';

export function fixture() {
  const target = { profile: 'local', origin: 'http://localhost:3107', sha: 'a'.repeat(40), deploymentId: 'local-test', fixtureRevision: '1' };
  const env = { NODE_ENV: 'development', SPORTS_LIVE_FLOW_QA: '1', DATABASE_URL: 'postgresql://postgres@127.0.0.1:55438/sports_live_flow_test', DIRECT_URL: 'postgresql://postgres@127.0.0.1:55438/sports_live_flow_test', AUTH_URL: target.origin, NEXTAUTH_URL: target.origin };
  const identity = (key, role, module) => ({ key, role, module, synthetic: true, userId: 'qa-' + key, storeId: role === 'ADMIN' ? null : 'qa-' + module, customerId: role === 'CUSTOMER' ? 'qa-' + module + '-customer' : null, login: { kind: 'email', path: '/hq/login', identifierEnv: 'QA_' + key.replaceAll('-', '_').toUpperCase() + '_EMAIL', passwordEnv: 'QA_' + key.replaceAll('-', '_').toUpperCase() + '_PASSWORD' } });
  const m = { version: 1, target, identities: [identity('hq', 'ADMIN'), ...['steam', 'sports', 'music', 'beauty'].flatMap(mod => [identity(mod + '-owner', 'OWNER', mod), identity(mod + '-member', 'CUSTOMER', mod)])], fixtures: Object.fromEntries(['steam', 'sports', 'music', 'beauty'].map(mod => [mod, { storeId: 'qa-' + mod, customerId: 'qa-' + mod + '-customer', cardId: 'qa-' + mod + '-card', month: '2026-11' }])) };
  const evidence = { ...target, ready: true, notificationsBlocked: true, migrationsSkipped: true, expiresAt: '2099-01-01T00:00:00Z' };
  return { m, env, evidence };
}

test('uses existing exact local validator', () => { const { m, env, evidence } = fixture(); assert.equal(preflight(m, env, evidence), true); });
test('hosted profile keeps the existing exact isolated database and branch gate', () => {
  const x = fixture();
  Object.assign(x.m.target, { profile: 'hosted', origin: 'https://qa-isolated.vercel.app', deploymentId: 'dpl_reviewed' });
  Object.assign(x.env, { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feat/sports-shared-card-controls-20261007', VERCEL_GIT_REPO_OWNER: 'rock7652-beep', VERCEL_GIT_REPO_SLUG: 'steamfoot-booking', DATABASE_URL: 'postgresql://postgres@db.ttworfzgwejdeolegkxl.supabase.co/postgres', DIRECT_URL: 'postgresql://postgres@db.ttworfzgwejdeolegkxl.supabase.co/postgres' });
  Object.assign(x.evidence, x.m.target, { branch: x.env.VERCEL_GIT_COMMIT_REF, vercel: { id: 'dpl_reviewed', url: 'qa-isolated.vercel.app', readyState: 'READY', target: null, gitSource: { sha: x.m.target.sha }, meta: { githubCommitRef: x.env.VERCEL_GIT_COMMIT_REF } } });
  assert.equal(preflight(x.m, x.env, x.evidence), true);
  x.evidence.vercel.target = 'production'; assert.throws(() => preflight(x.m, x.env, x.evidence));
  x.evidence.vercel.target = null; x.env.VERCEL_GIT_COMMIT_REF = 'unreviewed-branch'; assert.throws(() => preflight(x.m, x.env, x.evidence));
});
for (const [label, mutate] of [
  ['production metadata', x => x.env.VERCEL_ENV = 'production'],
  ['remote database', x => x.env.DATABASE_URL = 'postgresql://postgres@db.production.example/live'],
  ['wrong direct database', x => x.env.DIRECT_URL = 'postgresql://postgres@127.0.0.1:55438/other'],
  ['wrong source SHA', x => x.evidence.sha = 'b'.repeat(40)],
  ['unknown notification safety', x => x.evidence.notificationsBlocked = false],
  ['expired isolation evidence', x => x.evidence.expiresAt = '2020-01-01'],
  ['unsafe login URL', x => x.m.identities[0].login.path = '//evil.example/login'],
  ['plaintext password configuration', x => x.m.identities[0].login.passwordEnv = 'secret123'],
  ['non-synthetic account', x => x.m.identities[0].synthetic = false],
  ['duplicate registry identity', x => x.m.identities.push(x.m.identities[0])],
]) test('rejects ' + label + ' before connecting', () => { const x = fixture(); mutate(x); assert.throws(() => preflight(x.m, x.env, x.evidence)); });

test('matrix requires HQ plus both actual tenant roles in all four modules and five sizes', () => {
  const { m } = fixture(), cases = caseMatrix(m);
  assert.equal(cases.filter(c => c.kind === 'identity').length, 9);
  assert.equal(cases.filter(c => c.kind === 'rwd').length, 60);
  assert.equal(cases.filter(c => c.kind === 'accounting').length, 16);
  assert.equal(new Set(cases.map(c => c.id)).size, cases.length);
});
test('missing identity does not remove required acceptance cases', () => {
  const { m } = fixture(); m.identities = [m.identities[0]];
  assert.ok(caseMatrix(m).some(c => c.id === 'music.CUSTOMER.identity' && !c.identity));
});
test('FAIL, BLOCKED, and required SKIPPED all prevent completion', () => {
  for (const status of ['FAIL', 'BLOCKED', 'SKIPPED']) assert.equal(summarize([{ status, required: true }]).complete, false);
  assert.equal(summarize([]).complete, false);
  assert.equal(summarize([{ status: 'PASS' }, { status: 'SKIPPED', required: false, reason: 'NOT_APPLICABLE' }]).complete, true);
});
test('resume requires exact binding, case and current authoritative state', () => {
  const old = { status: 'PASS', id: 'a', stateHash: 'one', binding: 'v1' };
  assert.equal(reusable(old, { id: 'a', stateHash: 'one' }, 'v1'), true);
  for (const changed of [{ id: 'b', stateHash: 'one' }, { id: 'a', stateHash: 'two' }]) assert.equal(reusable(old, changed, 'v1'), false);
  assert.equal(reusable(old, old, 'v2'), false);
  assert.equal(reusable({ ...old, status: 'FAIL' }, old, 'v1'), false);
});
test('resume does not cache live permission, payroll, RWD or lifecycle from partial receipt hashes', () => {
  for (const kind of ['rwd', 'permissions', 'feature', 'lifecycle']) assert.equal(cacheable({ kind }), false);
  assert.equal(cacheable({ kind: 'accounting', domain: 'teacher' }), false);
  assert.equal(cacheable({ kind: 'accounting', domain: 'monthly' }), true);
});
test('does not mistake missing or zero-value receipts for accounting acceptance', () => {
  assert.throws(() => reconcile('revenue', [], []), Blocked);
  assert.throws(() => reconcile('revenue', [{ amount: '0' }], [{ amount: '0' }]), Blocked);
  assert.throws(() => reconcile('teacher', [{ amount: 0 }], [{ amount: 0 }]), Blocked);
  assert.throws(() => reconcile('lessons', [{ remaining: 6 }], [{ remaining: 7 }]), assert.AssertionError);
  assert.equal(reconcile('revenue', [{ amount: '6000' }], [{ amount: '6000' }]).rows, 1);
});
test('receipt transaction always rolls back and uses read-only repeatable read', async () => {
  const calls = [], db = { query: async sql => calls.push(sql) };
  await assert.rejects(snapshot(db, async () => { throw Error('failed'); }));
  assert.deepEqual(calls, ['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', 'ROLLBACK']);
});
test('does not serialize exception messages or secrets', () => {
  const secret = 'cookie=private; password=sensitive https://secret.invalid?token=value';
  assert.ok(!JSON.stringify(publicFailure(Error(secret))).includes('sensitive'));
  assert.ok(!JSON.stringify(publicFailure(new Blocked(secret))).includes('private'));
});
test('URL guard rejects path escapes and secret-bearing queries', () => {
  for (const p of ['//evil.invalid', '/\\evil.invalid', '/hq?token=secret', 'https://evil.invalid']) assert.throws(() => localPath(p, 'http://localhost:3107'));
});
test('failed preflight writes full BLOCKED matrix without DB/browser access', async () => {
  const { m, env } = fixture();
  const out = mkdtempSync(join(tmpdir(), 'qa-report-'));
  try {
    const report = await run({ manifest: m, env, evidence: null, out, dependencies: { openDatabase: () => { throw Error('MUST NOT CONNECT'); } } });
    assert.equal(report.results.length, caseMatrix(m).length);
    assert.equal(report.summary.counts.BLOCKED, report.results.length);
    assert.equal(report.summary.complete, false);
    assert.ok(readFileSync(join(out, 'report.md'), 'utf8').includes('未通過'));
    const filtered = await run({ manifest: m, env, evidence: null, out, only: 'music.', resume: true });
    assert.ok(filtered.summary.counts.SKIPPED > 0);
    assert.equal(filtered.summary.complete, false);
  } finally { rmSync(out, { recursive: true, force: true }); }
});
