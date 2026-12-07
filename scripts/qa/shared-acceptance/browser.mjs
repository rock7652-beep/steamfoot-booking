import assert from 'node:assert/strict';
import { requireThat, localPath, viewports, Blocked } from './core.mjs';

const contextOrigins = new WeakMap();

export async function nativeLogin(browser, manifest, identity, env) {
  requireThat(identity && env[identity.login.identifierEnv] && env[identity.login.passwordEnv], 'Identity binding unavailable');
  const origin = manifest.target.origin;
  const protectionHeaders = manifest.target.profile === 'hosted' && env.QA_VERCEL_PROTECTION_BYPASS ? { 'x-vercel-protection-bypass': env.QA_VERCEL_PROTECTION_BYPASS } : {};
  const context = await browser.newContext({ locale: 'zh-TW', timezoneId: 'Asia/Taipei', viewport: viewports.desktop, serviceWorkers: 'block', acceptDownloads: false, extraHTTPHeaders: protectionHeaders });
  contextOrigins.set(context, origin);
  // Restrict all browser traffic, including redirects, to the exact reviewed target.
  await context.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
  await context.routeWebSocket('**/*', socket => socket.close());
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const loginTimeout = Math.min(180000, Math.max(30000, Number(env.QA_LOGIN_TIMEOUT_MS) || 30000));
  page.setDefaultNavigationTimeout(loginTimeout);
  let stage = 'ENTRY';
  try {
    if (identity.login.kind === 'phone-provider') {
      // Standard, existing Auth.js credentials flow; no provider is added, no JWT is signed,
      // and credentials still pass customer-phone's bcrypt, identity-link and tenant checks.
      requireThat(identity.role === 'CUSTOMER', 'Customer phone provider requires CUSTOMER');
      stage = 'CSRF';
      const csrfResponse = await context.request.get(origin + '/api/auth/csrf', { maxRedirects: 0, timeout: loginTimeout });
      requireThat(csrfResponse.ok(), 'Native CSRF endpoint unavailable');
      const { csrfToken } = await csrfResponse.json();
      requireThat(typeof csrfToken === 'string' && csrfToken.length > 0, 'Native CSRF token unavailable');
      stage = 'PROVIDER';
      const response = await context.request.post(origin + '/api/auth/callback/customer-phone', {
        maxRedirects: 0, timeout: loginTimeout,
        form: { csrfToken, phone: env[identity.login.identifierEnv], password: env[identity.login.passwordEnv], storeId: identity.storeId, callbackUrl: origin + '/book' },
      });
      requireThat(response.status() >= 200 && response.status() < 400, 'Native phone provider rejected authentication');
      stage = 'SESSION'; await verifySession(page, identity);
      return { context, page };
    }
    await page.goto(localPath(identity.login.path, origin), { waitUntil: 'domcontentloaded' });
    stage = 'IDENTIFIER';
    if (identity.login.kind === 'phone') {
      // This two-step form uses a client onClick. SSR-visible inputs can precede hydration;
      // wait for its JS requests before entering a value that React could otherwise reset.
      await page.waitForLoadState('networkidle', { timeout: loginTimeout });
      await page.locator('input[type="tel"]').fill(env[identity.login.identifierEnv]);
      await page.getByRole('button', { name: '下一步', exact: true }).click();
      stage = 'PHONE_STATUS';
      // The first native phone-status Server Action may include local cold compilation.
      await page.locator('input[name="password"]').waitFor({ timeout: loginTimeout });
    } else await page.locator('input[name="email"]').fill(env[identity.login.identifierEnv]);
    stage = 'PASSWORD';
    await page.locator('input[name="password"]').fill(env[identity.login.passwordEnv]);
    stage = 'SUBMIT';
    await page.getByRole('button', { name: '登入', exact: true }).click({ noWaitAfter: true });
    stage = 'SESSION';
    // Observe the native session in this same live context. Waiting for an unrelated dashboard
    // to finish compiling is unnecessary for authentication and can hide a successful login.
    const deadline = Date.now() + loginTimeout;
    let verified = false;
    while (!verified && Date.now() < deadline) {
      const who = await sessionUser(context).catch(() => null);
      if (who) { assertSessionUser(who, identity); verified = true; }
      else await new Promise(resolve => setTimeout(resolve, 300));
    }
    requireThat(verified, 'Native session did not become available');
    return { context, page };
  } catch {
    // Login screens never become artifacts, even on failure. No session or storageState files.
    await context.close();
    const error = new Blocked('Native login failed or identity mismatch'); error.loginStage = stage; throw error;
  }
}
export async function verifySession(page, i) {
  const who = await sessionUser(page.context());
  assertSessionUser(who, i);
}
async function sessionUser(context) {
  const origin = contextOrigins.get(context);
  requireThat(origin, 'Unregistered browser context');
  const response = await context.request.get(origin + '/api/auth/session', { maxRedirects: 0, timeout: 10000 });
  if (!response.ok()) return null;
  const { user: u } = await response.json();
  return u ? { id: u.id, role: u.role, storeId: u.storeId, customerId: u.customerId } : null;
}
function assertSessionUser(who, i) {
  requireThat(who?.id === i.userId && who.role === i.role && who.storeId === i.storeId && (i.role !== 'CUSTOMER' || who.customerId === i.customerId), 'Authenticated role/tenant mismatch');
}
export async function rwd(page, m, c, identity) {
  const route = m.routes?.[c.module]?.[c.role];
  requireThat(route?.readySelector && route?.primaryAction && route?.evidenceSelector, 'Native route/readiness/touch/evidence scope missing');
  await verifySession(page, identity);
  const response = await page.goto(localPath(route.path, m.target.origin), { waitUntil: 'domcontentloaded' });
  assert.ok(response?.ok(), 'Native route rejected');
  await page.locator(route.readySelector).waitFor();
  assert.ok(!new URL(page.url()).pathname.includes('login'), 'Login redirect is not acceptance');
  const fields = page.locator(route.stateSelector ?? 'input:not([type="hidden"]):not([type="password"]),select,textarea');
  const before = await fields.evaluateAll(es => es.map(e => e.value));
  for (const size of [viewports.desktop, viewports[c.viewport]]) {
    await page.setViewportSize(size);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, 'Document overflows');
    const actions = page.locator(route.primaryAction);
    assert.ok(await actions.count() > 0, 'Primary action missing');
    for (const action of await actions.all()) {
      assert.ok(await action.isVisible(), 'Primary action invisible');
      const box = await action.boundingBox();
      assert.ok(box && box.width >= 44 && box.height >= 44, 'Touch target below 44px');
      assert.ok(await action.evaluate(e => parseFloat(getComputedStyle(e).fontSize)) >= 14, 'Action text below 14px');
    }
    if (route.grid) {
      const root = page.locator(route.grid.selector);
      assert.equal(await root.count(), 1, 'Ambiguous fixture grid');
      assert.equal(await root.locator('[data-lesson-slot]').count(), route.grid.total);
      for (const s of route.grid.styles ?? []) {
        assert.equal(await root.locator(s.selector).evaluate((e, property) => getComputedStyle(e)[property], s.property), s.value, 'Computed status style differs');
      }
    }
  }
  assert.deepEqual(await fields.evaluateAll(es => es.map(e => e.value)), before, 'Viewport rotation changed form state');
  await verifySession(page, identity);
}
export async function permissions(page, m, c, identity) {
  const checks = m.permissions?.[c.module]?.[c.role];
  requireThat(checks?.length >= 2 && checks.some(x => x.scope === 'cross-store') && checks.some(x => x.scope === 'cross-member'), 'Cross-store and cross-member negative cases required');
  await verifySession(page, identity);
  for (const check of checks) {
    requireThat(check.deniedSelector && check.protectedSelector, 'Denial and protected content markers required');
    // GET only. No guessed server-action payloads, no feature updates.
    const response = await page.goto(localPath(check.path, m.target.origin), { waitUntil: 'domcontentloaded' });
    requireThat(response, 'Negative permission route unavailable');
    assert.ok(!new URL(page.url()).pathname.includes('login'), 'Anonymous redirect cannot prove role denial');
    await page.locator(check.deniedSelector).waitFor();
    assert.equal(await page.locator(check.protectedSelector).count(), 0, 'Unauthorized content exposed');
  }
}
export async function featureState(page, m, c, identity) {
  const proof = m.features?.[c.module]?.[c.state];
  requireThat(proof?.path && proof?.entrySelector && proof?.directPath && proof?.stateSelector, 'HQ three-state fixture missing');
  await verifySession(page, identity);
  await page.goto(localPath(proof.path, m.target.origin), { waitUntil: 'domcontentloaded' });
  await page.locator(proof.stateSelector).waitFor();
  const entry = page.locator(proof.entrySelector);
  if (c.state === 'HIDDEN') assert.equal(await entry.count(), 0, 'Hidden feature entry exposed');
  else {
    assert.ok(await entry.isVisible());
    assert.equal(await entry.isEnabled(), c.state === 'ENABLED');
  }
  await page.goto(localPath(proof.directPath, m.target.origin), { waitUntil: 'domcontentloaded' });
  requireThat(proof.directSelector, 'Direct access assertion missing');
  assert.ok(!new URL(page.url()).pathname.includes('login'), 'Anonymous response cannot prove feature state');
  await page.locator(proof.directSelector).waitFor();
  await verifySession(page, identity);
}
export async function nativeTeacherReport(page, m, c, identity) {
  const proof = m.teacherReports?.[c.module];
  requireThat(proof?.path && proof?.readySelector && proof?.payable?.amount > 0 && Number.isSafeInteger(proof.payable.amount) && Number.isSafeInteger(proof.paid?.amount) && proof.paid.amount >= 0 && proof.splits?.length > 0 && proof.splits.some(s => s.amount > 0), 'Nonzero native payable/paid/split baseline required');
  await verifySession(page, identity);
  const response = await page.goto(localPath(proof.path, m.target.origin), { waitUntil: 'domcontentloaded' });
  assert.ok(response?.ok());
  assert.ok(!new URL(page.url()).pathname.includes('login'));
  await page.locator(proof.readySelector).waitFor();
  for (const line of [proof.payable, proof.paid, ...proof.splits]) {
    requireThat(line.selector && Number.isSafeInteger(line.amount), 'Native financial row baseline missing');
    const row = page.locator(line.selector);
    assert.equal(await row.count(), 1, 'Ambiguous native financial row');
    const amount = Number((await row.innerText()).replace(/[^0-9.-]/g, ''));
    assert.equal(amount, line.amount, 'Native payable or split differs from reviewed baseline');
  }
  await verifySession(page, identity);
  return true;
}
export async function lifecycleReadback(page, m, c, identity) {
  const proof = m.lifecycle?.[c.module];
  const states = c.module === 'beauty' ? ['RESERVED', 'COMPLETED', 'CANCELLED'] : ['ORIGINAL', 'SCHEDULED', 'COMPLETED', 'CANCELLED'];
  requireThat(states.every(state => proof?.views?.some(v => v.state === state && v.path && v.readySelector && v.expectedText)), 'Seeded native lifecycle views missing');
  await verifySession(page, identity);
  for (const view of proof.views) {
    const response = await page.goto(localPath(view.path, m.target.origin), { waitUntil: 'domcontentloaded' });
    assert.ok(response?.ok());
    assert.ok(!new URL(page.url()).pathname.includes('login'));
    const marker = page.locator(view.readySelector);
    await marker.waitFor();
    assert.equal(await marker.innerText(), view.expectedText);
  }
  await verifySession(page, identity);
}
export async function failureScreenshot(page, route, path) {
  // Only capture a reviewed, synthetic-fixture component, never a login screen or HQ directory.
  if (!page || !route?.evidenceSelector || new URL(page.url()).pathname.includes('login')) return false;
  if (new URL(page.url()).pathname !== new URL(route.path, page.url()).pathname) return false;
  const scope = page.locator(route.evidenceSelector);
  if (await scope.count() !== 1 || !await scope.isVisible()) return false;
  await scope.screenshot({ path, animations: 'disabled', mask: [page.locator('input,textarea,[data-qa-private]')], maskColor: '#000' });
  return true;
}
