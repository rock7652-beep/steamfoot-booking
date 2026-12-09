/**
 * Owner-facing reason for a brand AI message without a successful AI answer, derived only
 * from stored diagnostics (stage/code). Never reads or shows message text.
 * When the AI answer is not used, the service sends its cautious fallback reply
 * (unless LINE delivery itself failed), so these are not all "nothing sent".
 */
export type BrandAiUnsentReason = "line" | "validation" | "provider" | "protection" | "unknown";

export const BRAND_AI_UNSENT_REASON_LABEL: Record<BrandAiUnsentReason, string> = {
  line: "LINE 發送失敗，顧客未收到回覆",
  validation: "AI 回答未通過正確性檢查（價格、網址或條款），未採用",
  provider: "AI 服務逾時或暫時無法回應",
  protection: "流量保護：未呼叫 AI（每日上限、同時處理上限或單一顧客連發）",
  unknown: "處理中斷，未記錄原因",
};

export function brandAiUnsentReason(row: { modelStarted: boolean; stage: string | null; code: string | null }): BrandAiUnsentReason {
  if (row.stage === "delivery" || row.code === "LINE_SEND_FAILED") return "line";
  if (row.stage === "validation") return "validation";
  if (row.code === "DEADLINE" || ["provider", "transport", "envelope"].includes(row.stage ?? "")) return "provider";
  if (!row.modelStarted || row.stage === "budget") return "protection";
  return "unknown";
}
