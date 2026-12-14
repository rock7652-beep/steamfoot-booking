// Disposable native PostgreSQL acceptance. Never reads DATABASE_URL for the test target.
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

if (process.getuid?.() === undefined || process.getuid() === 0) throw Error('Run native Messenger QA as an unprivileged Linux user');
const versions = existsSync('/usr/lib/postgresql') ? readdirSync('/usr/lib/postgresql').filter(v => /^\d+$/.test(v)).sort((a, b) => Number(b) - Number(a)) : [];
const bin = versions.map(v => `/usr/lib/postgresql/${v}/bin`).find(p => existsSync(join(p, 'initdb')));
if (!bin) throw Error('Install a PostgreSQL server before native Messenger QA');
const base = `/tmp/steamfoot-qa-${process.getuid()}`;
mkdirSync(base, { recursive: true, mode: 0o700 });
const owned = lstatSync(base);
if (!owned.isDirectory() || owned.isSymbolicLink() || owned.uid !== process.getuid() || (owned.mode & 0o777) !== 0o700 || realpathSync(base) !== base) throw Error('Native QA requires an owned private runtime directory');
const run = mkdtempSync(join(base, 'run-'));
chmodSync(run, 0o700);
const socket = join(run, 'socket');
mkdirSync(socket, { mode: 0o700 });
const data = join(run, 'data');
const command = (name, args) => execFileSync(join(bin, name), args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
let started = false;
try {
  command('initdb', ['-D', data, '-A', 'trust', '-U', 'qa_user']);
  command('pg_ctl', ['-D', data, '-o', `-k ${socket} -h '' -p 55432`, '-l', join(run, 'postgres.log'), 'start']);
  started = true;
  command('createdb', ['-h', socket, '-p', '55432', '-U', 'qa_user', 'messenger_lifecycle_test']);
  const reportPath = join(run, 'results.json');
  const url = new URL('postgresql://qa_user@127.0.0.1:55432/messenger_lifecycle_test');
  url.searchParams.set('host', socket); url.searchParams.set('connection_limit', '1'); url.searchParams.set('sslmode', 'disable');
  const exit = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'src/__tests__/messenger-onboarding-integration.test.ts', '--maxWorkers=1', '--reporter=json', `--outputFile=${reportPath}`], {
      stdio: 'inherit', env: { ...process.env, MESSENGER_ONBOARDING_PG_TESTS: '1', QA_OWNED_PG_SOCKET: socket, BOOKING_INTEGRATION_TEST_DATABASE_URL: url.toString() },
    });
    child.once('error', reject); child.once('exit', code => resolve(code));
  });
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  const sources = ['src/server/services/store-ai-line-guidance.ts', 'src/server/services/store-ai-messenger.ts', 'src/server/services/store-ai-serving.ts', 'src/server/services/store-ai-line.ts', 'src/server/services/store-ai-trial.ts', 'src/server/services/store-ai-dialogue.ts', 'src/__tests__/store-ai-line.pg.test.ts', 'src/__tests__/store-ai-messenger.test.ts', 'src/lib/messenger-outbound-page.ts', 'src/server/services/messenger-utility-reminder.ts', 'src/server/services/digital-butler-runtime.ts', 'src/server/services/messenger-legacy-migration.ts', 'src/app/api/messenger/webhook/route.ts', 'src/app/api/store-channels/messenger/route.ts', 'src/app/(dashboard)/dashboard/settings/ai-butler/page.tsx', 'src/server/services/store-channel-onboarding.ts', 'src/server/services/messenger-authorization-lifecycle.ts', 'src/server/services/meta-lifecycle-callback.ts', 'src/lib/meta-signed-request.ts', 'src/lib/messenger-delivery-authorization.ts', 'src/lib/messenger.ts', 'src/lib/messenger-config.ts', 'src/lib/store-channel-credentials.ts', 'src/app/api/store-channels/messenger/callback/route.ts', 'src/app/api/store-channels/messenger/data-deletion/status/route.ts', 'src/__tests__/messenger-onboarding-integration.test.ts', 'prisma/migrations/20261211150000_meta_authorization_lifecycle/migration.sql', 'prisma/migrations/20261211163000_messenger_managed_page_barrier/migration.sql'];
  console.info('MESSENGER_NATIVE_SUMMARY=' + JSON.stringify({ postgres: command('postgres', ['--version']).trim(), prisma: JSON.parse(readFileSync('node_modules/@prisma/client/package.json', 'utf8')).version, connectionLimit: 1, total: report.numTotalTests, passed: report.numPassedTests, failed: report.numFailedTests, skipped: report.numPendingTests, hashes: Object.fromEntries(sources.map(p => [p, createHash('sha256').update(readFileSync(p)).digest('hex')])) }));
  if (exit !== 0 || !report.success || report.numPassedTests < 108 || report.numPendingTests !== 0) throw Error('Native Messenger acceptance must pass without skipped cases');
} finally {
  if (started) command('pg_ctl', ['-D', data, '-m', 'immediate', 'stop']);
  rmSync(run, { recursive: true, force: true });
}
