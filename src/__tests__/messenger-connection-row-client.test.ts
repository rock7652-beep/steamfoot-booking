// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push() {} }) }));
import { MessengerConnectionRow, type MessengerConnectionStatus } from '@/app/(dashboard)/dashboard/settings/ai-butler/messenger-connection-row';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
const fetcher = vi.fn();
const initial = { accountId: 'synthetic-page', accountName: '合成粉專', enabled: false, verified: false, revision: 'r1' };
const button = (name: string) => [...host.querySelectorAll('button')].find(b => b.textContent === name)!;
async function render(connection: MessengerConnectionStatus = null, ready = true) { await act(async () => root.render(createElement(MessengerConnectionRow, { storeId: 'store-a', initial: connection, ready }))); }
async function click(name: string) { await act(async () => button(name).click()); }
function respond(data: object, status = 200) { fetcher.mockResolvedValueOnce({ ok: status === 200, json: async () => data }); }
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); vi.clearAllMocks(); vi.stubGlobal('fetch', fetcher); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

it('keeps initial server markup stable across the hydration delay', () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
  const props = { storeId: 'a', initial: null, ready: true, initialMigration: { accountId: 'page-a', accountName: '原粉專', revision: 'r1', phase: 'VERIFIED', expiresAt: '2030-01-01T00:01:00Z' } };
  const before = renderToString(createElement(MessengerConnectionRow, props));
  vi.setSystemTime(new Date('2030-01-01T00:00:05Z'));
  expect(renderToString(createElement(MessengerConnectionRow, props))).toBe(before);
});

it('keeps authorization unavailable while release or configuration is unavailable', async () => {
  await render(null, false); expect(button('授權 Facebook 粉專').disabled).toBe(true); expect(host.textContent).toContain('Messenger 自助連接尚未開放');
  await click('授權 Facebook 粉專'); expect(fetcher).not.toHaveBeenCalled();
});
it('offers official self-authorization and revocation guidance without collecting login credentials', async () => {
  await render();
  expect(host.querySelector('input,form')).toBeNull();
  expect(host.textContent).toContain('蒸管家不接收 Facebook 帳號密碼');
  expect(host.textContent).toContain('停用 Messenger');
  const link = [...host.querySelectorAll('a')].find(a => a.textContent === '管理 Facebook 授權')!;
  expect(link.href).toBe('https://www.facebook.com/settings?tab=business_tools');
  expect(link.rel).toContain('noopener');
  expect(fetcher).not.toHaveBeenCalled();
});
it('shows only authorized page names and connects the selected page within the current store', async () => {
  await render(); respond({ pages: [{ id: 'synthetic-page', name: '合成粉專' }] }); await click('選擇已授權粉專');
  respond({ connection: initial }); await click('合成粉專');
  expect(JSON.parse(fetcher.mock.lastCall![1].body)).toEqual({ storeId: 'store-a', action: 'connect', pageId: 'synthetic-page' });
  expect(host.textContent).toContain('已連接・待測試'); expect(button('開啟 Messenger')).toBeUndefined();
});
it('shows empty and failure states, preserves the connection, and supports retry', async () => {
  await render(initial); respond({ error: '連線中斷，請重試' }, 503); await click('確認測試結果');
  expect(host.querySelector('[role=alert]')?.textContent).toBe('連線中斷，請重試'); expect(host.textContent).toContain('合成粉專');
  respond({ pages: [] }); await click('選擇已授權粉專'); expect(host.textContent).toContain('尚無可連接粉專'); expect(host.querySelector('[role=alert]')).toBeNull();
});
it('requires server verification before enabling and uses the returned revision for disable', async () => {
  await render(initial); respond({ connection: initial, code: 'STEAMFOOT-synthetic-code' }); await click('開始收發測試');
  expect(host.textContent).toContain('STEAMFOOT-synthetic-code'); expect(button('開啟 Messenger')).toBeUndefined();
  respond({ connection: { ...initial, verified: true } }); await click('確認測試結果'); expect(button('開啟 Messenger').disabled).toBe(false);
  respond({ connection: { ...initial, verified: true, enabled: true, revision: 'r2' } }); await click('開啟 Messenger');
  expect(button('開始收發測試')).toBeUndefined(); expect(button('授權 Facebook 粉專')).toBeUndefined();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false); await click('停用 Messenger'); expect(fetcher).toHaveBeenCalledTimes(3);
  confirm.mockReturnValue(true); respond({ connection: { ...initial, verified: true, revision: 'r3' } }); await click('停用 Messenger');
  expect(JSON.parse(fetcher.mock.lastCall![1].body)).toMatchObject({ storeId: 'store-a', action: 'disable', revision: 'r2' }); expect(button('開啟 Messenger').disabled).toBe(false);
});
it('locks duplicate actions while an operation is pending', async () => {
  await render(initial); let release!: (value: object) => void;
  fetcher.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  await click('開始收發測試'); expect([...host.querySelectorAll('button')].every(b => b.disabled)).toBe(true);
  await click('開始收發測試'); expect(fetcher).toHaveBeenCalledOnce();
  await act(async () => release({ ok: true, json: async () => ({ connection: initial, code: 'STEAMFOOT-synthetic' }) }));
  expect(button('重新產生測試碼').disabled).toBe(false);
});

it('keeps status and disable available while release gating blocks new tests and enable', async () => {
  await render({ ...initial, verified: true }, false);
  expect(button('開始收發測試')).toBeUndefined(); expect(button('開啟 Messenger').disabled).toBe(true);
  expect(button('確認測試結果').disabled).toBe(false);
  await act(async () => root.unmount()); root = createRoot(host);
  await render({ ...initial, enabled: true, verified: true }, false);
  expect(button('停用 Messenger').disabled).toBe(false);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  respond({ connection: initial }); await click('停用 Messenger');
  expect(JSON.parse(fetcher.mock.lastCall![1].body)).toMatchObject({ action: 'disable', revision: 'r1' });
});

it('keeps a legacy Page live while explicitly verifying and applying its new authorization', async () => {
  await render(); respond({ pages: [{ id: 'synthetic-page', name: '原粉專' }] }); await click('選擇已授權粉專');
  respond({ error: '現有服務仍維持運作', code: 'LEGACY_MESSENGER_MIGRATION_REQUIRED' }, 409); await click('原粉專');
  expect(host.textContent).toContain('現有 Messenger 仍持續服務'); expect(button('驗證現有粉專授權').disabled).toBe(false);
  const migration = { accountId: 'synthetic-page', accountName: '原粉專', revision: 'proof-r1', phase: 'READY', expiresAt: '2099-12-11T11:40:00Z' };
  respond({ code: 'STEAMFOOT-MIGRATE-synthetic', migration }); await click('驗證現有粉專授權');
  const writeText = vi.fn(async () => {}); vi.stubGlobal('navigator', { clipboard: { writeText } });
  await click('複製測試碼'); expect(writeText).toHaveBeenCalledWith('STEAMFOOT-MIGRATE-synthetic');
  expect(button('已複製測試碼')).toBeDefined();
  expect(host.textContent).toContain('原連線持續服務'); expect(button('套用已驗證授權').disabled).toBe(true);
  respond({ connection: null, migration: { ...migration, phase: 'VERIFIED' } }); await click('確認驗證結果');
  expect(button('套用已驗證授權').disabled).toBe(false);
  respond({ connection: { ...initial, enabled: true, verified: true }, migration: null }); await click('套用已驗證授權');
  expect(JSON.parse(fetcher.mock.lastCall![1].body)).toMatchObject({ action: 'complete-migration', revision: 'proof-r1' });
  expect(host.textContent).toContain('已啟用'); expect(host.textContent).not.toContain('STEAMFOOT-MIGRATE-synthetic');
});

it('expires the visible proof without extending it, hides the code and prevents apply while allowing cancel', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
  await render();
  respond({ pages: [{ id: 'synthetic-page', name: '原粉專' }] }); await click('選擇已授權粉專');
  respond({ error: '原服務保持', code: 'LEGACY_MESSENGER_MIGRATION_REQUIRED' }, 409); await click('原粉專');
  const migration = { accountId: 'synthetic-page', accountName: '原粉專', revision: 'proof-r1', phase: 'READY', expiresAt: '2030-01-01T00:00:02Z' };
  respond({ migration, code: 'STEAMFOOT-MIGRATE-expiring' }); await click('驗證現有粉專授權');
  expect(host.textContent).toContain('08:00:02'); expect(host.textContent).toContain('STEAMFOOT-MIGRATE-expiring');
  await act(async () => vi.advanceTimersByTime(3000));
  expect(host.textContent).toContain('驗證已逾時'); expect(host.textContent).not.toContain('STEAMFOOT-MIGRATE-expiring');
  expect(button('套用已驗證授權').disabled).toBe(true); expect(button('取消驗證').disabled).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(3);
  respond({ connection: null, migration: null }); await click('取消驗證');
  expect(JSON.parse(fetcher.mock.lastCall![1].body)).toMatchObject({ action: 'cancel-migration', revision: 'proof-r1' });
  expect(host.textContent).not.toContain('驗證已逾時');
});

it('does not allow applying an expired verified proof restored from server data', async () => {
  const migration = { accountId: 'synthetic-page', accountName: '原粉專', revision: 'proof-r1', phase: 'VERIFIED', expiresAt: '2000-01-01T00:00:00Z' };
  await act(async () => root.render(createElement(MessengerConnectionRow, { storeId: 'store-a', initial: null, ready: true, initialMigration: migration })));
  expect(host.textContent).toContain('驗證已逾時'); expect(button('套用已驗證授權').disabled).toBe(true);
  expect(button('取消驗證').disabled).toBe(false); expect(fetcher).not.toHaveBeenCalled();
});
it('cancels verification through its own operation rather than disabling the existing service', async () => {
  const migration = { accountId: 'synthetic-page', accountName: '原粉專', revision: 'proof-r1', phase: 'READY', expiresAt: '2099-12-11T11:40:00Z' };
  await act(async () => root.render(createElement(MessengerConnectionRow, { storeId: 'store-a', initial: null, ready: false, initialMigration: migration })));
  expect(button('套用已驗證授權').disabled).toBe(true); expect(button('取消驗證').disabled).toBe(false);
  expect(host.textContent).toContain('測試碼只顯示一次');
  respond({ connection: null, migration: null }); await click('取消驗證');
  expect(JSON.parse(fetcher.mock.lastCall![1].body)).toMatchObject({ action: 'cancel-migration', revision: 'proof-r1' });
  expect(host.textContent).not.toContain('原粉專');
});
it('restores a verified pending proof after reload and blocks apply when release is closed', async () => {
  const migration = { accountId: 'synthetic-page', accountName: '原粉專', revision: 'proof-r1', phase: 'VERIFIED', expiresAt: '2099-12-11T11:40:00Z' };
  await act(async () => root.render(createElement(MessengerConnectionRow, { storeId: 'store-a', initial: null, ready: false, initialMigration: migration })));
  expect(host.textContent).toContain('收發驗證通過，尚未套用新授權');
  expect(button('套用已驗證授權').disabled).toBe(true); expect(button('取消驗證').disabled).toBe(false);
  expect(fetcher).not.toHaveBeenCalled();
});

it('opens the section and lists pages once after authorization', async () => {
  history.replaceState({}, '', '?messenger=authorized');
  respond({ pages: [{ id: 'synthetic-page', name: '合成粉專' }] });
  await render();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(host.querySelector('details')?.open).toBe(true);
  expect(button('合成粉專')).toBeTruthy();
  expect(location.search).toBe('');
});

it('only turns AI on after an explicit switch and reflects the saved response', async () => {
  const connection = { ...initial, enabled: true, verified: true };
  await act(async () => root.render(createElement(MessengerConnectionRow, { storeId: 'store-a', initial: connection, ready: true, publicReady: true })));
  expect(fetcher).not.toHaveBeenCalled();
  respond({ connection: { ...connection, aiEnabled: true, revision: 'r2' } });
  await click('AI 客服・已關閉');
  expect(JSON.parse(fetcher.mock.lastCall![1].body)).toEqual({ storeId: 'store-a', action: 'ai-on', revision: 'r1' });
  expect(host.querySelector('[role=switch]')?.getAttribute('aria-checked')).toBe('true');
});
