// HTTP contract fixture for runner mechanics only; this is not a product login provider or business acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { nativeLogin, rwd, permissions, nativeTeacherReport, featureState, lifecycleReadback, failureScreenshot } from './browser.mjs';
import { Blocked } from './core.mjs';

test('Chromium: contexts, native-form contracts, RWD computed styles, permission denial and masked failure artifact', async t => {
  let rejectProvider = false;
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/api/auth/session') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ user: req.headers.cookie?.includes('contract-session=1') ? { id: 'qa-member', role: 'CUSTOMER', storeId: 'qa-store', customerId: 'qa-customer' } : null })); return;
    }
    if (path === '/api/auth/csrf') {
      res.setHeader('content-type', 'application/json'); res.setHeader('set-cookie', 'contract-csrf=1; HttpOnly; SameSite=Strict; Path=/');
      res.end(JSON.stringify({ csrfToken: 'contract-csrf-token' })); return;
    }
    if (path === '/api/auth/callback/customer-phone' && req.method === 'POST') {
      let body = ''; req.on('data', chunk => body += chunk); req.on('end', () => {
        const form = new URLSearchParams(body);
        if (rejectProvider || !req.headers.cookie?.includes('contract-csrf=1') || form.get('csrfToken') !== 'contract-csrf-token' || form.get('phone') !== '0900000000' || form.get('storeId') !== 'qa-store') { res.statusCode = 403; res.end('denied'); return; }
        res.setHeader('set-cookie', 'contract-session=1; HttpOnly; SameSite=Strict; Path=/'); res.statusCode = 302; res.setHeader('location', '/home'); res.end();
      }); return;
    }
    if (path === '/submit' && req.method === 'POST') {
      res.setHeader('set-cookie', 'contract-session=1; HttpOnly; SameSite=Strict; Path=/');
      res.end('ok'); return;
    }
    const doc = html => { res.setHeader('content-type', 'text/html'); res.end(`<meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{margin:0;font:16px sans-serif}button{min-width:44px;min-height:44px;font-size:16px}#fixture{max-width:100%;box-sizing:border-box;padding:8px}#status{background:rgb(255,251,235)}</style>${html}`); };
    const submit = `document.querySelector('form').onsubmit=async e=>{e.preventDefault();await fetch('/submit',{method:'POST'});location.href='/home'}`;
    if (path === '/hq/login') return doc(`<form><input name="email"><input name="password" type="password"><button>登入</button></form><script>${submit}</script>`);
    if (path === '/phone-login') return doc(`<form><input type="tel"><button type="button" id="next">下一步</button><span id="step"></span></form><script>document.querySelector('#next').onclick=()=>{document.querySelector('#step').innerHTML='<input type="password" name="password"><button>登入</button>';document.querySelector('#next').remove();${submit}}</script>`);
    if (path.startsWith('/deny')) { res.statusCode = 403; return doc('<p id="denied">無權限</p>'); }
    if (path === '/feature-hidden') return doc('<p id="feature-state">HIDDEN</p>');
    if (path === '/feature-locked') return doc('<p id="feature-state">LOCKED</p><button id="entry" disabled>功能</button>');
    if (path === '/feature-enabled') return doc('<p id="feature-state">ENABLED</p><button id="entry">功能</button>');
    if (path === '/teacher') return doc('<div id="salary"><b id="payable">NT$ 6,000</b><b id="paid">NT$ 3,000</b><b id="split">NT$ 6,000</b></div>');
    if (path.startsWith('/state-')) return doc(`<p id="state">${path.slice(7)}</p>`);
    doc('<section id="fixture"><input id="draft" value="保留中的草稿"><button id="status">已排補</button><ol><li data-lesson-slot>11/06 已排補</li></ol></section>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true, executablePath: process.env.QA_CHROMIUM_PATH || '/usr/bin/chromium', args: ['--disable-dev-shm-usage'] });
  const out = mkdtempSync(join(tmpdir(), 'qa-browser-contract-'));
  const contexts = [];
  try {
    const i = { userId: 'qa-member', role: 'CUSTOMER', storeId: 'qa-store', customerId: 'qa-customer', login: { kind: 'email', path: '/hq/login', identifierEnv: 'QA_EMAIL', passwordEnv: 'QA_PASSWORD' } };
    const env = { QA_EMAIL: 'qa@example.invalid', QA_PASSWORD: 'private-test-input' };
    const m = { target: { origin }, routes: { sports: { CUSTOMER: { path: '/grid', readySelector: '#fixture', evidenceSelector: '#fixture', primaryAction: '#status', grid: { selector: '#fixture ol', total: 1, styles: [{ selector: '[data-lesson-slot]', property: 'fontSize', value: '16px' }] } } } } };
    const active = await nativeLogin(browser, m, i, env); contexts.push(active.context);
    await t.test('only authenticated native form creates the role context', async () => {
      const other = await browser.newContext(); contexts.push(other);
      const p = await other.newPage(); await p.goto(origin + '/home');
      assert.equal(await p.evaluate(() => fetch('/api/auth/session').then(r => r.json()).then(s => s.user)), null);
      const phone = await nativeLogin(browser, m, { ...i, login: { ...i.login, kind: 'phone', path: '/phone-login' } }, env); contexts.push(phone.context);
    });
    await t.test('role mismatch is blocked', async () => {
      await assert.rejects(nativeLogin(browser, m, { ...i, role: 'OWNER' }, env), Blocked);
    });
    await t.test('explicit native phone provider requires CSRF and an exact authenticated session', async () => {
      const providerIdentity = { ...i, login: { ...i.login, kind: 'phone-provider' } };
      const provider = await nativeLogin(browser, m, providerIdentity, { ...env, QA_EMAIL: '0900000000' }); contexts.push(provider.context);
      rejectProvider = true;
      try { await assert.rejects(nativeLogin(browser, m, providerIdentity, { ...env, QA_EMAIL: '0900000000' }), Blocked); }
      finally { rejectProvider = false; }
    });
    await t.test('five viewport sizes preserve draft and check rendered style', async () => {
      for (const viewport of ['desktop', 'ipadLandscape', 'ipadPortrait', 'mobile', 'narrowMobile']) await rwd(active.page, m, { module: 'sports', role: 'CUSTOMER', viewport }, i);
      assert.equal(await active.page.locator('#draft').inputValue(), '保留中的草稿');
    });
    await t.test('wrong computed color fails even when text is correct', async () => {
      m.routes.sports.CUSTOMER.grid.styles = [{ selector: '[data-lesson-slot]', property: 'backgroundColor', value: 'rgb(255, 251, 235)' }];
      await assert.rejects(rwd(active.page, m, { module: 'sports', role: 'CUSTOMER', viewport: 'mobile' }, i), assert.AssertionError);
      assert.equal(await failureScreenshot(active.page, m.routes.sports.CUSTOMER, join(out, 'failure.png')), true);
      assert.equal(existsSync(join(out, 'failure.png')), true);
    });
    await t.test('both tenancy denial scopes checked through real HTTP responses', async () => {
      m.permissions = { sports: { CUSTOMER: ['cross-store', 'cross-member'].map(scope => ({ scope, path: '/deny-' + scope, deniedSelector: '#denied', protectedSelector: '#fixture' })) } };
      await permissions(active.page, m, { module: 'sports', role: 'CUSTOMER' }, i);
    });
    await t.test('nonzero native payable and split required; zero payments alone cannot pass', async () => {
      m.teacherReports = { sports: { path: '/teacher', readySelector: '#salary', payable: { selector: '#payable', amount: 6000 }, paid: { selector: '#paid', amount: 3000 }, splits: [{ selector: '#split', amount: 6000 }] } };
      assert.equal(await nativeTeacherReport(active.page, m, { module: 'sports' }, i), true);
      m.teacherReports.sports.payable.amount = 0;
      await assert.rejects(nativeTeacherReport(active.page, m, { module: 'sports' }, i), Blocked);
    });
    await t.test('HQ three states use existing prepared fixtures without updates', async () => {
      m.features = { sports: Object.fromEntries(['HIDDEN', 'LOCKED', 'ENABLED'].map(state => [state, { path: '/feature-' + state.toLowerCase(), entrySelector: '#entry', stateSelector: '#feature-state', directPath: state === 'ENABLED' ? '/home' : '/deny', directSelector: state === 'ENABLED' ? '#fixture' : '#denied' }])) };
      for (const state of ['HIDDEN', 'LOCKED', 'ENABLED']) await featureState(active.page, m, { module: 'sports', state }, i);
    });
    await t.test('seeded lifecycle readback does not issue a new transaction', async () => {
      m.lifecycle = { sports: { views: ['ORIGINAL', 'SCHEDULED', 'COMPLETED', 'CANCELLED'].map(state => ({ state, path: '/state-' + state, readySelector: '#state', expectedText: state })) } };
      await lifecycleReadback(active.page, m, { module: 'sports' }, i);
    });
    await t.test('login screenshots are never produced and external traffic is blocked', async () => {
      await active.page.goto(origin + '/hq/login');
      assert.equal(await failureScreenshot(active.page, m.routes.sports.CUSTOMER, join(out, 'login.png')), false);
      assert.equal(existsSync(join(out, 'login.png')), false);
      assert.equal(await active.page.evaluate(() => fetch('https://example.invalid/private').then(() => 'sent').catch(() => 'blocked')), 'blocked');
    });
  } finally {
    await Promise.allSettled(contexts.map(c => c.close()));
    await browser.close();
    await new Promise(resolve => server.close(resolve));
    rmSync(out, { recursive: true, force: true });
  }
});
