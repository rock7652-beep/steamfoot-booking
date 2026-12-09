# 蒸足多人補課逐堂顯示（#1713 後續）

## 受評範圍與判定

基於 main `72138e7a8faeb65a5cc0b49ae1650e5d96847632`，本 PR 只補正讀取投影與既有明細。日期格沿用「未到／已排補／已補課」與原黃／綠色，不新增狀態、格子、設定、操作、schema 或 migration。

原預約透過 `MakeupCredit.originalBookingId`、`BookingMakeupCredit` 或相符 legacy relation 追蹤補課。以同店、同顧客、同原預約及權威預約狀態計數；不依姓名／日期推測、不以現在的效期重新裁定已成立的預約。原預約完整券數及同方案原扣堂格數均須等於原人數，才進行逐堂顯示。

同原預約的原始 session ID 使用與日期格相同的固定排序，依序顯示 N 格已補課、M 格已排補，其餘未到。排序不依補課券、查詢回傳順序或補課日期。這是數量的顯示分配，**不是**任何補課券／同行者對應 WalletSession 的關聯，也不持久化新關係；每格明細保留相同且真實的整筆來源集合，並明示「同筆預約補課紀錄」及群組堂數摘要。不同原預約不互相分配。

取消／再次未到不計有效排補或完成；M1 修正後，未安排只計原生 `isUsed=false` 的券，已使用且再次 NO_SHOW 的券另列「補課未到」，不因此釋放或授予再次補課資格。原生取消若移除來源 link，不推測回填歷史連結。部分到店而無法證明各來源券完成數、券數異常、跨方案拆格、同店同人不符或新舊關聯衝突，均維持原保守判定與既有明細，不猜測。

## 跨模組盤查與共用入口

- 蒸足：`walletPlanProgress` 用於後台名單／顧客方案頁及會員方案頁；`getCustomerPanelWalletSessions` 用於既有方案明細。兩者按相同 ID 格序分配。原日期、22 格／剩餘堂數等權威 ledger 均不變。
- 運動、音樂：`CourseBooking` 每筆是單一學員預約，同行／群組透過獨立 booking rows 表示；`makeupForBookingId` 或原生 coupon request key 指向各自 source booking。`readCourseProgressMakeups` 逐 source 判定，沒有本次蒸足「同 source 多券共用多格」缺口。沿用既有讀取與課程回歸，未合併同行者權益或新增規則。
- 美業：沒有原生補課來源，本次不新增機制，沿用原生方案進度回歸。
- 權限：原 `customer.read`＋`wallet.read` 保留；缺 `booking.read` 不查／不回傳任何預約、補課來源或群組摘要。原註銷及異動歷史保留。
- HQ 三態：無 feature key、entitlement 或 gate 變更，不新增三態矩陣。既有 Preview 邊界測試涵蓋新分支，拒絕 production、錯專案、錯來源及非隔離連線；main 自動部署保持 false。

## 驗收證據

所有本輪資料皆合成，未讀取或操作正式會員資料，未要求品牌管理者登入。結果與程式雜湊見 [results.json](../../artifacts/steam-makeup-cell-display-20261207/results.json)。

- 11 檔／268 項回歸通過：單人、雙人、三／四人、未安排、已排補、已補課、混合狀態、取消、解除來源後再次安排、再次未到、原出席更正、穩定格序、不同原預約隔離、跨店／顧客／legacy 衝突、拆方案及部分出席保守處理。涵蓋顧客明細權限／註銷、運動音樂來源投影及美業原狀。
- 真實 PostgreSQL 17.6：2 檔／4 項通過，`connection_limit=1`。新蒸足案例以四人／22 堂合成方案，逐次安排、完成、取消、建立新的補課預約與全部完成，再更正未到；正式相同 Prisma select 加純投影在 `READ ONLY` 交易執行。原卡／單堂 ledger、22,000 元收款與扣四堂紀錄、非零月結及 400 元員工月調整與鎖月前後完全相同。這是既有帳務資料的讀取保存比對，**不是**新做的原生購課／結算／教師付款驗收。既有課程並行讀取、P2028 負對照與來源狀態 PG 測試亦通過。拋棄式 schema、PG cluster 均已清除。
- 實際 React 元件與正式 Tailwind／portal CSS 的本機合成 Preview：1920×1080、1366×900、1024×768、768×1024、390×844、360×740，各驗 16 組逐堂案例×2 個呈現容器，另外保留四模組基準案例及 280px 窄容器、鍵盤操作。驗證色彩、原日期、22 格、至少 44px 點擊高度、明細、狀態變更後選取及無整頁溢出；無 pageerror。iPad 尺寸為 Chromium 模擬，非實體 Safari／LINE。
- 截圖：[桌機](../../artifacts/steam-makeup-cell-display-20261207/desktop.png)／[iPad 模擬](../../artifacts/steam-makeup-cell-display-20261207/ipad-viewport.png)／[手機模擬](../../artifacts/steam-makeup-cell-display-20261207/mobile.png)。完整報告：[browser.json](../../artifacts/steam-makeup-cell-display-20261207/browser.json)／[PG](../../artifacts/steam-makeup-cell-display-20261207/postgres.log)／[回歸](../../artifacts/steam-makeup-cell-display-20261207/regression.log)。

型別、lint、CI 與 hosted Preview 的最終結果綁定 PR head 更新於 PR 說明；尚未完成的檢查不計通過。最初全量 TypeScript 使用 Node 預設約 4GB heap 出現 OOM，保留紀錄後以本機 8GB heap 重跑；不調整產品 timeout、連線數或執行配置。另曾遇本機 main Prisma client 未重產而缺少 `StoreCustomerRequest.operations` 型別；已依現有 schema 重產 client，未改 schema。

## 重現

```sh
npx vitest run src/__tests__/steam-makeup-display.test.ts src/__tests__/plan-grid-makeup-progress.test.ts src/__tests__/wallet-plan-progress.test.ts src/__tests__/customer-panel-records.test.ts src/__tests__/customer-primary-preview-isolation.test.ts src/__tests__/lesson-progress-void-date.test.ts src/__tests__/steam-wallet-management-access.test.ts src/__tests__/plan-session-adjustment.test.ts src/__tests__/course-card-progress.test.ts src/__tests__/course-card-progress-batch.test.ts src/__tests__/beauty-plan-progress.test.ts
QA_OUTPUT=/tmp/steam-makeup-cell-preview node scripts/qa/plan-grid-makeup-browser.mjs
```

PG 案例僅接受既有拋棄式 loopback `/postgres`，明確傳入 `STEAM_MAKEUP_DISPLAY_PG_URL` 及 `PLAN_GRID_MAKEUP_PG_URL` 後執行 `src/__tests__/steam-makeup-display.pg.test.ts`、`src/__tests__/plan-grid-makeup-pool.pg.test.ts`；未設定時略過，不計通過。既有 CI `store-ai-work-postgres` job 重用同一拋棄式 PostgreSQL service 執行這四項，並明確檢查不可略過；不新增工作流、秘密或獨立資料庫服務。不得傳入 hosted／正式 URL。

## 操作情境與獨立審查交接

情境 04 以既有帳務快照保存核對、05 以選取明細與更新後保留選取、06 以權限與門市隔離、07 以取消／再安排／更正後重投影、08 以 RWD、10 以原 unavailable／空格狀態回歸涵蓋；本次無交易提交、設定、搜尋或載入效能改動，01–03／09 的新流程矩陣不適用，未宣稱原生全角色端到端或效能提升。

Claude Code 應依最終 PR SHA 檢查：顯示分配不建立券對格／人的事實關聯；同原預約的格序一致；不混用其他預約／方案的券；取消及更正同步、明細保留真實來源；沒有改任何帳務、資格、效期、認證或三態規則。本 PR 不包含 #1714 Framework。獨立審查尚待 Claude Code 執行，未宣稱完成；未授權合併或正式發布。


## M1 複審後最小修正（2026-12-07）

依 [Claude Code M1](https://github.com/rock7652-beep/steamfoot-booking/pull/1715#issuecomment-7482169182)，本輪只修摘要：已補課與已排補沿用權威紀錄計數；補課 NO_SHOW 另計 `group.noShow` 並顯示「補課未到 n 堂」；未安排只計 `MakeupCredit.isUsed=false`，不再以總數相減。已取消但尚未釋券或孤立的 used 券不會被冒稱未安排。原生取消確實釋券後則仍計未安排。格子仍為原「未到／已排補／已補課」，沒有改顏色、固定排序、來源關聯、資格或帳務規則，未處理 P3。

本輪 **11 檔／270 項 PASS**、真實 PostgreSQL **2 檔／4 項 PASS**，PG 每次核對摘要四類數量，最後 rebook → NO_SHOW 明確驗 `isUsed=true`、已補3／補課未到1／未安排0；原始日期、22格、剩餘18堂及非零帳務快照不變。完整 TypeScript noEmit、變更檔 ESLint、diff check 通過。六種尺寸的實際共用 React／CSS 合成 Preview 各17案例×2容器通過，層級仍與原報告分開。

### 使用者指定的本機原生替代驗收

使用者明確指定不提供 Vault／固定帳號，沿用拋棄式身分與正常原生認證，hosted 缺憑證保持 BLOCKED，再交 Claude 判斷本機證據是否足夠。本輪沒有要求品牌管理者登入或新建 hosted 帳號。

- 沿用 #1713 已有 `nativeLogin`／`verifySession`、loopback-only preload、既有 `SPORTS_LIVE_FLOW_QA` 開發邊界，僅調整本次 M1 的合成案例；不新增 auth provider、產品測試路由、JWT 簽發／session 合成或驗收 Framework，未合併 #1714。沒有回應攔截替代產品資料。
- 專用 `127.0.0.1:55438/sports_live_flow_test` 拋棄式 PG，完整既有 schema、單連線，當次產生合成店長／會員與隨機密碼。店長走真正 email/password 登入表單；會員沿用正常 `customer-phone` CSRF／bcrypt／中央身分核對。兩者均核對實際 session user、role、store、customer。密碼與 session 不存入證據。
- 實際產品頁為 `/dashboard/customers/customer` 與 `/s/qa1715-m1/my-plans`，不是元件 fixture。兩角色各在 **1366×900、1024×768** 驗五案：四類各1；取消且釋放（已補1／已排0／補課未到1／未安排2）；重新預約（1／1／1／1）；再次未到（1／0／2／1）；全部完成（4／0／0／0）。共20個原生頁面／viewport檢查與2個正常登入均通過。
- 驗證原日期、22格、18堂剩餘、既有明細實際來源、狀態色、44px點擊高度與無整頁溢出；前後錢包、ledger、22,000元收款／扣堂交易、非零月結與400元員工月調整／鎖月快照一致。這是**原生登入＋實際讀取頁驗收**；取消／重約等狀態由本機 fixture 製備，不宣稱已重跑原生預約寫入交易、收款或教師付款流程。既有來源與帳務寫入程式未改。
- 瀏覽器、Next app、PG已關閉；專用資料目錄與合成身分全部銷毀。最初兩次僅 fixture 製備出錯（抽取TS cast、欄位名），均不計通過，紀錄保留於工作區；最後完整run無 pageerror，沒有以放寬認證或網路隔離來通過。
- Native run 為本次工作樹程式，`native.json` 記錄當時基準與各產品檔 SHA256；最終 PR 說明將核對提交 blob 與這些雜湊完全相同，避免把舊SHA或元件fixture當成新原生驗收。

證據：[M1結果／雜湊](../../artifacts/steam-makeup-m1-20261207/results.json)／[原生細節](../../artifacts/steam-makeup-m1-20261207/native.json)／[店長桌機](../../artifacts/steam-makeup-m1-20261207/owner-desktop.png)／[店長iPad viewport](../../artifacts/steam-makeup-m1-20261207/owner-ipad.png)／[會員桌機](../../artifacts/steam-makeup-m1-20261207/member-desktop.png)／[會員iPad viewport](../../artifacts/steam-makeup-m1-20261207/member-ipad.png)／[PG](../../artifacts/steam-makeup-m1-20261207/postgres.log)。

**尚未完成：**hosted Preview 正常登入為 BLOCKED（無合法憑證，依本輪明確決策不再排障）；實體 LINE／iPad Safari 未驗。本機原生證據是否滿足此次發布條件，交由 Claude Code 最後複核。最終 CI、隔離 Preview source SHA 與狀態統一更新於原 PR #1715；仍 Draft，沒有合併或正式部署授權。
