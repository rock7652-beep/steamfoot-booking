"use client";
import { useState, useTransition } from "react";
import { setMyCareConsentAction } from "@/server/actions/care-consent";

/** 會員專區：回店關懷訊息的明確同意（預設未同意）。綁定 LINE 不等於同意。 */
export function CareConsentCard({ storeName, initialConsent }: { storeName: string; initialConsent: boolean }) {
  const [consent, setConsent] = useState(initialConsent);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return <section aria-labelledby="care-consent-title" className="rounded-2xl border border-earth-200 bg-white p-4 shadow-sm sm:p-6">
    <h2 id="care-consent-title" className="text-lg font-bold text-earth-900">關懷訊息</h2>
    <p className="mt-2 text-base leading-relaxed text-earth-700">同意後，{storeName}在您預約取消或一段時間沒來時，可能以 LINE 傳一則關心訊息（可能由 AI 協助撰寫），每 30 天最多 1 則。預約與交易通知不受這個設定影響，隨時可以取消。</p>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <p role="status" className="text-base font-medium text-earth-900">{consent ? "目前：同意接收" : "目前：不接收"}</p>
      <button type="button" disabled={pending} onClick={() => start(async () => {
        setMessage(null);
        const next = !consent;
        const result = await setMyCareConsentAction({ consent: next }).catch(() => ({ success: false as const, error: "儲存失敗，請稍後再試" }));
        if (result.success) { setConsent(next); setMessage(next ? "已同意接收關懷訊息" : "已停止接收關懷訊息"); }
        else setMessage(result.error);
      })} className={`min-h-11 rounded-xl px-5 text-base font-semibold disabled:opacity-50 ${consent ? "border border-earth-300 text-earth-800" : "bg-primary-600 text-white"}`}>{pending ? "儲存中…" : consent ? "不再接收" : "同意接收"}</button>
    </div>
    {message && <p className="mt-2 text-sm text-earth-600">{message}</p>}
  </section>;
}
