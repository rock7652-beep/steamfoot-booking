# Messenger 自助開通驗收（2026-12-11）

測試修復、隔離整合、原生 PostgreSQL 與六種尺寸的元件畫面已通過；**完整發布驗收尚未完成，不可據此宣稱正式可開通或 AI 完整可用**。

版本：`feat/messenger-store-onboarding`，基底 `9d31a85ae6833d584dba5a9cc36a1d894f256539` 加本地差異。受評程式與測試 SHA-256 見 [report.json](report.json)。此紀錄是提交審查前的驗收快照；產品 runtime 尚未部署。本輪沒有修改正式資料、安裝正式 migration、授權真實粉專或向顧客傳訊；另有下述純元件 Preview。

## 修復

- 將通道加密及解密抽到 server-only 的 credential 模組，解除一般憑證讀取對登入權限服務的間接依賴。保留原服務的既有 re-export，App token 測試不再因 next-auth／next/server 載入失敗。
- 授權成功返回原門市設定，核對 cookie、一次性 state、操作者、當前門市與有效期；限制 Meta 分頁次數及重複 cursor，不跟隨 provider 提供的 next URL。
- 粉專選擇在外部訂閱前原子消耗；重送／併發不重複訂閱，同時要求 Meta 明確回傳 success=true，保存時核對原 revision。
- 測試 webhook 先原子取得發送權，成功送達才寫 verified；明確拒絕時可重試，未知傳輸結果不標成功。停用清除待測碼並換 revision，舊送達不能回寫新狀態。
- 啟用前核對實際粉專 ID，寫入當下仍須已驗證，避免新測試開始後用舊驗證啟用。一般回覆發送前再核對啟用狀態與 revision，停用後丟棄尚未送出的舊回覆。

## 四態驗收

| 範圍 | 狀態 | 證據與限制 |
| --- | --- | --- |
| Messenger 相關回歸 | PASS | 28 檔、130 項通過，0 失敗、0 跳過 |
| OAuth → 選粉專 → 綁定 → 簽章 webhook → 測試 → 啟用／停用 | PASS | 30 項隔離整合；實際 migration／SQL 使用拋棄式 PGlite。身分、cookie、權限判定、稽核出口及 Meta HTTP 皆為替身，沒有真實外發 |
| 跨店／跨操作者／過期／重播／錯誤簽章／Meta 拒絕／併發 | PASS | 同上；含粉專唯一性、外鍵、RLS 開啟及公開角色無表權限、加密憑證不可移植 |
| 前端操作 | PASS | 5 項 jsdom：設定未完成、粉專選擇、錯誤與空清單、伺服器確認後才啟用、停用取消／確認、pending 防連點。jsdom 不能驗證排版尺寸 |
| TypeScript | PASS | 最終 `tsc --noEmit` exit 0 |
| ESLint／差異格式 | PASS | 0 error；既有 `_token` 未使用警告 1 項；`git diff --check` 通過 |
| 桌機／iPad／窄容器元件畫面 | PASS | 恢復 Connected Chrome 後，以 hosted 靜態元件預覽驗 1366×900、1920×1080、1024×768、768×1024、390×844、360×800，無整頁水平溢出、按鈕至少 44px；完整登入後台及真機不在此證據內 |
| 原生 PostgreSQL／Prisma pool | PASS | 短時 Vercel sandbox 裝 PostgreSQL 18，依專案 schema 產生 Prisma 6.19.2 client，以 connection_limit=1 跑同 30 項整合全通過；0700 owned socket、無 TCP listener，測試時 deny-all egress，已關閉 sandbox |
| 真實 Meta OAuth／收發 | BLOCKED | callback 仍是未部署草稿，尚無已核實的隔離 hosted 候選；目前僅部署靜態元件預覽，未部署 Next callback。需要完整候選環境及適用授權後完成 |
| 共用 AI 問答與真人接手 | SKIPPED | 延續原草稿的已知缺口，本次開通驗收不代表完整管家多通路上線 |

## 入口與操作情境

入口為門市 `/s/{slug}/admin/dashboard/settings/ai-butler` 的 Facebook Messenger 設定列，沿用共用 ReminderSettingRow；各模組既有 AI 資格與 business_hours.manage 權限未放寬。HQ 三態的 server 入口判定仍由原 feature gate 負責，本輪整合模擬其拒絕結果，不宣稱真實帳號角色／HQ 三態已在 hosted 環境驗收。

操作情境選測 03、04、06、09、10：失敗重試、重送／併發、門市／操作者隔離、空／錯誤狀態及入口權限。課表月份、清單搜尋及跨頁效能比較不屬本次範圍。首次／再次進入的端到端耗時未量測，不宣稱效能改善。

畫面腳本已備妥 [messenger-onboarding-ui.mjs](../../../scripts/qa/messenger-onboarding-ui.mjs)，使用實際 React 元件與 CSS、合成 API 回應，封鎖其他來源。原規劃尺寸 1366×900、1920×1080、1024×768、768×1024、390×844、360×800，另檢查長名稱、錯誤、狀態保留及 44px 操作區；後續已在 Connected Chrome 的 hosted 元件預覽完成上述六種尺寸，量測記錄見 [component-browser-report.json](component-browser-report.json)。腳本可透過 MESSENGER_QA_CHROMIUM 指定已安裝的 Chromium，不能將元件 fixture 算成真實登入或真機驗收。

## 重現

```sh
npx vitest run src/__tests__/*messenger*.test.ts src/__tests__/store-channel-onboarding.test.ts src/__tests__/ai-butler-workspace-client.test.ts
NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit
node scripts/qa/messenger-onboarding-ui.mjs
```

Cloudflare 本次沒有配置變動，隔離路由呼叫沒有穿過正式 Cloudflare，不宣稱正式邊緣設定已驗。完整預覽／發布仍依既有隔離、授權與發布流程，不因本輪測試通過而跳過。

原生 PostgreSQL 首輪 29/30，唯一失敗為測試 fixture 將 StoreOperatingStatus 建成 TEXT，與真實 Prisma enum cast 不符；依專案 schema 修正 fixture 後 30/30，沒有為此修改產品程式或略過案例。證據見 [native-summary.json](native-summary.json)，所有受評來源 hashes 已核對。

畫面預覽： https://steamfoot-booking-f49jkx6rr-rock7652-2111s-projects.vercel.app/ （`dpl_pXD6UPTPYnzNx34f9aebhKSe5LMk`、Preview、READY）。只部署 React 元件、CSS 與合成 API，沒有資料庫／Meta 呼叫；CSP connect-src none。沒有變更專案正式 build 設定。確認視窗處理曾使瀏覽器斷線，使用者關閉後觀察到停用狀態，取消／確認兩分支在真實瀏覽器仍未完整驗證，不冒充通過；兩分支已有 jsdom 驗證。

下一步由執行者整理審查候選，依既有合併／部署／migration 授權流程完成完整 runtime、真實 Meta 授權及收發驗收。完整 AI 問答／真人接手仍另按原草稿範圍推進。

Meta 後台唯讀核對：App 仍為「尚未發佈」；發布頁表示必要設定已完成，要求先檢查使用案例和檢閱許可。pages_show_list、pages_manage_metadata、pages_messaging 在權限表皆顯示「可供測試」。沒有點擊發布、增加權限或提出檢閱申請，亦不將可供測試解讀為已向所有店長開放。

## 完整隔離 Preview 核准後的接續

使用者明確核准本分支納入完整隔離驗收。沿用 steamfoot-preview（ttworfzgwejdeolegkxl），精確來源與雙連線檢查保留，dispatcher 固定 module-roster-preview 並跳過自動 migration，BRAND_AI_ENABLED=0、Beauty 通知關閉，runtime 所有 Preview 外發封鎖不放寬。Preview 的測試 auth 與加密金鑰獨立，沒有把正式 Meta App Secret 複製進 Preview。

已只在隔離庫安裝兩張通道表；在首次 shared 安裝前加入明確撤銷 anon／authenticated 的 table grants，以涵蓋 Supabase default privileges，新增實際 SQL 回歸。安裝後核對兩表 RLS=true、兩角色 SELECT=false。先前原生 PostgreSQL 30/30 的服務來源不變；這項 migration grant 收緊另外以 PGlite default-grant 案例及實際 Supabase PostgreSQL 17 驗證，不冒充原生 18 首輪已測過新增 REVOKE。

首輪 GitHub CI（92708df）：全量 Vitest、Targeted、Typecheck、ESLint、automated QA 通過；store-ai-work-postgres 為既有 care automation fixture 的時鐘失配（午前執行時建立的預約時間早於模擬 sentAt）。修正 fixture 的 createdAt，保留原斷言，待下一輪 CI 真實 PostgreSQL 重驗。完整 runtime 及真實 Meta 仍未驗收，不可發布。


## 完整 Hosted Preview 最終驗收

受評遠端 commit `8d1edfc5cc5125c0ad9651be8141d80596583982`；`dpl_GE1nCJCrRMBBecjqGr6yL88d5T3B` 已 READY。完整 CI（含 Full Vitest、store-ai-work-postgres、Required CI and QA）及三項獨立資料庫 audit 通過。第一次完整建置因空白 BEAUTY_DATABASE_URL 存在而失敗；只將本分支的空白變數改名，保留原 legacy guard，同 SHA 重建成功。

以一般 OWNER 帳號從登入→設定→AI 分類→工作台完成真實讀寫：空授權粉專清單、長粉專名稱、測試碼、確認結果及測試前不可啟用；隔離庫核對只有 testHash 與有效期，enabled=false、verified=false。合成 connection 只有狀態測試資料，沒有 Meta token，不能用來真實外發。未經 Meta 驗證，不將 seed 狀態當成授權成功。

HQ ENABLED 可操作、LOCKED 只顯示未開通說明、HIDDEN 入口隱藏且直接網址 404；A 店 OWNER 讀 B 店網址被拒絕。一般 STAFF 正常登入後直接開 AI 設定為 404，頁首 permission check 位於 feature presentation 之前。桌機 1366×900、iPad 1024×768／768×1024、手機寬度 390×844 無整頁水平溢出；Messenger 操作高 44px、收合／尺寸變更保留測試碼。見 [hosted-browser-report.json](hosted-browser-report.json)。沒有測量重複冷暖啟動分布，不宣稱效能改善。

驗收後登出兩個測試帳號；以可回復方式停用測試 User／Staff／Store，隱藏測試 entitlement，停用並清除測試碼／驗證時間及退休合成通道資料。刪除操作的工具確認過期，未重試刪除，也未將保留的停用資料稱為已刪除。沒有正式資料變更，未發 LINE／Messenger。

真實 Meta OAuth／訂閱／收發、App 對外發布、共享 AI 問答與真人接手仍未驗，正式 migration／合併／部署亦未執行；本次完整隔離 UI／後端驗收通過，不等於正式發布驗收通過。下一步由執行者提出限定測試粉專／測試帳號的真實 Meta 驗收方案，取得與現有封鎖範圍不同的外發授權後再執行。


## 下一階段真實 Meta 驗收範圍（待指定粉專）

使用者回覆「好 下一步」後先準備路徑，尚未將此視為指定任何正式粉專。需取得測試粉專名稱／URL 與對應的自願測試帳號，再固定 Page ID、PSID、隔離門市及單次有效期；不能使用全部店家或全部收件人白名單。

目前候選 `messengerOnboardingReady`、`messengerGraph` 與 Send API 都遵守 Preview 外部封鎖；既有完整預覽不能直接當真實 Meta 測試環境。程式 callback 依 MESSENGER_OAUTH_REDIRECT_URI 決定回傳 origin，並驗證同一瀏覽器的 state cookie，因此不可從預覽登入後借用正式 callback，也不能移除 cookie／操作者／門市核對來讓流程通過。

在指定粉專之前不更動 Meta App 的共用 webhook，不訂閱既有正式粉專，不複製正式 App Secret 到預覽，也不解除通用 Preview 外發封鎖。真實驗收必須先完成對指定 Page／測試接收者的精確隔離設計與適用授權；若沿用現有 App，須先核對 callback 與 webhook 的影響範圍，避免改動其他店的來訊路由。

驗收順序：正常店長登入 → 真實 OAuth → 僅選指定粉專 → 後端確認訂閱 → 測試帳號傳一次測試碼 → 系統回覆確認送達 → 後台確認 verified → 啟用／停用與舊碼重播。僅開通驗證不代表共享 AI 問答／真人接手已完成。完成後撤銷測試連接與退休測試帳號，維持正式發布保護。


## 店家不交付帳密的產品開通（本輪接續）

使用者指定暖暖蒸足，並明確要求店家帳密不得交由平台／客服代填。本輪停止代操作登入；店長只在 Facebook 自己的官方授權頁登入，平台收到一次性 code 後交換必要授權憑證，沿既有 AES-GCM 加密儲存。沒有取得、保存或公開店家的帳密。正常 SaaS 帳號登入與 Facebook 授權分開。

已補：開通區說明官方登入、選粉專、測試後才啟用；加上 Facebook 商業整合管理連結，明示停用本店回覆與移除 Meta 整合不同，移除可能影響同帳號授權的其他粉專。API 使用 strict operation schema，帳密欄位及其他未知欄位一律拒絕，不記錄原始輸入。OAuth 起點與 callback 共同檢查 HTTPS、相同 origin、指定 callback path、禁止 userinfo／query／fragment；不同站台在任何 state 寫入或 Meta 交換前拒絕，不能借正式回呼繞過隔離。

本輪聚焦測試 5 檔 56 項通過；TypeScript 初輪發現 revision 可為 undefined，已加入缺少 revision 的明確拒絕後重驗；最終型別與 lint 結果以本輪檢查為準。先前 hosted-browser-report 是舊候選證據，新說明文案尚須新 Preview，不沿用為本輪 UI 通過證明。

### 對外發布條件（平台負責，不能要求每家店交帳密）

| 項目 | 目前證據／待辦 |
| --- | --- |
| Facebook Login for Business | 已有現有 App／Login Config，OAuth 草稿；真實流程未完成 |
| App Review／Advanced Access | 先前後台僅顯示可供測試；一般店長不應被要求加入開發者／測試員角色作為長期開通方式 |
| Tech Provider access verification | Meta 官方說明適用權限含 pages_show_list；與 App Review 獨立。目前未取得此 App 業者資格的核准證據 |
| 所需權限 | 只審查 pages_show_list、pages_manage_metadata、pages_messaging 對應實際功能；不擴加廣告權限或改用 FBE 全套來規避審核 |
| 隱私政策、資料刪除與撤銷 | 既有政策 URL 不代表程序完成；需核對實際刪除指示、撤銷 callback／失效處理、保留期限及權杖生命週期。本輪僅新增官方管理入口，尚未實作自動撤銷 callback，不得稱已完成 |
| 審查素材 | 使用店長自行登入→授權→選粉專→收發測試→啟用／停用的實際錄影、隔離審查帳號及權限用途說明；不可用合成畫面冒充真實 Meta 成功 |
| 平台管理者操作 | 商家驗證、合約／聲明及申請送出只由有權限的平台管理者完成；與店長日常授權分開，不再要求店長替平台登入後台 |
| 正式發布 | migration、合併及 Production 部署維持原核准流程；本次未執行 |

官方依據（2026-12-11 查閱）：https://developers.facebook.com/docs/development/release/tech-providers/ 、https://developers.facebook.com/docs/facebook-login/changelog/ 。上述查閱證明平台規則，不證明本 App 已核准。Facebook Help 網頁受 robots 限制，未繞過。
