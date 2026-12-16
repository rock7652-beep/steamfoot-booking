import type { OperationGuide } from "./operation-guide-types";

export const dailyOperationGuides20261211: OperationGuide[] = [
{
  "id": "CARE01", "publicHelp": false,
  "category": "care",
  "title": "AI 自動關懷如何開啟、停止與追蹤？",
  "summary": "蒸足提醒管理用一個開關自動挑選回店關懷對象，沿本店LINE發送；顧客狀況在顧客經營追蹤。",
  "answer": "先核對資格與發送規則，再切換AI自動關懷；開關即時儲存，成功以伺服器確認狀態為準。",
  "path": "設定 → 提醒管理 → 顧客通知 → AI自動關懷；顧客經營",
  "steps": [
    "確認目前蒸足門市已開通LINE通知與顧客經營，自己具business_hours.manage可寫權限。",
    "查看說明及發送規則，再切換「AI自動關懷」；送出中等待，不另按整頁儲存，失敗或結果未確認先重新讀取原狀態。",
    "展開「發送規則與最近紀錄」，按顧客和時間核對狀態與原因。有問候文字不代表已送出。",
    "到顧客經營看已送出、顧客回覆中、已預約或需要你處理；需停止後續發送時關閉原開關。"
  ],
  "important": "開啟即授權後續自動外發，不是試聊或訊息預覽。本輪指南驗收不切換、不發LINE；舊人工確認模式視為關閉，不沿舊文手動送出。",
  "details": [
    "目前僅蒸足「回店關懷」自動發送，取消後關懷尚未開放自動；顧客名單條件見F10，不把課程、美業或所有久未到店者當已支援。預設關閉，原未設定或舊人工確認不自動啟用。",
    "有本店AI數位管家資格時依顧客情況寫一則不含價格、優惠或療效的問候，計入共用AI用量；沒有AI資格、預算或時間不夠時使用固定問候，不要求店長另維護第二套提示。範例僅示意，並非已發送。",
    "只處理本店LINE已綁定且未停收者，會員預設接收、可隨時停收，不需另外同意。體驗後與回店關懷沿共用關懷接收設定，原類型停收及合併前舊顧客紀錄一併尊重；不把此設定擴大到預約／交易通知，也不教顧客前台逐步操作。",
    "每人30天最多1則、近7天已有其他自動通知不送，已有預約、安排後續追蹤或真人處理中不送；每位送出前重新核對資格與最新開關。台灣10:00至20:00發送，首次自動發送起14天觀察期每店每天最多5則，之後10則，計入本月通知額度。",
    "狀態保留近14天：未結需求優先標需要你處理，其次新預約、顧客回覆中，其他只顯示已送出；不把缺少回覆線索叫作未回覆。需要你處理者即使已有預約仍留在待關懷，脫離原提醒條件的追蹤紀錄仍可查。",
    "「未送出」表示這次略過。若原因是本店 LINE 查不到收件人（404），不能因此認定顧客封鎖或綁錯；查詢超過頻率限制（429）則是查詢太頻繁，請勿自行補發。",
    "AI 寫不出問候時可改用固定問候備援，仍須通過發送前檢查。請看紀錄是否為「已送出」；「已處理，等待結果」請稍後再查，「發送失敗（不自動重送）」請先核對原因。",
    "關閉停止後續發送，不收回已送訊息。發送失敗或結果未知不自動重送；近期紀錄與今日已送數分開核對，今天已送只計送達，不代表顧客已讀。"
  ],
  "keywords": "AI自動關懷 回店關懷 好久不見 開關 即時儲存 停收 觀察期 每日上限 需要你處理 最近紀錄 未送出 略過 查不到收件人 404 頻率限制 429 固定問候 備援 不自動重送",
  "modules": [
    "steamfoot"
  ],
  "permission": "business_hours.manage",
  "feature": "line_reminder",
  "sources": [
    "src/app/(dashboard)/dashboard/reminders/return-care-card.tsx",
    "src/server/actions/care-automation.ts",
    "src/lib/care-automation.ts",
    "src/server/services/care-automation.ts",
    "src/server/services/care-automation-writer.ts",
    "src/server/services/care-delivery-diagnostics.ts",
    "src/server/actions/care-consent.ts"
  ],
  "verification": "source-reviewed",
  "kind": "howto",
  "success": "能區分設定成功、已發送及顧客後續狀態，不把範例或測試視為正式已送。"
}
];
