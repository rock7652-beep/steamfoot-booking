# 蒸管家 Automated QA Framework MVP

2026-12-07 使用者核准：**拋棄式隔離環境為唯一預設，Hosted 按需要補驗**。沿用原 Draft PR [#1714](https://github.com/rock7652-beep/steamfoot-booking/pull/1714)，與 #1713 保持獨立，未合併或發布。

## 預設執行

```sh
npm run qa:test
npm run qa:acceptance
# 驗另一支 PR 的精確 commit，原始碼由同 repo git archive 建立：
npm run qa:acceptance -- --source <40-char-SHA> --base origin/main
# 僅重跑上一份報告未過的群組；仍重建 PG、身分及前置，不匯入 session：
npm run qa:acceptance -- --source <same-SHA> --retry /private/report.json --out /private/retry
```

需要已安裝的 PostgreSQL 原生工具（`pg_config --bindir`，或測試機的 `QA_POSTGRES_BIN`）、既有三個 generated Prisma clients 與 Playwright Chromium。可用 `QA_CHROMIUM_PATH` 指定既有瀏覽器。沒有 GitHub Environment、固定測試帳號、業務 Secrets 或人工 baseline 設定。

執行器沿用既有本機限定 3107／55438；連接埠占用時停止，不接管既有服務。每次 `initdb` 建立私人 PostgreSQL cluster，僅監聽 loopback，資料庫由執行器建立；拒絕正式 metadata，不接收外部 DATABASE_URL。目標鎖檔每個 package 的版本／integrity／resolved 與現有安裝必須相符，schema 必須一致，否則停止，不混用另一版 client。

自動選案以 `scope.mjs` 的少量路徑對照為準：文件不跑業務；單模組選相關角色；共用認證、權限、帳務、日期、補課與不確定依賴擴大四模組。保留既有必要 CI，不以此取代發布檢查。完整 113 案只是 optional Hosted adapter 的案例目錄，不是每次 PR 的固定門檻。

## 原生操作與隔離

- 自動建立當次專用 HQ、受影響模組 OWNER／CUSTOMER；本輪新建且尚無密碼的業務 fixture actor 僅設定第一組憑證，條件更新禁止覆寫既有密碼；隨機密碼、原生 bcrypt、Email 表單或既有 customer-phone provider，核對同一瀏覽器 context 的原生 session。沒有 Cookie 匯入、JWT 偽造、產品登入捷徑、密碼擷取或既有帳號重設。
- 重用現有業務／權限單元與真實 PG suites，依來源版本執行，不複製計費邏輯。`native-makeup.pg.ts` 補上原生購買→請假→排補→取消重排→到課→更正與重送檢查，3200 元／四堂、單堂 800 元按 50% 拆帳為 400 元的預期值獨立固定，實際呼叫月結確認與教師付款，再核對凍結資料；fixture 不冒充購買成功。
- 主機 TZ 明確 UTC 並記錄；業務日期仍沿用 Asia/Taipei 共用函式，不宣稱不同主機時區差異已修復。
- 應用只收到乾淨測試環境，不繼承正式連線、通知／付款憑證或平台 token，不啟動 delivery worker。Node preload 阻擋非 loopback TCP／TLS／DNS／fetch 與 UDP，另有真實程序否定測試；瀏覽器限定同 origin。這是測試端縱深防護，不是對任意惡意程式碼的 OS sandbox，也不取代產品原有通知 guard。
- 正常、失敗或中斷均停止應用與自建 PG，移除私人目錄及資料；OS 強制 SIGKILL 無法執行 finally，CI job 銷毀為最後隔離邊界。本機意外殘留只允許依執行紀錄處理自建 cluster，不能停止不明服務。

## 四態與證據層級

報告分清 safety、native-unit、native-service-postgresql、native-login、synthetic-component-browser、Hosted 與實機。單元／服務通過不等於登入後 UI 通過；元件與模擬尺寸不等於真機。

PASS／FAIL／BLOCKED／SKIPPED 分別計數。範圍外或續跑未選項目以原因記 SKIPPED，絕不算 PASS；本次必要項目缺證據為 BLOCKED。整體完成須本次必要項目全部通過，不要求所有 PR 跑滿 113 案。CLI／CI 的 exit code 對應 `automationComplete`（可執行自動化範圍），整體 `complete`／`scopeComplete` 仍包含必要補驗；CI 綠燈不代表發布門檻完成。執行中一律不標完成。需要補驗的 Hosted／真機／UI 缺口仍列出，不因本機測試過就解除發布門檻。

報告僅含允許欄位與固定錯誤碼。密碼只在記憶體；不保存 session、storageState、trace、HAR 或登入錄影／截圖。原始 Vitest JSON 僅在私人暫存目錄解析後刪除，不上傳。失敗截圖沿用 `browser.mjs`，只允許單一合成元件範圍並遮罩輸入；沒有安全範圍即標示 unavailable。

UI／Settings、HQ Hidden／Locked／Enabled、第 40 節 RWD 與操作情境規範繼續適用：後台桌機／iPad 兩方向、前台 360／390、共用窄容器、實際樣式／狀態保留及操作可達性；按影響選案，不降低必要尺寸或權限檢查。

## 必要 Hosted 補驗

見 [HOSTED_SETUP.md](HOSTED_SETUP.md)。僅針對部署 SHA／READY、真實網域 Cookie／redirect、受管 DB／pooler／RLS、serverless／cache 差異，以及涉及的 LINE／LIFF／真機。沿用合法既有平台存取；沒有權限只阻擋依賴項目，不要求管理者先建立 Environment 或固定九帳號。

`npm run qa:hosted -- --only <case-prefix>` 保留為 optional 原生 Hosted adapter，僅在已有合法受保護 runtime 綁定時使用，沒有九角色／113 案強制前置。來源 validator、Preview 保護與正式環境拒絕維持；不得為測試放寬。

原始 [PLAN.md](PLAN.md) 保留歷史提案；以上核准決策取代其強制 Hosted 配置方向。[VALIDATION.md](VALIDATION.md) 保留早期證據，不將歷史結果重新算入本次。最新實作與 #1713 應用結果另附去敏報告；發布仍須既有 CI、審查與明確授權。

最新首例與成本驗證：[拋棄式預設／#1713 實測](SIMPLIFIED_VALIDATION.md)。

### #1713 剩餘 UI 補驗與審查交接

相同產品來源仍有效時，可用 `npm run qa:acceptance -- --source 2389026bda02cdfb69c7cabaa9636e774a79e2c2 --only native-ui --out /tmp/qa-1713-ui` 補驗業務 UI 群組。這是同一個拋棄式執行器的選案；仍自建 PG、合成原生身分及必要非零 fixture，結束後銷毀，不新增帳號管理或 Hosted 預設流程。原生 OWNER、MANAGER、CUSTOMER 分別記錄；隔離 MANAGER 只給所需的既有讀取權限，不能以 OWNER 登入替代店長證據。

唯讀頁面基線不計原生交易成功；UI 帳務須另外透過原生操作與獨立預期值核對。新補驗結果與舊444項證據分開，不重算有效 PASS；未解決斷言／逾時及必要平台／真機證據維持四態。[兩支 PR 的 Claude 審查交接包](CLAUDE_REVIEW_HANDOFF.md) 明列可重現入口、證據層級與未驗範圍；準備包不代表 Claude 已執行審查。[CLI 輸出事件與遮蔽](CLI_OUTPUT_INCIDENT.md) 是同一交接的一部分。
