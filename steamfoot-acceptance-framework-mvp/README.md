# 蒸管家 Automated QA Framework MVP

Hosted 安全配置接續入口：[一次性安全綁定、實際 metadata 盤查及 #1713 缺口](HOSTED_SETUP.md)。`npm run qa:hosted` 僅消費受保護 runtime 的 `QA_HOSTED_PROFILE`；`--matrix` 在同一批 contexts 先驗九身分再執行113案。未配置時保持 BLOCKED，不使用本機合成登入結果替代 Hosted 證據。

原始完整提案保留於 [PLAN.md](PLAN.md)，規劃 commit `848cc3dc1` 先於實作提交。2026-12-07 使用者已核准獨立實作；[Draft PR #1714](https://github.com/rock7652-beep/steamfoot-booking/pull/1714) 從 main `8828f80863634a244b631d89ae3c61cae3d88aab` 分出，不含 #1713。此目錄的 README 是實作入口，原提案的歷史描述不當作已完成證據。

只新增測試端整合，沒有產品管理頁面、認證 provider、測試 JWT、Cookie 匯入或正式資料寫入。Playwright 固定 `1.62.1`；沿用 `pg`、三個 Prisma schema、原生 Email 表單／會員手機密碼認證與既有業務測試。不改正式業務規則，也不建立第二套計費引擎。

## 執行與結果

```sh
npm run qa:test
# 先依既有本機規範啟動拋棄式 PostgreSQL（55438/sports_live_flow_test）。
QA_FRAMEWORK_PG_URL=postgresql://postgres@127.0.0.1:55438/sports_live_flow_test npm run qa:test:pg
npm run qa:regression -- unit
# 沿用 finance-isolated-audit 的 schema 準備方式，只適用剛建立的拋棄式本機 DB。
QA_FRAMEWORK_PG_URL=postgresql://postgres@127.0.0.1:55438/sports_live_flow_test npm run qa:regression -- postgres
npm run qa:acceptance -- --manifest /private/manifest.json --evidence /private/evidence.json
npm run qa:acceptance -- --manifest /private/manifest.json --evidence /private/evidence.json --resume
npm run qa:acceptance -- --manifest /private/manifest.json --evidence /private/evidence.json --only sports.
```

`QA_CHROMIUM_PATH` 可指定既有 Chromium；一般 runner 預設使用 Playwright 配對瀏覽器。合約測試在 Cloud 預設既有 `/usr/bin/chromium`，CI 使用固定版 Playwright 的 Chromium。

無人工登入的九身分原生演練：在**全新**、已用既有 Prisma schema 初始化的拋棄式 DB 執行 `QA_FRAMEWORK_PG_URL=postgresql://postgres@127.0.0.1:55438/sports_live_flow_test node scripts/qa/shared-acceptance/local-identity-smoke.mjs`。它沿用原生 User／Staff／Customer／bcrypt，建立全新隨機前綴的 HQ、四模組 OWNER 與 CUSTOMER，密碼隨機產生且只留記憶體。蒸足會員明確選擇既有 `customer-phone` provider，其餘合成身分走既有 Email 表單；不 upsert、不重設既有帳密。啟動乾淨環境的本機 Next、正常認證後核對後端身分；結束關閉應用，DB 由執行者銷毀。每輪報告分目錄保留，此演練只驗登入，不算業務流程通過。

預設輸出 `artifacts/shared-acceptance/report.json` 與 `report.md`；資料夾 0700、報告 0600，已 gitignore。CLI 整體完整通過才回傳 0；必要案例有 FAIL／BLOCKED／SKIPPED 時回傳 1，配置錯誤回傳 2。`--only` 保留其餘必要案例為 SKIPPED，不能藉篩選宣稱全套通過。`--only identity` 可只驗九個真實身分。

## 四模組與九身分

[manifest.example.json](manifest.example.json) 只有 registry／fixture 形狀，**不是已建帳號、可用憑證或已驗環境**。完整矩陣 113 案：HQ 身分一案、四模組各 OWNER／CUSTOMER 身分、HQ／OWNER／CUSTOMER 各五尺寸 RWD 與跨店／跨會員權限、HQ 三態、四類帳務、既有生命週期狀態回讀。缺角色、模組 gate 未確認、缺 native baseline 或帳密，保留必要案例並 BLOCKED。

registry 只保存精確 userId／storeId／customerId、角色、登入類型和 `QA_*` 環境變數引用。先用實際 DB 核對 ACTIVE、Staff／Customer membership、合成 Email 與精確登入識別，再正常登入；後端 `/api/auth/session` 必須逐欄相符。每個角色獨立 context，只在記憶體重用，結束即關閉。原生登入失敗不猜密碼、不重設、不反覆要求人工登入。新本機 smoke 僅建立拋棄式新帳號；hosted 一律沿用已核准帳號，缺少則一次列明安全綁定前置條件。

`login.kind=email` 驗原生後台表單；`phone` 選兩階段會員表單；`phone-provider` 明確使用既有 Auth.js `GET /api/auth/csrf`＋`POST /api/auth/callback/customer-phone`。後者仍須真實 CSRF、phone、password、storeId，經原生 bcrypt／中央身分連結／門市檢查，callback 不跟隨 redirect，之後核對同一活 context 的真實 session。沒有新增 provider、簽發 session 或跳過密碼；不自動從失敗 UI 改算 provider PASS。報告逐案記錄 loginMethod。原生 provider 驗收不能宣稱手機登入表單 UI 已通過，該表單目前本機在 PHONE_STATUS 受阻，保留原 BLOCKED 證據。

## 環境證據與護欄

執行者／受保護環境提供獨立、限時的 evidence JSON，至少包含 `sha`、`deploymentId`、`origin`、`fixtureRevision`、`ready:true`、`notificationsBlocked:true`、`migrationsSkipped:true`、`expiresAt`，以及 `modules:{steam:true,sports:true,music:true,beauty:true}`。這是已核對的環境證據，不能憑網址、任意 flag 或自行填寫的聲明推定安全。Runner 不探查 secret store，也不建立部署。缺證據時連 DB／瀏覽器都不建立。

- local 直接呼叫既有 `assertSportsLiveFlowQaEnvironment`：development、無 deployment metadata、固定 loopback 3107 與專用 55438 DB，連線不得含密碼／任意 query。
- hosted 直接呼叫既有 `assertSportsSharedCardPreviewEnvironment`：精確核准分支、repo 與既有隔離 DB；不擴大產品 allowlist。另要求透過受保護 runner 核對的 Vercel API 記錄 `vercel:{id,url,readyState,target,gitSource:{sha},meta:{githubCommitRef}}` 與精確 target 相符。Preview origin 只允許 `https://*.vercel.app`；正式網域、正式 metadata／DB、未知來源皆拒絕。
- 證據有效性及 fixture 合成來源由環境維護者核實；MVP 不自動簽發或從不可信 PR 接收安全證明。Hosted protected-environment secrets/workflow 的實際綁定尚須環境配置，不能把範例檔視為完成串接。
- 瀏覽器限制同 origin、封鎖 service workers、無 downloads；不發 LINE／支付請求。通知還必須在**伺服器環境**封鎖，瀏覽器封鎖不能代替此證據。不得恢復既有停發。
- DB adapters 只讀原生表，以參數化 ID 限定 fixture；每份收據採 `REPEATABLE READ READ ONLY` 並 `ROLLBACK`。不同模組保留不同堂數／扣次規則，不以帳本總和另造餘額公式。

本支線 Vercel 自動部署關閉；`main=false` 保留。沒有為 QA 變更產品 gate、production schema／migration、正式門市或正式會員。沒有必要建立付費 Preview；本案不包含產品 UI 修改。

## 接上既有案例

manifest 只提供頁面定位與經審閱的原生預期值，不執行任意 shell 或 JS：

- `routes[module][role]`：`path`、`readySelector`、`evidenceSelector`、`primaryAction`，可加 `stateSelector` 與 `grid:{selector,total,styles:[{selector,property,value}]}`。桌機1366×900、iPad1024×768／768×1024、手機390×844／360×800，核對整頁溢出、44px主操作、至少14px、原草稿保留、格數及 **computed style**；不是只讀 class。真機／LIFF 仍另列。
- `permissions[module][role]`：至少兩個 GET negative checks，分別 `scope:cross-store`、`cross-member`；每個含 `path`、`deniedSelector`、`protectedSelector`。匿名登入重導不能算權限拒絕。原生 server action 權限沿用既有固定回歸套件，MVP 不猜 action payload。
- `features[module][HIDDEN|LOCKED|ENABLED]`：預先備妥的隔離狀態含 `path`、`stateSelector`、`entrySelector`、`directPath`、`directSelector`；不為測試寫開關。HQ視角不替代真實店長或會員。
- `fixtures[module].expected`：`lessons`、`revenue`、`monthly`、`teacher` 的獨立原生收據 baseline。不要從當次 actual 自動產生 expected。收據含原卡、帳本、原收款、凍結月結 revision／fingerprint；空值／零營收不能證明完成。讀取前後 hash 必須一致。全部 baseline 只留私人配置，報告輸出 hash／筆數，不輸出個資或財務明細。
- `teacherReports[module]`：既有原生薪資／拆帳頁的 `path`、`readySelector`、`payable:{selector,amount}`、`paid:{selector,amount}`、`splits:[{selector,amount}]`。要求非零應付及拆帳，逐一比對既有服務產生的頁面與 source baseline；課程另外讀 compensation snapshot／付款。付款0筆本身不會通過，未知計酬保持 BLOCKED。這是原生報表與既定來源核對，沒有重建薪資計算。
- `lifecycle[module]`：`expectedRows` 是至少三筆具原生來源的確定 booking rows，`views` 含 `state`、`path`、`readySelector`、`expectedText`。蒸足／課程至少原課、已排補、完成、取消；美業驗 RESERVED／COMPLETED／CANCELLED，不建立補課能力。MVP **回讀預先備妥的生命週期狀態，不自動重送交易**；新寫入／全轉態旅程沿用既有原生 PG／browser 案例，須個別接入並保存同 requestKey 證據，尚未接入不能稱已驗。

固定的 `qa:regression` 包裝既有15檔業務／權限單元與4檔真實 PG，不改測試內容；驗證每個 requested file 存在且每個 assertion 真正通過，略過不當通過。原始 Vitest 資料只在私人目錄短暫解析並刪除，公共產物只含狀態／數量／檔案與來源 SHA。這與 hosted 登入後驗收是兩種證據。

PG adapter／原生回歸沿用現有 `resolveBookingConcurrencyTestDatabaseUrl`，只接受明確 loopback、`_test` DB 及安全連線參數；正式 metadata 拒絕。CI 使用 service 自動分配的 host port，避免搶占其他測試的55438。實際應用登入的 local profile 仍沿用原有3107／55438精確限制，沒有放寬產品或 hosted gate。直接載入既有 TS helper 需要 Node24 的原生 type stripping。

回歸wrapper保留明確的 `TZ` 輸入並記錄Node版本及timeZone；不替使用者偷偷切時區。現有財務測試初輪在台北主機有三項差異，在與CI相同的UTC Node／PG環境37項全過。原結果保留於驗證紀錄，不能據此宣稱跨主機時區差異已修復；正式業務日期仍由原有Asia/Taipei共用函式處理。

## 續跑與產物

`--resume` 先重新驗環境、原生身分與目前收據，只有原 PASS 的 manifest／環境／SHA／fixture revision／runner內容／lockfile／Node版本／caseId／資料hash 全部一致才沿用；FAIL／BLOCKED 重新驗，來源或資料改變則過往 PASS 失效。目前只快取身分及靜態堂數／營收／月結收據案例；RWD、權限、三態、即時計酬、生命週期保守重驗，因為目前收據子集合不能證明它們所有狀態仍相同。MVP 所有案例為只讀，不存在交易失敗後盲目重送。未來接入寫入案例必須先查原 requestKey 的權威狀態，結果未知不得新建第二筆。

失敗只截 `evidenceSelector` 指向的單一合成 fixture 元件，遮蔽所有 input／textarea／`data-qa-private`；登入頁永不截圖。缺安全範圍則明示 screenshot unavailable。禁止 trace／HAR／storageState／Cookie／session／Authorization／分享 token／secret-bearing URL；不輸出瀏覽器或 SQL 例外原文。報告只有固定錯誤代碼，私人排錯不得上傳完整 DOM 或 raw Vitest 錯誤。CI 只上傳去敏報告，保留7日。

## 完成判定

Framework 自身測試通過不等於業務驗收通過；113個必要案例完整 PASS 才能稱該 target 的全矩陣完成。每次相關 PR 列明受評來源、模組、真實角色、尺寸、各狀態、帳務差異、失敗圖與限制。正式合併／部署仍走既有授權及必要 CI，不因本 Framework 放行。

目前結果與阻擋見 [VALIDATION.md](VALIDATION.md)。
