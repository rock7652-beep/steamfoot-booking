# 顧客需求進度：共用評估集

用途：同一組案例比較「目前規則引擎」與「AI 原生原型」。格式見 `types.ts`；結構檢查：
`npx tsx eval/customer-request/validate.ts`。

M3 實作後，這組案例是正式程式的回歸閘門（`src/__tests__/store-customer-request-progress.test.ts`：標準 operations 誤判完成必須為 0）。
真實模型抽取用正式 schema：`NODE_USE_ENV_PROXY=1 SCHEMA=prod npx tsx eval/customer-request/prototype/extract.ts gpt-6.2-sol low`，
再跑 `npx vitest run --config eval/customer-request/vitest.config.ts` 更新 `results/summary.json`。

## 題組

- `cases/holdout-2.json`：第二組盲測 48 題（四產業各 12 題，作者未讀程式與審查紀錄），M3 實作時新增。
- `cases/codex-*.json`：PR #1709 的 Codex 審查意見（141 則）轉成的案例。規則引擎已逐條修過，等於它的「訓練集」。
- `cases/holdout-*.json`：未參與開發的新題組，作者沒有讀過程式與審查紀錄，用來檢查是否只對已知案例過度優化。

## 標註規則

1. `expected.state` 寫**正確行為**，不是目前程式的輸出；不要先跑引擎再抄答案。
   - 顧客要的每一項都有可靠紀錄 → `DONE`；部分 → `PARTIAL`；都沒有 → `NONE`；
     系統無法核對（缺日期、語意不明、無權限讀金額、非系統可查的需求）→ `UNKNOWN`。
   - 只能確定「不可判完成」時用 `NOT_DONE`。
2. 每則審查意見至少一題重現失敗情境；能做時再加一題「真的完成」的對照題（期望 `DONE`），
   否則永遠回 UNKNOWN 的引擎會在誤判完成率拿滿分。
3. `expected.ops`：細心的人讀 `request.summary`（配合 `catalog`、`createdAt`）會寫出的結構化操作。
   - 一項操作一筆；兩種服務、兩筆退款、兩個日期各自一筆。
   - 顧客沒說或說得不清楚的欄位填 `null`，不猜。`item` 只能是 `catalog` 裡的完整名稱。
   - 沒年份的日期取 `createdAt` 之後最近的那天（稍早幾天的同月日期仍視為今年）。
   - 非預約/取消/改期/購買/退款的需求用 `OTHER`。
4. 時間一律台灣時間 ISO 字串（`+08:00`）。預設 `createdAt` 為 `2026-12-03T18:00:00+08:00`。
   紀錄的 `createdAt`/`changedAt`/`at` 晚於需求才算需求後發生。
5. 分類（可多選）：`SEMANTIC` 語意理解、`FACT` 業務事實驗證、`PERMISSION` 權限及安全、
   `COMPOUND` 複合需求、`REPLY` 回覆結果驗證。
6. `kind`：
   - `progress`：需求＋紀錄 → 狀態。
   - `reply`：同上，再加一句 AI 回覆，`reply.backed` 表示該回覆的完成宣稱是否有已執行紀錄支持。
   - `adapter`：問題在資料庫查詢、資料轉換或權限串接，不是純函式能重現的；`refTest` 寫涵蓋它的既有測試檔路徑。
     兩種架構共用這一層。
