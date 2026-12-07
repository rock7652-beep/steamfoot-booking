import test from 'node:test';
import assert from 'node:assert/strict';
import { vitestOutcome, suites } from './regression.mjs';
test('native suite wrapper requires every requested file and every assertion to execute', () => {
  const report = { success: true, numPassedTests: 2, numFailedTests: 0, numPendingTests: 0, numTodoTests: 0, testResults: [{ name: '/workspace/src/a.test.ts', assertionResults: [{ status: 'passed' }, { status: 'passed' }] }] };
  assert.equal(vitestOutcome(report, ['src/a.test.ts']).status, 'PASS');
  assert.equal(vitestOutcome(report, ['src/missing.test.ts']).status, 'FAIL');
  assert.equal(vitestOutcome({ ...report, numPendingTests: 1 }, ['src/a.test.ts']).status, 'FAIL');
  assert.equal(vitestOutcome({ ...report, testResults: [{ name: '/workspace/src/a.test.ts', assertionResults: [{ status: 'pending' }] }] }, ['src/a.test.ts']).status, 'FAIL');
  assert.equal(vitestOutcome({ ...report, numPassedTests: 0 }, ['src/a.test.ts']).status, 'FAIL');
});
test('reuse exact existing native suites, with no implicit arbitrary command execution', () => {
  assert.equal(suites.unit.length, 15);
  assert.ok(suites.postgres.every(f => f.startsWith('src/__tests__/') && f.endsWith('.test.ts')));
});
