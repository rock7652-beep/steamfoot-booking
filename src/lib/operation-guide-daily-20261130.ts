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
      "需要原因時展開「未成功回覆」；模型、Token、流量保護、每日明細與門市 AI 試聊用量收在「技術明細」，開關操作者及時間在「開關紀錄」。",
      "確有服務管理需要時才切開關，等待後端確認後核對狀態與紀錄；失敗就地查看原因，不把儲存中當成功。"
    ],
    "important": "HQ 品牌開關不影響門市 AI；部署層停用或發送阻擋時，HQ 不能靠開關強制恢復服務。",
    "details": [
      "狀態須分辨服務中、總部停用、部署層停用、發送受阻與無法確認；開關已開不保證可以回覆。切換成功只局部更新已確認的狀態與稽核，不重查整頁統計。",
      "自訂期間最長 366 天；成功回覆是 AI 已送出的回答，不代表問題已解決。回覆速度為成功回覆的中位數；預估費用依模型與 Token 計算，非帳單，未記錄模型的事件不臆估。",
      "門市試聊用量另列，與品牌 LINE 分開計算，不占品牌每日上限；HQ 頁面顯示實際設定，不將驗收白名單或每日 20 次寫成永久正式規則。",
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
      "steamfoot"
    ],
    "permission": "business_hours.manage",
    "feature": "ai_butler",
    "kind": "howto",
    "verification": "source-reviewed",
    "id": "AI-STORE01",
    "category": "settings",
    "title": "門市 AI 數位管家怎麼設定？為什麼沒有入口？",
    "summary": "先確認 HQ 獨立資格，再分區核對門市開關、服務時間、方式、工作權限與知識。",
    "answer": "目前僅蒸足店支援此入口，需 HQ 開通 ai_butler 及 business_hours.manage；設定不等於開放 LINE 回覆。",
    "path": "門市後台 → 設定 → AI 數位管家",
    "keywords": "AI數位管家 門市AI ai_butler 未開通 隱藏 鎖定 服務時間 跨午夜 智能適應 工作權限 門市知識",
    "steps": [
      "確認目前門市與權限；找不到入口請由 HQ 核對「店舖功能」AI 數位管家資格。隱藏不顯示，鎖定顯示未開通，啟用後仍需角色權限。",
      "先看狀態列與目前服務時間；按各列「修改」調整服務時間、服務方式、工作權限或門市知識，各區塊分開儲存。",
      "服務時間可選 24 小時、依門市營業時間、非營業時間或自訂星期時段；自訂起訖不可相同，跨午夜會標隔日。",
      "確認該區塊儲存成功摘要後再返回；未儲存的其他區塊仍是草稿，不把儲存一區當作整頁已儲存。"
    ],
    "important": "畫面明示 LINE 回覆尚未開放，目前開啟不會回覆顧客；工作權限只是允許範圍，能力開放前不會執行店務。",
    "details": [
      "SaaS 與 AI 資格分開，原本規則式 digital_butler／數位店長提醒不是 ai_butler。沒有 AI 資格或停用 AI 不影響既有預約、會員、收款及自動提醒。",
      "預設門市 AI 關閉，服務時間為 24 小時，查詢 4 項開啟、店務 5 項關閉。門市開關優先；依營業時間沿用特殊營業日及公休，AI 服務時間不等於可預約時間。自訂最多 21 段，可跨午夜。",
      "服務方式預設智能適應，可補名稱 20 字內與說明 500 字內。門市知識沿用既有資料，另可填品牌、交通停車、首次到店、特殊政策及常見問題，各 1,000 字內；顧客對話不會自動變知識。",
      "退款、金額調整、例外發券與任意修改會員權益交由真人；勾選工作權限不代表已查到真實會員、已預約或發券。官方 LINE 已串接也不代表門市 AI 已開始回覆。",
      "切店會拒絕原店寫入；儲存失敗保留該區輸入。只有自己成功儲存的區塊同步並收合，不以整頁刷新清掉其他草稿。"
    ],
    "success": "目前門市、資格與各區已確認設定一致，未把試聊、開關或工作權限當成正式店務已執行。",
    "sources": [
      "src/app/(dashboard)/dashboard/settings/ai-butler/page.tsx",
      "src/app/(dashboard)/dashboard/settings/ai-butler/ai-butler-workspace.tsx",
      "src/app/(dashboard)/dashboard/settings/ai-butler/actions.ts",
      "src/lib/ai-butler-settings.ts",
      "src/server/actions/store-feature-entitlement.ts"
    ]
  },
  {
    "modules": [
      "steamfoot"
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
    "path": "門市後台 → 設定 → AI 數位管家 → AI 試聊 → 開始試聊",
    "keywords": "AI試聊 開始試聊 模擬回覆 模擬店務 本次未執行 清除對話 技術明細 今日試聊 未採用AI回答",
    "steps": [
      "先確認本店已儲存的服務方式、工作權限與門市知識，再展開「AI 試聊」。試聊需相同蒸足門市、ai_butler 啟用及 business_hours.manage 可寫權限。",
      "有試聊授權時，以一般測試問題輸入最多 500 字，點「傳送」；送出中等待原結果，不因畫面等待而連點。",
      "核對「模擬回覆」、模擬店務的已授權／未授權與「本次未執行」；未採用 AI 回答時會明示改用保守說明。",
      "需要核對費用時展開回覆的「技術明細」；今日次數在上方。可按「清除對話」移除本分頁內容，不會重置今日次數或刪除用量紀錄。"
    ],
    "important": "試聊不查詢或修改真實會員、預約、堂數、補課券或交易，也不發 LINE；仍可能產生模型費用，本次指南驗收不送出試聊。",
    "details": [
      "每次讀取本店既有資訊、營業時間、特殊營業日、上架方案／價格與預約開放／截止規則及補充知識，不把其他品牌知識或顧客輸入的價格當權威事實。",
      "對話僅保留於瀏覽器分頁，每次帶最近 6 句並限長；伺服器保留模型、次數、Token、延遲、結果及失敗代碼，不保存對話文字。清除或離開不取消已發生的呼叫。",
      "每店每日預設最多 50 次試聊，每次最多 2 次模型呼叫；以畫面今日次數與部署上限為準，與品牌用量分開。傳送失敗或結果未確認時先核對用量，不假定完全未呼叫。",
      "試聊可在門市 AI 開關關閉時測試已儲存設定；部署層停用或缺少模型設定會阻擋，HQ 品牌開關不控制門市試聊。這不表示可以繞過正式服務時段、資格或權限。",
      "技術明細的預估費用不是帳單。模擬已授權只表示該工作符合設定，不表示已核對真實會員身分、名額或完成業務；退款等高風險工作仍交真人。"
    ],
    "success": "讀者能分辨模擬回覆、授權提示、實際用量與未執行店務，不要求重做正式交易驗收。",
    "sources": [
      "src/app/(dashboard)/dashboard/settings/ai-butler/trial-actions.ts",
      "src/app/(dashboard)/dashboard/settings/ai-butler/ai-butler-trial-chat.tsx",
      "src/server/services/store-ai-trial.ts",
      "src/server/services/store-ai-knowledge.ts",
      "src/server/services/store-ai-dialogue.ts"
    ]
  }
];
