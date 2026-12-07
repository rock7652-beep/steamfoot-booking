# #1713／#1714 獨立審查交接（2026-12-07）

狀態：使用者選擇先備妥審查交接包；目前沒有 Claude Code CLI 或已配置的 Claude 審查 workflow，**尚未執行 Claude 獨立審查**。本文件與兩支 PR 的驗收留言是同一交接入口，不新增審查管理系統。

## 版本與授權

- 產品：[Draft #1713](https://github.com/rock7652-beep/steamfoot-booking/pull/1713)，精確受評來源 `2389026bda02cdfb69c7cabaa9636e774a79e2c2`；本輪沒有修改其產品分支。
- Framework：[Draft #1714](https://github.com/rock7652-beep/steamfoot-booking/pull/1714)，`codex/acceptance-framework-mvp`。本交接與補驗程式只進入該 PR；補驗程式 commit `3797431b8`；文件完成後的最終 head、檢查與四態明細以兩支 PR 的本輪驗收留言為準。
- 可做：讀取兩支 diff、核對證據、在拋棄式環境重現未解決案例並提出 findings。
- 未授權：合併、正式部署、正式資料／權限／功能開關寫入、正式通知、讀取或輸出憑證。審查不增加上述授權。

## 已有證據及不可替代範圍

[首輪證據](SIMPLIFIED_VALIDATION.md) 為 444 PASS／0 FAIL／5 BLOCKED／0 SKIPPED。來源版本不變；不重跑、不加總成新的通過數。包含原生登入九身分、376 項原生單元、44 項真實 PG、實際音樂會員頁及元件 RWD；只有明列層級才代表相應業務證據。

原生服務音樂情境透過購買3200元四堂、請假／補課／取消／重約／出席／更正、月結及400元教師實付，再以獨立預期值核對。新的四模組 UI 方案資料是唯讀頁面基線，**不是原生購買或四模組 UI 帳務已完成的證據**；不能用直接 SQL 建立的6000元基線替代原生業務驗收。

手機 provider 登入不等於手機登入表單成功；模擬 Chromium 尺寸不等於 iPad Safari／LINE LIFF 真機；UTC 主機＋台北瀏覽器不等於兩種主機時區結果一致；隔離本機成功不等於精確 Hosted SHA 的平台事實已驗。

## 審查焦點

1. #1713：四模組方案／補課呈現、取消／完成／更正後狀態，以及會員與店長是否一致。美業沒有補課語意，禁止為共用呈現捏造業務流程。
2. 權限：正向功能可用後再驗證跨店讀取與會員後端拒絕；登入角色匹配不能單獨代表權限矩陣通過。原生 OWNER 與 MANAGER 不可混稱；補驗另建四模組 MANAGER 合成身分，只給既有 customer.read／wallet.read／booking.read，登入、正向頁面與跨店拒絕結果分別記錄。
3. HQ：HIDDEN／LOCKED／ENABLED 要核對原生 HQ 儲存、設定入口與直接路由；不得只看資料庫 entitlement 就算通過。
4. RWD：後台1366／1920桌機、1024×768／768×1024 iPad模擬；會員390／360手機。溢出偵測只有幾何證據，不能替代可讀性、操作、草稿保留及真機驗收。
5. #1714：只允許自建 PG／合成身分／loopback 原生登入，finally 銷毀；明確區分 fixture、原生服務、業務 UI、Hosted 與真機。FAIL／BLOCKED／必要 SKIPPED 都不能發布。
6. [CLI 事件與遮蔽](CLI_OUTPUT_INCIDENT.md)：只檢視去敏事件記錄、輸出邊界及 canary 測試，不重放已過期下載 URL，也不另索取正式憑證。

## 重現入口

沿用 [README](README.md) 的本機工具前置條件；不需要 GitHub Environment 或固定測試帳號。

```sh
npm run qa:test
npm run qa:acceptance -- --source 2389026bda02cdfb69c7cabaa9636e774a79e2c2 --only native-ui --out /tmp/qa-1713-review
```

`--only native-ui` 只補業務 UI 群組並建立必要的新環境／登入／原生服務 fixture，不重跑已保留的單元、PG 或元件群組；此前有效證據不重複計數。相同來源及執行器的失敗續跑沿用 `--retry <report.json>`；程式變更後禁止把舊 runner 的續跑當成同版證據。

審查輸出請分 P0／P1／P2 findings（含檔案／行號／觸發條件／影響／必要修正），另列未重現項目。沒有 findings 不代表未驗範圍通過，也不代表獲准合併或部署。

補驗調整過程中 r1–r5 是定位 fixture／原生入口／去敏錯誤訊息與等待條件的探索紀錄；中止後的連帶失敗不列為產品缺陷。只將 final 輪與明確保留的先前有效結果作為本輪交接證據。未解決的 FAIL 是斷言失敗，不直接推定正式站洩漏資料；需要依來源、請求與正向控制重現。

## 本輪補驗交接結果與明確限制

[完整去敏盤點](remaining-1713.summary.json)：**37 PASS／0 FAIL／24 BLOCKED／4 SKIPPED**，`nativeRunComplete=false`、`cleanup=DESTROYED`。這是前置條件受阻後的交接盤點，**不是完整原生 UI run 通過**。其中11個未完成UI選案及4項獨立必要補驗逐項列 BLOCKED；不重算之前444項通過，也不把未驗項目當通過。

原始執行器報告保留 **37 PASS／11 FAIL／13 BLOCKED／4 SKIPPED**。11個FAIL全在停止前尚未完成的清單中，是停止app後的連帶錯誤；交接盤點列 BLOCKED，沒有刪除原始計數或把它們改成PASS。已修正取消分類：中止後不得再執行業務操作，進行中／待執行的驗收列BLOCKED；新增原生 UI 全部取消時不碰角色／業務資料的回歸。另移除React私有props作為互動就緒條件，保留Playwright原生操作與結果斷言。37項已通過案例不依賴這兩項修正，保留原來源／執行器版本；沒有重跑。

已確認13個原生登入、蒸足OWNER／MANAGER／會員方案頁幾何RWD，以及四模組會員後端／HQ拒絕等限定案例。仍缺：

- 運動舞蹈／音樂／美業OWNER、MANAGER方案頁，共6案；美業會員互動1案。頁面找不到預期方案或互動逾時，不能宣稱全業務頁已驗。
- 四模組HQ三態12案未通過；蒸足原生UI完成後同步與帳務收據案尚未完成。reload／服務投影不等於暖頁焦點返回後自動同步；四模組原生UI購買／收入／月結／教師拆帳也未全部完成。
- 跨店拒絕目前測的是共用 `/dashboard/customers/[id]`，**不能替代課程／美業原生專用讀取與交易端點的跨店授權驗收**。RWD PASS僅涵蓋明列尺寸的方案存在與無整頁水平溢出；觸控尺寸、可讀性、草稿保留及真機另驗。
- 手機登入表單、主機時區差異、必要精確Hosted runtime、iPad Safari／LIFF真機各自BLOCKED，不要求管理者配置Environment／固定帳號來掩蓋缺口。

框架前置條件已確認一項具體缺口：自建DB缺少 `SportsStagingSessionRule`（只讀to_regclass=false）；原生 `src/server/actions/sports-staging.ts` 會讀它，既有 `supabase/migrations/20261018020054_sports_cancellation_ledger_and_schedule_rules.sql` 有其定義。初始化只有Prisma schema不足以代表原生工作台完整ready。獨立審查應優先核對如何沿用現有隔離schema／seed／原生業務操作補足，避免另建管理系統或放寬產品守門；這不是已確認的正式站產品故障。

正式站未改動。所有測試身分／資料庫已銷毀；55438及3107的IPv4／IPv6監聽已釋放。沒有完整Hosted矩陣、真機或Claude審查通過的主張。
