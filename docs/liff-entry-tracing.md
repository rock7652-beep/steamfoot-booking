# LINE 會員入口查核

圖文選單的健康按鈕使用該店既有會員 LIFF 網址，於 /health 後加上 ?entry=rich_menu。僅標記蒸管家的會員健康頁，外部健康服務網址不要改。已發布的 LINE 選單不會跟著程式部署變更。

來源只用於查核，不授予權限。member_home 是會員首頁，member_nav 是底部導覽，member_link 是其他站內連結。rich_menu 表示網址帶有選單標記，轉傳此網址也會出現相同標記。舊連結或未能確認一律視為 unknown。

1. 先依門市及時間查 liff-exchange 的 session_created，核對既有遮罩會員資料，再用 extra.reference 比對事件。遮罩可能重複，不憑單一碼判定身分。
2. liff-entry-click 記前台點擊，liff-entry-request 記選單標記的初始及目的頁請求。請求可能來自預載，不能當成已登入。未通過驗證的請求不可自行歸戶。
3. liff-entry-exchange 記驗證回應狀態。HTTP 200 仍可能需要完成會員驗證。liff-health-load 記啟動、驗證、摘要或跳轉階段，ready 代表摘要已回傳，recovered 代表更換憑證後讀取成功。
4. elapsedMs 為前台點擊或首次建立追蹤之後的毫秒數。跨文件、重新整理或重新導向可能產生新碼。沒有紀錄不能推論顧客未點擊。勿在紀錄附上網址、憑證、完整身分或健康內容。
