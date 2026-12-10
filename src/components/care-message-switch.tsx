"use client";
import { useRef, useState, useTransition } from "react";
import { setMyCareConsentAction } from "@/server/actions/care-consent";
import { NotificationSwitch } from "@/components/admin/notification-switch";

/**
 * 會員專區「關懷訊息」開關（LINE「我的」與網頁「我的資料」共用）。
 * 單一開關即時儲存（UI／Settings Framework 第 9 節）：伺服器確認後才改變顯示，處理中不可再按，失敗維持原狀並提示。
 * 同一個開關管理體驗後關懷與 AI 回店關懷：只在實際會收到時顯示開啟；關閉＝兩者都停收；開啟＝本人恢復並同意。
 * 只有顧客本人能開或關；顯示開啟不代表已同意 AI 回店關懷（本人打開時才記錄）。預約與交易通知不受影響。
 */
export function CareMessageSwitch({ initialOn }: { initialOn: boolean }) {
  const [on, setOn] = useState(initialOn);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const busy = useRef(false);
  const toggle = (next: boolean) => {
    if (busy.current) return;
    busy.current = true; setError("");
    start(async () => {
      try {
        const result = await setMyCareConsentAction({ consent: next });
        if (result.success) setOn(result.consent);
        else setError(result.error);
      } catch { setError("儲存失敗，請稍後再試"); }
      finally { busy.current = false; }
    });
  };
  return <section aria-label="關懷訊息" className="rounded-xl border border-earth-200 bg-white px-4 py-3">
    <div className="flex min-h-11 items-center justify-between gap-3">
      <div className="min-w-0">
        <p id="care-message-title" className="text-base font-medium text-earth-900">關懷訊息</p>
        <p className="text-sm text-earth-600">接收門市的貼心關懷</p>
      </div>
      <label className="inline-flex min-h-11 min-w-12 shrink-0 items-center justify-center">
        <NotificationSwitch aria-labelledby="care-message-title" aria-busy={pending} checked={on} disabled={pending} onChange={(event) => toggle(event.target.checked)} />
      </label>
    </div>
    {error && <p role="alert" className="mt-1 text-sm text-red-700">{error}</p>}
  </section>;
}
