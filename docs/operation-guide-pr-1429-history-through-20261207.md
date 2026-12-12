# PR #1429 歷史說明封存至 2026-12-07

原 PR 說明的歷史快照；不取代最新盤點 state、現行後台指南或本版驗收結果。保留原版本、來源與未驗限制，避免 PR 長度上限造成歷史遺失。

## 2026-12-07 後台指南盤點（最新）

<!-- operation-guide-last-checked-main: 8828f80863634a244b631d89ae3c61cae3d88aab -->

- **自動盤點完成**：main `c05c0a70c820ea716d3f88e75c6ec67f13bbdb41` → `8828f80863634a244b631d89ae3c61cae3d88aab`，12筆／54檔。新增0／更新5題：AI-STORE01、AI-STORE02、RPT01、REQ01、LN01。現行239題15類，164題文章差異待驗不變；原93題指南證據保留／71題無逐題登入證據，清題0、新截圖0。前台／我的工作／SPA不列待辦。
- K1～K4核對公開取消規則、按需課程總覽／期限與查詢權限、單次及體驗學費、教室／租借只報價轉達、候補預設與個別差異、目前產業已發布約定與本店地圖購買入口；不揭露教師成本或聊天匯款帳號。K5補原知識列儲存後的價格矛盾提示（不阻擋不改價）、商機沿其他需求、日報知識不足／後台已有／權限限制及推理工具異常的原入口處理。#1704只核對分類migration，不執行；#1707三店指定舊綁定是另案限定資料修正，不變成全站免核對。GEO與成熟度研究不重建前台指南，未合併M3 #1709不當現行。
- coverage／content-review／state已記本次commit，封存20261206、逐題對照20261207；AI進度僅補指南同步，不接管其他任務。53檔243項指南測試、5檔ESLint、完整tsc與本次相對main的whitespace／來源核對通過；初次tsc本機2GB heap不足，重生過期本機Prisma client後以8GB重驗成功，沒有DB操作。main本身#1699空白行尾保留，不額外改別案。
- 草稿head `350070fa98ec0de54ca3a8485ec938b1031b6410`，tree `0b4045bc027d23de4a8a507bf4ce731b5aa0a899`，與本機完全一致。CLI無憑證，改既有GitHub連線快轉原分支，未force、未另開PR。只一次必要自動Preview，不手動重建、不改預算或部署保護，不合併／Production／Promote。模型品質工作流跳過，未呼叫模型、發LINE或日報、儲存設定、建立顧客或修改交易與規則。

### 預覽與實際驗收結果

- 最終Preview **READY**：[後台登入入口](https://steamfoot-booking-c0tbpm7l1-rock7652-2111s-projects.vercel.app/hq/login)，部署 `dpl_56xHtNwmvC84LnFLmZTcfBvTge85`、來源 `350070fa98ec0de54ca3a8485ec938b1031b6410`，target非Production。build guard `isolated_database=true notifications_blocked=true migrations_skipped=true`；Build Completed [5m]，封裝 `runtimeDependenciesPreserved=true`、keptBytes=146948855。
- [本版CI](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/47720739595)：Typecheck、Changed-file ESLint、Targeted tests、store-ai-work-postgres成功；記錄時Full Vitest baseline仍執行中，未宣稱完整CI通過。昨日7a1版完整CI已成功，不能替代本版結果。
- **實際操作驗收受阻**：連線Browser缺originating context；可用cloud瀏覽器實際開啟本次 /hq/login，導到正常「Log in to Vercel」SSO頁，未進蒸管家後台。未詢問密碼、互動登入、公開分享或改保護；別支線登入不當本版證據。尚未做本次5題桌機／iPad搜尋全文返回與提示畫面，新增截圖0；READY及單元測試不等實操通過。
- 可讀程式及指南盤點已完成，缺本次Preview可用的既有Vercel與隔離後台登入session，目前無需產品決策。沒有顧客／設定／需求／交易寫入、模型呼叫、實際通知、migration或其他任務排程變動。保留164題差異與原93題驗收證據，不重新要求全部功能交易驗收。

下一步：由助理在本次Preview取得可用登入工作階段後，唯讀驗收5題差異並補證據；維持草稿，不自動合併。

---

## 2026-12-06 後台指南盤點（歷史保留）

<!-- operation-guide-last-checked-main: c05c0a70c820ea716d3f88e75c6ec67f13bbdb41 -->

- **自動盤點完成**：從原PR12/5零改文checkpoint `5bbd646f3dcafd47694161c8a1f3f3dd2f320abc` → main `c05c0a70c820ea716d3f88e75c6ec67f13bbdb41`，14筆146檔；不重算#1684，整合時納入其既有變更。
- 新增0／更新12題：C07、F01、F04、C123、LN01、DM01、AI-HQ01、AI-STORE01、AI-STORE02、REQ01、MEM01、RPT01。239題15類，164題文章差異待驗不變，原93題指南證據保留／71題無逐題登入證據；清題0、新截圖0。前台／我的工作／SPA僅封存，不等於164項功能未驗。
- 課程及美業日報／待辦共用、各模組收入出席到期口徑與缺統計略過；美業4查詢及新增／改期／取消沿會員既有服務與自助規則，不自動開通正式店。美業提醒中心接需求與權限。HQ原技術明細列門市模型、快取讀寫、費用上限／80%提示，不新增設定或商業配額。
- 真人接手與交還AI是既有店長LINE通知操作，不新增後台頂欄；處理中／其他暫停條件仍獨立核對。引用、未回答、真人期間來訊只作有界線索，OA人工內容不可見，圖片額度0不讀不存，轉達宣稱需實際結果。Provider切換可證明原會員才自動銜接，登入待核對獨立分類、不計AI需求、去重通知及成功自動結案。
- 本機53檔243項指南測試、完整tsc、10檔ESLint、whitespace及12題來源／計數核對通過。state、coverage、content-review及逐題對照20261206更新，封存20261205；綠金唯一頂欄保留。沒有業務資料、模型、LINE、migration、QA恢復或其他任務排程操作。
- 舊Preview缺新main與文章，同分支沿既有授權自動建一次必要版，可能用CI／Vercel額度，無用量費率不能估價；雙DB隔離、通知封鎖、migration前退出與runtime封裝保留，不手動重建／改保護／預算。新AGENTS正式發布流程已核對：main刻意不自動部署；本任務不合併、Production、Promote或正式資料修復。
- #1698在首版建置後合併，已補MEM01與AI-STORE01：只保存同意的稱呼／溝通方式，常約時段與人數由本人預約紀錄即時歸納，不作本次預約授權。補齊後53檔243項、受影響ESLint與完整tsc重驗通過。首版 `4731fb448670b9a1cc1cc8a5d0f01dba33d7f31c` 缺此差異，需最終內容一次必要自動Preview，不手動重建同SHA；未刪改任何正式記憶或預約。
- 草稿head `7a1d10a9b9705795d71b575d0e3eb77053796414`，tree `22372c66ec744f7c0f3e805dd0856b97c84f6b89`；本版CI、精確Preview與登入結果待完成後只補本PR，不推結果commit。**實際操作驗收尚未完成，維持草稿不自動合併。**

下一步由助理核對本版預覽隔離與唯讀登入驗收。

---

### 本次交付與驗收結果（2026-12-06）

- **自動盤點完成**，上述 main checkpoint 已寫入盤點 state／兩份 coverage 與 content-review 文件；已同步同一草稿 #1429，沒有另開指南 PR。
- 最終 Preview： [後台登入入口](https://steamfoot-booking-9i7ayk5wv-rock7652-2111s-projects.vercel.app/hq/login)，部署 `dpl_6YYb57DfmknGdc13LrRokorxNTNw` **READY**，來源確為 `7a1d10a9b9705795d71b575d0e3eb77053796414`；是 Preview，target 非 Production。建置確認 `isolated_database=true notifications_blocked=true migrations_skipped=true`；最終封裝 `runtimeDependenciesPreserved=true`、`keptBytes=146878738`，Build Completed。首版 4731 與最終版 7a1 各為必要內容版本的自動建置，沒有重建相同 SHA。
- [最終 CI](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/47586606491)：Typecheck、Changed-file ESLint、Targeted tests、store-ai-work-postgres 均成功；記錄時 Full Vitest baseline 仍執行中，沒有宣稱完整 CI 通過。模型品質／release eval 依工作流跳過，未自行呼叫模型。另本機指南 53 檔 243 項、tsc 與 lint 已通過，不重複加總測試。
- **實際操作驗收受阻**：已實際開啟上述最終 Preview 的 /hq/login，瀏覽器被導向正常的 **Log in to Vercel** SSO 登入頁，未進入蒸管家後台。這不是已登入驗收、也不是已確認的機器人封鎖；READY／建置 guard／測試不替代實操。保留頁面供後續接續，未索取密碼、啟動互動登入或更動保護。另一支線已有的登入頁不當成本草稿證據。
- 本次新增 **0**／更新 **12**／清除待驗 **0**／新增截圖 **0**；現行後台 **239 題／15 類**。累積 **164 題文章差異待驗**維持不變，其中原 **93 題**既有指南驗收證據保留，**71 題**尚無逐題登入證據；不把舊驗收重設、不把文章差異說成 164 個新功能未驗。前台／我的工作／SPA 歷史不列入現行待辦。
- 目前不用做產品決策；相依缺項是本次受保護 Preview 可用的既有 Vercel 與隔離測試後台登入 session。沒有正式資料／通知／預約／共卡／扣點／收款規則操作，沒有合併、Production、Promote 或變動其他任務／排程。可讀取的程式及文件盤點已完成，登入後 12 題差異的桌機／iPad 操作與必要截圖仍未完成。

下一步：由助理在本草稿 Preview 取得可用登入 session 後，唯讀驗收本次 12 題差異並補證據。

---

## 2026-12-05 後台指南盤點（最新）

自動盤點完成：main `20ea2057414fabc548629c09bc8b2d5374dbfa9f` → `4b6a65fb51949226f4ebc4a642a59f1f50469e9b`，9筆／144檔；草稿head `32831dcd734b0924ce7ae9a2d62bc76f458bf3cb`，tree `668316a8964cfc0e50edc6035722755a8c200144`。

- 新增0／更新9題：F01、C109、C172、LN01、DM01、AI-STORE01、AI-STORE02、REQ01、RPT01。239題／15類、164題文章差異待驗不變，清題0；原93題指南證據保留／71題無逐題登入證據，不把文章差異當功能未驗。前台／我的工作／SPA僅封存。
- 課程AI已由唯讀進入新增／改期／請假取消，沿原服務、自助開關、截止、方案與音樂團體扣堂，後果變動重做確認；蒸足12小時規則共用不改。通知綁定PHONE／CHAT／未知來源不單獨作登入／AI本人證據；後台登入核對沿原需求與顧客詳情，處理中依既有接手設定暫停AI。
- 日報補營業狀態／報表口徑、失敗不填0、同事件去重、未安排與已預約分列、健康摘要與金額遮罩；LINE固定按鈕不轉達、公開問題優先自主解決、完成與等待要證據。舊體驗改派按同項目啟用方案的現行授課資格，不放寬明確約定。未合併#1684／1685／1675不列現行入口，LINE外公開體驗不重寫退役前台指南。
- 本機53檔243項指南測試、完整tsc、9檔差異ESLint、whitespace及9題來源／計數／待驗歸屬核對通過。綠金與唯一頂欄保留，新截圖0；state記main、封存20261204與逐題對照20261205。未重做交易、模型、LINE、資料清理或QA恢復。
- 沿原授權分支自動建立一次必要Preview；舊版不含新main與9題，可能用CI／Vercel額度，缺費率用量不能估價；保留雙DB隔離、通知封鎖、migration前退出及runtime封裝，不手動重建、不改保護／預算或其他任務。Cloudflare不是此預覽必要依賴。新身分來源migration只來源整合，不執行。
- 實際操作驗收尚未完成；精確Preview、CI及登入結果待完成後只補本PR，不另推結果commit；維持draft、不合併正式站。

下一步由助理核對精確Preview與9題差異的唯讀登入驗收。

---

### 本版交付結果（2026-12-05）

<!-- operation-guide-last-checked-main: 5bbd646f3dcafd47694161c8a1f3f3dd2f320abc -->

- **自動盤點完成**。本次最終已核對main `5bbd646f3dcafd47694161c8a1f3f3dd2f320abc`（共10筆／145個不重複異動檔案）。草稿整合至`4b6a65fb51949226f4ebc4a642a59f1f50469e9b`的9筆144檔；預覽開始後#1684追加合併，已逐檔核對7檔差異：結果不明改說無法確認、先查紀錄再重試，與本版AI-STORE01／02已寫內容一致，追加新增0／改文0，不為無文章差異另推commit或重建。前文#1684未合併為本版凍結時狀態，本節取代該狀態；#1685／1675未列現行能力。
- 新增0／更新9題（F01、C109、C172、LN01、DM01、AI-STORE01、AI-STORE02、REQ01、RPT01）；239題／15類，164題文章差異待驗不變，清題0、新截圖0。原93題指南證據保留／71題未找到逐題登入證據，不等於164項功能未驗。前台／我的工作／SPA不列待辦。repo state為整合基準4b6a65fb，本節記錄追加零改文checkpoint5bbd646f，下輪從後者比對避免重複。
- 精確head `32831dcd734b0924ce7ae9a2d62bc76f458bf3cb`，tree `668316a8964cfc0e50edc6035722755a8c200144`，遠端與本機相等、工作區乾淨。Preview `dpl_9FKtKdCrbrA1nMHZnuZe1cQVymPw` **READY**、target=null、meta.githubCommitSha吻合：[本版測試入口（需既有Vercel權限及隔離登入）](https://steamfoot-booking-fr65418wk-rock7652-2111s-projects.vercel.app/hq/login)。此應用預覽含9題最新版，不含之後#1684的工具錯誤文案修正；不把它用作#1684功能驗收。
- 建置確認 `isolated_database=true notifications_blocked=true migrations_skipped=true`，封裝 `runtimeDependenciesPreserved=true`，keptBytes146703471。只建本版一次，未手動重建、放寬保護、增預算、改其他分支／排程、執行migration／SQL／seed、模型、LINE或正式資料操作。
- 本機53檔243項指南測試、完整tsc（生成三套client後）、9檔差異ESLint、whitespace及9題來源／題數／待驗歸屬核對通過。[CI 47452338478](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/47452338478)：Typecheck、Changed-file ESLint、Targeted tests、store-ai-work-postgres成功；Full Vitest baseline截至交付仍in_progress，未宣稱全量通過。AI品質／release模型工作流skipped，沒有派發付費模型驗收。
- **實際操作驗收受阻**：連接瀏覽器缺originating context；備用瀏覽器原有其他支線後台，未操作或當成本版證據。本版READY後新開精確/hq/login仍導向「Log in to Vercel」，沒有到蒸管家登入或已登入指南；一般SSO前置，不是證實bot封鎖。未輸入憑證、請求接管、建立帳號、恢復QA、公開分享或修改保護，已保留本版待驗分頁。沒有用HTTP200、READY、單元／PG、原功能真模型或合成多尺寸代替登入驗收。
- 本批9題搜尋／全文／返回、角色、1366／寬螢幕／1024×768／768×1024／窄容器仍未實測，不清題。登入核對、需求接手、預約、扣堂、通知或AI設定皆未實際修改；綠金與唯一頂欄保留。PR維持草稿、未合併正式站。
- 需要確認事項：無新增產品決策；仍缺本版既有正常Vercel存取與可確認隔離的已登入工作階段。結果只更新本PR，不推結果commit。

下一步由助理在本版隔離登入可用後，唯讀核對9題指南差異並接續完整CI結果。

---

## 2026-12-04 後台指南盤點（最新）

main `79707841` → `20ea2057`，7筆／118檔（#1667～1673）；本草稿 head `0df3bc11aaffd2da9399fa37a7545c23a0bcd912`。

- 新增0、更新14題（A17、F01、F04、N01、N02、C120、C123、C170、DM01、AI-STORE01、AI-STORE02、REQ01、RPT01、BEAUTY14），239題／15類；164題文章差異待驗，增加2、清題0。原93題指南驗收證據保留；71題未找到逐題登入證據，不等於功能未驗。前台／我的工作／SPA不列待辦。
- 按實際程式更新：需求置頂待處理先於處理中、組內近期在上；已處理／無需處理與復原、系統證據建議結案；日報成功帶待辦才免重複；舊規則式名稱改LINE自動回覆；課程AI P1只查詢，蒸足預設工作權限與既有總開關分開；方案提醒儲存失敗草稿與iPhone限制。
- 本機最終指南53檔／243測試通過、完整tsc通過、變動指南／測試12檔ESLint及whitespace通過；未重做交易、PG資料操作、模型或通知。main原功能證據保留各自範圍，不當本版指南登入驗收。
- state記錄完整main SHA，封存20261203與逐題對照20261204。綠金／唯一頂欄保留；新截圖0。
- 一次必要自動Preview供本版驗收，舊版不可代驗；可能使用既有CI／Vercel額度，缺用量費率不能估價，不手動重建或改保護／預算。CI、精確Preview、登入實測結果待完成後只補本PR，不另推結果commit。
- **自動盤點完成；實際操作驗收尚未完成；維持草稿，不自動合併正式站。**

### 本版交付結果（2026-12-04）

- **自動盤點完成**。終核main仍為`20ea2057414fabc548629c09bc8b2d5374dbfa9f`；本版head `0df3bc11aaffd2da9399fa37a7545c23a0bcd912`、tree `7c539b643fdd95486542356b3ee375d176caf81e`，本機與遠端一致且工作區乾淨。新增0／更新14題，239題／15類；累積164題文章差異待驗、清題0，原93題指南驗收證據保留／71題未找到逐題登入證據，不等於164項功能未驗。新截圖0，前台／我的工作／SPA不列待辦。
- Preview **READY**，deployment `dpl_6tiCqsUjRrXN7FELbK3BzoW59X8C`、target=null，來源SHA與head精確吻合：[本版測試入口（需既有Vercel權限及隔離登入）](https://steamfoot-booking-6il2wq042-rock7652-2111s-projects.vercel.app/hq/login)。這是本版唯一必要自動建置，未手動重建或正式發布。
- Build guard `isolated_database=true notifications_blocked=true migrations_skipped=true`；封裝 `runtimeDependenciesPreserved=true`，keptBytes146569551。保留runtime、原Git與公開圖片，建置專用備份未改正式環境。未執行migration、seed、模型、LINE或其他任務／排程。
- 最終本機指南53檔243項、完整Typecheck、12檔指南／測試ESLint、whitespace通過。[本版CI 47235224366](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/47235224366)：Typecheck、Changed-file ESLint、Targeted tests、store-ai-work-postgres成功；Full Vitest baseline截至本次回報仍執行中，未宣稱全量通過。音樂47235224357／運動共卡47235224327／混合47235224454隔離工作流成功；AI模型工作流skipped，未手動派發。
- **實際操作驗收受阻**：連接瀏覽器缺originating context；備用瀏覽器有另一支線的既有後台分頁，未操作或借作本版證據。本版精確入口在READY後重新正常導覽仍轉至「Log in to Vercel」，未進入蒸管家後台登入或指南。這是SSO存取前置，不是已證實bot封鎖；未輸入憑證、請求接管、建立帳號、恢復QA、開公開分享或修改保護，不繞過登入。已保留本版待驗分頁。
- 本批14題搜尋、全文、返回、角色與1366／寬螢幕／1024×768／768×1024／窄容器的登入操作未驗；iPhone真機未驗，不以Chromium、原功能PG／合成RWD、程式、測試或HTTP200替代。不重做原交易或清除已保留驗收，沒有新增正式顧客、寫需求結案／設定、發實際通知或改預約／共卡／扣點／收款規則。
- PR維持draft、未合併正式站。無新增產品決策需確認；缺本版既有正常Vercel存取與已登入、可確認隔離的工作階段。此結果僅更新PR，不推結果commit或另觸發建置。

下一步由助理在本版隔離登入可用後，唯讀驗收14題文章差異並核對完整CI結果。

---

## 2026-12-03 後台增量盤點

自動盤點完成：main 3902f85b→79707841d69b832da8284d8fb641646545ee19e3，28筆／205檔；draft head cf7107a905380f7eb79093ff4d60097e1e4ab71a，tree 142a18280c00391a1045d48931bb4ae2b427c73b。新增4題 HIST01／MEM01／RPT01／BEAUTY14；更新17題 BEAUTY03／MONTH01／F01／F03／F04／C106／C120／C123／C157／C169／C172／C176／FIN01／DM01／AI-STORE01／AI-STORE02／TRIAL-FEE01。239題／15類；157→162文章差異待驗，增加5（4新文及C120）、清題0；原93題證據保留、69題無逐題登入證據，不是162項功能未驗。前台及SPA封存不列待辦。

- 最新#1666日報由開啟者授權收件人，取消本人確認碼／確認帳號，預設關閉、獨立每日待辦、內容按當下權限。記憶只維護後台查閱／刪除；不代顧客同意。
- #1665方案提醒管理全店預設＋個別例外、全範圍批次、堂點次分組、天數標籤與草稿保留；蒸足不擴成逐方案。固定通知移除預覽，舊工具由HQ維護；保留草稿核准恢復時間及未讀生命週期差異，不回退既有修訂。
- #1664一般調薪／費率／體驗基準只從台灣今天起適用，過去保留；歷史錯誤另從原授課人員選單指定範圍、先看影響再確認。保留原付款、已確認月結追加更正版。原實收錯誤從原交易更正，不覆蓋獨立學費約定。原隔離交易／月結及審查證據保留，不重做正式帳務。
- AI圖文選單共存、圖片不保存、部分結果依工具事實、人機接續與動態預算只補後台必要影響，不新建模型配額或前台教學。兩份migration只來源整合，不執行。#1649未開通模組略過不再中斷整批，未重跑正式提醒。
- 本機53檔243項指南測試、完整Typecheck（產生三套client後）、ESLint、whitespace通過；4新題搜尋與角色權限檢查通過。沒有呼叫模型、LINE、migration、seed或寫業務資料。
- 原CI46776700350已全成功，只屬上版。本版CI／精確Preview／登入結果待完成後只補本節，不推結果commit或手動重建。沿既有授權必要自動Preview可能用CI／Vercel額度，缺費率用量不能估價；雙DB隔離、通知封鎖、migration前退出、runtime封裝保留，不改其他排程／保護／預算。Cloudflare非本預覽必要依賴。
- 依Framework6.4.1／6.5／18／40／41選情境02／05／06／08／09／10唯讀驗搜尋、全文、返回、角色及1366桌機／寬螢幕／1024×768與768×1024iPad／窄容器；03／04不儲存設定或帳務、01／07無效能宣稱。原功能與合成多尺寸證據不當本版登入驗收，新截圖0。

下一步由助理確認本版CI及Preview並唯讀核對登入狀態；保持draft、不合併正式站。

### 本版交付結果（2026-12-03）

- **自動盤點完成**；終核main仍為79707841d69b832da8284d8fb641646545ee19e3。最終PR head c816e97b0007cf349d322b49d1cfdfa32a7bc857，tree 32ba8a6ca74d73cc9eec42fcbd56f7d05c3e0ee5。
- C120曾在#1250由使用者確認驗收，已補回原證據；本輪只新增其文章差異待驗。正確統計：239題／15類，新增4、更新17，162文章差異待驗，93原指南證據保留、69無逐題登入證據、清題0，不把文章差異等同功能未驗。
- 執行程式與文章Preview來源cf7107a905380f7eb79093ff4d60097e1e4ab71a，deployment dpl_DtiSN7sFWtEtGJfNmzuJMDsYT5PY **READY**，target=null。https://steamfoot-booking-n376rj8vt-rock7652-2111s-projects.vercel.app/hq/login 。最終head只補6份盤點文件／對帳測試，與Preview的src/lib文章及app/components/scripts/prisma/package完全相同，重用此應用預覽；自動產生的純紀錄重複建置dpl_BaoZqmXgLPRPNcYpssYTGJjjJkqY已取消（CANCELED），未改保護／預算／部署設定，沒有取消其他任務。
- Build guard: isolated_database=true notifications_blocked=true migrations_skipped=true；runtimeDependenciesPreserved=true，keptBytes146484278。本次沒有執行migration、SQL、seed、通知或模型。工作區已同步且乾淨。
- 本機53檔243項指南測試、完整Typecheck、ESLint、whitespace及4新題搜尋／權限通過；紀錄修正後audit-state兩項重跑通過。最終CI [47001157915](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/47001157915)截至回報仍in_progress，未稱全量通過；AI模型工作流skipped。上版完整CI46776700350成功仍只屬上版。
- **實際操作驗收受阻**：連接瀏覽器缺originating context；備用瀏覽器可見其他支線登入頁，未操作該分頁。本版精確Preview新開後導向Vercel登入保護頁，尚未進入系統後台登入，更沒有已登入指南驗收。正常SSO保護不是bot判定。未重試迴圈、送憑證、要求登入／接管、開公開分享、建立帳號、恢復QA或更改保護；可用瀏覽器API未提供origin-scoped header能力，不以HTTP200代驗。Preview網址需既有Vercel權限及隔離登入，不能宣稱目前已驗證可登入後台。
- 新截圖0；文章搜尋全文返回、角色與1366／寬螢幕／1024×768／768×1024／窄容器差異未驗。原功能交易／模型／合成多尺寸證據保留，不重做歷史業務，不修改正式顧客、提醒、AI偏好、日報授權、費率、交易或其他排程。不自動合併正式站。
- 需要確認事項：無新增產品決策；仍缺本版受保護預覽的既有可用存取及隔離登入工作階段。

下一步由助理在本版隔離登入可用後，唯讀驗收21題指南差異並核對最終CI，不重做交易或通知。

---

## 2026-12-02 後台增量盤點

- 自動盤點完成：main `bca842abe92ee4bc5db2db7331c9c2813594b82e` → `3902f85b1075d95cfdfda59604db09b2f96b746e`，10 commits／83 files；受評 draft `4f6b5b6317ea237b19fe3efc4d5c30fcf1b9f7f6`，tree `1285549ffdd3f1f862f2cb415fe84712bf58cd5c`。同一草稿，未合併正式站。
- 新增1題REQ01（顧客需求處理與結案）；更新8題A15／A17／IMG01／AI-STORE01／DM01／F01／F04／TRIAL-FEE01。235題／15類；156→157題文章差異待驗，清題0；92題原指南證據保留／65題未找到逐題登入證據，不等於157項功能未驗。逐題映射與歷史snapshot已更新。
- 需求處理狀態獨立於已讀；未完成留最新、完成後歷史10天。公告辨識與停止引用不等於改公告或正式價格。已收款同行補綁保留原款項與稽核。課程儲存基準重算未確認月結適用課次（含歷史），美業仍只套新增；不擴張至已確認月結。F01衝突保留原核准恢復與已讀規則並補第10個示範；A17保留原一般訊息規則再加需求例外。
- #1640教師本人薪酬屬退役前台指南，不列教學待辦；AI Core內部容量／動態工具無新後台開關，不虛構設定或商業配額。原功能／實模型／隔離PG證據保留，不因main合併就清指南待驗。
- 本機56檔272項通過（重跑整組時PGlite單項初始化逾時，拆帳獨立8項重跑通過，未放寬timeout）；三套Prisma client產生後完整tsc通過，ESLint及whitespace通過；9題搜尋、REQ01三組權限／模組檢查通過。沒有執行migration、SQL、seed、模型或LINE。
- 實際操作驗收：等待本版Preview正常存取／隔離登入核對，不將READY、單元測試或HTTP200當成操作通過。Browser連接缺originating context；備用瀏覽器無既有登入分頁。尚未請求登入、建立帳號或修改資料。新截圖0。
- 桌機1366／寬螢幕、iPad1024×768／768×1024與窄容器、角色、搜尋全文返回的本版指南差異仍待登入唯讀驗收；只核對差異，不重做歷史交易／通知／模型。雙DB隔離、通知封鎖、migration前退出及runtime封裝沿原分支；不改其他任務或排程。
- 舊Preview缺新main與9題內容，沿既有授權由同分支自動建置一次必要Preview；可能用既有CI／Vercel額度，缺費率用量不能估價；不手動重建、不改保護預算。最終CI／Preview／登入結果只補本節，不再推結果commit。
- 上輪CI 46543088513已確認Typecheck／Targeted／ESLint／Full Vitest／store-ai-work-postgres全成功，只屬上版；本版結果另核對。

### 本版交付結果（2026-12-02）

- **自動盤點完成**。精確head `4f6b5b6317ea237b19fe3efc4d5c30fcf1b9f7f6`；main終核仍為 `3902f85b1075d95cfdfda59604db09b2f96b746e`，未漏報後續提交。
- Preview **READY**：https://steamfoot-booking-dxdpn1w8z-rock7652-2111s-projects.vercel.app/hq/login；deployment `dpl_5dTSfSZqV5BtHYTRTp79jNbysgVB`，Vercel meta.githubCommitSha與PR head一致。實際瀏覽器已開啟同一網址，顯示「後台登入」、Email／密碼及登入按鈕，未遇403或Vercel保護牆；只證明入口正常，不是已登入操作驗收。
- 建置紀錄確認 `isolated_database=true notifications_blocked=true migrations_skipped=true`。封裝 `runtimeDependenciesPreserved=true`、keptBytes146181337，原review圖片與未用provider engine只於build sandbox備份，git與runtime保留；未手動重建。
- CI [46776700350](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/46776700350)：Typecheck、Changed-file ESLint、Targeted tests、store-ai-work-postgres已成功；Full Vitest baseline截至回報仍in_progress，未寫成全量通過。Music makeup `46776700189`、Sports shared-card `46776700231`、Mixed course `46776700091`均成功。AI模型工作流維持skipped，未派發。
- **實際操作驗收受阻**：原連接瀏覽器缺originating context；備用瀏覽器原無分頁，本版只到正常登入頁，沒有可用的已登入隔離角色工作階段。沒有提交憑證、要求登入／接管、建立帳號、恢復QA或動資料；未繞過登入。新截圖0、清題0，保留全部既有指南與功能證據；本批9題搜尋／全文／返回及桌機iPad／角色差異未驗，不稱通過。
- 本輪新增1、更新8、累積文章差異待驗157；總235題／15類。會員／我的工作與SPA不列待辦。沒有修改預約／共卡／扣點／收款規則、正式顧客、需求狀態、圖片公告、拆帳設定、通知停發、模型、migration或其他排程。
- 需要確認事項：目前無新的產品或正式合併決策；登入後指南差異驗收缺既有隔離工作階段。此PR保持draft、未合併正式站。工作區與遠端已同步且乾淨。

下一步由助理在既有隔離登入工作階段可用後，唯讀驗收本批9題差異並接續核對本版完整CI，不重做交易或通知。


---

## 2026-12-01 後台增量盤點

### 最終預覽與實際驗收結果

- **自動盤點完成**；main最終仍 `bca842abe92ee4bc5db2db7331c9c2813594b82e`。新增1／更新10題，共234題／15類；增加待驗1、清題0，共156題文章差異待驗，92題歷史指南證據保留／64題未找到逐題登入證據，不等同156項功能未驗。補文AI-HQ01後，本批實際11題。
- 最終head `0c8d8a83ea316af976686230117781dfb81728e9`、tree `132d9ae7cebeb0f3a06c5876f0e510ba6230b184`，本機／GitHub相等並已fetch同步，工作區乾淨。Preview `dpl_DEUveJpaKDH3EePnv4XTLbgNpouz` **READY**、來源SHA一致：[本版系統預覽登入頁](https://steamfoot-booking-30qowf5wj-rock7652-2111s-projects.vercel.app/hq/login)。日誌確認 `isolated_database=true notifications_blocked=true migrations_skipped=true`；runtime封裝保留146013252bytes、`runtimeDependenciesPreserved=true`。首版後補HQ用量通路一次，兩個內容版本各自自動建置，不手動重建或正式發布。
- **實際操作驗收：受阻**。本機瀏覽器缺originating context；雲端初始沒有既有分頁，最終版由建置中自動轉為正常蒸管家「後台登入」，顯示Email、密碼與登入按鈕，缺已登入且確認隔離的工作階段。不是網站封鎖或Vercel保護頁；非互動不發登入／接管請求，不建立帳號、恢復QA或讀取憑證。本版11題搜尋、全文、返回、角色、桌機與iPad仍未實測，新後台截圖0，不清題；不把READY、程式、單元或PG當登入通過。
- 最終文案58檔280項、ESLint、11題來源與搜尋／權限、234題及156映射與相對main whitespace成功。完整本機型別在產生三套client後已通過（先前缺欄位失敗已排除）；最終CI Typecheck也成功。[最終CI 46543088513](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/46543088513)：Typecheck、Targeted tests、Changed-file ESLint、store-ai-work-postgres成功；**Full Vitest baseline仍執行中，不列通過**。混合選課、運動共卡、音樂補課隔離工作流成功，依條件skipped不當通過，沒有派發付費模型品質／release驗收。
- 原#1631／1633三模組與美業交易／RWD成果、原AI功能已驗及待驗依版本保留，本輪不重做收款、月結、預約、共卡、扣堂、試聊或LINE。未改正式資料／業務規則、AI開關、Key、配額、停發、其他任務／排程，也未執行migration。PR仍draft、未合併正式站。無新增需使用者確認的文案取捨。
- 下一步由助理在既有隔離登入工作階段可用後，只讀補驗本批11題後台文章差異，不重做原交易。本節只更新PR結果，不推結果commit或再觸發建置。

### 最終內容補齊

- 補上AI-HQ01的「門市 AI 用量」，官方LINE／門市試聊依通路分列；新增1／更新10題，234題／15類、156題差異待驗不變。首版 `3244f181a860657818b139213dc56bb6538b6f5c` 建置後發現此指南遺漏，補齊後必要自動建置最終版一次，不手動重建同SHA。
- 最終head `0c8d8a83ea316af976686230117781dfb81728e9`、tree `132d9ae7cebeb0f3a06c5876f0e510ba6230b184` 與本機一致。完整本機型別已在三套client產生後通過，最終文字補齊後58檔280項及ESLint再通過；state與本段更新，不以型別或READY替代登入驗收。
- 下一步由助理核對最終版部署及11題文章的唯讀入口。

- 自動盤點完成：main `5255316da480bbe1de7d4699990ef498fe1928fd` → `bca842abe92ee4bc5db2db7331c9c2813594b82e`，14筆／110檔（#1621～1634）。state、coverage、content-review及逐題對照同步，上輪state封存20261130。
- 新增TRIAL-FEE01；更新AI-STORE01／AI-STORE02／I14／MONTH01／FIN01／C135／M01／C157／DM01／AI-HQ01共10題。234題／15類；增加待驗1、清題0，共156題文章差異待驗，92題原指南證據保留／64題未找到逐題登入證據，不是156項功能未驗。
- 共用體驗拆帳店家預設／單次收費例外、快照與實收分開；月結待核對優先後按總計降冪，課程收入分類教學項目依淨收款排序。肌肉量輸入上限100kg不當健康標準。更新門市正式LINE與試聊區別、本人資格、智能確認、臨時無法前來、真人接手恢復及沿用通知不重複推播。不寫前台教學，不改規則或其他任務／排程。
- 原#1631／1633隔離登入、三模組設定及美業800實收、900/800基準、540/480拆帳對帳和多尺寸證據保留；原還原／停用測試資料不擅啟用。原AI隔離PG與正式實測／待驗清單各依版本保留，不借外發授權送LINE或試聊、不重做預約／扣堂／付款。
- 本機58檔280項與ESLint、10題來源／搜尋／權限、234題及156映射成功，最初可見課程數量契約147→148已修正並完整重跑。本機第一次型別檢查因課程／美業generated client仍舊而失敗，已本機產生三套型別，重驗中；state如實保留pending，不假稱型別已通過。Prisma generate不連DB、不執行migration。最終本機及CI結果只記本PR。
- 精確head `3244f181a860657818b139213dc56bb6538b6f5c`、tree `30788f1318d6dd330c10f876768fdaa4584282c0` 與本機一致。package衝突保留原指南封裝與main新增music preflight，未移除閘門。雙DB隔離、通知封鎖、migration前退出及runtime封裝保留；正常PR不dispatch模型驗收。舊Preview缺新main及文章，沿授權同分支自動建置一次必要新版，可能使用CI／Vercel額度，缺用量費率不能估金額。不手動重建、不改預算／保護，Cloudflare非本次Vercel指南必要依賴。
- 唯一綠金頂欄保留，會員／我的工作／SPA只封存。PR維持draft，未合併正式站。新版部署與登入結果稍後只更新本PR，不推結果commit；新後台截圖0、未有登入證據不清題。本機瀏覽器缺originating context，雲端初始無既有分頁／登入工作階段。
- 下一步由助理核對本版Preview並唯讀驗11題文章，不改拆帳、AI開關、店務資料或送LINE。

---

## 2026-11-30 後台增量盤點

### 本版預覽與實際驗收結果

- **自動盤點完成**。最後main仍 `5255316da480bbe1de7d4699990ef498fe1928fd`；新增3／更新6題、233題／15類。增加待驗4、清題0，共155題文章差異待驗；92題歷史指南證據保留／63題未找到逐題登入證據，不把題數當未驗功能。
- 精確head `824a15c606dc869bc5316d036834a02fa077d699`、tree `7c007c2b49a3db19cec1f065538e05f9e38c8b8c`；GitHub與本機tree一致，已fetch同步，工作區乾淨。
- Preview `dpl_CkZKntR2dR7tskmCKAyoj6xNzo8e` **READY**、來源SHA吻合：[本版系統預覽登入頁](https://steamfoot-booking-fj2f6csj6-rock7652-2111s-projects.vercel.app/hq/login)。建置日誌 `isolated_database=true notifications_blocked=true migrations_skipped=true`；封裝 `runtimeDependenciesPreserved=true`，保留145846296bytes。原分支自動建置一次，未手動重建或正式發布。
- **實際操作驗收：受阻**。本機瀏覽器缺originating context；雲端起始無既有分頁，本版由建置中自動轉為正常蒸管家「後台登入」，顯示Email／密碼與登入按鈕，沒有已登入隔離工作階段。不是Vercel保護頁或網站封鎖。已核對安全登入能力只會要求使用者提供憑證；本次非互動不發憑證請求或接管，不建立帳號、不恢復QA、不讀取憑證。
- 本批9題搜尋、全文、返回、角色及桌機／iPad登入後入口仍未實測，新後台截圖0、不清題。不以READY、正常登入頁、程式或單元／PG測試取代操作通過；原#1614、HQ品牌AI及門市2a設定驗收按原範圍保留。試聊真實模型與費用仍由原任務驗，不重做交易／模型呼叫。
- 本機58檔293項、完整TypeScript、變更ESLint、9題來源／權限、233題與155映射及相對main的whitespace成功。[本版CI 46327424488](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/46327424488)：Typecheck、Targeted tests、Changed-file ESLint成功；**Full Vitest baseline仍執行中，不列通過**。混合選課、音樂補課、運動共卡隔離工作流成功；依條件skipped的工作（含AI quality／release）不當通過，沒有dispatch付費模型驗收。
- PR仍draft、未合併正式站。沒有改正式顧客、預約、共卡、扣點、收款規則，沒有儲存設定、切AI開關、送試聊／LINE或跑migration；不改其他任務／排程。無新增需使用者確認的文案取捨。本節只更新PR結果，不提交結果commit或觸發第二次建置。
- 下一步由助理在既有隔離登入工作階段可用後，只讀補驗本批9題文章差異，保留先前驗收，不重做交易。

- 自動盤點完成：main `3cc3fa9f030e88d4ab6676946d60b947e71846cd` → `5255316da480bbe1de7d4699990ef498fe1928fd`，17筆／175檔（#1602、1607～1620）。checkpoint、coverage、content-review與逐題對照已同步，上一state封存20261129。
- 新增3題AI-HQ01／AI-STORE01／AI-STORE02；更新6題A04／A05／B01／B10／I14／DM01，233題／15類。增加待驗4（B10及3新文）、清題0，共155題文章差異待驗；92題原指南證據保留／63題未找到逐題登入證據，不等同155項功能未驗。
- 蒸足各店預約截止、代訂名單補更新，HQ品牌AI服務／開關／統計，門市AI獨立資格／分區設定／模擬試聊及規則式數位店長差別按實際程式核對。品牌文章真實HQ與audit.read才可讀；I14納入HQ指南，蒸足AI文章仍受ai_butler與business_hours.manage過濾。A05合併保留既有整月統計及main刷新說明，無業務程式改動。唯一綠金頂欄不變，會員／我的工作／SPA只封存。
- 原#1614隔離登入與多尺寸、HQ品牌AI正式使用者驗收、#1617設定正式核對各按範圍保留；#1619本機只有保守回覆與資料不變，真實模型品質費用仍待原任務，不借其授權呼叫。不改AI工作、部署、Key、配額、旗標、其他排程或正式資料，不送LINE或試聊、不建預約／扣堂／收退款。不把開關、勾選工作權限或模擬已授權當店務完成。
- 本機58檔293項、完整TypeScript、變更ESLint、9題來源／搜尋／權限、233題與155映射成功。最初HQ測試的預期順序錯誤已修正並完整重跑。相對audited main的whitespace成功；合併帶入原main SQL末尾空白不在本指南範圍，未改原SQL。Prisma generate僅本機型別，不連DB或跑migration。上輪CI46205083860四工作已全成功，不當本版結果。
- 精確head `824a15c606dc869bc5316d036834a02fa077d699`，tree `7c007c2b49a3db19cec1f065538e05f9e38c8b8c` 與本機write-tree一致。已核對原指南分支雙DB隔離、通知封鎖、migration前退出及封裝保留，正常PR工作流不dispatch模型驗收；Cloudflare非本次Vercel指南Preview必要依賴。舊Preview缺本次main和文章，沿既有授權自動建置一次必要新版，可能用CI／Vercel額度，無費率用量不能估金額，不手動重建、不改保護／預算。
- PR維持draft、未合併正式站；新後台截圖0，未有本版登入證據前不清題。最終CI、精確Preview與登入結果稍後只更新本PR，不推結果commit。
- 下一步由助理核對本版Preview並只讀驗9題文章，不儲存設定、切AI開關或送試聊／交易。

---

## 2026-11-29 後台增量盤點

### 本版預覽與實際驗收結果

- 自動盤點完成，最後main仍 `3cc3fa9f030e88d4ab6676946d60b947e71846cd`。新增0／更新5題C114、C172、C173、C176、C181；230題／15類、151題文章差異待驗不變，增加待驗0、清題0。92題原指南證據保留／59題未找到逐題登入證據，不把文章差異等同功能未驗。
- 精確指南head `a9e814bbaa567af8364719ad0a3d4918a9b48bfe`、tree `a23a024bda3ee8d00ae39f3c325d2616195ce166`。本機tree與GitHub一致，已fetch同步、工作區乾淨；11/28工作區中斷已排除，沒有另起重複工作。
- Preview `dpl_G9PUB167UaXbR5oj6sijFHSPGjoo` **READY**、來源SHA吻合：[本版系統測試登入頁](https://steamfoot-booking-8tkkoizvu-rock7652-2111s-projects.vercel.app/hq/login)。日誌 `isolated_database=true notifications_blocked=true migrations_skipped=true`；封裝保留145634619bytes、`runtimeDependenciesPreserved=true`。只同分支自動建置一次，沒有正式發布或手動重建。
- **實際操作驗收：受阻。** 本機瀏覽器仍缺originating context；雲端實際開啟本版正常蒸管家「後台登入」與空白欄位、登入按鈕，沒有已登入隔離工作階段。沒有網站封鎖或Vercel保護頁。未輸入憑證、建立帳號、恢復QA或要求非互動接管；5題搜尋、全文、返回、角色及桌機／iPad入口未實測，新後台截圖0，不以READY／測試清題。沒有排課、候補、換卡、點名、扣堂、收退款或外發。
- 本機55檔287項、完整TypeScript、ESLint、5題來源／權限、230題與151映射及whitespace成功。[本版CI 46205083860](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/46205083860)：Targeted tests、Typecheck、Changed-file ESLint成功；**Full Vitest baseline仍執行中，不列成功**。新版混合選課53項要求的隔離工作流、運動共卡、音樂補課工作流success；另外兩項依條件skipped不當通過。本次未呼叫模型或LINE，原AI實際品質／手機及安全限制仍由原任務證據判讀。
- PR維持draft、未合併正式站，無新增需使用者確認的文案取捨。不改業務、正式資料、AI旗標／Key／白名單／配額、停發、其他任務／排程；main已合併的cron和migration僅保留來源，沒有另執行安裝或排程。
- 下一步由助理在既有隔離登入工作階段可用後，只讀補驗本次5題文章差異，不重做原交易或AI外發。結果僅更新PR，不另提交以避免再建置。

- 自動盤點完成：main `08d5e00911ec0fc3830b01424316d4177dfe58d2` → `3cc3fa9f030e88d4ab6676946d60b947e71846cd`，8筆／63檔（#1598～1601、1603～1606）；新checkpoint同步state、coverage、content-review。指南head `a9e814bbaa567af8364719ad0a3d4918a9b48bfe`、tree `a23a024bda3ee8d00ae39f3c325d2616195ce166`，GitHub tree與本機最終write-tree相等。
- 新增0／更新5題C114、C172、C173、C176、C181：舊老師名單與明確指定老師分開、按本店有效且已確認項目資格核對，名單／預約／點名／候補／同行換卡／後台選卡一致；效期、指定課次、科目、保留與共卡限制不放寬。固定系列僅排除同系列日期起訖完全相符的已取消課次，仍驗後續有效資源。保留既有計酬快照，不重買／重發卡。
- 230題／15類、151題既有文章差異待驗不變，增加待驗0、清題0；92題原指南證據保留／59題未找到逐題登入證據。原#1250／1275等按版本保留，不把文章差異當功能未驗。
- 品牌AI V1／V2及溝通框架只核對原碼與原PR最新證據；未新增門市／HQ工作台，不新寫前台文章、虛構後台開關，HANDOFF不當作已完成真人轉接。不呼叫模型、不發LINE、不啟用旗標或改Key／白名單／配額／TTL、不跑migration或清除cron；原受控AI驗收由原任務處理，本指南不延用其外發授權。
- 本機TZ=UTC指南與運動相關55檔287項、完整TypeScript、差異ESLint、5題來源／權限、230題數／151映射及whitespace成功。CLI tsx曾受IPC限制，改以node --import tsx唯讀匯出成功；不縮減檢查。Prisma generate僅本機型別，沒有資料庫寫入。11/28 CI 46085934504四工作已全部成功，不當成本版結果。
- 11/28本機未同步問題已解決：核對僅同批舊state驗證狀態與已上傳檔，接續原遠端head後再整合main，未覆蓋其他任務。新main的CI PG與記憶清除cron是原功能已合併來源，不由本指南更動。精確指南雙DB隔離、通知封鎖、migration前退出與封裝保留，AI在Preview外發前阻擋。綠金、唯一頂欄、後台範圍保留，前台／我的工作／SPA僅封存。
- 舊Preview無新main與5題文章，集中檢查後沿原授權自動建置一次新版；可能用既有CI／Vercel額度、無用量費率不能估金額，不手動重建、不改預算或存取保護，Cloudflare非本次必要依賴。
- PR維持draft，不合併正式站；精確部署、CI與登入結果稍後只更新本PR，不推結果commit。下一步由助理只讀驗本版5題文章，不排課、換卡、點名、候補或啟用AI。

---

## 2026-11-28 後台增量盤點

### 本版預覽與實際驗收結果

- 自動盤點完成。最後main仍 `08d5e00911ec0fc3830b01424316d4177dfe58d2`；新增0／更新1題E10、增加待驗0／清題0，230題／15類、151題文章差異待驗。92題原指南證據保留／59題未找到逐題登入證據；不是151項功能未驗。
- 精確head `2bb368fa101fab06158d1d11127664fd0128ff0d`、tree `9da2b5382a4a756340cb7a416e358569f7f38d9d`。Vercel Preview `dpl_CwJJuf3Q3TBtxq1V7CfC3aVgFrBg` **READY**、來源SHA一致。[新版預覽登入頁](https://steamfoot-booking-7l37tnyb2-rock7652-2111s-projects.vercel.app/hq/login)。日誌確認 `isolated_database=true notifications_blocked=true migrations_skipped=true` 及 `runtimeDependenciesPreserved=true`、145548810bytes runtime依賴保留；只原分支自動建置一次，不手動重建／改保護／正式發布。
- **實際操作驗收：受阻。** 本機瀏覽器缺originating context；雲端起始沒有既有分頁，實際從本版建置中頁自動轉為正常「後台登入」，Email／密碼空白，沒有已登入且確認隔離的後台工作階段。不是網站封鎖；未輸入憑證、建立帳號、恢復停用QA或要求非互動接管。E10搜尋、全文、返回、角色與桌機／iPad入口未實測，0張新後台截圖、不清題。沒有修改金額、提領、補入、閉店／撤銷、收退款、預約、扣堂、共卡或外發。登入頁與READY不替代實際操作。
- 工作區在本機64檔404項、完整TypeScript及ESLint完成後中斷，恢復一次失敗；改由GitHub原head讀取並重播同一文案與文件更動後上傳，現行遠端版本由CI驗證。工作區未能回同步遠端head；下次接續先fetch並核對未提交的同批差異，不視為另一份新工作、不覆蓋其他任務。
- [本版CI 46085934504](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/46085934504)：Changed-file ESLint、Typecheck、Targeted tests成功；**Full Vitest baseline仍執行中，未列成功**。音樂補課、混合選課、運動共卡隔離DB工作流成功；另兩項依條件skipped不列通過。原#1597合成三尺寸與交易未完成限制保留，不以本次測試取代其實際交易驗證。
- PR仍draft、未合併正式站；無新增需要使用者確認的文案取捨。下一步由助理在既有隔離登入工作階段可用後，只讀補驗E10文章差異，不更正金額或重做原交易。
- 本節只更新PR結果，不提交結果commit或再觸發建置。

- 自動盤點完成：main `378cd9475317f6c4ab804f0e48642f1d4f0f567a` → `08d5e00911ec0fc3830b01424316d4177dfe58d2`，1筆／7檔（#1597）；本次checkpoint與兩份文件、state同步。指南head `2bb368fa101fab06158d1d11127664fd0128ff0d`、tree `9da2b5382a4a756340cb7a416e358569f7f38d9d`。
- 新增0／更新1題E10：現金異動紀錄的原提領展開修改提領金額、儲存金額、權限及閉店／衝突限制，補搜尋詞與來源。不把提領改成支出／營收，不另建提領抵銷、不改服務收退款。
- 230題／15類、151題既有文章差異待驗；增加待驗0、清題0，92題原指南證據保留／59題未找到逐題登入證據。E10原#1250成果保留，只驗後續文章差異。原#1597 172項測試及三尺寸合成輸入／失敗重試保留，原PR仍待店長更正／閉店鎖定／店主撤銷閉店實際驗證，不宣稱已完成。
- 本機中斷前已完成64檔404項指南／現金抽屜測試、完整TypeScript、變更ESLint、來源搜尋權限與151映射核對；工作區exec-server transport disconnected，重試一次仍不可用，未偽稱本機完成push。由GitHub原head重新讀取內容，精確重播相同文案及文件更動，其他文章前後內容相等；final版本由CI再驗。未刪減檢查或更改部署保護。
- 現行後台範圍、綠金與唯一頂欄保留，會員／我的工作／SPA僅封存。不改正式資料、預約、共卡、扣點、收款規則、通知、其他任務／排程。精確指南分支雙DB隔離、通知封鎖、migration前退出與封裝保留。舊版無新入口及文章，集中檢查後沿原授權自動建置一次必要新版，可能用CI／Vercel額度，無用量費率不能估金額；不手動重建或改保護／預算，Cloudflare非本次必要依賴。
- 仍draft、不合併正式站。精確部署、CI與瀏覽器結果稍後只更新本PR，不再提交重建。下一步由助理核對新版Preview並唯讀驗E10，不更正金額、不撤銷閉店或重做原交易。

---

## 2026-11-27 零變更複查

- 自動盤點完成。GitHub main ref、Git fetch與上次成功checkpoint皆為 `378cd9475317f6c4ab804f0e48642f1d4f0f567a`，自11/26後新增0提交／0檔；本次日期與commit記此PR，下輪從此checkpoint比較，避免重算#1595。
- 已對照系統後台指南、coverage、content-review、AGENTS現行後台範圍及state／逐題對照。新增0／更新0／增加待驗0，仍230題／15類、151題既有文章差異待驗；92題原指南證據保留、59題未找到逐題登入證據，清題0，不把文章數視為功能未驗。會員／我的工作／SPA只歷史封存。
- 草稿head `3629e6cc432e94cdde88be13daaf4b1665a2ce85`不變；既有Preview `dpl_8BymFoviUX5ysuy4NPau3vPDmnoZ`本日仍READY、來源SHA相符：[既有預覽登入頁](https://steamfoot-booking-chryvx16r-rock7652-2111s-projects.vercel.app/hq/login)。指南與程式未變，不另提交checkpoint commit、重跑未變測試或重建Preview。
- 重新核實11/26 [CI 45726236974](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/45726236974) 的Full Vitest baseline已success；Typecheck、Targeted tests、Changed-file ESLint也success。這是同一版本原CI的完成結果，不宣稱今日另跑測試或登入驗收通過。
- 實際操作驗收：受阻。沿用11/26最後實際瀏覽器檢查：新版正常後台登入頁、Email／密碼空白，缺可用已登入隔離工作階段；本日未重複開啟或操作瀏覽器，無新登入證據、截圖或清題，不把READY／CI當操作通過。未恢復停用QA、建顧客、送預約、補登、收款、扣堂、共卡或發通知。
- PR仍draft、未合併正式站；維持綠金、唯一頂欄及原雙DB隔離、通知封鎖、migration前退出與封裝，不改其他任務／排程或營運規則。無新增需使用者確認事項。下一步由助理在既有隔離登入工作階段可用後補驗待核對文章差異，保留原功能與交易驗收成果。

---

## 2026-11-26 後台增量盤點

### 本版預覽與實際驗收結果

- 自動盤點完成；最後main仍 `378cd9475317f6c4ab804f0e48642f1d4f0f567a`。新增0／更新1題A04；230題／15類，151題文章差異待驗，增加待驗0、清題0。92題原指南證據保留／59題未找到逐題登入證據；原功能與原#1250成果不撤銷，不要求重做交易。
- 精確指南head `3629e6cc432e94cdde88be13daaf4b1665a2ce85`，tree `58ddb2049b6b672953a2b30f19157ab216838e13`。Preview `dpl_8BymFoviUX5ysuy4NPau3vPDmnoZ` **READY**，來源SHA相符。[新版系統預覽登入頁](https://steamfoot-booking-chryvx16r-rock7652-2111s-projects.vercel.app/hq/login)。日誌確認 `isolated_database=true notifications_blocked=true migrations_skipped=true` 及 `runtimeDependenciesPreserved=true`，保留145543063bytes runtime依賴；沒有手動重建或正式發布。
- **實際操作驗收：受阻。** 本機瀏覽器仍缺originating context；本次雲端起始沒有既有分頁，已可正常載入新版。最初建置中頁自動轉為蒸管家「後台登入」，Email／密碼空白，沒有已登入隔離工作階段；沒有昨天的requirements工具錯誤或Vercel登入保護頁。未輸入憑證、恢復停用QA或要求非互動接管。A04登入後搜尋／全文／返回／角色與桌機iPad仍未驗，新後台截圖0，未送預約、補登、收款、扣堂、共卡或外發。正常登入頁與READY不算操作通過。
- 本機56檔264項、完整TypeScript及變更ESLint／whitespace成功。[CI 45726236974](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/45726236974)：Typecheck、Targeted tests、Changed-file ESLint成功；**Full Vitest baseline仍執行中，不列通過**。混合選課、運動共卡與音樂補課隔離DB工作流成功；兩項依原條件skipped不列通過。
- 原PR維持draft、未合併正式站。本次無新增需使用者決策事項；下一步由助理在既有隔離登入工作階段可用後，只讀補驗A04文章差異，不重做原交易或更改營業資料。
- 最終結果只更新PR，沒有新增結果commit或觸發第二次建置。

- 自動盤點完成：main `480532648bbba30fae97e91207fb7514119c6223` → `378cd9475317f6c4ab804f0e48642f1d4f0f567a`，1筆／29檔（#1595）；本次checkpoint已記state、coverage、content-review。指南head `3629e6cc432e94cdde88be13daaf4b1665a2ce85`。
- 新增0／更新1題A04「如何替顧客新增預約？」：後台代訂與顧客自行預約的30分鐘截止差異、精確邊界及搜尋詞；只簡述對顧客的影響，不寫前台逐步教學。店長代訂沿原booking.create、資格、名額及補登規則。自助改期原12小時規則與新時段30分鐘分開核對，不改任一業務規則。
- 230題／15類；151題既有文章差異待驗，增加待驗0、清題0。92題原指南證據保留／59題未找到逐題登入證據。A04原#1250證據保留，只補後續文章差異；不把151題當151功能未驗。
- 本機TZ=UTC：56檔264項指南與預約相關測試通過，完整TypeScript、變更ESLint、A04來源／搜尋／權限、151映射及whitespace通過。原#1595合成Chromium五尺寸及201項預約、59隔離、8打包測試按原版本保留，不當真實帳號送單、LINE真機或本版指南登入驗收。
- 前台／我的工作／SPA封存；綠金、唯一頂欄保留。不改通知、預約、共卡、扣點、收款或其他任務／排程。精確指南分支雙DB隔離、通知封鎖、migration前退出及封裝保留；舊預覽無本次main與改文，集中檢查後沿授權自動建置一次必要新版，可能用CI／Vercel額度，無用量費率不能估金額；不手動重建、不改保護／預算。Cloudflare非本次Vercel指南Preview必要依賴。
- 本機瀏覽器仍缺originating context；新版部署、精確SHA、CI及雲端瀏覽器檢查稍後只更新本PR結果，不另提交重建。PR維持draft、不合併正式站；下一步由助理核對新版Preview並只讀驗A04，不送預約或重做原交易。

---

## 2026-11-25 後台增量盤點

### 本版預覽與實際驗收結果

- 自動盤點完成：最後 main ref 仍為 `480532648bbba30fae97e91207fb7514119c6223`，本次 checkpoint 已記入 state、coverage、content-review 與本 PR；新增0／更新2（B01、B02）／本輪增加待驗2，現行230題、15類、151題文章差異待驗。92題原指南證據完整保留，不把待驗文章數當作未驗功能數。
- 精確指南 head `d3cdbb97db4515546ac9cf9acfee31bf8b2ad4ef`；Vercel Preview `dpl_7ZDux637AjPnqBoLNiaXYCtmZ25Y` **READY**，來源 SHA 一致。[新版預覽登入網址](https://steamfoot-booking-qvzobb7mj-rock7652-2111s-projects.vercel.app/hq/login)。建置日誌確認 `isolated_database=true notifications_blocked=true migrations_skipped=true`。這是部署提供的登入網址，今日未取得其實際畫面或登入證據。
- **實際操作驗收：受阻。** 使用者瀏覽器缺 originating context；雲端瀏覽器首次開啟新版與一次既有空白頁籤恢復均回報 `Browser Use could not read requirements.`，未載入新版頁面。頁籤清單未顯示本版已登入後台，因此不能確認新版登入頁可用，也不把此工具錯誤判為網站封鎖或登入失敗。停止重試；未請使用者重做已完成交易驗收，未恢復停用 QA、未新增截圖或清題。
- [CI 45515567757](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/45515567757) 的 Changed-file ESLint、Targeted tests、Full Vitest baseline、Typecheck **全部成功**。混合選課、運動共卡、音樂補課隔離 PostgreSQL 工作流成功；另兩項依條件 skipped，不列為通過。本機57檔274項、完整型別與變更ESLint成功；程式／資料庫測試與部署 READY 不取代登入後操作驗收。
- 原 PR 維持 **draft、未合併正式站**，不修改正式顧客、預約、共卡、扣點、收款或通知規則；不變更其他任務／排程。無新增需使用者決定的文案事項。下一步由助理在瀏覽器及既有隔離登入工作階段可用後，只補驗本輪 B01／B02 文章差異，不儲存營業時間、不重做原交易。
- 本節僅更新 PR 結果，不另提交或重建預覽。

main `9cf8f382714a914a6f908eec8e5e682df183438a` → `480532648bbba30fae97e91207fb7514119c6223`，2筆／23檔（#1593／1594）。指南head `d3cdbb97db4515546ac9cf9acfee31bf8b2ad4ef`，同一草稿、不合併正式站。

- 新增0、更新2題：同步main已改B01並釐清每週按該星期儲存；B02補多段缺漏的第幾段起訖、尚未儲存預覽、成功回執日期及多段時間常駐，切日清提示不是資料消失。搜尋詞同步。最新原生時間欄位取代中間版本文字欄位；不加替代格式，預約間隔維持30／60／90／120。
- 230題／15類；151題文章差異待驗，本輪新增B01／B02差異、清題0；92題原指南證據保留、59題在已查來源未找到逐題指南登入證據，不把151題當151功能未驗。原#1593／1594合成Chrome、PGlite兩段／5起點回讀按原版本保留，不當真實iPad／Safari或登入儲存驗收；不為指南修改營業時間。
- 本機TZ=UTC：57檔274項指南及營業時間相關測試通過，完整TypeScript、變更ESLint、2題來源／搜尋／權限、230題數／151待驗映射及空白檢查通過。無業務規則改動或正式資料寫入、不新增截圖。原state封存20261120，11/21～24無變更checkpoint沿原PR保留，逐題映射20261125。
- 會員／我的工作／SPA退役範圍、綠金及唯一頂欄不變；不改其他任務／排程、通知、預約、共卡、扣點或收款規則。原精確分支雙DB隔離、通知封鎖、migration前退出與封裝保留。Cloudflare不是本次Vercel指南Preview必要依賴。
- 舊預覽缺新原生欄位及2題文案，集中檢查後沿原授權自動建置一次必要新版，可能用既有CI／Vercel額度，無用量／費率不能估金額；不手動重建、不改保護或預算。最後CI、部署精確SHA與實際登入結果只更新PR，避免結果commit再建置。
- 本版指南實際操作驗收尚未完成；下一步由助理確認新版Preview及可用隔離登入狀態，只讀驗兩題差異，不儲存營業時間或恢復停用QA。

---

## 2026-11-24 零變更複查

- 自動盤點完成。GitHub main ref與Git fetch均為 `9cf8f382714a914a6f908eec8e5e682df183438a`，自11/23成功盤點後0提交／0檔。本次檢查日期與commit記此PR，後續從此checkpoint比對；不重算11/21前已盤點提交。
- 已對照後台指南、coverage、content-review及現行後台範圍。新增0、更新0、增加待處理0；仍230題／15類、149題既有文章差異待驗，92題原指南證據保留／57題未找到逐題登入證據，不清題。會員／我的工作／SPA僅歷史封存。
- 草稿head仍 `90ed0c331655613c5149cba92df762273d7abf4e`；原Preview `dpl_DxnTikzzxMsfXwR5puFYkia9M2qV`今日仍READY、來源SHA一致：[測試登入頁](https://steamfoot-booking-cjxo79f0x-rock7652-2111s-projects.vercel.app/hq/login)。程式與文章未變，不新增提交、重跑未變測試或觸發建置；綠金、唯一頂欄及既有隔離／通知封鎖維持。
- 實際操作驗收：受阻。沿用11/21最後登入頁檢查，缺可用已登入隔離工作階段；今日未重新操作瀏覽器，沒有新登入證據或截圖，不把READY或既有CI當作操作通過。未恢復QA、清題、寫顧客／預約、作廢重收、扣堂、共卡或發通知。
- 原PR維持draft、未合併正式站；未變更其他任務／排程、資料庫或營運規則。無新增需要使用者確認事項。下一步由助理在可用隔離登入工作階段建立後補驗既有文章差異，保留原交易驗收成果。

---

## 2026-11-23 零變更複查

- 自動盤點完成：GitHub main ref與Git fetch均確認 `9cf8f382714a914a6f908eec8e5e682df183438a`，與11/22成功盤點相同；0筆新提交／0檔。今日檢查日期及commit記於本PR最新checkpoint，避免重複；state檔維持最後文章變動版，不另提交以觸發建置。
- 已對照後台指南、coverage、content-review、AGENTS維護範圍及最新原PR決策。新增0、更新0、增加待驗0，仍230題／15類、149題既有文章差異待驗；92題原指南證據保留、57題未找到逐題登入證據，不清題。會員／我的工作／SPA僅歷史封存，不加入待辦或入口。
- 原指南head `90ed0c331655613c5149cba92df762273d7abf4e`未變，既有Preview `dpl_DxnTikzzxMsfXwR5puFYkia9M2qV`今日仍READY、來源SHA一致：[測試登入頁](https://steamfoot-booking-cjxo79f0x-rock7652-2111s-projects.vercel.app/hq/login)。不新建commit／合入無關前台、不重跑未變測試、不重建預覽、不調整保護或預算。
- 實際操作驗收：受阻，沿用11/21最後瀏覽器檢查「正常登入頁但缺可用的已登入隔離工作階段」；今日未重新進行瀏覽器操作或取得新登入驗收證據，不把部署READY或先前CI當成操作通過。未新增截圖、清題、恢復QA、顧客資料、預約、收款、扣堂、共卡或通知操作。
- PR仍draft、未合併正式站；未改資料庫、營運規則、其他任務或排程。無新增需使用者確認的文案決策；下一步由助理在隔離登入工作階段可用後補驗既有文章差異，保留原交易驗收成果。

---

## 2026-11-22 零變更複查

- 自動盤點完成：GitHub main ref與Git fetch均為 `9cf8f382714a914a6f908eec8e5e682df183438a`，與11/21成功checkpoint相同；新增0提交／0檔。已對照現行指南、coverage、content-review與AGENTS後台維護範圍。本次日期及commit記於此，下一輪從同一checkpoint比對，不重算11/21已盤點的#1590～1592。
- 本次新增0題、更新0題、增加待處理0題；230題／15類、149題既有文章差異待驗，92題原指南證據保留、57題未找到逐題指南登入證據。不清題，會員／我的工作／SPA不列現行待辦。
- 原草稿head `90ed0c331655613c5149cba92df762273d7abf4e`未變。Vercel Preview `dpl_DxnTikzzxMsfXwR5puFYkia9M2qV`今日仍READY，來源SHA一致：[既有測試登入頁](https://steamfoot-booking-cjxo79f0x-rock7652-2111s-projects.vercel.app/hq/login)。無新程式／文章，不重跑未變測試、不提交checkpoint commit或觸發新建置、不調整保護／預算。
- 實際操作驗收：受阻（沿用11/21登入檢查結果，今日沒有重新操作瀏覽器或宣稱登入通過）。既有紀錄顯示登入頁正常但缺可用已登入隔離工作階段；沒有新增登入證據、截圖或清題。原交易驗收保留，不重做。沒有新增顧客、預約、作廢重收、扣堂、共卡、通知、migration或其他營運寫入。
- PR維持draft、未合併正式站；不改其他任務或排程。無新增需使用者決策事項；下一步由助理在隔離登入工作階段可用後，補驗既有文章差異。

---

## 2026-11-21 後台增量盤點：無指南變更

- 本次成功盤點基準（後續增量從此開始）：`9cf8f382714a914a6f908eec8e5e682df183438a`。上次 `4f997d42f3ea03a0e8c9d697a8ed8c5496133701` → 本次main，完整3筆提交／49檔：#1590、#1591、#1592。Git fetch、GitHub compare及最後main ref相符。本節是比11/20 state檔較新的盤點checkpoint；state檔仍保留最後有稿件變動版本，下一輪先讀本PR最新紀錄，避免重複。
- 已對照後台指南、coverage、content-review、最新Framework與AGENTS維護範圍。#1590為會員首頁下一次預約people顯示；#1591為會員久置後身分重驗、同店返回與token失效；#1592為已驗證會員可選ACTIVE／TRIAL且未封存門市、提交重驗與美業切店入口。這些只影響會員前台；proxy及customer-auth更動限定顧客路由，不新增後台操作／店家權限或收款規則。沒有後台指南缺漏，不新增前台教學或入口。
- 新增0題、更新0題、增加待驗0題；仍230題／15類、149題文章差異待驗，92題原指南證據保留、57題未找到逐題指南登入證據。未清題，不把原功能與指南驗收混為一談。會員／我的工作／SPA僅封存；Framework的新會員選店規範不複製成後台操作文章。
- 原功能證據按原範圍保留：#1590合成20案例未驗LINE真機；#1591相關249測試與手機模擬不當作指定會員手機驗收；#1592整合main後174測試、四模組20組合成RWD與離開草稿保護不當作正式會員跨店登入。未替原功能任務宣告正式完整驗收，也未另起任務。
- 指南head未改：`90ed0c331655613c5149cba92df762273d7abf4e`。重用原READY隔離Preview `dpl_DxnTikzzxMsfXwR5puFYkia9M2qV`，SHA一致：[測試登入頁](https://steamfoot-booking-cjxo79f0x-rock7652-2111s-projects.vercel.app/hq/login)。此預覽供既有後台指南差異驗收，不含#1590～1592，沒有拿它驗新前台功能。無新文章／後台程式，故不新建commit、不合入無關前台來源、不重建預覽、不重跑未變選集。
- 11/20 [CI 44642903061](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/44642903061) 的Full Vitest baseline現已success，Targeted tests、Typecheck、Changed-file ESLint也success；不以CI代替登入驗收。
- 今日實際瀏覽器確認原預覽正常後台登入頁、Email／密碼空白，沒有可用已登入隔離工作階段；使用者瀏覽器另缺originating context。**實際操作驗收：受阻**；未進後台、未補截圖、未清題、不恢復QA帳號，不建立顧客／預約、不作廢重收、扣堂、共卡或外發。沿用原隔離與通知封鎖，不變更任何資料庫／營運設定、其他任務或排程。
- PR維持draft、未合併正式站。無新增需使用者決策的文案問題；缺可用的隔離登入工作階段。下一步由助理在工作階段可用後，只補既有文章差異驗收，保留先前已驗交易成果。

---

## 2026-11-20 後台增量盤點

### 本版預覽與實際驗收結果

- 精確指南head `90ed0c331655613c5149cba92df762273d7abf4e`；Vercel Preview `dpl_DxnTikzzxMsfXwR5puFYkia9M2qV` **READY**，來源SHA一致。[新版測試登入頁](https://steamfoot-booking-cjxo79f0x-rock7652-2111s-projects.vercel.app/hq/login)。build log確認 `isolated_database=true notifications_blocked=true migrations_skipped=true`。只沿原自動建置一次，未手動重建、改保護或正式發布。
- 瀏覽器首次開啟逾時且沒有建立頁籤；確認空頁籤後低風險重試一次成功。實際看到本版正常「後台登入」及空白Email／密碼，沒有可用已登入隔離工作階段。使用者瀏覽器另因缺 originating context 不可用。**實際操作驗收：受阻**；未進後台、未補新截圖、未清題或恢復停用QA，不作廢／重收、不建立預約或顧客、不外發。頁面可開與原功能驗收不替代本版指南驗收。
- [CI 44642903061](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/44642903061)：Targeted tests、Changed-file ESLint、Typecheck成功；Full Vitest baseline仍執行中，未計通過。運動共卡、音樂補課及混合選課隔離PostgreSQL工作流成功；另兩項依原條件skipped，不當作通過。Vercel狀態success。
- 最後核對main仍 `4f997d42f3ea03a0e8c9d697a8ed8c5496133701`，新增0／更新3／增加待驗0；共230題、15類、149題文章差異待驗。原92題指南證據保留，不把149題視為149功能沒驗。前台／我的工作／SPA不列待辦。
- 本機353項及隔離PostgreSQL262項兩組各自成功、不得重複加總；完整型別與ESLint成功。PR仍draft、未合併。無新增需要文案取捨的決策；目前缺可用隔離登入工作階段，具備後由助理只驗本批3題文章差異，不重做原交易。結果只更新PR，不另提交以避免重建。

main `c92fa0bcc3482bdca7b00418244d48c3c06bb881` → `4f997d42f3ea03a0e8c9d697a8ed8c5496133701`，3筆／29檔（#1587～1589）。指南head `90ed0c331655613c5149cba92df762273d7abf4e`。

- 新增0、更新3題：E06、A16、BEAUTY07。單次／體驗原收款使用「作廢收款並恢復待服務」，補搜尋詞，移除過時的美業體驗限定；課程體驗原因仍必填。方案、共同商品、加做及其他有效收款、已取消預約、門市權限與資料一致性護欄保留。無銀行退款或歷史自動修補。
- 230題／15類，149題文章差異待驗，92題原指南證據保留、57題未找到逐題登入證據；本輪新增待驗0、清題0。#1588～1589前台人數修正不加入退役指南或待辦；綠金與唯一頂欄不變。
- #1587／1319656e原隔離蒸足799與美業499完成→作廢還原→重收／DB對帳保留；1366×900、1024×768、768×1024為模擬非實體。運動音樂原#1586交易證據保留，不重做；四QA帳號已停用，不恢復。本版指南登入驗收尚未完成，不以原功能驗收或測試代替。
- 本機TZ=UTC指南與相關回歸56檔353項、隔離PostgreSQL專項12檔262項通過，兩組有重疊不相加。完整TypeScript、ESLint、3題來源／搜尋詞／權限、230題及149待驗映射與空白檢查成功。原state封存20261119，逐題映射20261120。
- 精確指南分支雙DB、通知封鎖、migration前退出及封裝沿用；不改正式資料、交易規則、其他任務或排程。無新截圖或清題，不合併正式站。舊Preview無新程式與文案，沿原授權自動建置一次必要新版，可能用CI／Vercel額度、無用量費率不能估金額；不手動重建或改預算保護。
- CI、部署精確SHA與瀏覽器結果稍後只更新本PR，避免再建置。待可用隔離登入工作階段後由助理補驗本批3題差異，不重做原交易。

---

## 2026-11-19 後台增量盤點

### 本版預覽與實際驗收結果

- 指南精確 head `d7e605f6c3c9d32f185cf52d9e18f2fed8ddf98f`，Vercel Preview `dpl_23QReGbXwPEbe3JXFdSnnLvjNf2b` **READY**、來源 SHA 一致。[本版測試登入頁](https://steamfoot-booking-8u1n8ywlw-rock7652-2111s-projects.vercel.app/hq/login)。建置日誌明確記錄 `isolated_database=true notifications_blocked=true migrations_skipped=true`，沿用原分支自動建置一次，沒有正式發布、手動重建或放寬保護。
- 實際瀏覽器已開啟本版正常「後台登入」頁，Email／密碼空白，沒有可用的已登入隔離工作階段；使用者瀏覽器另缺 originating context。**實際操作驗收：受阻**，不把頁面可開、程式核對、單元測試或 #1586 原交易驗收當作本版指南通過。未進後台、未新增截圖、未清題、不恢復停用 QA 帳號；無預約、收款、扣堂、共卡或通知操作。
- [CI 44426207714](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/44426207714) 的 Changed-file ESLint、Targeted tests（含隔離 PostgreSQL 體驗專項）、Typecheck、Full Vitest baseline **全部成功**；運動共卡、音樂補課與混合選課隔離 PostgreSQL 工作流成功。外部 Workers Builds 整合 failure，非本次 Vercel 指南 Preview 必要依賴，不宣稱全部 check 綠燈。本機 56 檔307項與12檔249項兩組有重疊，不相加計數。
- 最後複查 main 仍為 `c92fa0bcc3482bdca7b00418244d48c3c06bb881`。本次新增0、更新4題；共230題／15類，149題文章差異待驗，其中92題原指南證據保留、57題未在已查來源找到逐題指南登入證據；不是149項功能未驗。前台／我的工作／SPA不列現行待辦。
- 原 #1586 四模組隔離交易驗收及既有指南證據按原版本保留，不要求重做；原正式只讀盤點1筆歷史異常未自動修補，本任務不改正式資料。
- PR 維持 draft、未合併正式站。無新增需決策的文案取捨；缺本版可用的隔離登入工作階段，具備後由助理只補本批4題文章差異。後續結果只記本 PR，避免結果提交觸發另一輪部署。

main `995bd291efbe0a6509df91d3ae955f68e41a9334` → `c92fa0bcc3482bdca7b00418244d48c3c06bb881`，完整1筆提交／22檔（#1586）。指南草稿head `d7e605f6c3c9d32f185cf52d9e18f2fed8ddf98f`；同一PR，不合併正式站。

- 新增0、更新4題：E06、C116、A16、BEAUTY07。230題／15類；149題文章差異待驗，其中92題原指南證據保留、57題未在已查來源找到逐題指南登入證據。本輪只新加C116差異；原#1250通過記錄保留，不是149項功能未驗。
- 修正C116「作廢保留出席狀態」舊文，原收款更正／作廢成功後核對對應體驗回待點名、清除報到／缺席；課程體驗作廢原因仍必填。詳情點收款更正先關原詳情，不教面板遮擋繞路。
- 蒸足只還原原交易對應人員待到店並解除收款關聯，同行完成與付款不變、摘要同步；美業僅無卡體驗完成／未到經原transition與資源檢查恢復待服務並沖原收支，其他單次服務不套用。保留權限、來源、期初補課及帳務護欄，衝突整筆回滾。原交易／稽核保留，非銀行退款，不重建預約。
- #1586／dc2869d0原四個隔離OWNER已完成四模組實際收款→完成／出席→作廢→重收與權威資料對帳。保留原1366×900／1024×768／768×1024模擬尺寸、非真機限制；帳號已停用，不恢復權限或重做交易。正式只讀盤點的1筆舊異常未回補，由原問題流程核對，本指南不改正式資料或另起修補任務。
- 本機TZ=UTC：指南及相關回歸56檔307項；原CI規定的vitest.pg.config.ts體驗專項12檔249項成功。兩組有重疊，不相加計數。完整TypeScript、變更指南ESLint、4題語意差異／來源／搜尋／權限及對main空白檢查通過。不以此替代登入驗收。
- 前次完整state封存20261118，新逐題映射20261119；前台／我的工作／SPA僅封存，綠金及唯一頂欄不改。原指南精確分支雙DB隔離、通知封鎖、migration前退出及圖片封裝保留；無migration，不改業務實作或其他任務／排程。
- 舊Preview無本次還原程式與4題文案，依原授權同分支自動建置一次必要新版，可能使用CI／Vercel額度，無費率／用量不能估金額；不手動重建、不放寬保護。不發布正式站。精確部署、CI與登入結果稍後只更新本PR，避免結果commit觸發重建。

---

## 2026-11-18 後台增量盤點

### 本版預覽與實際驗收結果

- 指南head `24297a3cd51d622bc0607fa45ac7a3f682df5b78`，Vercel Preview `dpl_DHbd3VW7Th7fPeu6tsdagutn2ofH` **READY**、來源SHA一致。[新版測試登入頁](https://steamfoot-booking-cb3bbl1ed-rock7652-2111s-projects.vercel.app/hq/login)。建置明確記錄 `isolated_database=true notifications_blocked=true migrations_skipped=true`。只沿用原自動建置一次，沒有正式發布或手動重建。
- 瀏覽器實際開啟本版後台登入頁，Email／密碼空白，沒有已登入的隔離工作階段；使用者瀏覽器另缺originating context。**實際操作驗收：受阻**，不把頁面可開、程式／單元測試或原功能驗收當作本版指南通過。不建立訊息DRAFT／排程、不發送、取消、重試或呼叫worker，無業務資料寫入、新截圖、清題或QA帳號權限變更。
- [CI 44205353979](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/44205353979)：Targeted tests、Typecheck、Changed-file ESLint成功，Full Vitest baseline仍執行中。運動共卡、音樂補課與混合選課隔離PostgreSQL檢查成功。Workers Builds整合failure，非本次Vercel指南Preview必要依賴，不宣稱所有check通過。
- 最後複查main仍為 `995bd291efbe0a6509df91d3ae955f68e41a9334`；本次同步main已發布的新文章1題、改寫0題，累積230題／15類、148題文章差異待驗，原91題指南證據保留。前台／我的工作／SPA不列現行待辦。
- PR仍draft、未合併正式站。無新增需決策的文案取捨；仍缺本版可用的隔離登入工作階段，具備後由助理只補新文章差異，不重做過往已驗交易。

main `182f70bcf160c2f5d5cfcda8afe049370d8c143c` → `995bd291efbe0a6509df91d3ae955f68e41a9334`，完整5筆提交／80檔，#1581～1585。指南草稿head `24297a3cd51d622bc0607fa45ac7a3f682df5b78`，接續同PR，不合併正式站。

- 同步main既有新增 **1題LINE-MANUAL-01**，改寫0題；此題已隨#1581／1583／1585功能上正式站，不宣稱是本草稿新寫。原草稿10題及歷史保留，整合後230題／15類、148題文章差異待核對（91題原指南證據保留、57題未找到逐題指南登入證據），清題0。
- 核對顧客管理右側發送訊息／發送紀錄、批次勾選與單人詳情入口、接收名單展開及修改對象保留文字；原側欄訊息入口移除，指南唯一頂欄不變。500位、2000字、未來90天台灣時間、逐人結果與LINE接受不代表送達均由現有文章覆蓋，不重寫一份。
- 程式保留發送／顧客讀取權限、可寫門市、顧客管理／LINE功能與身份／額度檢查；worker於讀queue前保留Preview隔離與停發。只讀新SQL及原已安裝證據，不執行migration／seed、建立訊息DRAFT、確認發送、取消／重試或觸發worker。原功能新增的cron沿main來源，不是本任務新增排程。
- #1581真正隔離登入預覽禁止確認、#1583雙人／單人帶入及紀錄、#1585／50ccda73隔離四人名單與正式四管理頁只讀smoke各依原版本保留；其他模組未逐一Hosted登入。原功能唯一正式外發另有原任務授權，本指南不重送、不清新文章待驗。
- #1582／1584課表日期輸入與切月競態修正恢復原操作，不教舊bug繞路；原合成尺寸與未登入限制保留，不宣稱真機通過。未改文案、綠金、唯一指南入口、前台／SPA退役或其他任務。
- 本地初輪有19項PGlite timestamp時效失敗（資料庫Etc/GMT-8）；以CI同條件`TZ=UTC`重跑未改斷言的完整選集，**60檔318項通過**。完整型別、指南ESLint、來源／搜尋／權限與對main空白檢查通過。不把環境失敗藏掉，也不當產品已修復。解合併衝突保留原草稿，main新增訊息權限斷言合入；未回退至main舊203題state。
- 前次完整state封存20261116；新逐題映射20261118。舊Preview缺新main及文章，依原授權同分支自動建置一次必要隔離新版，可能使用既有額度，無費率／用量不能估金額；不手動重建、不放寬保護，不發布正式站。最終CI、Preview SHA與登入檢查後補此PR，不另提交結果觸發重建。

---

## 2026-11-17 零變更複查

- Git fetch 與 GitHub main ref 均確認 `182f70bcf160c2f5d5cfcda8afe049370d8c143c`，與上次成功盤點相同；增量0提交／0檔。已對照現行指南、coverage、content-review及state基準，維持後台範圍。
- 本次新增0、更新0、增加待處理0；後台229題／15類，累積147題文章差異待驗，91題既有指南證據保留、56題在已查來源未找到逐題登入指南證據。沒有清題或重算先前驗收。
- 原草稿head `c2e630a90c0b6bda3dd3f989a18f6227d9f80de7`未改。上次CI 43778493058的Full Vitest baseline現已success；Changed-file ESLint、Typecheck、Targeted tests亦success。這是CI結果，不是登入驗收。
- 沿用原READY隔離Preview `dpl_FTaEGTgv1EA8QYSoEDh2R2q7wjCU`，SHA一致：[測試登入頁](https://steamfoot-booking-kelxxtvqm-rock7652-2111s-projects.vercel.app/hq/login)。今日實際瀏覽器確認後台登入頁、Email／密碼空白；使用者瀏覽器連線仍缺originating context。實際操作驗收受阻，未登入後台、未補截圖或任何業務寫入，不恢復停用QA帳號。
- 原碼與文案未變，未重跑已通過檢查、未新建commit、未觸發新Preview或手動重建；本次檢查日期及commit記此PR，state原成功基準保留。PR維持草稿、未合併或發布，不改其他任務／排程。
- 待補條件仍為可用的已登入隔離工作階段；具備後由助理僅核對文章差異，不重做既有交易。

---

## 2026-11-16 後台增量盤點

### 本版預覽與驗收收尾

- 精確 head `c2e630a90c0b6bda3dd3f989a18f6227d9f80de7`；Vercel `dpl_FTaEGTgv1EA8QYSoEDh2R2q7wjCU` READY，Preview（非production）。[新版測試登入頁](https://steamfoot-booking-kelxxtvqm-rock7652-2111s-projects.vercel.app/hq/login)。建置日誌明確確認 `isolated_database=true notifications_blocked=true migrations_skipped=true`，來源SHA一致；未手動重建或放寬保護。
- 實際瀏覽器已開啟本版正常「後台登入」頁，Email／密碼空白，沒有已登入隔離工作階段；使用者瀏覽器另因缺 originating context 無法連線。**實際操作驗收：受阻**，未進後台、未新增截圖、未清題，不恢復停用QA帳號，不送出取消／補登／退款、預約、扣堂或通知。不是登入通過或HTTP200驗收。
- CI [43778493058](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/43778493058) 的 Changed-file ESLint、Typecheck、Targeted tests 成功；Full Vitest baseline 尚在執行，不計為通過。運動共卡、音樂補課與混合選課隔離PostgreSQL工作流成功。外部 `Workers Builds: steamfoot-booking` 失敗，此整合不是本次Vercel指南Preview依賴，不宣稱全部check綠燈。
- 本機58檔／357項與10題來源、搜尋、權限核對通過；原指南／功能驗收按原版本保留。main最後複查仍 `182f70bcf160c2f5d5cfcda8afe049370d8c143c`，本次範圍未漏新提交。
- 本次新增0、更新10、10題新版本差異尚待登入；累積147題差異／91題已有指南證據保留／56題未找到逐題登入指南證據。229題／15類。PR維持草稿、不合併、不發布正式站。待補條件是可用的本版隔離登入工作階段；具備後由助理只補差異，不要求重做已驗交易。

main `fa179ebf8756f9c07f2daba66cef0e253d831cd2` → `182f70bcf160c2f5d5cfcda8afe049370d8c143c`，完整8筆提交／73檔（#1573～1580）。本版 head `c2e630a90c0b6bda3dd3f989a18f6227d9f80de7`，保留同一草稿，不自動合併。

- 新增0、更新10題：E06、C03、C128、D02、C112、C154、PM01、FIN01、H09、C04。仍229題／15類；147題文章差異待核對，91題原指南證據保留、56題未找到逐題登入指南證據。本輪只新增E06差異，清題0。
- E06集中四模組購買取消，原因選填、關帳後依原權限與使用／預約／來源／退款檢查處理；取消不強制補登、不執行實際退款。音樂獨立繳費逐筆原日期沖銷並保留付款。美業服務收款等不套用方案誤建例外。
- 蒸足已取消且已付款單次／套餐交易由原明細自行點「補登正確收費」，另需購買及作廢權限；原日期由後端取得，不增今日人工支出或改實點快照。不把此入口推到其他模組。
- 歸屬／基本資料在電話與LINE下方、方案之前的捲動區；蒸足固定姓名列。日期欄窄容器修正沿用原流程；診斷、預讀、精確GET檢查並行不另寫工程教學，不宣稱正式加速。
- #1574／87369a0c隔離登入111流程、40響應式與24攔截回復案例保留；#1573／1578～1580原版本登入唯讀／停用拒絕證據保留。#1576／1577僅合成action與模擬尺寸，不是登入後帳務驗收。
- 本機58檔357項通過，完整TypeScript與變更ESLint通過；10題語意差異、來源、搜尋與權限核對、對齊main的空白檢查通過。未改唯一頂欄、綠金、前台／SPA退役或其他任務／排程。
- 前次state完整封存20261115；逐題差異對照20261116。舊預覽不含本版，僅沿用既有精確分支自動建立一次必要隔離Preview，不另手動重建，不改DB、通知、migration或保護。可能使用既有額度，無用量／費率不能估金額。
- 本版CI／Preview與實際登入結果待下方收尾更新。使用者瀏覽器目前缺 originating context；不繞過登入、不恢復停用QA帳號。無業務寫入或新截圖；本版指南登入驗收未完成，不清題。I20資格限制保留。

---

## 2026-11-15 後台增量盤點（最新）

main `955ffd1d61847c37945a3bbbd2f6c1721d25b8d3` → `fa179ebf8756f9c07f2daba66cef0e253d831cd2`，8筆提交／207檔，#1564、#1566～#1572；#1565由#1566包含不重複。head `8b5bce1d077a0bbe00103460f9565e36692d5082`、tree `be2f0ca50eabb94a507ad861e00738e366684e63`。

- **新增0題、更新21題**：C04、H03、H04、C03、C127、C128、D03、D04、D09、PLAN-SESSION-ADJUST、PM01、BEAUTY05、C129、M01、H01、AGR02、I12、I20、CG01、C135、LN01。共229題／15類；同步coverage、content-review與state，前次state封存20261114。
- 顧客總覽直接基本資料與原列歸屬；全部紀錄統一日期／方案／類型；音樂期別收款歸指定方案。方案卡保留購買日／金額／可預約／期限／格子，移除重複合計；操作在原卡下方。送出／未知時不能搜尋／翻頁／收合卸載編輯器。蒸足移除直接剩餘，統一補登／部分註銷／更正；調整原因選填，改期限與整份註銷仍必填，按原數量更正不刪原歷史。
- 健康追蹤九項／曲線30筆與完整歷史分清；LINE管理由總覽進入。只讀篩選自動、清除捨棄隱藏草稿、重貼同詞仍查；儲存／下載／交易仍明確操作。蒸足首次體驗30個台灣日曆天內首次開卡跨月回原體驗批次，續卡依付款期去重；不改交易收入日期。
- **146題文章差異待核對：91題原指南證據保留，55題未在已核對來源找到逐題指南登入證據**，不是146項功能沒驗。原141加H03／H04／C128／M01／C135，清除0。[逐題對照](https://github.com/rock7652-beep/steamfoot-booking/blob/docs/operation-guide-audit-20261012/docs/operation-guide-acceptance-reconciliation-20261115.md)。I20資格限制保留，不重做舊交易。
- #1564 f9f7af56登入31案與舊65ecd1b5交易28案分開；#1566 469fbe62登入81案；#1569 717641c7登入171案（中斷寫入攔截未送後端）；#1567分析／使用者回報、#1568／1570代表正式唯讀篩選及#1572日期格回歸均保留原範圍。#1571曾回滾，#1572更正已正式發布；不把舊bug寫成教學，不宣稱所有首次秒開或iPad真機通過。
- 本機 **61檔313項通過，1檔14項依原條件略過**；完整TypeScript、差異指南／測試ESLint、21題來源連結／搜尋／權限與數量一致性檢查通過。整合首輪5項舊計數／手動查詢／健康日期文字斷言失敗，已保留原草稿測試與main新增C04跨模組斷言並對齊新步驟，未削弱權限或日期護欄。main原日誌EOF空白只保留原證據，差異相對本輪main whitespace成功。前版fc893096的CI #43532666765已全成功，不當本版結果。
- 只維護後台，綠金、唯一頂欄及退休範圍不改。精確指南分支、雙隔離DB、通知封鎖、migration前退出及圖片封裝保留；舊Preview不含新內容，集中本機檢查後讓同分支自動建立一次必要新版，可能用既有CI／Vercel額度，無費率用量不能估金額。不手動重建，不改保護／預算／其他任務與排程，Cloudflare非本次Preview必要依賴。
- **實際操作驗收：受阻**。本機Browser缺originating context；雲端起始沒有已登入分頁。新版正常入口已實際顯示蒸管家後台登入與空白Email／密碼欄，沒有Vercel保護牆，但缺已登入的隔離後台工作階段。未新增後台截圖、清題、正式顧客或送預約／共卡／扣堂／收款／通知，不執行migration或seed，不合併正式站。最終CI／Preview精確SHA與實際存取結果補此PR，不再回寫觸發建置。

### 本版最終部署與實際驗收結果

- head `8b5bce1d077a0bbe00103460f9565e36692d5082`、tree `be2f0ca50eabb94a507ad861e00738e366684e63`。**Preview dpl_9FUzvQqR71o3De7TzqN1WjCJVUMv READY**，來源SHA吻合。[新版系統預覽登入頁](https://steamfoot-booking-m2qvexpze-rock7652-2111s-projects.vercel.app/hq/login)。建置日誌已核對 `[operation-guide-preview] isolated_database=true notifications_blocked=true migrations_skipped=true`。同版只自動建置一次，無手動重建或分享／保護變更。
- **自動盤點完成；實際操作驗收：受阻。** 正常瀏覽器已看到蒸管家後台登入、空白Email／密碼與登入按鈕，未停Vercel保護頁；缺已登入且確認隔離的工作階段，未填憑證或要求非互動接手，未進後台核對新文章／入口、未新增截圖或清題。歷史指南與功能驗收不撤銷，只缺後續指南差異，不重做交易。
- 本機61檔313項通過，原1檔14項略過；完整型別、差異ESLint、21題搜尋／權限／來源及state一致性成功。[本版CI #43657087970](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/43657087970)狀態：Targeted tests=success；Changed-file ESLint=success；Typecheck=success；Full Vitest baseline=in_progress。其他檢查：Workers Builds: steamfoot-booking=failure；postgres-integration=skipped；scope=skipped；sports-shared-card-postgres=success；mixed-enrollment=success；music-makeup-postgres=success。不把略過／進行中當通過，不將Vercel當所有provider成功。
- 未新增正式顧客或執行預約／共卡／扣堂／收款／通知、migration／seed；未改其他任務／排程或正式規則。PR保持草稿、未合併正式站。本次存取與CI結果只記此PR，不再為結果推commit觸發建置。

下一步由我在具備已登入隔離後台工作階段後，按逐題對照成組補驗未涵蓋差異；目前待補條件是可用的隔離登入安排。

---

## 2026-11-14 後台增量盤點（最新）

main `d82a5e32d02212eaaaa2aee94e454244da085063` → `955ffd1d61847c37945a3bbbd2f6c1721d25b8d3`，18筆提交／84檔（#1562、#1563）。本版 head `fc8930969bfb4fd9636aca990e1a1d69caae3f7f`，tree `eb5158bfb4f89011a58604f9d0c54c9495b6ac57`。

- 新增 **0題**，更新 **10題**：D03、D04、D09、PM01、PLAN-SESSION-ADJUST、BEAUTY05、C129、C114、C169、BEAUTY01。後台 **229題／15類**。
- 四模組方案卡管理集中右側「⋯」；蒸足使用紀錄、更正返還、調整期限與調整剩餘堂數；音樂／運動補登／註銷堂數、美業補登已服務／註銷次數；加入老師／教練／技師前移顧客標頭。搜尋詞及原文同步，單位、原因必填差異與權限保留，唯一頂欄與綠金不改。
- 讀取預備／批次與計時修正不另造教學，不宣稱首次秒開。#1562最終7ac9eaf四模組登入證據、#1563的136683f卡片20案、aa74e8e預讀17案及c931fa45蒸足計時／授權守門均保留各自版本，不標成本版指南已驗。
- 累積 **141題文章差異待核對**（原139加D04／D09，清除0）；**87題原指南通過證據保留，54題未找到逐題指南登入證據**。不是141項功能沒驗，不要求重做已驗交易。按13類／角色成組核對，I20資格限制另留。[逐題對照](https://github.com/rock7652-beep/steamfoot-booking/blob/docs/operation-guide-audit-20261012/docs/operation-guide-acceptance-reconciliation-20261114.md)
- 本機 **52檔241項指南**及 **5檔100項相關測試**通過，兩組含重疊不相加；完整TypeScript、差異指南ESLint、10題實際搜尋／權限與語義差異查核、whitespace通過。state更新後舊日期／139題快照的兩項斷言未同步而失敗；已對齊本輪基準，保留全部護欄並追加歷史待驗不清除、141題映射一致性斷言，最終52檔241項重跑通過。未增刪測試案例或降低斷言。
- 前版4fdad11c的CI #43335007125現已核實全部成功（Full Vitest／Targeted／Typecheck／ESLint）；Sports、Mixed及Music也成功。Workers另一整合仍失敗，不計通過，不是本次Vercel路徑；新版CI另核對。
- 原Preview不含新main與改文，更新同分支自動建立必要新版；保留精確分支、雙隔離連線、通知封鎖、migration前退出及原圖片封裝。可能使用既有CI／Vercel額度，缺用量及費率不能估金額；美業入口固定「加入為技師」的文字更正與state測試同步另產生第二個不同head自動預覽；原db4f5a10版本不作最終驗收。不手動重建同版本、不改保護／預算／其他任務或排程。
- **實際操作驗收：受阻**。本機Browser缺 originating context；雲端起始沒有已登入分頁。實際正常開啟最終Preview已顯示蒸管家「後台登入」、空白Email／密碼及登入按鈕，沒有停在Vercel保護頁，但缺已登入且確認隔離的後台工作階段。歷史通過保留，只核對新版文章差異，不要求重做已驗交易。新後台截圖0張，未新增正式顧客、送預約／扣堂／收款／通知或migration，不合併正式站。

### 最終部署、CI與本次實際存取

- 最終 head `fc8930969bfb4fd9636aca990e1a1d69caae3f7f`、tree `eb5158bfb4f89011a58604f9d0c54c9495b6ac57`。**Preview dpl_DXhKExyifkNF6zzAZiiSEQpR9aZj READY**，Git來源SHA吻合；[本版系統預覽登入入口](https://steamfoot-booking-ckgax5fm0-rock7652-2111s-projects.vercel.app/hq/login)。建置日誌確認 `isolated_database=true notifications_blocked=true migrations_skipped=true`。
- 修正美業固定按鈕文案與更新原state快照斷言，為第二個不同head自動建置；沒有重建同一版本。db4f5a10中間版不作最終指南驗收。最終本機52檔241項指南、5檔100項相關測試（有重疊）、完整TypeScript再次檢查、差異ESLint、搜尋／權限與資料一致性檢查成功。
- [新版CI #43532666765](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/43532666765)：Targeted tests、Changed-file ESLint、Typecheck成功，**Full Vitest baseline仍執行中**。Mixed、Sports PostgreSQL與Music PostgreSQL成功；Workers Builds仍失敗，不能宣稱全部檢查全綠。
- **自動盤點完成；實際操作驗收：受阻。** 已用瀏覽器觀察最終URL的「後台登入」頁，無Vercel保護牆，未有已登入的隔離後台工作階段。因此沒有後台搜尋／全文／返回／角色及本輪改文的登入實測、沒有新截圖或清題；不能用部署、程式或測試代替。原#1250／#1275／#1538／#1562／#1563各自證據保留。
- PR維持草稿，未合併正式站；未新增正式顧客、發通知或送出預約、共卡、扣堂、收款、migration、seed，未更改其他任務／排程、部署保護或預算。本次實際完成狀態記此PR，不為結果回寫另觸發部署。

下一步需要可用的已登入隔離後台工作階段，再由我按逐題表成組補驗本次未涵蓋差異。

---

## 2026-11-13 後台增量盤點與逐題驗收證據對照

main `4890c518b2f3503b7d7ab6911ac7e95c9f4e9c9a` → `d82a5e32d02212eaaaa2aee94e454244da085063`，10筆提交／222檔，#1552、#1554～#1561；#1553被取代，不重算。head `4fdad11c524547c96930dcb839876f705cc622a9`、tree `9ee0fe7014aad871edd02dec2d525e02c67e0f87`。

- **新增0題、更新9題**：C108、C114、C163、C169、C172、C173、C176、C129、C181。229題／15類。授課資格與方案計酬兩分頁、固定費用每場一次、已售教師約定保留；收費就地同欄衝突、排序目前篩選全部結果、舊OPEN明確原方案項目及完整方案預讀，依實際來源更新，未改規則或入口。
- **原138題已逐題對照完成**；新增C163入口差異後139題／13個分類。87題有#1250使用者確認或#1275登入指南證據，52題未找到上述逐題指南證據；不是139項功能沒驗。歷史通過不撤銷；有後續正文／入口／權限差異者只補差異。沒有可直接標成目前全文／權限完全相同的文章，清題0。不為指南重新購課、扣堂或付款。#1538Hosted只支持原版本同科目及舊卡核對，不當後續多科目新版已驗。
- 完整逐題表及JSON：[證據對照](https://github.com/rock7652-beep/steamfoot-booking/blob/docs/operation-guide-audit-20261012/docs/operation-guide-acceptance-reconciliation-20261113.md)。按原ID、當時證據、目前變更欄位列示；未變共用搜尋／全文／返回骨架沿用#1275，不逐題重跑，I20資格限制獨立保留。
- 本機52檔／241項、完整TypeScript（8GB）、差異指南ESLint及whitespace通過。首輪一項Preview組合測試在並行時5秒逾時，以2workers及15秒上限完整重跑通過，未改斷言或移除測試。前版CI #43125903782已核實成功，不當本版結果。
- 前次state完整封存20261112，coverage/content-review與state同步；只維護後台。最新Framework／十情境按範圍核對；前台／我的工作／SPA封存不列待辦。原雙DB、migration前退出、通知封鎖、圖片建置前封存及唯一頂欄入口保留；合併package同時保留main新teaching-preview護欄。不執行migration、seed、正式資料、通知或其他任務排程。Cloudflare非本次Vercel指南Preview必要依賴，不宣稱Workers已修復。
- 既有Preview不含新版；已告知必要同分支自動建置可能使用既有額度，無費率用量無法估金額；不手動重建、不放寬保護、不建立公開分享。最終CI／Preview及登入結果另記此PR，不再為結果回寫建置。



### 最終版本與本次實際存取

- head `4fdad11c524547c96930dcb839876f705cc622a9`、tree `9ee0fe7014aad871edd02dec2d525e02c67e0f87`；部署 **dpl_Fq7fATcjVhkga6mN1YkGSiUUftPu READY**，來源SHA匹配。[新版系統測試登入入口](https://steamfoot-booking-n0k92eoif-rock7652-2111s-projects.vercel.app/hq/login)。既有隔離／通知停發／migration前退出及圖片封裝護欄保留，未手動重建。
- **自動盤點完成；本次新增差異的實際操作驗收：受阻。** 瀏覽器起始沒有已登入分頁；新版直接顯示蒸管家「後台登入」與空白Email／密碼欄，沒有停在Vercel保護頁。未有已登入且確認隔離的工作階段，因此未操作後台、未補截圖或清新差異；不要求非互動輸入密碼。這不撤銷#1250／#1275／#1538既有驗收，139題不是139項功能未驗。
- 本版[CI #43335007125](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/43335007125)：Changed-file ESLint=success；Targeted tests=success；Full Vitest baseline=in_progress；Typecheck=success。本機52檔／241項、完整型別與差異ESLint通過，無新業務交易。外部Workers檢查失敗，main d82a5e32亦有同項失敗，未宣稱修復或全部檢查綠燈。
- 原草稿保持draft，未合併正式站、未執行migration、未新增正式顧客或發實際通知，未改其他任務排程。

下一步需可用的已登入隔離後台工作階段，由我按逐題表只核對未涵蓋差異，不從頭重做已驗功能。


---

## 2026-11-12 驗收證據沿用更正

使用者提醒先前已驗收，已重新核對原PR，不能把本次瀏覽器沒有登入工作階段寫成全部功能未驗。

| 證據 | 已完成、可沿用的範圍 | 仍待核對的差異 |
|---|---|---|
| #1275，d759ee1c，26題登入後唯讀驗收 | 當時指南搜尋、全文、返回、角色與模擬尺寸；原通過保留，SPA題後續退役不重列待辦 | 後續文章改文與新入口不能自動算通過；不重跑未改共用外框 |
| #1538 隔離Hosted紀錄，docs/qa/course-subject-entitlement-20261110.md | 真實OWNER登入、同科目合計、指定／開放扣堂、防重送、原卡返還及當時舊卡科目核對 | 後續#1544多科目範圍、新版C181文章的搜尋／內容／角色尚無本版登入證據；不將舊QA SHA當新整合版驗收 |
| audit-state priorUserAcceptance／#1250 | 既有使用者確認保留，不撤銷歷史通過 | 後續修訂只補差異，不能聲稱147題或138題全未驗 |

138是「累積修訂文章尚待差異驗收」的帳面數，不是138項功能未驗，也不是要求使用者逐題從頭驗。此次先修正證據說明，不在尚未逐題完成映射前任意降低總數；未清題、不重建、不合併。需要後續把每個待驗ID對照其最後修訂與適用的真實操作證據，僅未涵蓋差異保留為補驗。

下一步由我完成138題的版本／證據逐題映射，產出最小補驗清單與可核實的更正題數。

---

## 2026-11-12 後台增量盤點

main `c4443133bf1998b4293868ca0284a078d8dc1d36` → `4890c518b2f3503b7d7ab6911ac7e95c9f4e9c9a`，70筆提交／436檔，#1538、#1541～#1551；GitHub compare只有前300檔，已用git核對完整差異。

- 新增1題 **C181 舊通用課卡科目待核對**；更新15題 **C03、C117、C123、C127、C129、C153、C172、C173、C177、C179、E10、F04、PLAN-SESSION-ADJUST、PM01、REF01**。229題／15類，138題待實際驗收；前台／我的工作與SPA僅封存。
- 同科目合計與一次一張、多科目明確快照；舊卡核對限OWNER／ADMIN加plans.edit／wallet.read／customer.read，保留餘額、效期與歷史，未知科目不猜測。日期格最多10格、共用整份進度與點數明細；同日補登先核對，蒸足更正返還原因必填、限未綁預約手動紀錄。不改營運或扣堂規則。
- 收費依項目分組、音樂期課仍單科目；原格子下方調整期限／註銷、推薦碼同頁；既有共用電話更正、首次登入後台判讀、LINE通知與登入證據分開、提領原因選填。
- 本機57檔／278項指南及相關回歸、完整TypeScript（8GB heap）、差異指南ESLint與whitespace通過；前版完整CI #42929969649已核實成功，不當成本版全套結果。保留原草稿成果，解三份指南衝突後重驗，前次完整state封存20261111、兩份文件同步。
- 本版head `7d1d3fcd74f04bf3c18808540fc2a776254f17ff`，tree `589e016ad7b79fca977bd191a45365fa66d91ea0`。沿用同分支自動Preview，不手動重建、不建立公開分享或放寬保護。已核對雙DB隔離、migration前退出、通知封鎖及原打包護欄；新增多科目migration只核對來源，本輪未執行migration／seed／業務交易，不改其他任務或排程。可能消耗既有CI／Vercel額度，無費率用量無法估金額。
- **自動盤點完成；實際操作驗收尚未完成。** 本版CI、Preview來源SHA及實際瀏覽器結果待部署後補記於本PR，不為結果回寫另建置。既有隔離登入缺口未清題，新後台截圖0張；不以功能PR的Hosted／fixture、程式、測試或HTTP200替代登入驗收。PR維持草稿，未合併正式站。



### 本版隔離Preview封裝修復

- 初版head `7d1d3fcd74f04bf3c18808540fc2a776254f17ff` 的部署 `dpl_ryUtcRH713xYqnU3X2VSbRShzkFp` 因middleware253.47MB超過250MB失敗；postbuild剪裁trace仍遭平台重新追蹤驗收圖片。
- 修正版head `d0cdb76092c8250e80e3bdd3e5a17d66ad2842a3`、tree `5aa1627d0a10b5f9fbdba5620a4b51740654999a`。僅既有指南隔離分支／專案的prebuild把artifacts圖片用既有byte-exact備份程序封存到建置根目錄外；保留原Git檔、public圖片、JSON證據、PostgreSQL引擎、雙DB與通知護欄，正式與其他分支略過。
- 修復後58檔／286項測試、完整TypeScript及ESLint通過；精確作用域拒絕、圖片備份恢復與公開資產保留已測。必要新版由同分支自動建置，不手動重跑同一版本，不調整費用／保護或其他任務。


### 最終交付與實際操作驗收

- 最終head `d0cdb76092c8250e80e3bdd3e5a17d66ad2842a3`、tree `5aa1627d0a10b5f9fbdba5620a4b51740654999a`。Preview **dpl_F3AiGXAQTVCAD87M4x1HT4qcgqj2 READY**，來源SHA精確吻合。[新版系統測試登入頁](https://steamfoot-booking-linhdb5v6-rock7652-2111s-projects.vercel.app/hq/login)。建置前617張artifacts驗收圖片封存到建置根目錄外，原git與公開runtime資產保留；修復後正常部署，未手動重跑同版本。
- **自動盤點完成；實際操作驗收：受阻。** 本次瀏覽器起始無已登入分頁，新版正常載入蒸管家「後台登入」、空白Email／密碼及登入按鈕，未停在Vercel保護頁；沒有已登入且確認資料隔離／通知封鎖的後台工作階段，因此未登入、未要求非互動輸入密碼、未操作資料，未補後台截圖或清題。桌機／iPad的搜尋、全文、返回、角色與C181核對流程仍未通過，138題保留。
- 修復後本機58檔／286項、完整TypeScript、差異指南與打包ESLint及whitespace通過。前版CI #42929969649已成功（16537項通過／297略過），不冒稱本版結果。本版[CI #43125903782](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/43125903782)最新各工作：Changed-file ESLint=success；Full Vitest baseline=in_progress；Targeted tests=success；Typecheck=success。音樂 #43125903726、運動共卡 #43125903834、混合 #43125903620 隔離DB工作流成功，不替代本版指南登入驗收。
- Workers Builds失敗，main `4890c518`也有同項失敗；未查明或修復Workers，不把Vercel成功當所有檢查通過。PR維持草稿，未合併正式站；未新增正式顧客、發實際通知、改規則、執行migration或變更其他任務排程。

下一步需由使用者確認可用的隔離後台登入安排，再由我接續實際操作驗收。


---

## 2026-11-11 同版零變更複核

- 重新讀取main，仍為 `c4443133bf1998b4293868ca0284a078d8dc1d36`，與上次成功盤點及audit-state相同；本次新增提交0筆、新增文章0題、更新文章0題。後台228題／15類、135題待實際驗收均保留，前台／我的工作維持歷史封存。
- 原草稿head仍 `4e32038f05ad2094f6e83b102563fff277e38c53`；未新增commit、重跑測試、重建Preview或刷新base。此節記錄本次檢查commit，避免重複盤點。
- 最新CI #42929969649：Typecheck、Changed-file ESLint及Targeted tests成功；Full Vitest baseline仍執行中。最新音樂 #42929969615、運動共卡 #42929969675、混合排課 #42929969618 隔離DB工作流均成功，不替代指南登入後操作驗收。
- 既有Preview `dpl_CktXTRp57vuL3pmWkundMdQTBLdN` 維持READY，來源SHA精確匹配草稿head。[系統預覽登入頁](https://steamfoot-booking-mfvf7wr01-rock7652-2111s-projects.vercel.app/hq/login)本次瀏覽器正常顯示「後台登入」、空白Email及密碼欄；沒有已登入隔離工作階段，未登入或提交資料。
- **自動盤點完成；實際操作驗收：受阻。** 清題0題、新後台截圖0張；未合併正式站、操作營運資料、外發通知或改動其他任務／排程。

下一步需由使用者安排已登入且確認資料隔離、通知停發的後台測試工作階段，再由我接續實際驗收。

---

## 2026-11-11 後台增量盤點

main `5b9e9264c4179776616e0548fbd6cd37e08957fc` → `c4443133bf1998b4293868ca0284a078d8dc1d36`，52筆提交／260個異動檔案，#1530～#1537、#1539、#1540；不納入未合併#1538。草稿head `4e32038f05ad2094f6e83b102563fff277e38c53`。

- **新增1題C180、更新19題**；後台228題／15類、135題待實際操作驗收。新增題教後台核對同電話學員查看，不能按電話合併身分或授予其他孩子交易、健康或修改權限。
- 更新C127、C129、C132、C134、C104、C108、C109、A04、C03、D03、F04、C141、C144、C150、I22、C173、C177、LN01、BEAUTY01。含main已改文章的來源核對與必要補充，不重複新增。原131題保留，本輪加入需重驗者去重135題，未清題。
- 純指定課及音樂／運動空間不限名額，混合／開放課仍依總名額；保留權益、撞期、角色與資源占用。運動一般單次可安排1–53週、體驗一堂；四模組後台補登不自動完成、收款或扣堂。顧客總覽、LINE身分直達、可用／預約保留、方案格子及本次用量文字依程式核對。
- 同電話獨立新文，不在C109排課文混放；修正該題舊指定名額例子。前台與我的工作只封存，不補前台文章或入口。綠金與唯一頂欄入口保留，未改規則、通知、其他任務或排程。
- 本機56檔／273項測試通過，34檔指南差異ESLint、whitespace及完整TypeScript通過。型別首輪記憶體壓力中止，完成client生成後以8GB heap重跑成功，沒有刪除檢查。前版CI #42726822516已核實完整成功（1742檔通過／33檔跳過），不冒稱本版結果。
- state記錄新main，前次完整狀態封存20261110，兩份coverage/content-review同步。Core兩份migration只核對來源，本輪未執行migration、seed或手動workflow。保留精確隔離分支、雙DB、migration前退出及通知封鎖。舊預覽不含新文，同分支自動建置必要新版；可能使用既有CI／Vercel額度，無用量費率不能估金額。不手動重建、不放寬保護或建立公開分享，Cloudflare非本次指南Preview必要依賴。
- **自動盤點完成；實際操作驗收：受阻。** Preview `dpl_CktXTRp57vuL3pmWkundMdQTBLdN` READY，來源精確匹配 `4e32038f05ad2094f6e83b102563fff277e38c53`。[新版系統測試登入頁](https://steamfoot-booking-mfvf7wr01-rock7652-2111s-projects.vercel.app/hq/login)正常顯示蒸管家「後台登入」、Email、密碼與登入按鈕；沒有停在Vercel保護頁。瀏覽器起始無既有分頁，沒有已登入且確認資料隔離／通知封鎖的後台工作階段，因此未登入、未建立帳號、未要求使用者在本次非互動檢查輸入密碼。
- 登入後桌機1366px／寬螢幕及iPad1024×768／768×1024的搜尋、全文、返回、角色與新文流程尚未實測；不以功能PR的Hosted／fixture、測試或HTTP200清題。新後台截圖0張、清題0題，135題保留。未核准集中查看、恢復登入、補登、排課、扣堂、收款或發通知。
- 最新[CI #42929969649](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/42929969649)的Typecheck、Changed-file ESLint及Targeted tests成功，Full Vitest baseline仍執行中，不宣稱全套通過。較早同head CI #42929701228因base刷新被取消，非測試失敗；同head先前音樂／運動共卡／混合隔離DB工作流已成功，新base觸發的工作流另行執行。未手動重跑或建立第二個Preview。
- 外部Workers Builds仍失敗，本輪main `c4443133`也有同名檢查失敗；未查明／修復其原因，不將Vercel成功當作Workers通過。PR維持草稿，未合併正式站。

下一步需由使用者安排可用的隔離測試後台登入工作階段，再由我接續實際操作驗收。

---

 2026-11-10 後台增量盤點

main `5d3b784e1a27f3cdcd70b37f3bc80272519fccd8` → `5b9e9264c4179776616e0548fbd6cd37e08957fc`：完整26筆提交／187個異動檔案，#1523～#1529。草稿head `4c55784677d920cce1fbc5946a272b8475a40fda`，保留原草稿累積成果，未開新PR、不自動合併。

- 新增0題；更新12題：A05、A15、A16、C03、C04、D03、LN01、C144、C172、C173、C177、C179。
- 後台227題／15類，去重131題待登入實際操作驗收。這12題已在待驗集合；未清題。會員／我的工作與SPA維持封存。
- 蒸足：整月統計口徑、逐人原列收款／取消、⋯改用方案與撤回、體驗後新購下次使用、顧客分頁與翻頁、總覽方案、LINE管理所在分頁。
- 音樂／運動：一般開放課「同時安排固定學員」、共用總名額、固定系列延續、學員請假只釋出名額；運動原固定名單與自由選課分別核對權益。一般單次／固定課不要求先選收費方式，體驗仍核對收費。保留草稿先排後付、版本衝突、歷史與防重敘述。
- 更新兩份coverage/content-review及audit-state；前次來源狀態封存20261107（11/8、11/9無main變更複核僅記PR）。不改入口、綠金、規則、通知、其他任務或排程。
- 本機66檔／404項測試通過；10檔指南差異ESLint、完整TypeScript與whitespace通過。TypeScript首輪預設heap不足，以原CI同等6144MB重跑成功，未縮減檢查。
- 原預覽不含新版本；已授權的同一隔離分支自動建置一次，保留雙DB隔離、migration前退出、通知封鎖與build-only打包護欄。不手動重建／公開分享／變更保護或預算，可能使用既有CI／Vercel額度，無用量費率不能估金額。Cloudflare非此次指南Preview必要依賴。
- **自動盤點完成；實際操作驗收：受阻。** 新版[系統測試登入入口](https://steamfoot-booking-c77zuh7rr-rock7652-2111s-projects.vercel.app/hq/login)已能直接顯示蒸管家「後台登入」及Email／密碼欄，這次沒有轉至先前的Vercel保護頁。但瀏覽器起始無既有分頁，未有已登入、確認資料隔離／通知封鎖的後台工作階段；本次沒有要求輸入密碼或建立帳號，因此未進入後台。沒有通過搜尋、全文、返回、角色或桌機／iPad實際操作；新後台截圖0張、清題0題，131題保留。不以功能PR的Hosted／fixture、HTTP200或source review替代。
- Preview部署 `dpl_A8LNXvpdeCejaDs9SkWuRsz2SGXV` **READY**，精確來源 `4c55784677d920cce1fbc5946a272b8475a40fda`；沿用原專案隔離設定，未手動重建、放寬存取保護或新增分享連結。只讀核對了登入頁，沒有新增顧客、送出預約、收款、扣堂或通知。
- [CI #42726822516](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/42726822516)：Typecheck、Changed-file ESLint與Targeted tests成功；**Full Vitest baseline仍執行中，不宣稱全套通過**。音樂 #42726822137、運動共卡 #42726821776、混合排課 #42726821838 的隔離DB工作流均成功；這些不替代本版指南登入驗收。
- 外部「Workers Builds: steamfoot-booking」失敗，本次核對main `5b9e9264` 也有同名檢查失敗；只確認既有同項狀態，未查明或修復其原因，未停用檢查。Vercel Preview成功不代表Workers通過。PR仍為草稿且未合併正式站。

下一步需由使用者安排安全的隔離測試後台登入工作階段，再由我接續實際操作驗收。

---

 2026-11-09 零變更複核

- 重新核對 main，仍為 `5d3b784e1a27f3cdcd70b37f3bc80272519fccd8`，與11/8檢查相同：新增提交0筆、新增文章0題、更新文章0題。對照系統指南、coverage及content-review，無新功能／介面／權限／規則差異；目前後台227題／15類、131題待實際驗收全數保留，前台與SPA仍封存。
- 本次檢查日期與完整commit記在此節，repo state的最後盤點main仍正確，不另推同內容commit或建立重複預覽。草稿head維持 `b3ff67fbac24a32f98bc9aed19f08f2f4d6b47fb`，CI #42316602127已成功；本輪未重跑測試或宣稱新一輪測試。
- 重驗部署 `dpl_5dZP3LSsmYNzPiabJvABweNcoe1a` 為READY且SHA匹配。[既有測試登入入口](https://steamfoot-booking-gwh401fws-rock7652-2111s-projects.vercel.app/hq/login) 正常開啟後仍轉至「Login – Vercel」，未進入蒸管家後台。**實際操作驗收受阻，清除待驗0題，新後台截圖0張**，不以部署或CI代替登入操作。
- 未改文章、搜尋詞、入口、綠金樣式、正式資料、通知、營運規則、其他任務或排程；未合併正式站。主線盤點可正常完成，僅實際畫面驗收仍受存取限制，不因此停止主線盤點。

下一步仍需具正常存取權、已登入且確認資料隔離／通知停發的測試工作階段，才能接續畫面驗收。

---

## 2026-11-08 零變更複核

- 已重新讀取GitHub main ref，仍為 `5d3b784e1a27f3cdcd70b37f3bc80272519fccd8`，與上次成功盤點相同：新增提交0筆、新增文章0題、更新文章0題。對照目前指南及兩份coverage／content-review，沒有新增功能、介面、權限或規則差異。
- 原227題／15類、131題實際操作待辦完整保留，前台／我的工作及SPA仍封存。本次不改文章、搜尋詞、截圖、入口或樣式；沒有新內容缺漏可補，不以既有存取阻擋重算新題。
- 本次檢查commit與日期記於本節，repo state JSON的已盤點main基準仍正確；不為更新檢查日期另推commit觸發同內容CI／Vercel重建。下次從此相同main比較，避免重複。
- 草稿head仍 `b3ff67fbac24a32f98bc9aed19f08f2f4d6b47fb`。重新核實完整CI #42316602127成功（16237項通過、267項略過），型別、ESLint與針對性測試成功；取消的較舊同head CI是base刷新所取代，不視為失敗。
- 重用部署 `dpl_5dZP3LSsmYNzPiabJvABweNcoe1a`，READY且來源SHA匹配；[既有測試登入入口](https://steamfoot-booking-gwh401fws-rock7652-2111s-projects.vercel.app/hq/login)。本次正常瀏覽器存取仍轉至「Login – Vercel」，沒有進入蒸管家登入頁或隔離後台。**實際操作驗收受阻，0題清除、新後台截圖0張**；不以CI成功代替登入驗收。
- 未變更正式站、正式資料、營運規則、通知狀態、部署保護、其他任務或排程；source盤點仍可正常完成，不將僅畫面驗收受阻視為全盤點無法執行。

下一步需正常存取、已登入且確認資料隔離／通知封鎖的測試工作階段，才能接續既有131題畫面驗收。

---

後台操作指南增量盤點，維持同一草稿，不合併正式站。

2026-11-07：main `326a70f1f7f938aed2d3c581d696ade6f113924f` → `5d3b784e1a27f3cdcd70b37f3bc80272519fccd8`，完整9筆提交（#1520、#1521）。
- 新增0題，更新3題：I11「總部怎麼查看一筆資料是誰、何時做了什麼操作？」、I12「總部如何查各店操作與登入紀錄？」、ADD02「共同商品與附加項目如何調整、收款或退款？」
- 草稿共227題／15類，131題待實際操作驗收；原130題加本輪修訂所需待驗，去重後未清題。前台／我的工作及SPA維持封存。
- HQ操作清單直接顯示對象、動作及可靠前後差異，不再展開事件；有關聯時點操作人姓名查當次登入。店主有限紀錄與單筆歷史視窗保留原入口及授權，未擴大HQ權限。
- 商品收退款以本次實際金額判讀，不推測逐項退款。舊紀錄只在同店原憑證、收支單、金額、方向、操作人及商品單歸屬核對吻合時唯讀補品項；目前姓名不當作當時快照，不查現在購物車猜歷史，不覆寫原紀錄。
- #1521是儲存SQL空值的runtime誤判修正，保留真實版本衝突與跨店護欄，不改運動收費規則；既有C172步驟仍適用，不重算文章更新。
- 累計草稿與完整歷史見 docs/operation-guide-coverage.md、docs/operation-guide-content-review.md及state JSON。前次成功盤點封存 docs/operation-guide-audit-state-20261106.json，本次基準已記錄，避免重複。

本版head `b3ff67fbac24a32f98bc9aed19f08f2f4d6b47fb`，tree `ea58fe6a89281813a02a829cbacca0e779970c55`：
- 本機56檔／287項指南與相關來源測試、完整TypeScript、差異來源ESLint與whitespace通過。同步更新已失效的舊按鈕文字測試，核對現在以操作人姓名互查登入，未恢復舊UI。
- 前版11/6完整CI #42135872721已成功：16199項通過、261略過；不能當成本版全套結果。本版[CI #42316602127](https://github.com/rock7652-beep/steamfoot-booking/actions/runs/42316602127)：針對性測試、Typecheck與Changed-file ESLint通過，Full Vitest baseline已完成成功（11/8重新核實），型別、針對性測試及ESLint也成功；實際操作驗收仍另列。\n- 本版Preview已READY，部署 `dpl_5dZP3LSsmYNzPiabJvABweNcoe1a`，來源精確匹配head `b3ff67fbac24a32f98bc9aed19f08f2f4d6b47fb`。[測試登入入口（需Vercel權限）](https://steamfoot-booking-gwh401fws-rock7652-2111s-projects.vercel.app/hq/login)。不為結果回寫再觸發建置。
- 維持綠金及唯一頂欄入口。依Framework與情境02／05／06／07／08／09／10核對；01不宣稱效能改善，03／04不提交業務交易。桌機1366px／寬螢幕及iPad1024×768／768×1024的指南搜尋、全文開合、返回及角色驗收尚未通過。
- 保留精確指南分支、雙隔離連線、migration前退出、通知封鎖，以及11/6已修復的Preview專用build-only打包護欄。未更改其他任務、排程、部署保護或預算；Cloudflare非本輪依賴。原Preview不含新文章及本輪main，需此版本自動Preview；可能使用既有GitHub／Vercel額度，缺費率及用量無法估金額，不手動重建。

實際操作驗收：受阻，131題保留。連接本機瀏覽器缺來源工作階段，雲端起始沒有已登入分頁；正常開啟本版 `/hq/login` 已觀察轉至「Login – Vercel」，尚未到蒸管家登入頁或系統後台。不使用公開保護繞過，不以HTTP200、測試或其他功能PR的fixture取代登入後操作。新後台截圖0張，未新增正式顧客、儲存方案、排課、收退款、核發獎勵或發實際通知，也未觸發手動安裝workflow／執行migration。

下一步需安排具Vercel正常存取權、已登入且確認資料隔離／通知停發的測試工作階段，才能接續本版實際畫面驗收。
