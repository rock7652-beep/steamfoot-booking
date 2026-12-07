// Disposable, loopback-only identity rehearsal. Creates new synthetic accounts; never upserts,
// resets existing passwords, changes permissions of existing users, or accepts a hosted target.
import { randomBytes, randomInt } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { PrismaClient } from '@prisma/client';
import { hashSync } from 'bcryptjs';
import { assertSportsLiveFlowQaEnvironment } from '../../sports-live-flow-qa-scope.mjs';
import { run } from './run.mjs';

const url = process.env.QA_FRAMEWORK_PG_URL;
const env = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE'].flatMap(k => process.env[k] ? [[k, process.env[k]]] : []));
Object.assign(env, { NODE_ENV: 'development', SPORTS_LIVE_FLOW_QA: '1', DATABASE_URL: url, DIRECT_URL: url, AUTH_URL: 'http://localhost:3107', NEXTAUTH_URL: 'http://localhost:3107', AUTH_TRUST_HOST: 'true', AUTH_SECRET: randomBytes(32).toString('hex'), NEXT_TELEMETRY_DISABLED: '1', BEAUTY_MODULE_ENABLED: '1', BEAUTY_NOTIFICATIONS_ENABLED: '0', QA_LOGIN_TIMEOUT_MS: '180000', QA_CHROMIUM_PATH: process.env.QA_CHROMIUM_PATH || '/usr/bin/chromium' });
assertSportsLiveFlowQaEnvironment(env);
for (const name of ['.env', '.env.local', '.env.development', '.env.development.local']) if (existsSync(name)) throw Error('Ambient app environment files forbidden');
const probe = createServer(); await new Promise((resolve, reject) => probe.once('error', reject).listen(3107, 'localhost', resolve)); await new Promise(resolve => probe.close(resolve));
const db = new PrismaClient({ datasourceUrl: url });
const manifest = JSON.parse(readFileSync('steamfoot-acceptance-framework-mvp/manifest.example.json', 'utf8'));
const revision = 'identity-' + randomBytes(5).toString('hex');
manifest.target = { ...manifest.target, sha: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), deploymentId: revision, fixtureRevision: revision };
let app;
try {
  for (const mod of ['steam', 'sports', 'music', 'beauty']) {
    const sid = revision + '-' + mod, cid = sid + '-customer';
    await db.store.create({ data: { id: sid, name: 'Synthetic QA ' + mod, slug: sid, industryModule: mod === 'steam' ? 'STEAMFOOT' : mod === 'beauty' ? 'BEAUTY' : 'COURSE' } });
    manifest.fixtures[mod] = { ...manifest.fixtures[mod], storeId: sid, customerId: cid };
    for (const i of manifest.identities.filter(i => i.module === mod)) { i.storeId = sid; if (i.role === 'CUSTOMER') i.customerId = cid; }
  }
  let ordinal = 1;
  const phoneBase = randomInt(10000000, 99999980);
  for (const i of manifest.identities) {
    i.userId = revision + '-' + i.key;
    const password = randomBytes(24).toString('base64url');
    const email = i.userId + '@example.invalid', phone = '09' + String(phoneBase + ordinal++);
    await db.user.create({ data: { id: i.userId, name: 'Synthetic ' + i.key, email, phone, role: i.role, passwordHash: hashSync(password, 10) } });
    if (i.role === 'OWNER') await db.staff.create({ data: { userId: i.userId, storeId: i.storeId, displayName: 'Synthetic QA Owner', isOwner: true } });
    if (i.role === 'CUSTOMER') await db.customer.create({ data: { id: i.customerId, userId: i.userId, storeId: i.storeId, name: 'Synthetic QA Member', phone } });
    i.login.path = i.login.kind.startsWith('phone') ? `/s/${i.storeId}` : '/hq/login' + (i.storeId ? '?store=' + i.storeId : '');
    env[i.login.identifierEnv] = i.login.kind.startsWith('phone') ? phone : email;
    env[i.login.passwordEnv] = password;
  }
  // App receives no runner passwords. No LINE/payment credentials or workers are started.
  const appEnv = Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith('QA_')));
  app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--webpack', '--hostname', 'localhost', '--port', '3107'], { env: appEnv, stdio: 'ignore', detached: true });
  let ready = false;
  const startupDeadline = Date.now() + 180000;
  while (!ready && app.exitCode === null && Date.now() < startupDeadline) {
    try { ready = (await fetch('http://localhost:3107/hq/login', { signal: AbortSignal.timeout(5000) })).ok; } catch { /* dev compilation may still be warming */ }
    if (!ready) await new Promise(resolve => setTimeout(resolve, 500));
  }
  if (!ready) throw Error('Disposable native application not ready');
  const evidence = { ...manifest.target, ready: true, notificationsBlocked: true, migrationsSkipped: true, modules: { steam: true, sports: true, music: true, beauty: true }, expiresAt: new Date(Date.now() + 3600000).toISOString() };
  const selection = process.argv[2] ?? 'identity';
  const out = 'artifacts/shared-acceptance/native-identity/' + revision;
  const report = await run({ manifest, evidence, env, out, only: selection });
  const results = report.results.filter(r => r.kind === 'identity');
  process.stdout.write(JSON.stringify({ level: 'actual-native-local-login', report: out + '/report.json', counts: report.summary.counts, identitiesPassed: results.filter(r => r.status === 'PASS').length, totalIdentities: results.length, businessAcceptance: 'NOT_EXECUTED' }) + '\n');
  process.exitCode = results.filter(r => r.status !== 'SKIPPED').length > 0 && results.filter(r => r.status !== 'SKIPPED').every(r => r.status === 'PASS') ? 0 : 1;
} catch {
  process.stderr.write('Disposable native identity prerequisite or execution failed; existing accounts were not changed.\n');
  process.exitCode = 1;
} finally {
  if (app) {
    try { process.kill(-app.pid, 'SIGTERM'); } catch { /* already exited */ }
    let timeout;
    await Promise.race([new Promise(resolve => app.once('exit', resolve)), new Promise(resolve => { timeout = setTimeout(resolve, 10000); })]); clearTimeout(timeout);
    if (app.exitCode === null) { try { process.kill(-app.pid, 'SIGKILL'); } catch { /* already exited */ } }
  }
  await db.$disconnect();
}
