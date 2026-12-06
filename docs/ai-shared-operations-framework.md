# AI 全產業共用 Framework：盤查與分階段方案（2026-12-03）

狀態：**共用原則與分階段方案均已由使用者確認（2026-12-03），正式納入 AI Native Framework 開發規範（[AI Native Development Skill](../.agents/skills/steamfoot-ai-native-development/SKILL.md)）。先完成 P2-1 並統一回報，再進入下一階段。**
基準：正式上線的 #1673（`20ea205`）。本次只讀程式，未改程式、正式資料或任何門市設定，未開通銀百合。

## 重新定義的路線（取代 #1673 前的 P2 課程店務／P3 日報／P4 美業）

| 階段 | 內容 |
|---|---|
| P1（已上線 #1673） | 共用 AI Core＋模組能力表；課程唯讀查詢、身分、知識、圖片、記憶、真人接手 |
| **P2 全模組共用 AI 店務操作 Framework** | AI 以同一套流程代顧客執行店務，各模組只接上既有業務服務 |
| **P3 全模組共用 AI 營運管理 Framework** | 顧客需求、提醒中心、日報／數位店長、成果與成本，一套流程服務所有模組 |
| **P4 美業業務能力接入及驗收** | 只把美業既有服務接進 P2／P3，不再重構 AI |

## 共用原則（使用者確認，正式規範）

1. **全產業共用，而非逐模組重複開發或重構。** 共用層的優化與修正，所有適用模組同步受益。
2. **AI、人工及顧客自助共用既有業務服務及營運規則，依各自身分與權限執行。** AI 呼叫的是顧客／店長本來就用的服務；自助開關、截止時間、扣堂、名額、權益與通知都由該服務判斷，AI 層不另寫一份。
3. **共用層負責**：意圖理解、工具調度、操作確認、權限、結果驗證、真人接手、工作閉環及費控。
4. **模組只提供**：必要的業務能力（轉接既有服務的轉接器）與產業差異（權益模型、請假語意、規則來源、資料庫與鎖、預約形狀）。
5. **不重複建立**工具、設定、頁面、資料表或 AI 引擎；**不為共用而過度抽象**：只在兩個以上模組實際重複時才抽出，抽出的是流程，不是業務規則。
6. **保留已上線功能及既有門市設定**；新能力在模組未支援時不提供、不顯示、不宣稱，已儲存設定不刪除。
7. 遵守 UI／Settings Framework、HQ 三態、RWD 與 Development & Release Framework。

## 一、既有共用能力（沿用，不重建）

- **AI 引擎**：`selectBrandAiAnswer`、對話驗證（`parseStoreDialogue`：完成／轉達／付款／記憶宣稱須有工具結果）、動態工具與分區預算、按需知識、部分結果回覆、容量測試。
- **模組閘門**：`StoreAiModule`＋`STORE_AI_MODULE_CAPABILITIES`＋`storeAiModuleSettings`（P1）；同一設定頁 `settings/ai-butler`（蒸足設定頁、課程設定面板 `ai` 共用）。
- **身分**：`resolveStoreAiLineMember`（蒸足 LINE 綁定／課程 Provider 身分）、`runAsVerifiedChannelCustomer`。
- **記憶、圖片理解、人機情境共享**（`recentStoreActionsForCustomer` 讀稽核）。
- **真人接手／顧客需求**：`relayCustomerRequest`（`StoreCustomerRequest`＋`DigitalManagerNotice`）、`openHumanSupportFromStoreAi`、店長 LINE 通知。
- **提醒中心骨架**：`store-notices` 型別、`store-notice-lifecycle`、`store-notice-requests`（排序）、`store-notice-bell` 共用 UI、`recordDigitalManagerNotice`。
- **費控**：`ai-operating-policy`（每店每日成本上限、頻率）、`StoreAiTrialLog` token 記錄。
- **稽核**：`recordOperationAudit`、`enqueueOperationAudit`（交易內 outbox）。

## 二、重複邏輯（減法對象）

**店務操作（P2）**
- 蒸足 AI 工具自行重寫了服務已有的檢查：12 小時自助取消（`store-ai-customer-tools.ts` `decideBookingChange`、`store-ai-booking-tools.ts` `freelyUndoable`，與 `booking.ts` `cancelBooking` 重複）、本人預約歸屬、名額預檢（`computeDaySlots`）、訂閱與預約上限、重複預約查詢、分批移動以稽核判斷重送。
- 取消／未到直接呼叫 `executeSteamCancel`／`executeSteamNoShow`，未走 LIFF／後台共用的 `cancelBooking`；規則存在兩處。
- 每個寫入工具各自維護「預覽 → 顧客確認 → 執行」狀態（`session.pendingBooking`／`session.pending`）與 requestKey。
- `askStoreManager`（轉店長）寫死模組 STEAM 與 Booking 目標，與 `relayCustomerRequest` 是兩條轉達路徑。

**營運管理（P3）**
- 三份提醒中心 action（`steamfoot-store-notices.ts`、`course-digital-manager-notices.ts`＋`course-store-notices.ts`、`beauty-store-notices.ts`）重複同一段 UNION SQL、eventType→分類對照、單筆／全部已讀與白名單。
- 顧客需求狀態變更 action 蒸足、課程各一份；`store-customer-requests.ts` 稽核寫死 `module:"STEAM"`（課程門市也記成蒸足）。
- 每日待辦摘要：共用 `daily-action-digest`（排除美業）與美業自己的 `beauty/digital-manager-reminders` 兩份。
- AI 數位店長日報（`store-manager-report`）只開放蒸足（`storeManagerReportEnabled` 寫死 steamfoot）。

## 三、模組差異（保留在模組內）

| 項目 | 蒸足 | 課程（運動／音樂） | 美業 |
|---|---|---|---|
| 資料庫／交易 | `prisma` | `coursePrisma`＋`courseTransaction` | `beautyPrisma`＋`beautyTransaction` |
| 預約形狀 | 時段＋人數 | 課堂、同行者、指定學員 | 多人、技師、服務項目 |
| 既有服務 | `createBooking`／`submitLiffMemberBooking`、`rescheduleCustomerBooking`、`cancelBooking`、`executeSteam*` | `reserveCourseInTransaction`、`settleCourseBooking`、會員改期 | `reserveParty`、`transition`、改期 |
| 自助規則來源 | 固定 12 小時、改期上限、AI 晚取消政策 | `CourseBookingRule`（自助預約／請假／改期、提前分鐘） | `BeautySetting`（自助預約／取消／改期、提前分鐘、扣次） |
| 請假語意 | 取消／未到＋補課券 | 音樂取消＝學生請假並發補課；運動無補課 | 無補課，取消依扣次規則 |
| 冪等 | `claimBookingSubmission` | `storeId_requestKey` 唯一鍵 | `BeautyCommand` |
| 稽核 | `recordOperationAudit` | `enqueueOperationAudit` | 美業 `audit()` |
| 權益 | 方案錢包、補課券 | 堂數／點數卡、共用卡、音樂首堂起算 | 次數卡、收費規則 |

## 四、最小必要調整

**P2 店務操作（共用一次，模組接轉接器）**
1. **共用操作流程**（一份）：確認（智能確認：可免費撤回直接做，不可撤回才要求顧客下一則確認）、requestKey、執行、以服務回傳結果回覆、失敗或規則不允許時轉 `relayCustomerRequest`、成功時結案相關需求、`completedStoreWork` 統計。
2. **模組轉接器**：每模組只宣告「能力 → 既有服務」對照與參數形狀，規則判斷全部留在服務。`STORE_AI_MODULE_CAPABILITIES` 照能力逐項開放。
3. **蒸足先減法**：取消改走 `cancelBooking` 同一規則（抽成服務，LIFF／後台／AI 共用），移除 AI 層重寫的檢查；行為不變，以既有測試證明。
4. **課程接入**：預約、請假／取消、改期呼叫既有服務；需把留在 action 的稽核、候補遞補、通知搬進服務（搬移，不改規則），讓 AI 與會員入口同一路徑。身分以 `CourseActor` 由已驗證會員建立，不讀 cookie。
5. 不新增設定、頁面或資料表；沿用 `ai_butler` 能力勾選與既有晚取消政策。保留各模組既有資料庫及交易機制；不放寬 AI 容量、安全、費用及權限保護。

**P3 營運管理**
1. 顧客需求：狀態變更 action 合併為一份；稽核模組依門市實際模組；美業提醒中心接上顧客需求。
2. 提醒中心：抽出共用「讀取／已讀／全部已讀」查詢，各模組只提供自己的通知表與分類白名單。
3. 日報／待辦：`storeManagerReportEnabled` 改依模組能力；日報區塊由模組提供資料，共用版面與發送；美業摘要併入共用 digest。
4. 成果與成本：沿用 `StoreAiTrialLog`，HQ AI 費用管理優先整合既有介面（品牌 AI 用量頁），不另建管理系統或頁面。

**P4 美業**：`storeAiModuleOf` 加入 beauty、提供轉接器（`reserveParty`／`transition`、`BeautyActor` 由已驗證會員建立）、知識與設定入口沿用共用頁；改期需先從 action 抽成服務。

## 五、分階段執行方案

| 步驟 | 內容 | 驗收 |
|---|---|---|
| P2-1 | 共用操作流程＋蒸足改接（行為不變的減法） | 既有蒸足 AI 回歸全過、容量測試、PG `connection_limit=1`、隔離真實模型驗收確認業務結果一致 |
| P2-2 | 課程轉接器：預約、請假／取消、改期（依 `CourseBookingRule`；關閉的動作轉店長） | 運動、音樂規則各一組 PG 測試；隔離真實模型驗收 |
| P3-1 | 顧客需求與提醒中心共用化（三模組）— 2026-12-05 已上線（#1692，正式 `2473c0d`） | 三模組提醒中心回歸；桌機／iPad |
| P3-2 | 日報、待辦摘要、HQ 門市 AI 成本 — 2026-12-05 開發完成待審查（`claude/ai-p3-2-shared-manager-report`） | 依模組資料的日報 fixture；HQ 三態 |
| P4 | 美業接入 P2／P3（P4-1 唯讀、P4-2 自主行動、P4-3 數位店長；盤查見第六節） | 美業 PG 測試、隔離真實模型驗收 |

每步獨立乾淨支線、獨立 PR，交易變更附真實 PostgreSQL `connection_limit=1` 回歸。銀百合（運動規則，請假／改期關閉）在 P2-2 完成後即可在隔離環境驗收；正式開通仍待店長啟用與使用者指示，30 天試用依使用者建議在 P1＋P2＋P3 完成後開始。

## 六、P4 美業盤查（2026-12-05，基準 main `8c5869a`）

美業與其他模組共用同一套 AI Core、知識來源、確認流程、顧客需求、真人協作、情境感知、等待、日報與 HQ 成本；只新增美業轉接器，資料庫與業務規則留在美業模組。

### 可重用（不重建）

| 需求 | 既有能力 |
|---|---|
| 服務、價格、時長、技師與可做項目 | `publicBeautyCatalog` 同款資料（`BeautyService`、`BeautyTechnician.serviceIds`）與 `settings()` 預約政策 |
| 會員可預約時段 | `beautySlotsForActor("member")`：會員前台同一份計算（技師班表、可做項目、資源容量、營業時間、提前／可預約天數、顧客重疊） |
| 方案剩餘與效期 | 會員前台方案快照同款查詢（`BeautyCard.memberIds`、保留中預約） |
| 既有預約 | `beautyPortalForActor` 同款條件（本人或同行主約人） |
| 預約、改期、取消（P4-2） | `reserveParty`、`transition`、改期核心；一律在 `beautyTransaction`（門市鎖）＋`command`（冪等）內 |
| LINE 身分 | 店家自有 OA 的登入 Provider：`resolveVerifiedLineCustomer`（與美業 LIFF 會員開通相同），再以 `resolveCentralMemberCustomerForStore` 確認同一位會員 |
| 日報與待辦（P4-3） | P3-2 `ReportModuleMetrics`、`daily-todo.ts`（美業計數已共用）、`getBeautyRevenueReport`（含作廢處理） |
| 顧客需求、提醒中心 | P3-1 已接入美業 |
| HQ 用量與成本 | P3-2 依門市 ID 彙總，自動涵蓋美業 |

### 真正缺少

1. AI 模組識別：`storeAiModuleOf` 對美業回傳 null，因此 LINE 閘門、試聊、設定頁全部不服務美業。
2. 美業 AI 工具：唯讀（P4-1）與預約異動（P4-2）轉接器。
3. 會員動作的身分來源：美業會員動作取自 `beautyMember()`（cookie 門市＋登入 session），AI 無法直接呼叫；須以已驗證 LINE 會員建立同等 `BeautyActor`，並先做同樣的門市、功能與帳號檢查。
4. 改期核心未匯出（P4-2 改為直接呼叫會員前台動作，無須抽出）。
5. 方案到期名單無現成查詢（P4-3 依美業顧客關懷「方案即將到期」同一規則計數）。
6. 美業設定中心沒有 AI 數位管家入口（沿用課程共用設定面板 `ai`）。

### 權限與資料風險

- 美業資料庫角色只限美業門市，**不是單店 RLS**；隔離靠應用層 storeId。AI 工具一律綁定伺服器解析的 storeId 與 customerId，模型參數不能選門市或顧客。
- 美業會員動作原本要求：模組開放、門市 ACTIVE／TRIAL、基本預約功能、會員專區功能、帳號 ACTIVE、本店會員連結；AI 建立身分時逐項比照，任何一項不成立就只提供一般諮詢。
- 共用 OA 不回覆（沿用既有只服務單店 OA 的規則）。
- 公開體驗時段需電話核對體驗資格，AI 不替未驗證顧客查詢時段；改提供官方入口。
- 開啟美業模組不會讓任何門市自動啟用 AI：仍需 HQ 開通 `ai_butler` 並由店家開啟。正式唯讀：目前唯一美業門市（舒生活）未開通 AI、未建立 AI 設定。
- `getBeautyHomeReceipts` 未排除作廢，日報營收改用 `getBeautyRevenueReport`。

### 進度

- P4-1 唯讀：已實作（`claude/ai-p4-1-beauty-readonly`），驗收紀錄見 `docs/brand-ai-p0-quality.md`。
- P4-2 自主行動：已實作（`claude/ai-p4-2-beauty-actions`，疊在 P4-1 之上），驗收紀錄見同一文件。改期核心不需抽出：美業會員動作 `beautyMember` 在已驗證通路範圍內改用該範圍的門市（與課程 P2-2 同一機制），會員前台三個動作原樣執行。
- P4-3 數位店長：已實作（`claude/ai-p4-3-beauty-manager-report`，疊在 P4-2 之上），驗收紀錄見同一文件。
