import type { OperationGuide } from "./operation-guide-types";
export const dailyOperationGuides20261212: OperationGuide[] = [
  {
    "id": "MSG01", "publicHelp": false,
    "category": "settings",
    "title": "Messenger 如何連接粉專、確認測試及保留原服務？",
    "summary": "從本店 AI 數位管家查看連接狀態；授權、收發測試與啟用是分開的步驟。",
    "answer": "自助連接仍受開放範圍及本店資格限制；由粉專管理者在 Facebook 官方頁授權，不提供帳密給蒸管家。",
    "path": "本店設定 → AI 數位管家 → Facebook Messenger → 設定",
    "steps": [
      "確認本店AI數位管家已開通及自己有營業設定管理權限；看到自助連接尚未開放時，先由管理者核對開放狀態。",
      "在已開放環境按「授權 Facebook 粉專」，於Facebook官方頁自行登入，返回後按「選擇已授權粉專」，核對粉專名稱再連接。",
      "新連線按「開始收發測試」，十分鐘內從自己的Messenger傳送畫面測試碼給該粉專，再按「確認測試結果」；測試通過仍是尚未啟用。",
      "核對狀態後才按「開啟 Messenger」；若是現有服務的授權驗證，依下方原服務保留流程核對，不把原服務先停掉。"
    ],
    "important": "授權不會直接啟用AI。測試碼會觸發一次真實驗證回覆，開啟或停用也會影響服務；本輪指南驗收僅唯讀，不授權、不測試收發、不切開關、不撤銷整合。",
    "details": [
      "資格與角色權限各自檢查；自助連接需正式公開或指定審查店家與操作者均符合，還須平台設定完整及允許外部整合。程式有入口不等於Meta已審核通過或所有門市可用；本篇不是要求目前店家立即改連。",
      "已連接待測試、測試通過尚未啟用、已啟用分開顯示；空名單先確認粉專管理權限與官方授權，不借別店連線或交出Facebook密碼。",
      "既有粉專顯示需驗證新授權時，按「驗證現有粉專授權」，原連線持續服務且不先改訂閱。測試碼只顯示一次，可複製；依台灣時間的期限完成收發驗證，再確認結果及「套用已驗證授權」。驗證通過尚未套用不等於新授權已生效。",
      "遺失測試碼、失敗或逾時時取消驗證再重新授權；未完成、取消或逾時保留原連線。套用前系統再核對粉專與訂閱，失敗不能當成已切換；不要為驗證先停用原Messenger。",
      "「停用 Messenger」停止本店蒸管家回覆，不撤銷Facebook授權；Facebook「管理授權」移除商業整合可能影響同一帳號授權的其他粉專，須另行確認影響。撤銷及刪除回呼依平台流程處理，不在此建立前台教學。",
      "Messenger提醒改用本店有效授權憑證；有連線或收發驗證成功不代表完整AI問答、所有提醒或真人接手皆已驗收。未開放、憑證失效或結果不明時查原狀態，不重複發送驗證訊息。",
      "Messenger共用門市AI已接入受限試行：只對已核准的同一門市、粉專及單一身分提供服務，不代表所有已連接粉專或所有顧客均啟用。其他身分與原粉專服務維持既有流程；有訊息回音時可觸發安全暫停，不將回音本文當AI輸入。",
      "門市 AI 已關閉，為什麼指定測試者仍收到回覆？只有另行核准的單店、粉專和指定身分，才可能在指定設定版本下使用「測試」指令。這不代表全店已開啟。重新儲存門市 AI 設定後，舊測試版本會失效；請管理者核對，不要為了測試開啟全店服務。",
      "粉專收發測試的十分鐘與會員綁定不同。指定會員須驗證本人並明確同意，開過連結不算綁定。新綁定可跨日使用，每次仍核對身分與門市權限；解除綁定不會取消既有預約。",
      "單人試行中，新增、改期或取消的預覽不代表已辦妥。只認同一授權下最新預覽的五分鐘內有效確認按鈕，文字回「確認」不算。若回覆中斷，先查本店預約紀錄，避免重複代訂。",
      "一次性配對回覆或已簽署來源與洽詢時間記錄，只是受限驗證／來源證據，不會開啟AI、授予登入／會員權益或改回覆規則。店長不需另外建立洽詢入口；本篇不教前台配對逐步操作，不代替Meta或真機驗收。"
    ],
    "keywords": "Messenger Facebook 粉專 自助連接 授權 待測試 尚未啟用 已啟用 驗證現有粉專授權 原連線持續服務 複製測試碼 逾時 取消驗證 套用已驗證授權 停用 商業整合 撤銷 十分鐘 限定試行 單人試行 配對 不自動開AI 回音 洽詢來源 單人測試 關閉仍回覆 儲存後失效 會員綁定 解除綁定 五分鐘 預約預覽 快速回覆 文字確認",
    "modules": [
      "steamfoot",
      "course",
      "beauty"
    ],
    "permission": "business_hours.manage",
    "feature": "ai_butler",
    "sources": [
      "src/app/(dashboard)/dashboard/settings/ai-butler/page.tsx",
      "src/app/(dashboard)/dashboard/settings/ai-butler/messenger-connection-row.tsx",
      "src/server/services/store-channel-onboarding.ts",
      "src/server/services/messenger-legacy-migration.ts",
      "src/server/services/messenger-authorization-lifecycle.ts",
      "src/server/services/messenger-utility-reminder.ts",
      "src/server/services/store-ai-messenger.ts",
      "src/server/services/messenger-pilot.ts",
      "src/server/services/messenger-inquiry.ts",
      "src/app/api/messenger/webhook/route.ts",
      "src/server/services/messenger-private-test.ts",
      "src/server/services/store-ai-serving.ts",
      "src/server/services/messenger-member-session.ts",
      "src/server/services/messenger-member-turn.ts"
    ],
    "verification": "source-reviewed",
    "kind": "howto",
    "success": "能區分授權、收發測試、套用與啟用狀態，知道未完成驗證時原服務仍持續。"
  }
];
