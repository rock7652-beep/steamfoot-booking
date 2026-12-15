import type { OperationGuide } from './operation-guide-types';
export const dailyOperationGuides20261031: OperationGuide[] = [
  {
  "id": "PM01", "publicHelp": false,
  "category": "plans",
  "title": "方案如何註銷，或延長／縮短期限？",
  "summary": "在原顧客方案面板管理，填原因並核對占用；註銷收回未用額度，不退款、不刪歷史。",
  "answer": "先核對原持有人、方案、剩餘及期限；管理操作就地完成，送出後重新讀取原結果。",
  "path": "顧客管理 → 原顧客總覽 → 方案卡右側 ⋯ → 調整期限／註銷方案",
  "keywords": "註銷方案 延長期限 縮短期限 原地管理 原請求 預約占用 不退款 跨模組 音樂 運動 蒸足 美業 同頁 日期格下方 更多操作 方案卡右側 更多操作 補登已服務 註銷次數 原卡 切換操作 已註銷 歷史收合",
  "steps": [
    "在正確方案卡核對名稱、可預約額度、期限及既有預約，再點右側「⋯」選「調整期限」或「註銷方案」。",
    "調整期限填新日期與原因；縮短不能截斷既有預約，各模組仍有日期限制。",
    "註銷前先處理預約占用，填原因確認；不為了註銷自行取消正式顧客預約。",
    "處理中不能重開或重送；結果未明只核對原請求，完成後重讀原方案與歷史。"
  ],
  "important": "註銷不是退款；保留收款及已使用紀錄。共用卡須能管理全部關聯學員，子店唯讀與權限不足不能操作。",
  "success": "新期限或註銷結果與原方案一致，沒有重複退款、補點或刪除歷史。",
  "details": [
    "部分註銷與補登請用「⋯」對應操作，詳見 PLAN-SESSION-ADJUST；蒸足不再提供直接設定剩餘堂數。補登與註銷扣額度，更正追加紀錄，不刪歷史。",
    "運動／音樂新期限不早於今天或建立日，且在未來十年內；美業日期依自身規則。蒸足沿用原期限編輯器，不因共用呈現改寫單位與日期規則。",
    "音樂手動指定期限成為權威期限，但既有補課與來源綁定權益保留原流程。",
    "並行異動若餘額、期限或狀態改變，重開核對；回覆遺失不代表失敗，沿用原請求不另註銷一次。",
    "四模組方案操作都在原卡下方展開，不換成整個方案詳情。未送出可切換操作，其他方案、網址與捲動保留；送出／結果待確認時禁止會卸載表單的搜尋、歷史收合及翻頁，原重試仍可用。已註銷方案保留使用紀錄，不提供重啟或修改。",
    "蒸足、音樂、運動與美業的堂數／次數方案皆以同份日期格核對，寬容器最多10格，窄容器自然換行；預約占用不填已用日期。共用方案只一份總進度，點日期看使用人，點數方案保留逐次明細。",
    "整份方案註銷仍按本表單填原因；不要與 E06 的購買取消／作廢混用。購買取消原因選填、可依原檢查在關帳後處理，不代表期限修改或整份註銷也可省略原因。"
  ],
  "modules": [
    "steamfoot",
    "course",
    "beauty"
  ],
  "permission": "wallet.adjust",
  "additionalPermissions": [
    "customer.read"
  ],
  "feature": null,
  "kind": "howto",
  "verification": "source-reviewed",
  "sources": [
    "src/components/admin/plan-management-controls.tsx",
    "src/server/services/steam-wallet-management.ts",
    "src/server/services/course-card-management.ts",
    "src/server/beauty/card-management.ts",
    "src/lib/plan-management.ts",
    "src/components/admin/plan-usage-grid.tsx",
    "src/components/admin/plan-grid-actions.tsx",
    "src/app/(dashboard)/dashboard/courses/member-workspace.tsx"
  ]
},
  {
  "id": "DM01", "publicHelp": false,
  "category": "care",
  "title": "數位店長的門市訊息與 LINE 通知有什麼不同？",
  "summary": "後台持續收集本店訊息；一般訊息依發布時間與已讀區分，蒸足顧客需求另依處理狀態；LINE另查送達。",
  "answer": "在數位店長核對顧客需求、待核帳、待收款及門市待辦；已讀只是回查狀態，原交易與客服仍要到對應資料處理。",
  "path": "後台頂欄 → 數位店長 → 最新消息／歷史訊息",
  "keywords": "數位店長 數位管家 AI區別 規則式提醒 鈴鐺 小鈴噹 最新消息 歷史訊息 已讀 未讀 全部標為已讀 72小時 3天 10天 復原 待收款 尚欠 待核帳 真人客服 催辦 續購需求 每日待辦 LINE獨立 AI待辦 真人接手 重複推播 需求摘要 顧客需求 待處理 處理中 已完成 開始處理 標為完成 重新開啟 AI轉達 AI數位店長日報 開啟者授權 顧客需求 近期在上 已處理 無需處理 結案 復原 建議結案 24小時 日報合併待辦 查看待辦 不重複通知 日報 公休日 暫時無法取得 營運報表 顧客關懷 未安排 已預約 健康需求 權限遮罩 美業顧客需求 共用提醒 權限 課程日報 美業日報 每日待辦 快到期人數",
  "steps": [
    "確認目前門市，開啟數位店長並核對發布時間與原業務對象。",
    "在最新消息或歷史訊息展開資料；依可見的查看入口查原預約、收款或顧客需求。",
    "逐筆或全部標為已讀後等待確認；回歷史查詢，原業務仍依專用流程完成。"
  ],
  "important": "LINE 總開關及個人偏好不控制後台數位店長；看得到訊息不表示有權限改原交易，已讀或到期也不代表帳款結清。",
  "success": "訊息、未讀數及原資料能對應，沒有把已讀、到期或讀取失敗當成付款完成。",
  "details": [
    "一般訊息的最新消息只列發布未滿 72 小時的未讀訊息；標為已讀後移到歷史訊息，滿 72 小時的未讀也進入歷史。自發布起最多顯示 10 天，已讀、取消已讀及重讀都不延長期限；到期隱藏不代表刪除原業務紀錄或欠款結清。",
    "一般訊息逐筆點 ○ 標為已讀時可先移除該列，但顯示儲存中並非成功；確認後才可復原，失敗會還原。歷史內點 O 標為未讀，發布未滿 72 小時才回到最新；較舊訊息仍在歷史。結果未確認時先重新讀取核對。",
    "「全部標為已讀」涵蓋目前門市有效期內兩個分頁的未讀訊息，不限目前這一頁；成功確認後一般未讀訊息移出最新並回第一頁，未完成顧客需求仍保留，再讀取校正，歷史訊息保留至原到期時間。它不代表付款、客服或預約已完成。",
    "入口只顯示圖示，滑鼠提示及面板名稱是「數位店長｜門市提醒」；角標是有效期內未讀數，包含已滿 3 天仍未讀的歷史訊息。數量未知時不顯示假的零筆。約每 60 秒及切回視窗核對，不是即時推播；清單在開啟時才讀取，由新到舊，每頁最多 50 筆。",
    "後台持續接收門市提醒，不受店長個人 LINE 偏好控制。提示音只控制目前裝置與門市，採雙音且需瀏覽器先有互動；第一次載入既有訊息不響鈴，裝置靜音或自動播放限制仍可能無聲。",
    "完成服務、未到及恢復預約／恢復上課不另發面板提醒，既有同類訊息也不列入清單或未讀數；預約、出席、扣堂與 LINE 的原規則不因此改變。",
    "「待收款」與「待核帳」不同；有付款查閱權限才顯示尚欠金額與收款入口。收齊、免收或取消應收後，下一次核對解除待收款；已接受的單次／體驗最終收款不把原價差額當欠款，音樂學費依原分次收款帳核對。未確認的收款先查原請求，不重收。",
    "顧客詢問、新名單、要求真人客服、催辦及明確續購需求沿共用面板查看。約 30 分鐘未指派的客服催辦會取代原待接手訊息，接手後解除；續購只來自明確回覆或表單，不憑低堂數、瀏覽行為猜測。",
    "同一筆應收只留一則，部分收款更新剩餘，不每日重新計時；處理原事件後依本店來源核對解除，保留原收款歷史。",
    "本篇數位店長是規則式門市提醒，與設定中的「AI 數位管家」及 HQ「品牌智能 AI」分開。AI 資格、服務時間、開關及試聊不會替代本面板或開啟停發中的 LINE 通知。",
    "蒸足、運動／音樂及美業沿用各自資料、權限與帳務規則；找不到訊息先分辨讀取失敗、已讀、到期、已解除與權限，不把面板當完整營運帳。",
    "門市 AI 完成取消、改期、人數異動等店務後沿用既有預約異動提醒與稽核，不再額外推播重複 AI 卡片；當日新預約依原通知規則。需要店長決定時沿既有真人客服通知與待辦，蒸足提醒顯示顧客／需求並開原預約。後續需求已由 AI 處理時舊待辦同步結案；通知失敗不重做店務。一般真人客服案件則在LINE 自動回覆名單處理，與預約待辦分開。",
    "已啟用AI數位管家的門市，每晚22:00自動回報，不再提供日報個別開關；完整／精簡版依通知收件人連結的本店後台帳號與即時權限，詳見RPT01。後台訊息與LINE送達仍分開核對。",
    "蒸足、課程與美業的「最新消息」上方獨立列顧客需求，待處理先於處理中，各組依需求建立時間近期在上；超過24小時標示仍保留。不是等最久先排，也不因一般通知換頁而混入；顯示不完會提示另有幾筆，結案後依序顯示。未結案即使已讀或超過10天仍保留。",
    "展開需求可「開始處理」，辦妥按「已處理」；測試、重複、誤傳或撤回按「無需處理」，不必填原因或再確認。成功後收合移至歷史，底部顯示姓名與結果；誤按「復原」回到結案前的待處理或處理中，重新進入置頂區。失敗或結果未知不顯示成功。",
    "「建議結案」只來自同一需求與會員可對應的實際系統紀錄，例如指定方案延期或指定日期取消，仍由人員確認；顧客說已付款、同顧客其他操作或無法證明的改期不算成功。結案不改款項、預約、方案，也不代表已通知顧客。",
    "一般通知的已讀與需求結案分開；全部標為已讀不會把需求結案。已結案需求於歷史保留完成日起10天，原處理歷程與操作者保留；衝突先重新核對，不覆蓋同事新結果。",
    "當晚日報送達且含待辦者，隔天上午9:00不另送每日待辦；失敗、略過或查不到送達時，按原每日待辦偏好發送，不因AI異常吞掉待辦。",
    "日報顧客需求數、超過24小時與提醒中心沿同一需求來源；只根據實際結案更新，不把已讀當完成。課程與美業已接入共用日報，各自只取本模組服務資料，不混用蒸足數字。",
    "日報的今日營運（截至22:00）依營業設定分辨公休／進修／特殊營業，公休且無紀錄顯示「公休日・未營業」。營收依營運報表口徑（交易業務日與現金簿收入），各區讀取失敗顯示「暫時無法取得」，不以0代替；明日列可預約時段、剩餘名額，公休卻有預約會提示核對。",
    "優先待辦列姓名、需求與下一步，依逾時、急迫與等待排序；與頂欄需求組內近期在上的排序不同。僅可對應同一事件者去重，一般付款需求才與同會員一筆待確認付款合併，其他需求不吞掉。關懷分列未使用（已預約／未安排），只對未安排堂數提出下一步；已預約不等於已使用。身體健康內容在LINE只標「身體狀況相關需求」，完整內容到後台查；金額仍按權限遮罩。AI成果分回覆、轉達、完成，有待辦才顯示「查看待辦」。",
    "美業也使用原頂欄「數位店長｜門市提醒」追蹤顧客需求，沿共用置頂、已讀、已處理／無需處理、復原及歷程規則。查閱、狀態變更與個資仍依本店booking.read／booking.update、customer.read與可寫範圍，無顧客權限不顯示需求個資。美業需求操作稽核記為共用店務，不把它寫成蒸足交易。",
    "已啟用AI數位管家的門市，每晚22:00自動回報，不再提供日報個別開關；完整／精簡版依通知收件人連結的本店後台帳號與即時權限，詳見RPT01。課程與美業沿各自今日營收與服務資料及明日預約；無可靠公休或空位時略過，不當0或套蒸足規則。"
  ],
  "modules": [
    "steamfoot",
    "course",
    "beauty"
  ],
  "permission": "booking.read",
  "feature": null,
  "kind": "explanation",
  "verification": "source-reviewed",
  "sources": [
    "src/server/services/digital-manager-notices.ts",
    "src/server/beauty/digital-manager-reminders.ts",
    "src/components/admin/store-notice-bell.tsx",
    "src/server/actions/course-digital-manager-notices.ts",
    "src/lib/store-notice-lifecycle.ts",
    "src/lib/digital-manager-demand.ts",
    "src/server/services/store-receivable-notices.ts",
    "src/server/actions/beauty-store-notices.ts",
    "src/server/services/store-manager-line-notifications.ts",
    "src/server/actions/steamfoot-store-notices.ts",
    "src/server/services/store-customer-request-notices.ts",
    "src/server/services/store-customer-requests.ts",
    "src/lib/customer-request-categories.ts",
    "src/lib/store-notice-requests.ts",
    "src/server/services/store-customer-request-evidence.ts",
    "src/server/services/daily-report-merge.ts",
    "src/server/services/daily-action-digest.ts",
    "src/server/services/store-manager-report.ts",
    "src/lib/manager-notification-card.ts",
    "src/lib/manager-notification-preview.ts",
    "src/server/services/store-notice-center.ts",
    "src/server/services/store-operation-module.ts",
    "src/server/services/course-manager-report-metrics.ts",
    "src/server/services/beauty-manager-report-metrics.ts",
    "src/server/services/daily-todo.ts"
  ]
}
];
