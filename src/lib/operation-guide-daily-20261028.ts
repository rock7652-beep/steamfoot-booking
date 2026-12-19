import type { OperationGuide } from './operation-guide-types';

export const dailyOperationGuides20261028: OperationGuide[] = [{
  "id": "FIN01", "publicHelp": false,
  "category": "money",
  "title": "營收、現金帳、月結與匯出現在在哪裡？",
  "summary": "各模組統一由營運五個分頁進入，權限與計算規則仍分開；舊工具網址會轉到對應分頁。",
  "answer": "營運依序為營收明細、收入分類、現金帳、月結管理、報表匯出；先核對門市與期間，再選要處理的工作。",
  "path": "營運 → 營收明細／收入分類／現金帳／月結管理／報表匯出",
  "keywords": "營運 五分頁 營收明細 收入分類 現金帳 月結管理 報表匯出 更多工具 舊網址 HQ 總部 門市 期間 篩選 現金差異 上一個月 下一個月 即時篩選 日期區間 新增獎勵與調整 日期明細 原交易日期 歷史補登 已結帳購買取消 教學項目 收款篩選 淨收款 排序 今天起 更正過去資料 升遷 調薪 歷史拆帳",
  "steps": [
    "核對目前門市，選營運分頁；體驗收款在營收明細用交易類型切換，現金或非現金收支到現金帳。",
    "月結管理核對月份、人員及原確認版本；教師／教練／技師費用集中此處，月結確認與付款登錄分開。蒸足保留服務收入與租金。",
    "報表匯出選收入總覽或資料匯出；下載前核對畫面一行摘要中的門市、期間、類型、狀態與日期口徑，錯誤依原提示處理。"
  ],
  "important": "共用導覽不統一各模組金額規則；月結確認不付款、不發通知。總部須選定門市，切店後先關閉舊表單重新核對。",
  "success": "在正確門市與期間找到原工具；未重複收款、付款或新增已連動的現金帳目。",
  "details": [
    "舊現金帳、月結、收入總覽、資料匯出與系統對帳網址保留查詢條件轉接，不必重建帳目；不再從更多工具或獨立費用區找入口。",
    "各分頁分別檢查功能與權限；只有報表或月結權限不需要先取得交易讀取權限才能進原功能。唯讀店家視角不提供異動及資料匯出，看不到入口不等於資料被刪除。",
    "日期、月份及適用篩選會保留；交易清單與現金帳的同名條件分開，清除後不應回復舊條件。月份與實際入帳日、購買日、服務日仍須對照畫面統計說明。",
    "點錢、交班及現金差異從頂欄現金抽屜處理；實點差額與結帳後帳務異動分列，不能修改歷史快照讓數字看似相等。",
    "美業收入分類僅顯示收款分配，人員費用改到月結管理，不能把成本重複算成營收。總部確認、付款、更正及通知仍各有權限、門市與版本檢查。",
    "月份控制提供上一個月、月份欄與下一個月；讀取中先等待。即時篩選欄位完成輸入後更新結果，日期區間須完整且結束不早於開始；更新保留目前捲動，不需另按查詢或重建帳目。",
    "月結上方新增獎勵與調整及逐筆明細見 MONTH01；共用呈現不合併各模組原收入、付款或結算規則。受限授課費讀者不顯示店長利潤。",
    "蒸足營運交易清單、營收／月報與顧客消費期間依交易日期核對；取消後由原單補登正確收費仍歸原交易日期。真實建立時間保留供追查，不能當成今日新收款；已實點快照不被重算。購買取消與補登入口見 E06。",
    "課程門市在「營運 → 收入分類」選日期及教學項目，可看各項收款、退款／沖銷與淨收款，教學項目按淨收款由大到小；無法歸屬的資料保留未歸屬，不猜項目。篩選只改查閱範圍，不改交易、教師薪資或月結。這不是蒸足／美業都新增相同教學項目欄位。",
    "一般費率、教學項目預設及體驗拆帳調整，依台灣上課日期只套用今天起適用課次；過去課次與原月結保留，個別人員／方案約定優先。輸入錯誤須從授課人員「⋯ → 更正過去資料」指定範圍並先查看影響，見HIST01；升遷或調薪不要用歷史更正。商品漲價不改已售方案或原收款，既有預約及自訂報價保留。",
    "課程原實收登錯，從原交易更正並填原因；更正金額另需交易新增及註銷權限，核對原收款明細。原日期、額度、歸屬及稽核保留；獨立學費／折扣約定不被實收覆蓋，未折扣原價登錯才一併更正計算基準。已有退款或來源不一致先核對，不重建收款。成功後詳情關閉，清單可能稍後更新，先等刷新查原交易，勿重送。"
  ],
  "modules": [
    "steamfoot",
    "course",
    "beauty"
  ],
  "permission": "report.read",
  "feature": null,
  "kind": "howto",
  "verification": "source-reviewed",
  "sources": [
    "src/lib/operations-navigation.ts",
    "src/lib/operations-navigation-server.ts",
    "src/app/(dashboard)/dashboard/revenue/_components/operations-area.tsx",
    "src/app/(dashboard)/dashboard/revenue/_components/operations-tabs.tsx",
    "src/lib/monthly-store-guard.ts",
    "src/lib/course-monthly-access.ts",
    "src/components/operations/receipt-summary.tsx",
    "src/components/income-month-filter.tsx",
    "src/components/instant-filter-form.tsx",
    "src/server/queries/transaction.ts",
    "src/server/queries/steamfoot-revenue-report.ts",
    "src/app/(dashboard)/dashboard/revenue/_components/operations-income.tsx",
    "src/lib/course-teaching-income.ts",
    "src/server/services/course-financial-recalculation.ts",
    "src/server/actions/course-fee-history-correction.ts",
    "src/server/services/correct-course-purchase-amount.ts",
    "src/server/actions/course-purchase-correction.ts"
  ]
}];
