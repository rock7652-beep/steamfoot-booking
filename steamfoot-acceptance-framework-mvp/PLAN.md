> 歷史原始提案：2026-12-07 使用者已核准以拋棄式隔離環境為唯一預設、Hosted 按需要補驗；現行入口與完成語意以 [README](README.md) 為準，下文保留原規劃供審查，不代表強制配置仍適用。

# 蒸管家共用自動化驗收：最小可行方案（另案草案）

日期：2026-12-07，Asia/Taipei。盤查版本：PR #1713，`1b2d22687d966431856a0f53b36e80fe9618d232`。
本文件只規劃；未新增登入能力、workflow、帳號、部署或正式資料操作，也不加入 #1713。

## 盤查結論

應整合既有測試與帳號設定，不建立另一套產品登入。例行驗收以 runner 取得隔離帳密，透過原生登入表單建立記憶體中的瀏覽器工作階段；品牌管理者只看結果與授權上線。

- `scripts/qa` 現有374個檔案，其中159個檔名為 browser 或登入腳本。大量腳本已使用真實表單、Playwright、實際 Server Actions、PostgreSQL 收據及失敗截圖。
- 專案 package.json 未直接宣告 Playwright，根目錄沒有 playwright.config。腳本混用環境工具的 Playwright、絕對安裝路徑及私人 `/tmp/*-access.json`／`*-login.json`，使接手時缺少可重現的帳號、來源與版本設定。
- 本次正常自動登入已實證蒸足 OWNER、運動 CUSTOMER。HQ ADMIN 是使用者在隔離桌面正常登入，不能冒稱 OWNER 或會員。
- 另找到音樂既有 qa-life／qa1336 合成會員及美業既有合成會員；未找到本輪可用的私人憑證來源。找得到帳號不等於能自動登入，不能推測密碼、取出雜湊試猜或重設。
- 蒸足既有測試會員無 Email；必須走 `src/app/customer-login-form.tsx` → `customerLoginAction` → 原生 `customer-phone`。後台 Email 登入不能當全角色統一入口。
- `customer-review-access.ts`、LIFF acceptance ID 及 course-portal-acceptance 都有精確支線／環境限制，不能拿到 #1713 使用，亦不能把管理者 frontend-preview 算作會員真實登入。
- 本 Preview 美業頁實際顯示「美業模組尚未開放」；`src/server/beauty/access.ts`、美業 page 以 `BEAUTY_MODULE_ENABLED === '1'` 判斷。應在 preflight 直接回報環境能力不足，避免登入後才發現不能驗。

## 直接沿用的基礎

| 能力 | 現有來源 | MVP 做法 |
|---|---|---|
| 正常帳密登入 | `src/lib/auth.ts`、`src/server/actions/auth.ts`、`customer-auth.ts`、`src/app/customer-login-form.tsx` | 兩個登入 adapter：後台 Email、會員原生手機密碼；已證明可用的合成會員 Email 登入保留為明確個案 |
| 本機全流程 | `scripts/qa/plan-grid-real-acceptance.mjs`、`plan-session-adjustment-login-browser.mjs`、`course-mixed-enrollment-lifecycle.mjs` | 沿用業務步驟及權威查詢；本機專用 scope 保持本機，不把 local seed 指向 hosted DB |
| Hosted 原生操作 | `scripts/qa/checkout-phase3-roster-browser.mjs`、`checkout-phase3-beauty-browser.mjs`、`calendar-collection-browser.mjs` | 將散落的私人設定改接共同 manifest／secret 輸入，保留不重複購課及結果未知先查回規則 |
| 隔離護欄 | `consultation-preview-scope.mjs`、`sports-shared-card-preview-scope.mjs`、`sports-live-flow-qa-scope.mjs` | 呼叫現有 validator，新增 runner 的精確部署／帳號檢查，不放寬應用端 gate |
| 財務與實際 PG | `finance.pg.integration.test.ts`、`plan-grid-makeup-pool.pg.test.ts`、course monthly／teacher fee、beauty finance tests | 沿用計算與 PG 測試，補 hosted 原生操作的前後收據 adapter，不能以 mock 或0元不變代替 |
| CI／產物 | `.github/workflows/finance-isolated-audit.yml`、`course-mixed-enrollment-audit.yml`、`sports-shared-card-audit.yml` | 沿用 PostgreSQL service、無略過斷言與 upload-artifact；另案加入受控的 hosted acceptance 入口 |

## 最小新增內容

只做測試端整合，建議放 `scripts/qa/shared-acceptance/`。不新增產品頁面、設定、登入 provider 或測試後門。

1. **manifest 與 preflight**：非機密設定包含精確 SHA、READY deployment ID／origin、隔離 DB project、通知禁止／migration skipped 證據、四門市 ID、帳號 ID／角色、合成 fixture ID、案例與必要尺寸。確認模組已開放、必要測試帳號存在與登入方式可用，才做登入或寫入。不同 SHA／環境能力不足直接 BLOCKED。
2. **共用登入／瀏覽器 fixture**：將 Playwright 固定版本納入測試依賴與 lockfile；同一 runner 對每個角色正常登入一次，案例共用該記憶體 context。每個 context 先驗證後端 session 的 userId、role、storeId／customer membership；HQ、OWNER、CUSTOMER 分開。登出／失效即正常重新登入，禁止 JWT 簽發、session 合成、Cookie 跨機器搬移。
3. **資料收據 adapter**：蒸足、課程（運動／音樂保留不同規則）、美業分別輸出統一的收據欄位；前後查詢使用一致快照，限定 manifest 的合成 fixture。保留既有交易／權限／source-ID 關聯與 connection_limit=1 限制。
4. **案例執行與續跑**：manifest 呼叫既有腳本／步驟，先選本次影響面。保存案例 checkpoint；相同 SHA、部署、fixture revision、角色、尺寸與資料狀態的既有通過證據可沿用。交易結果未知只查原 requestKey／bookingId，絕不自動另建或重送。資料變更後只重驗受影響案例。
5. **報告與截圖**：共同 JSON schema 與一份人可讀 HTML／Markdown 報告，收集失敗截圖與必要成功狀態；不再依賴人工逐頁找問題。

優先包裝現有 mjs／Playwright API；MVP 不要求全面改寫159支腳本、不建立新測試 DSL、不額外開一套後台。正式產品程式保持原生認證。

## 安全的自動登入

- 帳號 registry 只保存合成 userId、門市、角色、登入類型及 secret reference，不保存明碼。帳密由既有受管 secret／CI protected environment 注入該次 runner；本次環境尚未有可用綁定，不能假稱已串接。
- 第一次另案導入時，盤點並由管理者一次性提供現有測試帳號的安全憑證綁定；既有帳號不重建、不改權限、不重設密碼。缺角色若確需建立，需該案另行明確授權，不能讓 seed 每次 upsert／重設既有帳密。
- 本機 disposable profile 與 hosted isolated profile 使用不同 manifest、secret scope 與 validator。Hosted 精確綁定指定 Preview、SHA、隔離 DB、測試門市／帳號；正式網域、正式 DB、production metadata、未知 userId 或 scope 不符均在寫入前拒絕。
- 輸入憑證仍經原生 provider、bcrypt 驗證、帳號狀態、門市資格與完整權限檢查。不依賴「略過登入」flag；不新增產品端僅憑 QA env 即可登入的入口。因此沒有待隔離的正式認證旁路。
- 不使用正式會員資料或 copied 顧客作 fixture。Vercel Preview 存取與產品會員認證是兩件事，報告分別記錄。
- secret、Cookie、session、Authorization、分享 token、含 token URL 不進報告／trace／HAR。登入步驟不錄 trace，失敗截圖清除或遮蔽憑證欄位；測試結束關閉 context，私人暫存不列入產物。

## MVP 覆蓋與驗收標準

| 面向 | 最小覆蓋 |
|---|---|
| 模組／角色 | 蒸足、運動舞蹈、音樂、美業；1個HQ ADMIN context＋每模組OWNER與CUSTOMER，共9個明確身分。HQ店家視角不代替店長／會員證據 |
| RWD | 後台1366×900、1024×768、768×1024；會員390×844與360px窄手機；共用格窄容器。檢查可讀、44px主要觸控、無整頁溢出、旋轉後選取／草稿保留；標明模擬尺寸，iOS／LINE真機仍另列 |
| 補課／格子 | 原缺席／請假、排補、完成、取消、再次請假／未到、資格過期與出席更正；原日期、格數及來源關聯。無資格不產生補課；美業無原生補課列N/A，不新增機制 |
| 權限 | HQ HIDDEN／LOCKED／ENABLED，加角色權限、跨店／跨會員拒絕；直接入口與Server端拒絕均有證據。只在另案授權的隔離fixture設定三態，不改正式店開關 |
| 堂數 | 原卡與補課權益分開核對；有效DEBIT／更正／RESERVE／RELEASE與remaining、held、available符合原業務規則。不得用帳本總和粗推，也不得新加一格遮掩差異 |
| 財務 | 每模組至少一組非零購課／收據；讀取日期格前後帳務雜湊不變。生命周期操作依原規則核對預期delta，原購課／原扣堂不重複；不能要求合法授課計酬也全數不變 |
| 月結／拆帳 | 原已結月結revision／fingerprint不被讀取或補課顯示改寫；未結月份以現有計算讀取對帳。核對教學出席、費率快照、應付／已付及更正；不以付款0筆當作拆帳通過，不自動實付或結正式月份 |

報告每案記錄：caseId、module、真實role、storeId、fixture ID／revision、精確SHA／deployment、資料可用與完成時間、尺寸、預期／實際差異、前後收據摘要、截圖及限制。結果為 PASS／FAIL／BLOCKED／N/A；必要案例有FAIL或BLOCKED，整體不通過。SKIPPED不能折算PASS；舊PR證據不能替代本版hosted驗收。

## 另案落地順序與交付

1. 先補齊9個角色的帳號／secret references與環境能力 preflight，做正常登入、錯誤帳密、錯店與正式環境拒絕驗證；不部署產品。
2. 將既有方案格／補課、財務收據與權限案例接進共同 runner，提供 `--only`／`--resume`；完成桌機、iPad、手機矩陣與統一失敗產物。
3. 接既有 CI：本機 PG 仍走現有 jobs；hosted 使用受保護的手動驗收 workflow，輸入現成 READY deployment ID／SHA，完全不負責建立部署。外部PR不取得測試密鑰。產物保留7日，正式合併與部署仍須使用者各自授權。

MVP 完成門檻：四模組9身分可在無人工輸入下正常登入；正式目標／錯帳號在任何寫入前被拒；必要生命周期、非零帳務與權限案例通過；可重入而不重複交易；失敗自動出報告與去識別截圖；相同有效證據續跑不重做。品牌管理者只處理結果、真正的真機需求及上線授權。

本案不承諾既有帳密未綁定、模組未啟用的 Preview 已能完成全部驗收。需要的前置條件應在數分鐘內一次列清，不能再消耗桌面時數逐一找帳號。

