import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, readdirSync, renameSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes, randomInt } from 'node:crypto';
import { createServer } from 'node:net';
import assert from 'node:assert/strict';
import pg from 'pg';
import { hashSync } from 'bcryptjs';
import { selectScope, targetMakeupTests } from './scope.mjs';
import { summarize, publicFailure, fingerprint } from './core.mjs';
import { nativeLogin, verifySession, failureScreenshot } from './browser.mjs';
import { prepareRemainingUI, verifyRemainingUI } from './native-ui-1713.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const guard = join(root, 'scripts/qa/shared-acceptance/loopback-only.cjs');
export function cleanEnvironment(source = process.env) {
  return Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LD_LIBRARY_PATH', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS'].flatMap(k => source[k] ? [[k, source[k]]] : []));
}
export function retryNeeds(group, groups) {
  return !groups || groups.has(group) || (group === 'makeup-native-flow' && groups.has('native-ui'));
}
function git(...args) { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
async function freePort(port) {
  const server = createServer();
  await new Promise((ok, fail) => server.once('error', fail).listen(port, '127.0.0.1', ok));
  await new Promise(ok => server.close(ok));
}
export async function disposable({ source = 'HEAD', base = 'origin/main', out = join(root, 'artifacts/shared-acceptance/disposable'), retry, only } = {}) {
  // Never consume an external database URL or caller-supplied identity. This controller owns PG.
  if (['NODE_ENV', 'VERCEL_ENV', 'ENVIRONMENT'].some(k => process.env[k] === 'production') || process.env.VERCEL) throw Error('Production execution forbidden');
  const sha = git('rev-parse', '--verify', source + '^{commit}');
  const baseSha = git('merge-base', sha, base);
  const paths = git('diff', '--name-only', baseSha, sha).split('\n').filter(Boolean);
  const scope = selectScope(paths);
  if (only && only !== 'native-ui') throw Error('Unknown existing case group');
  const retained = only ? JSON.parse(readFileSync(join(root, 'steamfoot-acceptance-framework-mvp/simplified-1713.summary.json'), 'utf8')) : null;
  if (retained && retained.sourceSha !== sha) throw Error('Prior acceptance source changed');
  const runnerCodeHash = fingerprint(readdirSync(dirname(guard)).filter(f => /\.(mjs|cjs|ts)$/.test(f)).sort().map(f => [f, readFileSync(join(dirname(guard), f), 'utf8')]));
  const previous = retry ? JSON.parse(readFileSync(retry, 'utf8')) : null;
  if (previous && (previous.sourceSha !== sha || previous.runnerCodeHash !== runnerCodeHash)) throw Error('Retry source or runner changed');
  const privateRoot = mkdtempSync(join(tmpdir(), 'steamfoot-qa-'));
  const appRoot = join(privateRoot, 'app'), data = join(privateRoot, 'pg');
  mkdirSync(appRoot, { mode: 0o700 }); mkdirSync(out, { recursive: true, mode: 0o700 });
  const reportPath = join(out, 'report.json');
  const report = { version: 2, sourceSha: sha, runnerSha: git('rev-parse', 'HEAD'), runnerCodeHash, baseSha, scope, runtime: { node: process.version, hostTimeZone: 'UTC', browserTimeZone: 'Asia/Taipei' }, startedAt: new Date().toISOString(), results: [], cleanup: 'PENDING', credentialsPersisted: false, managerConfigurationRequired: false };
  const retryIds = previous ? new Set(previous.results.filter(r => r.status !== 'PASS' && r.required !== false).map(r => r.group)) : null;
  const wanted = group => (!only || ['identity', 'makeup-native-flow', 'native-ui'].includes(group)) && retryNeeds(group, retryIds);
  if (retained) report.retainedEvidence = { sourceSha: retained.sourceSha, runnerSha: retained.runnerSha, counts: retained.summary.counts, countedAgain: false };
  if (retryIds) report.retry = { groups: [...retryIds], freshEnvironment: true, previousPassesCounted: false };
  const add = (id, group, status, extra = {}) => report.results.push({ id, group, status, required: true, ...extra });
  const save = () => {
    report.summary = summarize(report.results);
    report.summary.complete = Boolean(report.finishedAt) && report.summary.complete;
    report.summary.scopeComplete = report.summary.complete;
    // Supplemental release evidence remains required in the overall report. This exit gate
    // covers only executable automation, and is never a merge/production authorization.
    report.summary.automationComplete = Boolean(report.finishedAt) && summarize(report.results.filter(r => !['release-evidence', 'hosted'].includes(r.group))).complete;
    writeFileSync(reportPath + '.tmp', JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
    renameSync(reportPath + '.tmp', reportPath);
    writeFileSync(join(out, 'report.md'), `# 隔離驗收\n\n來源：${sha}\n\n${Object.entries(report.summary.counts).map(([k,v]) => `${k} ${v}`).join(' / ')}\n\n自動化範圍完成：${report.summary.automationComplete}；含必要補驗的整體完成：${report.summary.complete}。模擬瀏覽器不是真機。\n\n| 案例 | 層級／群組 | 狀態 | 原因 |\n|---|---|---|---|\n${report.results.map(r => `| ${r.id} | ${r.level || r.group} | ${r.status} | ${r.reason || ''} |`).join('\n')}\n`, { mode: 0o600 });
  };
  const env = { ...cleanEnvironment(), NODE_ENV: 'test', TZ: 'UTC', NODE_OPTIONS: '--require=' + guard, NEXT_TELEMETRY_DISABLED: '1' };
  let pgBin, pgStarted = false, app, browser, interrupted = false;
  const children = new Set();
  async function command(executable, args, options = {}) {
    if (interrupted && !args.includes('stop')) return 1;
    report.phase = executable.split('/').pop() + ':' + (args.includes('initdb') ? 'init' : args.includes('push') ? 'schema' : 'execution');
    return new Promise(ok => {
      const child = spawn(executable, args, { cwd: appRoot, env, stdio: 'ignore', detached: true, ...options });
      children.add(child);
      const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, 300000);
      child.once('error', () => { clearTimeout(timer); children.delete(child); ok(1); });
      child.once('exit', code => { clearTimeout(timer); children.delete(child); ok(code ?? 1); });
    });
  }
  const interrupt = () => { interrupted = true; for (const child of children) try { process.kill(-child.pid, 'SIGTERM'); } catch {} };
  process.once('SIGTERM', interrupt); process.once('SIGINT', interrupt);
  async function nativeSuite(group, files, postgres = false) {
    if (!files.length) return;
    if (!wanted(group)) { add(group, group, 'SKIPPED', { required: false, reason: 'PRIOR_PASS_GROUP_NOT_REQUESTED_FRESH_ENVIRONMENT' }); return; }
    const missing = files.filter(f => !existsSync(join(appRoot, f)));
    for (const f of missing) add(group + '.' + f, group, 'BLOCKED', { reason: 'NATIVE_TEST_MISSING' });
    const available = files.filter(f => !missing.includes(f));
    if (!available.length) return;
    const raw = join(privateRoot, group + '.json');
    const code = await command(process.execPath, [join(root, 'node_modules/vitest/vitest.mjs'), 'run', ...(postgres ? ['--config', 'vitest.pg.config.ts'] : []), ...available, '--maxWorkers=2', '--reporter=json', '--outputFile=' + raw]);
    try {
      const result = JSON.parse(readFileSync(raw, 'utf8'));
      for (const file of available) {
        const suite = result.testResults?.find(r => r.name.endsWith('/' + file));
        if (!suite?.assertionResults?.length) {
          const diagnostics = [...new Set(String(suite?.message ?? '').match(/Cannot find module|Failed to load url|Failed to resolve import|No test files found|Cannot read properties|is not a function|SyntaxError|Transform failed|does not provide an export|ENOENT|P[0-9]{4}|QA_EGRESS_DENIED/g) ?? [])];
          const dependency = String(suite?.message ?? '').match(/Cannot find module ['"]([A-Za-z0-9@/._-]{1,180})['"]/)?.[1];
          add(group + '.' + file, group, 'FAIL', { reason: 'NATIVE_TEST_DID_NOT_EXECUTE', diagnostics, ...(dependency ? { dependency } : {}) }); continue;
        }
        suite.assertionResults.forEach((a, n) => {
          const diagnostics = [...new Set(String([suite.message, ...(a.failureMessages ?? [])]).match(/QA_NATIVE_STAGE_[A-Z_]+|P[0-9]{4}|42P07|42P01|42703|QA_EGRESS_DENIED|AssertionError|TypeError/g) ?? [])];
          add(group + '.' + file + '.' + (n + 1), group, a.status === 'passed' ? 'PASS' : suite.status === 'failed' ? 'FAIL' : ['pending', 'todo', 'skipped'].includes(a.status) ? 'SKIPPED' : 'FAIL', { level: postgres ? 'native-service-postgresql' : 'native-unit', ...(diagnostics.length ? { diagnostics } : {}) });
        });
      }
      if (code && !report.results.some(r => r.group === group && r.status !== 'PASS')) add(group + '.execution', group, 'FAIL', { reason: 'SUITE_EXIT_FAILED' });
    } catch { add(group, group, 'FAIL', { reason: 'NATIVE_REPORT_UNAVAILABLE' }); }
    finally { rmSync(raw, { force: true }); }
    save();
  }
  try {
    if (!scope.modules.length) {
      add('business', 'business', 'SKIPPED', { required: false, reason: 'DOCUMENTATION_ONLY' });
      return report;
    }
    report.phase = 'ports';
    await freePort(55438); await freePort(3107);
    report.phase = 'postgres-binaries';
    pgBin = process.env.QA_POSTGRES_BIN || execFileSync('pg_config', ['--bindir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (!existsSync(join(pgBin, 'initdb')) || !existsSync(join(pgBin, 'pg_ctl'))) throw Error('PostgreSQL tools unavailable');
    report.phase = 'source-archive';
    const archive = join(privateRoot, 'source.tar');
    execFileSync('git', ['archive', '--format=tar', '--output=' + archive, sha], { cwd: root, stdio: 'ignore' });
    execFileSync('tar', ['-xf', archive, '-C', appRoot], { stdio: 'ignore' });
    rmSync(archive);
    report.phase = 'dependency-verification';
    const installed = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).packages;
    const target = JSON.parse(readFileSync(join(appRoot, 'package-lock.json'), 'utf8')).packages;
    if (!Object.entries(target).every(([key, value]) => !key || ['version', 'integrity', 'resolved'].every(field => value[field] === installed[key]?.[field]))) throw Error('Target dependency mismatch');
    report.dependencyMode = 'target-lock-identical-packages-plus-runner-tools';
    for (const file of ['prisma/schema.prisma', 'course-prisma/schema.prisma', 'beauty-prisma/schema.prisma']) {
      if (!readFileSync(join(root, file)).equals(readFileSync(join(appRoot, file)))) throw Error('Target requires its own dependency/client installation');
    }
    for (const name of ['.env', '.env.local', '.env.development', '.env.development.local']) if (existsSync(join(appRoot, name))) throw Error('Ambient environment forbidden');
    // Turbopack's filesystem boundary must not follow a node_modules symlink outside
    // the exact checkout. Reuse the verified installation without a second npm install.
    cpSync(join(root, 'node_modules'), join(appRoot, 'node_modules'), { recursive: true });
    // Native runtime loads from process.cwd(); give the reviewed app its real generated
    // directories instead of a symlink escaping the checkout's bundler boundary.
    cpSync(join(root, 'generated'), join(appRoot, 'generated'), { recursive: true });
    if (await command(join(pgBin, 'initdb'), ['-D', data, '-U', 'postgres', '--auth=trust', '--no-locale', '--encoding=UTF8'])) throw Error('PG init failed');
    if (await command(join(pgBin, 'pg_ctl'), ['-D', data, '-l', join(privateRoot, 'postgres.log'), '-o', '-h 127.0.0.1 -p 55438 -k ' + privateRoot + ' -c timezone=UTC -c log_min_messages=panic -c log_min_error_statement=panic -c log_parameter_max_length_on_error=0', '-w', 'start'])) throw Error('PG start failed');
    pgStarted = true;
    const admin = new pg.Client({ connectionString: 'postgresql://postgres@127.0.0.1:55438/postgres' });
    await admin.connect(); try { await admin.query('CREATE DATABASE sports_live_flow_test'); } finally { await admin.end(); }
    const url = 'postgresql://postgres@127.0.0.1:55438/sports_live_flow_test';
    for (const key of ['DATABASE_URL', 'DIRECT_URL', 'QA_FRAMEWORK_PG_URL', 'BOOKING_CONCURRENCY_TEST_DATABASE_URL', 'BOOKING_INTEGRATION_TEST_DATABASE_URL', 'FINANCE_TEST_DATABASE_URL']) env[key] = url;
    env.PLAN_GRID_MAKEUP_PG_URL = 'postgresql://postgres@127.0.0.1:55438/postgres';
    env.QA_NATIVE_FLOW_PATH = join(privateRoot, 'native-flow.json');
    add('isolation.owned-postgresql', 'preflight', 'PASS', { level: 'safety', serverOwnedByRun: true });
    const probe = "const n=require('node:net');for(const f of [()=>n.connect(443,'example.invalid'),()=>n.connect(443,'1.1.1.1'),()=>fetch('https://example.invalid')]){try{f();process.exit(1)}catch(e){if(e.code!=='QA_EGRESS_DENIED')process.exit(1)}}";
    if (await command(process.execPath, ['-e', probe])) throw Error('Egress guard failed');
    add('isolation.node-egress-denied', 'preflight', 'PASS', { level: 'safety' });
    const adapterRaw = join(privateRoot, 'adapter.json');
    const adapterCode = only ? null : await command(process.execPath, ['--test', '--test-reporter=' + join(root, 'scripts/qa/shared-acceptance/count-reporter.mjs'), '--test-reporter-destination=' + adapterRaw, join(root, 'scripts/qa/shared-acceptance/database.pg.test.mjs')]);
    let adapterCounts;
    try { adapterCounts = JSON.parse(readFileSync(adapterRaw, 'utf8')); } catch {}
    add('adapter.postgresql', 'preflight', only ? 'SKIPPED' : !adapterCode && adapterCounts?.passed > 0 && !adapterCounts.failed && !adapterCounts.skipped ? 'PASS' : 'FAIL', { level: 'framework-postgresql', assertions: adapterCounts?.passed ?? 0, ...(only ? { required: false, reason: 'PRIOR_VALID_EVIDENCE_RETAINED' } : {}) });
    rmSync(adapterRaw, { force: true });
    if (await command(process.execPath, [join(root, 'node_modules/prisma/build/index.js'), 'db', 'push', '--skip-generate'])) throw Error('Disposable schema setup failed');
    await nativeSuite('unit', [...new Set([...scope.unit, ...(scope.makeup && existsSync(join(appRoot, targetMakeupTests[0])) ? targetMakeupTests : [])])]);
    await nativeSuite('postgres', scope.postgres, true);
    if (scope.makeup && existsSync(join(appRoot, 'src/__tests__/plan-grid-makeup-pool.pg.test.ts'))) await nativeSuite('makeup-projection', ['src/__tests__/plan-grid-makeup-pool.pg.test.ts'], true);
    // This additional scenario calls native purchase + booking services; never copies their rules.
    if (scope.makeup) {
      const testFile = 'src/__tests__/qa-framework-makeup.pg.test.ts';
      let scenario = readFileSync(join(root, 'scripts/qa/shared-acceptance/native-makeup.pg.ts'), 'utf8');
      scenario = scenario.replace("'../../../generated/course-client'", "'../../generated/course-client'");
      const hasProjection = existsSync(join(appRoot, 'src/server/services/course-progress-makeups.ts'));
      if (hasProjection) scenario = scenario.replace('/* TARGET_PROJECTION_IMPORT */', "import { readCourseProgressMakeups } from '@/server/services/course-progress-makeups';").replace('/* TARGET_PROJECTION_ASSERT */', `
        const progress = await transact(async tx => {
          const original = await tx.courseBooking.findUniqueOrThrow({where:{id:source.id}});
          expect(original).toMatchObject({status:'CANCELLED',absenceKind:'STUDENT_LEAVE'});
          const other = await readCourseProgressMakeups(tx,storeId+'-other',[original]);
          expect(other.size).toBe(0);
          return readCourseProgressMakeups(tx,storeId,[original]);
        });
        expect(progress.get(source.id)?.state).toBe(expected);
      `);
      writeFileSync(join(appRoot, testFile), scenario);
      await nativeSuite('makeup-native-flow', [testFile], true);
      report.nativeTransitionProjectionPassed = hasProjection && report.results.some(r => r.group === 'makeup-native-flow' && r.status === 'PASS');
    }
    report.phase = 'identity-fixtures';
    const { PrismaClient } = await import('@prisma/client');
    const db = new PrismaClient({ datasourceUrl: url });
    const flow = existsSync(env.QA_NATIVE_FLOW_PATH) ? JSON.parse(readFileSync(env.QA_NATIVE_FLOW_PATH, 'utf8')) : null;
    const identities = [], passwords = {};
    const runId = 'qa-' + randomBytes(6).toString('hex');
    let uiFixtures;
    try {
      for (const mod of scope.modules) {
        const sharedFlow = mod === 'music' && flow;
        const sid = sharedFlow ? flow.storeId : runId + '-' + mod;
        if (!sharedFlow) await db.store.create({ data: { id: sid, name: 'Synthetic QA', slug: sid, industryModule: mod === 'steam' ? 'STEAMFOOT' : mod === 'beauty' ? 'BEAUTY' : 'COURSE' } });
        for (const role of only ? ['OWNER', 'MANAGER', 'CUSTOMER'] : ['OWNER', 'CUSTOMER']) {
          const id = sharedFlow && role === 'OWNER' ? flow.ownerId : sid + '-' + role.toLowerCase(), phone = '09' + randomInt(10000000, 99999999);
          const password = randomBytes(24).toString('base64url'), email = id + '@example.invalid';
          const cid = sharedFlow ? flow.customerId : id + '-customer';
          if (sharedFlow && role === 'OWNER') {
            // First credential for this run's newly created, password-less fixture actor.
            // Cannot overwrite a password or modify a pre-existing account.
            const changed = await db.user.updateMany({ where: { id, role: 'OWNER', email: null, passwordHash: null, staff: { storeId: sid } }, data: { email, phone, passwordHash: hashSync(password, 10) } });
            assert.equal(changed.count, 1);
          } else await db.user.create({ data: { id, name: 'Synthetic QA', email, phone, role, passwordHash: hashSync(password, 10) } });
          if (role === 'OWNER' && !sharedFlow) await db.staff.create({ data: { userId: id, storeId: sid, displayName: 'Synthetic Owner', isOwner: true } });
          if (role === 'MANAGER') {
            const staff=await db.staff.create({data:{userId:id,storeId:sid,displayName:'Synthetic Manager',isOwner:false}});
            await db.staffPermission.createMany({data:['customer.read','wallet.read','booking.read'].map(permission=>({staffId:staff.id,permission,granted:true}))});
          }
          if (role === 'CUSTOMER') {
            if (sharedFlow) assert.equal((await db.customer.updateMany({ where: { id: cid, storeId: sid, userId: null }, data: { userId: id, phone } })).count, 1);
            else await db.customer.create({ data: { id: cid, userId: id, storeId: sid, name: 'Synthetic Member', phone } });
          }
          const key = mod + '-' + role.toLowerCase(), ref = key.replaceAll('-', '_').toUpperCase();
          const phoneLogin = role === 'CUSTOMER' && mod === 'steam';
          identities.push({ key, role, module: mod, userId: id, storeId: sid, customerId: role === 'CUSTOMER' ? cid : null, login: { kind: phoneLogin ? 'phone-provider' : 'email', path: '/hq/login?store=' + sid, identifierEnv: 'QA_' + ref + '_ID', passwordEnv: 'QA_' + ref + '_PASSWORD' } });
          passwords['QA_' + ref + '_ID'] = phoneLogin ? phone : email; passwords['QA_' + ref + '_PASSWORD'] = password;
        }
      }
      const password = randomBytes(24).toString('base64url'), id = runId + '-hq';
      await db.user.create({ data: { id, name: 'Synthetic HQ', email: id + '@example.invalid', role: 'ADMIN', passwordHash: hashSync(password, 10) } });
      identities.unshift({ key: 'hq', role: 'ADMIN', userId: id, storeId: null, customerId: null, login: { kind: 'email', path: '/hq/login', identifierEnv: 'QA_HQ_ID', passwordEnv: 'QA_HQ_PASSWORD' } });
      passwords.QA_HQ_ID = id + '@example.invalid'; passwords.QA_HQ_PASSWORD = password;
      if (only) uiFixtures = await prepareRemainingUI({ db, identities, url, appRoot });
    } finally { await db.$disconnect(); }
    const appEnv = { ...Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('QA_'))), NODE_ENV: 'development', SPORTS_LIVE_FLOW_QA: '1', AUTH_URL: 'http://localhost:3107', NEXTAUTH_URL: 'http://localhost:3107', AUTH_TRUST_HOST: 'true', AUTH_SECRET: randomBytes(32).toString('hex'), BEAUTY_MODULE_ENABLED: '1', BEAUTY_DATABASE_MODE: 'legacy', BEAUTY_NOTIFICATIONS_ENABLED: '0' };
    // No passwords, providers' credentials, delivery workers or inherited platform bindings.
    report.phase = 'native-app-startup';
    app = spawn(process.execPath, [join(root, 'node_modules/next/dist/bin/next'), 'dev', '--hostname', 'localhost', '--port', '3107'], { cwd: appRoot, env: appEnv, stdio: ['ignore', 'pipe', 'pipe'], detached: true }); children.add(app);
    report.appDiagnostics = [];
    const schemaModels=new Set(['prisma','course-prisma','beauty-prisma'].flatMap(directory=>[...readFileSync(join(appRoot,directory,'schema.prisma'),'utf8').matchAll(/^model ([A-Za-z0-9_]+)/gm)].map(match=>match[1])));
    const diagnose = chunk => {
      for(const match of String(chunk).replaceAll('\\\"','\"').matchAll(/relation [\"'`](?:[a-z_]+\.)?([A-Za-z0-9_]+)[\"'`] does not exist/g)) if(schemaModels.has(match[1])&&!report.appDiagnostics.includes('MISSING_TABLE:'+match[1])) report.appDiagnostics.push('MISSING_TABLE:'+match[1]);
      for (const code of String(chunk).match(/P[0-9]{4}|42P01|42703|QA_EGRESS_DENIED|MODULE_NOT_FOUND|ERR_[A-Z_]+|EADDRINUSE|ENOTFOUND|EACCES|EPERM|Cannot find module|Cannot find package|Failed to load|SyntaxError|Invalid|Ready|Starting|Error|webpack/g) ?? []) if (!report.appDiagnostics.includes(code)) report.appDiagnostics.push(code);
      // Only source locations, never message text, SQL, identifiers or request URLs.
      for (const frame of String(chunk).match(/src\/[A-Za-z0-9/()_.-]+\.(?:tsx|ts):[0-9]+(?::[0-9]+)?/g) ?? []) if (!report.appDiagnostics.includes(frame) && report.appDiagnostics.length < 32) report.appDiagnostics.push(frame);
    };
    app.stdout.on('data', diagnose); app.stderr.on('data', diagnose); save();
    let ready = false;
    const deadline = Date.now() + 180000;
    while (!interrupted && !ready && app.exitCode === null && Date.now() < deadline) {
      try { const response = await fetch('http://localhost:3107/hq/login', { signal: AbortSignal.timeout(10000) }); report.startupHttpStatus = response.status; ready = response.ok; } catch {}
      save();
      if (!ready) await new Promise(ok => setTimeout(ok, 500));
    }
    if (!ready || interrupted) throw Error('Native app unavailable');
    report.phase = 'chromium-startup';
    const { chromium } = await import('playwright');
    const chromiumPath = process.env.QA_CHROMIUM_PATH || (existsSync(chromium.executablePath()) ? chromium.executablePath() : '/usr/bin/chromium');
    browser = await chromium.launch({ headless: true, env: cleanEnvironment(), executablePath: chromiumPath, args: ['--disable-dev-shm-usage'] });
    const activeRoles = new Map();
    for (const identity of identities) {
      if (interrupted) throw Error('Interrupted');
      if (!wanted('identity') && !(wanted('native-ui') && identity.key === 'music-customer')) {
        add('identity.' + identity.key, 'identity', 'SKIPPED', { required: false, reason: 'PRIOR_PASS_NOT_REQUESTED_NO_SESSION_REUSED' }); continue;
      }
      let active;
      try {
        active = await nativeLogin(browser, { target: { origin: appEnv.AUTH_URL, profile: 'local' } }, identity, { ...passwords, QA_LOGIN_TIMEOUT_MS: '180000' });
        await verifySession(active.page, identity);
        add('identity.' + identity.key, 'identity', 'PASS', { level: 'native-login', method: identity.login.kind });
        if (only) activeRoles.set(identity.key, active);
        if (!only && flow && scope.ui && wanted('native-ui') && identity.key === 'music-customer') {
          let uiPhase = 'readiness';
          let httpStatus;
          try {
            const response = await active.page.goto(appEnv.AUTH_URL + '/s/' + identity.storeId + '/book?view=plans', { waitUntil: 'domcontentloaded' });
            httpStatus = response?.status();
            assert.ok(response?.ok());
            await active.page.getByText('Synthetic Four', { exact: true }).first().waitFor({ timeout: 45000 });
            uiPhase = 'assertions';
            for (const [width, height] of [[1920,1080],[1366,900],[1024,768],[768,1024],[390,844],[360,740]]) {
              await active.page.setViewportSize({ width, height });
              await active.page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))));
              assert.equal(await active.page.locator('[data-lesson-slot]').count(), 4);
              assert.equal(await active.page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
              await verifySession(active.page, identity);
              add('ui.native-music-plan.' + width, 'native-ui', 'PASS', { level: 'native-authenticated-business-page', viewport: { width, height }, simulated: true });
            }
          } catch {
            add('ui.native-music-plan', 'native-ui', uiPhase === 'assertions' ? 'FAIL' : 'BLOCKED', { reason: uiPhase === 'assertions' ? 'NATIVE_PAGE_ASSERTION_FAILED' : 'NATIVE_BUSINESS_PAGE_OR_GRID_UNAVAILABLE', httpStatus, phase: uiPhase });
            const row = report.results.at(-1), name = 'native-music-plan.png';
            try {
              if (uiPhase === 'assertions' && await failureScreenshot(active.page, { evidenceSelector: '.cp-plan' }, join(out, name))) row.screenshot = name;
              else row.screenshotUnavailable = true;
            } catch { row.screenshotUnavailable = true; }
          }
        }
      } catch (error) { add('identity.' + identity.key, 'identity', publicFailure(error).status, { reason: publicFailure(error).reason }); }
      finally { if (!only) await active?.context.close(); save(); }
    }
    for (const key of Object.keys(passwords)) delete passwords[key];
    if (only) {
      await verifyRemainingUI({ identities, activeRoles, fixtures: uiFixtures, url, origin: appEnv.AUTH_URL, out, add, save, isInterrupted: () => interrupted });
      await Promise.allSettled([...activeRoles.values()].map(active => active.context.close()));
    }
    if (scope.ui && wanted('native-ui') && !flow) add('ui.native-music-plan', 'native-ui', 'BLOCKED', { reason: 'NATIVE_BUSINESS_FIXTURE_REQUIRED' });
    if (!only && scope.ui && existsSync(join(appRoot, 'scripts/qa/plan-grid-makeup-browser.mjs'))) {
      const uiOut = join(privateRoot, 'rwd');
      const code = await command(process.execPath, ['scripts/qa/plan-grid-makeup-browser.mjs'], { env: { ...env, QA_OUTPUT: uiOut } });
      if (code) add('rwd.makeup-components', 'rwd', 'FAIL', { reason: 'COMPONENT_BROWSER_FAILED', level: 'synthetic-component-browser' });
      else {
        const rows = JSON.parse(readFileSync(join(uiOut, 'results.json'), 'utf8'));
        if (rows.length !== 6) throw Error('Incomplete RWD result');
        for (const row of rows) add('rwd.components.' + row.width, 'rwd', 'PASS', { level: 'synthetic-component-browser', viewport: { width: row.width, height: row.height }, narrowContainer: row.narrowContainer, simulated: true });
      }
    }
    // Necessary gaps remain visible; adapter and component tests do not stand in for these.
    if (scope.ui) for (const id of only ? ['device.ipad-safari-liff'] : ['ui.authenticated-business-pages', 'device.ipad-safari-liff']) add(id, 'release-evidence', 'BLOCKED', { reason: 'INDEPENDENT_EVIDENCE_REQUIRED' });
    if (scope.featureStates) add('ui.settings-hq-three-states', 'release-evidence', 'BLOCKED', { reason: 'INDEPENDENT_EVIDENCE_REQUIRED' });
    if (scope.makeup) for (const id of ['phone-login-ui', 'host-timezone-consistency']) add(id, 'release-evidence', 'BLOCKED', { reason: 'INDEPENDENT_EVIDENCE_REQUIRED' });
    if (scope.hosted) add('hosted.deployment-runtime', 'hosted', 'BLOCKED', { reason: 'VERIFY_REQUIRED_PLATFORM_FACTS_ONLY_NO_ACCOUNT_SETUP' });
    else add('hosted', 'hosted', 'SKIPPED', { required: false, reason: 'NO_HOSTED_DEPENDENCY_IN_DECLARED_SCOPE' });
  } catch (error) {
    add('execution.prerequisite', 'preflight', 'BLOCKED', { reason: 'ISOLATED_PREREQUISITE_OR_EXECUTION_UNAVAILABLE', phase: report.phase, diagnostic: /^[A-Za-z]+Error$/.test(error.name) ? error.name : 'NATIVE_ERROR', ...(/^P[0-9]{4}$/.test(error.code) ? { code: error.code } : {}) });
  } finally {
    await browser?.close().catch(() => {});
    interrupt();
    for (const child of children) {
      await Promise.race([new Promise(ok => child.exitCode !== null ? ok() : child.once('exit', ok)), new Promise(ok => setTimeout(ok, 5000))]);
      if (child.exitCode === null) try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    }
    let stopped = true;
    if (pgBin && (pgStarted || existsSync(join(data, 'postmaster.pid')))) stopped = await command(join(pgBin, 'pg_ctl'), ['-D', data, '-m', 'immediate', '-w', 'stop']) === 0;
    // Do not delete a live PG directory if shutdown failed. Explicit cleanup failure blocks.
    if (stopped) { rmSync(privateRoot, { recursive: true, force: true }); report.cleanup = 'DESTROYED'; }
    else { report.cleanup = 'BLOCKED'; add('cleanup', 'cleanup', 'BLOCKED', { reason: 'POSTGRES_SHUTDOWN_FAILED' }); }
    process.removeListener('SIGTERM', interrupt); process.removeListener('SIGINT', interrupt);
    report.finishedAt = new Date().toISOString(); save();
  }
  return report;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2), value = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  try {
    if (args.some((arg, n) => n % 2 === 0 && !['--source', '--base', '--out', '--retry', '--only'].includes(arg)) || args.length % 2) throw Error('Invalid arguments');
    const report = await disposable({ source: value('--source'), base: value('--base'), out: value('--out'), retry: value('--retry'), only: value('--only') });
    process.stdout.write(JSON.stringify({ sourceSha: report.sourceSha, scope: report.scope.risk, ...report.summary, cleanup: report.cleanup }) + '\n');
    process.exitCode = report.summary.automationComplete ? 0 : 1;
  } catch { process.stderr.write('BLOCKED: invalid scope or isolated prerequisites; no sensitive output.\n'); process.exitCode = 2; }
}
