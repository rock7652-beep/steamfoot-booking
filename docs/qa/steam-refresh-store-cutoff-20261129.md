# 蒸足課表即時更新與各店顧客截止

## 版本與範圍

- 分支：`fix/steam-refresh-store-cutoff`，由最新 main `1d538b2fc` 建立。
- 開工前已列出 open PR，未發現重複需求；PR #1595 已合併，本次接續它的邊界與入口。
- 依 `STEAMFOOT_UI_Settings_Framework.md`、`hq-feature-three-state.md` 與專案三個開發 Skills 執行。未新增 HQ 功能開關；設定沿用門市的營業設定權限，模組資格與角色權限分開判斷。
- 僅授權支線、PR 與隔離預覽；未合併／部署正式站，正式資料庫尚未套用 migration。

## 行為

1. 課表上方、單日時段及顧客詳情的代訂成功後，統一發出確認建立事件。課表保留待更新請求，避開 60 秒背景節流；進行中的讀取結束後補查，讀取開始後有新建立事件就丟棄該舊快照。暫停期間保留請求，操作完成後補查；effect 重建仍保留。更新既有名單、月曆及時段快取，不導航或重掛當日面板。
2. 設定 → 營業與預約新增既有共用設定列「顧客預約截止｜開始前 30 分鐘｜修改」，與課程／美業共用時間輸入元件，明確儲存、取消、就地錯誤與結果待確認重試。
3. `ShopConfig.customerBookingLeadMinutes` 每店獨立，既有列與新列預設 30，允許 0–43200 整數分鐘。儲存核對門市、模組、權限與舊值；同值重試不重複修改。
4. 會員官網、公開體驗、LINE 會員／體驗、每週固定預約、自行改期新時段均依本店值。寫入前於交易內重讀設定。正好到截止時間允許，晚 1 ms 拒絕；0 分鐘也以精確時間判斷。店長代訂沿用既有權限、容量與方案規則；原預約自行改期 12 小時規則保留。
5. 後台指南 B02／B10 同步操作行為及截止搜尋詞，未新增顧客前台教學。

## 本機驗證

- 160 個預約相關測試檔：156 通過、4 依原設定略過；1510 測試通過、38 略過。之後補強 queued request 跨 effect 重建，核心 50 項通過。
- 最後補驗代訂、Drawer、課表整合、12 小時與方案改期回歸、時段隔離、預覽打包：51 項通過。
- 首次全型別檢查因預設 Node heap 不足中斷；產生全部三套 Prisma client 並增加本機 heap 後 `tsc --noEmit` 通過。最終檢查結果以 PR 說明為準。
- 變更檔 ESLint：無錯誤；設定頁保留原有 `canDuty` 未使用警告。`git diff --check` 通過。
- `node scripts/qa/steam-store-cutoff-browser.mjs` 使用實際設定列、時間輸入、LIFF 時段元件及截止 hook；合成回應、封鎖其他網路，沒有正式交易／通知。

| 瀏覽器模擬尺寸 | 驗證 | 結果 |
| --- | --- | --- |
| 1366×900、1920×1080 | 設定修改、儲存成功收合、取消保留原值、換店重建、不溢出 | 通過 |
| 768×1024、1024×768 | iPad 直／橫向模擬；展開輸入與收合列不溢出 | 通過 |
| 360×800、390×844 | 手機共用時段選擇器：截止灰顯、清除選取、改選後可繼續 | 通過 |

截圖與結果：`artifacts/steam-store-cutoff-20261129/`。這是元件 fixture，沒有把它計為實體 iPad、手機或登入後完整業務驗收；後續 hosted 驗證見下節，LINE 真機身份流程仍未驗。

## 隔離資料庫

- Supabase 專案 `ttworfzgwejdeolegkxl`（`steamfoot-preview`），與正式 `steamfoot` 專案不同。
- 只在隔離庫套用 `steam_store_booking_cutoff_20261129`；對應 repo SQL：`prisma/migrations/20261129090000_steam_store_booking_cutoff/migration.sql`。
- 既有 QA 店 `qa1468-steam`、`addons-qa-steam` 讀得預設 30，未修改其設定。
- 本次新增專用 demo 店 `qa-steam-cutoff-a-20261129`、`qa-steam-cutoff-b-20261129`；新建配置皆為 30。只將 A 改 60，B 仍為 30；再將 B 改 15，A 仍為 60。兩店沒有 LINE/OA 設定或真實顧客。
- SQL 驗證 10:00 時段在 09:00 時，A 截止剩餘 0 ms，B 剩餘 2700000 ms。服務測試另外驗證晚 1 ms 關閉。
- 這些是隔離庫 schema／門市配置查核；後續已用兩個獨立測試店長帳號登入並實際儲存設定，並用專用合成顧客送出預約；細節如下。

## 預覽與發布限制

- 沿用既有 Vercel preview 專案、資料庫白名單及通知停發保護；新增本支線至既有隔離預覽與打包允許清單，未放寬連線限制。
- push/PR 已唯讀檢查 workflows：正式資料修改的 push 工作流限特定分支／請求檔案，本次不觸發；預覽 migration runner 不執行正式 migration。
- Cloudflare 不在本次 Vercel 預覽與程式修改依賴內；未改 DNS、路由或正式流量。
- 預覽 URL、最終來源 SHA、READY 狀態及 CI 結果以 PR 當前說明為準。待使用者確認後才安排正式 migration／合併。


## Hosted 隔離驗收（首次候選 d6da5b208）

Vercel 部署 `dpl_FPfVmX67FtYWJjYJX3JQ4Q8r6Gbw` 為 READY，URL `https://steamfoot-booking-25t3yt07y-rock7652-2111s-projects.vercel.app`。使用者另明確核准本次最長 23 小時臨時分享連結；未停用 Deployment Protection。分享參數、測試密碼與瀏覽器 session 不納入 repo。

所有寫入僅在上述專用 QA 店。新增合成店長、顧客及 24 筆預約作為名單捲動資料；手機顧客使用零元的合成 10 次方案，沒有真實付款／LINE 身份或通知。瀏覽器為 Chromium 模擬尺寸；執行環境的 HTTPS 代理憑證不被 Chromium 信任，因此測試 context 使用 ignoreHTTPSErrors，不改伺服器 TLS。

| 情境 | 實際結果 |
| --- | --- |
| 桌機 1366×900、iPad 模擬 1024×768／768×1024 的設定儲存 | A 店依序 90／120／60 分鐘；成功後收合、URL 與 scroll 保留。3 次從儲存至正確值可用 864–895 ms，中位數 865 ms，暖登入環境，非首次登入速度結論。 |
| 兩個獨立店長工作階段 | B 原為 15，改 30 再改回 15；重新讀 A 仍 60。資料庫查核亦相符。 |
| 課表上方新增代訂 | 客戶截止為 60 分鐘，店長仍成功代訂當日 23:00。成功後約 933 ms 顯示 25 筆，不必重整／等待 60 秒。 |
| 單日新增時已有課表 GET 進行中 | 保留實際舊回應 25 筆，以 CDP 只延後該回應交付；建立第二位合成顧客預約後釋放，約 3425 ms 補更新到 26 筆，舊回應沒有蓋回。23:00 名額 6、已約 2、剩 4。日期、搜尋「截止隔離」及 roster scrollTop=240 保留。 |
| 顧客詳情代訂，1024×768 | 第三位合成顧客單次預約成功，監聽得到且僅得到一次確認建立事件。 |
| 官網會員，360×800／390×844 | A 店 23:00 仍未開始，但已超過 60 分鐘截止，顯示已截止且不可選；隔日 12:00 可選，沒有整頁水平溢出。 |
| 顧客每週固定預約，360×800 | 實際保留 2026/11/30、12/07 12:00 共 2 週；後端成功，WalletSession AVAILABLE=8、RESERVED=2。未完成服務、未扣除 10 次帳面餘額。 |
| 過期表單的最終送出，390×844 | 先由店長設為 0 分鐘，會員載入並選中 23:00；送出前由另一個店長工作階段改回 60 分鐘，後端拒絕為已截止。資料庫沒有新增該顧客當日預約，2 堂保留額度未變。 |
| 顧客改期新時段，390×844 | 原預約仍在 12 小時之外；當日 23:00 按本店 60 分鐘截止不可選。只讀驗證，未改寫原預約。 |
| 公開體驗、LINE 會員／體驗入口，390×844 | 公開體驗頁可讀、沒有水平溢出，未送出真實體驗單；專用 QA 店兩個 LINE 入口正確顯示須從 LINE 開啟，未借用其他店身份，未做 LINE 真機驗證。 |

首次每週送出發現隔離庫缺少既有 `BookingRecurrenceGroup.confirmationNotification*` 四欄，交易回滾，沒有半成品預約。只在隔離庫套用 repo 已有 `20260826143000_add_recurring_confirmation_notification` SQL 後重驗通過；沒有恢復任何停發通知。對應 Supabase 安裝名 `qa_recurring_confirmation_readiness_20261129`。

Hosted 證據在 `artifacts/steam-store-cutoff-20261129/hosted/`。截止正好／晚 1 ms 的精確時鐘用 action 測試驗證，沒有把瀏覽器手動秒數當作精確截止證據。首次候選的改期說明仍含舊固定 30 分鐘文字，最終候選已改成依門市截止設定，另補體驗抽屜事件與設定讀取只限蒸足；最終部署的 smoke 以 PR 說明為準。

全量 CI 首輪 17818 通過、17 失敗、371 略過：16 項因設定頁測試替身沒有 ShopConfig 查詢；已補齊並以真實 steamfoot 模組名稱驗 HQ Hidden／Locked／Enabled。另 1 項舊 PGlite migration 首次啟動超過 5 秒，單獨重跑通過，僅該 migration 案例允許 15 秒啟動，保留全部資料驗證。修正相關四檔 43 項及改期相關 38 項通過；完整 CI 以 PR 最終狀態為準。

Cloudflare Workers 自動 check 回報失敗，僅提供 build ID `e500cedb-5052-4c40-bb60-b060a60a9454`，GitHub 沒有錯誤內容或 annotations。本次預覽部署與驗收使用 Vercel，未改 Cloudflare 設定／正式流量；不能將該 check 標為通過。
