# MVP 驗證與交付紀錄

2026-12-07，Asia/Taipei。獨立 Draft PR #1714，main 基準 `8828f80863634a244b631d89ae3c61cae3d88aab`。完整原 PLAN 先提交（`848cc3dc1`），支線關閉自動部署（`993320361`）。沒有修改 #1713 的程式、既有 Preview 或驗收資料。

| 驗證層級 | 結果 | 實際意義 |
|---|---|---|
| Framework 核心與 Chromium 合約 | 35 PASS，0 FAIL／SKIPPED | 五尺寸、表單及原生 provider／CSRF 合約、錯誤角色、權限、三態、非零應付、實際 CSS 差異及去敏失敗圖；合約站不是產品驗收 |
| PostgreSQL17.6、三份原生 Prisma DDL、pool=1／timeout=2 | 6 PASS，0 FAIL／SKIPPED | 四模組非零收據及凍結月結、跨店／SQL injection拒絕、membership、DB唯讀限制、並行一致快照 |
| 既有15檔業務／權限單元 | 287 PASS，0 FAIL／SKIPPED | 沿用堂數、運動／音樂計酬月結、美業財務、店長拆帳與跨店權限 |
| 既有4檔真實 PG 服務回歸 | CI及相同UTC環境37 PASS、0 FAIL／SKIPPED | 初輪台北環境34 PASS／3 FAIL保留於下方；不宣稱跨主機時區一致性已修復 |
| 無 evidence 的113案全矩陣 | 113 BLOCKED，0 PASS | 啟動前拒絕；CLI exit1；沒有 DB連線／登入／交易，未驗不當通過 |
| 原生身分演練 | 8 PASS；蒸足手機表單 PHONE_STATUS 為 BLOCKED | `c0b61a0f9`：HQ、四店長及運動／音樂／美業會員正常表單驗證；後續只驗蒸足既有手機 provider，不把另一認證方式冒稱表單修復 |
| 蒸足原生手機 provider 續驗 | 1 PASS、112 SKIPPED，0 FAIL／BLOCKED | `b2ee604e3`、`identity-50d6b34660`：真實 Auth.js CSRF＋密碼＋storeId，後端 CUSTOMER／userId／storeId／customerId 全符；不是手機表單UI或113案通過 |
| ESLint／diff／JSON | PASS | 測試端 MJS、文件及 workflow；沒有產品 TS／UI 修改，沒有無必要的正式 build／付費 Preview |

命令與前置條件見 [README](README.md)。去敏執行產物在 gitignore 的 `artifacts/shared-acceptance`；沒有提交私人配置或 raw reports。Cloud Chromium、Node24；本機 PG binaries 僅於 `/tmp`，不新增專案 PostgreSQL dependency。

[去敏證據摘要](evidence.summary.json) 保存每輪精確 runner SHA／fixture revision／原報告hash與身分結果。八項原生表單與一項手機 provider 分輪完成，共九種身分類型有實證；沒有把不同輪次合成同一 target 的113案 PASS。Email 身分來源程式未因手機 provider 調整而改變，未重做已通過的八項。手機表單 PHONE_STATUS 仍 BLOCKED。當次本機 Next 與拋棄式 PostgreSQL 已停止，3107／55438無本案 listener，未留下測試通知工作或正式資料寫入。

## 初輪三項差異與時區重驗

`src/__tests__/finance.pg.integration.test.ts` 使用既有 `vitest.pg.config.ts` 與原生本機 schema，在初輪台北主機環境有三項失敗：

1. close 計算後提交現金應納入重試：預期 closing1400，實際1000。
2. close 後現金應原子拒絕：預期 success=false，實際true。
3. 授權歷史補記應保留凍結close並呈現差異：預期false，實際true。

本 PR 的 `src/`、兩份 Vitest config 與這些測試均和基準 main 相同。未改正式現金邏輯、移除失敗檔或降低斷言。初輪 public schema 尚未初始化的失敗，依既有 finance workflow 準備**拋棄式本機** schema 後排除；上述三項台北環境 FAIL 原樣保留。遠端同程式CI的37項全部通過後，本機將Node及拋棄式PG的主機時區與CI同設UTC，先驗財務9／9，再經共用wrapper驗37／37，全部PASS、0略過。這證明環境時區差異會影響這批既有測試，不代表已修復跨主機時區一致性；正式業務仍沿用既有Asia/Taipei共用函式，沒有寫正式現金或月結。Wrapper保留明確TZ輸入並在去敏報告記錄runtime，不硬改時區掩蓋失敗。

初輪遠端 framework workflow 在 service 初始化因 host55438已被占用而失敗，沒有執行測試，未算成測試 FAIL／PASS。CI 改為 service 自動分配 host port；PG regression／adapter 沿用既有 `_test` loopback validator，實際應用登入仍保留原3107／55438 gate，未搶停其他服務。[修正後CI 47766659902](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/47766659902) 在 `b2ee604e3` success：35個核心／Chromium、6個PG adapter、287個既有單元、37個既有PG，共365 PASS、0 FAIL／SKIPPED。後續僅補runtime TZ紀錄與此證據文件；最後head的其他CI仍依遠端實際狀態判斷，未宣稱所有外部檢查綠燈。

## 尚缺與阻擋

- Hosted 受保護環境尚無本案可用的9角色安全 secret binding、核實的限時 deployment／通知／模組 evidence，以及完整原生路由定位與非零帳務 baseline。範例 registry 不代表已配置，不取用 #1713 的私人 session，也不改其 gate。
- 四模組113案登入後全矩陣、完整新交易 lifecycle、未結月即時計酬／拆帳尚未全部驗收。MVP lifecycle 回讀既有原生狀態；寫入旅程沿用原生 PG／browser 案例，未加入交易重送器。
- iPad／手機為 viewport 模擬；iOS／LINE LIFF 真機未驗，未算通過。
- 本次只加入無 secrets 的本機／PG／Chromium CI；protected hosted 手動 workflow 的實際安全配置仍待具備。沒有部署、合併、正式 migration 或外發。

環境維護者需一次性綁定既有隔離測試身分及證據；密碼不應貼於聊天或 PR。必要 FAIL／BLOCKED／SKIPPED 尚存，整體不具正式合併條件。
