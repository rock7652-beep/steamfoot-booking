import type { OperationGuide } from "./operation-guide-types";

/** Basic course workflows; keep source review separate from interactive acceptance. */
export const courseBasicOperationGuides: OperationGuide[] = [
  {
    id: "C126", "publicHelp": true, category: "start", title: "第一次使用課程系統，設定順序是什麼？",
    summary: "六步引導依模組分流；新版運動先建立教練基本資料，再完成收費與授課資格。", answer: "課程範本、販售方案、實際課次與學員持有方案是不同資料；設定引導可稍後提醒，但不會替你自動完成。",
    path: "開始設定 → 依門市模組的六步引導", keywords: "首次使用 新手 開店 設定順序 開始使用 左側功能列 空間 課程 方案 教師 教練 人員 設定 教學項目 班型 學費",
    steps: ["先完成營業時間與公休、空間與課程；新版運動與音樂店畫面稱教學項目。", "新版運動先建立啟用教練的基本資料，再建立收費方式與對應授課資格；音樂與舊課程仍先建立方案／班型與學費，再設定教練／教師授課資格。後台人員帳號與權限另依需要建立。", "排第一堂課，核對日期、授課人員、空間與容量；需要學員購買時再從顧客管理處理方案與實際收款。"],
    important: "建立課程範本不代表已排課，建立販售方案也不代表學員已持有方案。",
    details: ["新版運動六步依序為營業時間與公休、空間、教學項目、教練基本資料、收費方式與授課資格、第一堂課。第四步只需啟用教練；第五步仍須有效收費與對應授課資格，缺資格不能算完成。完整收費操作見 C172；不以側欄選單排列推定各模組的引導順序。", "六步引導可稍後提醒或不再顯示，點選後會立即從清單移除；若儲存失敗會恢復。這只影響引導，不會替你完成或刪除設定；已有但停用的資料會提示修正或啟用。", "新增空間成功會原地加入清單，背景更新不需等待完整課表重載；失敗保留草稿，先核對現況再重試，詳見 C108、I21。", "排課需可用課程、空間與具資格的授課人員；方案用於購買與預約，建立課表本身不要求先有方案。", "未另設授課時間時沿用店家營業時間；已有自訂週表時，未設定星期視為不可授課。值班聯動開啟時，值班須涵蓋整堂課。", "轉帳、LINE 提醒與授課費需按需求另行設定，不是排第一堂課的通用前置。"],
    success: "後台六步顯示實際進度，課表有正確課次；方案、排課與收款分別核對。",
    permission: "booking.read", feature: null, modules: ["course"], kind: "howto", verification: "source-reviewed",
    sources: ["src/lib/course-setup-progress.ts", "src/components/admin/course-setup-guide.tsx", "src/server/queries/course-setup.ts", "src/server/services/course-resources.ts", "src/server/services/course-availability.ts"],
  },
  {
  "id": "C127", "publicHelp": true,
  "category": "customers",
  "title": "如何新增或修改課程學員資料？",
  "summary": "先在統一顧客清單搜尋姓名、電話、所屬教練或標籤，再從右側詳情新增或編輯。",
  "answer": "已有學員請編輯原資料；關閉詳情後會保留原分頁、捲動、篩選與未送出的草稿，避免重複建檔。",
  "path": "顧客管理 → 新增顧客／顧客總覽 → 姓名旁編輯",
  "keywords": "新增學員 學員名字 姓名打錯 名字打錯 修改姓名 電話 生日 緊急聯絡人 重複建檔 尚未儲存 已保留草稿 資料已有更新 捨棄草稿 LINE 綁定 未綁定 所屬店長 清除篩選 兄弟姊妹 共用家長電話 聯絡電話 同電話學員查看 既有學員 共用電話 更正電話 總覽 姓名旁編輯",
  "steps": [
    "先以姓名或電話搜尋並明確選取候選，核對是否已有資料。",
    "新增時填表；既有學員在總覽查看基本資料，點姓名旁編輯顧客資料更正姓名、電話或緊急聯絡資料，不另找資料分頁。",
    "儲存成功後重新開啟該學員，核對欄位與原持有方案。"
  ],
  "important": "修改聯絡電話不等於更換 LINE 帳號；身分綁定問題應另外核對。顯示保留草稿不等於已儲存。",
  "details": [
    "音樂、運動與美業顧客管理統一同排顯示搜尋、標籤、LINE 綁定、所屬店長與排序；LINE 可篩選全部、已綁定或未綁定，排序保留各模組堂數／點數用語。點清除會一併移除搜尋文字與篩選，窄版可自然換行。",
    "新增需要顧客建立權限，修改需要顧客編輯權限；查看資料不表示可編輯。顧客標籤開啟後可在同一清單篩選，詳細操作見 C160。",
    "未送出的完整表單會在同帳號、同店、同一瀏覽器分頁暫存；可選捨棄草稿。連線恢復不會自動重送，需人工確認後再儲存。",
    "若顯示資料已有更新，代表別人或另一頁已儲存新版；目前輸入會保留但不能直接覆蓋，先核對新版或捨棄草稿後重做。",
    "遇到錯誤先保留內容與訊息，確認是否已建檔，不要反覆新增同名學員。",
    "LINE 綁定不代表已加好友或通知送達。音樂／運動不再提供上課狀態與推薦紀錄篩選，既有紀錄保留；所屬店長篩選不等於運動另有的所屬教練欄。",
    "課程不同孩子可共用家長聯絡電話，沿用姓名與電話建檔；搜尋同號時逐一按姓名與學員 ID 選擇，不合併方案或沿用第一筆。相同姓名與電話先核對既有資料，不建大人假顧客；集中查看授權另見 C180。此規則不套用蒸足／美業。",
    "既有課程學員更正為家長共用電話時，沒有登入身分關聯者可儲存原學員，不重建方案；已有會員、LINE、Google 或綁定確認碼者不能直接改為共用聯絡電話，須先核對身分。此修正不自動開放同電話集中查看。"
  ],
  "success": "原學員資料顯示正確，未因修改資料而另建重複學員。",
  "permission": "customer.read",
  "feature": null,
  "modules": [
    "course"
  ],
  "kind": "howto",
  "verification": "source-reviewed",
  "sources": [
    "src/app/(dashboard)/dashboard/courses/member-workspace.tsx",
    "src/app/(dashboard)/dashboard/courses/course-profile-forms.tsx",
    "src/components/operations/use-form-draft.tsx",
    "src/server/actions/course-members.ts",
    "src/app/(dashboard)/dashboard/customers/_components/customers-toolbar.tsx",
    "src/lib/course-customer-filters.ts"
  ]
},
  {
  "id": "C128", "publicHelp": true,
  "category": "customers",
  "title": "如何設定運動學員的所屬教練與推薦人？",
  "summary": "在身分與歸屬資訊中核對所屬教練並修改，與本次方案成交開發人分開。",
  "answer": "運動課顯示所屬教練，可選本店啟用教練或原店長；音樂課隱藏此欄，歷史成交快照不會被改寫。",
  "path": "顧客管理 → 顧客總覽 → 歸屬店長／推薦人 → 編輯",
  "keywords": "所屬教練 所屬店長 推薦人 歸屬 開發人 分配 運動 音樂隱藏 總覽 原列編輯 電話下方 方案之前 基本資料",
  "steps": [
    "在顧客總覽電話與LINE下方、方案之前，核對同列的歸屬與推薦人，點「編輯」原列展開。",
    "核對所屬店長；需要推薦人時搜尋並選取正確候選，再儲存。",
    "重新開啟確認結果；後續「購買方案」結帳時另核對本次開發人。"
  ],
  "important": "不要把修改學員歸屬當成改寫歷史成交分配。",
  "details": [
    "歸屬設定需要顧客指派權限，候選及資料受門市範圍限制。",
    "課程分析的出席歸屬與購買快照口徑不同，可配合營運分析指南核對。",
    "總覽只保留一個主要歸屬編輯入口；取消／返回不新增身分，也不改歷史成交分配。",
    "歸屬編輯隨基本資料區捲動，原方案下方不再重複提供；音樂仍保留原欄位限制，不因共用版面取得運動所屬教練設定。"
  ],
  "success": "重新開啟後顯示正確歸屬與推薦人。",
  "permission": "customer.assign",
  "additionalPermissions": [
    "customer.read"
  ],
  "feature": null,
  "modules": [
    "course"
  ],
  "kind": "howto",
  "verification": "source-reviewed",
  "sources": [
    "src/server/actions/course-customer-attribution.ts",
    "src/app/(dashboard)/dashboard/courses/member-workspace.tsx",
    "src/components/admin/customer-profile-layout.tsx"
  ]
},
  {
  "id": "C129", "publicHelp": true,
  "category": "customers",
  "title": "哪裡查看學員的購買與上課紀錄？",
  "summary": "總覽看各份方案與日期格，全部紀錄查預約／上課或收款／消費；音樂期別與收款由指定方案核對。",
  "answer": "上課紀錄、持有方案與購買紀錄各自反映不同狀態。",
  "path": "顧客管理 → 顧客總覽 → 方案名稱／⋯／全部紀錄",
  "keywords": "購買紀錄 上課歷史 顧客詳情 交易 持有方案 新版運動 點名時核對方案 未扣抵 單行展開 此方案上課紀錄 原地開啟 背景課表 上課進度 格子 日期框框 上課格子 日期 使用人 查看完整紀錄 日期格 十格 註銷日期 無期限 方案卡 右側選單 更多操作 顧客資料讀取失敗 重試 全部紀錄 紀錄類型 購買日 指定方案 期別 收款 日期格 補課進度 已排補 已補課 原扣堂日期 補課時間 請假狀態",
  "steps": [
    "搜尋並開啟學員，核對姓名與電話；從上課名單點「學員資料」會在原課表上方開啟，關閉後保留原日期、視角與篩選。",
    "方案卡保留名稱、購買日、金額、期限、可預約額度及日期格，不重複列剩餘與保留合計；點日期看使用人，點方案名或「⋯ → 使用紀錄」原卡展開。",
    "總覽點「全部紀錄」選預約／上課或收款／消費，填日期及方案／項目後翻頁核對；無卡單次及體驗仍可查，返回總覽保留顧客。"
  ],
  "important": "預約存在不代表已出席；待核帳購買也不代表已啟用方案。",
  "details": [
    "方案、交易與預約的查看權限分開，部分分頁或資料可能不顯示。此方案紀錄按實際持有卡片篩選，同名的另一次購買不會混入；尚未綁卡的預約不會推算成已使用此方案。",
    "共用方案格子呈現整份方案的已上課進度，不把其他使用人的紀錄當成本學員。權限範圍不完整、來源或總堂數待核對時保留完整明細；點數方案維持使用明細。退款、作廢與取消仍回原紀錄處理。",
    "新版運動購買與上課歷史採單行摘要，展開再看方案、期限、操作人及備註。永久指定位置尚未綁卡時顯示「點名時核對方案」與未扣抵，不代表體驗客、已付款或資料遺失，不要為此重發卡。",
    "四模組堂數／次數方案以一份方案、一組日期格呈現，寬容器每排最多10格，窄面板依可讀寬度換行。出席或補登填實際日期，註銷顯示註銷日期及標記；未使用留白，預約保留不是已使用。點日期看使用人，共卡顯示整份進度，不將其他人紀錄當成本人出席。",
    "方案摘要顯示實際有效期限，無期限明示；日期缺漏或餘額與紀錄不一致時保留核對提示及完整明細，不能由空白格推算沒有使用。點數方案維持餘額及扣點明細，不造日期格。",
    "從顧客清單或名單開啟方案時使用同店同修訂的完整方案與日期格；讀取中不代表沒有方案。失敗按重試，異動或換店後重新核對；預讀摘要不能取代收款、扣堂與修改時的權威檢查。",
    "總覽方案卡名稱靠左，可預約堂數／可用點數、期限及「⋯」靠右；窄面板可換行，不把名稱或日期格收掉。管理從右側選單進入；點方案名稱仍可開完整明細，補登及修改仍需原權限與確認。",
    "主要方案、日期格與下次預約讀取中不是空資料；顯示「顧客資料讀取失敗」時按「重試」，不要重建方案。完整歷史與方案管理按需要載入；預讀不代表每次首次開啟零等待，也不取代當下授權。",
    "音樂期別、購買批次與收款從指定方案進入；待收／待核帳涵蓋全部購買，開啟重新核對金額。收款事件更新摘要不覆蓋其他卡與未送出草稿；讀取中不等於零元或已收款。",
    "運動／音樂有原生補課來源的已扣堂日期格，可在原日期顯示黃色「已排補」或綠色「已補課」；點格子看實際補課日期、時間及狀態，保留原未出席／請假與帳本歷史。已預約不等於已補課，取消、再次請假或未到不當完成；來源衝突或讀取不完整先查明細。",
    "補課來源依同店同學員原預約核對，不靠姓名日期猜；共用方案仍顯示整份進度，不表示本人都已出席。更正後以最新原紀錄重新顯示，原扣堂日期不換成補課日期；補課卡後來關閉或過期不抹除已完成紀錄。美業沒有原生補課來源，維持原未出席顯示，不新增補課能力或改退款／扣堂規則。"
  ],
  "success": "能把同一學員的方案、購買狀態與上課紀錄對應起來。",
  "permission": "customer.read",
  "feature": null,
  "modules": [
    "course"
  ],
  "kind": "howto",
  "verification": "source-reviewed",
  "sources": [
    "src/app/(dashboard)/dashboard/courses/member-workspace.tsx",
    "src/components/admin/plan-card-header.tsx",
    "src/components/admin/customer-primary-content.tsx",
    "src/server/services/course-progress-makeups.ts",
    "src/server/services/course-card-progress-projection.ts",
    "src/components/admin/lesson-progress-grid.tsx",
    "src/components/admin/plan-makeup-detail.tsx"
  ]
},
  {
    id: "C130", "publicHelp": true, category: "customers", title: "店內備註與本次上課備註有何不同？",
    summary: "長期提醒放學員資料，單次交代放該筆預約。", answer: "兩種備註都不能代替點名、取消或收款操作。",
    path: "顧客管理 → 顧客詳情 → 基本資料；課表 → 課程名單 → 本次備註鉛筆", keywords: "備註 長期提醒 本次上課 教練 教師 留言 草稿 原列編輯 全文 標籤 取消 資料已有更新 教師備註 名單同步 結果待確認 重新讀取",
    steps: ["長期服務提醒在學員基本資料編輯店內備註。", "只涉及這一堂時，在正確課次及學員列點本次備註鉛筆，原列展開編輯後明確儲存。", "核對原列更新內容；摘要截斷時點標籤與備註區查看全文，關閉後回原名單。"],
    important: "備註供授權人員查看，不是私人筆記；保留草稿不代表已儲存，備註不能代替點名或收款。",
    details: ["店內備註需顧客編輯權限；後台本次備註需預約編輯權限，且需符合原課次及預約狀態。已取消課程預約不能修改本次備註。", "課程本次備註最多 1000 字；原列鉛筆不跳整筆詳情。Enter 可換行，取消或 Escape 遇未儲存修改會先詢問；儲存進行中會鎖住儲存與取消，避免重複送出。", "只有看到明確成功提示與原列新內容才算完成。失敗會保留輸入；資料已被別人更新時先核對目前內容，需要時選保留我的輸入，再確認後儲存。", "草稿依目前帳號、門市、瀏覽器及課次隔離，不會自動送出；儲存只改本次備註，不改點名、期數、付款或歷史。",
"音樂課次上方的教師備註與學員列本次備註分開。教師備註送出後先顯示儲存／更新中，只有名單同步完成才顯示完成；已儲存但名單同步未完成時重新讀取，不能把同步失敗當成沒存而重送。結果待確認時輸入保留，可關閉編輯後重新開啟名單查原結果；他人已修改時先核對，勿覆蓋。"
],
    success: "長期與本次內容各保留在正確位置，預約及帳務狀態不變。",
    permission: "customer.read", feature: null, modules: ["course"], kind: "explanation", verification: "source-reviewed",
    sources: ["src/app/(dashboard)/dashboard/courses/member-workspace.tsx", "src/app/(dashboard)/dashboard/courses/roster.tsx", "src/components/admin/inline-roster-note.tsx", "src/components/admin/roster-reminders.tsx", "src/server/actions/course-members.ts",
"src/app/(dashboard)/dashboard/courses/use-teacher-note-snapshot.ts"
],
  },
  {
    id: "C131", "publicHelp": true, category: "hours", title: "如何設定每週營業、公休及預約開放日期？",
    summary: "先設定每週規則，再處理特殊日期與會員可預約範圍。", answer: "營業時間限制排課範圍；會員可預約範圍另由預約開放設定控制。",
    path: "設定 → 營業與預約", keywords: "每週營業 公休 特殊日期 預約開放 期限 日期",
    steps: ["開啟每週營業時間，核對各日規則並儲存。", "有例外日期時開啟特殊公休／調整日期，設定當日規則。", "核對預約開放設定並儲存，再查看課表及會員可預約範圍。"],
    important: "有課程或預約衝突時需先處理衝突，不能直接用公休覆蓋。",
    details: ["特殊日期優先於每週設定；回復預設會移除當日覆寫。", "調整營業時間不會自動建立新課次；有課次才能讓會員選課。"],
    success: "重新開啟後規則正確，課表與會員開放範圍符合設定。",
    permission: "business_hours.manage", feature: null, modules: ["course"], kind: "howto", verification: "source-reviewed",
    sources: ["src/app/(dashboard)/dashboard/courses/settings-workspace.tsx", "src/server/actions/course-business-hours.ts", "src/server/actions/course-booking-window.ts"],
  },
  {
    id: "C132", "publicHelp": true, category: "hours", title: "課程預約與自行取消截止時間怎麼設定？",
    summary: "在營業與預約分別設定兩個截止時間。", answer: "預約截止與取消截止是不同限制，請分別核對。",
    path: "設定 → 營業與預約 → 預約與取消截止", keywords: "預約截止 取消截止 提前 分鐘 逾期 不能取消",
    steps: ["找到預約與取消截止區塊，查看目前設定。", "分別調整預約及自行取消的提前時間，確認後儲存。", "重新開啟核對；請會員以我的預約顯示的自行取消截止時間為準。"],
    important: "超過自行取消期限請聯絡店長，不要以刪除帳號或重建預約處理。",
    details: ["自由預約先保留額度，出席才扣；固定期課未到仍扣堂，不提供補課券。", "改截止時間不等於退款，也不會放寬開放選課名額或方案限制。"],
    success: "設定保留正確，會員畫面顯示對應截止時間。",
    permission: "business_hours.manage", feature: null, modules: ["course"], kind: "howto", verification: "source-reviewed",
    sources: ["src/server/actions/course-settings.ts", "src/app/(dashboard)/dashboard/courses/settings-workspace.tsx", "src/app/(customer)/book/course-portal-client.tsx"],
  },
  {
    id: "C133", "publicHelp": true, category: "hours", title: "值班聯動開啟後，如何影響排課？",
    summary: "啟用時教練值班需涵蓋完整課程，僅開始時間相符仍可能衝突。", answer: "值班聯動是排課檢查條件，不能代替教練授課資格。",
    path: "設定 → 營業與預約 → 值班聯動 → 查看值班概況", keywords: "值班聯動 排班 教練 衝突 完整課程",
    steps: ["先查看值班聯動目前是否啟用。", "開啟值班概況，核對教練與整堂課的起訖時間；需要調整時由有權限者修改。", "回課表重新預覽排課，確認值班、教室及教練時段都無衝突。"],
    important: "不要為了略過一堂衝突而直接改全店設定，先確認實際教練班表。",
    details: ["未啟用時值班供參考；排課仍須符合其他時間與資源規則。", "值班管理需要值班管理權限；教練可教授課程需到人員設定另行配置。"],
    success: "排課預覽通過，教練值班涵蓋預定課程。",
    permission: "duty.manage", feature: null, modules: ["course"], kind: "explanation", verification: "source-reviewed",
    sources: ["src/app/(dashboard)/dashboard/courses/settings-workspace.tsx", "src/server/actions/duty.ts", "src/lib/course-scheduling.ts"],
  },
  {
    "id": "C134", "publicHelp": true,
    "category": "plans",
    "title": "剩餘、預約保留與可用額度怎麼看？",
    "summary": "先看全部有效方案合計，再展開正確卡片核對單位、期限及預約保留。",
    "answer": "總剩餘、已預約與可用會分點數／堂數合計；同一共卡只算一次，個別卡仍保留自己的期限與限制。",
    "path": "顧客管理 → 顧客詳情 → 持有方案 → 卡片與預約明細",
    "keywords": "剩餘 已預約 還可預約 點額度 共同餘額 額度已全數預約 紀錄剩餘 約不到 永久固定位置 不預留 點名時核對方案 總覽 可用 預約保留 計算口徑 總覽 可用 預約保留 計算口徑",
    "steps": [
      "在後台學員持有方案先看全部有效方案的總剩餘、已預約與可用，點數／堂數分開。",
      "再展開個別方案核對名稱、單位、到期日、適用課程及持有人／共卡人。",
      "有保留額度時查看學員、課次、日期與占用額度；仍約不到再查效期、停用、容量及截止時間。"
    ],
    "important": "有剩餘不代表可立即預約；額度可能已保留給其他課次。",
    "details": [
  "有效方案合計不受後台 20 筆清單分頁影響；21 張以上仍應計入。過期與停用不列入有效合計。",
  "「共同餘額」由共卡人一起使用，同一張共卡只算一次，不能當成每人各一份；點數與堂數不可相加。",
  "已全數預約與已用完不同；已到期／停用的紀錄剩餘只供查詢，不代表還能預約。",
  "後台預約明細需預約、方案及顧客查看權限；所屬店長僅看授權學員。固定期課綁指定課次，不可拿剩餘堂數約任意課程。",
  "新版運動永久固定位置不預留課卡額度，不能以位置數直接扣減可用合計；出席或未到結算才核對有效適用方案。單次與舊預約仍可能保留額度，固定期課仍受指定課次限制。",
  "總覽以「可用」為主要摘要，「預約保留」另列且零保留不重複顯示；可展開計算口徑核對有效期、適用項目與限制。下次預約不代表所有方案都有占用，不能用預約日期猜保留額度。"
],
    "success": "可用額度與預約保留可對應，能確認不能預約的具體原因。",
    "permission": "wallet.read",
    "feature": null,
    "modules": [
      "course"
    ],
    "kind": "explanation",
    "verification": "source-reviewed",
    "sources": [
      "src/app/(dashboard)/dashboard/courses/member-workspace.tsx",
      "src/app/(customer)/book/course-portal-client.tsx",
      "src/app/(dashboard)/dashboard/courses/card-browser.tsx",
      "src/app/(dashboard)/dashboard/courses/card-reservations.tsx",
      "src/server/actions/course-card-reservations.ts"
    ]
  },
  {
  "id": "C135", "publicHelp": true,
  "category": "health",
  "title": "如何新增、編輯或刪除本店量測？",
  "summary": "從顧客詳情的健康追蹤查看曲線與管理本店量測。",
  "answer": "新增或編輯需有顧客檢視與編輯權限，刪除另限具管理資格的本店店主、店長或合作店長。",
  "path": "顧客管理 → 顧客詳情 → 健康追蹤",
  "keywords": "健康追蹤 量測 體重 日期 歷史 修改 健康紀錄 九項指標 量測日期 曲線 30筆 完整歷史 肌肉量 100kg 管理本店量測 新增量測 編輯量測 刪除量測",
  "steps": [
    "核對學員後開健康追蹤，依量測日期直接看九項指標，再選指標查看曲線。",
    "點上方「新增量測」，或展開「管理本店量測」選對日期再編輯或刪除。刪除前核對確認視窗的日期與數據。",
    "新增或編輯時，填寫實際量測日期與數據，儲存後返回核對紀錄。"
  ],
  "important": "量測日期只能選今天或之前。只能管理本店紀錄，刪除後無法復原。",
  "details": [
    "後台新增與修改需要顧客編輯權限；共卡不開放其他成員的健康資料。讀取失敗時用重新讀取，不當作沒有紀錄。",
    "曲線最多30筆，較舊可編輯歷史由原入口查，不把圖上筆數當全部紀錄；音樂的健康資格未擴張。桌機及窄面板依欄位閱讀，不以差值推論健康結果。",
    "後台量測的肌肉量輸入範圍為 5～100 kg，依實際量測值與單位填寫；舊紀錄不需重建，資料讀取失敗或超出範圍時先核對，不把輸入上限當健康標準。"
  ],
  "success": "儲存或刪除後，在清單核對該日期的紀錄。",
  "permission": "customer.read",
  "feature": "ai_health_summary",
  "modules": [
    "course",
    "beauty"
  ],
  "kind": "howto",
  "verification": "source-reviewed",
  "sources": [
    "src/lib/health-record-input.ts",
    "src/components/staff-customer-health-tracking.tsx",
    "src/server/actions/staff-customer-health.ts"
  ]
},
  {
    id: "C136", category: "staff", title: "如何切換會員／教練身分並使用我的工作？",
    summary: "從本店會員入口登入，具教練工作身分者可切換我的工作；店長後台帳號與授課身分分開。", answer: "教練工作身分與一般會員、店長後台權限各自獨立，需先由店家完成連結及授課資格設定。",
    path: "本店會員入口 → 我的工作", keywords: "教練 老師 會員 身分切換 我的工作 課表 名單 授課紀錄 店長分離 同一人連結 記住身分 返回收入 重新整理",
    steps: ["從正確課程店入口登入，確認畫面店家名稱。", "有身分切換時選我的工作，按日期查看自己的課次與名單。", "依實際情況處理點名或本次備註；查看授課紀錄時確認月份與統計說明。"],
    important: "看到工作入口不表示具有店長後台權限，也不能處理其他未授權教練的課次。",
    details: ["沒有我的工作時請店家核對教練／老師身分、顧客帳號連結與授課資格。店長本人也授課時，後台店長與前台授課身分是兩筆帳號，可在後台標記為同一人，但不共用權限。", "同帳號、同門市會在瀏覽器記住最後選的會員／我的工作身分；重新整理或從我的收入返回時仍回到我的工作。實際可用身分仍以伺服器權限為準。", "純工作身分可能無會員操作；授課紀錄不等於授課費已支付，付款請查看營運紀錄。解除同一人連結不會刪除兩邊身分或歷史。"],
    success: "能看到自己的工作課次，會員與教練操作範圍清楚。",
    permission: "staff.view", feature: null, modules: ["course"], kind: "howto", verification: "source-reviewed",
    sources: ["src/app/(customer)/book/course-portal-client.tsx", "src/app/(dashboard)/dashboard/courses/staff-workspace.tsx"],
  },
  {
    id: "C137", "publicHelp": false, category: "money", title: "銀行轉帳資料與體驗價格在哪裡設定？",
    summary: "在收款與體驗分別維護銀行資訊及體驗設定，付款聯繫沿用店家官方 LINE。", answer: "設定收款資料不會自動核帳，會員回報轉帳後仍需店家確認實際入帳。",
    path: "設定 → 收款與體驗", keywords: "銀行 轉帳 帳號 體驗價格 調整範圍 官方LINE 附加項目 加購 免費 圖片 收退款 教學項目 適用 群組 課次 預覽",
    steps: ["在銀行轉帳資訊核對銀行名稱、代碼與帳號，修改後儲存。", "在體驗設定核對預設價格與可調整範圍，另行儲存。", "重新開啟確認；付款聯繫資訊需到店家資料核對官方 LINE。"],
    important: "銀行資訊與體驗價格是不同設定；每區都需確認儲存成功。",
    details: [
  "銀行編輯需要方案編輯權限，體驗設定另受對應權限限制；沒有按鈕時請有權限者處理。",
  "體驗設定套用新體驗單，不表示已收款或已完成出席；不要拿舊交易金額驗證新預設。",
  "附加項目與共同商品由獨立的 add_ons.manage 權限管理，不受本題銀行設定權限取代；管理與收退款分見 ADD01／ADD02。"
],
    success: "銀行與體驗設定保留正確，新流程顯示對應資訊。",
    permission: "plans.edit", feature: null, modules: ["course"], kind: "howto", verification: "source-reviewed",
    sources: ["src/app/(dashboard)/dashboard/courses/settings-workspace.tsx", "src/server/actions/course-settings.ts", "src/server/actions/course-add-ons.ts", "src/components/add-ons/booking.tsx"],
  },
];
