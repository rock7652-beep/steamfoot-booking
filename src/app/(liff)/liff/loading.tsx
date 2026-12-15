import { EntryRecovery } from "./entry-recovery";
import { LoadingStatus } from "@/components/loading-status";

import { liffMessages } from "@/lib/liff/messages";

/**
 * LIFF route group loading boundary (P0-1)。
 *
 * Next.js App Router 在 server component await 期間自動渲染此檔，
 * 取代 Next.js 預設「白頁」體驗，避免顧客在等資料時看到突兀空白。
 *
 * 設計要點：
 *   - Server component（不加 "use client"），純靜態 markup
 *   - 未啟動腳本時仍可手動重新整理。
 *   - 不做 fetch / auth / side effect
 *   - 文案統一從 `liffMessages` 取（沿用既有 shell.initializing，
 *     避免擴大 messages.ts diff；顧客看到的是同樣的 spinner + 同樣的提示語）
 *
 * 涵蓋範圍：`/liff`、`/liff/onboarding`、`/liff/trial-booking`、
 *           `/liff/member-booking`、`/liff/bookings`、`/liff/wallets`、
 *           `/liff/health` — 所有 (liff) group 下的 server component 載入皆套用。
 */
export default function LiffLoading() {
  return (
    <div className="mx-auto flex max-w-md flex-col gap-6 px-4 py-10">
      <LoadingStatus>{liffMessages.shell.initializing}</LoadingStatus>
      <EntryRecovery />
    </div>
  );
}
