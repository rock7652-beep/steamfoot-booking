// Small output boundary for developer Git/GitHub commands. No raw failure output escapes.
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function redactCLIOutput(value) {
  return String(value)
    .replaceAll('\\/', '/')
    .replace(/\bhttps?%3a%2f%2f[^\s<>"'`]+/gi, '[REDACTED_URL]')
    .replace(/\bhttps?:\/\/[^\s<>"'`]+/gi, raw => {
      try {
        const url = new URL(raw);
        // Paths can themselves carry bearer tokens; keep only the host.
        return `${url.protocol}//${url.hostname}/[REDACTED_URL]`;
      } catch { return '[REDACTED_URL]'; }
    })
    .replace(/\b(Bearer|Basic)\s+[^\s,;"']+/gi, '$1 [REDACTED]')
    .replace(/((?:password|token|secret|signature|sig|session|cookie|authorization)["']?\s*[:=]\s*["']?)[^\s,"';&}]+/gi, '$1[REDACTED]');
}

export async function safeCLI(program, args, { env = process.env } = {}) {
  if (!['gh', 'git'].includes(program) || !Array.isArray(args)) return { exitCode: 2, output: 'BLOCKED: UNSUPPORTED_CLI\n' };
  const childEnv = { ...env };
  for (const key of ['GH_DEBUG', 'DEBUG', 'NODE_DEBUG', 'GIT_TRACE', 'GIT_CURL_VERBOSE', 'GIT_TRACE_CURL']) delete childEnv[key];
  return new Promise(resolveResult => {
    const child = spawn(program, args, { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    const buffers = { stdout: [], stderr: [] }; let size = 0, overflow = false;
    for (const stream of ['stdout', 'stderr']) child[stream].on('data', chunk => {
      size += chunk.length;
      if (size > 4 * 1024 * 1024) { overflow = true; child.kill('SIGTERM'); }
      else buffers[stream].push(chunk);
    });
    child.once('error', () => resolveResult({ exitCode: 2, output: 'BLOCKED: CLI_UNAVAILABLE\n' }));
    child.once('close', code => {
      if (overflow) return resolveResult({ exitCode: 2, output: 'BLOCKED: CLI_OUTPUT_LIMIT\n' });
      if (code !== 0) {
        // In particular, gh download errors include live SAS URLs. Never forward any of it.
        const denied = /Forbidden|\b403\b|not accessible|permission denied/i.test(Buffer.concat(buffers.stderr).toString());
        return resolveResult({ exitCode: code || 2, output: `BLOCKED: ${denied ? 'CLI_ACCESS_DENIED' : 'CLI_FAILED'}\n` });
      }
      resolveResult({ exitCode: 0, output: redactCLIOutput(Buffer.concat(buffers.stdout).toString()) });
    });
  });
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const result = await safeCLI(process.argv[2], process.argv.slice(3));
  process.stdout.write(result.output); process.exitCode = result.exitCode;
}
