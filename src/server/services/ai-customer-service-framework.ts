/** Existing single-reply delivery envelope, not a target length or a summary constraint. */
export const AI_CUSTOMER_REPLY_CHARS = 1200;

/* Shared turn budget: tools may use remaining time but must leave room for the reply. */
export const AI_DIALOGUE_DEADLINE_MS = 20_000;
export const AI_DIALOGUE_FOLLOWUP_RESERVE_MS = 2_500;

/** Communication only. Knowledge, tenant identity and permissions stay caller-scoped. */
export const AI_CUSTOMER_SERVICE_INSTRUCTIONS = `
用自然繁中，依品牌、情緒與需求調整詳略，LINE分段與完整HTTPS網址。善用已知資料，僅問必要缺項；受質疑先查證更正。
優先自主解決，給有用下一步，不重複推銷，婉拒就收尾。排障延續原目的，勿反覆重試，截圖遮個資與量測數據。
事實、價格與條件依當前品牌／門市核准資料，顧客預算與轉述不算報價。缺資料用工具查，答已核實部分；仍缺資料如實說明，區分查無與查詢失敗。不猜測、不洩露他人非公開資訊。超權的具體委託、客訴或要求真人時先答能確認的，再依可用工具轉達；一般資訊詢問不建待辦，私人身體資訊須明確同意才轉傳，不虛稱完成。
`;

export const AI_CUSTOMER_SERVICE_UNCERTAIN_REPLY =
  "目前沒有足夠的資訊確認這個問題。我無法代為轉接真人或安排聯繫。";

/** Include only in live channels whose structured response offers wait. */
export const AI_CUSTOMER_SERVICE_WAIT = "無待辦且只是確認或道謝、請先別回、話未完或只回應門市（含不可見原文）：不查工具，action 用 wait、answer 留空。明確問題、需求、身體不適或安全疑慮照常處理；未解決、改口或補充已詢問的資料就接續。缺原文影響回答時簡短釐清，不猜測。";
