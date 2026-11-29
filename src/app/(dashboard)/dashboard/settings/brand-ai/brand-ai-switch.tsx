"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { NotificationSwitch } from "@/components/admin/notification-switch";
import { setBrandAiEnabledAction } from "@/server/actions/brand-ai-control";

/**
 * Shared switch. Turning off asks for confirmation; turning on applies directly.
 * Only the server-confirmed result is shown; a failure keeps the previous state.
 */
export function BrandAiSwitch({ enabled, deploymentEnabled }: { enabled: boolean; deploymentEnabled: boolean }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const apply = (next: boolean) =>
    startTransition(async () => {
      setError(null);
      try {
        const result = await setBrandAiEnabledAction(next);
        if (!result.success) setError(result.error);
        else router.refresh();
      } catch {
        setError("結果未確認，請重新整理後核對狀態");
      } finally {
        setConfirming(false);
      }
    });

  return (
    <div className="flex min-w-0 flex-col items-end gap-2">
      <label className="flex min-h-11 items-center gap-2">
        <span className="text-sm text-earth-600">{pending ? "儲存中…" : enabled ? "開啟" : "關閉"}</span>
        <NotificationSwitch
          aria-label="品牌智能 AI 回覆開關"
          checked={enabled}
          disabled={pending || confirming || (!enabled && !deploymentEnabled)}
          onChange={(event) => (event.target.checked ? apply(true) : setConfirming(true))}
        />
      </label>
      {confirming ? (
        <div role="group" aria-label="確認停用品牌智能 AI" className="flex flex-wrap items-center justify-end gap-2">
          <span className="text-sm text-earth-700">停用後 AI 不再回覆；LINE 選單與門市服務不受影響</span>
          <button type="button" onClick={() => apply(false)} disabled={pending}
            className="min-h-11 rounded-lg bg-red-600 px-4 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-60">
            確定停用
          </button>
          <button type="button" onClick={() => setConfirming(false)} disabled={pending}
            className="min-h-11 rounded-lg border border-earth-300 px-4 text-sm text-earth-700 hover:bg-earth-50">
            取消
          </button>
        </div>
      ) : null}
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    </div>
  );
}
