# Hosted 安全配置與 #1713 接續（2026-12-07）

本輪只讀設定 metadata、限定合成身分狀態與非零資料是否存在；沒有 decrypt、env pull、密碼／hash 值查詢、密碼猜測或重設、帳號啟用、session 匯入、正式資料／權限／開關修改、通知、合併或部署。密碼欄位僅由 DB 回傳 `IS NOT NULL` 布林值。

## 已核對的受評版本

- #1713：`2389026bda02cdfb69c7cabaa9636e774a79e2c2`。
- 既有 Preview：`dpl_CYRDQhH1PHULM1HFfvSrCGBFpihB`，READY，非 Production，Vercel commit metadata 與上述 SHA／`codex/plan-grid-makeup-status` 相符。沒有新建 Preview。
- 隔離專案：`steamfoot-preview`／`ttworfzgwejdeolegkxl`，ACTIVE_HEALTHY。
- Vercel Preview 的 `DATABASE_URL`、`DIRECT_URL` Secret 綁定名稱存在；**沒有讀值，因此不把名稱存在算成已重新驗證部署實際連線**。
- 美業三個分支限定設定名稱存在：`BEAUTY_MODULE_ENABLED`、`BEAUTY_DATABASE_MODE`、`BEAUTY_NOTIFICATIONS_ENABLED`。沒有讀設定值，這不是當前 runtime 模組／通知驗收。
- Vercel 專案有 Authentication／Password Protection 設定；本案 runner 尚無經安全綁定的既有 Preview 存取方式，不關閉保護、不建立 project-wide bypass。
- 本輪可取得的101筆 build events 未包含三個既有 guard marker；#1713 凍結交接曾核對 isolated_database／notifications_blocked／migrations_skipped，但沒有用舊記載代替本輪限時 runtime evidence。

## 密鑰盤查的真實界線

Vercel metadata（decrypt=false）中，與本案相關的 Preview 繼承及分支設定未找到 `QA_*`／acceptance／vault reference 名稱；DB、原生 AUTH 及通知服務的既有綁定仍保留。通知通道 Secret 名稱存在不代表允許發送，也不代表封鎖已重新驗證。沒有把應用 AUTH_SECRET／正式通道密鑰複製給測試 runner。

目前 Cloud 的受管 secrets／runtime bindings 均為空。GitHub repository 及 Preview／steamfoot-preview／AI quality environment 的 **secret 清單 metadata API** 均回傳 `403 Resource not accessible by integration`。這是 integration 權限不足，**不是已證明沒有密鑰**。沒有改 token scope、找另一組憑證或建立 workflow 去繞過清單拒絕。

GitHub environment metadata 可讀：三個 Preview 類環境都沒有 reviewer／branch gate；只有 `steamfoot-ai-quality` 有 required reviewer 與 branch policy，但那是既有 AI 用途，不借用其密鑰或改它的設定。目前沒有專用 `steamfoot-hosted-qa`。

## 一次性安全綁定入口

首選由環境維護者在既有受保護 runner／Cloud runtime，從原有 Vault／password manager reference 注入一筆 **`QA_HOSTED_PROFILE`**；不把值交給聊天、PR、shell 參數或公開檔案。若採 GitHub Actions，使用專用 Environment，不放 repository-wide secrets：

1. [GitHub Environment 管理](https://github.com/rock7652-beep/steamfoot-booking/settings/environments) → 建立 `steamfoot-hosted-qa`，先設定 required reviewer、禁止自己核准及指定 QA runner 分支限制，再加 Environment Secret。
2. Secret 名稱 `QA_HOSTED_PROFILE`；資料形狀見 [無密鑰配置範本](hosted-profile.example.json)。範本所有 credential／連線欄位都是空字串，且仍有未驗欄位，**不能直接當成可執行的已驗設定**。帳密、DB 連線及必要的既有 Preview 存取權只從合法受管原始來源綁定，不從 Vercel Secret 解密搬出。
3. [Vercel 環境設定](https://vercel.com/rock7652-2111s-projects/steamfoot-booking/settings/environment-variables) 僅供維護者核對 Preview scope／既有 reference；[部署保護設定](https://vercel.com/rock7652-2111s-projects/steamfoot-booking/settings/deployment-protection) 僅確認合法的 Preview 存取來源。**不要**為測試改 Production scope、共用 AUTH secret、關閉保護或重新部署。

維護者最少需提供：八個可用合成身分的既有登入 reference、另一個有效音樂會員 reference，以及既有隔離 DB／Preview 存取 reference；只回報名稱／綁定完成即可，勿提供值。技術 selector、限時 evidence 與 baseline 核對由 Codex 在合法 runtime 綁定就緒後接續，不要求品牌管理者逐頁登入或手工造帳。

GitHub UI 建立 Environment 不等於本聊天可讀取其中 Secret；本輪沒有可用的受保護 hosted executor 綁定。必須由維護者把同一受管 profile 交給已核准的執行環境。新的 workflow_dispatch 若尚未在預設分支安裝，也不能靠自行合併來取得執行入口；這份 Draft PR 不代表已安裝受保護工作。

## 身分來源核對

|角色|候選現況|可否現在自動登入|
|---|---|---|
|HQ ADMIN|既有 staging synthetic ADMIN，ACTIVE、有密碼|BLOCKED：無 runtime credential binding|
|蒸足 OWNER|既有 `qa1562` 合成 OWNER，ACTIVE、有密碼、同隔離店|BLOCKED：無 runtime binding|
|運動 OWNER／CUSTOMER|兩個既有合成身分均 ACTIVE、有密碼、角色與店家相符|BLOCKED：無 runtime binding|
|音樂 OWNER|既有合成 OWNER，ACTIVE、有密碼、同店|BLOCKED：無 runtime binding|
|美業 OWNER／CUSTOMER|兩個既有合成身分均 ACTIVE、有密碼、角色與店家相符|BLOCKED：無 runtime binding|
|蒸足 CUSTOMER|既有會員 ACTIVE、有密碼、有手機、無 Email|BLOCKED：必須綁定既有 customer-phone 憑證，不能改用後台 Email|
|音樂 CUSTOMER 候選|SUSPENDED、無密碼|不可使用；限定 QA namespace 的只讀查詢亦未找到 ACTIVE＋有密碼替代者，不代表整個系統不存在其他合法來源|

音樂只需確認一個**既有、合法、ACTIVE**測試會員的 reference；不能啟用或重設舊候選。若維護者確認沒有替代來源，才另外提出最小的隔離新帳號方案並取得授權，不改正式或既有會員。

## 只讀帳務盤點

限定既有 QA fixture，四模組均找到至少一個非零購買／付費卡候選；這不是已選定且通過的 baseline。蒸足與音樂沒有找到本次範圍的非零／非空凍結月結候選；運動有既有凍結 revision，美業也有既有非空 lines。指定運動付費卡的教師 rule 仍 UNSET，不能借另一張卡的計酬規則替代；音樂候選也缺可用計酬證據。零筆教師付款不代表應付／拆帳通過。

因此四模組非零月結與教師應付／實付 baseline 仍 BLOCKED。不直接 SQL 造帳、調費率、凍結月結或把當次 actual 自動存成 expected。核對的是獨立原生預期及權威來源，敏感明細只留受管 profile 記憶體，不進報告。

## 已備妥的測試端銜接

- `QA_APP_SOURCE_CHECKOUT` 指向 exact application SHA 的乾淨同 repo checkout。Runner 直接載入該版本**原有** `assertSportsSharedCardPreviewEnvironment`，不把 #1713 白名單搬到 main、不改任何產品 gate。已以 `2389026` 的原生 validator 做無連線的來源銜接檢查。
- 既有 staging HQ 只對已盤查的精確 synthetic ID、ADMIN／null store 及既有隔離 DB 接受 `@staging.local` 來源；不是擴大整個網域或角色的例外。仍要原生認證及同 session 身分核對。
- `npm run qa:hosted` 消費受保護 profile 於記憶體，刪除繼承環境中的 envelope，再驗全部 registry metadata 與九個原生登入。`npm run qa:hosted -- --matrix --resume` 在同一次執行先過九身分，再以同一批記憶體 contexts 跑113案；九身分未齊，業務案例全部 BLOCKED，不重登第二輪。
- Credential／DB／平台 token 不傳入 Chromium 的 process environment。若已有合法且明確綁定的 Preview automation header，只在 hosted context 對精確目標使用；不產生新 token、不改保護，仍必須通過產品原生登入。禁止 cookie／session 注入及 token URL。
- Profile 只接受明確 credential references 與必要 metadata，拒絕 session、任意 executable／Node options 等欄位；錯誤只輸出固定碼，不輸出 profile、密碼、token 或 SQL 原文。

## 本輪結果與 #1713 未驗

Hosted pre-binding safety preflight：**PASS 0／FAIL 0／BLOCKED 113／SKIPPED 0**；其中九個原生登入案例均 BLOCKED，登入嘗試0。這是前置條件停止結果，不是已操作完整矩陣後失敗。設定盤查另見 [去敏 readiness 摘要](hosted-readiness-20261207.json)，不要把盤查 PASS 加入113案。

#1713 仍缺運動／音樂／美業店長，以及蒸足／音樂／美業會員的登入後操作與 RWD；完整再次請假、未到、到期、原與補課出席更正；全角色 HQ 三態／直接權限；非零月結／教師應付拆帳；暖頁摘要自動同步時序／端到端延遲。既有蒸足 OWNER、運動 CUSTOMER、公開美業目錄及帳務保存比對保留，不重做或當成缺角色的替代。

手機登入表單 PHONE_STATUS、跨主機時區差異、實體 iPad／Safari／LIFF 各自保留。#1713 最新 CSS／元件回歸及舊365項 Framework CI不取代這些驗收。兩個 PR 保持 Draft，不宣稱可正式合併或發布。
