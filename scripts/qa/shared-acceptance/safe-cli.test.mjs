import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { redactCLIOutput, safeCLI } from './safe-cli.mjs';

test('URLs lose userinfo, path bearer values, query signatures and fragments', () => {
  const output = redactCLIOutput('https://person:CANARY@artifact.invalid/private/CANARY?sp=r&sig=CANARY#CANARY');
  assert.equal(output, 'https://artifact.invalid/[REDACTED_URL]');
  assert.ok(!redactCLIOutput('"https://artifact.invalid/a?sig=CANARY%2FVALUE"').includes('CANARY'));
  assert.ok(!redactCLIOutput('https%3A%2F%2Fartifact.invalid%2Fa%3Fsig%3DCANARY').includes('CANARY'));
  assert.ok(!redactCLIOutput('https:\\/\\/artifact.invalid/a?sig=CANARY').includes('CANARY'));
});
test('credential-like fields and authorization are masked without preserving their values', () => {
  const output = redactCLIOutput('Bearer CANARY password="CANARY" token=CANARY cookie:CANARY');
  assert.ok(!output.includes('CANARY'));
});
test('a real CLI failure containing split signed URL output emits only a fixed error code', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'safe-gh-'));
  try {
    writeFileSync(join(directory, 'gh'), `#!${process.execPath}\nprocess.stderr.write('Forbidden https://artifact.invalid/');setTimeout(()=>{process.stderr.write('object?sig=CANARY');process.exit(1)},10);`, { mode: 0o700 });
    const result = await safeCLI('gh', [], { env: { PATH: directory } });
    assert.deepEqual(result, { exitCode: 1, output: 'BLOCKED: CLI_ACCESS_DENIED\n' });
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
test('success output is redacted too, and command execution is restricted', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'safe-gh-'));
  try {
    writeFileSync(join(directory, 'gh'), `#!${process.execPath}\nconsole.log('https://artifact.invalid/a?sig=CANARY');`, { mode: 0o700 });
    assert.ok(!(await safeCLI('gh', [], { env: { PATH: directory } })).output.includes('CANARY'));
    assert.equal((await safeCLI('sh', ['-c', 'exit 0'])).exitCode, 2);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
