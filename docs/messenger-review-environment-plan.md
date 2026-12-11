## 2026-12-11：Messenger 提醒憑證一致性與逾時回收修正（開發中）

使用者要求持續完成，不再逐步重問確認。從最新main b786f71建立獨立worktree／fix/messenger-readiness，保留既有未提交歷史報告；遠端沿用已核准的feat/messenger-store-onboarding隔離Preview分支，新修正PR另建，不改已合併PR內容。正式www仍已驗證OFF版e336b735；本輪不改正式env、資料、Meta或外發，不套用新連線。

- 提醒的手動測試與排程共用store-scoped outbound resolver：權威Store id／slug／demo／營運狀態核對，新版enabled＋verified憑證優先；已停用、撤銷、pending、損壞及managedPage屏障不回退舊token。從未managed的原門市可沿用環境憑證。HTTP邊界再核對store＋revision／legacy來源，阻擋換憑證／換店／接手期間的舊token發送；Preview停發仍最先執行，提醒總開關、模板、配額與claim不變。
- 原設定列加入台灣時間截止與倒數、單擊複製；逾時隱藏舊碼、封鎖套用、保留取消。clock於hydration後啟動，SSR初始標記穩定，逾時停止計時，不延長授權TTL。
- Cookie已逾期時，可憑正常登入的store／actor及精確UUID revision取消本人expired proof；status也只回收本人本店的expired encrypted selections。不能跨店、跨人、刪活躍無cookie grant或觸發正式路由切換。
- 真正managed恢復由正常重新OAuth／驗證／啟用路徑完成，保留managedPage屏障；不增加unsafe rollback或自動切回撤銷過的舊token。整合測試含實際runtime guard與pool=1 mode，native門檻105且zero skips，來源hash20項。

本機最新三檔105 SQL/API／13元件／6提醒流程共124 PASS，ESLint核對；擴大回歸70檔572 PASS、2檔121既有opt-in PG skips，之後clock與新增案例已定向重驗。原生PG與Chromium本機未安裝，保留BLOCKED，要求同head CI native／Typecheck／完整baseline／實際元件CSS七尺寸28版面（含expired）及30操作案例，不能沿用先前head。新版Hosted／真機／真實Meta、共用AI自由問答與真人接手端到端仍NOT RUN，不將原e336b735 genuine proof PASS當成本次新source證據。

操作情境：03失敗／取消、04重送及結果確認、05收合保留、06租戶角色、07revision、08七尺寸、09既有HQ gate、10空錯重試適用；01課表／02大量清單不適用，本列只有單店授權狀態，長粉專名仍納RWD。沿用ReminderSettingRow，沒有新頁面、設定、migration、角色或通知開關。下一步由助理完成同來源CI與隔離Preview，不要求本人重登或傳碼；不重問已核准的開發／隔離驗收事項。

# Meta Messenger 專用審查環境與帳號方案

日期：2026-12-11。沿用 PR #1755；目前階段為內部候選驗證，**不是 Meta 已可審查或已可對外開通**。

## 先前版本已建立並驗證的候選

| 項目 | 實際狀態 |
| --- | --- |
| 資料庫 | 僅 steamfoot-preview，ttworfzgwejdeolegkxl；正式庫未寫入 |
| 專用門市 | meta-messenger-review-1755，不連結正式門市 |
| 審查身分 | 新建一般 STAFF，isOwner=false，只授 business_hours.manage；不是 OWNER／ADMIN |
| 正常登入 | 使用短時隨機測試密碼登入成功；進入本店 AI 數位管家與 Messenger 設定成功 |
| 隔離 | 跨店網址顯示無法存取；HQ 網址回到自己的門市，沒有總部功能 |
| Messenger 狀態 | 無 Page、無 token、無待選授權；清單回傳尚無可連接粉專；官方 OAuth 按鈕依既有封鎖保持停用 |
| RWD | 1366×900、1024×768、768×1024、390×844：無整頁橫向溢出，隱私說明展開保留，三個 Messenger 操作皆 44px 高；viewport 已恢復 |
| 收尾 | 短時密碼清除；User=SUSPENDED、Staff=INACTIVE、Store=INACTIVE、AI entitlement=LOCKED；舊登入下一次存取已失效 |
| 資料 | 顧客、預約、交易、通道連線及待選授權皆為 0；僅保留必要登入稽核 |

以下是修正前的內部驗證紀錄；本次新增發布保護後需以新 SHA 重驗，不能沿用為新版完成證據。當時沿用已 READY 的 dpl_CvaScdnSLeKMZM1W4arVv8JSeEWG，產品 runtime=3beebf8999d1067e6ac240ee6551faecd0a005d4；PR head=35cfe5d784fae2f5752b859dc37a54bcc5941844，其後只有測試／文件差異。本輪沒有建置、改產品程式、正式部署或真實外發。詳細數值見 [審查候選報告](verification/messenger-onboarding-20261211/reviewer-candidate-report.json)。這次新低權限 fixture 沒有驗證連線後長粉專名稱或測試碼狀態的 RWD。

## 審查入口方案與尚未通過的關卡

1. **入口先用固定版本的隔離 runtime。** 不直接把目前官網首頁當作自助開通已部署的證據；不重用舊合成元件預覽。當前專案的 Preview 有 Vercel SSO／密碼保護，已登入本機 Chrome 的可達性不等於 Meta 審查員可達。只考慮部署範圍的審查存取，不取消整個專案的保護。建立十分快速驗收連結的請求因既有連結而回 409，沒有新增任何 bypass；本輪透過既有授權瀏覽器做內部測試。
2. **正式審查帳號仍待啟用。** 內部候選已存在，但沒有留可用密碼。未來密碼僅在隔離 runtime 可供審查且負責人確認存取範圍後產生，私下填入 Meta 指定欄位；不寫 Git／PR／聊天。Meta 欄位要求存取代碼提交後一年內有效，須從實際提交時點規劃有效期與維運；不可拿十分快速連結或已退休密碼充當長期審查入口。現有 User schema 沒有一般帳號自動到期欄位，本輪只證明立即停用可撤銷登入，**沒有實作或宣稱自動一年到期**。
3. **真實 Meta 驗收必須有指定測試粉專與測試者。** 優先獨立測試粉專，不連接暖暖蒸足正式客服；不複製正式 Page token。使用現有 App 的 OAuth／webhook 前，需先證明指定 Page 能隔離路由且不影響共用 App 的既有訂閱；目前未證明這點，不假設 Page 層可覆寫 callback、不改共用 callback 解決。也不能只把 PREVIEW_BLOCK_EXTERNAL_INTEGRATIONS 改值：現有程式會封鎖全部 Preview，需另行設計、測試預設封鎖的限定驗收路徑。
4. **一次成形的限定外部驗收候選。** 確定實際 Page、授權者、測試收件者後，再固定允許的 runtime／網域、資料庫、門市、操作者、Page、收件者、到期時間與訊息上限，列明 App 級憑證是否需配置及最小欄位。早期的 30 分鐘／3 則提案已被下方暖暖 10 分鐘／1 則候選取代，AI 模型呼叫=0；其他 Page／使用者／LINE 外發全部維持封鎖。這是候選範圍，尚未執行、尚未放寬既有保護。
5. **完成真實錄影後才填正式審查指示。** 以普通審查角色走官方 OAuth、Page 清單、訂閱、測試回覆確認、啟用／停用、撤銷與刪除狀態。不把本輪後台登入／RWD 當成真實 Meta 成功，不錄製密碼／token／App Secret／正式顧客資料。審查權限與資料處理聲明仍須逐項對照真實服務，不猜答。

## 啟用／回收責任

- 助理：準備限定驗收程式與測試、固定版本與隔離設定、建立最小權限審查身分、逐項檢查可達性與回收機制；有新建置時先說明必要性與可能用量，不先開新專案或新增固定費用。
- 平台負責人：指定／核准專用測試 Page 與測試身分；在具體範圍備妥後確認長期審查存取、實際平台憑證配置，以及最終法律／資料處理聲明與提交。店家 FB 帳密不交給平台或助理。
- 回收：測試完成立即清除短時密碼、停用 User／Staff、鎖定資格並停用門市；實際已驗證舊 session 失效。長期審查身分須另有到期及停用方案，不能用本文件取代未實作的到期機制。

## 使用者指定暖暖蒸足後的更新

使用者已說明自己是暖暖蒸足管理員。唯讀 Meta Messenger API 設定確認：暖暖蒸足 Page ID `536890669508668` 已連到現有 App `1019175470965183`，Page 訂閱為 message_deliveries、messages、messaging_optins、messaging_postbacks、messaging_referrals；共用 callback 為 `https://www.steamfoot.com/api/messenger/webhook`。沒有讀取或產生 token，也沒有更改訂閱、回呼、權限或發送訊息。

因此不再要求「必須另建測試粉專」。獨立測試 Page 只是隔離方案的偏好，不是本案已查證的 Meta 硬性門檻。暖暖現有正式連線應列為保護對象，不能直接改綁到隔離門市，否則新通道優先路由或待驗證屏障可能影響現行回覆。

目前正式 runtime 仍為 main `287ead05e175901c4f313ff85aa03c1e0ee40246`／`dpl_MAyJE6toYBEMNCvYzsfw5jFjJZQj`，未包含 PR #1755；不能用粉專管理員身分代替新版部署／正式資料寫入授權，亦不能以現有舊流程收發成功當作新版自助授權通過。

### 暖暖限定驗收候選（未啟用）

- App：沿用上述 App；Page 固定 `536890669508668`，不借用其他 Page 憑證。
- 授權者：使用者本人在官方 Facebook OAuth 完成；不將 Facebook 帳密交給平台。
- 收件者：只對本人送出的一次性測試碼回覆，PSID 需由有效簽章／門市測試碼流程核對；不能把個人檔案 ID 當作 PSID。
- 首輪上限：10 分鐘、最多 1 則 RESPONSE 測試回覆；AI 模型及 LINE 外發維持關閉。未核對身分的顧客不納入測試。
- 前置：先固定真正受評 runtime 與正確門市路由，保留現有五項訂閱及共用 webhook；尚未證明可在目前 Preview 完成這個流程，不修改保護來湊通過。
- 若必須正式部署、寫入暖暖的通道記錄、暫停／更改現有連線，須先完成影響與回復檢查，提出精確版本／migration／操作範圍，再取得該正式變更授權。當前不執行這些動作。

正式路由影響已完成唯讀核對，結果及尚未執行的變更範圍如下；不用再索取粉專連結或店家帳密。

## 官方路由參考

- https://developers.facebook.com/docs/graph-api/reference/page/subscribed_apps/
- https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-pages/

上述官方文件說明 App／Page 層訂閱及安裝；本輪未找到足以證明本案可安全使用 Page 專用 callback 的依據，因此該方案仍明確標為未驗。

## 發布前保護與正式套用範圍（本次候選，尚未正式套用）

正式唯讀核對：qijlnhtpbintanzpxkvf 的五張新版表皆不存在；暖暖 storeId=e182e256-98ca-4c78-970b-d4b118066c51、slug=zhubei、ACTIVE、非 demo、ai_butler=ENABLED。正式 runtime 仍為上述 main，沒有執行 migration／寫入或外發。

### 這次已實作的發布保護

- `MESSENGER_ONBOARDING_RELEASE` 缺省、off 或未知值皆關閉新授權／連接／開始測試／啟用；review 要同時精確符合 `MESSENGER_ONBOARDING_REVIEW_STORE_IDS` 和 `MESSENGER_ONBOARDING_REVIEW_USER_IDS`。public 必須明確設定，不代表 Meta 已核准；仍需既有門市權限、HQ 資格及完整平台設定。
- UI 與 API 都套用此範圍，OAuth callback 在換 token 前再次核對；直接呼叫連接 helper 也拒絕。查詢／停用、有效簽章的撤銷及刪除不依賴開通開關。這是新操作發布限制，**不是既有已啟用服務的全域停發鍵，也不會追溯取消先前已發出的 10 分鐘測試碼**。
- 全部 Preview 外部連線保護維持，不可用 public 或環境變數改值繞過。
- 仍由環境憑證服務、且從未進入新版的 Page，在消耗選擇授權／建立路由屏障／呼叫 Meta 前回 409，現有回覆持續。已進入新版的 revoked／pending Page 保持原來的安全屏障，不回退舊 token。
- 訂閱先 GET 本 App 的 fields；若 messages 和 messaging_postbacks 已在清單，不 POST。否則只補與本 App 原 fields 的聯集，保留其餘 fields；資料形狀、重複 App 或未讀完分頁不明時停止，不猜測／覆寫。

### 尚未執行的正式變更清單

| 項目 | 精確候選與停止條件 |
| --- | --- |
| 程式 | 同 PR #1755 最終通過的 SHA；仍為草稿，先不合併／部署 |
| 先置 schema | 僅下列三個增量 SQL，五張空表、FK／索引、RLS、REVOKE；不可廣泛 migrate deploy 歷史 pending migrations |
| Migration 1 | 20261211090000_store_channel_onboarding |
| Migration 2 | 20261211150000_meta_authorization_lifecycle |
| Migration 3 | 20261211163000_messenger_managed_page_barrier |
| 安裝順序 | 核准後先在舊 runtime 仍服務時執行指定 schema、核對 checksum／表權限／零業務變更；schema 未就緒不 Promote 新 runtime |
| 開通範圍 | 正式 `MESSENGER_ONBOARDING_RELEASE=off`；不啟用 public、不配置真實驗收 allowlist、不改其他店 HQ 資格 |
| 正式回呼 | 保留現有 /api/messenger/webhook；新增撤銷／刪除路由須新版正式可達且驗證後才儲存到 Meta |
| 暖暖 | 不建立 StoreChannelConnection／MessengerManagedPage、不消耗其真實授權、不重新訂閱；其五項 Meta 訂閱與現有服務不變 |
| 回復 | runtime 回到核准前版本，保留增量 schema；若已有真實撤銷，不能刪除屏障或恢復舊 token 來假裝回復 |
| 既有發布保護 | main 自動部署仍 false，正式合併／指定 main SHA 部署／Promote／正式 SQL 分別等具體授權 |

**暖暖一則真實測試仍 BLOCKED**：本次保護會刻意阻止直接接管該舊 Page；目前沒有實作一條可在不切換既有路由、不停用普通回覆的情況下，驗證新 OAuth grant 的受限真實收發路徑。不能把 release allowlist 或 Page 管理員身分當作移轉豁免。先完成受限路徑、隔離回歸、操作者／PSID 與停止條件，才能提出正式連接／外發的可批准候選。本清單是安全部署骨架，**不宣稱已可完成暖暖切換或完整 AI 整合驗收**。

本輪最重要下一步由助理核對新 SHA 的 Required CI、原生 PostgreSQL pool=1 與隔離 Preview；Meta 真實 OAuth、發送、錄影／審查及正式套用保持未完成。

## 本輪最終隔離結果（覆蓋前述「待新 SHA 重驗」）

最終 head `23aed733b02bf081d49108b64e865a0bcffd526f`／tree `59444c8c63cf6b9bafd18279e8a86ef0bd3caac4`；Required CI and QA 通過、全量 18,884 passed／699 原有 opt-in skips。原生 PostgreSQL18.7／Prisma6.19.2／pool=1：59/59、zero skips，15 個來源 hash 一致。新 Preview `dpl_BLQiN3rZTUjJGdH3v5LTZCycffqh` READY、同 SHA。

用既有隔離 STAFF 短時啟用並走正常登入 → 設定 → AI → Messenger，實際讀到新版關閉文案、官方授權按鈕停用、空待選清單可讀。Chrome 模擬 1366×900、1024×768、768×1024、390×844 均無整頁水平溢出、三操作44px，展開保留並恢復 viewport。沒有實體 iPad／手機、活躍連線／測試碼 UI 或真實 Meta 證據。收尾密碼清除、User SUSPENDED、Staff／Store INACTIVE、資格 LOCKED、連線與待選授權為0，舊登入重載回登入頁。

最終詳細報告與 hash 已保存在 [原 PR description](https://github.com/rock7652-beep/steamfoot-booking/pull/1755)，不為收尾文件重建產品。暖暖無中斷移轉、真實收發、正式 schema／部署及 Meta 送審仍未完成；使用者目前不用提供 Facebook 帳密。

## 既有連線不中斷的候選流程（取代前述未實作狀態，尚未正式套用）

本輪只完成開發及隔離驗收候選；新程式仍須新 SHA、必需 CI／原生 PG／Preview。正式外發與切換尚未授權執行。

1. 店長完成官方 OAuth，原 Page 的普通連線與五項訂閱保持原狀。舊的 connect guard 繼續拒絕直接覆蓋，另走明確的「驗證現有粉專授權」。
2. 比對唯一 ACTIVE/TRIAL 非 demo 舊門市與 Page，拒絕跨店／多店重複 env 綁定、任何既有 connection／managed barrier。只 GET Page id 與本 App fields；不足或不明就停，不修訂訂閱。
3. 原來 10 分鐘 selection 內存 encrypted selected-Page＋proof hash/revision。原 expiry 不延長，普通訊息保持原路由；取消只刪自己的 proof，沒有停用或撤銷原服務。
4. 僅有效簽章測試碼回覆1則，不跑模型；一個 proof 最多一個 HTTP transport attempt，包括失敗或結果不明，防 webhook 重送。每次出站重查 release／expiry／grant／HQ／舊路由，取得 PSID 只用該 signed event sender，不能拿 profile ID 代替。
5. 測試成功仍不切換。店長「套用已驗證授權」後重查身分與完整 fields 摘要；同一 transaction consume proof＋claim managedPage＋insert enabled/verified connection，不提供先 disabled 的窗口。衝突回滾，舊服務不被本流程更動。成功後一般服務沿用原 runtime，沒有新增 AI 或通知開關。
6. Genuine revocation 不得恢復舊 token。若要回復程式，已實際切到新版或已處理撤銷後，**不能回到不認識新屏障的舊 main runtime**；只能使用已驗且保留 routing／delivery／revocation guard 的相容候選，或停用新的 migration 操作。取消尚未套用的 proof 可安全保留舊路由，但已送入 HTTP 的一則驗證回覆無法追回。

### 後續正式批准候選的邊界

- 先置三個精確 schema、再部署核准的 source SHA，維持 release OFF，驗證現有暖暖普通服務與五項訂閱；沒有 schema 就不 Promote。
- 真實測試前才提出暖暖 e182e256-98ca-4c78-970b-d4b118066c51／Page536890669508668／指定 actor 的 review allowlist、短期驗收及最多1則上限；不啟用 public，不借隔離庫改綁正式 Page，不更改共用 callback。
- 第一個正式外部步驟僅驗證 grant；「套用」涉及正式資料與憑證路由切換，仍需明確批准或交給本人操作，不能因簽章測試成功就自動套用。
- 不能保證 Meta 撤銷／token 到期／上游中斷或已在傳輸中的請求不影響服務；程式保證的是本候選不先停用舊連線、不覆寫訂閱、不在驗證失敗後接管。

## 不中斷候選最終驗收

- Head86078365799dce9be0ba8f4c886344f1a1f354c0／tree e94bd61ddda29db886933af5297e610a15cf3fb2，仍為草稿，未合併。Required CI and QA PASS；全量18,909 passed／699原有 skips，Typecheck／ESLint／Targeted／framework與三項獨立 audit PASS，Booking依scope skipped。
- 真實PG18.7／Prisma6.19.2／pool=1：81/81、zero skips，17來源hash同；實際元件與CSS的合成HTTP Chromium：23案例、七尺寸READY／VERIFIED／恢復後OFF共21版面、5來源hash同，無整頁溢出／控制≥44px／無外部請求。此為元件隔離，不能當真實Meta或實體裝置。
- Product runtime=0fb3e39374f5178a474ab716f139bda426b47512，READY dpl_2Sy3nDDeQUM2PNfpZ9Zc3oFWzoot。最後只加QA runner／branch-scoped workflow，取消QUEUED多餘產品建置，runtime來源不變。
- Hosted正常最小STAFF登入→設定→AI→Messenger、OFF／空清單與1128×851無溢出PASS；未在HostedDB假造Meta pending proof。驗後使用者SUSPENDED、Staff／Store INACTIVE、資格LOCKED、密碼清除、通道／授權0，舊登入重載回登入頁。
- 正式唯讀重查仍原main287ead0／dpl_MAyJE6toYBEMNCvYzsfw5jFjJZQj，五張新表不存在，暖暖ACTIVE／ai_butler ENABLED，部署保護未變；本輪未改任何正式Meta訂閱或傳送。
- 最終完整來源hash與版面數值已保存在原PR description，避免為收尾報告重建產品。下一個正式決策只先核准是否合併這個預設OFF的預備版本；合併後回報實際main SHA，再核准指定schema與部署，不自動切換暖暖。

## 正式預備發布停止條件已觸發：交易內另取連線

指定三份增量SQL已正式套用並驗證五表RLS、公開grants撤銷、postgres owner可讀寫、五表0筆；release明設off。build dpl_E3Utp1isnGYSpxbF3QfWPoqz3bPL／source8980222在BUILDING時取消，沒有Promote。正式www alias仍指向舊dpl_MAyJE6toYBEMNCvYzsfw5jFjJZQj，未切換暖暖。

在withActiveConversation持有Prisma transaction期間，舊授權guard與current connection重查另向outer prisma拿連線，不符合pool=1。原81案例mock runtime，不能替代此風險證據。修正callback傳入原transaction reader，所有送出前授權SQL均在相同reader；不加timeout或pool、不移除鎖與撤銷保護。新增真實runtime guard／generated Prisma單連線回歸，native門檻86、18個source hashes，尚待新SHA CI。

重新發布必須使用修正後經審核的main SHA；不得重啟原8980222建置。正式schema可安全保留，沒有連接／授權業務記錄；本輪不建立驗證proof或傳送。來源變更後先提供修正PR與完整驗收，再依授權續行發布。
