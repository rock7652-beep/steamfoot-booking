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

截圖與結果：`artifacts/steam-store-cutoff-20261129/`。這是元件 fixture，沒有把它計為實體 iPad、手機或登入後完整業務驗收；不是所有顧客完整頁面都已用瀏覽器走完。

## 隔離資料庫

- Supabase 專案 `ttworfzgwejdeolegkxl`（`steamfoot-preview`），與正式 `steamfoot` 專案不同。
- 只在隔離庫套用 `steam_store_booking_cutoff_20261129`；對應 repo SQL：`prisma/migrations/20261129090000_steam_store_booking_cutoff/migration.sql`。
- 既有 QA 店 `qa1468-steam`、`addons-qa-steam` 讀得預設 30，未修改其設定。
- 本次新增專用 demo 店 `qa-steam-cutoff-a-20261129`、`qa-steam-cutoff-b-20261129`；新建配置皆為 30。只將 A 改 60，B 仍為 30；再將 B 改 15，A 仍為 60。兩店沒有 LINE/OA 設定或真實顧客。
- SQL 驗證 10:00 時段在 09:00 時，A 截止剩餘 0 ms，B 剩餘 2700000 ms。服務測試另外驗證晚 1 ms 關閉。
- 這些是隔離庫 schema／門市配置查核；尚不等於已登入這兩家測試店完成真實預約寫入。後端送出／代訂／讀取中新增案例由 action 與整合測試提供證據，不能誤報為 hosted 端到端通過。

## 預覽與發布限制

- 沿用既有 Vercel preview 專案、資料庫白名單及通知停發保護；新增本支線至既有隔離預覽與打包允許清單，未放寬連線限制。
- push/PR 已唯讀檢查 workflows：正式資料修改的 push 工作流限特定分支／請求檔案，本次不觸發；預覽 migration runner 不執行正式 migration。
- Cloudflare 不在本次 Vercel 預覽與程式修改依賴內；未改 DNS、路由或正式流量。
- 預覽 URL、來源 SHA、READY 狀態及 hosted smoke 結果以 PR 當前說明為準。待使用者確認後才安排正式 migration／合併。
