'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import { ReminderSettingRow } from '@/components/admin/reminder-settings-list';
export type MessengerConnectionStatus = { accountId: string; accountName: string; aiEnabled?: boolean; enabled: boolean; verified: boolean; revision: string } | null;
export type LegacyMigrationStatus = { accountId: string; accountName: string; revision: string; phase: string; expiresAt: string } | null;
const button = 'inline-flex min-h-11 max-w-full justify-center items-center rounded-lg border border-earth-300 px-4 text-sm disabled:opacity-50';

export function MessengerConnectionRow({ storeId, initial, ready, initialMigration = null, publicReady = false, pilot = false, masterEnabled = true }: { publicReady?: boolean; pilot?: boolean; masterEnabled?: boolean; storeId: string; initial: MessengerConnectionStatus; ready: boolean; initialMigration?: LegacyMigrationStatus }) {
  const [connection, setConnection] = useState(initial);
  const [legacyPage, setLegacyPage] = useState<string | null>(null);
  const [migration, setMigration] = useState<LegacyMigrationStatus>(initialMigration);
  const [pages, setPages] = useState<Array<{ id: string; name: string }> | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  // Keep server markup deterministic; start the live clock after hydration.
  const [now, setNow] = useState(0);
  const [copiedCode, setCopiedCode] = useState('');
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    if (!migration) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(() => {
      tick();
      const until = Date.parse(migration.expiresAt);
      if (!Number.isFinite(until) || Date.now() >= until) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [migration]);
  const deadline = migration ? Date.parse(migration.expiresAt) : 0;
  const expired = Boolean(migration && (!Number.isFinite(deadline) || (now > 0 && deadline <= now)));
  const secondsLeft = Math.max(0, Math.ceil((deadline - now) / 1000));
  const deadlineLabel = migration && Number.isFinite(deadline) ? new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(deadline)) : '';
  const call = (action: string, pageId?: string) => startTransition(async () => {
    setError('');
    try {
      const response = await fetch('/api/store-channels/messenger', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ storeId, action, pageId, revision: migration?.revision ?? connection?.revision }) });
      const result = await response.json();
      if (!response.ok) {
        if (result.code === 'LEGACY_MESSENGER_MIGRATION_REQUIRED' && pageId) { setLegacyPage(pageId); setPages(null); return; }
        throw Error(result.error);
      }
      if (result.url) { window.location.assign(result.url); return; }
      if ('migration' in result) setMigration(result.migration);
      if (action === 'complete-migration' || action === 'cancel-migration') { setLegacyPage(null); setCode(''); setPages(null); }
      if (action === 'prepare-migration') setPages(null);
      if ('connection' in result) {
        setConnection(result.connection);
        if (result.connection?.verified) setCode('');
        if (action === 'status' && result.connection && !result.connection.verified) setError('尚未收到驗證結果，請確認已傳送測試碼後再試。');
      }
      if (result.pages) setPages(result.pages);
      if (result.code) { setCode(result.code); setCopiedCode(''); }
      if (action === 'connect') { setPages(null); setCode(''); }
    } catch (failure) { setError(failure instanceof Error ? failure.message : '連線失敗，請重試'); }
  });
  const panel = useRef<HTMLDivElement>(null);
  const handled = useRef(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get('messenger');
    if (handled.current || !outcome) return;
    handled.current = true;
    const row = panel.current?.closest('details');
    if (row) {
      row.open = true;
      row.scrollIntoView?.({ block: 'center' });
    }
    url.searchParams.delete('messenger');
    window.history.replaceState(window.history.state, '', url.toString());
    if (outcome === 'authorized' && ready) call('pages');
    else setError('授權未完成。請在同一個瀏覽器登入原門市帳號，再次授權。');
    // Only consume a return from Facebook once, never on state changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const aiActive = connection?.aiEnabled && publicReady && masterEnabled;
  const summary = migration ? migration.accountName + '・驗證新授權' : connection
    ? connection.accountName + '・' + (connection.enabled
      ? aiActive ? '已啟用・AI 客服開啟' : pilot ? '已啟用・限測試帳號' : '已啟用・AI 未對外回覆'
      : connection.verified ? '測試通過・尚未啟用' : '已連接・待測試')
    : ready ? pages ? '請選擇粉專' : '尚未連接粉專' : 'Messenger 自助連接尚未開放';
  return <ReminderSettingRow title="Facebook Messenger" description={<span className="break-all">{summary}</span>} action={connection || migration ? '設定' : '連接粉專'} pending={pending} error={error}>
    <div ref={panel} className="flex min-w-0 flex-col gap-3">
      {!connection && !migration && !legacyPage && <>
        <p className="text-sm text-earth-600">{pages ? '請選擇本店管理的粉專。' : '請用有粉專管理權限的帳號登入 Facebook。蒸管家不接收 Facebook 帳號密碼。'}</p>
        <div className="flex flex-wrap gap-2">
          <button className={button} disabled={pending || !ready} onClick={() => call('authorize')}>{pages ? '重新授權' : '授權 Facebook 粉專'}</button>
          {ready && !pages && <details><summary className="cursor-pointer py-3 text-sm">已完成授權？</summary>
          <button className={button} disabled={pending} onClick={() => call('pages')}>選擇已授權粉專</button></details>}
        </div>
      </>}
      {pages && <div className="flex flex-col gap-2">{pages.length ? pages.map(page => <button className={`${button} break-words text-left`} key={page.id} disabled={pending || !ready} onClick={() => call('connect', page.id)}>{page.name}</button>) : <p role="status" className="text-sm">尚無可連接粉專，請先授權具有管理權限的粉專。</p>}</div>}
      {legacyPage && !migration && <div className="space-y-2 text-sm"><p>現有 Messenger 仍持續服務。先驗證新授權，驗證期間不切換連線或更改訂閱。</p><button className={button} disabled={pending || !ready} onClick={() => call('prepare-migration', legacyPage)}>驗證現有粉專授權</button></div>}
      {migration && <div className="min-w-0 space-y-2 text-sm">
        <p className="break-words">{migration.accountName}・原連線持續服務</p>
        {!expired && <p>{!code && migration.phase === 'READY' ? '測試碼只顯示一次。若已遺失，請取消驗證後重新授權；原服務保持原狀。' : '請從你的 Messenger 傳送測試碼給粉專。只會回覆一次驗證訊息，不會啟動 AI 測試對話。'}</p>}
        {!expired && <p className="break-words">有效至 {deadlineLabel}（台灣時間）{now > 0 && <>・剩餘 {Math.floor(secondsLeft / 60)} 分 {secondsLeft % 60} 秒</>}</p>}
        {code && !expired && migration.phase === 'READY' && <>
          <p className="break-all select-all">{code}</p>
          <button className={`${button} self-start`} disabled={pending} onClick={async () => {
            try { await navigator.clipboard.writeText(code); setCopiedCode(code); }
            catch { setError('無法自動複製，請選取測試碼複製。'); }
          }}>{copiedCode === code ? '已複製測試碼' : '複製測試碼'}</button>
        </>}
        <p role="status">{expired ? '驗證已逾時，原連線持續服務。請取消驗證後重新授權。' : migration.phase === 'VERIFIED' ? '收發驗證通過，尚未套用新授權' : migration.phase === 'FAILED' ? '驗證未成功，原服務保持原狀，請取消後重新授權' : '等待收發驗證；原服務保持原狀'}</p>
        <div className="flex flex-wrap gap-2">
          {!expired && <a className={button} href={`https://m.me/${encodeURIComponent(migration.accountId)}`} target="_blank" rel="noopener noreferrer">開啟粉專 Messenger</a>}
          <button className={button} disabled={pending} onClick={() => call('status')}>確認驗證結果</button>
          <button className={button} disabled={pending || !ready || !now || expired || migration.phase !== 'VERIFIED'} onClick={() => call('complete-migration')}>套用已驗證授權</button>
          <button className={button} disabled={pending} onClick={() => call('cancel-migration')}>取消驗證</button>
        </div>
        <p className="text-earth-500">套用前會再次核對粉專與訂閱。未完成、逾時或取消時，保留原連線。套用成功後才由新版管理授權。</p>
      </div>}
      {connection && <>
        {connection.enabled && <>
          {publicReady && ready ? <>
            <button type="button" role="switch" aria-checked={Boolean(connection.aiEnabled)} disabled={pending || (!masterEnabled && !connection.aiEnabled)}
              className={button + ' self-start aria-checked:bg-earth-700 aria-checked:text-white'}
              onClick={() => call(connection.aiEnabled ? 'ai-off' : 'ai-on')}>
              AI 客服・{connection.aiEnabled ? '開啟中' : '已關閉'}
            </button>
            <p className="text-sm">{masterEnabled ? pilot ? '審查期間僅回覆指定測試帳號。' : '開啟後，AI 會依本店服務時間回覆 Messenger 顧客。' : 'AI 數位管家總開關已關閉，目前暫停回覆。'}</p>
          </> : <p className="text-sm">{pilot ? '目前僅供指定帳號測試。' : '已連接粉專，尚未開放 AI 對外回覆。'}</p>}
        </>}
        {!connection.enabled && !connection.verified && !code && <p className="text-sm">先測試粉專能否收到及回覆訊息。</p>}
        {code && <div className="min-w-0 space-y-2 text-sm">
          <p>請在 10 分鐘內用個人 Messenger 傳送測試碼給粉專，再回來確認結果。</p>
          <p className="break-all select-all">{code}</p>
          <div className="flex flex-wrap gap-2">
            <button className={button} disabled={pending} onClick={async () => {
              try { await navigator.clipboard.writeText(code); setCopiedCode(code); }
              catch { setError('請長按測試碼複製。'); }
            }}>{copiedCode === code ? '已複製測試碼' : '複製測試碼'}</button>
            <a className={button} href={`https://m.me/${encodeURIComponent(connection.accountId)}`} target="_blank" rel="noopener noreferrer">開啟粉專 Messenger</a>
          </div>
        </div>}
        <div className="flex flex-wrap gap-2">
          {!connection.enabled && !connection.verified && <button className={button} disabled={pending || !ready} onClick={() => call('test')}>{code ? '重新產生測試碼' : '開始收發測試'}</button>}
          {!connection.enabled && <button className={button} disabled={pending} onClick={() => call('status')}>確認測試結果</button>}
          {!connection.enabled && connection.verified && <button className={button} disabled={pending || !ready} onClick={() => call('enable')}>開啟 Messenger</button>}
        </div>
      </>}
      <details><summary className="cursor-pointer py-3 text-sm text-earth-600">管理連線</summary>
        {connection?.enabled && <button className={button} disabled={pending} onClick={() => { if (window.confirm('停用後此粉專將停止由蒸管家回覆，確定停用嗎？')) call('disable'); }}>停用 Messenger</button>}
        {connection && !connection.enabled && ready && <button className={button} disabled={pending} onClick={() => call('pages')}>選擇已授權粉專</button>}
        {connection && !connection.enabled && ready && <button className={button} disabled={pending} onClick={() => call('authorize')}>重新授權</button>}

      <p className="text-sm text-earth-500">如需撤銷 Facebook 授權，請前往 Facebook 的商業整合設定移除蒸管家。移除整合可能影響同一 Facebook 帳號授權的其他粉專；「停用 Messenger」僅停止本店回覆，不會撤銷 Facebook 授權。</p>
      <a className={`${button} self-start`} href="https://www.facebook.com/settings?tab=business_tools" target="_blank" rel="noopener noreferrer">管理 Facebook 授權</a>
      </details>
    </div>
  </ReminderSettingRow>;
}
