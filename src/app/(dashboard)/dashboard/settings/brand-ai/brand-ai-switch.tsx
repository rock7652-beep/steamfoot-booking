"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setBrandAiEnabledAction } from "@/server/actions/brand-ai-control";

/**
 * Status first, confirm before change. Shows only the server-confirmed result;
 * a failed request keeps the previous state and explains why.
 */
export function BrandAiSwitch({ enabled, deploymentEnabled }: { enabled: boolean; deploymentEnabled: boolean }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const next = !enabled;
  const blocked = next && !deploymentEnabled;

  const submit = () =>
    startTransition(async () => {
      const result = await setBrandAiEnabledAction(next);
      setConfirming(false);
      if (!result.success) {
        setMessage({ tone: "error", text: result.error });
        return;
      }
      setMessage({
        tone: "ok",
        text: result.data.enabled ? "已確認啟用，下一則顧客訊息起生效" : "已確認停用，AI 不再回覆新訊息",
      });
      router.refresh();
    });

  return (
    <div className="flex min-w-0 flex-col items-start gap-2 sm:items-end">
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="確認變更品牌智能 AI">
          <span className="text-sm text-earth-700">
            {next ? "確定恢復 AI 回覆？" : "確定停用？LINE 選單與門市服務不受影響"}
          </span>
          <button
            type="button"
            onClick={submit}
            disabled={pending}
            className={`min-h-11 rounded-lg px-4 text-sm font-medium text-white disabled:opacity-60 ${next ? "bg-primary-600 hover:bg-primary-700" : "bg-red-600 hover:bg-red-700"}`}
          >
            {pending ? "確認中…" : next ? "確定啟用" : "確定停用"}
          </button>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            disabled={pending}
            className="min-h-11 rounded-lg border border-earth-300 px-4 text-sm text-earth-700 hover:bg-earth-50"
          >
            取消
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => { setMessage(null); setConfirming(true); }}
          disabled={blocked}
          title={blocked ? "部署層已停用，需先由部署設定恢復" : undefined}
          className={`min-h-11 rounded-lg px-4 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${next ? "bg-primary-600 text-white hover:bg-primary-700" : "border border-red-300 text-red-700 hover:bg-red-50"}`}
        >
          {next ? "啟用 AI 回覆" : "停用 AI 回覆"}
        </button>
      )}
      {blocked ? <p className="text-sm text-earth-500">部署層已停用，需先由部署設定恢復</p> : null}
      {message ? (
        <p role="status" className={`text-sm ${message.tone === "ok" ? "text-green-700" : "text-red-700"}`}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
