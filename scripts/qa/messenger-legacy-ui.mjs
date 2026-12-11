// Real component/CSS, disposable browser and synthetic HTTP only. No app login or provider calls.
import { build } from 'esbuild';
import { compile } from '@tailwindcss/node';
import { chromium, expect } from 'playwright/test';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';

const root = process.cwd();
const scratch = await mkdtemp(join(tmpdir(), 'messenger-legacy-ui-'));
const sources = ['src/app/(dashboard)/dashboard/settings/ai-butler/messenger-connection-row.tsx', 'src/components/admin/reminder-settings-list.tsx', 'src/components/admin/reminder-settings-list.module.css', 'src/app/globals.css', 'scripts/qa/messenger-legacy-ui.mjs'];
const longName = '暖暖授權驗證合成粉專名稱'.repeat(20);
const code = 'STEAMFOOT-MIGRATE-' + 'a'.repeat(24);
const migration = { accountId: 'synthetic-page', accountName: longName, revision: 'synthetic-proof-revision', phase: 'READY', expiresAt: new Date(Date.now() + 600_000).toISOString() };
let browser, server;
try {
  const sourceText = (await Promise.all(sources.slice(0, 4).map(p => readFile(p, 'utf8')))).join('\n');
  const candidates = [...new Set(sourceText.match(/[a-zA-Z0-9_@!:[\]./%-]+/g))];
  const tw = await compile(await readFile('src/app/globals.css', 'utf8'), { base: resolve('src/app'), onDependency() {} });
  const entry = `import React from 'react'; import {createRoot} from 'react-dom/client';
import {MessengerConnectionRow} from ${JSON.stringify(resolve(sources[0]))};
import {ReminderSettingsList} from ${JSON.stringify(resolve(sources[1]))};
const mode=new URLSearchParams(location.search).get('mode');
const migration=${JSON.stringify(migration)};
const initialMigration=mode==='restored'?{...migration,phase:'VERIFIED'}:mode==='expired'?{...migration,phase:'VERIFIED',expiresAt:'2000-01-01T00:00:00Z'}:null;
createRoot(document.getElementById('root')).render(<main data-dashboard-content style={{width:'100%',maxWidth:900,margin:'auto',padding:16}}><ReminderSettingsList><MessengerConnectionRow storeId="synthetic-store" initial={null} ready={mode!=='restored'} initialMigration={initialMigration}/></ReminderSettingsList></main>);`;
  await build({ stdin: { contents: entry, resolveDir: root, loader: 'tsx' }, bundle: true, format: 'iife', jsx: 'automatic', minify: true, define: { 'process.env.NODE_ENV': '"production"' }, outfile: join(scratch, 'app.js'), tsconfig: resolve('tsconfig.json'), plugins: [{ name: 'synthetic-navigation', setup(b) {
    b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'stub' }));
    b.onResolve({ filter: /^@\/components\/dashboard-link$/ }, () => ({ path: 'dashboard', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({ contents: path === 'navigation' ? 'export const useRouter=()=>({push(){}});' : 'export const resolveDashboardHref=(href)=>href;', loader: 'js' }));
  } }] });
  await writeFile(join(scratch, 'style.css'), tw.build(candidates) + '\n' + await readFile(join(scratch, 'app.css'), 'utf8'));
  server = createServer(async (req, res) => {
    if (req.url === '/app.js' || req.url === '/style.css') { res.setHeader('content-type', req.url.endsWith('.js') ? 'text/javascript' : 'text/css'); res.end(await readFile(join(scratch, req.url.slice(1)))); return; }
    res.setHeader('content-type', 'text/html'); res.end('<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body><div id="root"></div><script src="/app.js"></script></body></html>');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  const page = await context.newPage();
  const errors = [], outside = [], actions = [], layouts = [];
  let current = null;
  page.on('pageerror', e => errors.push(e.message));
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) { outside.push(url.origin); await route.abort(); return; }
    if (url.pathname !== '/api/store-channels/messenger') { await route.continue(); return; }
    const body = route.request().postDataJSON(); actions.push(body.action);
    let status = 200, result;
    if (body.action === 'pages') result = { pages: [{ id: migration.accountId, name: longName }] };
    else if (body.action === 'connect') { status = 409; result = { error: '現有服務仍持續運作', code: 'LEGACY_MESSENGER_MIGRATION_REQUIRED' }; }
    else if (body.action === 'prepare-migration') { current = { ...migration }; result = { migration: current, code }; }
    else if (body.action === 'status') { current = { ...migration, phase: 'VERIFIED' }; result = { migration: current, connection: null }; }
    else if (body.action === 'cancel-migration') { current = null; result = { migration: null, connection: null }; }
    else if (body.action === 'complete-migration' && current?.phase === 'VERIFIED' && body.revision === migration.revision) result = { migration: null, connection: { accountId: migration.accountId, accountName: longName, revision: 'new-connection', enabled: true, verified: true } };
    else { status = 400; result = { error: 'Unexpected synthetic request' }; }
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(result) });
  });
  async function layout(state) {
    const value = await page.evaluate(() => {
      const group = document.querySelector('details[aria-label="Facebook Messenger"]');
      return { width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, expanded: group.open, controls: [...group.querySelectorAll('button,a')].filter(el => el.getBoundingClientRect().height > 0).map(el => { const r = el.getBoundingClientRect(); return { text: el.textContent, height: r.height, left: r.left, right: r.right }; }) };
    });
    if (value.documentWidth !== value.clientWidth || value.controls.some(r => r.height < 44 || r.left < 0 || r.right > value.width)) throw Error('Layout or touch failure: ' + JSON.stringify(value));
    layouts.push({ state, ...value });
  }
  for (const [width, height] of [[1366,900],[1920,1080],[1024,768],[768,1024],[820,900],[390,844],[360,800]]) {
    await page.setViewportSize({ width, height }); await page.goto(origin); await page.locator('summary').click();
    await page.getByRole('button', { name: '選擇已授權粉專', exact: true }).click();
    await page.getByRole('button', { name: longName, exact: true }).click();
    await page.getByRole('button', { name: '驗證現有粉專授權', exact: true }).click();
    await expect(page.getByText(code, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '套用已驗證授權', exact: true })).toBeDisabled();
    await layout('READY');
    await page.getByRole('button', { name: '複製測試碼', exact: true }).click();
    await expect(page.getByRole('button', { name: '已複製測試碼', exact: true })).toBeVisible();
    await page.locator('summary').click(); await page.locator('summary').click(); await expect(page.getByText(code, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '確認驗證結果', exact: true }).click();
    await expect(page.getByRole('button', { name: '套用已驗證授權', exact: true })).toBeEnabled();
    await layout('VERIFIED');
    await page.getByRole('button', { name: '取消驗證', exact: true }).click(); await expect(page.getByRole('button', { name: '取消驗證', exact: true })).toHaveCount(0);
    await page.goto(origin + '/?mode=restored'); await page.locator('summary').click();
    await expect(page.getByRole('button', { name: '套用已驗證授權', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: '取消驗證', exact: true })).toBeEnabled(); await layout('RESTORED_RELEASE_OFF');
    await page.goto(origin + '/?mode=expired'); await page.locator('summary').click();
    await expect(page.getByText('驗證已逾時，原連線持續服務。請取消驗證後重新授權。', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '套用已驗證授權', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: '取消驗證', exact: true })).toBeEnabled(); await layout('EXPIRED');
  }
  await page.goto(origin); await page.locator('summary').click();
  await page.getByRole('button', { name: '選擇已授權粉專', exact: true }).click(); await page.getByRole('button', { name: longName, exact: true }).click();
  await page.getByRole('button', { name: '驗證現有粉專授權', exact: true }).click(); await page.setViewportSize({ width:1024,height:768 });
  await expect(page.getByText(code, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '確認驗證結果', exact: true }).click(); await page.getByRole('button', { name: '套用已驗證授權', exact: true }).click();
  await expect(page.getByRole('button', { name: '停用 Messenger', exact: true })).toBeVisible();
  if (actions.includes('disable') || outside.length || errors.length) throw Error('Synthetic isolation failure: ' + JSON.stringify({ actions, outside, errors }));
  const hashes = Object.fromEntries(await Promise.all(sources.map(async p => [p, createHash('sha256').update(await readFile(p)).digest('hex')])));
  console.info('MESSENGER_LEGACY_UI_SUMMARY=' + JSON.stringify({ level:'actual-component-and-css; synthetic-api; isolated-Chromium', realMeta:false, realDevice:false, providerRequests:0, layouts, cases:layouts.length + 2, result:'PASS', hashes }));
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(r => server.close(r));
  await rm(scratch, { recursive:true,force:true });
}
