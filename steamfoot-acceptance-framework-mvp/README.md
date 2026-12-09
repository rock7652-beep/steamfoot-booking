# Automated QA：依影響選案的拋棄式驗收

唯一預設入口：`npm run qa:acceptance`。沿用既有 Vitest、Playwright、PostgreSQL、原生認證及 migration SQL；沒有正式登入捷徑、固定測試帳號、GitHub Environment 或新管理頁。

## 選案與兩種完成條件

本機執行時，將 `BASE_SHA` 設為受評來源的分支起點（例如 `git merge-base HEAD origin/main`）或受評單一提交的第一父提交。base 必須是 source 的祖先；main 前進後，尚未包含最新 main 的本機分支應使用自己的分支起點。空差異或沒有可執行的原生測試會回報 `BLOCKED`。

```sh
npm run qa:acceptance -- --source HEAD --base "$BASE_SHA"
npm run qa:acceptance -- --source HEAD --base "$BASE_SHA" --retry /path/to/report.json
```

- 一般 UI：選取變更的既有測試與同名測試；沒有對應原生業務 fixture 時，UI／RWD及必要裝置證據列 `BLOCKED`，不憑空要求別項功能的 fixture，不啟動 Next 或帳務回歸。
- 補課：依業務風險擴大四模組既有單元／PG測試，並發現目標來源內的補課／堂數調整測試。沒有PR編號、特定版本或注入功能測試的規則。
- 帳務、權限、共用服務或schema：擴大跨模組既有回歸；必要可執行測試缺檔、未執行、skip或失敗，CI gate必須不通過。
- 功能特有的原生業務操作、合成身分／資料、RWD與收據斷言，由原功能PR的既有測試／QA腳本維護。共用 `browser.mjs` 保留本機隔離環境的原生Email／手機表單／Auth.js provider登入、角色／店家核對與限定範圍的遮罩截圖；不承載業務矩陣或規則。

PR 的 `Required CI and QA` 彙整必要 CI 與 Automated QA。QA 以 GitHub 暫時合併提交為 source，第一父提交為 base，並核對第二父提交與 PR head 一致。正式 main 歷史驗收以 `workflow_dispatch` 提供完整 `source` 和 `base` SHA，分別是 main 第一父鏈上的受評提交及其第一父提交。報告記錄 source SHA、tree、base 和 runner。PostgreSQL CI 也採用 PR 暫時合併提交，以驗證合併後的樹。Hosted／原生頁面證據須對應其精確來源。

報告只有 `PASS / FAIL / BLOCKED / SKIPPED`；只有明示不適用或保留同版PASS的群組可 `SKIPPED(required=false, reason)`。retry僅沿用來源／base／runner hash相符、前置與清理成功、完整結束且每份必要suite確有PASS結果的群組；缺少／不完整／版本不符的證據一律重跑，不把零測試算通過。報告的PASS數是assertion數，不是業務情境數；Framework合約不代表產品業務已驗。

`summary.automationComplete` 決定CLI exit code，只檢查已選可執行的CI項目；`summary.complete` 還要求所有必要release證據通過。UI／Settings、HQ三態、RWD、角色隔離、帳務、必要Hosted與真機規範維持。綠色CI不能抵銷必要BLOCKED，也不是合併／部署授權。

## 隔離與生命週期

- 僅接受Git來源／base／報告路徑，不接受外部DB或身分；正式環境標記直接拒絕。
- 需要PG時，自建 `acceptance_test`、只聽權限0700私人目錄的Unix socket，TCP listen_addresses為空。URL的socket覆寫只在明確owned marker、同UID及0700路徑均匹配時允許；普通遠端host覆寫仍拒絕。
- Prisma三份schema加上從現有migration擷取的raw表／必要SQL初始化；伺服器data_directory須匹配該次owned目錄才寫入。未宣稱這是所有正式migration的完整rehearsal；功能新增SQL時需同步其隔離需求。
- 子程序用私人HOME／XDG／TMPDIR與環境白名單，不繼承憑證、debug或外部DB；Node外連與其他Unix socket拒絕，瀏覽器限制同origin。這些是可信受審測試的防誤用界線，不是任意惡意程式的OS sandbox；fork CI仍不得配置Secrets。
- 每次保存0600 owned紀錄（UID、PID／啟動時間、私人路徑、子程序），watchdog處理owner SIGKILL；下次啟動只重收已確認死亡的自己紀錄。停止PG失敗不刪data，報BLOCKED，禁止廣泛kill／刪除陌生cluster。
- 已核對lockfile／generated schema後連結既有套件／clients；預設不啟動Next，因此不需複製node_modules或改Turbopack。不同依賴／schema需自己的安裝，現有runner會明確BLOCKED，不偷偷重裝。
- 不保存密碼、session、trace、HAR或原始業務日誌。原始Vitest JSON只在私人目錄解析後刪除，對外只有固定錯誤碼與去敏報告。

原生測試的冷隔離啟動預設15秒test budget，保留測試明示的timeout；整群仍限5分鐘，不改DB pool／交易timeout。

Linux Node 24以上／既有PG工具是執行前置條件；低於24會在來源／DB操作前明確BLOCKED（NODE_24_OR_NEWER_REQUIRED）；`QA_POSTGRES_BIN`可指定已安裝工具位置，不是資料庫憑證。CI先跑 `npm run qa:test` 及 `npm run qa:test:pg`，後者實際驗證私人PG、Prisma、raw schema與SIGKILL清理。

## 必要 Hosted 與真機

只驗證變更確實依賴的平台事實，沿用現有Vercel／Playwright工具及各功能既有隔離守門；先核對精確SHA、資料庫、通知封鎖、模組資格與非零業務基線。無合法配置時列BLOCKED，不猜密碼、重設帳號或要求管理者維護新設定。正式資料／開關與通知不得拿來測試，模擬尺寸不能取代真機。

[Claude審查修正及三情境證據](../docs/qa/framework-review-20261207.md) · [CLI遮蔽事件](../docs/qa/CLI_OUTPUT_INCIDENT.md)。歷史功能證據在 `docs/qa/archive-20261207/`，只作歷史，不控制選案或gate。
