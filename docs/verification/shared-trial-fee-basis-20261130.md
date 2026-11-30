# 共用體驗拆帳基準補齊

接續已上線 #1631。使用者回報銀百合設定缺漏，查核該店為 business.fitness；原版僅掛在 business.music。使用者補充美業也共用。

## 實作範圍

音樂、運動／舞蹈、美業共用「設定 → 收款與體驗 → 體驗拆帳基準」與收費項目的個別例外。共用合約與基準解析，保留各模組既有百分比、固定費用及鐘點規則。

課程沿用既有 CourseBookingRule 欄位與課次快照。美業新增 BeautySetting.trialFeeBasis、BeautyService.trialFeeBasis、BeautyAppointment.trialFeeBase；既有預約保持 NULL，不回算歷史。新體驗預約捕捉基準金額，完成服務及收款重新計酬皆使用該快照；轉方案後使用方案原規則。

權限維持門市寫入範圍、staff.manage、模組資格及訂閱檢查；音樂保留教師財務範圍，美業沿用 command 回執及版本檢查。HQ 唯讀視角不提供修改。

## 目前證據

- 相關回歸 220 檔：216 passed / 4 skipped，1,616 passed / 27 skipped。
- 設定／收費 UI 及美業權限儲存 4 檔 73 項通過，含個別基準切換送出。
- 第一批 4 檔 33 項通過，含音樂與運動 900/800 基準、40% / 60%、免費、固定／鐘點及 PGlite migration 舊值保留／約束。
- TypeScript 首輪通過，最終版本待重測。ESLint 待最終核對。
- 僅隔離 steamfoot-preview 已套用三個美業欄位；正式資料庫未修改。
- Preview、桌機/iPad/窄容器與登入後完整業務尚未驗證，不標示正式可用。

## 發布與下一步

指定 migration：20261130230000_shared_trial_fee_basis。Preview 支線只允許既有隔離資料庫，禁止相關通知，略過無關 migrations；手動建置前核對最終 SHA。

負責者 Codex：完成剩餘檢查、隔離預覽與跨模組驗收，再更新同一份證據。
