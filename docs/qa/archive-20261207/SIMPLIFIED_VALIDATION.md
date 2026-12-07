> 歷史證據封存：不是現行設定或最新版本通過證明；現行流程見 [README](../../../steamfoot-acceptance-framework-mvp/README.md)。

# 拋棄式預設與 #1713 首例驗證（2026-12-07）

使用者核准的減法方案已接續原 Draft PR #1714 實作；沒有另開 PR，沒有將 #1713 程式合入 #1714，沒有合併或部署正式站。現行入口為 [README](../../../steamfoot-acceptance-framework-mvp/README.md)，去敏結果為 [summary JSON](simplified-1713.summary.json)。

## 已實作與清理

- `qa:acceptance` 唯一預設為執行器自建／銷毀的 PostgreSQL、精確來源 checkout、合成身分與原生登入。沿用三個 Prisma clients、既有 Playwright 與業務 suites；不新增正式管理頁、產品登入 provider、業務計算引擎或正式資料表。
- 依 git diff 自動選案；共用／高風險／依賴不明擴大跨模組。資料庫／RLS、認證及相關 UI 保留必要 Hosted 證據；純文件不建立業務環境。不強制每個 PR 跑113案。
- 移除獨立 `local-identity-smoke.mjs`、九帳號全驗 gate、固定 staging HQ 例外與人工 Environment 必備指引。原生 PG／單元／adapter 檢查整併到同一預設控制器，不同時跑兩套預設流程。
- 身分密碼隨機產生，只在記憶體；沒有讀取、猜測或重設既有帳密。本次原生業務 fixture 新建且尚無密碼的 actor 只設定第一組憑證，條件更新拒絕覆寫已存在的密碼。
- 主動阻擋後端非 loopback TCP／TLS／DNS／fetch 與 UDP、瀏覽器跨 origin；無外部通知／付款憑證或 delivery worker。原生開通事件驗為 SKIPPED；PostgreSQL 關閉 SQL 與參數錯誤日誌。這些不是任意惡意程式碼的 OS sandbox。
- 保留四態、失敗截圖遮罩與安全範圍、失敗群組續跑；新環境重建前置，不匯入 session，不把前輪 PASS 再算一次。
- 保留 UI／Settings、HQ 三態、第40節 RWD 及既有 CI／發布規範；自動化 gate 通過不解除必要補驗。

## 實際應用版本與結果

應用來源為 #1713 `2389026bda02cdfb69c7cabaa9636e774a79e2c2`；執行器為 #1714 `67dd389ba`，完整雜湊見 JSON。Node 24、PostgreSQL 17.6、Node／PG UTC、瀏覽器 Asia/Taipei。目標來源、鎖檔套件及三個 schema 均核對；依賴／generated clients 留在私人 checkout 內，使用原生預設 Next bundler 與租戶入口。

本次選案 **444 PASS／0 FAIL／5 BLOCKED／0 SKIPPED**。自動化範圍完成，包含必要補驗的整體仍未完成。這些是分層檢查數，不能稱為444條完整使用者旅程，更不是113案全矩陣通過。

| 層級 | PASS | 證據範圍 |
|---|---:|---|
| 隔離／出口安全 | 2 | 自建 PG、實際程序出口否定測試 |
| Framework PG adapter | 1 | 內含6項原生 schema／收據／唯讀檢查 |
| 原生單元 | 376 | 四模組帳務、權限與補課／日期格相關回歸 |
| 原生服務＋真實 PG | 44 | 既有回歸、#1713投影、原生非零完整情境 |
| 原生登入 | 9 | HQ及四模組店長／會員；蒸足會員為既有 phone provider |
| 合成元件瀏覽器 | 6 | 四模組、真實 Portal CSS、六尺寸、280px窄容器 |
| 登入後原生會員頁 | 6 | 同一批音樂購課資料、四格堂數及無整頁溢出；模擬尺寸 |

Framework 合約另有 **47 PASS／0 FAIL／0 BLOCKED／0 SKIPPED**；TypeScript、變更程式 ESLint、diff whitespace 通過。不把這些加成完整業務旅程的通過數。

非零情境透過原生 `assignCourseWithCheckout` 建立3200元／四堂的實際購課、收據與堂數，再以原生服務請假、排補、取消重排、到課、更正及重送；同 requestKey 不重複購課／扣堂／付款。獨立預期值為一堂800元、50%拆帳400元，實際呼叫原生月結確認及教師付款核對應付／實付，並驗證出席更正後原購課與凍結月結保持不變。費率是 fixture 輸入，沒有直接插入預期應付、付款或月結結果。

#1713 新增的投影 reader 在上述實際轉態後驗證 SCHEDULED／COMPLETED／取消與更正，並拒絕其他租戶。業務服務的未使用 HTTP 授權 wrapper 與 post-response scheduling 是測試邊界 stub；真實服務、PG與金融寫入未 mock。原生登入與頁面證據另列，不把服務測試冒稱為透過 UI 完成全部交易。

六尺寸為1920×1080、1366×900、1024×768、768×1024、390×844、360×740。原生會員頁使用 `/s/<synthetic-store>/book?view=plans`；沒有以未指定門市的預設入口代替。沒有把瀏覽器模擬視窗寫成真機驗收。

## 仍需保留的五項證據

1. 其他受影響角色／模組的完整登入後業務 UI、RWD、直接權限，以及適用的 HQ 三態；九個登入通過不代表這些頁面全部通過。
2. 實體 iPad／Safari／手機／LINE LIFF；需要實機，不以 Chromium 模擬取代。
3. 手機原生登入表單的 PHONE_STATUS 阻擋；phone provider 通過不代表表單修復。
4. 不同主機時區的一致性；UTC測試通過不代表先前台北主機差異已修復。
5. 必要 Hosted runtime 的隔離 DB／通知出口／模組與平台差異證據。既有 Preview 的 READY、非正式、精確 SHA metadata 已另外核對 PASS；metadata 不等於實際 runtime 全部通過。沒有為此新部署、解密密鑰、改保護或修改正式開關。

## 成本與清理的可證實改變

原方案在受管九帳號／profile缺漏時，Hosted登入嘗試為0、113案前置 BLOCKED。現在一次命令自行準備身分與非零情境，管理者設定操作為0；不需建立 GitHub Environment、找九組固定帳密或手工製作 baseline。尚未量測工時或長期維護費用，不虛構節省百分比。

每輪應用、瀏覽器及自建 PG 均停止，私人 checkout、資料庫、身分與暫存報告銷毀；原始 Vitest資料不進公共產物。前輪舊隔離 PG 已確認停止後移除，沒有接管或停止其他服務。保留的只有去敏結果與合成元件範圍的必要失敗圖；登入／500頁無安全範圍時不截圖。

續跑以相同來源與 runner code hash 為前提；來源／runner變動拒絕沿用。需要重跑原生頁面時，重新執行原生業務 fixture 作前置，避免新資料庫裡失敗案例消失。續跑實測為9 PASS／0 FAIL／5 BLOCKED／13 SKIPPED；前輪通過群組未重算 PASS，仍重建隔離環境並保留必要安全／RWD檢查。兩輪均 DESTROYED。續跑狀態與原輪分列於 JSON，不相加為新通過數。

兩個 PR 保持獨立且不授權正式發布。管理者目前不用配置 Secrets、Environment 或固定帳號；剩餘實機／平台證據仍依原發布流程處理。
