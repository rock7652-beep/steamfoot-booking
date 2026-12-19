# Messenger：本次 Meta 送審草稿與缺項

2026-12-11，App `1019175470965183`，既有未提交草稿 `1019914170891313`，PR #1755。這份文件是送審前草稿，沒有代表真實 Meta 驗收成功。正式產品仍未部署此 PR。

## 已核對的頁面與本次候選變更

- 商家資產管理組合「暖暖蒸足」在驗證步驟顯示「已驗證」。這不是 Advanced Access 或 Tech Provider access verification 核准的證據。
- 發佈檢查頁顯示必要 App 設定完成，App 仍未發佈；使用案例卡片會導向權限清單。
- 檢閱草稿包含 pages_show_list、pages_manage_metadata、pages_messaging，以及原已存在的 pages_read_engagement；本次未新增或移除權限。
- 審查人員指示實際顯示：「你必須先指定此應用程式的平台，才能新增審查人員指示。」因此先補 Website 平台。
- 已在基本資料表單備妥 Website／網站網址 `https://www.steamfoot.com/`；使用者明確回覆「允許儲存」後，已按 Save changes，Meta 顯示「已儲存變更」。重載審查流程也已讀到相同網站網址。不將這個網站首頁當作已驗證的審查登入入口。
- App 網域、服務條款網址、資料刪除指示網址目前空白；隱私政策為 `https://www.steamfoot.com/privacy`。這些只記錄觀察，未擅自改動。新增回呼程式尚未正式部署，不能把候選回呼當作已可用。

## 審查人員操作說明草稿

以下用途及操作描述可作為欄位文字的基礎。實際起始 URL、隔離帳號、可管理的測試 Page、可達性及完整錄影尚未備齊，**不可原樣提交並聲稱已能完成全流程**。Steamfoot 審查帳號與必要存取資料只透過 Meta 指定私密欄位提供，不放進 Git、PR 或聊天。

### Product purpose

Steamfoot is a store management website. Its Messenger onboarding flow allows an authorized store manager to connect a Facebook Page they manage, verify the connection using a one-time test message, and enable or disable that store's Messenger connection. Managers authenticate directly on Facebook's official authorization pages. Steamfoot does not ask stores to share Facebook passwords with support.

### Intended review journey

1. Open the validated review entry URL and sign in with the isolated Steamfoot manager account supplied privately in the review instructions. Use the designated test store; do not use real customer records.
2. Open Settings → AI Digital Butler → Facebook Messenger. The account must have the store management permission and the store must have the required feature entitlement.
3. Choose Authorize Facebook Page. Complete the official Facebook authorization flow using an approved test identity that can manage the designated test Page. Select the authorized Page after returning to the same review website.
4. Create a one-time connection test code. Send the code to the designated Page from the approved test sender. The server verifies the signed webhook and confirms the reply before marking the connection verified.
5. Enable the verified connection, inspect its confirmed status, and disable it. Successful authorization or generation of a test code alone must not be presented as confirmed message delivery.
6. Demonstrate provider revocation and the signed data-deletion callback separately, then open the actual opaque status URL returned by that callback. Do not fabricate a receipt code or delete unrelated store bookings/payments.

The identity/Page access path and all six steps must be validated with genuine Meta events before these instructions are submitted. Shared AI free-form answers and human handoff are not included in the accepted scope of this onboarding draft.

## 權限用途文字草稿

| 權限 | 英文用途草稿 | 尚缺的實證 |
| --- | --- | --- |
| pages_show_list | Allow the signed-in store manager to view the Facebook Pages they have authorized and can manage, so they can select the correct Page for their store. | 真實 OAuth 後的清單與選擇錄影；目前自助開通路徑尚未實測 |
| pages_manage_metadata | Subscribe the selected Page to the required Messenger webhook events so the website can receive messages and postbacks for that store. | 真實訂閱成功、正確 Page 路由及簽章事件 |
| pages_messaging | Receive Messenger messages for the connected Page and send a response to verify the connection and provide the authorized store service. A one-time test message must be confirmed before the manager can enable the connection. | 指定測試者的真實來訊、回覆及確認狀態；現有隔離 Preview 外發仍封鎖 |
| pages_read_engagement（既有草稿） | 尚未定稿；不可僅為湊齊送審而編造用途。 | 先盤點既有功能依賴、API 欄位與最小權限；本輪不移除、不新增 |

## 資料處理欄位的可核對事實與待確認

| 項目 | 已有程式／測試證據 | 提交前仍需確認 |
| --- | --- | --- |
| Facebook Login 授權者 | 原始 app-scoped ID 不直接寫入本輪授權表；保存 App 範圍的 HMAC 對應碼 | 輪換金鑰及對應記錄保留政策 |
| Page 授權 | Page token 與短期待選清單加密；不將 token 回傳給瀏覽器；用戶 token 不另存 | 其他既有環境憑證與舊路徑的資料盤點 |
| 撤銷／刪除 | 清除該次舊授權憑證與清單，停止相關連接；保留防止舊憑證恢復的最小路由／雜湊屏障與不透明收據 | 保存期限、隱私政策及平台負責人對聲明的確認；不宣稱法律匿名化 |
| 基礎設施 | 目前使用 Vercel 與 Supabase | 資料處理者的法定名稱、區域、契約與實際資料類別 |
| 既有 Messenger 服務 | 來訊會進入既有後端流程，不能因本輪只測開通就宣稱訊息從不進入其他服務 | 既有 AI／預約服務是否傳送平台資料給模型供應商、完整供應商清單與保留期限；不得猜答 Meta 問卷 |

## 真實錄影與審查入口缺項

1. 可供審查的 HTTPS runtime：功能須實際存在，回呼同 origin，具普通店長權限的隔離帳號與隔離資料。現有一般 Preview 仍封鎖外發，測試帳號已退休，不能直接聲稱可供審查。
2. 明確限定的測試 Page、授權者與測試收件者，以及必要外部訂閱／訊息範圍的授權。不能為錄影修改共用 App webhook 或借其他店憑證。
3. 六段真實證據：審查登入與門市入口、官方 OAuth、選 Page／訂閱、測試碼真實收發、啟用／停用、撤銷／資料刪除狀態。錄影不包含密碼、token、App Secret 或真實顧客資料。
4. 審查錄影應按三項權限對應展示；原生 PostgreSQL 41/41 與完整 CI 的證據只證明隔離實作，不替代這些錄影。
5. 權限／資料處理聲明、審查帳號可達性與錄影均完成後，才形成可交由平台負責人確認的正式提交候選。

## 本輪最小下一步

Website 平台與 `https://www.steamfoot.com/` 已依使用者核准儲存；審查指示欄位已解鎖。本次沒有 App 發佈、正式提交、擴大權限、改 OAuth／webhook、正式部署或真實外發。

## 儲存後實際開放的審查欄位（草稿對照，尚未寫入 Meta）

| Meta 欄位 | 草稿／處理方式 | 仍缺的條件 |
| --- | --- | --- |
| instructions-web-2：存取網站與測試指示 | 以上 Product purpose 與 Intended review journey，待真實入口驗證後再定稿 | 普通店長審查入口與可重現六段流程；不能把現有首頁當作功能已部署的證據 |
| fblogin-web-1：Is Facebook Login integrated on this platform? | 此自助授權實作使用 Facebook Login；待待審 runtime 確實部署並完成真實 OAuth 後才選 Yes | 現行正式站尚未部署 PR #1755；未操作此選項 |
| accesscode-web-1：存取代碼／測試憑證 | 只用平台建立的專用 Steamfoot 審查帳號，限制隔離門市及最小角色；另透過 Meta 指定私密欄位交付 | Meta 欄位要求提交後一年內有效；現有短時測試帳號已退休，不能重用，也不能以店家 FB 帳密代替。長效帳號與可達環境須另確認安全與授權範圍 |
| accesscode-web-2：付費下載禮物代碼 | 此案為網站，沒有應用程式商店付費下載流程；若實際仍不適用可留空 | 不編造禮物代碼 |
| geo-web-5：地理限制 | 待核對審查環境與實際服務限制後填寫 | 不用辦公地點或店家地址猜測存取限制 |
| documents-web-1：證明文件／錄影 | 依六段真實錄影清單提供；頁面接受多檔、每檔上限 2 GB | 真實錄影尚未完成，不能拿合成元件預覽充當 Meta 收發證明 |

目前只完成網站平台設定；審查文字、是／否聲明、存取代碼、附件均未填入 Meta，也沒有按「繼續」或「提交檢閱」。後續應先完成可達審查 runtime、隔離審查身分與指定 Page／接收者範圍，再安排真正的 OAuth／收發與錄影。

## 專用審查候選已建立（內部驗證完成）

新建隔離門市與一般 STAFF 審查身分，只授 business_hours.manage；正常登入、AI／Messenger 設定、空清單、跨店拒絕、HQ 回本店、四種尺寸及停用後 session 失效已驗證。短時密碼已清除，帳號／門市現為停用，不是可交付 Meta 的長效憑證。入口保護、真實 Meta 驗收路由、長期存取與到期仍需完成。方案及數值見 [專用環境方案](messenger-review-environment-plan.md) 與 [驗證報告](verification/messenger-onboarding-20261211/reviewer-candidate-report.json)。本輪沿用既有部署，無建置或真實外發。
