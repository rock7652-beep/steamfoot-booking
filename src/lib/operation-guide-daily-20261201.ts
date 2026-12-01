import type { OperationGuide } from "./operation-guide-types";
export const dailyOperationGuides20261201: OperationGuide[] = [
  {
    "id": "TRIAL-FEE01",
    "category": "money",
    "title": "體驗拆帳要按體驗價還是單次原價，在哪裡設定？",
    "summary": "音樂、運動／舞蹈與美業共用店家預設及收費個別例外，套用新增體驗預約並保留快照。",
    "answer": "先設定全店預設，再於有差異的單次收費選個別基準；實收與人員拆帳金額分開核對。",
    "path": "設定 → 收款與體驗 → 體驗拆帳基準；收費方式 → 單次收費 → 體驗拆帳基準",
    "keywords": "體驗拆帳基準 依體驗價 依單次課原價 依單次服務原價 沿用店家設定 音樂 運動 舞蹈 美業 快照",
    "steps": [
      "確認正確門市與管理權限，展開「體驗拆帳基準」，選依體驗價或依單次課原價（美業顯示單次服務原價）。",
      "按儲存後核對收合摘要；取消回復原值，失敗保留草稿，設定已有更新時重開核對，不直接覆蓋。",
      "單次收費項目可選沿用店家設定或個別例外；原價須是有效單次價格，不能拿多次方案總價充當單次原價。",
      "新增體驗預約後，在原拆帳／月結核對該次保存基準、費率與實收；不要為了驗指南新增正式預約或重做收款。"
    ],
    "important": "拆帳基準不是顧客應付金額；改設定不回算舊預約、不改收款或已確認月結。",
    "details": [
      "全店預設依體驗價，個別收費的明確選擇優先；沿用時按新增預約當下的門市設定保存。既有預約沿原快照／原流程，缺少來源顯示待核對，不從現行商品倒推。",
      "比例拆帳才套基準，例如原價900、體驗實收800、60%時基準900為540、基準800為480；實收仍800。固定鐘點／每次固定費沿原規則，不因切基準變成百分比或同堂重複計費。",
      "需 staff.manage、目前門市可寫與訂閱資格；課程需開通音樂或運動並通過教師財務／月結確認範圍，美業沿原店長服務權限。HQ查看模式不能修改，個別收費仍另查收費管理資格。",
      "同頁其他未儲存草稿應保留。儲存結果待確認沿原請求核對，金額、權益與月結確認仍使用權威資料，不以畫面先變色當成功。"
    ],
    "success": "新體驗的基準與費率、實收及月結明細可對應，歷史快照保留。",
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
      "src/server/services/course-captured-teacher-fee.ts"
    ]
  }
];
