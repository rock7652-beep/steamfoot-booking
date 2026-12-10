<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# 開發約定

## 專案 Skills

以下是本 repo 的工作流程；本檔保留永久規則，`docs` 保留各領域規範與歷史證據，不將 Skill 當成另一份業務規則或額外授權。

- 接續既有開發／修復、盤點影響與交接：讀 [.agents/skills/steamfoot-task-handoff/SKILL.md](.agents/skills/steamfoot-task-handoff/SKILL.md)，先核對原作者、PR、最新決策與授權，避免重複工作。
- 設計、修改或驗收 UI／設定／清單／面板：讀 [.agents/skills/steamfoot-ui-review/SKILL.md](.agents/skills/steamfoot-ui-review/SKILL.md)，並遵循下方 Framework 與 RWD 要求。
- 準備交付、PR 驗收或發布：讀 [.agents/skills/steamfoot-release-check/SKILL.md](.agents/skills/steamfoot-release-check/SKILL.md)，分清測試、發布與正式驗收證據。

操作體驗也是驗收條件：功能完成、測試通過或部署成功，不等於資料完整正確且可操作。依 [十個操作情境](docs/operation-experience-scenarios.md) 與 UI Skill 選測；建置成本、預覽重用與交付溝通依 [建置溝通規則](.agents/skills/steamfoot-release-check/SKILL.md#建置溝通規則)。

日常開發由執行者主動選讀並套用相關規則，不要求使用者每次點名 Skill 或說齊技術名詞。使用者提出痛點與期待結果後，主動盤點影響、資料正確性、權限、必要測試、既有預覽及可能成本；先自行完成可取得資訊與已授權範圍內的必要查核。只有真正需要取捨、缺少必要資訊或超出授權時才詢問；不得因此擴大範圍或權限，未驗項目清楚標示。

僅載入本次相關 Skill。即使執行器未自動列出 repo Skills，也可由以上路徑讀取；不能據此宣稱使用者桌面已同步或安裝。
Skill 不增加 push、合併、部署、正式資料寫入或外發權限；既有通知停發不得自行恢復。涉及 Cloudflare 時按本次實際依賴核實必要性，不一律略過或一律阻擋；受阻只暫停依賴部分，且不得換路繞過權限拒絕。


## 蒸管家 AI 任務入口與授權

AI 任務開始時，依序讀取 [AI Product Mission](docs/steamfoot-ai-product-mission.md)、[AI Native Development Skill](.agents/skills/steamfoot-ai-native-development/SKILL.md)、[UI／Settings Framework（含第 40 節 RWD）](docs/STEAMFOOT_UI_Settings_Framework.md)、[HQ 三態](docs/hq-feature-three-state.md)，以及使命文件所指的最新 AI 專案進度。核對已確認決策、受評版本與目前阻擋後再動手。交付或交接時將進展更新到同一份進度文件。

已獲授權的範圍內，自主開發、測試、修正、重測及更新進度。須由本人處理的情況限於超出授權、重大產品決策、增加預算、高風險正式資料變更，或工具／平台強制安全核准。先完成範圍內可獨立執行的工作，再集中交代需處理的行動、原因與影響。安全或費控停止時保留證據，依既有對帳與核准流程接續。

永久規範只定義合作方式。每次正式環境、預算及外部操作仍依有效授權執行，並通過工具與平台要求的安全審查。不得移除、替代或繞過審查關卡。

### AI 是店長的代理人（2026-12-10 使用者正式校正）

- 原本店長執行的工作，符合條件後由 AI 自主代理；沿用既有 Framework、顧客資料、觸發條件與 LINE 管道，店長可手動也可交由 AI。AI 代理的用途不超出店長手動執行的同一用途。
- 不額外蒐集個資、不增加顧客及店長操作步驟、不新增授權管理架構、不重複建立既有功能；保留合法使用、拒收、安全及權限機制。細節見 [AI Product Mission](docs/steamfoot-ai-product-mission.md#ai-是店長的代理人2026-12-10-使用者正式校正)。

### AI 語言理解分工（2026-12-07 使用者核准）

- 智能做加法、操作做減法：顧客與回覆的語言由模型在既有工具呼叫內輸出結構化欄位；系統只驗證形狀並核對權威紀錄、權限與安全。不得新增解析自然語言的正規表示式判斷意圖、品項或完成狀態。細節見 [AI Core Framework](docs/ai-core-framework.md#智能做加法操作做減法m3-ai-native-減法2026-12-07)。

## 任務回覆原則

- 每次任務回覆（含進度更新與交付）的最後，只列最重要的一個下一步，寫明負責者與具體行動；不附加一串可選待辦。
- 已在授權內且助理能繼續執行的步驟，由助理承接，不丟回使用者，也不重問已確認的事項。僅在需要本人決策、補充必要資料或新授權時，清楚提出該項問題與影響範圍；不能因列為下一步就視為獲准。
- 已完成且沒有必要後續時，以「已完成，你目前不用操作。」收尾，不硬加工作、不捏造待辦；仍有等待或阻擋時如實說明，不假稱結案。

## 開發與發布框架

Development & Release Framework（2026-12-02 使用者確認）。目標：降低溝通成本、提高自主開發效率，同時維持正式站品質。沿用既有開發架構與 Skills，不另開重構專案。

1. **確認後自主完成**：產品需求與開發方向確認後，自主完成開發、測試、Codex 審查、問題修正與重新驗證，不逐步停下詢問。
2. **開工前核對**：核對其他進行中的 PR 與支線，避免重複開發；以獨立乾淨支線開發。
3. **依風險決定驗證範圍**：遵循既有必要 CI 與[發布檢查](.agents/skills/steamfoot-release-check/SKILL.md)，不擅自降低安全標準。交易、權限、資料隔離、成本與 AI 行為等變更做完整回歸與必要的隔離實測；純文件與低風險變更依影響面驗證，避免不必要的重複審查與建置。
4. **只回報結果，不回報過程**：一般 CI 執行中、通知、已知且已說明的外部檢查失敗等狀態不反覆回報；完成一個階段後統一回報。
5. **需要使用者介入的事項只有**：產品決策、真正阻礙、正式資料寫入、Migration、合併與部署授權，以及必要的人工驗收（例如正式 LINE 真機）。其餘在既有授權內自行處理。
6. **回報格式**：進度回報統一使用以下五段，沒有內容的段落寫「無」：
   - 已完成
   - 尚未完成
   - 卡住的事項
   - 需要你做的事
   - 下一步（依[任務回覆原則](#任務回覆原則)只列最重要的一項，寫明負責者）

相關功能 PR 依 [Automated QA Framework](steamfoot-acceptance-framework-mvp/README.md) 選案，預設拋棄式隔離環境；附同來源的四態報告與必要角色／帳務／UI／HQ／RWD、Hosted及真機未驗範圍。CI通過不代表release證據通過；不新增正式登入捷徑、測試交易／通知或管理者帳號設定。
受保護Git／GitHub CLI輸出經 `scripts/qa/shared-acceptance/safe-cli.mjs` 遮蔽；403不換路重試，僅分享PR／Actions原始入口。

### 正式發布流程（2026-12-05 使用者確認）

- `vercel.json` 的 `git.deploymentEnabled.main=false` 是正式發布控管（自 #1346 起），**合併 main 不會、也不應自動部署**；合併後沒有 Production 部署屬預期，不得當成異常排查，也不得改 `vercel.json` 或既有部署隔離測試（斷言 `main === false`）來恢復自動部署。
- 正式上線順序：取得合併授權 → 完整 CI 通過後合併 → 回報 main 最新 commit SHA → 取得部署授權者以 Vercel 對該 SHA 手動建立 Production 部署並 Promote → 核對部署 READY、正式網域指向該 SHA → 才執行相依的正式資料修復與正式驗證。
- 多個 PR 一起上線時，只部署包含全部變更的最新 main SHA，不重複部署。純文件合併不需部署。
- Claude Code、Codex、GPT 均遵循；變更此流程須使用者明確授權並另開 PR。

## 日期與時區

- 全系統統一 UTC+8 (Asia/Taipei)，規則文件：`docs/date-time-rules.md`
- 所有「今天」「本月」判斷必須使用 `src/lib/date-utils.ts` 的共用函式
- **禁止** `new Date().toISOString().slice(0, 10)` 用於判斷營業日
- **禁止** 各檔案自行宣告 `TZ_OFFSET` 或手算時區偏移
- 正確用法：`toLocalDateStr()`、`toLocalMonthStr()`、`todayRange()`、`monthRange()`、`dayRange()`
- 唯一例外：DB 日期欄位（bookingDate、entryDate、birthday）讀出後 `.toISOString().slice(0, 10)` 是安全的

## 權限檢查

- 每個 dashboard 頁面（含 new/edit 子頁）必須在頁面頂部做 `checkPermission()` UI 檢查
- Staff 相關頁面必須檢查 `staff.view`；管理操作須檢查 `staff.manage` 與 Owner / Manager / Staff 階層，不能只以 OWNER 角色判斷
- Server action 必須用 `requirePermission()` 做後端檢查（不可只靠 UI）
- 權限矩陣文件：`docs/role-permission-matrix.md`


## 資料庫交易與連線池

- 正式環境各 Prisma client 的連線池只有 1 條（`connection_limit=1`）。`prisma.$transaction`／`coursePrisma.$transaction`／`beautyTransaction` 內 **MUST** 只用該交易的 `tx` 讀寫；**禁止**在交易內呼叫同一 client 的外部實例（例如 `prisma.storeFeatureEntitlement.findFirst()`），或呼叫內部會使用外部 client 的 helper，否則會等待交易自己占用的連線直到 pool timeout（2026-12-03 方案提醒儲存 DB_CONNECTION）。
- 權限、模組資格等前置檢查放在交易前；需在鎖內一致讀取的資料改傳 `tx`。另一個 client 在交易內寫入時，先確認不會等待本交易持有的鎖。
- 不以加大 timeout 或連線數處理此類錯誤。交易流程變更須有真實 PostgreSQL、`connection_limit=1` 的回歸測試（例：`src/__tests__/course-plan-reminder-pool.pg.test.ts`），保留不得移除。

## 蒸管家 UI／Settings Framework

凡涉及以下工作，開始前必須先閱讀 `docs/STEAMFOOT_UI_Settings_Framework.md`，並以該文件作為設計、開發與驗收基準：

- UI／UX 調整
- 設定介面
- 新增功能或既有功能優化
- 跨模組共用元件
- Settings Center / Settings Panel / Reminder Center
- 桌機／iPad 後台介面
- 清單、提醒、方案管理與操作流程

執行原則：

1. 優先使用既有共用骨架與元件，不為單一模組複製一套。
2. 共用的是操作與呈現，不硬統一各模組業務規則。
3. 密度不得靠縮小字體取得；狀態先顯示，需要修改才展開。
4. UI 相關變更必須完成 Preview，並檢查桌機與 iPad。
5. 未取得使用者明確授權，不得合併正式站。

## 運動模組正式介面（2026-10-25）

- 使用者已決定：所有已開通 `business.fitness` 的正式課程店家及未來新店，一律使用原生新版，不再逐店加入部署白名單，也不得因舊 rollout 環境變數缺漏退回舊表單。
- 依店家實際模組資格判斷，保留音樂／其他模組隔離、操作權限及資料庫 readiness；未開通或查詢失敗應明示阻擋，不顯示舊版。
- 關閉開放選課／指定學員後，新增排課須依最新設定顯示可用模式及欄位；保留其他輸入，後端仍檢查當下設定。

## 全站顧客預約 LINE 驗證（2026-10-26）

- 使用者已決定：蒸足、美業、音樂、運動及未來模組優先提供「先驗證 LINE 身分，再預約並連結本店通知」的共用流程；既有會員沿用，不要求到聊天重複輸入電話。
- 共用身分入口與引導，保留各模組的預約、訪客資格、首次登記與會員權益規則。電話、加入好友或前端傳入 userId 均不是接管既有會員的身分證據；既有衝突維持門市核對。
- 後端核對店家、Login audience／Provider、Messaging 通道及不透明預約憑證；共用 OA 必須保留明確門市選擇，不猜第一家店。
- 每個實體 OA 首次設定完成後共用各表單入口。未設定店家保留未開通，不得借其他店／中央帳號補位或顯示已完成。
- 連結成功只依後端確認結果顯示，不代表已加入好友或通知已送達。預約已完成但連結暫時失敗時，保留預約並只重試原請求的連結，不建立第二筆預約。

## 全站 RWD 預設要求


- 官網、HQ、所有模組後台、顧客／工作前台與 LINE LIFF 的新增或修改 UI，MUST 依 Framework 第 40 節納入 RWD；不需要使用者再次提出。
- 共用元件按自身可用寬度排列，保留桌機密度、字級、觸控操作及編輯狀態；表格只在區塊內捲動。
- UI PR 必須列明受影響入口、驗收尺寸、結果與限制；官網／前台驗手機，後台驗桌機與 iPad，共用元件驗窄容器。靜態 fixture 或登入受阻不得寫成完整業務驗收。

## 全站視窗資料載入

- 右滑／彈窗新增或修改時遵守 Framework 第 41 節與 `docs/panel-loading-inventory.md`。
- client 資料讀取共用 panel reader／client read cache；已由 props 提供的資料直接顯示，設定面板沿用路由預讀。
- 現金、額度、名額及修訂資料維持權威查詢；快取與 stale 摘要不可取代後端授權或交易檢查。

## 操作指南維護範圍（2026-10-09）

- 使用者已決定：操作指南只維護店家與總部後台。僅新增、更新、優化後台操作文章、搜尋詞及必要截圖。
- 會員專區與「我的工作」不提供操作指南；不得重建入口或新增／修訂前台教學。前台若難懂，應簡化介面與功能設定。
- 既有課程前台 CP 系列文章及盤點歷史僅作封存，不計入現行待驗收／缺漏題數，也不得標記為已驗收。
- 後台文章可說明設定對顧客／教師的影響，仍須從後台管理者的任務撰寫，不新增前台逐步教學。

## 全站明日提醒時間備註（2026-10-26）

- 使用者確認：顧客明日預約提醒為前一天台灣時間 18:00；教師／教練／技師明日班表摘要為前一天 21:00。異動通知另依事件處理，不套用摘要時間。
- 各模組提醒管理共用時間備註；時間規則不代表該模組已完成發送功能或排程，不得將尚未開放項目標成已啟用。
