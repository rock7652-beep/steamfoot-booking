import type { OperationGuide } from "./operation-guide-types";

export const dailyOperationGuides20261202: OperationGuide[] = [
  {
  "id": "REQ01",
  "category": "care",
  "title": "AI 轉達的顧客需求在哪裡處理與結案？",
  "summary": "在數位店長追蹤需求；可靠紀錄已完整滿足的項目自動結案，其餘由人員處理，已讀不等於完成。",
  "answer": "先核對最新需求與系統處理歷程；仍待處理的項目可「開始處理」，辦妥按「已處理」，誤傳或撤回按「無需處理」。",
  "path": "後台頂欄 → 數位店長｜門市提醒 → 最新消息 → 顧客需求",
  "keywords": "顧客需求 AI轉達 活動報名 優惠詢問 特殊需求 退費或客訴 其他需求 待處理 處理中 已完成 開始處理 標為完成 改回待處理 重新開啟 處理歷程 已讀 10天 真人客服與顧客需求 顧客需求 近期在上 已處理 無需處理 結案 復原 建議結案 24小時 自主解決 例外優惠 不重複轉達 處理中 暫停AI 閒置恢復 會員登入待確認 當面核對 確認碼 我來回覆 交還AI 真人接手 聯繫中 暫緩 美業顧客需求 共用提醒 權限 Provider切換 自動銜接 會員登入待核對 不重複通知 商機洽談 加盟合作 登入核對分類 限定舊綁定 部分完成 系統紀錄 已滿足需求 建議結案 工作進度 改期原時段 分期收款 自動結案 系統依紀錄確認完成 部分完成 可靠紀錄",
  "steps": [
    "確認門市，在最新消息上方展開顧客需求，核對摘要、日期、人數及處理歷程。",
    "先查看是否已有「系統（依紀錄確認完成）」結案歷程；仍待處理的項目依進度「開始處理」，辦妥按「已處理」，測試、誤傳或撤回按「無需處理」。",
    "成功後移至歷史；誤按可在底部或歷史按「復原」，回到結案前狀態。"
  ],
  "important": "記錄需求、標為已讀、LINE通知成功與業務辦妥是不同結果；活動報名、退款及例外權益仍由門市按原流程確認，不能只按完成就當交易成功。",
  "details": [
    "顧客補充同一未完成需求時保留原項目及處理狀態，回到未讀；處理中不會自動退回待處理。處理歷程保留先前需求內容與狀態變更，最多20筆，先核對最新摘要再處理。",
    "查看需booking.read，變更狀態另需booking.update與目前門市可寫；顧客個資另受customer.read限制。切店、無權限或資料已更新時重新讀取核對，不能用舊畫面覆蓋同事或顧客的新版本。",
    "需求由活動報名、優惠詢問、特殊需求、退費或客訴及其他需求分類呈現；AI轉達不會暫停服務，明確要求真人另走真人接手。LINE沿用「真人客服與顧客需求」偏好，不另設開關，關LINE不會完成或刪除需求。",
    "完成後可回查不表示永久顯示；需求資料180天清理由完成時間判斷，只清已完成且達期限者，未完成需求不因此刪除。",
    "蒸足、課程與美業的「最新消息」上方獨立列顧客需求，待處理先於處理中，各組依需求建立時間近期在上；超過24小時標示仍保留。不是等最久先排，也不因一般通知換頁而混入；顯示不完會提示另有幾筆，結案後依序顯示。未結案即使已讀或超過10天仍保留。",
    "展開需求可「開始處理」，辦妥按「已處理」；測試、重複、誤傳或撤回按「無需處理」，不必填原因或再確認。成功後收合移至歷史，底部顯示姓名與結果；誤按「復原」回到結案前的待處理或處理中，重新進入置頂區。失敗或結果未知不顯示成功。",
    "一般通知的已讀與需求結案分開；全部標為已讀不會把需求結案。已結案需求於歷史保留完成日起10天，原處理歷程與操作者保留；衝突先重新核對，不覆蓋同事新結果。",
    "AI優先以本店有效知識與工具解決公開價格、一般優惠與可處理的需求；不確定時先釐清，需人工、超權限或無法確認才轉達。明確要真人或客訴仍可轉達；圖文選單固定按鈕文字不單獨建立需求，已回答的一般優惠追問不重複轉達。",
    "人員將同一顧客需求設為「處理中」後，AI依既有真人接手設定暫停該顧客：手動模式等人員結案，自動模式依顧客活動與人員更新及閒置時間恢復。單純待處理不等於人工接手；一般已讀也不控制對話。系統看不到OA後台人工回覆，不假稱能自動偵測。",
    "蒸足會員登入待核對以獨立「會員登入待核對」提醒呈現。由具customer.update與本店可寫權限的人員到顧客詳情「會員登入待確認」，當面核對本人與顧客手機確認碼後確認；核准只限原申請、通道與顧客，不等於通知已綁定或當場建立登入。身分、電話、歸屬衝突或逾時須重讀核對，不用通知電話自助核准。顧客下次重新開啟時由系統續接，不必要求重填已核准資料。獨立Provider仍沿本店流程，不借中央流程放行。",
    "店長收到的既有LINE通知，在本店AI已開啟且具LINE自動回覆資格、能對應該顧客時，可能提供「我來回覆／交還 AI」。這是店長LINE通知上的操作，不是後台新增頂欄入口；後台仍從原需求與LINE自動回覆名單處理。按我來回覆會建立或接續同一顧客真人案件為聯繫中；交還AI將真人案件暫緩，AI接續顧客下一則訊息，不立即補回全部舊訊息。只限同店啟用中已綁通知收件人；過期、舊版衝突或失敗先查原案件，不視為成功。處理中需求與其他暫停條件仍須依原設定解除。",
    "美業也使用原頂欄「數位店長｜門市提醒」追蹤顧客需求，沿共用置頂、已讀、已處理／無需處理、復原及歷程規則。查閱、狀態變更與個資仍依本店booking.read／booking.update、customer.read與可寫範圍，無顧客權限不顯示需求個資。美業需求操作稽核記為共用店務，不把它寫成蒸足交易。",
    "切換至本店LINE Provider後，系統能證明是原已驗證會員時，會銜接原會員與權益，不要求重綁、人工核對或另建顧客；電話或可轉傳連結仍不單獨作身分證據。無法證明或有衝突才進「會員登入待核對」，與AI顧客需求分開、不計日報需求。重複申請沿同店同顧客提醒更新，不重複通知；人員允許登入或會員完成登入後自動結案，但若仍有其他未核對申請則保留。未核對申請與通知連結各沿原期限，不用反覆解除綁定。",
    "加盟或合作意願可由AI記為原「其他」需求，摘要以「商機洽談：」標示；日報下一步由負責人聯繫了解需求，不新增商機分類或表示合作已核准。一般詢問仍先依本店知識回答，不為每次追問重建需求。",
    "會員登入核對提醒仍屬獨立分類，資料庫分類限制須支援該分類；提醒沒出現不代表會員沒有申請，先核對原申請與系統紀錄，不重建顧客或重發通知。2026/12/6既有三店指定舊綁定已由另案授權改為門市信任來源；這是限定資料修正，不是所有未知來源、PHONE或CHAT一律免核對。",
    "蒸足、課程（運動／音樂）與美業共用需求進度核對；系統依同店、同會員、提出需求後仍有效的預約、購買或退款紀錄提示，不靠顧客說「已完成」或相似日期金額猜測。資料不完整、未綁會員、舊需求沒有足夠可核對資訊或無查看權限時，由人員查原紀錄確認，不把沒有提示當沒有處理。",
    "已記錄的結構化需求項目，全部能由同店同會員的有效新增／改期／取消、購買或退款紀錄確認完成時，系統自動標為已處理，歷程顯示「系統（依紀錄確認完成）」，不必再請店長重複結案。查詢需求清單、AI接續服務或產生日報時都可能核對；只同步該需求原提醒為已讀，不新增通知、不再次執行店務，也不代表已人工回覆。",
    "改期須核對原時段與新時段，只有新增新預約而舊預約仍在不算全部完成；未到不是取消。購買／退款進度與金額另需交易查看權限，分期收款不當作多張卡；不能用其他需求的一筆紀錄重複算成多筆已完成。多項或擇一需求仍核對完整範圍；退款、延期及例外資格不由提示自動核准。",
    "只完成部分、缺少可核對的結構化項目、未綁會員、展延或其他無法由權威紀錄證明的需求仍保留，先核對剩餘事項再手動結案。LINE回覆、貼圖或口頭說完成都不是自動結案依據。人員或顧客在核對後更新的需求會保留新版本；失敗不假稱成功，復原後若原紀錄仍完整滿足需求，後續核對仍可能再次自動結案。"
  ],
  "success": "目前門市的需求內容、處理狀態與歷程一致；結案可在歷史查到，沒有把已讀或已轉達當業務完成。",
  "modules": [
    "steamfoot",
    "course",
    "beauty"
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
    "src/server/services/liff-login-recovery.ts",
    "src/server/services/ai-conversation-ownership.ts",
    "src/server/actions/beauty-store-notices.ts",
    "src/server/services/store-notice-center.ts",
    "src/server/services/store-operation-module.ts",
    "src/server/services/store-provider-login-link.ts",
    "prisma/migrations/20261206090000_store_customer_request_login_review_category/migration.sql",
    "src/server/services/store-customer-request-progress.ts",
    "src/server/services/store-customer-request-operations.ts",
    "src/server/services/store-customer-request-items.ts",
    "src/server/services/store-customer-request-autoclose.ts"
  ]
}
];
