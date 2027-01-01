"use client";

import { useState, useTransition } from "react";
import type { StoreAiTrialResult } from "@/server/services/store-ai-trial";
import { sendAiButlerTrialMessage } from "./trial-actions";

type Turn = { speaker: "user" | "assistant"; text: string; meta?: Omit<StoreAiTrialResult, "text" | "today"> };
export type TrialToday = StoreAiTrialResult["today"];

const MAX = 500;
const LOOKUP_LABEL: Record<string, string> = { get_available_slots: "可預約時間" };
const usd = (micros: number | null) => (micros === null ? "—" : `US$${(micros / 1_000_000).toFixed(4)}`);

/**
 * Simulated customer chat with this store's AI butler. The conversation lives
 * only in this browser tab; the server stores usage numbers, never the text.
 */
export function AiButlerTrialChat({ storeId, initialToday, assistantName }: { storeId: string; initialToday: TrialToday; assistantName: string }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [today, setToday] = useState(initialToday);
  const [pending, startTransition] = useTransition();
  const remaining = today.limit - today.turns;

  const send = () => {
    const message = draft.trim();
    if (!message || pending) return;
    setError(null);
    startTransition(async () => {
      try {
        const recent = turns.slice(-6).map(({ speaker, text, meta }) => ({ speaker, text,
          ...(meta?.lookups.includes("get_available_slots") ? { checkedSlots: true as const } : {}) }));
        const result = await sendAiButlerTrialMessage({ storeId, message, recent });
        if (!result.success) { setError(result.error); return; }
        const { text, today: nextToday, ...meta } = result.data;
        setTurns((list) => [...list, { speaker: "user", text: message }, { speaker: "assistant", text, meta }]);
        setToday(nextToday);
        setDraft("");
      } catch {
        setError("結果未確認，請稍後再試");
      }
    });
  };

  return (
    <div className="flex min-w-0 flex-col gap-3 text-sm">
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
        模擬對話：使用目前已儲存的設定與門市資料。不會查詢或修改真實會員、預約、堂數、補課券或交易，也不會發送 LINE。
      </p>
      <p className="text-earth-500">今日試聊 {today.turns}／{today.limit} 次</p>

      <div className="flex max-h-[28rem] min-h-24 flex-col gap-2 overflow-y-auto rounded-lg border border-earth-200 bg-earth-50/50 p-3" aria-live="polite">
        {turns.length === 0 ? <p className="text-earth-500">以顧客身分輸入問題，例如「明天下午還能預約嗎？」「體驗價多少？」「我今天臨時不能去」。</p> : null}
        {turns.map((turn, i) => turn.speaker === "user" ? (
          <div key={i} className="max-w-[85%] self-end whitespace-pre-wrap break-words rounded-lg bg-primary-600 px-3 py-2 text-white">{turn.text}</div>
        ) : (
          <div key={i} className="flex max-w-[90%] flex-col gap-1 self-start">
            <span className="text-xs text-earth-500">{assistantName}・模擬回覆{turn.meta?.outcome !== "ANSWER" ? "（未採用 AI 回答，改用保守說明）" : ""}</span>
            <div className="whitespace-pre-wrap break-words rounded-lg border border-earth-200 bg-white px-3 py-2 text-earth-900">{turn.text}</div>
            {turn.meta?.lookups.length ? (
              <p className="rounded-md bg-blue-50 px-2 py-1 text-xs text-blue-800">
                已即時查詢：{turn.meta.lookups.map((name) => LOOKUP_LABEL[name] ?? name).join("、")}（唯讀）
              </p>
            ) : null}
            {turn.meta?.simulated ? (
              <p className={`rounded-md px-2 py-1 text-xs ${turn.meta.simulated.allowed ? "bg-green-50 text-green-800" : "bg-earth-100 text-earth-700"}`}>
                模擬店務：{turn.meta.simulated.label}・
                {turn.meta.simulated.allowed ? "已授權，正式服務會先核對身分與門市規則再協助；本次未執行" : "未授權，正式服務會交由門市人員；本次未執行"}
              </p>
            ) : null}
            {turn.meta ? (
              // Technical usage is collapsed for store managers; HQ sees the detailed cost.
              <details className="text-xs text-earth-500">
                <summary className="cursor-pointer select-none">技術明細</summary>
                <span className="tabular-nums">
                  {turn.meta.usage.model}・Input {turn.meta.usage.inputTokens ?? "—"}／Output {turn.meta.usage.outputTokens ?? "—"}・約 {usd(turn.meta.usage.estimatedMicros)}（官網牌價估算，非帳單）・{(turn.meta.usage.latencyMs / 1000).toFixed(1)} 秒
                </span>
              </details>
            ) : null}
          </div>
        ))}
        {pending ? <p className="text-earth-500" role="status">{assistantName}思考中…</p> : null}
      </div>

      {error ? <p role="alert" className="text-red-700">{error}</p> : null}
      <label className="flex flex-col gap-1">
        <span className="sr-only">試聊訊息</span>
        <textarea value={draft} rows={2} maxLength={MAX} disabled={pending || remaining <= 0}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send(); }}
          placeholder={remaining > 0 ? "以顧客身分輸入訊息" : "今日試聊已達上限"}
          className="min-h-11 w-full rounded-lg border border-earth-300 px-3 py-2" />
      </label>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" disabled={pending || turns.length === 0} onClick={() => { setTurns([]); setError(null); }}
          className="min-h-11 rounded-lg border border-earth-300 px-4 text-earth-700 hover:bg-earth-50 disabled:opacity-50">清除對話</button>
        <button type="button" disabled={pending || !draft.trim() || remaining <= 0} onClick={send}
          className="min-h-11 rounded-lg bg-primary-600 px-4 font-medium text-white hover:bg-primary-700 disabled:opacity-50">{pending ? "傳送中…" : "傳送"}</button>
      </div>
    </div>
  );
}
