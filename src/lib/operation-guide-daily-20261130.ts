import type { OperationGuide } from "./operation-guide-types";
export const dailyOperationGuides20261130: OperationGuide[] = [
  {
    "modules": [
      "steamfoot",
      "course",
      "beauty"
    ],
    "permission": "audit.read",
    "feature": null,
    "kind": "howto",
    "verification": "source-reviewed",
    "id": "AI-HQ01",
    "category": "settings",
    "title": "總部如何查看品牌 AI 服務、開關與用量？",
    "summary": "在真實 HQ 視角查看服務狀態、期間成果及明細；開關只控制品牌 AI。",
    "answer": "先核對目前服務狀態與統計期間，再展開未成功回覆、技術明細或開關紀錄。",
    "path": "總部後台 → 品牌智能 AI／設定 → 品牌智能 AI",
    "keywords": "品牌智能AI 品牌AI 即時開關 服務成果 未成功回覆 技術明細 開關紀錄 預估費用 門市AI試聊用量",
    "steps": [
      "由 ADMIN 在真實 HQ 視角開啟「品牌智能 AI」；需 audit.read，店舖查看模式不可用。",
      "查看狀態及今日／本週／本月，或展開自訂日期查詢；核對收到訊息、成功回覆、回覆速度及預估費用。",
      "需要原因時展開「未成功回覆」；模型、Token、流量保護、每日明細與門市 AI 用量收在「技術明細」，開關操作者及時間在「開關紀錄」。",
      "確有服務管理需要時才切開關，等待後端確認後核對狀態與紀錄；失敗就地查看原因，不把儲存中當成功。"
    ],
    "important": "HQ 品牌開關不影響門市 AI；部署層停用或發送阻擋時，HQ 不能靠開關強制恢復服務。",
    "details": [
      "狀態須分辨服務中、總部停用、部署層停用、發送受阻與無法確認；開關已開不保證可以回覆。切換成功只局部更新已確認的狀態與稽核，不重查整頁統計。",
      "自訂期間最長 366 天；成功回覆是 AI 已送出的回答，不代表問題已解決。回覆速度為成功回覆的中位數；預估費用依模型與 Token 計算，非帳單，未記錄模型的事件不臆估。",
      "門市 AI 用量依官方 LINE／門市試聊通路分列對話次數、模型呼叫、Token與預估費用，與品牌 LINE 分開計算，不占品牌每日上限；HQ 頁面顯示實際設定，不將驗收白名單或每日 20 次寫成永久正式規則。",
      "未採用 AI 回答的保守說明、LINE 發送失敗及依規則交由專人處理分開判讀；轉請專人不代表真人已接手或問題已結案。",
      "本頁不提供修改模型金鑰、部署停止、白名單、配額或顧客交易的操作；不要為了指南驗收切換正式服務。"
    ],
    "success": "目前服務狀態、期間與紀錄能對應，統計定義清楚，沒有把開關或成功回覆當成交易完成。",
    "sources": [
      "src/app/(dashboard)/dashboard/settings/brand-ai/page.tsx",
      "src/app/(dashboard)/dashboard/settings/brand-ai/brand-ai-overview.tsx",
      "src/server/actions/brand-ai-control.ts",
      "src/server/services/brand-ai-control.ts",
      "src/server/queries/brand-ai-usage.ts"
    ]
  },
  {
  "modules": [
    "steamfoot",
    "course"
  ],
  "permission": "business_hours.manage",
  "feature": "ai_butler",
  "kind": "howto",
  "verification": "source-reviewed",
  "id": "AI-STORE01",
  "category": "settings",
  "title": "門市 AI 數位管家怎麼設定？為什麼沒有入口？",
  "summary": "先確認 HQ 獨立資格，再分區核對門市開關、服務時間、方式、工作權限與知識。",
  "answer": "蒸足與課程沿用同一AI設定；需本店ai_butler資格及營業設定管理權限，各模組只顯示已支援能力。",
  "path": "蒸足設定 → AI 數位管家；課程設定 → 通知 → AI 數位管家（右側面板）",
  "keywords": "AI數位管家 門市AI ai_butler 未開通 隱藏 鎖定 服務時間 跨午夜 智能適應 工作權限 門市知識 正式LINE 真人接手 手動恢復 自動恢復 閒置 臨時無法前來 智能確認 顧客需求 AI轉達 12小時內改期 部分改期 公告知識 備援 圖片 部分結果 人機接續 偏好記憶 課程AI 唯讀 查詢4項 工作權限 預設開啟 LINE自動回覆 課程AI 新增 改期 請假 取消 智能確認 音樂團體扣堂 自主解決 例外優惠 不重複轉達 處理中 暫停AI 閒置恢復 通知綁定來源 PHONE CHAT Provider 會員辨識 名稱 補充說明 預算 結果未知",
  "steps": [
    "確認目前門市與權限；找不到入口請由 HQ 核對「店舖功能」AI 數位管家資格。隱藏不顯示，鎖定顯示未開通，啟用後仍需角色權限。",
    "先看狀態列與目前服務時間；按各列「修改」調整服務時間、服務方式、工作權限或門市知識，各區塊分開儲存。",
    "服務時間可選 24 小時、依門市營業時間、非營業時間或自訂星期時段；自訂起訖不可相同，跨午夜會標隔日。",
    "確認該區塊儲存成功摘要後再返回；未儲存的其他區塊仍是草稿，不把儲存一區當作整頁已儲存。"
  ],
  "important": "門市開關開啟、在服務時段且官方 LINE 與部署可用時，AI 才處理其他功能未處理的一對一訊息；店務仍依會員身分、工作權限與既有規則。",
  "details": [
    "SaaS 與 AI 資格分開，原本規則式 digital_butler／數位店長提醒不是 ai_butler。沒有 AI 資格或停用 AI 不影響既有預約、會員、收款及自動提醒。",
    "服務方式預設智能適應，可補名稱 20 字內與說明 500 字內。門市知識沿用既有資料，另可填品牌、交通停車、首次到店、特殊政策及常見問題，各 1,000 字內；顧客對話不會自動變知識。",
    "退款、金額調整、例外發券與任意修改會員權益交由真人；勾選工作權限不代表已查到真實會員、已預約或發券。官方 LINE 串接、門市開關與服務時間需同時核對。",
    "切店會拒絕原店寫入；儲存失敗保留該區輸入。只有自己成功儲存的區塊同步並收合，不以整頁刷新清掉其他草稿。",
    "工作權限對應公開價格、即時時間與空位，以及已連結本店 LINE 會員的本人預約／有效權益查詢與授權店務；電話不是身分證據。未連結者引導至本店官方體驗／會員入口，不借別店連結，也不代填非會員體驗資料。",
    "蒸足的臨時無法前來可選通知店長決定、依門市規則扣堂並發補課券或只扣堂。原預約免費取消期限、補課券資格／效期仍依伺服器；原預約12小時內部分取消／減人、部分改期或整筆改期交店長決定，AI不先改人數或占用新時段，也不因轉達額外發券。具名同行者或補課券預約的人數異動目前也交門市處理；整筆臨時無法前來仍依所選門市規則，不把所有12小時內情境混為同一處理。",
    "蒸足已授權店務在需求明確且可免費撤回時可直接完成；扣堂、發券及失去免費取消資格等結果需後續訊息確認相同內容。模型回覆、預覽或等待都不代表完成，核對原預約與稽核，不重做一筆。",
    "「真人接手」可選手動結案後恢復，或人員已接手且顧客閒置後恢復（5～1440分鐘）。未處理案件不因逾時自動恢復；顧客新訊息重新計時，直接在 LINE OA 後台回覆無法被系統偵測。由「查看等待真人的顧客」到LINE 自動回覆名單處理。",
    "一般真人交接需門市LINE自動回覆資格與已上線流程；未開通不建立案件或假稱轉接。交接只暫停該顧客，其他人不受影響；恢復後仍檢查資格、門市開關、服務時間。",
    "需要人工的活動報名、個人例外優惠、特殊需求、退費或客訴等可由 AI 轉達成「顧客需求」，非會員也可提出；只代表需求已記錄，不代表活動已報名、退款或例外權益已核准。後台在數位店長展開並追蹤處理狀態，見REQ01；單純記錄待處理需求仍可繼續服務；人員開始處理後的暫停與恢復見REQ01。",
    "AI 可按需查本店長篇知識與有效圖片公告，公告設定見IMG01；查詢、預覽、文字承諾與工具已確認成功分開。即使回覆使用備援，仍只依實際完成結果核對，不因通知或回覆失敗重做已完成店務。",
    "正式LINE可與既有圖文選單／快速回覆共存；一般自由對話不被引導流程攔截。顧客圖片由同一門市AI接續理解，不儲存原圖；辨識不是身分或付款證據，不把圖片當核准價格。預算或驗證受阻時回覆工具已確認的部分結果，未完成部分不能宣稱成功，不重做已完成交易。",
    "AI可依系統紀錄接續門市對同一需求的處理；顧客偏好須同意才保存，後台查閱與刪除見MEM01。模型容量依動態預算管理，不把舊固定呼叫次數或測試配額當商業方案限制。",
    "尚未儲存過工作權限的蒸足門市，4項查詢及新增／改期／取消預設開啟；未到補課與晚到預設關閉。已儲存選擇保留，不會覆蓋原設定。門市AI總開關仍預設關閉；預設店務開啟不等於免驗身分或放寬原預約規則。",
    "課程已支援4項查詢及新增預約、改期、請假／取消，沿用會員專區既有服務與本店規則；不提供蒸足的未到補課、晚到與臨時無法前來政策設定。需本店專屬且不共用的設定OA與登入Provider，姓名電話不是身分證據；共用OA仍明確選店，未驗證只提供一般說明。",
    "課程課表可查範圍不代表可自行預約期間，仍依門市開放期間、指定制與停課規則；未開通或未開啟AI不因此自動生效。真人接手未開通時可轉成顧客需求，結果只說已記錄，不假稱已真人接手。",
    "原規則式「數位管家」現稱「LINE 自動回覆」，資格仍是digital_butler；AI數位管家為ai_butler、頂欄數位店長為門市提醒，三者分開，不重建入口。",
    "課程新增、改期與請假須具本人已驗證身分及對應工作權限，仍檢查自助開關、截止、名額、指定制、方案資格與餘額。需求明確且可免費撤回才直接完成；音樂團體課請假仍扣堂，因此新增／改期至該課也須先揭露實際後果，再於後續訊息確認。後果或截止變動須重新預覽，不以舊確認送出；同時同名課程無法分辨時不代選，改轉達門市。未開自助或過截止不由AI繞過，依原規則轉達。",
    "AI優先以本店有效知識與工具解決公開價格、一般優惠與可處理的需求；不確定時先釐清，需人工、超權限或無法確認才轉達。明確要真人或客訴仍可轉達；圖文選單固定按鈕文字不單獨建立需求，已回答的一般優惠追問不重複轉達。",
    "人員將同一顧客需求設為「處理中」後，AI依既有真人接手設定暫停該顧客：手動模式等人員結案，自動模式依顧客活動與人員更新及閒置時間恢復。單純待處理不等於人工接手；一般已讀也不控制對話。系統看不到OA後台人工回覆，不假稱能自動偵測。尚未合併的「我來回覆／交還AI」不列為現行按鈕。",
    "LINE已綁定通知不等於已證明會員身分。只傳電話、可轉傳的聊天連結（PHONE／CHAT）或未記錄來源，不單獨授予會員登入、AI本人資料或店務；可信來源或本人的已驗證LINE登入仍需後端核對。不同Provider的識別值不假定相同，不靠姓名電話覆蓋既有會員。",
    "數位管家名稱供顧客辨識；補充說明是服務語氣與偏好，不是必須逐字照念的固定歡迎詞。顧客自述預算不等於核准價格；已完成、已轉達與等待門市各需對應系統證據。結果未知先回查原紀錄，不把等待或備援當未成立而重做。"
  ],
  "success": "目前門市、資格與各區已確認設定一致，未把試聊、開關或工作權限當成正式店務已執行。",
  "sources": [
    "src/app/(dashboard)/dashboard/settings/ai-butler/page.tsx",
    "src/app/(dashboard)/dashboard/settings/ai-butler/ai-butler-workspace.tsx",
    "src/app/(dashboard)/dashboard/settings/ai-butler/actions.ts",
    "src/lib/ai-butler-settings.ts",
    "src/server/actions/store-feature-entitlement.ts",
    "src/server/services/store-ai-line.ts",
    "src/server/services/store-ai-customer-tools.ts",
    "src/server/services/store-ai-booking-tools.ts",
    "src/server/services/human-support-handoff.ts",
    "src/server/services/store-customer-requests.ts",
    "src/server/services/store-ai-knowledge-tool.ts",
    "src/server/services/brand-ai-provider.ts",
    "src/server/services/store-ai-tool-facts.ts",
    "src/server/services/store-ai-customer-image.ts",
    "src/server/services/store-ai-customer-memory.ts",
    "src/server/services/store-ai-module.ts",
    "src/server/services/store-ai-course-tools.ts",
    "src/server/services/store-ai-course-booking-tools.ts",
    "src/server/services/store-ai-operation.ts",
    "src/server/services/ai-customer-service-framework.ts",
    "src/server/services/line-link-trust.ts",
    "src/server/services/store-ai-dialogue.ts"
  ]
},
  {
  "modules": [
    "steamfoot",
    "course"
  ],
  "permission": "business_hours.manage",
  "feature": "ai_butler",
  "kind": "howto",
  "verification": "source-reviewed",
  "id": "AI-STORE02",
  "category": "settings",
  "title": "門市 AI 試聊會改顧客資料或發 LINE 嗎？",
  "summary": "試聊使用已儲存門市設定與知識模擬回答；不執行店務，但會呼叫模型並記錄用量。",
  "answer": "在 AI 數位管家的「AI 試聊」查看模擬回覆與工作權限提示；「本次未執行」不能當正式操作結果。",
  "path": "蒸足設定 → AI 數位管家；課程設定 → 通知 → AI 數位管家 → AI 試聊",
  "keywords": "AI試聊 開始試聊 模擬回覆 模擬店務 本次未執行 清除對話 技術明細 今日試聊 未採用AI回答 即時空位 現在時間 公開方案 圖片 部分結果 人機接續 偏好記憶 名稱 補充說明 預算 結果未知",
  "steps": [
    "先確認本店已儲存的服務方式、工作權限與門市知識，再展開「AI 試聊」。試聊需相同已支援模組門市、ai_butler 啟用及 business_hours.manage 可寫權限。",
    "有試聊授權時，以一般測試問題輸入最多 500 字，點「傳送」；送出中等待原結果，不因畫面等待而連點。",
    "核對「模擬回覆」、模擬店務的已授權／未授權與「本次未執行」；未採用 AI 回答時會明示改用保守說明。",
    "需要核對費用時展開回覆的「技術明細」；今日次數在上方。可按「清除對話」移除本分頁內容，不會重置今日次數或刪除用量紀錄。"
  ],
  "important": "試聊不查詢或修改真實會員、預約、堂數、補課券或交易，也不發 LINE；仍可能產生模型費用，本次指南驗收不送出試聊。",
  "details": [
    "每次讀取本店既有資訊、營業時間、特殊營業日、上架方案／價格與預約開放／截止規則及補充知識，不把其他品牌知識或顧客輸入的價格當權威事實。",
    "對話僅保留於瀏覽器分頁，每次帶最近 6 句並限長；伺服器保留模型、次數、Token、延遲、結果及失敗代碼，不保存對話文字。清除或離開不取消已發生的呼叫。",
    "試聊可在門市 AI 開關關閉時測試已儲存設定；部署層停用或缺少模型設定會阻擋，HQ 品牌開關不控制門市試聊。這不表示可以繞過正式服務時段、資格或權限。",
    "技術明細的預估費用不是帳單。模擬已授權只表示該工作符合設定，不表示已核對真實會員身分、名額或完成業務；退款等高風險工作仍交真人。",
    "目前試聊可用公開方案、現在時間及即時空位工具；仍是模擬店務，不讀真實本人預約／權益，不執行預約、改期、扣堂、發券或 LINE。正式 LINE 的已驗證會員工具與真人接手另依 AI-STORE01 核對，不能用試聊通過替代正式旅程驗收。",
    "正式LINE可與既有圖文選單／快速回覆共存；一般自由對話不被引導流程攔截。顧客圖片由同一門市AI接續理解，不儲存原圖；辨識不是身分或付款證據，不把圖片當核准價格。預算或驗證受阻時回覆工具已確認的部分結果，未完成部分不能宣稱成功，不重做已完成交易。",
    "AI可依系統紀錄接續門市對同一需求的處理；顧客偏好須同意才保存，後台查閱與刪除見MEM01。模型容量依動態預算管理，不把舊固定呼叫次數或測試配額當商業方案限制。",
    "課程試聊沿同一面板與共用AI核心，可模擬已支援的查詢與店務權限，但不執行真實店務；不把試聊或合成資料當正式LINE與真會員身分驗收。",
    "數位管家名稱供顧客辨識；補充說明是服務語氣與偏好，不是必須逐字照念的固定歡迎詞。顧客自述預算不等於核准價格；已完成、已轉達與等待門市各需對應系統證據。結果未知先回查原紀錄，不把等待或備援當未成立而重做。"
  ],
  "success": "讀者能分辨模擬回覆、授權提示、實際用量與未執行店務，不要求重做正式交易驗收。",
  "sources": [
    "src/app/(dashboard)/dashboard/settings/ai-butler/trial-actions.ts",
    "src/app/(dashboard)/dashboard/settings/ai-butler/ai-butler-trial-chat.tsx",
    "src/server/services/store-ai-trial.ts",
    "src/server/services/store-ai-knowledge.ts",
    "src/server/services/store-ai-dialogue.ts",
    "src/server/services/store-ai-tools.ts",
    "src/server/services/store-ai-tool-facts.ts",
    "src/server/services/store-ai-customer-image.ts",
    "src/server/services/store-ai-customer-memory.ts",
    "src/server/services/store-ai-module.ts",
    "src/server/services/store-ai-course-tools.ts",
    "src/app/(dashboard)/dashboard/settings/ai-butler/ai-butler-workspace.tsx",
    "src/server/services/brand-ai-provider.ts"
  ]
}
];
