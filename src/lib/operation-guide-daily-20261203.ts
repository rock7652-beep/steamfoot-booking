import type {OperationGuide} from "./operation-guide-types";
export const dailyOperationGuides20261203:OperationGuide[]=[
  {
    "id": "HIST01",
    "title": "費率登錯與調薪如何分開處理？",
    "category": "money",
    "modules": [
      "course"
    ],
    "permission": "teacher.compensation.manage",
    "feature": null,
    "path": "授課人員 → ⋯ → 更正過去資料",
    "summary": "歷史更正只改指定人員／課程／期間，不改現行費率、營收或實際付款；已確認月結追加更正版，不覆蓋原版。原實收登錯仍從原交易更正，見FIN01。",
    "answer": "一般調薪或費率變動直接改數字儲存，只影響今天起適用課次；過去登錯才選「更正過去資料」。",
    "steps": [
      "一般調薪或費率變動直接改數字儲存，只影響今天起適用課次；過去登錯才選「更正過去資料」。",
      "指定授課人員、課程（可全部）、開始及結束日期，填更正計酬與原因，按「查看影響」。",
      "核對堂數、月份、前後授課費、差額、已付及尚應付／應扣回，再按「確認更正」；需改範圍先返回修改。"
    ],
    "details": [
      "歷史更正只改指定人員／課程／期間，不改現行費率、營收或實際付款；已確認月結追加更正版，不覆蓋原版。原實收登錯仍從原交易更正，見FIN01。",
      "限店主或總部，另需計酬管理、月結查閱與確認權限及本店教師財務範圍；沒有入口先查角色，不能從子店唯讀操作。",
      "結束日期不能在未來；超過1000堂須縮小期間。預覽時不寫入，課次或付款已變更需重新查看影響；結果未知沿原內容重試確認，不能另開一筆更正。"
    ],
    "important": "核對目前門市與實際權限；以成功結果及原紀錄確認，未確認不重複送出。",
    "success": "重開後內容與已確認結果一致，原業務與歷史證據可對應。",
    "sources": [
      "src/components/admin/course-fee-history-correction.tsx",
      "src/server/actions/course-fee-history-correction.ts",
      "src/server/services/course-fee-history-correction.ts"
    ],
    "keywords": "更正過去資料 歷史拆帳 調薪 升遷 查看影響 更正版 差額 已付",
    "kind": "howto",
    "verification": "source-reviewed"
  },
  {
  "id": "MEM01",
  "title": "如何查看或刪除 AI 記住的顧客偏好？",
  "category": "customers",
  "modules": [
    "steamfoot"
  ],
  "permission": "customer.read",
  "feature": "ai_butler",
  "path": "顧客資料 → 聯絡與通知 → AI 記住的偏好",
  "summary": "只保存顧客同意的稱呼與溝通方式；不是價格、權益、健康、付款或證件資料。180天未使用會清除，解除LINE連結或刪除顧客亦清除。",
  "answer": "開啟本店顧客資料，在「聯絡與通知」查看「AI 記住的偏好」及同意／保存日期。",
  "steps": [
    "開啟本店顧客資料，在「聯絡與通知」查看「AI 記住的偏好」及同意／保存日期。",
    "有顧客修改權限才可逐項刪除，或多筆時全部刪除；核對確認視窗後操作。"
  ],
  "details": [
    "只保存顧客同意的稱呼與溝通方式；不是價格、權益、健康、付款或證件資料。180天未使用會清除，解除LINE連結或刪除顧客亦清除。",
    "查閱需顧客檢視及門市AI資格；刪除另需顧客修改與本店範圍並有稽核。不代顧客新增同意，也不以偏好作預約授權。",
    "沒有偏好與讀取失敗分開核對；刪除只移除記憶，不刪預約或帳務，顧客之後可重新同意。",
    "常約時段與人數改從本店已驗證會員的近期預約紀錄即時歸納，不另存為需同意的偏好；本店本人資料、本人預約查詢工作權限仍須成立，取消／未到及其他店家紀錄不作習慣。它只是過去事實或推測，不代表這次指定日期、時間、人數、項目或人員；「老時間」不清楚時先確認，不按歷史自行新增預約。刪除AI記憶不刪原預約，也不消除由原紀錄歸納的習慣，兩種資料分開。"
  ],
  "important": "核對目前門市與實際權限；以成功結果及原紀錄確認，未確認不重複送出。",
  "success": "重開後內容與已確認結果一致，原業務與歷史證據可對應。",
  "sources": [
    "src/app/(dashboard)/dashboard/customers/[id]/ai-memory-section.tsx",
    "src/server/actions/customer-ai-memory.ts",
    "src/server/services/store-ai-customer-memory.ts",
    "src/server/services/store-ai-customer-habits.ts"
  ],
  "keywords": "AI記住的偏好 長期記憶 同意 刪除 常約時段 180天 會員習慣 預約紀錄 即時歸納 老時間 不當預約授權",
  "kind": "howto",
  "verification": "source-reviewed"
},
  {
  "id": "RPT01",
  "title": "AI 數位店長日報怎麼開啟，依誰的權限顯示？",
  "category": "care",
  "modules": [
    "steamfoot",
    "course",
    "beauty"
  ],
  "permission": "business_hours.manage",
  "feature": "ai_butler",
  "path": "提醒管理 → 店長通知 → 通知收件人 → AI 數位店長日報",
  "summary": "蒸足、課程與美業共用日報與待辦；依各模組資料及開啟者權限呈現，不因開啟立即發送。",
  "answer": "選正確門市與通知收件人，在「AI 數位店長日報」開啟，核對授權者名稱及是否包含營收。",
  "steps": [
    "選正確門市與通知收件人，在「AI 數位店長日報」開啟，核對授權者名稱及是否包含營收。",
    "開啟者以自己的後台權限授權該LINE收件人查看日報；不需要額外確認本人帳號或在LINE傳確認碼。"
  ],
  "details": [
    "日報預設關閉、與每日待辦偏好分開管理；已支援蒸足、課程與美業，需本店AI啟用；課程與美業另需LINE提醒資格，沿既有每日排程發送，不是開啟後立即發一則。",
    "內容包括昨日營收／服務、今日預約與空檔、顧客需求、即將到期方案與AI成果，按開啟者當下權限篩選。營收僅店主／總部並具交易權限與功能可見，無權限段落整段略過。",
    "每次發送再核對開啟者是否在職、仍有權限及本店範圍；失去身分不繼續送。收件人開關不等於AI資格，LINE停發與隔離預覽封鎖仍適用。發送紀錄亦依查看者權限遮蔽，不把收到日報當所有功能完成。",
    "蒸足日報與每日待辦皆開啟時，成功送達且已包含待辦的日報不再重複發另一則待辦；日報失敗、略過或未包含待辦時保留原待辦通知，不因AI異常吞掉待辦。只有待辦開啟者仍收原通知；開關與權限各自檢查。日報「查看待辦」直接開啟原門市提醒面板。",
    "日報顧客需求數、超過24小時與提醒中心沿同一需求來源；只根據實際結案更新，不把已讀當完成。各模組日報只取自身服務資料，不混用蒸足數字。",
    "蒸足日報的昨日營運依營業設定分辨公休／進修／特殊營業，公休且無紀錄顯示「公休日・未營業」。營收依營運報表口徑（交易業務日與現金簿收入），各區讀取失敗顯示「暫時無法取得」，不以0代替；今日列可預約時段、剩餘名額，公休卻有預約會提示核對。",
    "優先待辦列姓名、需求與下一步，依逾時、急迫與等待排序；與頂欄需求組內近期在上的排序不同。僅可對應同一事件者去重，一般付款需求才與同會員一筆待確認付款合併，其他需求不吞掉。蒸足關懷分列未使用（已預約／未安排），只對未安排堂數提出下一步；已預約不等於已使用。身體健康內容在LINE只標「身體狀況相關需求」，完整內容到後台查；金額仍按權限遮罩。AI成果分回覆、轉達、完成，有待辦才顯示「查看待辦」。",
    "課程及美業已接入共用AI數位店長日報；原提醒管理／店長通知中按實際資格顯示，預設關閉，依開啟者權限與原收件人偏好。課程昨日收款為扣除退款與作廢的淨額、出席及今日課堂沿首頁，方案快到期依原14天規則只列人數；美業營收沿營運報表淨額、服務人次沿首頁，方案快到期依顧客關懷原規則列人數。兩者沒有可靠公休或空位統計時略過該列，不能當0、未營業或套蒸足規則。",
    "美業每日待辦沿原待核帳方案／昨日未完成服務，併入共用摘要與日報發送流程；不多發一套通知。日報已成功帶待辦才抑制重複，失敗或略過仍保留原待辦；各模組仍依原LINE停發與偏好，單純開AI不恢復通知。"
  ],
  "important": "核對目前門市與實際權限；以成功結果及原紀錄確認，未確認不重複送出。",
  "success": "重開後內容與已確認結果一致，原業務與歷史證據可對應。",
  "sources": [
    "src/server/services/store-manager-report.ts",
    "src/server/services/manager-report-identity.ts",
    "src/server/actions/store-line-notification-recipients.ts",
    "src/server/services/daily-report-merge.ts",
    "src/server/services/daily-action-digest.ts",
    "src/lib/manager-notification-card.ts",
    "src/lib/manager-notification-preview.ts",
    "src/server/services/course-manager-report-metrics.ts",
    "src/server/services/beauty-manager-report-metrics.ts",
    "src/server/services/daily-todo.ts",
    "src/server/beauty/digital-manager-reminders.ts"
  ],
  "keywords": "AI數位店長日報 開啟者授權 本人確認 營收 每日待辦 日報合併待辦 查看待辦 不重複通知 日報 公休日 暫時無法取得 營運報表 顧客關懷 未安排 已預約 健康需求 權限遮罩 課程日報 美業日報 每日待辦 快到期人數 美業待辦 不重複發送",
  "kind": "howto",
  "verification": "source-reviewed"
},
  {
  "id": "BEAUTY14",
  "title": "美業方案的剩餘與到期提醒如何批次設定？",
  "category": "care",
  "modules": [
    "beauty"
  ],
  "permission": "business_hours.manage",
  "feature": "line_reminder",
  "path": "提醒管理 → 方案提醒 → 管理方案",
  "summary": "剩餘與到期分開設定，到期1–365天最多6個標籤；新增方案沿預設，明確個別值優先。批次全部／篩選／勾選涵蓋完整結果，不只目前60筆。",
  "answer": "按「管理方案」，先設全店預設的剩餘門檻與到期天數；美業單位為次。",
  "steps": [
    "按「管理方案」，先設全店預設的剩餘門檻與到期天數；美業單位為次。",
    "搜尋篩選或勾選方案，批次選不修改、設個別例外或恢復預設；核對影響範圍。",
    "看示意通知預覽與儲存摘要，再按「儲存全部修改」；成功後留在視窗核對。"
  ],
  "details": [
    "剩餘與到期分開設定，到期1–365天最多6個標籤；新增方案沿預設，明確個別值優先。批次全部／篩選／勾選涵蓋完整結果，不只目前60筆。",
    "關閉子視窗保留草稿、搜尋、篩選與位置；未儲存不生效，失敗保留輸入，資料已更新須重新核對。唯讀可搜尋預覽但不能儲存。",
    "儲存不立即發通知、不改餘額與期限；美業提高門檻或開啟剩餘提醒後，需起算後有卡片異動才判斷，避免補發舊低額度。美業方案提醒不受本店LINE通知總開關控制，不能以總開關關閉推定此提醒已停。",
    "儲存失敗時保留草稿並先核對原結果，不重送造成重複操作。手機確認摘要、儲存中及失敗時主按鈕應可到達；iPhone Safari聚焦後若仍放大或截斷，列為實機待驗，不以桌機模擬宣稱通過。"
  ],
  "important": "核對目前門市與實際權限；以成功結果及原紀錄確認，未確認不重複送出。",
  "success": "重開後內容與已確認結果一致，原業務與歷史證據可對應。",
  "sources": [
    "src/components/admin/plan-reminder-manager.tsx",
    "src/server/actions/beauty-reminders.ts",
    "src/server/beauty/care-reminders.ts",
    "src/lib/plan-reminder-rules.ts"
  ],
  "keywords": "管理方案 全店預設 個別例外 批次 到期 剩餘 次 示意資料",
  "kind": "howto",
  "verification": "source-reviewed"
}
];
