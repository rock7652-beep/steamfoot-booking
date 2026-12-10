"use client";
import { ReminderSettingRow, closeReminderRow } from "@/components/admin/reminder-settings-list";
import { useSettingsPanelGuard } from "@/components/admin/settings-panel-context";
import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  CARE_AUTOMATION_BODY_MAX,
  CARE_AUTOMATION_DAILY_STORE_CAP,
  CARE_AUTOMATION_DEFAULT_BODIES,
  CARE_AUTOMATION_KIND_LABELS,
  CARE_AUTOMATION_KIND_SCOPE,
  CARE_AUTOMATION_MIN_GAP_DAYS,
  CARE_AUTOMATION_MODE_LABELS,
  CARE_AUTOMATION_RECENT_NOTICE_DAYS,
  CARE_AUTOMATION_SEND_HOURS,
  careAutomationBody,
  renderCareAutomationBody,
  validateCareAutomationBody,
  type CareAutomationKind,
  type CareAutomationMode,
} from "@/lib/care-automation";
import { saveCareAutomationSettings } from "@/server/actions/care-automation";

/** 自動關懷的初步評估門檻（12/10 使用者核准）：同類型人工確認送出滿 20 則、停收率低於 10%，另需驗收並由店長明確授權。 */
const AUTO_REVIEW_MIN_SENT = 20;
const STATUS: Record<string, string> = { SENT: "已送出", SKIPPED: "未送出", FAILED: "發送失敗（不自動重送）", SENDING: "已處理，等待結果" };

export type ReturnCareKindData = { kind: CareAutomationKind; mode: CareAutomationMode; body: string | null; sent: number; stopped: number };
export type ReturnCareLog = { id: string; kind: CareAutomationKind; status: string; reason: string | null; createdAt: string; customerName: string };

function ReturnCareRow({ storeId, storeName, data, readOnly }: { storeId: string; storeName: string; data: ReturnCareKindData; readOnly: boolean }) {
  const initialBody = careAutomationBody(data.kind, data.body);
  const [mode, setMode] = useState<CareAutomationMode>(data.mode);
  const [body, setBody] = useState(initialBody);
  const [saved, setSaved] = useState({ mode: data.mode, body: initialBody });
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const router = useRouter();
  const dirty = mode !== saved.mode || body !== saved.body;
  useSettingsPanelGuard(dirty, pending);
  const label = CARE_AUTOMATION_KIND_LABELS[data.kind];
  const stopRate = data.sent > 0 ? Math.round((data.stopped / data.sent) * 100) : null;
  function insert(token: string) {
    const from = field.current?.selectionStart ?? body.length, to = field.current?.selectionEnd ?? from;
    if (body.length - (to - from) + token.length > CARE_AUTOMATION_BODY_MAX) { setMessage(`訊息最多 ${CARE_AUTOMATION_BODY_MAX} 字。`); return; }
    setBody(body.slice(0, from) + token + body.slice(to)); setMessage("");
    requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(from + token.length, from + token.length); });
  }
  const statusText = saved.mode === "CONFIRM" ? "人工確認：在顧客經營逐筆確認後送出" : "關閉：不會發送";
  return <ReminderSettingRow title={label} description={CARE_AUTOMATION_KIND_SCOPE[data.kind]} dirty={dirty} pending={pending} resetToken={JSON.stringify(saved)}
    control={<span className="text-sm text-earth-500">{CARE_AUTOMATION_MODE_LABELS[saved.mode]}</span>}>
    <div role="status" className={`mx-5 rounded-xl px-4 py-3 text-sm ${saved.mode === "CONFIRM" ? "bg-primary-50 text-primary-800" : "bg-earth-50 text-earth-700"}`}>
      <p className="font-medium">{statusText}</p>
      <p className="mt-1 text-xs">已確認送出 {data.sent} 則・停收 {data.stopped} 人{stopRate !== null ? `（${stopRate}%）` : ""}</p>
      {dirty && <p className="mt-1 text-xs">有尚未儲存的變更，按下方儲存後才會生效。</p>}
    </div>
    <form className="mt-4" onSubmit={event => {
      event.preventDefault();
      const error = validateCareAutomationBody(body);
      if (error) { setMessage(error); return; }
      start(async () => {
        try {
          const isDefault = body.trim() === CARE_AUTOMATION_DEFAULT_BODIES[data.kind];
          const result = await saveCareAutomationSettings({ storeId, kinds: [{ kind: data.kind, mode, body: isDefault ? null : body }] });
          if (result.success) { setSaved({ mode, body }); setMessage("設定已儲存"); router.refresh(); }
          else setMessage(result.error ?? "儲存失敗");
        } catch { setMessage("儲存失敗，請稍後重試；輸入的內容已保留。"); }
      });
    }}>
      <div className="grid gap-5 px-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <fieldset disabled={pending || readOnly} className="min-w-0 space-y-4">
          <legend className="sr-only">{label}設定</legend>
          <div role="radiogroup" aria-label={`${label}模式`} className="flex flex-wrap gap-2">
            {(["OFF", "CONFIRM", "AUTO"] as const).map(value => {
              const locked = value === "AUTO";
              return <label key={value} className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm ${mode === value ? "border-primary-500 bg-primary-50 text-primary-900" : "border-earth-200 bg-white text-earth-700"} ${locked ? "opacity-60" : "cursor-pointer"}`}>
                <input type="radio" name={`${id}-mode`} value={value} checked={mode === value} disabled={locked} onChange={() => { setMode(value); setMessage(""); }} className="h-4 w-4" />
                {CARE_AUTOMATION_MODE_LABELS[value]}{locked && <span className="text-xs">（未開放）</span>}
              </label>;
            })}
          </div>
          <p className="text-xs leading-5 text-earth-500">自動關懷需同類型人工確認送出滿 {AUTO_REVIEW_MIN_SENT} 則、停收率低於 10%，且確認無錯誤發送、重複發送及未解決客訴，通過驗收後由店長明確授權才會開放，不會自動切換。</p>
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><label htmlFor={`${id}-body`} className="text-sm font-medium text-earth-800">訊息內容</label><button type="button" onClick={() => { setBody(CARE_AUTOMATION_DEFAULT_BODIES[data.kind]); setMessage(""); }} className="min-h-11 text-xs text-primary-700 underline">使用預設文案</button></div>
            <div className="mb-2 flex flex-wrap gap-2">{[{ text: "插入顧客姓名", token: "{{customerName}}" }, { text: "插入店名", token: "{{storeName}}" }].map(item => <button type="button" key={item.token} onClick={() => insert(item.token)} className="min-h-11 rounded-full border border-primary-200 bg-white px-3 text-xs text-primary-700 hover:bg-primary-50">＋{item.text}</button>)}</div>
            <textarea id={`${id}-body`} ref={field} value={body} maxLength={CARE_AUTOMATION_BODY_MAX} required rows={5} onChange={event => { setBody(event.target.value); setMessage(""); }} className="w-full rounded-xl border border-earth-200 bg-white p-3 text-sm leading-7" />
            <p className="mt-1 text-xs text-earth-500">使用固定模板，不由 AI 產生。請勿放入價格、優惠或健康相關內容。</p>
          </div>
        </fieldset>
        <details className="min-w-0"><summary className="min-h-11 cursor-pointer py-2 text-sm text-primary-700">查看 LINE 卡片預覽</summary><p className="mb-2 text-xs font-medium text-earth-500">LINE 卡片預覽 · 示意，按鈕不會發送訊息</p><div className="rounded-2xl bg-[#e5ece8] p-4"><p className="mb-2 text-xs text-earth-600">{storeName}</p><div className="mx-auto max-w-[320px] overflow-hidden rounded-2xl bg-white shadow-sm"><div className="whitespace-pre-wrap break-words p-5 text-sm leading-7 text-earth-800">{renderCareAutomationBody(body, "小雅", storeName) || "請輸入訊息內容"}</div><div className="px-4 pb-4"><div className="px-2 py-2 text-center text-sm text-primary-700">不再接收此類訊息</div></div></div></div><p className="mt-2 text-xs text-earth-500">顧客回覆後由數位管家承接；停止接收不影響預約通知。</p></details>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-earth-200 bg-white px-5 py-3">
        <p role="status" className="text-sm text-earth-600">{message || (dirty ? "有尚未儲存的變更" : "修改後請儲存生效")}</p>
        <div className="flex gap-2"><button type="button" disabled={pending} onClick={event => { setMode(saved.mode); setBody(saved.body); setMessage(""); closeReminderRow(event); }} className="min-h-11 rounded-lg border border-earth-200 px-4 text-sm">取消</button><button disabled={readOnly || pending || !dirty} type="submit" className="min-h-11 rounded-lg bg-primary-700 px-5 text-sm font-medium text-white disabled:opacity-50">{pending ? "儲存中…" : "儲存設定"}</button></div>
      </div>
    </form>
  </ReminderSettingRow>;
}

/** 提醒管理 → 顧客通知 → 回店關懷（E6 試行）。安全規則由系統統一，不提供調整。 */
export function ReturnCareCard({ storeId, storeName, kinds, logs, readOnly = false }: { storeId: string; storeName: string; kinds: ReturnCareKindData[]; logs: ReturnCareLog[]; readOnly?: boolean }) {
  return <>
    {kinds.map(data => <ReturnCareRow key={`${storeId}-${data.kind}-${data.mode}-${data.body ?? ""}`} storeId={storeId} storeName={storeName} data={data} readOnly={readOnly} />)}
    <details className="px-5 py-3 text-xs text-earth-600"><summary className="min-h-11 cursor-pointer py-3 text-sm text-earth-700">發送規則與最近紀錄</summary>
      <ul className="list-disc space-y-1 pl-5 leading-6">
        <li>只送給在會員專區同意接收關懷訊息、且已綁定本店 LINE 的顧客；綁定 LINE 不等於同意。</li>
        <li>每位顧客 {CARE_AUTOMATION_MIN_GAP_DAYS} 天內最多 1 則（不分類型）；近 {CARE_AUTOMATION_RECENT_NOTICE_DAYS} 天已有其他自動通知、已有預約、已安排之後追蹤或真人客服處理中都不送。</li>
        <li>每店每日最多 {CARE_AUTOMATION_DAILY_STORE_CAP} 則，台灣時間 {CARE_AUTOMATION_SEND_HOURS.start}:00～{CARE_AUTOMATION_SEND_HOURS.end}:00 才送；計入本月通知額度。</li>
        <li>每次送出前逐位重新檢查；送出失敗或結果不明不會自動重送。預約與交易通知不受影響。</li>
      </ul>
      <div className="mt-3 space-y-2">{logs.length === 0 ? <p className="text-earth-500">尚無紀錄。</p> : logs.map(log => <div key={log.id} className="rounded-lg bg-earth-50 p-3"><p>{log.customerName} · {CARE_AUTOMATION_KIND_LABELS[log.kind]} · {STATUS[log.status] ?? log.status}</p><p className="mt-1 text-earth-500">{new Date(log.createdAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })} {log.reason}</p></div>)}</div>
    </details>
  </>;
}
