import type { OperationGuide } from "./operation-guide-types";

export const dailyOperationGuides20261009: OperationGuide[] = [
  {
    id: "C168", "publicHelp": true,
    category: "hours",
    title: "如何分開設定學員自行預約、請假與改期？",
    summary: "自行預約、請假與改期是三個獨立開關；關閉其中一項不會一起關閉其他項目，既有課表、預約、方案與順位保留。",
    answer: "在營業與預約分別設定「允許學員自行預約／請假／改期」並儲存；店家代操作、取消及帳務規則不變。",
    keywords: "允許學員自行預約 自行請假 自行改期 三個獨立開關 暫停預約 關閉預約 候補 自動遞補 恢復預約 取消截止 音樂團班請假扣堂",
    path: "設定 → 營業與預約 → 學員自行預約／請假／改期",
    steps: ["展開學員自助設定，分別核對自行預約、請假與改期，不要把其中一個開關當成總開關。", "調整需要的項目並按「儲存」；看到已儲存後重新開啟面板，確認三個值各自保持。", "需要恢復時只開啟對應項目；後續取消或名額變動才依原順位處理候補，不會因切換立即批次補跑。"],
    important: "關閉不會取消既有預約、重排候補、改方案額度或發通知。自行預約關閉時不再連帶禁止已開啟的請假或改期。",
    success: "後台設定列顯示正確開啟／關閉狀態，原有課表、預約與候補保留。",
    details: [
      "關閉自行預約不會連帶關閉已開放的請假、改期或退出候補；取消既有預約仍需依該流程檢查自行請假開關與截止時間，不能理解為永遠可取消。付款、核帳、收款及授課人員權限另依原規則。",
      "多人同行、具名共卡成員與體驗改期都套用同一個會員自助限制；店家後台代約仍依原權限與規則。",
      "音樂有方案預約的自行取消會依請假規則處理：個別／自組班不扣堂，團體班仍扣堂且不提供補課；三個開關不會改寫課型扣堂規則。改期依自己的開關核對，不當成請假。固定期課與補課改期仍可能需要門市協助。",
      "若提示設定已由其他人更新，重新整理確認目前狀態後再儲存，不要覆蓋較新的設定。"
    ],
    modules: ["course"],
    permission: "business_hours.manage",
    feature: null,
    sources: [
      "docs/course-self-booking-switch-20261008.md",
      "src/app/(dashboard)/dashboard/courses/course-self-booking-settings.tsx",
      "src/server/actions/course-settings.ts",
      "src/server/services/course-booking.ts"
    ],
    verification: "source-reviewed",
    kind: "howto"
  },
  {
    id: "I19", "publicHelp": false,
    category: "settings",
    title: "HQ 如何管理需求諮詢與體驗版開通申請？",
    summary: "同一入口分成需求諮詢與正式開通兩階段；先核對原始資料，再以人工方式關聯。",
    answer: "需求諮詢不會自動建店、發通知或與同名同電話資料合併；正式開通資料仍須另外提交並由 HQ 人工核對。",
    keywords: "HQ 諮詢 體驗申請 需求諮詢 正式開通 人工關聯 狀態 聯繫紀錄 原有 Sheet 歷史匯入 來源與編號 電話待核對 已補前導0 後台體驗 LINE LIFF 不必設定",
    path: "HQ → 店舖管理 → 諮詢與體驗申請",
    steps: ["用階段、狀態或搜尋篩選清單，核對店家、聯絡人、需求、狀態、下一步與原始送出時間。", "展開需求內容查看已填答欄位；完整編號與歷史匯入時間在「來源與編號」。電話標示待核對時，不要憑猜測撥打或補號。", "收到正式開通資料後核對完整編號再人工關聯；測試紀錄或暫不考慮者不要主動聯繫。"],
    important: "限 HQ ADMIN 且需 staff.manage。歷史 Sheet 僅在另行核准的固定批次人工匯入，不是全量自動同步；本頁不會自動建店、匹配或發外部通知。",
    success: "清單篩選與狀態正確，活動紀錄保留操作人與時間；人工關聯指向核對過的正式申請。",
    details: ["需求詳情省略未填答欄位；明確的否與 0 仍會顯示。少一欄不代表原資料遭刪除，需看原始內容與來源。", "正式開通後台體驗時，不再要求先完成 LINE 官方帳號、LIFF Channel 或入口網址設定；開通只建立可用的後台體驗與期限。需要顧客 LINE 入口或通知時，後續仍須另外設定並驗收。", "歷史資料分開顯示原始送出與實際匯入時間。清單上的已匯入筆數不代表所有歷史已處理；不要自行重跑或按姓名電話合併。", "歷史數值來源電話未核對時不提供一鍵撥打；只有已保存且符合原號碼前補 0 的核准修正才顯示已補前導0，不會自行改寫其他電話。", "變更搜尋、階段或狀態會重設頁碼及展開項目。未啟用或隔離資料庫未確認時依提示停止讀取，不假稱沒有收到資料。"],
    modules: ["steamfoot", "spa", "course"],
    permission: "staff.manage",
    feature: null,
    sources: ["src/app/hq/dashboard/trial-applications/consultation-list.tsx", "src/app/hq/dashboard/trial-applications/consultation-view.ts", "src/app/hq/dashboard/trial-applications/intake-detail-fields.tsx", "src/app/hq/dashboard/trial-applications/trial-application-list.tsx", "src/lib/consultation-legacy-import.ts"],
    verification: "source-reviewed",
    kind: "howto"
  }
];
