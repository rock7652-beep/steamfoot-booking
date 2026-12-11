'use client';
import { useState, useTransition } from 'react';
import { ReminderSettingRow } from '@/components/admin/reminder-settings-list';
export type MessengerConnectionStatus = { accountId: string; accountName: string; enabled: boolean; verified: boolean; revision: string } | null;
const button = 'inline-flex min-h-11 items-center rounded-lg border border-earth-300 px-4 text-sm disabled:opacity-50';

export function MessengerConnectionRow({ storeId, initial, ready }: { storeId: string; initial: MessengerConnectionStatus; ready: boolean }) {
  const [connection, setConnection] = useState(initial);
  const [pages, setPages] = useState<Array<{ id: string; name: string }> | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();
  const call = (action: string, pageId?: string) => startTransition(async () => {
    setError('');
    try {
      const response = await fetch('/api/store-channels/messenger', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ storeId, action, pageId, revision: connection?.revision }) });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      if (result.url) { window.location.assign(result.url); return; }
      if ('connection' in result) setConnection(result.connection);
      if (result.pages) setPages(result.pages);
      if (result.code) setCode(result.code);
      if (action === 'connect') { setPages(null); setCode(''); }
    } catch (failure) { setError(failure instanceof Error ? failure.message : '連線失敗，請重試'); }
  });
  return <ReminderSettingRow title="Facebook Messenger" description={connection ? `${connection.accountName}・${connection.enabled ? '已啟用' : connection.verified ? '測試通過・尚未啟用' : '已連接・待測試'}` : ready ? '尚未連接粉專' : 'Messenger 自助連接尚未開放'} action="設定" pending={pending} error={error}>
    <div className="flex min-w-0 flex-col gap-3">
      <p className="text-sm text-earth-600">由粉專管理者在 Facebook 官方頁面自行登入並選擇粉專。蒸管家不接收 Facebook 帳號密碼，請勿將帳密交給客服或代操作人員。</p>
      <p className="text-sm text-earth-500">授權後回到本頁選擇已授權粉專，再完成收發測試並開啟服務。授權本身不會直接啟用回覆。</p>
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={pending || !ready || connection?.enabled} onClick={() => call('authorize')}>授權 Facebook 粉專</button>
        <button className={button} disabled={pending} onClick={() => call('pages')}>選擇已授權粉專</button>
      </div>
      {pages && <div className="flex flex-col gap-2">{pages.length ? pages.map(page => <button className={`${button} break-words text-left`} key={page.id} disabled={pending || !ready} onClick={() => call('connect', page.id)}>{page.name}</button>) : <p role="status" className="text-sm">尚無可連接粉專，請先授權具有管理權限的粉專。</p>}</div>}
      {connection && <>
        <div className="flex flex-wrap gap-2">
          <button className={button} disabled={pending || !ready || connection.enabled} onClick={() => call('test')}>開始收發測試</button>
          <button className={button} disabled={pending} onClick={() => call('status')}>確認測試結果</button>
          <button className={button} disabled={pending || (!connection.enabled && (!ready || !connection.verified))} onClick={() => { if (!connection.enabled || window.confirm('停用後此粉專將停止由蒸管家回覆，確定停用嗎？')) call(connection.enabled ? 'disable' : 'enable'); }}>{connection.enabled ? '停用 Messenger' : '開啟 Messenger'}</button>
        </div>
        {code && <div className="min-w-0 space-y-2 text-sm"><p>十分鐘內，從你的 Messenger 傳送以下測試碼給粉專。收到測試成功回覆後，點「確認測試結果」。</p><p className="break-all select-all">{code}</p><a className={button} href={`https://m.me/${encodeURIComponent(connection.accountId)}`} target="_blank" rel="noopener noreferrer">開啟粉專 Messenger</a></div>}
        <p className="text-sm text-earth-500">測試只驗證 Messenger 收發，完整 AI 問答仍需完成整合驗收。</p>
      </>}
      <p className="text-sm text-earth-500">如需撤銷 Facebook 授權，請前往 Facebook 的商業整合設定移除蒸管家。移除整合可能影響同一 Facebook 帳號授權的其他粉專；「停用 Messenger」僅停止本店回覆，不會撤銷 Facebook 授權。</p>
      <a className={`${button} self-start`} href="https://www.facebook.com/settings?tab=business_tools" target="_blank" rel="noopener noreferrer">管理 Facebook 授權</a>
    </div>
  </ReminderSettingRow>;
}
