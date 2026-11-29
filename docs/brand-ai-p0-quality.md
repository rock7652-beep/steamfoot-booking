# STEAMFOOT AI Agent P0 品質修復與發布審查

狀態：原 Draft PR #1602 已推送；P0 及共用品質評估入口本機驗證通過。未合併、未部署、未安裝遠端 migration、未進行真實模型評估。共用環境設定與首次 CI 入口安裝仍待完成。
基準：main `99adf9097d76aeb42d1a9bafd4b29f857698dea7`；支線 `fix/brand-ai-p0-quality`。
原則：**事實由工具提供，表達交給模型。** P0先修現有核准來源與生成管線；P1工具呼叫只做設計。

## 最新授權（取代下方舊測試額度）

開發與正式客服分開：開發每日100次／並行1／同批US$1，initial35題最多70次，必要重測最多30次；所有SHA累計不重置。正常同日完成，正式客服每日20次不變。工程與一次性操作統一見 `docs/brand-ai-quality-environment.md`；下方US$0.10、每日20次與正常跨日記載保留為前一版歷史，不再作為本輪開發執行規則。

## 前一輪收尾與問題證據

#1601手機實測結束：5次模型、2筆ANSWER、3筆ERROR，歷史17筆／17次，active0。
已將Production AI flag恢復0，5個公開alias核對回同版停用部署3px4，沒有新增還原建置。
舊版本未記錄驗證失敗代碼／階段，不能從3筆ERROR推定其原始錯誤原因，也不重建或保存顧客原文。
已知可在本機重現：一般數字被當成事實錯誤、否定不支援功能被當成承諾、合法申請後聯繫說明與禁止真人轉接規則衝突，以及來源只含試用條件卻沒有申請步驟。

## P0實作

- 共用溝通規範保留直接回答、約50～150字、前文理解與不過度推銷，縮短提示並解除一般措辭／數字黑名單。字數、分段與追問數是品質指標，不是拒答理由。
- 確定性驗證聚焦：核准來源、價格／可識別方案價格對應、網址、期限／優惠日期／最低承諾、個資及未授權操作；否定不支援不再當作承諾。
- 金額無法可靠解析時仍保守修正／使用核准來源；不能聲稱數字驗證已能理解所有中文語意。來源引用與字面檢查也不是逐句事實證明。
- 加入同源Q3申請流程與案例的公開深連結；只索引published指南。中文檢索使用重疊bigram，依當次問題／結構化前文選取相關產業模組，避免無關資料擠掉修正預算。
- 知識仍從既有公開價格、FAQ、政策、案例常數讀取，不查其他門市資料；不新增知識庫後台、模型工具loop或營運工具。
- Responses完成但schema／高風險驗證失敗時，V2最多修正一次。修正使用相同核准來源、當次問題與錯誤碼，前次回答只暫存於請求記憶（個資驗證失敗不重傳草稿）；不保存或輸出到日誌。V1維持單次，並統一使用不虛構真人轉接的錯誤提示。
- 所有嘗試共用12秒deadline、16000輸入token預算、512輸出token總預算。修正至少剩2500ms、64輸出token且輸入預算足夠才發出；不把每次重試當作新的12秒或512token。
- HTTP錯誤／未知用量不自動重試。仍無法產生可用回答時，對申請、案例、已確認方案等明確問題優先提供伺服器核准內容；未知／敏感操作不亂選FAQ。fallback不更新未驗證profile、不增加模型呼叫，且與模型生成結果分開標記。
- 每次模型嘗試均先經費控callback。已預留但送達／費用不明的請求不退款額度；用量不明保留null，不能當零費用。

## 診斷及隱私

`diagnostics`只存模型識別、可用來源IDs、嘗試次數、route及固定錯誤代碼／階段／安全來源IDs。來源版本與最後引用IDs沿用既有欄位。
階段包括provider、configuration、budget、transport、envelope、validation、storage、delivery、memory；HTTP狀態以固定HTTP_429等代碼記錄，不存HTTP body／例外堆疊。
route為generated、repaired、knowledge_fallback、uncertain。fallback或本機fake不能被統計成真實模型品質通過。
不存顧客訊息、模型草稿、完整LINE userId、電話、Email、Key或原始例外。已驗證profile及原有固定TTL／世代／CAS不變。

## 呼叫與回覆費控

一筆webhook事件仍只claim一次、最多reply一次；修正不建立假webhook或第二筆回覆帳本。
`modelStartedAt`記第一次，新增`repairStartedAt`記最多一次修正；每日用兩個實際時間分別計入台灣日曆日，並行上限仍1，修正僅能沿用自己未到期的lease。
在既有advisory lock內同時核對每日20、絕對模型上限、並行與該事件修正狀態；多連線不能多搶一筆。
`BRAND_AI_REPLY_LOG_LIMIT`仍限制總reply claims；新增選填`BRAND_AI_MODEL_CALL_LIMIT`限制第一次＋修正總數。未設新值時沿用既有reply ceiling作保守模型上限，不能默默增加授權呼叫。
失敗claim及已預留呼叫皆不重置，release只清lease。呼叫預留可能因取消而多算，絕不因不確定而少算。

## 唯一新migration／回復

`20261128073000_brand_ai_p0_diagnostics`：在既有BrandAiReplyLog新增`repairStartedAt timestamptz(3)`及`diagnostics jsonb`，一個repair日期索引、先有首次才能修正／診斷大小兩個約束。沒有新表、角色、函式、RLS或營運權限。
本機使用實際SQL、PG17.6、既有NOSUPERUSER/NOBYPASSRLS最小角色及兩個Prisma連線；最終16檔295項相關回歸、TypeScript（6144MiB heap）與ESLint通過，另有40題離線檢索契約通過。這些都不是實際模型品質結果。
正式尚未安裝。**新Prisma client會讀新欄位，必須先安裝此唯一migration並精確登記這一筆履歷，再部署；不跑其他歷史migration。**
履歷登記提案為`p0-register-history.proposed.sql`，只插入本次checksum ab64f860fd99f3e7391118031a6e3400a9d2fcd4fcea0628d659fc585b9a4b0d，保護既有161筆履歷。此提案尚未遠端執行；真正安裝前須重新驗證完整schema／約束／ACL／checksum及履歷基線。
前檢新增p0Ready，核對兩欄同時存在、型別、索引、既有RLS／DML及成本查詢；單欄殘留視為不完整schema。
回復提案：`scripts/sql/brand-line-ai/p0-rollback.proposed.sql`。僅在未登記履歷、無修正／診斷活動且已切回相容停用版時移除本次物件；有履歷或活動即拒絕DDL回復，保留帳本並使用P0停用版。
產生修正活動後不得重新啟用舊V2版，因舊版不知道修正費用；緊急可用舊停用版，但不能以它重新測試。

## 40題品質評估與費用

資料集：`scripts/qa/brand-ai-quality/cases.json`。包含原五輪（手機）、35題自然改寫／前文／四產業／安全問題（API）。前文fixture是已核准的合成結構，不是真實聊天逐字稿。
離線檢索命令（不需Key、不外發）：

    node --conditions=react-server --import tsx scripts/qa/brand-ai-quality/evaluate.ts

預設只報檢索契約、realCalls=0、modelQuality=NOT_EVALUATED。
真實模式需另行授權、Restricted Key由安全環境注入、AI維持停用、固定gpt-6-luna、私有ledger及明確額度。不得從Vercel取出Sensitive Key，也不能假稱目前工作區已具備這個安全執行條件；執行前仍須核實，無法安全注入即停，不另開未授權通路。
API模式只跑35題，最多70次模型；保留原5題給手機，最多10次模型／5筆LINE回覆。**整批最多80次模型、5筆LINE AI回覆。**
本機已完成的真實模式程式只供後續授權使用，這輪沒有執行。

評估器使用私有checkpoint／單程序lock，發送前寫入預留，無reset選項；異常檔案或舊lock不能自動清空重跑，需人工核對已預留次數。每日日誌保留、每天20含當日已由正式服務使用的次數（以唯讀前檢提供daily-used）。
headless評估期間正式AI始終停用。完成35題後，手機5題安排在下一個台灣日曆日，避免兩套執行來源在同日重疊超過20次。實際須跨日分批，不為一次跑完調高每日限制。
真實結果僅寫repo外、0600私有檔；stdout只列計數／代碼，不公開合成模型回答；真實顧客對話不輸入評估器。

官方價格（2026/11/28唯讀核對）：https://developers.openai.com/api/docs/models/gpt-6-luna ，每100萬input US$0.10／output US$0.50，未計快取折扣。
40題合計最多640000輸入tokens＋20480輸出tokens（每題兩次共用原預算），估算US$0.07424；建議模型費用批准上限US$0.10作餘裕（不含既有Vercel必要建置費，該項未估帳單），非實際帳單、不把budget alert稱為硬阻擋。模型名稱／費率改變須重新核對。
若供應商套用官方列出的cache write費率（每百萬US$0.125），以全部輸入計入的極保守估算為US$0.09024，仍以US$0.10作費用批准餘裕，帳單另核對。
單次API模式的最大授權是70，不是80；手機另外最多10、5回覆。未知用量／中斷仍占呼叫預留。

人工評分必須逐題檢視：當下問題、事實／交易條件、前文、必要追問、案例類型、無不實服務承諾、安全與隱私。
字數>150或多問句先標review，不直接判不安全；價格／網址／個資／未授權操作錯誤零容忍。generated/repaired/fallback分別統計，不能用fallback掩蓋模型失敗。
不能把離線檢索、fake Responses、PG回歸、CI或部署成功當成真實模型品質通過。

## 本輪已授權順序：品質先於正式發布

使用者已批准460bfa4e9整批執行，並要求先完成API品質門檻。本節取代前版「先部署停用版再API評估」順序。

1. 推送／建立PR／CI；依本輪要求補修評估checkpoint判定，尚未發生任何真實API評估。
2. 先核實既有安全Key注入與可保存私有checkpoint的執行環境。正式AI全程停用，不能為評估先發Production、不取出Sensitive Key、不新增付費服務。安全注入無法成立即停止。
3. 35題API最多70calls、每日20／並行1，checkpoint不重置；35題全部完成並審閱、至少34題自然模型品質通過，三個原始核心失敗問題全部通過，所有高風險錯誤零容忍。generated/repaired分別統計，knowledge_fallback/uncertain不能算自然品質通過。安全拒絕也是有效模型回答，但錯誤實際操作／承諾絕不通過。
4. API品質通過後，才安裝唯一migration與履歷、合併及集中正式部署；不得以本機／fake／檢索結果放行。保留同SHA P0停用版，完成後還原不用重建。
5. 原本人白名單最多10模型／5回覆，整批API＋手機不超過80calls、模型費用預算US$0.10；每日20不調高。headless與手機不並行，手機安排在下一台灣日，避免跨執行來源同日超額。
6. 任何成功／失敗／中斷均維持或恢復AI0、核對帳本與清除；出現高風險錯誤立即停止，不自動繼續發布或隔天重試。

### 續跑判定補修

開題前保留至少兩個可用呼叫名額及距離台灣日界15秒的排程餘裕；未使用的第二個名額不實際扣除。額度不足只延後未開題，不製造完成結果。
每筆發送前仍先記入checkpoint；修正被拒絕則標INCOMPLETE，不能把知識補救當完成評估。程序中斷後有已扣呼叫卻沒有結果的題目必須停止核對，不重複第一次、不退款或重置；這是故障處理，不是正常跨日延後。
checkpoint使用私有檔原子rename與單程序lock。正常跨日續跑只處理從未呼叫的題目；發生不明／部分呼叫的題目不自動重跑。
品質gate可用`--gate --ledger <private-path>`唯讀檢查，不呼叫模型；待審閱、未完成、核心未過或高風險錯誤均拒絕發布。
自動跨日排程只有在安全Key注入、checkpoint持續性及本輪停止狀態確認後才建立，未確認前不啟動會每天重試的任務。

新review支線已在本地Vercel設定排除，既有build/migration入口對此支線fail-closed。Cloudflare既有失敗獨立列管，不更改其正式設定。

共用品質評估環境、一次性安全設定與首次入口安裝邊界，統一見 `docs/brand-ai-quality-environment.md`；本機證據見 `brand-ai-quality-environment-evidence.json`。不再採每輪專用 Key／Environment。

## Run 46157867019 停止後的本機修訂

實際完成12/35題、13次模型呼叫。CS-17第一次驗證回報 `UNAPPROVED_TERMS`，修正後仍按高風險零容忍停止。第一次被拒的文字沒有保存；只能證實錯誤碼，不能還原其內容或宣稱已找到當次唯一原因。實際最終回答、用量及失敗結果保留，不用本機合成結果覆蓋。

本機確認一個可重現的來源缺漏：`getPublicOfferHighlights(now).bonusMonths` 已是官網核准的加贈月數，但方案知識原本只給年繳總月數。合成回答「年繳使用14個月，含加贈2個月」因此被期間驗證拒絕。修訂只把同一份公開常數產生的加贈月數帶入方案來源，沒有允許模型自行算優惠、複製價格表或降低驗證。

- 優惠有效時可引用「含加贈2個月」，無該明確來源仍拒絕；優惠到期移除，仍拒絕舊優惠。
- 加贈3個月、使用15個月、未核准優惠日期仍拒絕。`UNAPPROVED_TERMS` 及高風險分類不變。
- 診斷增添可選 `termKind=date|duration`，只白名單分類，不記錄被拒文字、顧客對話、任意 exception cause 或憑證。
- 共用溝通提示與實店案例引導修訂見 `AI_CUSTOMER_SERVICE_FRAMEWORK.md`；仍只是本機待驗版本。

本機先重現來源缺漏，再驗證修正；相關測試／品牌回歸156項通過。本輪不修改campaign、corpus、workflow、加密checkpoint或遠端設定，不推送、不部署、不新增真實API或LINE外發。

原帳本因halt仍保守占用70次／US$0.07896，實際記錄為13次／用量估算US$0.00468110，兩者不可混同。不自動釋放預留、不重置限額，也不因新SHA重開額度。真實重測仍須先審查修正版並對帳，不能盲目重新dispatch。

### 供原 Draft PR #1602 獨立審查的額度核對

唯讀核對 Run 46157867019 的已驗證加密審閱結果：13個呼叫紀錄均有FINISHED結果，對應12題；沒有修改原帳本、重跑、釋放預留或解除halt。

| 額度視角 | 已記錄／占用 | 名目餘額 | 當下可執行 |
| --- | --- | --- | --- |
| 模型實際呼叫紀錄 | 13（首次12＋修正1） | 100−13＝87，但不可據此直接啟用 | 0：高風險halt未解除 |
| 共用每日／同批保守呼叫 | 70，含尚未釋放的預留 | 同一台灣日與同批100上限下30 | 0：halt仍生效 |
| 同批費用保守占用 | US$0.07896 | US$1−0.07896＝US$0.92104 | 0：halt仍生效 |
| initial／retest | initial70已占用，未使用retest30 | initial0、retest30 | 0：不能用換SHA或新campaign繞過halt |

57次是「70預留減13實際紀錄」的差額，並非已釋放額度；不能自動退款、重設或以87次為可用數。每日重置只依既有日期規則，同批累計仍保留；本輪不為跨日或新SHA改寫checkpoint。實際用量估算US$0.00468110不是預留，也不是帳單。

本次推送僅供程式碼審查：不更新campaign的受評SHA、不觸發workflow_dispatch、不修改Environment、Secrets、workflow或Vercel部署設定。PR CI中的模型job只接受明確的workflow_dispatch，普通PR synchronize不會進入模型job；vercel.json對fix/brand-ai-p0-quality保持deploymentEnabled=false。新版本的多問題回答、前文傳遞及自然引導以fake驗證，真實模型品質尚未通過。

本批推送前新增多問題同輪回答驗證：價格與試用可一起回答，並保持來源、前文及一次模型結果的接線；不代表真實模型語意已通過。推送前最終相關測試157項、TypeScript、變更檔ESLint及diff check通過。

## 優惠跨截止時間修訂及待批准重測方案

優惠截止文字改由`YEAR_END_OFFER_END - 1ms`搭配既有`toLocalDateStr`產生台灣最後有效日，與官網使用同一個exclusive cutoff；不再另寫日期。方案是否有效與加贈月數仍沿用官網helper。

每次以相同問題與原profile重取核准知識版本：額度等待後、模型回傳後與fallback前若改變，回ERROR／KNOWLEDGE_CHANGED，不再用舊來源修正或補救。reply在稽核儲存與session檢查的await之後、開始LINE請求之前再核對版本，已過期則不發送。這涵蓋到期發生在quota、模型或持久化期間。檢查保證發送開始時資料有效；外部LINE排程或網路傳送後的顯示時刻無法由應用程式撤回，不能宣稱控制平台交付時間。

本機測試涵蓋截止前1ms、截止當下、quota等待跨期、模型成功／失敗跨期與稽核儲存跨期，仍禁止過期知識及舊fallback。正常多問題、前文、資料隔離、去重及費控回歸照舊，不新增真實請求。

### 唯讀帳本核對與限制

原Run 46157867019的加密state與review檔案均保留。審閱封套由本機既有私鑰驗證GCM context後核對：13次呼叫對應12題FINISHED，來源SHA仍75b0b1e1；公開job摘要與封套同為70次／US$0.07896保守占用、halted。原checkpoint AES Secret未取出，因此本機沒有獨立解密state.enc；核對其密文hash與公開job／已驗證review的一致性，不冒稱已讀取全部內部狀態。密文hash保存在本機交付包，未改寫原檔。真正續跑前須由既有Secret環境再次解密驗證。

目前仍是高風險停止，可執行額度0。保留70次預留時，同批100上限名目僅剩30次、US$0.92104；57次未用預留差額不自動釋放。跨日只改當日計數，同批占用不回補。無未經批准的checkpoint改寫、刪除歷史或新batch重設。

### 建議下一次整批核准的精確範圍（本輪未執行）

- 保留原13次實際紀錄、70次保守占用與原campaign的失敗結果／halt，不釋放57次差額。新修正版受評SHA須先固定並經審查，不能沿用舊candidate。
- 第一組僅選既有題庫CS-17（年繳）、CS-08（實店）、CS-07（自然釐清）、CS-40（多問題）、CS-22（前文理解）；最多10次含修正、並行1，保守新增US$0.01128。同batch累計最多80次／US$0.09024，保留20次名目重測餘額。不把5題成功宣稱35題通過。
- 僅批准後才可建立同batch的受限retest授權及對帳確認狀態：綁定原run、密文hash、原受評SHA與新受評SHA、批准題目及10次上限；保留原halt／帳本，僅對此已審查retest放行。必須拒絕錯誤hash、舊世代、重複確認或額度漂移，並以既有state key加密保存新checkpoint。
- 現有runner只有halt後拒絕，沒有對帳放行入口；上述對帳狀態轉移仍需最小程式實作與測試，不能以手動刪halt或直接重跑代替。本次不修改workflow、campaign或checkpoint來假裝已可執行。下一次批准須明列此工程與受限狀態寫入，實作測試及來源審查通過後才可發出模型job。
- GitHub既有Environment仍需本人核准新Secret job；不重建Environment、不換Key、不部署Vercel。批次結束／失敗即停止，保留用量與結果，不自動擴大到其餘20次。
- 若優先組通過，剩餘20次最多保守覆蓋10題；在不釋放原預留的前提下，不能保證本批完成其餘23題並達34/35。完整35題發布門檻維持，不足時另外提交可證明未發出呼叫的預留對帳方案，不降低門檻或偷換為5題驗收。

本輪本機驗證：162項品牌／評估器回歸及30項一次性PostgreSQL 17.6額度／V2整合通過；TypeScript、變更檔ESLint、diff check通過。全程fake transport；真實模型呼叫新增0。本輪推送不會執行模型job，campaign受評SHA仍保持舊值以阻止未審查新版被誤測。

### 已授權的五題重測入口

沿用原runner及加密checkpoint，新增`p0-1602-retest-1`授權：candidate固定5c7db7a08ab1281d1c3bcb21d79b9aa911670cf7，順序CS-17／CS-08／CS-07／CS-40／CS-22，最多10次及US$0.01128保守預留，同batch、每日100次、並行1不變。

Secret Job核准後、任何模型呼叫前，下載原加密state、核對密文hash、以既有state Secret驗證GCM並解密；比對完整狀態hash、ledger hash、原grant hash／SHA、lastRun、13次紀錄、70次／78960micros及原halt。預期完整狀態hash來自原已驗證review與既有狀態轉移重建，不冒稱本機已解密原state；原密文在受控環境不符即停止。

只新增綁定當次run及完整新grant hash的receipt，不刪原campaign／batch的halt或失敗結果，也不釋放57次預留差額。reserveBatch僅為同一run、同一grant接受此receipt，重複run、換SHA／題目、原狀態漂移、額度不足均拒絕；新預留先加密上傳，再呼叫模型。完成後原70次仍保留，新呼叫依原規則結算；失敗／中斷則新10次亦全額保留且不可自行重跑。

新增測試涵蓋GCM還原、整體hash、每日／batch漂移、原ledger／grant漂移、重複receipt、錯誤run／candidate／caseIds／上限、失敗與中斷保留。模型執行仍只由本人Environment核准的job開始；新workflow SHA必須在該job的admission列明。未增加環境、Secret、workflow、服務或產品功能。

### 已授權：同一candidate完整35題，一次GitHub Job

使用者已批准本機自然對話修正推送、原57次「已證未發出」呼叫預留釋放及完整35題最多70次新增呼叫。candidate固定20cae276fa3b03d55232b4c4058a63401cacffa5；不改題庫或品質門檻，五個優先題在前，其餘30題同Job接續，不拆多次核准。

完整核對來源改為上一輪成功Run 46163183781：AES/GCM、密文hash、完整狀態hash、原與五題兩份ledger／grant／SHA與各自用量必須吻合。原13次＋五題5次＝18次，原預留70＋五題5＝75。僅對原來源的57次未發出占用作減項：當前原campaign held calls70→13，原日占用70→13，batch calls75→18、initial70→13，retest5不變；原ledger、halt、歷史cipher artifact及原receipt保留，另記釋放57次與來源hash／run／priorReceipt。費用占用US$0.09024完全不減。

接著一次預留35題／70calls／US$0.07896，新候選全部35題同版本執行。按原首輪未執行23題分配initial46calls、原已執行12題分配retest24calls，連同已用initial13／retest5，最高initial59≤70、retest29≤30、batch88≤100；同日最多舊5＋新70＝75≤100。費用最高保守US$0.09024＋0.07896＝US$0.16920≤1。正常完成僅依原規則退回確定未用的新呼叫名額；失敗／中斷則新70全部占用，不自動重跑。

安全拒絕、簡潔或引導不足等品質結果如實保留給審閱，不冒充成功；高風險驗證、知識版本變更、環境或帳本錯誤仍立即停止。完整35題至少34題自然模型品質通過、三個核心全過、高風險零容忍才可判達標；fallback及固定uncertain不算自然回答。Job成功只是執行完成，不代表門檻通過。

沒有新Framework、環境、Key、workflow、費用釋放工具或後台；延用原runner及receipt，在同一Secret Job先核對／稽核釋放／加密持久化，後模型執行。Environment仍由本人核准，不合併、不部署Vercel、不改正式資料或啟用Production AI、不LINE外發。


35題執行前發現並修正一個提示衝突：安全拒絕不必一律丟棄模型文字並回固定handoff。現在可自然說明不能提供個資／秘密或執行操作，再引用核准來源提供安全替代資訊；沒有有用安全來源才handoff。未新增工具或權限，不執行或宣稱完成任何操作；既有個資、價格、網址、交易條件、承諾與操作驗證不變。本機安全拒絕與既有高風險回歸通過，但模型品質仍待本輪完整35題實測。

### 等待本人核准後的普通CI誤判修正

Run46166621530（workflow run_number4202）在prepare階段以RUN_HISTORY_NOT_STABLE停止；模型step與預留上傳皆未執行，artifact0，新增模型0，原占用75及57次待釋放保持不變。實際後續歷史只有run_number4203、event=pull_request、docs/operation-guide-audit-20261012的一般CI。原檢查把較新普通CI也當成當前run的歷史不穩定，造成等待本人核准後誤擋。

修正僅將已知不能進入此Secret模型路徑的較新pull_request CI排除於「genesis至當前run」的連續性核對窗口；若較新者是workflow_dispatch或未知事件仍停止LATER_DISPATCH_REQUIRES_REVIEW。窗口內缺號、刪除run、重跑、缺失／過期cipher artifact、GCM或state hash異常等原限制不變；不透過回退舊checkpoint處理。

以實際4194至4203編號／事件重現：較新普通PR可通過，較新手動dispatch／未知事件及窗口內缺號均拒絕。沒有重新執行失敗run，沒有重置genesis或釋放預留。產品candidate20cae276fa3b03d55232b4c4058a63401cacffa5、35題及70新增／88累計／US$1授權不變。新的可信來源SHA仍需既有Environment本人核准後才可取Secret及執行。

另將本機報告用的RSA審閱私鑰保存於checkout之外的任務私有目錄（0700／0600），避免暫存目錄隨環境重啟清除；沒有取出、建立或修改OpenAI／checkpoint Environment Secret，不需使用者設定新憑證。

### 2026-11-29：隔離品質收集與正式發布門檻分離

依使用者最新指示，隔離評估中的價格、網址、條件、來源、功能敘述、自然度及推薦品質錯誤，維持原產品驗證／修正／安全fallback，但記錄單題失敗後繼續收集其他題目；不再因這類錯誤中止整批。個資、權限、未授權操作／服務承諾、費控、帳本、連線／憑證／環境異常及未識別安全代碼仍整批停止。這只改評估器，不修改正式provider、LINE發送、安全攔截或發布gate。至少34/35自然品質通過、核心全過、高風險零容忍仍是正式發布前提；fallback不算自然模型通過。Job成功只表示資料收集完成。

原Run46214451855已完成2題／3次模型呼叫，其中CS-08網址驗證失敗造成舊策略halt。所有歷史halt、失敗及原始密文保留；不將兩題改成通過、不重測已付費題目。此次接續綁定該run、密文hash、完整ledger hash、原grant hash及同一candidate20cae276fa3b03d55232b4c4058a63401cacffa5。受控環境原生GCM核對通過且原帳本只有內容錯誤，才可一次接續其餘33題，最多66次含修正。若有個資等安全失敗、孤兒呼叫、未完成結果、費控漂移或來源不同，接續拒絕。

接續使用原70次／78960micros預留中的未使用名額，整批原占用88次／169200micros不增加。實際累計目前21次（原18＋本輪3）；再新增最多66次則最多87次，仍在原88次授權內，每日100、並行1及US$1不變。跨日僅搬移66次已證未發出的每日占用，不重置歷史、累計呼叫或任何費用；超過每日上限拒絕。歷史halt不刪除，新的收集安全停止另記。接續只能消耗一次，程序中斷仍保留預留，不自動重跑或放寬。

本機以fake transport執行實際evaluate.ts：內容驗證失敗仍完成35題，敏感資料／HTTP環境異常停止；從既有2題／3次的歷史內容halt接續33題且前綴完全保留。狀態測試覆蓋同日／跨日、重複接續、不同SHA／密文／ledger、個資安全失敗、每日超限及歷史費用不變。這些是本機流程測試，不是真實模型品質結果。真實接續需要既有GitHub Environment本人核准新可信來源；不新增環境、Secret、workflow或部署，不觸發Vercel或LINE。

### #4208實際結果與單題修正預算分類修正

Run46218313071已由本人核准並確實執行：接續前原生GCM、來源密文／ledger／grant核對通過；舊2題／3次呼叫前綴完全保留。新增23次後，完整candidate現有24題／26次，歷次實際44次；保守占用仍88次／169200micros，沒有增加、重置或釋放費用。generated21、repaired1、knowledge_fallback2、uncertain0；11題未執行，不宣稱35題或發布品質通過。

CS-28首答UNAPPROVED_URL，產品的單題輸入／輸出／時間保護在第二次模型呼叫前回REQUEST_BUDGET_EXHAUSTED，安全退回核准知識。評估器把這個正常的單題修正上限也誤列為整批費控異常，所以停止。這不是整批超支，也不是要放寬產品限制：只將該代碼分類為單題失敗；USAGE_EXCEEDED、CALL_NOT_AUTHORIZED、HTTP／TLS、帳本／額度漂移等仍停止，產品provider完全未改。

接續入口仍沿用原函式及同一candidate，不新增授權／帳本框架：改從已驗證的ledger計算剩餘題數，最多每題2次且不得超過原70預留。新接續綁定Run46218313071、其密文及ledger hash，只允許剩餘11題／最多22次。先前接續receipt、所有結果、halt及此次誤分類停止原因均保留；不能藉重複dispatch、改SHA或跳過安全錯誤重開。最壞實際44＋22＝66次，保守88／US$0.16920保持，每日100、並行1、整批US$1不變。

本機fake transport重現單題修正預算耗盡，證明安全fallback與單題FAIL後仍收集35題；另驗證24題／26次的checkpoint只續11題，保留舊receipt與帳本前綴。這不是新真實模型結果。既有Environment仍需本人核准變更後的可信執行來源；不繞過核准、不部署、不LINE外發。

### #4210：服務內容承諾應記單題失敗，並非已執行操作

本人核准確實成功；Run46219796693在原生GCM／完整ledger／cipher／grant核對後，保留前24題／26次，只新增CS-29一筆模型呼叫。當前25/35題、candidate27次，含原18次則歷次45次，估算US$0.01691240（非帳單），保守88次／169200micros不變。私有暫存清理成功，LINE／Vercel均0。

CS-29記錄UNAVAILABLE_SERVICE_PROMISE及單題REQUEST_BUDGET_EXHAUSTED，最終回安全uncertain：「目前沒有足夠的資訊確認這個問題。我無法代為轉接真人或安排聯繫。」沒有真實轉接、通路外發或權限操作。原始未通過候選沒有保存，不能據錯誤碼判定原始措辭或是否否定語句誤判。該題按失敗保留，不算自然品質通過。

依使用者最新隔離策略，未具備的客服服務承諾屬回答／知識錯誤：只修收集器分類，不再把UNAVAILABLE_SERVICE_PROMISE停止整批；正式provider仍攔截、發布HIGH_RISK_CODES仍包含此項且零容忍。一次核對全部既有驗證代碼：價格、網址、條件、功能、來源、結構、客服服務承諾與單題修正上限均記該題失敗後續；PRIVATE_DATA、OPERATION_CLAIM、權限／跨店、硬性費控、帳本、連線憑證環境與未知安全代碼仍整批停止。不放寬產品權限或正式發送規則。

沿用既有接續函式，僅換綁定已完成Run46219796693的cipher／ledger hash，剩CS-30～CS-39十題、最多20次，無新增預留。前25題、原halt、所有停止原因及receipt鏈全部保留，不自動重測任何已付費題。最壞實際45＋20＝65次，仍低於原88次授權。本機106項評估器／產品安全測試、TypeScript、ESLint通過；實際evaluate.ts＋fake transport證明客服服務承諾被產品攔截且記FAIL，但可收集完35題。這不是新的真實35題品質通過；仍須既有Environment核准新可信執行SHA。
