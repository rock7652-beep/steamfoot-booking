# 方案日期格補課狀態：盤查與隔離驗收

> 本文件保留 #1713 合併前的歷史驗收。#1713 已發布至 main `72138e7a8faeb65a5cc0b49ae1650e5d96847632`；使用者後續核准的多人逐堂顯示修正與新證據見 [後續驗收文件](steam-makeup-cell-display-20261207.md)，不以本段歷史 Draft 狀態代表目前正式版本。

狀態：Draft 審查；未合併、未發布正式站，未操作正式資料、正式 migration 或通知。
基準：main `8828f80863634a244b631d89ae3c61cae3d88aab`（2026-12-07 台灣時間核對）。

## 範圍與既有成果

- #1565 仍為未合併 Draft；本次五個指定主線檔案在 main 已有缺席／請假顯示，不重新引入整張 PR。
- #1623 已合併：沿用蒸足原生補課券與原預約關聯，不修改 AI 店務或補課規則。
- #1482 未合併：本次不搬入其未綁卡、資格、效期與再次請假寫入修正；只讀 main 已有的原生來源身分。
- #1641 未合併：蒸足券／方案選擇的業務流程不在本次範圍。
- 已讀取 UI／Settings Framework（含 RWD）、HQ 三態、操作情境，以及 task-handoff、ui-review、release-check Skills。沿用現有功能及資料權限閘，不新增設定、按鈕、頁面或補課能力。

## 四模組來源與帳務邊界

| 模組 | 已核對的權威來源 | 日期格處理 |
| --- | --- | --- |
| 蒸足 | WalletSession 已扣堂；Booking.generatedCredits → MakeupCredit.originalBookingId → BookingMakeupCredit.booking；保留 usedBooking 舊關聯相容 | 仍使用原 WalletSession ID 與原預約日期；原 NO_SHOW 才附補課狀態 |
| 運動／舞蹈 | CourseBooking.makeupForBookingId；`no-show-makeup:<原預約ID>` 原生權益卡 | 原已扣堂事件不變；核對門市、學員、來源及權益卡，依補課預約目前狀態投影 |
| 音樂 | makeupForBookingId；`music-leave-makeup:<原預約ID>`／`yjy-pilot-makeup:<原預約ID>` | 扣堂請假仍由原課最新結算帳本判斷；補課卡關閉不抹除原課扣用；既有來源方案不可呈現格子者仍沿用核對提示 |
| 美業 | debit=true 的 BeautyAppointment；schema、預約／出席及進度讀取未見原生補課來源身分 | 維持未出席標示，不建立補課機制或推測補課 |

上述 requestKey 是既有寫入端產生、含原預約 ID 的來源鍵；不使用日期、人名、備註或相似金額匹配。

補課資料僅附加於原日期格的讀取結果，不新增扣堂、返還、GRANT、RESERVE、交易、收款或月結事件。沒有修改 schema、資格、門市、效期、營收或拆帳計算；原預約、出席與異動歷史保留。

### 保守處理

- 尚無補課、未使用已過期券、已取消、再次請假及未到，不顯示已補課。
- 唯一有效 RESERVED／PENDING／CONFIRMED 補課顯示黃色「已排補」；ATTENDED／COMPLETED 顯示綠色「已補課」。使用實際出席狀態，不因日期已過、券已占用或餘額歸零判定完成。
- 補課更正回預約或取消後，重新讀取即依目前狀態投影；不儲存第二份補課結果。原課更正返還仍由原扣堂選取規則清除使用格。
- 已完成補課不因券之後過期而抹除。預約仍由既有有效期規則管理，本次不以時鐘自行取消預約。
- 來源不符、跨門市／學員、legacy 與 join 關聯衝突、重複有效補課或讀取截斷，不推定已完成。
- 蒸足多人券沒有 WalletSession 個別來源身分。只有同一原預約的全部券及扣堂格數能核對且全部完成，才把該組原格子標為完成；部分完成／分散錢包不按券順序猜個別格子，原標示保留，已關聯的補課日期及狀態可在明細查看。部分到店的補課不當作全員完成。
- 取消後原生流程已刪除的券占位關聯不以日期還原；既有稽核歷史不刪除、不重建。

## 入口與呈現

- 蒸足：顧客抽屜、完整顧客頁、單堂明細讀取、會員 my-plans、LIFF 我的方案。
- 運動／音樂：單卡詳情、批次預讀、會員課程方案、同電話授權／共用方案。
- 美業：後台及會員沿用相同 PlanUsageGrid，無新增業務來源。
- 共用 LessonProgressGrid 保留原日期；點格子後，在原本選取明細追加補課日期、時間及目前狀態。原未到／未出席／曠課／請假仍在明細保留。
- 會員獨立讀取原先只選 ATTENDED，本次與後台共用已扣堂篩選與補課讀取。Claude 複核後，會員顯示改為一般 pool 唯讀查詢，避免與同頁歷史／多學員讀取爭用單一連線時的互動交易 P2028；不增加 timeout 或連線數。後台既有交易維持使用其 tx。
- 使用者／門市可見性、HQ HIDDEN／LOCKED／ENABLED 及原共卡範圍保留；單堂明細讀取額外明確要求 booking.read。外傳資料僅含核對後的補課投影，不回傳原生補課券完整資料。

## 已執行驗證

- 聚焦回歸：24 檔 414 項通過（來源投影、單卡／批次／會員、權限、日期格、補登／註銷、美業、蒸足扣堂／補課、課程月結及計酬、隔離建置防護）。
- 最後模組稱呼修正後，相關 UI 4 檔 28 項通過。
- 真實 PostgreSQL 17.6：本機 loopback 拋棄式資料庫、獨立 schema、實際 Course Prisma client，`connection_limit=1`、`pool_timeout=2`；2 項通過。驗證預約、完成、取消、再次請假、重約、未到及原扣堂更正，讀取前後原卡餘額、帳本與購課筆數不變。只建立測試 schema；測後刪除，不套用正式 migration。
- Chromium/Linux 實際共用 React 元件：1920×1080、1366×900、1024×768、768×1024、390×844、360×740，以及 280px 容器。四模組 × 六尺寸共 24 案通過；格數不變、黃／綠狀態正確、原日期保留、選取明細隨新資料更新、鍵盤可操作、觸控高度至少 44px、無整頁／窄容器水平溢出、page error=0。
- 重現：`node scripts/qa/plan-grid-makeup-browser.mjs`。產物預設在 `/tmp/plan-grid-makeup-preview/`；提交的精簡證據見 `artifacts/plan-grid-makeup-20261207/`。
- PostgreSQL 重現：設定指向拋棄式 loopback DB 的 `PLAN_GRID_MAKEUP_PG_URL`，執行 `npx vitest run src/__tests__/plan-grid-makeup-pool.pg.test.ts`。測試拒絕遠端主機，未設定時略過。

## Preview 與交付邊界

新分支 `codex/plan-grid-makeup-status` 沿用既有 module-roster Preview 防護：指定 repository／branch／Vercel Preview、固定隔離資料庫、通知封鎖、ci-migrate 直接略過。未變更 main 自動部署關閉設定、正式發布流程、既有店家功能設定或通知停發設定。

已唯讀核對 GitHub 工作流程及 Vercel 專案／環境變數 metadata；沒有為本次建立額外專案、更換資料庫或新增分享權限。舊 Preview 不當作本版驗收；推送後如自動建置，只沿用該次結果，不手動重複建置。

元件合成驗收及本機 DB 測試不是一般店長／會員登入後的完整驗收，也不是真實 iPad／手機或 iOS Safari 驗證。正式站尚未發布；登入後端到端、正式資料規模、跨實機同步仍須在已確認隔離的精確新版本上驗證，不以舊 PR 證據代替。

### 全量檢查的實際限制

全量 Vitest 嘗試遇到多個範圍外失敗後停止，保留 `/tmp/grid-full.log`，不列為全量通過。未修改 main 的獨立 worktree（相同 SHA 與依賴）已重現 customer-message-delivery-integration（8）、customer-message-outbox（11）、shared-trial-fee-basis（2）、course-personal-income（1）、plan-reminder-sql（2）、course-single-charge（1）的失敗。部分 SQL／動態 import 案例觸及現有 5 秒 timeout；這是本環境的對照結果，不宣稱各項正式功能故障。本次不擴大修改這些功能或測試逾時設定。

廣泛測試啟動後、來源防禦案例完成前，執行中的轉譯快取另曾讀到舊 helper／新測試的組合；凍結最終來源後獨立重跑該來源檔與完整 24 檔聚焦回歸均通過，不將較早那輪稱為最終版本全量驗收。

TypeScript（8 GiB heap；三個 Prisma clients 均按 main schema 產生）、所有變更程式 ESLint 及 diff whitespace 檢查通過。預設 4 GiB heap 的型別嘗試曾記憶體不足；未透過修改專案 tsconfig 或忽略錯誤放行。最後來源凍結的型別重驗及推送後 Preview 結果於交付時補記。

## 接續修正：會員 Portal 狀態色（2026-12-07）

真實隔離運動會員操作已驗證：以既有原生補課權益排補後，原11/06格與明細同步已排補，取消後回未出席；原6000元購課仍1筆、原卡remaining7，補課只有RESERVE／RELEASE，沒有額外DEBIT或購課。但會員`.course-portal button`通用樣式覆蓋共用格的工具類別，實際仍為白底，故前一部署不算完整UI通過。

本次僅在共用CSS module補明確狀態色，保留原格資料／互動及業務服務；沒有更改認證、扣堂、資格、財務或schema。既有合成瀏覽器驗收現在對運動／音樂使用真正的Portal外框，並在共用樣式之後載入原Portal CSS。六種尺寸×四模組通過；移除新增兩條規則的單一反向對照可重現白底，因此不只是比對class。相關3項單元測試、修改腳本ESLint及diff檢查通過。精簡產物見`artifacts/plan-grid-makeup-member-cascade-20261207/`；仍須分清合成CSS回歸與新版hosted角色／交易驗收，沒有重跑前輪414項等已完成案例。

## Claude Code 獨立審查後修正

對應 [審查留言](https://github.com/rock7652-beep/steamfoot-booking/pull/1713#issuecomment-7478679093)，基準受評 SHA `2389026bda02cdfb69c7cabaa9636e774a79e2c2`。只修三個產品讀取檔案，不新增設定、頁面、操作步驟、認證方式或帳務寫入。

- P1-1：會員 `readCoursePhonePlanGrids` 移除新增互動交易，沿用正常 pool queue，與課程歷史／多學員並行時不再爭取預設兩秒內的互動交易連線。唯讀顯示容許跨查詢短暫狀態差異，權威扣堂／交易檢查不變。未增加產品 timeout 或連線數。
- P1-2：`getCustomerPanelWalletSessions` 仍要求 `customer.read`、`wallet.read` 與原門市／顧客範圍；`booking.read` 改為可選欄位授權。缺少時不查預約關聯、不回傳預約或補課細節，仍回傳逐堂、可註銷狀態與更正歷史，恢復原方案明細／註銷入口。
- 關券狀態：coupon.closedAt 不能證明預約已取消。依實際 booking／session 狀態呈現，RESERVED 仍已排補、ATTENDED 仍已補課，真正取消、請假、未到保留各自狀態。

### 本輪必要回歸

- 10 檔、132 項通過：會員日期格／摘要、單卡與批次投影、來源／狀態、會員 portal、顧客方案明細權限、註銷與抽屜。權限測試含有／無 booking.read 的 MANAGER，以及缺必要權限、跨店、停用顧客與不存在方案。
- 真實 PostgreSQL 17.6：3/3 通過，connection_limit=1。確認 PgSleep 已佔住唯一連線 2.5 秒後，舊互動交易負對照確實 P2028；修正後三份會員格子並行讀取正常，且餘額／ledger／購課快照不變。測試 pool_timeout=10 對齊正式既有值，用以區分 pool queue 與互動交易 maxWait，沒有修改產品設定。
- PG 另驗關券後 RESERVED 與 ATTENDED 的原格投影、取消、再次請假、重約、未到及出席更正；狀態單元另覆蓋關券＋五種 booking 狀態及課堂取消。
- 運動 OWNER：沿用 #1714 `e0caa99` 的拋棄式合成資料及原生表單登入，核對同一活瀏覽器的 user／role／store，不合成或搬移 session。原生 `/dashboard/courses?view=customers` 方案頁在 1366×900、1024×768、768×1024、390×844 顯示原07/07已排補、六格、amber、至少44px、無整頁溢出；既有明細包含07/07原課與07/14補課。關閉既有 QA 券的 metadata fixture 後，預約仍 RESERVED，原生頁仍已排補；之後還原 metadata，前後餘額、6000元／六堂購課、ledger、月結及教師付款資料一致。此為合成方案的原生讀取驗收，不能冒稱 UI 原生購課／月結交易。拋棄式 DB、測試帳號、瀏覽器與 app 已銷毀。
- 本輪狹義 runner 曾遇 readiness、port、fixture 與音樂頁逾時；全部保留、不算通過。測試工具封鎖開發 WebSocket 使 Next 未 hydration，最後只允許 exact localhost:3107 的實際開發 socket；產品認證與正式防護沒有放寬。後續 Framework 可沿用這項 preflight 發現，未將 Framework 修改併入 #1713。

證據：`artifacts/plan-grid-makeup-review-20261207/native-owner.json`、`results.json` 與桌機／iPad／關券截圖。圖為 Chromium viewport，非實體 iPad Safari。測試檔可直接以 Vitest 與 `PLAN_GRID_MAKEUP_PG_URL` 的 loopback 拋棄式 PG 重跑；精確最終 SHA、CI、Preview 狀態與複審交接以原 PR 最新本文為準。

沿用 Claude 已確認仍有效的三種主機時區189項、來源／原日期格數／只讀安全、既有 CSS24案與負對照，以及 #1714 原生3200元／四堂、400元教師付款證據，不重新計數。依審查的變更範圍分類，未改 HQ feature／entitlement 的三態不是本次必要新增矩陣；其餘角色及美業抽查可另補，LIFF 真機留正式部署後唯讀驗證。美業與固定課 UNPAID、未扣堂來源均不新增補課語意。保持 Draft 等待 Claude 複審與後續合併授權，未合併或正式發布。

使用者已授權此批修正push原PR並進行一次隔離Preview建置，沿用既有自動建置，不再手動建立第二份。先前美業未開放已查明：專案的美業變數只有其他特定Preview支線有，本支線沒有。已僅對`codex/plan-grid-makeup-status`的preview target補`BEAUTY_MODULE_ENABLED=1`、`BEAUTY_DATABASE_MODE=legacy`、`BEAUTY_NOTIFICATIONS_ENABLED=0`；沒有更改production target或正式門市開關，也沒有變更資料庫目標、執行migration或恢復通知。新部署仍須核對固定隔離DB與通知封鎖的build證據。

其餘角色的私人憑證來源缺漏，不以舊支線review token、偽造session、管理者預覽或猜密碼替代原生登入。完整跨模組帳務與角色驗收未完成前保持Draft；本修正的遠端CI、唯一新部署及剩餘驗收結果以PR最新交付補記為準。第二階段共用自動化Framework維持獨立規劃，沒有納入本次修改。尚未合併或發布正式站。
