"use client";
import { useState, useTransition } from "react";

export function MessengerConsent({ change, hasTicket }: { hasTicket: boolean; change: (revoke: boolean) => Promise<boolean> }) {
  const [status, set] = useState<"ready" | "active" | "closed" | "failed">("ready");
  const [busy, start] = useTransition();
  function submit(revoke: boolean) {
    start(async () => {
      try {
        set((await change(revoke)) ? (revoke ? "closed" : "active") : "failed");
      } catch {
        set("failed");
      }
    });
  }
  return (
    <section className="mx-auto my-6 max-w-md space-y-5 rounded-2xl bg-white p-5 text-earth-900 shadow-sm sm:p-7">
      <h1 className="text-xl font-bold">Messenger 會員服務</h1>
      <div role="status" className="space-y-3 text-base leading-7">
        {status === "ready" && hasTicket && (
          <>
            <p>授權後，你可以在這間店的 Messenger 查方案、看預約，並確認新增、改期或取消。</p>
            <p>綁定會持續有效，直到你解除綁定或身分失效。對話內容會留在粉專收件匣，店家可以看到。請只在你本人發起的對話中使用。</p>
          </>
        )}
        {status === "ready" && !hasTicket && <p>解除後，Messenger 將無法查詢你的會員資料。已成立的預約不受影響。</p>}
        {status === "active" && <p>已綁定，下次查詢不用再登入。日後可在 LINE「我的資料」解除。請回到原本的 Messenger 對話，再傳一次你的需求。</p>}
        {status === "closed" && <p>已解除綁定。已成立的預約不受影響。</p>}
        {status === "failed" && <p>未能確認授權狀態。請回到 Messenger 重新取得連結，或再試一次解除綁定。</p>}
      </div>
      {status === "ready" && hasTicket && (
        <button
          disabled={busy}
          onClick={() => submit(false)}
          className="min-h-12 w-full rounded-xl bg-emerald-800 px-4 font-semibold text-white disabled:opacity-50"
        >
          同意綁定 Messenger
        </button>
      )}
      {status !== "closed" && (
        <button
          disabled={busy}
          onClick={() => submit(true)}
          className="min-h-12 w-full rounded-xl border border-stone-300 px-4 font-medium"
        >
          解除綁定
        </button>
      )}
    </section>
  );
}
