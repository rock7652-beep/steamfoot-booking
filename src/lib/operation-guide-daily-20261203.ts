import type {OperationGuide} from "./operation-guide-types";
export const dailyOperationGuides20261203:OperationGuide[]= [
  {
    "id": "HIST01", "publicHelp": false,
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
    "id": "MEM01", "publicHelp": false,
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
    "id": "RPT01", "publicHelp": false,
    "title": "AI 每晚22:00回報給誰？完整版與精簡版如何區分？",
    "category": "care",
    "modules": [
      "steamfoot",
      "course",
      "beauty"
    ],
    "permission": "business_hours.manage",
    "feature": "ai_butler",
    "path": "提醒管理 → 店長通知 → 通知收件人 → AI數位管家回報狀態",
    "summary": "AI數位管家自動回報今日營運、AI與關懷成果、待處理事項及明日預約；依收件人後台權限區分內容。",
    "answer": "已啟用AI數位管家的蒸足、課程與美業門市，每晚22:00（台灣時間）自動回報，不再提供日報個別開關。接收中且已綁LINE的通知人員，依其本店有效後台帳號與即時權限收取；未連結後台帳號只收筆數與狀態精簡版，不含營收、顧客姓名、需求內容或方案名單。詳見RPT01。",
    "steps": [
      "選正確門市，在通知收件人卡片核對接收中、LINE已綁定與日報狀態；不需尋找或另開日報開關。",
      "核對卡片顯示依誰的權限及是否包含營收；未連結本店後台帳號者為精簡版，不因綁定LINE就取得完整資料。",
      "核對每晚22:00後的發送紀錄；僅看到啟用狀態不代表訊息已送達，不以此觸發補送。"
    ],
    "details": [
      "已啟用AI數位管家的蒸足、課程與美業門市，每晚22:00（台灣時間）自動回報，不再提供日報個別開關。接收中且已綁LINE的通知人員，依其本店有效後台帳號與即時權限收取；未連結後台帳號只收筆數與狀態精簡版，不含營收、顧客姓名、需求內容或方案名單。詳見RPT01。",
      "統計截至當天22:00，之後仍營業的紀錄不列入當晚回報，不是完整日結。順序為今日營運、AI今日工作、今日關懷成果、尚未完成需店長處理、明日營運與預約；明日公休時另列下個營業日預約。",
      "原日報授權、通知人員原連結帳號，或與本店唯一啟用中在職後台帳號相同且已驗證的LINE，作為帳號連結依據；每次重查在職、帳號狀態、門市與權限。綁定不清楚或多人符合時不猜帳號，維持精簡版。",
      "課程門市收不到日報或每日待辦，先確認運動、音樂至少開通一項。兩項都未開通時，系統會略過這家店，不算發送失敗。蒸足與課程日報若只因 LINE 每月額度用完而失敗，不會當場再發一次，請先核對本店額度。",
      "當晚日報成功送達且包含待辦，隔天上午9:00不另送每日待辦；前晚失敗、略過、查不到送達時，仍依原每日待辦偏好處理。未啟用AI的店家維持上午9:00每日待辦，不因改名或新增文章自動啟用。",
      "日報顧客需求數、超過24小時與提醒中心沿同一需求來源；只根據實際結案更新，不把已讀當完成。各模組日報只取自身服務資料，不混用蒸足數字。",
      "優先待辦列姓名、需求與下一步，依逾時、急迫與等待排序；與頂欄需求組內近期在上的排序不同。僅可對應同一事件者去重，一般付款需求才與同會員一筆待確認付款合併，其他需求不吞掉。蒸足關懷分列未使用（已預約／未安排），只對未安排堂數提出下一步；已預約不等於已使用。未安排堂數多於到期前營業日或無法確認能否排完時，提醒先確認期限內使用可行性並討論安排，不自行建議展延。下一步依AI記錄的需求區分展延、預約或改期；涉及健康時只顯示需求類別或「身體狀況相關需求」，完整內容到後台查。電話、帳號及身分證號隱藏；金額仍按權限遮罩。AI成果分回覆、轉達、完成，有待辦才顯示「查看待辦」。",
      "課程與美業沿各自營收、服務與課堂資料，方案即將到期維持原規則；無可靠公休或空位統計時略過，不套蒸足規則或當0。LINE停發、資格與隔離預覽封鎖仍適用。",
      "日報AI成果可出現「知識不足／後台已有／權限限制／推理錯誤／工具異常」，沿原日報顯示，不新增入口或通知開關。知識缺口以近7天至少2位不同顧客、昨天有新發生的同類主題彙整，最多列3項；不是完整對話，也不把個人健康、電話或金額當知識主題。",
      "看到知識不足，先查原設定頁，沒有專屬欄位才補AI數位管家的「門市知識」；「後台已有」表示相關來源已存在，先改善原資料說明，不要重填第二套。「權限限制」由店長決定是否在原工作權限開放，不會自動啟用。",
      "推理錯誤或工具異常昨天至少2輪才提示；推理錯誤表示核對未通過後改送保守回覆，工具異常表示查詢或處理暫時失敗，不等於交易一定未成立。真人接手的安全暫停不當工具失敗。持續異常聯繫客服，先查原結果，不重做預約或收款；本輪沒有發送日報驗收。",
      "產生日報前先核對可自動結案的顧客需求：有結構化項目且同店本人權威紀錄已完整完成者，系統結案後不再當待辦。部分完成、展延或無足夠結構化證據的需求仍保留；若尚顯示「系統已有處理紀錄」，核對剩餘需求後在原提醒中心處理，不重做已辦店務。自動結案限制與歷程見REQ01。",
      "日報的購買／退款進度及金額依收件人所連結後台帳號的交易查看權限遮蔽；讀取失敗或無足夠證據不猜完成。需求已滿足不代表人工已回覆；只讀提示不會發起預約、退款、扣堂或多送通知。",
      "課程日報仍列待關懷人數，與顧客經營共用條件、每人一次；已安排或下次追蹤未到者不列待處理，近7天對應自動通知另外註明。最多附一項既有功能建議，同類至少隔7天，不會自動開啟功能。",
      "週日22:00日報（對應隔天週一）可列關懷後30天成果摘要，未滿觀察期或樣本不足時保留人數／觀察中，不猜百分比，也不宣稱關懷造成回流；詳查原營運分析的關懷後成果。LINE收不到的建議僅針對未綁定或需重綁，停收／封鎖不催綁，其他失敗交維運。",
      "蒸足日報的「今日顧客關懷成果」不把整份顧客名單算成待辦。看到「需要店長處理」時，請對照「尚未完成・需店長處理」的顧客需求，再到顧客經營的「需要處理」查詳情。可見內容依收件人權限而定。",
      "「今日AI自主關懷」列當天送出人數，固定模板備援不算 AI 撰寫。近 14 天的回覆、預約、回店、續購與停收各自計人，同一人可以同時算在多項。例如同一人先預約再回店，兩欄各計 1 位，不是 2 位顧客。略過與發送失敗另列，關懷後回店不表示一定是關懷促成。發送條件見 CARE01。"
    ],
    "important": "本輪驗收只讀日報狀態與文章，不新增或啟停收件人、不觸發日報、不改LINE或AI開關。",
    "success": "重開後內容與已確認結果一致，原業務與歷史證據可對應。",
    "sources": [
      "src/server/services/store-manager-report.ts",
      "src/server/services/manager-report-identity.ts",
      "src/server/actions/store-line-notification-recipients.ts",
      "src/server/services/daily-report-merge.ts",
      "src/lib/sports-production-store.ts",
      "src/server/services/daily-action-digest.ts",
      "src/lib/manager-notification-card.ts",
      "src/lib/manager-notification-preview.ts",
      "src/server/services/course-manager-report-metrics.ts",
      "src/server/services/beauty-manager-report-metrics.ts",
      "src/server/services/daily-todo.ts",
      "src/server/beauty/digital-manager-reminders.ts",
      "src/server/services/store-ai-knowledge-gaps.ts",
      "src/server/services/store-customer-request-progress.ts",
      "src/server/services/store-customer-request-operations.ts",
      "src/server/services/store-customer-request-autoclose.ts",
      "src/server/services/store-manager-report-guides.ts",
      "src/lib/store-manager-report-guides.ts",
      "src/server/queries/care-outcomes.ts",
      "src/lib/care-automation.ts",
      "src/server/services/care-automation.ts",
      "src/lib/manager-notification-preferences.ts"
    ],
    "keywords": "AI數位店長日報 開啟者授權 本人確認 營收 每日待辦 日報合併待辦 查看待辦 不重複通知 日報 公休日 暫時無法取得 營運報表 顧客關懷 未安排 已預約 健康需求 權限遮罩 課程日報 美業日報 每日待辦 快到期人數 美業待辦 不重複發送 知識不足 後台已有 權限限制 推理錯誤 工具異常 知識缺口 近7天 系統已有處理紀錄 部分完成 確認結案 不重做 交易查看權限 自動結案 需求下一步 期限內使用 營業日 敏感資訊 待關懷 功能建議 週一 關懷後成果 自動關懷追蹤 已送出 顧客回覆中 今日顧客關懷成果 需要店長處理 近14天關懷成果 每晚22:00 晚上十點 自動回報 完整版 精簡版 後台帳號 LINE相同 含營收 不設開關 今日營運 明日預約 課程模組未開通 沒收到日報 每月額度用完",
    "kind": "howto",
    "verification": "source-reviewed"
  },
  {
    "id": "BEAUTY14", "publicHelp": true,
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
