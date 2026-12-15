import type { StoreLineRecipientProbe } from "@/lib/line";

// Classify only observed evidence. A 404 is not proof of blocking or a bad binding.
export function careRecipientSkipReason(probe: StoreLineRecipientProbe): string | null {
  if (probe.status === "COMPATIBLE") return null;
  if (probe.status === "INCOMPATIBLE") return "本店 LINE 查不到收件人（404）";
  const status = probe.httpStatus;
  if (status === null) {
    if (probe.cause === "BOT_CHECK") return "本店 LINE 官方帳號核對未通過";
    if (probe.cause === "NO_TOKEN") return "本店 LINE 未取得發送憑證";
    if (probe.cause === "FETCH") return "LINE 收件人查詢連線失敗";
    return "LINE 收件人查詢無法完成";
  }
  if (status === 401 || status === 403) return "LINE 收件人查詢未獲授權（" + status + "）";
  if (status === 429) return "LINE 收件人查詢超過頻率限制（429）";
  if (status >= 500) return "LINE 收件人查詢服務異常（" + status + "）";
  return "LINE 收件人查詢失敗（" + status + "）";
}

type Fallback = "DAILY_LIMIT" | "USAGE_RESERVATION_FAILED" | "DEADLINE" |
  "AI_UNAVAILABLE" | "AVAILABILITY_CHECK_FAILED" | "WRITER_EXCEPTION";

export function recordCareFallback(code: Fallback) {
  console.warn(JSON.stringify({ event: "care_ai_message", outcome: "fallback", code }));
}
