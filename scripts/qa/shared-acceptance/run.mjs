import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { preflight, caseMatrix, fingerprint, summarize, reusable, cacheable, publicFailure, Blocked } from './core.mjs';
import { openDatabase, verifyIdentity, receipt, reconcile, lifecycleRows } from './database.mjs';
import { nativeLogin, verifySession, rwd, permissions, featureState, nativeTeacherReport, lifecycleReadback, failureScreenshot } from './browser.mjs';
import { pinnedPreviewValidator } from './hosted-source.mjs';

export function browserProcessEnvironment(sourceEnv) {
  return Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'DISPLAY', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE'].flatMap(k => sourceEnv[k] ? [[k, sourceEnv[k]]] : []));
}

export async function run({ manifest, evidence, env = process.env, out, only, resume = false, identityGate = false, dependencies = {} }) {
  mkdirSync(out, { recursive: true, mode: 0o700 });
  const reportPath = resolve(out, 'report.json');
  const previous = resume && existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, 'utf8')) : null;
  const runnerFiles = ['core.mjs', 'database.mjs', 'browser.mjs', 'run.mjs', 'hosted-source.mjs'].map(f => readFileSync(new URL(f, import.meta.url), 'utf8'));
  const lockfile = readFileSync(new URL('../../../package-lock.json', import.meta.url), 'utf8');
  const binding = fingerprint({ manifest, evidence, runnerFiles, lockfile, node: process.version, identityGate });
  const missingSecretReferences = [...new Set((manifest.identities ?? []).flatMap(i => [i.login?.identifierEnv, i.login?.passwordEnv]).filter(k => /^QA_[A-Z0-9_]+$/.test(k ?? '') && !env[k]))];
  const report = { version: 1, target: { sha: manifest.target?.sha, deploymentId: manifest.target?.deploymentId, fixtureRevision: manifest.target?.fixtureRevision }, binding, level: 'native-isolated-acceptance', simulatedDevices: true, prerequisites: { environmentEvidencePresent: Boolean(evidence), missingSecretReferences }, results: [], startedAt: new Date().toISOString() };
  const save = () => {
    report.summary = summarize(report.results);
    const tmp = reportPath + '.tmp';
    writeFileSync(tmp, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 }); renameSync(tmp, reportPath);
    writeFileSync(resolve(out, 'report.md'), `# 蒸管家自動化驗收\n\nSHA: ${report.target.sha}\n\n${Object.entries(report.summary.counts).map(([k, v]) => `${k}: ${v}`).join(' · ')}\n\n整體：${report.summary.complete ? 'PASS' : '未通過'}（模擬裝置，非真機）\n\n| 案例 | 結果 | 原因 |\n|---|---|---|\n${report.results.map(r => `| ${r.id} | ${r.status} | ${r.reason ?? (r.reused ? '沿用同版有效證據' : '')} |`).join('\n')}\n`, { mode: 0o600 });
  };
  const matrix = caseMatrix(manifest);
  const cases = identityGate ? [...matrix.filter(c => c.kind === 'identity'), ...matrix.filter(c => c.kind !== 'identity')] : matrix;
  let db, browser, globalError;
  const contexts = new Map(), identityErrors = new Map();
  try {
    try {
      const validator = manifest.target?.profile === 'hosted' && env.QA_APP_SOURCE_CHECKOUT ? await pinnedPreviewValidator(manifest, env, evidence) : undefined;
      preflight(manifest, env, evidence, validator);
      db = await (dependencies.openDatabase ?? openDatabase)(env);
      if (identityGate) {
        const roles = cases.filter(c => c.kind === 'identity');
        if (roles.length !== 9) throw new Blocked('Nine-role registry required');
        for (const c of roles) {
          const i = manifest.identities.find(i => i.key === c.identity);
          if (!i) throw new Blocked('Required identity is missing');
          await verifyIdentity(db, i, env);
        }
      }
    } catch (e) { globalError = e; }
    for (const c of cases) {
      const row = { ...c, binding, status: 'BLOCKED', stateHash: null, phase: 'environment-preflight' };
      report.results.push(row);
      if (only && c.kind !== only && !c.id.startsWith(only)) { row.status = 'SKIPPED'; row.reason = 'FILTERED_REQUIRED_CASE'; save(); continue; }
      let active;
      try {
        if (globalError) throw new Blocked('Environment preflight failed');
        if (identityGate && c.kind !== 'identity' && report.results.filter(r => r.kind === 'identity').some(r => r.status !== 'PASS')) throw new Blocked('Nine native identities have not passed');
        row.phase = 'module-readiness';
        if (c.module && evidence.modules?.[c.module] !== true) throw new Blocked('Module readiness not independently confirmed');
        let before;
        if (c.module && c.kind !== 'identity') {
          row.phase = 'native-receipt';
          before = await receipt(db, c.module, manifest.fixtures[c.module]);
          row.stateHash = fingerprint(before);
        }
        const identity = manifest.identities.find(i => i.key === c.identity);
        if (c.identity || ['identity', 'rwd', 'permissions', 'feature'].includes(c.kind) || c.domain === 'teacher') {
          row.phase = 'identity-registry';
          if (!identity) throw new Blocked('Required role missing from registry');
          row.loginMethod = identity.login.kind;
          await verifyIdentity(db, identity, env);
          if (identityErrors.has(identity.key)) throw new Blocked('Native login unavailable');
          active = contexts.get(identity.key);
          if (!active) {
            row.phase = 'native-login';
            if (!browser) {
              const { chromium } = createRequire(import.meta.url)('playwright');
              browser = await chromium.launch({ headless: true, env: browserProcessEnvironment(process.env), ...(env.QA_CHROMIUM_PATH ? { executablePath: env.QA_CHROMIUM_PATH } : {}), args: ['--disable-dev-shm-usage'] });
            }
            try { active = await nativeLogin(browser, manifest, identity, env); contexts.set(identity.key, active); }
            catch (e) { identityErrors.set(identity.key, true); throw e; }
          }
          await verifySession(active.page, identity);
        }
        const old = previous?.results?.find(r => r.id === c.id);
        // Every resumed case revalidates environment, native identity and current DB state first.
        if (cacheable(c) && reusable(old, row, binding)) { Object.assign(row, { status: 'PASS', reused: true }); save(); continue; }
        row.phase = 'case-assertions';
        if (c.kind === 'identity') { /* verified above */ }
        else if (c.kind === 'rwd') await rwd(active.page, manifest, c, identity);
        else if (c.kind === 'permissions') await permissions(active.page, manifest, c, identity);
        else if (c.kind === 'feature') await featureState(active.page, manifest, c, identity);
        else if (c.kind === 'accounting') {
          const nativeProof = c.domain === 'teacher' ? await nativeTeacherReport(active.page, manifest, c, identity) : false;
          row.receipt = reconcile(c.domain, before[c.domain], manifest.fixtures[c.module].expected?.[c.domain], nativeProof);
        }
        else if (c.kind === 'lifecycle') {
          const proof = manifest.lifecycle?.[c.module];
          if (!proof?.expectedRows?.length) throw new Blocked('Native lifecycle authority baseline missing');
          const rows = await lifecycleRows(db, c.module, manifest.fixtures[c.module], proof.expectedRows.map(r => r.id));
          reconcile('lessons', rows, proof.expectedRows);
          await lifecycleReadback(active.page, manifest, c, identity);
          row.proof = 'seeded-native-state-readback; transitions-not-replayed';
        } else throw new Blocked('Unknown acceptance case');
        if (c.module && before) {
          row.phase = 'post-read-receipt';
          const after = await receipt(db, c.module, manifest.fixtures[c.module]);
          if (fingerprint(after) !== row.stateHash) throw new Error('Read-only acceptance changed authoritative state');
        }
        row.status = 'PASS';
        row.phase = 'complete';
      } catch (e) {
        Object.assign(row, publicFailure(e));
        // Screenshot failure cannot hide the original result; never serialize browser error strings.
        try {
          const name = `${c.id}.png`;
          if (await failureScreenshot(active?.page, manifest.routes?.[c.module]?.[c.role], resolve(out, name))) row.screenshot = name;
        } catch { row.screenshotUnavailable = true; }
      }
      row.finishedAt = new Date().toISOString(); save();
    }
  } finally {
    await Promise.allSettled([...contexts.values()].map(x => x.context.close()));
    if (browser) await browser.close();
    if (db) await db.end();
    report.finishedAt = new Date().toISOString(); save();
  }
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = flag => { const at = args.indexOf(flag); return at < 0 ? undefined : args[at + 1]; };
  const config = value('--manifest');
  if (!config) { process.stderr.write('Usage: npm run qa:acceptance -- --manifest PRIVATE.json [--evidence PRIVATE.json] [--only case-prefix] [--resume] [--out directory]\n'); process.exitCode = 2; }
  else {
    try {
      const manifest = JSON.parse(readFileSync(config, 'utf8'));
      const evidenceFile = value('--evidence');
      const evidence = evidenceFile ? JSON.parse(readFileSync(evidenceFile, 'utf8')) : null;
      const report = await run({ manifest, evidence, out: resolve(value('--out') ?? 'artifacts/shared-acceptance'), only: value('--only'), resume: args.includes('--resume') });
      process.stdout.write(JSON.stringify(report.summary) + '\n');
      process.exitCode = report.summary.complete ? 0 : 1;
    } catch { process.stderr.write('Invalid configuration or runner failure; no secrets logged.\n'); process.exitCode = 2; }
  }
}
