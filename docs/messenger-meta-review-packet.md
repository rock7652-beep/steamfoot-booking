# Messenger 自助開通：Meta 送審準備包

狀態：開發／隔離驗收完成項目與待補素材，**尚未送審、尚未取得對外開通資格**。沿用 PR #1755 與現有蒸管家 Messenger App `1019175470965183`、Login Configuration `1672168634365772`；不要求店家提供 Facebook 帳密、加入平台開發者角色或讓客服代登入。

## 18:00 後實際後台核對與本輪草稿

已透過本機登入的 Meta 後台核對：暖暖蒸足商家資產管理組合「已驗證」；權限草稿仍未提交，App 尚未發佈。審查人員指示頁明確要求先指定平台。使用者回覆「允許儲存」後，Website／https://www.steamfoot.com/ 已儲存，Meta 成功提示及重載後審查頁網址均確認；審查人員指示欄位已解鎖。完整欄位文字、既有第四項權限及真實素材缺項見 [本次送審草稿](messenger-meta-submission-draft.md)。本輪沒有正式提交或發佈。

## 店長實際旅程與權限用途

1. 店長以自己的蒸管家帳號進入本店「設定 → AI 數位管家 → Facebook Messenger」。HQ 功能資格與 business_hours.manage 寫入權限獨立檢查。
2. 按「授權 Facebook 粉專」，跳至 Facebook 官方 OAuth。店長自己登入／選擇可管理的粉專；帳密不送到蒸管家。蒸管家端點只接受通道操作欄位。
3. Facebook 回呼同一 HTTPS 站台；一次性 state 綁定登入操作者與門市。伺服器交換 code、查詢 /me 的 app-scoped ID，僅保留帶 App 範圍的 HMAC 對應碼。用戶 token 不另存；待選粉專清單與 Page token 採 AES-GCM 加密。
4. 店長選擇實際粉專並訂閱必要事件，狀態維持「待測試」。粉專必須出現在此使用者授權清單且具 MESSAGING 或 MANAGE task；一個粉專不能綁到別店。
5. 店長用指定測試帳號傳測試碼。只有簽章有效、一次性碼有效且 Send API 確認成功，後台才允許啟用；不以測試碼產生、OAuth 成功或 UI 狀態代替送達證據。
6. 店長可停用本店回覆，或到 Facebook 商業整合移除 App 授權。移除 Meta 整合可能影響同一 Facebook 帳號授權的其他粉專，與單店停用不同。

| 權限 | 最小用途 | 審查展示 |
| --- | --- | --- |
| pages_show_list | 取得使用者已授權且可管理的粉專，供店長選擇 | 官方 OAuth → 有權限粉專清單 → 選擇本店粉專 |
| pages_manage_metadata | 為選定粉專訂閱 messages／messaging_postbacks | 選擇粉專後的訂閱成功及 webhook 接收 |
| pages_messaging | 收取訊息並回覆一次性連接測試碼、啟用後處理授權服務 | Messenger 真實來訊與回覆、後台確認後啟用／停用 |

不因準備送審新增 ads_management、business_management 或其他與此流程無關的權限。既有 Utility 提醒的資格與模板另依原規則，不把 RESPONSE 自助開通當成新取得 Utility 發送權限。共用 AI 問答／真人接手仍屬原草稿已知缺口，不宣稱已驗收。

## 平台管理員一次性設定（尚未執行）

以下 URL 是正式部署後的設定候選；**不要在未部署時填入 Meta，也不要為預覽改掉既有 App 共用 webhook**：

| Meta 欄位 | 候選 URL |
| --- | --- |
| Valid OAuth Redirect URI | https://www.steamfoot.com/api/store-channels/messenger/callback |
| Deauthorize Callback URL | https://www.steamfoot.com/api/store-channels/messenger/deauthorize |
| Data Deletion Request URL | https://www.steamfoot.com/api/store-channels/messenger/data-deletion |
| Data deletion instructions | https://www.steamfoot.com/privacy （既有資料刪除說明及聯絡方式；提交前由有權限者核對現行內容） |
| Deletion request status | 回呼回傳的 /api/store-channels/messenger/data-deletion/status?code=…；不可自行編造確認碼 |

Meta 回呼使用 signed_request 的 HMAC-SHA256 驗證，不要求店長登入蒸管家或提供密碼；非預期格式、錯誤簽章、未設定密鑰及資料庫失敗均不假稱成功。簽章有效仍須核對授權者對應；不把 App-scoped 使用者 ID 當成 Messenger PSID，不依電話或顧客名稱推測刪除對象。

撤銷／刪除只清除該授權者對應、且建立於該事件之前的授權憑證、粉專名稱與待選粉專清單。保留最小 HMAC 撤銷屏障、Page 停用路由標記及無原始身分資料的刪除確認碼，以防舊 OAuth／選擇／環境憑證恢復外發。這些是去識別對應記錄，不宣稱法律上的匿名資料；需由平台核對保存政策。門市獨立建立的預約、收款及其他顧客資料不因店長移除授權而整店刪除。Messenger 顧客資料申請沿既有隱私政策的身分核對方式處理；App-scoped ID 不能冒充其他人的 Page-scoped ID。

撤銷前已進入 Meta 傳輸的訊息無法收回；每次後續 HTTP 發送前重新檢查授權狀態。未帶授權者對應的歷史環境憑證不能從回呼猜測歸屬，正式開放前須逐項盤點並由店長走官方 OAuth 重新連接，不任意撤銷或刪除其他店。

## 送審素材清單

- 平台業者與 App 歸屬、適用 Tech Provider access verification、Business Verification 及 Advanced Access／App Review 的核准證據。pages_show_list 屬官方 Tech Provider 清單；業者驗證與權限審查是不同關卡，不能以「可供測試」替代。
- 上述完整官方 OAuth 旅程的真實錄影，以及允許審查員存取的隔離環境、普通店長審查帳號與操作說明。審查憑證私下透過 Meta 指定欄位提供，不提交到 Git 或請店家提供帳密。
- 三項權限各自的用途及錄影對應段落；有效回呼、粉專 task／門市權限、取消授權、停用、資料刪除與確認碼查詢的實際證據。
- 檢查現行隱私政策、資料刪除指示、聯絡信箱、撤銷記錄保留範圍及權杖／加密金鑰輪換程序；不能因測試通過而宣稱審核或法律合規已完成。
- 平台管理員本人完成 Meta 的企業身分驗證、合約／聲明與提交；這與每家店的日常 OAuth 操作分開。

## 已有證據與未驗範圍

- 本輪隔離回歸 33 檔 175 項通過，另兩項 Preview 停發測試加本輪 SQL 回歸共 122 項通過；首輪原生 PostgreSQL 18.7／Prisma 6.19.2、connection_limit=1：40/40。後續補上 pending 路由屏障，並以永久 Page-only 路由屏障阻止換綁粉專後舊環境 token 回復；最終受評版本已以 CI 的 Messenger native 步驟完成 41/41，13 個關鍵來源 hash 一致；完整 CI 亦通過。見 [原生摘要](verification/messenger-onboarding-20261211/meta-lifecycle-native-summary.json)。SQL 交易涵蓋撤銷與待保存授權交錯、重播不傷新授權、收據失敗回滾、錯誤 App 簽章及兩種發送邊界。
- 新 migration 只安裝在 steamfoot-preview（ttworfzgwejdeolegkxl）；三個新增表 RLS 開啟、anon／authenticated grants 撤銷。正式 migration 尚未執行。
- 真實 Meta 撤銷／刪除事件、正式回呼可達性、公開店長 OAuth、錄影及平台資格尚未驗。隔離 Preview 外發封鎖保持；必須先有指定測試 Page／測試接收者及可達的審查環境，才能完成真實旅程。
- 不以合成 API、原生資料庫測試或先前版本的畫面替代這些素材；不將本文件視為送審成功或正式發布授權。

## 官方依據（2026-12-11 查閱）

- https://developers.facebook.com/documentation/development/create-an-app/app-dashboard/data-deletion-callback
- https://developers.facebook.com/docs/development/release/tech-providers/
- https://developers.facebook.com/docs/reference/login/signed-request
- https://developers.facebook.com/docs/graph-api/reference/application/

## 發布保護候選補充

新授權／連接／測試／啟用預設 off，review 必須精確匹配 store 及 user allowlist；public 僅供日後明確核准，不證明 Meta 已核准。既有舊 Page 禁止直接接管，原訂閱只讀取本 App fields 並保留，必要時補聯集。詳見 [正式套用範圍與阻擋](messenger-review-environment-plan.md#發布前保護與正式套用範圍本次候選尚未正式套用)。舊 Preview／41 項原生報告均為歷史版本；本次須新 SHA Required CI 和 59 項原生測試，真實暖暖收發仍未驗。
