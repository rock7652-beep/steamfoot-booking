# 全站刷新／請求放大盤查 2026-12-30（Asia/Taipei）

基準 main：`ab55c9db3de42b66e4693794f9ee4a39a81dabd7`；事故正式版本 `eab30761cd79c0fa1ff6a4f37fe90844532f7d91`。依 12/30 使用者授權：修正已證實問題，盤查其他功能，更新同一 Framework，完整驗收後合併及手動發布。沒有變更切店流程、帳務、資料結構或通知實際發送規則。

## 正式唯讀證據
- 台北 20:00:10–20:01:19 暖暖首頁共 18 筆 POST。TodoDismiss 在 20:00:27–20:01:10 恰有 16 筆不同待辦紀錄；抽查請求有 Invalidate Runtime Cache 及 layout 重讀，layout 由約 2.6 秒至 14.3 秒。相同正式版本先前多數 0.8–3 秒。
- 20:01:18／20:03:36／20:05:08 各有一筆切店 audit；未發現重複切店或 DB 連線池逾時。此證據能定位請求放大的來源，但沒有 iPad 當次完整瀏覽器 trace，不能把全部三分鐘歸因於該序列。
- 原待辦 client 已樂觀移除並逐筆確認；server 每筆仍 revalidatePath("/dashboard")。修正移除每筆全頁失效，只有原頁操作停止 6 秒且沒有 pending write 時合併一次 RSC 對帳，讓後端去重後下一筆可出現。舊 scope 切換／卸載取消未執行更新；原 form wrapper 兼容，不改切店 provider。

## 靜態全站範圍
以現行 Git tree SHA 驗證 2,900 個非測試 TS/TSX/JS runtime 檔；AST 有 787 個直接 cache／route reload 點，分布 252 檔（revalidatePath 559、router.refresh 165、location.reload 26、revalidateTag 18、updateTag 19）。掃描不等同每一點實際請求或業務故障；間接 helper 呼叫須沿 import／呼叫端追查。重跑 `node scripts/qa/full-site-refresh-audit.mjs --json` 取得行號清單。

| 範圍 | 判定／處理 |
| --- | --- |
| 蒸足首頁私人待辦 | 已證實放大；逐筆正常寫入，合併背景對帳 |
| 運動、音樂、美業共用營運開關 | 後端只回傳 scoped enabled，尚無獨立重開讀取；隔離實測證明 RSC 舊快照可能復現。故保留既有單次 router.refresh（沒有 server revalidation 的重複），新增舊 scope guard，保留成功回覆／錯誤、原事件及自助取消／改期／請假政策 |
| 蒸足預約提醒類別、方案到期、剩餘堂數／用完 | 設定卡自身同步成功值，查詢直接讀資料庫；移除單一開關 revalidatePath。保留 DB 鎖、功能權限、實際發送規則與既有模板編輯流程 |
| 音樂、運動上課與到期提醒 | 同一提醒卡局部同步成功值；移除單一開關 revalidation，保留既有模板內容編輯之刷新及 DB 鎖 |
| 三模組／蒸足小鈴鐺最新消息、歷史、標記已讀 | 共用 bell 有 scoped reader／60s poll，已讀 action 無全頁 revalidate 或 router.refresh；不重做 |
| HQ 組織排序／封存、角色、訂閱、登入 | 部分雙重刷新候選（排序本地 state + server layout revalidate + router.refresh）；影響其他導覽、門市狀態及權限，待另驗依賴與修訂，這次不動 |
| 預約／點名／交易／扣堂／退費／月結 | 多區塊、餘額、狀態、稽核需權威一致；不以全站靜態呼叫數判定可移除。備註更新可見部分廣域失效及額外 refresh（預約備註、請假備註、顧客備註），需驗各清單／快照／明細的一致性，再做 scoped 化；不把延遲擴大為交易重構 |
| 會員端／LIFF／工作端 | 可見 refresh 多為交易返回、登入／LIFF 重新確認、手動 retry；保留。會員提醒偏好亦有 revalidate 候選，需正確驗證返回前台、登入 scope 與跨頁一致性 |
| 其他設定與共用 helper | 保存營業時間、排班設定、提醒模板、標籤等路徑可能跨多頁；按 Framework 18.1 的規則逐案追查。當前盤查不保證任意流量均零重載，不對 787 個點機械移除 |

範圍包括直接呼叫的 app/dashboard 123、HQ 11、customer 9、LIFF 16、API 10、共用 components 42、lib 72、server 504。權威快取失效與安全重讀分類保留。

## 驗收要求
同帳號、門店、原有模組及權限驗單筆、多筆（16）、成功／失敗／舊 scope，區分已收寫入結果、全頁讀取、實際可操作時間。不以 16 次有效寫入當作重複寫入；應降的是 16 次整頁失效。正式資料、顧客、通知不作測試修改。發布前完整 CI、隔離桌機／iPad 橫直向及跨店驗收；真機未驗須列明。

## 隔離預覽建置補充
首次隔離建置的 migration gate 通過、Next.js 編譯成功，但 `_middleware` 封裝為 276.52 MB，超出 Vercel 250 MB 限額。沿用既有 `teaching-preview-packaging` 的 PostgreSQL-only 檔案精簡流程，僅將本次精確分支納入既有隔離驗證；保留專案、repo、資料庫、build root、production 與外發拒絕條件，不變更平台限制、環境變數、正式封裝或任何 runtime 功能。

## 12/31 隔離複驗發現：面板重開的舊 RSC 快照
補齊正式已存在的 `20261210090000_care_automation` 隔離 migration（checksum 與正式一致；新增兩張 RLS 表、三欄；原顧客、預約、交易筆數不變；不發送通知）。真實隔離頁面可正常開啟提醒管理，五項開關儲存回應成功，DB 三筆 message template 為 disabled、剩餘堂及用完為 false；但關閉重開立即將 prefetch 的舊值呈現。這不是 DB 儲存失敗。沿用 OperationScope 既有 scoped retained state，寫入後標記本範圍提醒快照，僅下次重開透過既有 reminder-panel reader 核對權威值。未異動時沿用初始預讀；異動時不在每次寫入重讀、不顯示過期快照，舊帳號及門市隔離、保留 retry 錯誤狀態。

## 維運中心效能異常
沿用既有 operation/settings/page 計時與 OpsIncidentSignal 事件日誌；正式環境固定作業名稱、伺服器耗時達 10 秒才在回應後記錄，同作業全站每 15 分鐘去重，未達門檻無新增 DB 查寫，不新增排程、資料表或通知，不重送操作。HQ、母店切換 action 只記錄耗時（不改流程），layout 計時可分離；既有事件覆蓋查核與人工結案。不等於瀏覽器端完整切換時間或即時 p95，也不能直接判定異常成因；完整請求數與端到端耗時仍依隔離瀏覽器測試及既有 Vercel 日誌核對。
