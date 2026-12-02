import type { OperationGuide } from "./operation-guide-types";

export const dailyOperationGuides20261202: OperationGuide[] = [
  {
    "id": "REQ01",
    "category": "care",
    "title": "AI 轉達的顧客需求在哪裡處理與結案？",
    "summary": "在數位店長追蹤待處理、處理中與已完成；已讀不等於結案。",
    "answer": "開啟顧客需求並核對摘要、日期、人數及處理歷程，再依實際進度開始處理或標為完成。",
    "path": "蒸足後台頂欄 → 數位店長 → 顧客需求 → 展開項目",
    "keywords": "顧客需求 AI轉達 活動報名 優惠詢問 特殊需求 退費或客訴 其他需求 待處理 處理中 已完成 開始處理 標為完成 改回待處理 重新開啟 處理歷程 已讀 10天 真人客服與顧客需求",
    "steps": [
      "確認目前門市，從唯一頂欄數位店長開啟顧客需求，核對摘要、期望日期、人數及顧客資料；非會員可能只有顯示名稱。",
      "展開項目查看處理狀態與歷程；具預約修改權限者在待處理按「開始處理」，實際辦妥後按「標為完成」。處理中也可「改回待處理」。",
      "已完成項目從歷史訊息回查；需接續處理時按「重新開啟」回到處理中，再核對最新需求與同事的處理紀錄。"
    ],
    "important": "記錄需求、標為已讀、LINE通知成功與業務辦妥是不同結果；活動報名、退款及例外權益仍由門市按原流程確認，不能只按完成就當交易成功。",
    "details": [
      "未完成需求不受一般訊息72小時／10天到期規則移除，即使已讀仍留在最新消息；標為完成才移至歷史，自完成日起顯示10天。○與全部標為已讀只改已讀狀態，不會結案。",
      "顧客補充同一未完成需求時保留原項目及處理狀態，回到未讀；處理中不會自動退回待處理。處理歷程保留先前需求內容與狀態變更，最多20筆，先核對最新摘要再處理。",
      "查看需booking.read，變更狀態另需booking.update與目前門市可寫；顧客個資另受customer.read限制。切店、無權限或資料已更新時重新讀取核對，不能用舊畫面覆蓋同事或顧客的新版本。",
      "需求由活動報名、優惠詢問、特殊需求、退費或客訴及其他需求分類呈現；AI轉達不會暫停服務，明確要求真人另走真人接手。LINE沿用「真人客服與顧客需求」偏好，不另設開關，關LINE不會完成或刪除需求。",
      "完成後可回查不表示永久顯示；需求資料180天清理由完成時間判斷，只清已完成且達期限者，未完成需求不因此刪除。"
    ],
    "success": "目前門市的需求內容、處理狀態與歷程一致；結案可在歷史查到，沒有把已讀或已轉達當業務完成。",
    "modules": [
      "steamfoot"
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
      "src/app/api/cron/brand-ai-memory-cleanup/route.ts"
    ]
  }
];
