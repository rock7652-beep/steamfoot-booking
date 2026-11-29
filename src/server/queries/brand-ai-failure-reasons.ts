/**
 * Owner-facing reason for a brand AI message that was not answered, derived only
 * from stored diagnostics (stage/code). Never reads or shows message text.
 */
export type BrandAiUnsentReason = "line" | "validation" | "provider" | "protection" | "unknown";

export const BRAND_AI_UNSENT_REASON_LABEL: Record<BrandAiUnsentReason, string> = {
  line: "LINE 發送失敗",
  validation: "回答未通過正確性檢查（價格、網址或條款），系統未送出",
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
