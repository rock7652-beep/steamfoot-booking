import type {OperationGuide} from "./operation-guide-types";
export const steamfootNoticeGuides:OperationGuide[]=[{
  "id": "A17",
  "category": "booking",
  "title": "蒸足門市訊息在哪裡？如何標為已讀與回查？",
  "summary": "頂欄數位店長集中查看門市訊息；一般訊息已讀移入歷史，顧客需求另依處理狀態；不會修改預約或收款。",
  "answer": "點「數位店長」圖示切換最新消息／歷史訊息，展開核對預約；標為已讀只清除未讀提示，不表示完成服務或已收款。",
  "path": "後台右上角 → 數位店長｜門市提醒",
  "keywords": "蒸足 門市通知 後台異動通知 提示音 數位店長 數位管家 鈴鐺 小鈴噹 最新消息 歷史訊息 已讀 未讀 全部標為已讀 72小時 3天 10天 復原 待收款 尚欠 待核帳 顧客需求 待處理 處理中 已完成 開始處理 標為完成 重新開啟 AI轉達",
  "steps": [
    "核對目前門市，開啟數位店長並選最新消息或歷史訊息。",
    "展開一列核對姓名、服務時間與值班人員；需要時選查看預約，再返回原通知。",
    "點 ○ 後等待已讀儲存確認；需要時復原，或到歷史點 O 標為未讀。全部已讀涵蓋兩分頁的有效未讀訊息。",
    "提示音在面板右上角調整，依目前裝置與門市保留選擇。"
  ],
  "important": "標為已讀不改預約、出席、扣點、收款或客服結果；與 LINE 送達及通知偏好分開核對。",
  "success": "一般已讀訊息能在歷史回查，未完成顧客需求仍在最新；返回原預約或工作頁後，原篩選與草稿保留。",
  "details": [
    "蒸足「顧客需求」另有待處理／處理中／已完成狀態：未完成需求即使已讀或超過10天仍留在最新消息，標為完成後才進歷史並從完成日起顯示10天。○及全部標為已讀不會完成需求，因此最新消息可能仍有已讀需求；處理與重新開啟見REQ01。",
    "一般訊息的最新消息只列發布未滿 72 小時的未讀訊息；標為已讀後移到歷史訊息，滿 72 小時的未讀也進入歷史。自發布起最多顯示 10 天，已讀、取消已讀及重讀都不延長期限；到期隱藏不代表刪除原業務紀錄或欠款結清。",
    "一般訊息逐筆點 ○ 標為已讀時可先移除該列，但顯示儲存中並非成功；確認後才可復原，失敗會還原。歷史內點 O 標為未讀，發布未滿 72 小時才回到最新；較舊訊息仍在歷史。結果未確認時先重新讀取核對。",
    "「全部標為已讀」涵蓋目前門市有效期內兩個分頁的未讀訊息，不限目前這一頁；成功確認後一般未讀訊息移出最新並回第一頁，未完成顧客需求仍保留，再讀取校正，歷史訊息保留至原到期時間。它不代表付款、客服或預約已完成。",
    "入口只顯示圖示，滑鼠提示及面板名稱是「數位店長｜門市提醒」；角標是有效期內未讀數，包含已滿 3 天仍未讀的歷史訊息。數量未知時不顯示假的零筆。約每 60 秒及切回視窗核對，不是即時推播；清單在開啟時才讀取，由新到舊，每頁最多 50 筆。",
    "後台持續接收門市提醒，不受店長個人 LINE 偏好控制。提示音只控制目前裝置與門市，採雙音且需瀏覽器先有互動；第一次載入既有訊息不響鈴，裝置靜音或自動播放限制仍可能無聲。",
    "完成服務、未到及恢復預約／恢復上課不另發面板提醒，既有同類訊息也不列入清單或未讀數；預約、出席、扣堂與 LINE 的原規則不因此改變。",
    "「待收款」與「待核帳」不同；有付款查閱權限才顯示尚欠金額與收款入口。收齊、免收或取消應收後，下一次核對解除待收款；已接受的單次／體驗最終收款不把原價差額當欠款，音樂學費依原分次收款帳核對。未確認的收款先查原請求，不重收。",
    "通知為同店共用；查看需預約檢視權限，標為已讀需預約修改權限，子店唯讀不能標記。原業務的付款或顧客資料權限另行核對。",
    "同一預約收斂為最新異動，連續改期保留原時間；新業務異動重新發布，單純已讀不刷新期限。"
  ],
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
    "src/components/admin/steamfoot-notice-setting.tsx",
    "src/server/actions/steamfoot-store-notices.ts",
    "prisma/migrations/20261021040000_steamfoot_store_notices/migration.sql",
    "src/lib/store-notice-lifecycle.ts",
    "src/server/services/store-receivable-notices.ts",
    "src/server/services/store-customer-request-notices.ts",
    "src/server/services/store-customer-requests.ts",
    "src/lib/customer-request-categories.ts"
  ]
}];
