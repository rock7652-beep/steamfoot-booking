// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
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
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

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
  expect(host.textContent).toContain('已連接・待測試'); expect(button('開啟 Messenger').disabled).toBe(true);
});
it('shows empty and failure states, preserves the connection, and supports retry', async () => {
  await render(initial); respond({ error: '連線中斷，請重試' }, 503); await click('確認測試結果');
  expect(host.querySelector('[role=alert]')?.textContent).toBe('連線中斷，請重試'); expect(host.textContent).toContain('合成粉專');
  respond({ pages: [] }); await click('選擇已授權粉專'); expect(host.textContent).toContain('尚無可連接粉專'); expect(host.querySelector('[role=alert]')).toBeNull();
});
it('requires server verification before enabling and uses the returned revision for disable', async () => {
  await render(initial); respond({ connection: initial, code: 'STEAMFOOT-synthetic-code' }); await click('開始收發測試');
  expect(host.textContent).toContain('STEAMFOOT-synthetic-code'); expect(button('開啟 Messenger').disabled).toBe(true);
  respond({ connection: { ...initial, verified: true } }); await click('確認測試結果'); expect(button('開啟 Messenger').disabled).toBe(false);
  respond({ connection: { ...initial, verified: true, enabled: true, revision: 'r2' } }); await click('開啟 Messenger');
  expect(button('開始收發測試').disabled).toBe(true); expect(button('授權 Facebook 粉專').disabled).toBe(true);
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
  expect(button('開始收發測試').disabled).toBe(false);
});

it('keeps status and disable available while release gating blocks new tests and enable', async () => {
  await render({ ...initial, verified: true }, false);
  expect(button('開始收發測試').disabled).toBe(true); expect(button('開啟 Messenger').disabled).toBe(true);
  expect(button('確認測試結果').disabled).toBe(false);
  await act(async () => root.unmount()); root = createRoot(host);
  await render({ ...initial, enabled: true, verified: true }, false);
  expect(button('停用 Messenger').disabled).toBe(false);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  respond({ connection: initial }); await click('停用 Messenger');
  expect(JSON.parse(fetcher.mock.lastCall![1].body)).toMatchObject({ action: 'disable', revision: 'r1' });
});
