import {assertIsolatedEnvironment} from './owned-run.mjs';
import { requireThat, localPath, viewports, Blocked } from './core.mjs';

const contextOrigins = new WeakMap();

export async function nativeLogin(browser, manifest, identity, env) {
  requireThat(identity && env[identity.login.identifierEnv] && env[identity.login.passwordEnv], 'Identity binding unavailable');
  assertIsolatedEnvironment();
  const origin = manifest.target.origin, target = new URL(origin);
  requireThat(target.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(target.hostname) && target.origin === origin, 'Native test login requires a canonical local origin');
  const context = await browser.newContext({ locale: 'zh-TW', timezoneId: 'Asia/Taipei', viewport: viewports.desktop, serviceWorkers: 'block', acceptDownloads: false });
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
export async function failureScreenshot(page, route, path) {
  // Only capture a reviewed, synthetic-fixture component, never a login screen or HQ directory.
  if (!page || contextOrigins.get(page.context()) !== new URL(page.url()).origin || !route?.evidenceSelector || new URL(page.url()).pathname.includes('login')) return false;
  if (new URL(page.url()).pathname !== new URL(route.path, page.url()).pathname) return false;
  const scope = page.locator(route.evidenceSelector);
  if (await scope.count() !== 1 || !await scope.isVisible()) return false;
  await scope.screenshot({ path, animations: 'disabled', mask: [page.locator('input,textarea,[data-qa-private]')], maskColor: '#000' });
  return true;
}
