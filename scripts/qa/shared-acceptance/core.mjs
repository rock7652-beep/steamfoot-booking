import { createHash } from 'node:crypto';
import { assertSportsLiveFlowQaEnvironment } from '../../sports-live-flow-qa-scope.mjs';
import { assertSportsSharedCardPreviewEnvironment } from '../../sports-shared-card-preview-scope.mjs';

export const modules = ['steam', 'sports', 'music', 'beauty'];
export const viewports = { desktop: { width: 1366, height: 900 }, ipadLandscape: { width: 1024, height: 768 }, ipadPortrait: { width: 768, height: 1024 }, mobile: { width: 390, height: 844 }, narrowMobile: { width: 360, height: 800 } };
export class Blocked extends Error {}
export const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function requireThat(ok, message) { if (!ok) throw new Blocked(message); }
export function localPath(path, origin) {
  requireThat(typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') && !/[\\\s#]/.test(path), 'Invalid same-origin path');
  const u = new URL(path, origin);
  requireThat(u.origin === origin && !u.username && !u.password && ![...u.searchParams.keys()].some(k => /token|secret|password|key/i.test(k)), 'Unsafe path');
  return u.href;
}

// Runner-only controls. These never create an authentication provider or alter an app gate.
export function preflight(manifest, env, evidence, previewValidator = assertSportsSharedCardPreviewEnvironment) {
  requireThat(manifest.version === 1, 'Unsupported manifest version');
  const t = manifest.target;
  requireThat(t && /^[a-f0-9]{40}$/.test(t.sha) && t.fixtureRevision && t.deploymentId, 'Missing exact source/deployment/fixture revision');
  requireThat(![env.NODE_ENV, env.VERCEL_ENV, env.ENVIRONMENT].includes('production'), 'Production execution forbidden');
  const origin = new URL(t.origin);
  requireThat(origin.href === t.origin + '/' && !origin.username && !origin.password, 'Origin must be canonical without path or credentials');
  requireThat(evidence?.sha === t.sha && evidence?.deploymentId === t.deploymentId && evidence?.origin === t.origin && evidence?.ready === true && evidence?.notificationsBlocked === true && evidence?.migrationsSkipped === true && evidence?.fixtureRevision === t.fixtureRevision, 'Exact environment evidence unavailable or mismatched');
  // Evidence is generated/verified by the environment owner, never inferred from a preview URL.
  requireThat(Number.isFinite(Date.parse(evidence.expiresAt)) && Date.parse(evidence.expiresAt) > Date.now(), 'Environment evidence expired');
  if (t.profile === 'local') {
    assertSportsLiveFlowQaEnvironment(env);
    requireThat(t.origin === env.AUTH_URL, 'Local origin does not match existing scope');
  } else {
    requireThat(t.profile === 'hosted', 'Unknown isolation profile');
    previewValidator(env);
    requireThat(origin.protocol === 'https:' && origin.hostname.endsWith('.vercel.app') && evidence.branch === env.VERCEL_GIT_COMMIT_REF, 'Hosted origin/branch is not an approved isolated Preview');
    // A Vercel API record from the protected runner is required in addition to DB validation.
    const d = evidence.vercel;
    requireThat(d?.id === t.deploymentId && d?.url === origin.hostname && d?.readyState === 'READY' && d?.target !== 'production' && d?.gitSource?.sha === t.sha && d?.meta?.githubCommitRef === evidence.branch, 'Verified Preview deployment record required');
  }
  const ids = new Set();
  for (const i of manifest.identities ?? []) {
    requireThat(/^[a-z0-9-]+$/.test(i.key) && !ids.has(i.key), 'Duplicate or unsafe identity key'); ids.add(i.key);
    requireThat(['ADMIN', 'OWNER', 'CUSTOMER'].includes(i.role) && i.userId && i.synthetic === true, 'Only explicitly synthetic known roles are permitted');
    requireThat(i.role === 'ADMIN' ? i.storeId === null : modules.includes(i.module) && i.storeId && i.customerId !== undefined, 'Identity tenancy is incomplete');
    requireThat(['email', 'phone', 'phone-provider'].includes(i.login?.kind) && /^QA_[A-Z0-9_]+$/.test(i.login.identifierEnv) && /^QA_[A-Z0-9_]+$/.test(i.login.passwordEnv), 'Credentials must use scoped secret references');
    requireThat(i.login.kind === 'email' || i.role === 'CUSTOMER', 'Phone adapters require the native customer role');
    localPath(i.login.path, t.origin);
  }
  requireThat(ids.size > 0, 'Identity registry is empty');
  for (const mod of modules) {
    const f = manifest.fixtures?.[mod];
    requireThat(f?.storeId && f?.customerId && f?.cardId && /^\d{4}-\d{2}$/.test(f.month), 'Four explicitly scoped module fixtures are required');
    for (const i of manifest.identities.filter(i => i.module === mod)) requireThat(i.storeId === f.storeId && (i.role !== 'CUSTOMER' || i.customerId === f.customerId), 'Registry does not match scoped fixture');
  }
  return true;
}

export function caseMatrix(m) {
  const cases = [];
  const add = c => cases.push({ required: true, ...c });
  const hq = m.identities.find(i => i.role === 'ADMIN');
  add({ id: 'hq.identity', kind: 'identity', identity: hq?.key });
  for (const mod of modules) {
    for (const role of ['ADMIN', 'OWNER', 'CUSTOMER']) {
      const identity = role === 'ADMIN' ? hq : m.identities.find(i => i.module === mod && i.role === role);
      const base = { module: mod, role, identity: identity?.key };
      if (role !== 'ADMIN') add({ ...base, id: `${mod}.${role}.identity`, kind: 'identity' });
      for (const viewport of Object.keys(viewports)) add({ ...base, id: `${mod}.${role}.rwd.${viewport}`, kind: 'rwd', viewport });
      add({ ...base, id: `${mod}.${role}.permissions`, kind: 'permissions' });
    }
    for (const state of ['HIDDEN', 'LOCKED', 'ENABLED']) add({ module: mod, role: 'ADMIN', identity: hq?.key, id: `${mod}.hq.${state}`, kind: 'feature', state });
    for (const domain of ['lessons', 'revenue', 'monthly', 'teacher']) {
      const owner = m.identities.find(i => i.module === mod && i.role === 'OWNER');
      add({ module: mod, ...(domain === 'teacher' ? { identity: owner?.key, role: 'OWNER' } : {}), id: `${mod}.accounting.${domain}`, kind: 'accounting', domain });
    }
    const member = m.identities.find(i => i.module === mod && i.role === 'CUSTOMER');
    add({ module: mod, role: 'CUSTOMER', identity: member?.key, id: `${mod}.lifecycle`, kind: 'lifecycle' });
  }
  return cases;
}

export function summarize(results) {
  const counts = Object.fromEntries(['PASS', 'FAIL', 'BLOCKED', 'SKIPPED'].map(s => [s, results.filter(r => r.status === s).length]));
  return { counts, complete: results.length > 0 && results.every(r => r.status === 'PASS' || (r.status === 'SKIPPED' && r.required === false && r.reason)), passed: counts.PASS };
}
export function reusable(previous, current, binding) {
  return previous?.status === 'PASS' && previous.binding === binding && previous.id === current.id && previous.stateHash === current.stateHash;
}
// Authorization, live payroll and lifecycle/UI can change independently of the receipt subset.
// Re-run those checks rather than reusing incomplete data-state evidence.
export function cacheable(c) { return c.kind === 'identity' || (c.kind === 'accounting' && c.domain !== 'teacher'); }

// Errors and browser output are deliberately not serialized: they can include filled credentials,
// arbitrary PII, SQL parameters, cookies, or token-bearing URLs. Public diagnostics are fixed codes.
export function publicFailure(error) {
  if (error instanceof Blocked && ['ENTRY', 'IDENTIFIER', 'PHONE_STATUS', 'PASSWORD', 'SUBMIT', 'SESSION', 'CSRF', 'PROVIDER'].includes(error.loginStage)) return { status: 'BLOCKED', reason: 'NATIVE_LOGIN_' + error.loginStage };
  return error instanceof Blocked || ['42P01', '42703'].includes(error?.code) ? { status: 'BLOCKED', reason: 'PREREQUISITE_UNAVAILABLE' } : { status: 'FAIL', reason: 'ASSERTION_OR_EXECUTION_FAILED' };
}
