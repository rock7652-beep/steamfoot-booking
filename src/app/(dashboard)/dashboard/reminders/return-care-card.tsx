"use client";
import { ReminderSettingRow, closeReminderRow } from "@/components/admin/reminder-settings-list";
import { useSettingsPanelGuard } from "@/components/admin/settings-panel-context";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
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
  CARE_AUTOMATION_SEND_HOURS,
  renderCareAutomationBody,
} from "@/lib/care-automation";
import type { CareAutomationPanel } from "@/server/services/care-automation";
import { saveCareAutomationSwitch } from "@/server/actions/care-automation";

const STATUS: Record<string, string> = { SENT: "已送出", SKIPPED: "未送出", FAILED: "發送失敗（不自動重送）", SENDING: "已處理，等待結果" };

function Switch({ checked, disabled, onChange }: { checked: boolean; disabled: boolean; onChange: (value: boolean) => void }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label="AI 自動關懷開關" disabled={disabled} onClick={event => {
    event.preventDefault(); onChange(!checked);
    const row = event.currentTarget.closest<HTMLDetailsElement>("details[data-reminder-row]"); if (row) row.open = true;
  }} className={`inline-flex min-h-11 w-14 shrink-0 items-center rounded-full p-1 transition focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary-600 disabled:opacity-50 ${checked ? "bg-primary-600" : "bg-earth-200"}`}><span className={`h-7 w-7 rounded-full bg-white shadow-sm transition-transform ${checked ? "translate-x-5" : "translate-x-0"}`} /></button>;
}

/**
 * 提醒管理 → 顧客通知 → 回店關懷：只有一個開關「AI 自動關懷」（2026-12-10 使用者核准）。
 * 開啟後由系統自動挑選、撰寫並發送；安全規則由系統統一，不提供調整。
 */
export function ReturnCareCard({ storeId, storeName, panel, readOnly = false }: { storeId: string; storeName: string; panel: CareAutomationPanel; readOnly?: boolean }) {
  const [on, setOn] = useState(panel.on);
  const [saved, setSaved] = useState(panel.on);
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  const dirty = on !== saved;
  useSettingsPanelGuard(dirty, pending);
  const cap = panel.observing ? CARE_AUTOMATION_OBSERVATION_DAILY_CAP : CARE_AUTOMATION_DAILY_STORE_CAP;
  const c = panel.counts;
  return <>
    <ReminderSettingRow title="AI 自動關懷" description={`${CARE_AUTOMATION_KIND_LABELS.inactive}：${CARE_AUTOMATION_KIND_SCOPE.inactive}`} dirty={dirty} pending={pending} resetToken={String(saved)}
      control={<><span className="text-sm text-earth-500">{saved ? "開啟" : "關閉"}</span><Switch checked={on} disabled={pending || readOnly} onChange={value => { setOn(value); setMessage(""); }} /></>}>
      <div role="status" className={`mx-5 rounded-xl px-4 py-3 text-sm ${saved ? "bg-primary-50 text-primary-800" : "bg-earth-50 text-earth-700"}`}>
        <p className="font-medium">{saved ? `開啟中：系統每天自動關懷，最多 ${cap} 則` : "關閉：不會發送"}</p>
        {saved && panel.observing && <p className="mt-1 text-xs">觀察期：第一次發送起 {CARE_AUTOMATION_OBSERVATION_DAYS} 天內每天最多 {CARE_AUTOMATION_OBSERVATION_DAILY_CAP} 則，之後每天最多 {CARE_AUTOMATION_DAILY_STORE_CAP} 則。</p>}
        <p className="mt-1 text-xs">今天已送 {panel.sentToday} 則・近 {CARE_AUTO_TRACK_DAYS} 天關懷 {c.sent} 位：回覆 {c.replied}・預約 {c.booked}・需要你處理 {c.needsYou}・停收 {panel.stopped} 人</p>
        {dirty && <p className="mt-1 text-xs">有尚未儲存的變更，按下方儲存後才會生效。</p>}
      </div>
      <div className="mt-4 grid gap-5 px-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-2 text-sm leading-6 text-earth-700">
          <p className="font-medium text-earth-900">開啟後，你不用再設定或按送出：</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>系統從顧客經營的「好久不見」名單中，挑出已同意接收關懷訊息、已綁定本店 LINE 的顧客。</li>
            <li>{panel.aiWriter ? "AI 依每位顧客的情況寫一則問候（不提價格、優惠或療效），以本店 LINE 送出。" : "本店尚未開通 AI 數位管家，先使用固定問候訊息；開通後改由 AI 撰寫。"}</li>
            <li>顧客回覆後由數位管家接手，協助預約；需要你的事會在顧客經營標示「需要你處理」。</li>
          </ul>
          <p className="text-xs text-earth-500">隨時可以關閉，關閉後立即停止發送。預約與交易通知不受影響。</p>
        </div>
        <details className="min-w-0"><summary className="min-h-11 cursor-pointer py-2 text-sm text-primary-700">查看訊息範例</summary><p className="mb-2 text-xs font-medium text-earth-500">示意{panel.aiWriter ? "（實際內容由 AI 依顧客情況撰寫）" : ""}</p><div className="rounded-2xl bg-[#e5ece8] p-4"><p className="mb-2 text-xs text-earth-600">{storeName}</p><div className="mx-auto max-w-[320px] overflow-hidden rounded-2xl bg-white shadow-sm"><div className="whitespace-pre-wrap break-words p-5 text-sm leading-7 text-earth-800">{renderCareAutomationBody(CARE_AUTOMATION_DEFAULT_BODIES.inactive, "小雅", storeName)}</div><div className="px-4 pb-4"><div className="px-2 py-2 text-center text-sm text-primary-700">不再接收此類訊息</div></div></div></div></details>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-earth-200 bg-white px-5 py-3">
        <p role="status" className="text-sm text-earth-600">{message || (dirty ? (on ? "儲存後開始自動關懷" : "儲存後停止自動關懷") : "切換開關後請儲存生效")}</p>
        <div className="flex gap-2">
          <button type="button" disabled={pending} onClick={event => { setOn(saved); setMessage(""); closeReminderRow(event); }} className="min-h-11 rounded-lg border border-earth-200 px-4 text-sm">取消</button>
          <button type="button" disabled={readOnly || pending || !dirty} onClick={() => start(async () => {
            try {
              const result = await saveCareAutomationSwitch({ storeId, on });
              if (result.success) { setSaved(on); setMessage(on ? "已開啟 AI 自動關懷" : "已關閉 AI 自動關懷"); router.refresh(); }
              else setMessage(result.error ?? "儲存失敗");
            } catch { setMessage("儲存失敗，請稍後重試。"); }
          })} className="min-h-11 rounded-lg bg-primary-700 px-5 text-sm font-medium text-white disabled:opacity-50">{pending ? "儲存中…" : "儲存設定"}</button>
        </div>
      </div>
    </ReminderSettingRow>
    <details className="px-5 py-3 text-xs text-earth-600"><summary className="min-h-11 cursor-pointer py-3 text-sm text-earth-700">發送規則與最近紀錄</summary>
      <ul className="list-disc space-y-1 pl-5 leading-6">
        <li>只送給在會員專區同意接收關懷訊息、且已綁定本店 LINE 的顧客；綁定 LINE 不等於同意。每則訊息附「不再接收此類訊息」。</li>
        <li>每位顧客 {CARE_AUTOMATION_MIN_GAP_DAYS} 天內最多 1 則；近 {CARE_AUTOMATION_RECENT_NOTICE_DAYS} 天已有其他自動通知、已有預約、已安排之後追蹤或真人客服處理中都不送。</li>
        <li>台灣時間 {CARE_AUTOMATION_SEND_HOURS.start}:00～{CARE_AUTOMATION_SEND_HOURS.end}:00 才送，深夜不送；計入本月通知額度。</li>
        <li>每次送出前逐位重新檢查；送出失敗或結果不明不會自動重送。</li>
      </ul>
      <div className="mt-3 space-y-2">{panel.logs.length === 0 ? <p className="text-earth-500">尚無紀錄。</p> : panel.logs.map(log => <div key={log.id} className="rounded-lg bg-earth-50 p-3"><p>{log.customerName} · {STATUS[log.status] ?? log.status}</p><p className="mt-1 text-earth-500">{new Date(log.createdAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })} {log.reason}</p>{log.body && <p className="mt-1 whitespace-pre-wrap break-words text-earth-700">{log.body}</p>}</div>)}</div>
    </details>
  </>;
}
