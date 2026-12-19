import type { OperationGuide } from "./operation-guide-types";
export const dailyOperationGuides20261201: OperationGuide[] = [
  {
  "id": "TRIAL-FEE01", "publicHelp": false,
  "category": "money",
  "title": "體驗拆帳要按體驗價還是單次原價，在哪裡設定？",
  "summary": "店家預設與單次收費例外分開；課程儲存只重算今天起適用體驗課，美業仍套用新增預約。",
  "answer": "先設定全店預設，再於有差異的單次收費選個別基準；實收與人員拆帳金額分開核對。",
  "path": "設定 → 收款與體驗 → 體驗拆帳基準；收費方式 → 單次收費 → 體驗拆帳基準",
  "keywords": "體驗拆帳基準 依體驗價 依單次課原價 依單次服務原價 沿用店家設定 音樂 運動 舞蹈 美業 快照 重算 未確認月結 歷史課次 待核對 個別例外 今天起 過去保留 歷史更正",
  "steps": [
    "確認正確門市與管理權限，展開「體驗拆帳基準」，選依體驗價或依單次課原價（美業顯示單次服務原價）。",
    "按儲存後核對收合摘要與結果；課程會顯示已重算堂數及缺少可用單次收費紀錄的待核對堂數。取消回復原值，失敗保留草稿，設定已有更新時重開核對，不直接覆蓋。",
    "單次收費項目可選沿用店家設定或個別例外；原價須是有效單次價格，不能拿多次方案總價充當單次原價。",
    "在原拆帳／月結核對基準、費率、實收及重算結果；結果待確認時先查原請求與課次，不重複送出。"
  ],
  "important": "拆帳基準不改顧客實收；一般儲存不再回算過去課次。歷史登錯請用HIST01指定範圍更正，調薪與歷史錯誤分開處理。",
  "details": [
    "比例拆帳才套基準，例如原價900、體驗實收800、60%時基準900為540、基準800為480；實收仍800。固定鐘點／每次固定費沿原規則，不因切基準變成百分比或同堂重複計費。",
    "需 staff.manage、目前門市可寫與訂閱資格；課程需開通音樂或運動並通過教師財務／月結確認範圍，美業沿原店長服務權限。HQ查看模式不能修改，個別收費仍另查收費管理資格。",
    "同頁其他未儲存草稿應保留。儲存結果待確認沿原請求核對，金額、權益與月結確認仍使用權威資料，不以畫面先變色當成功。",
    "全店預設依體驗價，個別收費明確例外優先；課程儲存時只核對今天起適用課次，保留過去課次與原月結。缺少有效單次體驗快照列待核對，不拿多次方案總價充當原價。美業仍只套新增預約。",
    "歷史拆帳錯誤由店主或總部在授課人員「更正過去資料」先看影響，再確認寫入；已確認月結保留原版並加更正版，已付金額保留，不自動補付或扣回。"
  ],
  "success": "課程重算與待核對堂數可回查到原課次，基準、費率、實收及未確認月結可對應；美業新增預約沿原快照。",
  "modules": [
    "course",
    "beauty"
  ],
  "permission": "staff.manage",
  "feature": null,
  "kind": "howto",
  "verification": "source-reviewed",
  "sources": [
    "src/lib/trial-fee-basis.ts",
    "src/app/(dashboard)/dashboard/courses/music-trial-fee-settings.tsx",
    "src/server/actions/course-settings.ts",
    "src/server/actions/beauty-trial-fee-basis.ts",
    "src/app/(dashboard)/dashboard/courses/course-profile-forms.tsx",
    "src/server/services/course-captured-teacher-fee.ts",
    "src/server/services/recalculate-course-trial-fees.ts",
    "src/server/services/course-teacher-fee.ts",
    "src/server/actions/course-fee-history-correction.ts"
  ]
}
];
