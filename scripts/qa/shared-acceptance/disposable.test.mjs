import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { selectScope } from './scope.mjs';
import { cleanEnvironment, disposable, retryNeeds } from './disposable.mjs';
import { summarize } from './core.mjs';

test('documentation avoids business work; shared makeup and finance conservatively cover four modules', () => {
  assert.equal(selectScope(['docs/guide.md']).modules.length, 0);
  for (const path of ['src/lib/plan-usage-progress.ts', 'src/server/services/course-booking.ts', 'src/lib/auth.ts', 'src/server/services/beauty-finance.ts']) {
    assert.equal(selectScope([path]).modules.length, 4);
  }
  assert.ok(selectScope(['src/components/admin/plan-usage-grid.tsx']).makeup);
  assert.ok(selectScope(['src/components/admin/plan-usage-grid.tsx']).ui);
  assert.deepEqual(selectScope(['src/lib/beauty-card-label.ts']).modules, ['beauty']);
  assert.equal(selectScope(['src/lib/beauty-card-label.ts', 'src/lib/unclassified.ts']).modules.length, 4);
  assert.equal(selectScope(['supabase/migrations/tenant-rls.sql']).hosted, true);
});
test('production is rejected before source, process, fixture or database work', async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try { await assert.rejects(disposable({ source: 'must-not-resolve' }), /Production execution forbidden/); }
  finally { if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous; }
});
test('a failed native page retry recreates native business state instead of losing the failed case', () => {
  const groups = new Set(['native-ui', 'release-evidence']);
  assert.equal(retryNeeds('makeup-native-flow', groups), true);
  assert.equal(retryNeeds('native-ui', groups), true);
  assert.equal(retryNeeds('unit', groups), false);
  assert.equal(retryNeeds('identity', groups), false);
});
test('scoped completion never promotes missing or skipped required evidence to PASS', () => {
  assert.equal(summarize([{ status: 'PASS', required: true }, { status: 'SKIPPED', required: false, reason: 'OUTSIDE_DECLARED_SCOPE' }]).complete, true);
  for (const status of ['FAIL', 'BLOCKED', 'SKIPPED']) assert.equal(summarize([{ status: 'PASS' }, { status, required: true }]).complete, false);
});
test('child environment drops business secrets, profiles, debug and runtime overrides', () => {
  assert.deepEqual(cleanEnvironment({ PATH: '/usr/bin', DATABASE_URL: 'private', AUTH_SECRET: 'private', QA_HOSTED_PROFILE: 'private', DEBUG: '*', NODE_OPTIONS: '--inspect', VERCEL_ENV: 'production' }), { PATH: '/usr/bin' });
});
test('real process egress guard rejects TCP/TLS/fetch/DNS while loopback remains usable', async () => {
  const server = createServer(socket => socket.end());
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  try {
    const code = `const net=require('node:net'),tls=require('node:tls'),dns=require('node:dns');
      for(const f of [()=>net.connect(443,'1.1.1.1'),()=>tls.connect(443,'example.invalid'),()=>fetch('https://example.invalid'),()=>dns.lookup('example.invalid')]) {
        try { f(); process.exit(1); } catch(e) { if(e.code!=='QA_EGRESS_DENIED')process.exit(2); }
      }
      net.connect(${server.address().port},'127.0.0.1').on('connect',function(){this.end()});`;
    const status = await new Promise(ok => {
      const child = spawn(process.execPath, ['--require', new URL('./loopback-only.cjs', import.meta.url).pathname, '-e', code], { env: cleanEnvironment(), stdio: 'ignore' });
      child.once('exit', ok); child.once('error', () => ok(99));
    });
    assert.equal(status, 0);
  } finally { await new Promise(ok => server.close(ok)); }
});

// Cancellation must prevent native UI/DB actions and must never manufacture product FAILs.
test('cancelled UI work remains BLOCKED without touching roles or business data', async () => {
  const { verifyRemainingUI } = await import('./native-ui-1713.mjs');
  const results=[];
  await verifyRemainingUI({ identities:[], activeRoles:{get(){throw Error('Must not access a role after cancellation');}}, fixtures:{}, url:'postgresql://postgres@127.0.0.1:9/not_a_database', origin:'http://localhost:9', add:(id,group,status,extra)=>results.push({id,group,status,...extra}), save:()=>{}, isInterrupted:()=>true });
  assert.ok(results.length>0);
  assert.ok(results.every(row=>row.status==='BLOCKED'&&row.reason==='EXECUTION_INTERRUPTED'));
  assert.ok(results.some(row=>row.id==='steam.makeup.native-completion-sync-and-receipt'));
});
