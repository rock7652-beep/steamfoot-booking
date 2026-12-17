"use client";
import { useState, useTransition } from "react";

export function MessengerConsent({ change }: { change: (revoke: boolean) => Promise<boolean> }) {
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
        {status === "ready" && (
          <>
            <p>授權後，你可以在這間店的 Messenger 查方案、看預約，並確認新增、改期或取消。</p>
            <p>授權有效 15 分鐘。對話內容會留在粉專收件匣，店家可以看到。請只在你本人發起的對話中使用。</p>
          </>
        )}
        {status === "active" && <p>已開通 15 分鐘。請回到原本的 Messenger 對話，再傳一次你的需求。</p>}
        {status === "closed" && <p>已停止授權。已成立的預約不受影響。</p>}
        {status === "failed" && <p>未能確認授權狀態。請回到 Messenger 重新取得連結，或再試一次停止授權。</p>}
      </div>
      {status === "ready" && (
        <button
          disabled={busy}
          onClick={() => submit(false)}
          className="min-h-12 w-full rounded-xl bg-emerald-800 px-4 font-semibold text-white disabled:opacity-50"
        >
          同意授權 15 分鐘
        </button>
      )}
      {status !== "closed" && (
        <button
          disabled={busy}
          onClick={() => submit(true)}
          className="min-h-12 w-full rounded-xl border border-stone-300 px-4 font-medium"
        >
          停止授權
        </button>
      )}
    </section>
  );
}
