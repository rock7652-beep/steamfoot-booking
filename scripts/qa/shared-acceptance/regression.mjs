// Wrap existing suites; no copied business logic, test DSL, database seed or deployment orchestration.
import { spawn } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveBookingConcurrencyTestDatabaseUrl } from '../../../src/__tests__/helpers/booking-concurrency-test-db.ts';
import { summarize } from './core.mjs';

export const suites = {
  unit: [
    'wallet-session-service', 'wallet-session-correction', 'plan-session-adjustment',
    'course-points-booking', 'course-teacher-fee', 'course-monthly-settlement', 'course-monthly-query',
    'course-monthly-access', 'staff-settlement-query', 'beauty-charge-finance', 'beauty-customer-finance-read',
    'beauty-allocation', 'beauty-access', 'staff-permissions-store-scope', 'customer-booking-permission',
  ].map(s => `src/__tests__/${s}.test.ts`),
  postgres: ['course-refund', 'plan-session-adjustment', 'steam-session-adjustment', 'finance.pg.integration'].map(s => `src/__tests__/${s.endsWith('.integration') ? s : s + '.pg'}.test.ts`),
};
export function vitestOutcome(data, expectedFiles) {
  const assertions = (data.testResults ?? []).flatMap(s => s.assertionResults ?? []);
  const executedFiles = new Set((data.testResults ?? []).map(s => s.name));
  const complete = data.success === true && data.numPassedTests > 0 && !data.numFailedTests && !data.numPendingTests && !data.numTodoTests && assertions.length > 0 && assertions.every(a => a.status === 'passed') && expectedFiles.every(f => [...executedFiles].some(name => name.endsWith('/' + f)) && data.testResults.some(s => s.name.endsWith('/' + f) && s.assertionResults?.length > 0));
  return { status: complete ? 'PASS' : 'FAIL', passed: data.numPassedTests ?? 0, failed: data.numFailedTests ?? 0, skipped: (data.numPendingTests ?? 0) + (data.numTodoTests ?? 0) };
}
export async function regression(group = 'unit', env = process.env, out = 'artifacts/shared-acceptance/regression') {
  if (!suites[group]) throw Error('Unknown fixed suite group');
  const safeEnv = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'TZ', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE'].flatMap(k => env[k] ? [[k, env[k]]] : []));
  safeEnv.NODE_ENV = 'test';
  if (group === 'postgres') {
    const url = env.QA_FRAMEWORK_PG_URL;
    if ([env.NODE_ENV, env.VERCEL_ENV].includes('production') || !resolveBookingConcurrencyTestDatabaseUrl({ BOOKING_CONCURRENCY_TEST_DATABASE_URL: url })) throw Error('Explicit disposable loopback PostgreSQL required');
    for (const key of ['DATABASE_URL', 'DIRECT_URL', 'BOOKING_CONCURRENCY_TEST_DATABASE_URL', 'BOOKING_INTEGRATION_TEST_DATABASE_URL', 'FINANCE_TEST_DATABASE_URL']) safeEnv[key] = url;
  }
  mkdirSync(out, { recursive: true, mode: 0o700 });
  const raw = resolve(out, 'private-vitest.json');
  const code = await new Promise(resolveExit => {
    const child = spawn(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', ...(group === 'postgres' ? ['--config', 'vitest.pg.config.ts'] : []), ...suites[group], '--maxWorkers=2', '--reporter=json', '--outputFile=' + raw], { env: safeEnv, stdio: 'ignore' });
    const timeout = setTimeout(() => child.kill('SIGTERM'), 180000);
    child.on('error', () => { clearTimeout(timeout); resolveExit(1); });
    child.on('exit', code => { clearTimeout(timeout); resolveExit(code ?? 1); });
  });
  let outcome;
  try { outcome = vitestOutcome(JSON.parse(readFileSync(raw, 'utf8')), suites[group]); }
  catch { outcome = { status: 'FAIL', reason: 'SUITE_DID_NOT_PRODUCE_VALID_REPORT' }; }
  finally { rmSync(raw, { force: true }); }
  if (code) outcome.status = 'FAIL';
  const report = { level: group === 'unit' ? 'native-unit-regression' : 'native-postgresql-regression', sha: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), runtime: { node: process.version, timeZone: safeEnv.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone }, results: [{ id: group, required: true, ...outcome }], files: suites[group] };
  report.summary = summarize(report.results);
  writeFileSync(resolve(out, group + '.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  return report;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = await regression(process.argv[2] ?? 'unit');
    process.stdout.write(JSON.stringify(report.results[0]) + '\n'); process.exitCode = report.summary.complete ? 0 : 1;
  } catch { process.stderr.write('Isolated regression prerequisite missing; no database action executed.\n'); process.exitCode = 2; }
}
