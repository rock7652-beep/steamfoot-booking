"use client";

import { useState, useTransition } from "react";
import { deleteCustomerAiMemory } from "@/server/actions/customer-ai-memory";

export type AiMemoryItem = { key: string; label: string; value: string; savedAt: string; expiresAt: string };

/**
 * AI Native Framework D: what the store AI remembers about this member (state rows: 名稱｜目前值｜操作).
 * The member agreed to each item on LINE; the store can remove any of them.
 */
export function AiMemorySection({ customerId, items, canDelete }: { customerId: string; items: AiMemoryItem[]; canDelete: boolean }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const remove = (key: string | null, label: string) => {
    if (!window.confirm(`確定刪除 AI 記住的${label}？顧客之後可再於 LINE 同意記住。`)) return;
    setError(null);
    start(async () => {
      const result = await deleteCustomerAiMemory(customerId, key);
      if (!result.success) setError(result.error ?? "刪除失敗，請稍後再試");
    });
  };
  return (
    <div className="@container">
      {items.length === 0 ? (
        <p className="text-sm text-earth-500">目前沒有。顧客在 LINE 同意後，AI 才會記住稱呼或溝通方式；常約時段與人數由預約紀錄得知，不另外記住。</p>
      ) : (
        <ul className="divide-y divide-earth-100">
          {items.map((item) => (
            <li key={item.key} className="flex flex-col gap-1 py-2 @sm:flex-row @sm:items-center @sm:justify-between @sm:gap-3">
              <div className="min-w-0">
                <p className="text-sm text-earth-500">{item.label}</p>
                <p className="break-words text-base text-earth-900">{item.value}</p>
                <p className="text-xs text-earth-500">同意於 {item.savedAt}｜保存至 {item.expiresAt}（期間未使用即刪除）</p>
              </div>
              {canDelete && (
                <button type="button" disabled={pending} onClick={() => remove(item.key, item.label)}
                  className="min-h-11 shrink-0 self-start rounded-md border border-earth-200 px-3 text-sm text-earth-700 hover:bg-earth-50 disabled:opacity-50 @sm:self-center">
                  刪除
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canDelete && items.length > 1 && (
        <button type="button" disabled={pending} onClick={() => remove(null, "所有偏好")}
          className="mt-2 min-h-11 rounded-md px-3 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50">全部刪除</button>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}
