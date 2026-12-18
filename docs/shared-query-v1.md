# 蒸管家共用查詢 API v1

伺服器以 GET /api/v1/availability?date=YYYY-MM-DD 讀取單一門市的一天。依台灣日期，接受今天至第 62 天（含）。僅允許一個 date，不接受門市、會員或其他參數。

## 授權及停用

每個串接端、每家店各用一組 32 個隨機位元組編成的 base64url 金鑰，無填充。由伺服器送出 Authorization: Bearer <金鑰>，勿放在網址、前端、提示詞或日誌。接收端環境變數 STEAMFOOT_QUERY_GRANTS 為 JSON 陣列，每筆含 storeId 與 sha256（對金鑰字串做 SHA-256 的 64 位小寫十六進位結果）。只接受唯一匹配。撤銷時移除該筆，全部停用時移除變數，重新載入服務。

仍須通過門市營運狀態、總部 AI 管家與基本預約權限、模組及門市 AI 管家和空位查詢開關。未設定為 404，未授權 401，門市不開放 403，日期或參數錯誤 400，設定解析或查詢失敗 503。失敗時不可回覆「已額滿」。

## 回傳判讀

- date、timeZone、module、hours 為共用欄位。hours.periods 為營業區間，extraStarts 是蒸足額外開放的時間，均不保證有名額。unspecified 表示未設定。
- steamfoot 的 slots 列出顧客可約時段 start 和剩餘名額 seatsLeft。空陣列只表示當下查無可約時段。
- course 的 classes 包含公開課名、教師顯示名、教室、起訖時間與名額。stopped 表示停課，須以 selfBookable 判斷能否自行預約。即使有名額也可能已截止。未核對個人資格。
- beauty 僅提供營業時間，availability 為 MEMBER_REQUIRED。需另驗證會員、服務與技師。
- 不提供個資查詢、保留名額或寫入。正式串接前須配置限流、金鑰輪替和受控測試，另驗證通路能否呼叫。

## 隔離驗收

產生 Prisma clients 後，在獨立本機 PostgreSQL 建立 store_ai_work_test，將 SHARED_QUERY_PG_URL 設為該本機測試庫連線字串，測試帳號須可建立暫存資料庫。執行 npx vitest run --no-file-parallelism src/__tests__/shared-availability*.test.ts。未設該變數會略過資料庫測試。

## 第二階段會員查詢

GET /api/v1/member 僅接受一個 view 參數。STEAMFOOT_MEMBER_QUERY_GRANTS 獨立設定，格式同上，另產生專用密鑰，未設定回 404。需同時具備該店金鑰及蒸管家的 CUSTOMER 登入工作階段，或在同程序中已有經伺服器驗證的通路會員上下文。門市端金鑰只能由可信任的伺服器加上，不得把登入 Cookie 或金鑰交給模型、第三方或前端。

- identity 回傳 verified 與 module。每次重新核對帳號狀態、本店中央會員關聯、HQ 功能和門市 AI 設定。僅有 LINE 通知綁定、沒有會員帳號者無法使用。Messenger 尚未建立身分交接。
- plans 依 own_entitlements 回傳方案、單位、剩餘數量、效期及來源提供的可用數量。課程和美業的 available 已考量預留，請勿直接以 remaining 代替。
- bookings 依 own_bookings 回傳待處理或未來的預約摘要，沿用各模組查詢區間。排除替其他人預約的項目。未提供歷史紀錄。limited 為真時可能有資料未列出，請引導會員到會員專區核對。

401 表示金鑰無效，403 統一表示無法取得會員查詢授權，不向訪客揭露是否有帳號。不可把拒絕或失敗說成沒有方案。查詢不新增綁定，也不寫入預約。使用相同隔離資料庫設定執行 src/__tests__/shared-member.pg.test.ts。通路實際接入及正式金鑰管理另行驗收。
