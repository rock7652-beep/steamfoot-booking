# 第三階段共用預約操作

POST /api/v1/bookings，Content-Type 為 application/json。僅供可信任後端串接。未設 STEAMFOOT_BOOKING_GRANTS 時回傳 404。正式站尚未啟用。

## 權限與確認

使用[共用查詢](shared-query-v1.md)的單店 Bearer 格式，另外發放寫入專用金鑰。每次都需蒸管家有效會員登入或同程序已驗證通路上下文。客戶端無法指定門市、會員或預約 ID。不可將會員 Cookie、金鑰、確認憑證交給模型。呼叫端負責向本人展示預覽並取得同意，API 無法驗證顧客是否真的看過對話。

1. 提交 operation。成功預覽會寫入確認紀錄，回傳 executed=false、details、confirmation 與 expiresAt。尚未占位，須展示日期、時間、人數、方案、價格及適用的取消後果。
2. 顧客同意後，可信任後端在五分鐘內送出相同 operation，外層另加 confirmation。每店每會員僅最新一次預覽有效。執行前重查會員、權限及規則。只在 executed=true 時宣告完成。
3. 同一確認重送且紀錄仍是 DONE 時回傳 replay=true，僅代表原操作曾完成。當前狀態以會員查詢為準。409 需重新查詢。遇到 503 或逾時先核對原始預約，不得產生新指令自動重試。

## 請求範例

日期以台灣時間計，範例日期請依實際營業日替換。每個物件都是獨立的預覽請求。

```json
{"operation":{"action":"create","to":{"date":"2026-12-22","time":"11:00"},"people":2}}
```

```json
{"operation":{"action":"reschedule","from":{"date":"2026-12-22","time":"11:00"},"to":{"date":"2026-12-23","time":"13:00"}}}
```

```json
{"operation":{"action":"cancel","from":{"date":"2026-12-23","time":"13:00"}}}
```

- 蒸足可預約 1 至 4 人，依既有規則使用補課券及方案，取消與改期限整筆。逾時異動由門市處理，不自動扣堂、發券或傳訊。
- 運動及音樂限本人一位，新增可填 className。音樂取消可能是請假，須依預覽說明扣堂後果。
- 美業限本人單項服務，新增必填 serviceName，可填 technicianName。暫不支援加購或首次體驗。
- 課程與美業多方案時可填 plan 名稱。遇到重名、原時段無法唯一定位、本人預約清單達 10 筆或需要協助時，改用會員專區。此版不替同行者單獨異動。
- 一般預約流程可能依既有規則產生通知。驗收環境攔截外連並替代背景通知，未驗證實際投遞。

## 資料庫與驗收

需先套用 20261217070000_shared_booking_confirmation 並重新產生 Prisma client。每店會員僅保留一筆最新摘要，使用雜湊比對，無明文金鑰。READY 經資料庫條件更新取得 RUNNING，成功後為 DONE。CHECK 表示未能確認成功。若執行中斷導致 RUNNING 殘留，會阻止該會員繼續操作。需管理端核對預約、扣堂與稽核紀錄，確認無進行中請求後處理，不自動解鎖。

隔離測試使用 SHARED_QUERY_PG_URL 指向可建立暫存資料庫的回環 PostgreSQL，禁止外連後執行 npx vitest run --no-file-parallelism src/__tests__/shared-bookings.pg.test.ts。測試在獨立新庫重建確認資料表以驗證 migration。公開串接前另驗收通路登入、顧客確認介面、限流、憑證管理和中斷對帳。
