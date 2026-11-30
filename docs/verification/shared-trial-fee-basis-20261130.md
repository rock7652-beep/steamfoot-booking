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
- 最終 TypeScript 與 changed-file ESLint 通過。補上運動門市非音樂資格仍顯示設定的 UI 回歸，與基準測試共 47 項通過。
- 僅隔離 steamfoot-preview 已套用三個美業欄位；正式資料庫未修改。
- 首個 Preview dpl_E4TvgxozjXzMQw7UiPPwJe97NbA8，SHA 56e3ec8ddaf36e046fc91c3b072d93c364e439c6，已 READY。
- 預覽全域原本未開通美業，已只對本支線加上美業與三個既有合成測試店的收費編輯旗標，沿用 legacy 模式的隔離資料庫，明確停止美業通知。需於新配置建置後驗收。
- 桌機/iPad/窄容器與登入後完整業務尚未驗證，不標示正式可用。

## 發布與下一步

指定 migration：20261130230000_shared_trial_fee_basis。Preview 支線只允許既有隔離資料庫，禁止相關通知，略過無關 migrations；手動建置前核對最終 SHA。

負責者 Codex：完成剩餘檢查、隔離預覽與跨模組驗收，再更新同一份證據。


## 2026-11-30 登入後實際驗收

受評應用 SHA `da0a9d8b586fcdc324d4251aca290924bd086555`，部署 `dpl_Cga4nnSDEs3EVgWdN47xitaeSQkD` READY。入口沿用固定支線別名，使用安全登入表單由使用者登入 Staging Admin；未取得或輸出密碼。

- 美業獨立測試店：全店基準由體驗價改單次服務原價，保存收合、重整後仍保留。結束後恢復原體驗價。
- QA1468 美業隔離驗收店：收費方式設一般 900、體驗 800，個別基準 REGULAR_PRICE 保存並重整保留；新增 09:00 體驗預約，完成服務，再以轉帳方式登記 800 測試收款。之後個別基準改 TRIAL_PRICE，新增 11:00 體驗、完成、同樣登記 800。
- 月結畫面兩筆分別 540、480，技師合計 1,020；資料庫權威查詢同時核對 `trialFeeBase` 900/800、`rate` 60%、`fee` 540/480、實收各 800 與 COMPLETED。修改商品後第一筆仍保留 900 快照。
- 技師 60% 由隔離測試資料準備，未把技師比例編輯器算成本次通過項目。美業第一家舊測試店因既有方案 revision 與 rule revision 不一致，收費清單出現「收費規則版本待核對」；改用 QA1468 清楚區隔測試資料，沒有移除版本保護或重寫原有方案。
- 附加項目運動驗收店（business.fitness）：設定列可見，保存 REGULAR_PRICE、重整保留；結束恢復 TRIAL_PRICE。運動流程隔離驗收店也能看見此列。
- 營運整合音樂隔離驗收店：共用設定列與原保存值正常。
- 使用現有裝置預覽工作區檢查美業設定與展開編輯：1440×900、1024×768、390×844。三個尺寸 html.scrollWidth 分別等於 1440/1024/390，未見水平溢出；取消／儲存與單選按鈕可見。這是瀏覽器 iframe 模擬，非實體 iPad／手機。
- 已恢復 QA1468 的 PAUSED 狀態、服務原價 500／無體驗價與原欄位空值，停用此次專用位置與技師；保留兩筆合成預約／收款供對帳，沒有刪除歷史。測試窗口查得 PENDING/SENT 美業通知 0。
- 該應用版本的完整 Vitest、Typecheck、Changed-file ESLint、指定測試、Store AI PostgreSQL、運動共卡與混合報名檢查全部成功，未處理 review thread 0。

最後增補：依單次原價時拒絕多次方案總價，包含 open trial 的後端校驗。4 檔 56 項測試與 ESLint 通過；最終支線 head 的 CI／部署狀態以 PR #1633 檢查為準，其他介面與上述驗收版本相同。不因此宣稱已正式發布。

正式發版仍需指定 additive migration `20261130230000_shared_trial_fee_basis`，SHA-256 `cff8fe9b8981e9453ae0a637cce0f6323ef737f54f72dae58a63476cc1749bbd`。正式資料庫未套用，正式站未合併。


## 最終檢查的時間邊界修正

受評應用 `aa1c67f618d64657ce9863e7a92b2def452eaff8` 的完整 Vitest、型別、指定測試、ESLint、運動共卡與混合報名通過，最終預覽 `dpl_HZTZqL1RVtkLXuE2ZgWUXgAnq4GV` READY。既有 AI PostgreSQL 中「無登入帳號仍有可操作提醒」的立即讀取斷言兩次失敗。通知時間由 PostgreSQL 產生（sub-millisecond），讀取明確以 JS Date 的 now 為上限；將該測試改為 2 秒上限／10ms 間隔的讀取重試，保留 targetId、顧客需求及不得虛構 audit actor 的原斷言，不修改產品通知程式或時間保護。

此後續提交僅測試／證據差異，沿用已 READY 的 aa1c67f 應用預覽，不新增建置。以最新 PR head 的遠端檢查確認測試修正結果後再發布。
