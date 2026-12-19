"use client";
import { ReminderSettingRow } from "@/components/admin/reminder-settings-list";
import { useSettingsPanelGuard } from "@/components/admin/settings-panel-context";
import { useRef, useState, useTransition } from "react";
import {
  CARE_AUTO_TRACK_DAYS,
  CARE_AUTOMATION_DAILY_STORE_CAP,
  CARE_AUTOMATION_DEFAULT_BODIES,
  CARE_AUTOMATION_KIND_LABELS,
  CARE_AUTOMATION_KIND_SCOPE,
  CARE_AUTOMATION_MIN_GAP_DAYS,
  CARE_AUTOMATION_OBSERVATION_DAILY_CAP,
  CARE_AUTOMATION_OBSERVATION_DAYS,
  CARE_AUTOMATION_RECENT_NOTICE_DAYS,
  CARE_AUTOMATION_PLAN_REMINDER_DAYS,
  CARE_AUTOMATION_SEND_HOURS,
  renderCareAutomationBody,
} from "@/lib/care-automation";
import type { CareAutomationPanel } from "@/server/services/care-automation";
import { saveCareAutomationSwitch } from "@/server/actions/care-automation";

const STATUS: Record<string, string> = { SENT: "已送出", SKIPPED: "未送出", FAILED: "發送失敗（不自動重送）", SENDING: "已處理，等待結果" };

/** 單一開關：按下即儲存，伺服器確認後才改變顯示；處理中不可再按。 */
function Switch({ checked, busy, disabled, onChange }: { checked: boolean; busy: boolean; disabled: boolean; onChange: (value: boolean) => void }) {
  return <button type="button" role="switch" aria-checked={checked} aria-busy={busy} aria-label="AI 自動關懷開關" disabled={disabled || busy} onClick={event => {
    event.preventDefault(); event.stopPropagation(); onChange(!checked);
  }} className={`inline-flex min-h-11 w-14 shrink-0 items-center rounded-full p-1 transition focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary-600 disabled:opacity-50 ${checked ? "bg-primary-600" : "bg-earth-200"}`}><span className={`h-7 w-7 rounded-full bg-white shadow-sm transition-transform ${checked ? "translate-x-5" : "translate-x-0"}`} /></button>;
}

/**
 * 提醒管理 → 顧客通知 → AI 自動關懷：只有一個開關（2026-12-10 使用者核准）。
 * 開關即時儲存（不需另按儲存）：伺服器確認後才顯示新狀態，失敗維持原狀並顯示錯誤。只更新這個開關，
 * 不重新讀取整頁（不呼叫 router.refresh）。切換不會觸發發送，
 * 發送仍由既有排程依安全規則處理，且每次送出前重新確認最新開關。
 */
export function ReturnCareCard({ storeId, storeName, panel, readOnly = false }: { storeId: string; storeName: string; panel: CareAutomationPanel; readOnly?: boolean }) {
  const [saved, setSaved] = useState(panel.on);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const busy = useRef(false);
  useSettingsPanelGuard(false, pending);
  const cap = panel.observing ? CARE_AUTOMATION_OBSERVATION_DAILY_CAP : CARE_AUTOMATION_DAILY_STORE_CAP;
  const c = panel.counts;
  const toggle = (next: boolean) => {
    if (busy.current || readOnly || !panel.available) return;
    busy.current = true; setError("");
    start(async () => {
      try {
        const result = await saveCareAutomationSwitch({ storeId, on: next });
        if (result.success && "on" in result) setSaved(result.on);
        else setError(!result.success && result.error ? result.error : "儲存失敗，請稍後重試");
      } catch { setError("儲存結果未確認，請重新整理核對"); }
      finally { busy.current = false; }
    });
  };
  return <ReminderSettingRow title={CARE_AUTOMATION_KIND_LABELS.inactive} description={CARE_AUTOMATION_KIND_SCOPE.inactive} action="查看說明" error={error || undefined}
    control={<><span role="status" className="text-sm text-earth-500">{pending ? "儲存中…" : !panel.available ? "未開通" : saved ? "開啟" : "關閉"}</span><Switch checked={saved} busy={pending} disabled={readOnly || !panel.available} onChange={toggle} /></>}>
    <div role="status" className={`mx-5 rounded-xl px-4 py-3 text-sm ${saved ? "bg-primary-50 text-primary-800" : "bg-earth-50 text-earth-700"}`}>
      <p className="font-medium">{!panel.available ? "總部尚未開通顧客經營或 LINE 通知：不會發送" : saved ? `開啟中：系統每天自動關懷，最多 ${cap} 則` : "關閉：不會發送"}</p>
      {saved && panel.observing && <p className="mt-1 text-xs">觀察期：第一次發送起 {CARE_AUTOMATION_OBSERVATION_DAYS} 天內每天最多 {CARE_AUTOMATION_OBSERVATION_DAILY_CAP} 則，之後每天最多 {CARE_AUTOMATION_DAILY_STORE_CAP} 則。</p>}
      <p className="mt-1 text-xs">今天已送 {panel.sentToday} 則・近 {CARE_AUTO_TRACK_DAYS} 天關懷 {c.sent} 位：回覆 {c.replied}・預約 {c.booked}・回店 {c.visited}・需要你處理 {c.needsYou}・停收 {panel.stopped} 人</p>
    </div>
    <div className="mt-4 grid gap-5 px-5 pb-2 xl:grid-cols-[minmax(0,1fr)_340px]">
      <ul className="min-w-0 list-disc space-y-1 pl-5 text-sm leading-6 text-earth-700">
        <li>只關懷綁定本店 LINE、沒有停收的「好久不見」顧客；顧客可隨時在會員專區或訊息中停止接收。</li>
        <li>{panel.aiWriter ? "AI 依顧客情況寫一則問候（不提價格、優惠或療效），以本店 LINE 送出。" : "本店尚未開通 AI 數位管家，先使用固定問候訊息。"}</li>
        <li>顧客回覆後由數位管家接手；需要你的事會在顧客經營標示「需要你處理」。關閉後立即停止，預約與交易通知不受影響。</li>
      </ul>
      <details className="min-w-0"><summary className="min-h-11 cursor-pointer py-2 text-sm text-primary-700">查看訊息範例</summary><p className="mb-2 text-xs font-medium text-earth-500">示意{panel.aiWriter ? "（實際內容由 AI 依顧客情況撰寫）" : ""}</p><div className="rounded-2xl bg-[#e5ece8] p-4"><p className="mb-2 text-xs text-earth-600">{storeName}</p><div className="mx-auto max-w-[320px] overflow-hidden rounded-2xl bg-white shadow-sm"><div className="whitespace-pre-wrap break-words p-5 text-sm leading-7 text-earth-800">{renderCareAutomationBody(CARE_AUTOMATION_DEFAULT_BODIES.inactive, "小雅", storeName)}</div><div className="px-4 pb-4"><div className="px-2 py-2 text-center text-sm text-primary-700">不再接收此類訊息</div></div></div></div></details>
    </div>
    <details className="px-5 pb-3 text-xs text-earth-600"><summary className="min-h-11 cursor-pointer py-3 text-sm text-earth-700">發送規則與最近紀錄</summary>
      <ul className="list-disc space-y-1 pl-5 leading-6">
        <li>只送給已綁定本店 LINE、沒有停收關懷訊息的顧客。每則訊息附「不再接收此類訊息」。</li>
        <li>每位顧客 {CARE_AUTOMATION_MIN_GAP_DAYS} 天內最多 1 則；近 {CARE_AUTOMATION_RECENT_NOTICE_DAYS} 天已有其他自動通知、已有預約、已安排之後追蹤或真人客服處理中都不送；仍有有效套票的顧客，近 {CARE_AUTOMATION_PLAN_REMINDER_DAYS} 天已收到方案提醒也不送。</li>
        <li>台灣時間 {CARE_AUTOMATION_SEND_HOURS.start}:00～{CARE_AUTOMATION_SEND_HOURS.end}:00 才送，深夜不送；計入本月通知額度。</li>
        <li>每次送出前逐位重新檢查（含最新開關）；送出失敗或結果不明不會自動重送。</li>
      </ul>
      <div className="mt-3 space-y-2">{panel.logs.length === 0 ? <p className="text-earth-500">尚無紀錄。</p> : panel.logs.map(log => <div key={log.id} className="rounded-lg bg-earth-50 p-3"><p>{log.customerName} · {STATUS[log.status] ?? log.status}</p><p className="mt-1 text-earth-500">{new Date(log.createdAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })} {log.reason}</p>{log.body && <p className="mt-1 whitespace-pre-wrap break-words text-earth-700">{log.body}</p>}</div>)}</div>
    </details>
  </ReminderSettingRow>;
}
