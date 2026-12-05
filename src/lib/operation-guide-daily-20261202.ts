import type { OperationGuide } from "./operation-guide-types";

export const dailyOperationGuides20261202: OperationGuide[] = [
  {
  "id": "REQ01",
  "category": "care",
  "title": "AI 轉達的顧客需求在哪裡處理與結案？",
  "summary": "在數位店長追蹤待處理、處理中與已完成；已讀不等於結案。",
  "answer": "依進度「開始處理」；辦妥按「已處理」，不需處理的測試、誤傳或撤回按「無需處理」。",
  "path": "後台頂欄 → 數位店長｜門市提醒 → 最新消息 → 顧客需求",
  "keywords": "顧客需求 AI轉達 活動報名 優惠詢問 特殊需求 退費或客訴 其他需求 待處理 處理中 已完成 開始處理 標為完成 改回待處理 重新開啟 處理歷程 已讀 10天 真人客服與顧客需求 顧客需求 近期在上 已處理 無需處理 結案 復原 建議結案 24小時 自主解決 例外優惠 不重複轉達 處理中 暫停AI 閒置恢復 會員登入待確認 當面核對 確認碼",
  "steps": [
    "確認門市，在最新消息上方展開顧客需求，核對摘要、日期、人數及處理歷程。",
    "依進度「開始處理」；辦妥按「已處理」，不需處理的測試、誤傳或撤回按「無需處理」。",
    "成功後移至歷史；誤按可在底部或歷史按「復原」，回到結案前狀態。"
  ],
  "important": "記錄需求、標為已讀、LINE通知成功與業務辦妥是不同結果；活動報名、退款及例外權益仍由門市按原流程確認，不能只按完成就當交易成功。",
  "details": [
    "顧客補充同一未完成需求時保留原項目及處理狀態，回到未讀；處理中不會自動退回待處理。處理歷程保留先前需求內容與狀態變更，最多20筆，先核對最新摘要再處理。",
    "查看需booking.read，變更狀態另需booking.update與目前門市可寫；顧客個資另受customer.read限制。切店、無權限或資料已更新時重新讀取核對，不能用舊畫面覆蓋同事或顧客的新版本。",
    "需求由活動報名、優惠詢問、特殊需求、退費或客訴及其他需求分類呈現；AI轉達不會暫停服務，明確要求真人另走真人接手。LINE沿用「真人客服與顧客需求」偏好，不另設開關，關LINE不會完成或刪除需求。",
    "完成後可回查不表示永久顯示；需求資料180天清理由完成時間判斷，只清已完成且達期限者，未完成需求不因此刪除。",
    "蒸足與課程的「最新消息」上方獨立列顧客需求，待處理先於處理中，各組依需求建立時間近期在上；超過24小時標示仍保留。不是等最久先排，也不因一般通知換頁而混入；顯示不完會提示另有幾筆，結案後依序顯示。未結案即使已讀或超過10天仍保留。",
    "展開需求可「開始處理」，辦妥按「已處理」；測試、重複、誤傳或撤回按「無需處理」，不必填原因或再確認。成功後收合移至歷史，底部顯示姓名與結果；誤按「復原」回到結案前的待處理或處理中，重新進入置頂區。失敗或結果未知不顯示成功。",
    "「建議結案」只來自同一需求與會員可對應的實際系統紀錄，例如指定方案延期或指定日期取消，仍由人員確認；顧客說已付款、同顧客其他操作或無法證明的改期不算成功。結案不改款項、預約、方案，也不代表已通知顧客。",
    "一般通知的已讀與需求結案分開；全部標為已讀不會把需求結案。已結案需求於歷史保留完成日起10天，原處理歷程與操作者保留；衝突先重新核對，不覆蓋同事新結果。",
    "AI優先以本店有效知識與工具解決公開價格、一般優惠與可處理的需求；不確定時先釐清，需人工、超權限或無法確認才轉達。明確要真人或客訴仍可轉達；圖文選單固定按鈕文字不單獨建立需求，已回答的一般優惠追問不重複轉達。",
    "人員將同一顧客需求設為「處理中」後，AI依既有真人接手設定暫停該顧客：手動模式等人員結案，自動模式依顧客活動與人員更新及閒置時間恢復。單純待處理不等於人工接手；一般已讀也不控制對話。系統看不到OA後台人工回覆，不假稱能自動偵測。尚未合併的「我來回覆／交還AI」不列為現行按鈕。",
    "蒸足會員登入待核對會進入既有顧客需求。由具customer.update與本店可寫權限的人員到顧客詳情「會員登入待確認」，當面核對本人與顧客手機確認碼後確認；核准只限原申請、通道與顧客，不等於通知已綁定或當場建立登入。身分、電話、歸屬衝突或逾時須重讀核對，不用通知電話自助核准。顧客下次重新開啟時由系統續接，不必要求重填已核准資料。獨立Provider仍沿本店流程，不借中央流程放行。"
  ],
  "success": "目前門市的需求內容、處理狀態與歷程一致；結案可在歷史查到，沒有把已讀或已轉達當業務完成。",
  "modules": [
    "steamfoot",
    "course"
  ],
  "permission": "booking.read",
  "feature": null,
  "kind": "howto",
  "verification": "source-reviewed",
  "sources": [
    "src/components/admin/steamfoot-store-notice-bell.tsx",
    "src/components/admin/store-notice-bell.tsx",
    "src/server/actions/steamfoot-store-notices.ts",
    "src/server/services/store-customer-requests.ts",
    "src/server/services/store-customer-request-notices.ts",
    "src/lib/customer-request-categories.ts",
    "src/app/api/cron/brand-ai-memory-cleanup/route.ts",
    "src/lib/store-notice-requests.ts",
    "src/server/services/store-customer-request-evidence.ts",
    "src/server/actions/course-digital-manager-notices.ts",
    "src/server/services/ai-customer-service-framework.ts",
    "src/server/services/store-ai-customer-tools.ts",
    "src/server/services/store-ai-line.ts",
    "src/server/services/liff-login-review-reminder.ts",
    "src/server/services/liff-login-recovery.ts"
  ]
}
];
