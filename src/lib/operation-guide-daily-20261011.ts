import type { OperationGuide } from "./operation-guide-types";

/** Backend source review at main ca7a15a9; signed-in acceptance is recorded separately. */
export const dailyOperationGuides20261011: OperationGuide[] = [
  {
  "id": "A15", "publicHelp": false,
  "category": "booking",
  "title": "蒸足多人預約如何補同行資料或臨時加人？",
  "summary": "首次體驗多人預約可逐位補姓名與電話，或在容量足夠時臨時加人；原預約人數與現場新增會分開保留。",
  "answer": "點資料建檔後一次輸入姓名與電話；電話重複時必須明確選用本店既有顧客。臨時加人最多保留四個位置，不能用改人數覆蓋原預約歷史。",
  "path": "預約管理 → 多人首次體驗預約 → 到店人員／＋臨時加人",
  "keywords": "蒸足 多人預約 同行者 補資料 資料建檔 姓名電話 一次輸入 重複電話 使用此人 臨時加人 現場加人 四人 WALK_IN 原預約人數 容量 更多操作 刪除同行者 取消名額 不保留取消紀錄 操作稽核 附加項目 加購 飲品 零元 收退款 緊湊人員列 全部方案 返回原預約 已收款補建檔 原收款 稽核 身分連結",
  "steps": [
    "開啟正確的多人首次體驗預約，在「到店人員」核對原預約位置；空白同行點「資料建檔」。",
    "一次輸入姓名與電話後選「儲存並加入」；電話重複時核對候選並明確選「使用此人」，不能直接改既有顧客姓名。現場多一人時先選「＋臨時加人」，再處理該位。",
    "重新開啟明細，核對每位姓名、位置來源與總人數；需查看電話、店內備註或歷史紀錄時點該位「顧客資料」，完成後返回原預約。"
  ],
  "important": "取消名額保留取消紀錄；刪除同行者會移除該列並減少人數，不保留取消紀錄，但仍有操作稽核。原約與臨時加入的同行者都可依限制刪除，預約人本人不能刪除。",
  "success": "每位到店者位於正確位置，原約與臨時加入可區分，沒有重複顧客、超過容量或重複加人。",
  "details": [
    "附加項目功能開通後，先到左側店務管理的「附加項目」設定品項；蒸足只增加金額、不增加時間。個人項目每項一份；共同商品由整筆預約選取數量，不隨人數自動增加。後台可核對預約共同商品，送出預約只建立商品應收，不表示已付款；一般方案與補課維持原流程。到店人員的附加項目先顯示已選品項與未收金額；點「調整品項」才展開選取，儲存後回摘要。收款點主要「收款」按鈕，退款在「更多操作」，兩者與主服務分開，不增加扣堂。查閱需收款紀錄權限，修改、收款及退款另依各自權限。",
    "附加項目確認已收款後會連動現金帳；已有款項的品項要減少金額時先退回差額。取消預約不會自動退款，仍需核對實際款項；有附加項目歷史者須保留名額並使用取消，不能直接刪除。",
    "建檔與候選查詢都限目前門市；同一門市一支電話只能對應一位顧客。不同人共用電話時需先改用各自電話，不能強制合併。補姓名不增加容量，只有「＋臨時加人」會新增位置。",
    "本流程目前用於 FIRST_TRIAL 逐人預約，新增仍受四人與時段容量限制；取消的位置保留，不拿來換人。共卡、跨店卡與既有 PACKAGE_SESSION／補課整組不因此開放。",
    "同行者的次要操作收在「⋯」。待到店或已取消且符合條件者可選「× 刪除同行者」；確認後只移除預約位置，不刪除顧客主檔。已到店、開始服務、收款或曾完成服務的紀錄不能直接刪除，即使退款或撤回也須先核對。",
    "處理中不能重複送出或關閉上層；連線中斷會保留輸入，先重開原預約確認是否已加入或移除再重試；刪除過的臨時加人請求不能重送復活。",
    "到店人員採逐人緊湊列，先看姓名、狀態與本次服務，再看方案摘要；有多張方案時展開「全部方案」。這只是呈現方式，不改各人方案、收款或原預約位置。",
    "未建檔同行者已收款後，符合條件仍可從原位置「資料建檔」補綁本店顧客；保留原同行位置、原款項與稽核，不改原交易的顧客歸屬、不重收款。原款項須成功、未更正或退款且對應同一預約與同行位置，門市也須已具備此功能；顯示尚未開放或原收款不一致時先核對，不自行換人、刪除名額或重建預約。已連結身分不能藉補建檔任意換人。"
  ],
  "modules": [
    "steamfoot"
  ],
  "permission": "booking.update",
  "additionalPermissions": [
    "booking.read"
  ],
  "feature": null,
  "kind": "howto",
  "verification": "source-reviewed",
  "sources": [
    "src/components/add-ons/steamfoot-participant.tsx",
    "src/server/actions/steamfoot-add-ons.ts",
    "src/app/(dashboard)/dashboard/bookings/booking-companion-editor.tsx",
    "src/app/(dashboard)/dashboard/bookings/booking-participant-checkout.tsx",
    "src/server/actions/booking-participants.ts",
    "src/server/services/booking-participant-walk-in.ts",
    "src/app/(dashboard)/dashboard/bookings/booking-person-details.tsx",
    "src/server/services/booking-participants.ts",
    "src/server/services/booking-participant-payment.ts",
    "src/server/services/booking-participant-lifecycle.ts"
  ]
},
  {
  "id": "A16", "publicHelp": false,
  "category": "money",
  "title": "蒸足多人首次體驗如何逐人收款、扣本人方案或標記未到？",
  "summary": "每位到店者各自選體驗收款或本人方案；選方案只先預留，另按完成才扣堂，未到、取消與撤回也逐位處理。",
  "answer": "體驗款以每人一筆收款並完成；本人方案先預留，再由該位的完成按鈕扣 1 堂。不要用整組金額或預約者方案套到所有同行。",
  "path": "預約管理 → 多人首次體驗預約 → 到店人員 → 體驗收款／使用本人方案",
  "keywords": "蒸足 逐人收款 同行 未建檔 體驗費 499 獨立收費 收款並完成體驗 讀取收款方式 本人方案 預留 完成扣一堂 撤回 退堂 未到 取消名額 代付 已服務 已收 組完成 有效方案 恢復名額 誤取消 刪除同行者 更多操作 月曆摘要 剩餘堂數 到期日 方案待核對 確認收款 取消收款 原列收款 新購方案 下次使用 新購待付款 體驗作廢 單次作廢 作廢收款並恢復待服務 還原待到店 重新收款 同行不受影響",
  "steps": [
    "逐位核對本次使用方式、服務與收款／扣堂狀態；要使用本人方案時，先確認該位已連結本店顧客，並從常駐的有效方案摘要核對剩餘與期限。",
    "體驗者先點本人列的「收款並完成 $金額」，在原列展開的收款區填實收、付款方式與備註，再按「確認收款 $金額」。未建檔同行依權限在自己的欄位收費，不建立假顧客。要使用方案，從本人「⋯」選「改用方案／更換方案」，選好只先預留，再另按「完成並扣 1 堂」。",
    "未到、取消預約與已完成者的「撤回完成」收在本人「⋯」；先核對姓名、狀態及確認內容。每次只送出一次，核對各位狀態；結果不明先查原預約、方案與交易紀錄。"
  ],
  "important": "逐人體驗與 A14 的舊單次整組總額不同。取消名額不等於退款；刪除同行者也不能用來抹掉已收款或服務紀錄。購買本人方案是另一筆結帳；共卡與跨店卡目前不在此入口。",
  "success": "每位只有一個最終狀態，體驗款與本人扣堂各自歸屬正確；全員處理後整組結束，沒有重複收款或重複扣堂。",
  "details": [
    "體驗收款區在本人原列展開，不另開一層收款視窗；按「確認收款 $金額」成功才完成該位，確認後收合並顯示已收金額與付款方式。付款方式或方案仍在讀取時不能把空表單當作可送出。",
    "未建檔同行款項永久連回原預約與該位置，不增加預約人的體驗紀錄、點數或推薦事件。",
    "選本人方案只建立保留並保持待到店；另按完成才扣堂。撤回方案完成會退回該堂並作廢零元扣堂紀錄；取消／未到釋放保留。已收體驗款撤回仍保留原款項，先作廢或全額退款後才可改方案。",
    "本人方案只列同店、已生效、未到期且扣除其他預約保留後仍有可用堂數的方案；讀取失敗不會誤顯示成沒有方案，只能重試讀取。",
    "已取消者在「⋯」選「恢復名額」，成功後回到待到店；仍檢查時段容量、預留權益及目前狀態，不自動收款或完成。已收款、已到店、曾服務或整組已結束時可能阻擋，先核對，不用刪除再重建來繞過。",
    "一人代付可寫在各位收款備註，但仍須每人留下獨立款項；已完成者可在本人名下購買方案，購買成功不會改寫已收體驗費。",
    "月曆待到店的逐人方案摘要已恢復剩餘堂數、方案名稱與到期日；這不改變選方案先保留、完成才扣堂的流程。方案待核對時先查看原方案，不重複指派、收款或完成；已完成摘要另顯示已扣 1 堂。",
    "「取消收款」只收起未送出的收款表單；有修改會先詢問是否捨棄，處理中不得離開。取消表單不等於取消預約、撤回服務或退款。",
    "已完成體驗且符合購買資格者可直接點「＋新增方案」；新購成功摘要顯示下次使用，不自動改成本次扣堂，也不改寫原體驗收款。若顯示新購方案待付款／尚未開通，先核對原交易，不當成可用方案或重買。",
    "體驗或無卡單次服務款登記錯誤時，依交易作廢權限從原交易選「作廢收款並恢復待服務」，原因選填；成功後原交易對應的那一位回到待到店，清除到場／完成及原收款關聯，可再核對正確金額結帳。其他同行的完成與原收款保持不變，整筆預約摘要同步更新；這與只「撤回完成」仍保留款項不同。原作廢交易與稽核保留，仍有其他有效收款或已取消的預約不一律重設；狀態衝突不強行還原，不用刪除同行或新增預約繞過。"
  ],
  "modules": [
    "steamfoot"
  ],
  "permission": "transaction.create",
  "additionalPermissions": [
    "booking.read"
  ],
  "feature": null,
  "kind": "howto",
  "verification": "source-reviewed",
  "sources": [
    "src/app/(dashboard)/dashboard/bookings/booking-participant-checkout.tsx",
    "src/server/actions/booking-participants.ts",
    "src/server/services/booking-participant-payment.ts",
    "src/server/services/booking-participants.ts",
    "src/server/queries/booking.ts",
    "src/lib/booking-plan-expiry.ts",
    "src/app/(dashboard)/dashboard/bookings/booking-person-details.tsx",
    "src/server/services/booking-participant-lifecycle.ts",
    "src/server/actions/transaction.ts"
  ]
},
  {
    id: "I21", "publicHelp": true, category: "settings", title: "設定按儲存後，怎麼確認真的成功？失敗可以直接重按嗎？",
    summary: "蒸足、運動與音樂設定會先回報已確認的儲存結果，再原地更新清單或摘要；失敗保留輸入供核對與重試。",
    answer: "只以成功訊息、原地更新及重新開啟後的值判定完成；沒有明確成功時保留草稿，先確認目前狀態再重試。",
    path: "設定／課程店務設定 → 編輯項目 → 儲存",
    keywords: "設定 儲存成功 即時更新 原地更新 背景同步 失敗重試 連線中斷 草稿保留 requestId 重新整理 三種業務 已儲存 同步警告 輸入保留 勿重複送出",
    steps: ["修改前先核對目前門市、模組與可寫權限，再送出一次；儲存中不要切店、關閉視窗或連點。", "看到「已儲存」後，核對同頁清單或摘要已更新；確認完成的編輯區會自動收合。新空間等項目會暫時標示剛新增，即使目前篩選不符也可查看。", "若顯示「已儲存；其他頁面更新失敗」，原寫入已完成，畫面會保留目前內容供核對；先重新整理或重新開啟確認，不要再次送出。只有明確儲存失敗或查回未寫入時才重試。"],
    important: "按下按鈕、畫面收合或 HTTP 成功都不能單獨當成業務儲存完成；不要為消除錯誤而重建同名項目或連續送出。",
    success: "成功項目立即顯示且重新開啟值一致；失敗時草稿保留，沒有重複項目或以舊畫面覆蓋新版。",
    details: ["共用儲存流程會阻擋同一表單並行送出，並以穩定請求識別避免不確定結果造成重複；後端仍重新檢查店別、權限、訂閱與資料版本。", "提醒卡的開關與文字設定各自顯示儲存中／失敗；店長通知的不同個別開關可獨立儲存，不會因其中一項處理中鎖住其他偏好。同一開關在完成前仍會阻擋重複切換，總開關或解除綁定處理中也會暫停相關操作。", "提醒分頁的切換與儲存不再依賴整頁重新驗證；請以該開關旁的儲存中、已儲存或錯誤回饋判斷。關閉無草稿的設定視窗可直接回原頁，有草稿或正在儲存仍會先阻擋。", "課程方案、教學項目、人員帳號、蒸足方案、預約開放期限與課程自助預約等設定，寫入成功且同步正常時會收合編輯區；同步警告時保留編輯與已確認值，停用再次儲存，要求重新整理核對。", "部分設定成功後的其他摘要會背景同步；背景更新失敗不等於原設定儲存失敗，請以原項目成功回覆及重新讀取為準。", "全部分店或跨店查看維持唯讀；可看設定不代表能修改。課程空間新增、教師、班型與各模組營業／人員／方案仍各有額外業務規則。"],
    modules: ["steamfoot", "spa", "course"], permission: "", feature: null, kind: "troubleshooting", verification: "source-reviewed",
    sources: ["src/components/admin/use-settings-save.ts", "src/components/admin/use-confirmed-settings-rows.ts", "src/components/admin/use-course-room-create.ts", "src/app/(dashboard)/dashboard/courses/settings-section-editor.tsx", "src/lib/settings-save-outcome.ts", "src/app/(dashboard)/dashboard/courses/course-self-booking-settings.tsx", "src/app/(dashboard)/dashboard/plans/_components/plan-form-drawer.tsx", "src/app/(dashboard)/dashboard/staff/staff-account-editor.tsx", "src/app/(dashboard)/dashboard/reminders/line-notification-recipients-card.tsx", "src/app/(dashboard)/dashboard/reminders/reminder-setting-feedback.tsx", "src/lib/manager-notification-save.ts", "src/components/admin/settings-panel-context.tsx"],
  },
  {
  "id": "C169", "publicHelp": false,
  "category": "staff",
  "title": "音樂教師如何設定可教課程、拆帳比例及 LINE 權限？",
  "summary": "先勾選可教的教學項目，再按各收費方案設定比例拆帳（%）或固定費用（元／次）；工作權限另設。",
  "answer": "未個別設定的方案沿用教學項目預設；老師可以針對每個方案獨立設定比例拆帳或固定費用，不會連帶改到其他方案。LINE 帳號與可用功能分開設定，未選帳號會收起功能但不清除原值。",
  "path": "教師管理 → 新增教師／編輯 → 基本資料／授課與拆帳／授課時間與課表／工作權限與 LINE",
  "keywords": "音樂 教師 老師 可教課程 目前課程 其他項目 停用 未販售 授課設定 一般拆帳 共同分潤 教師彈性拆帳 個別調整 固定鐘點 指定課程拆帳 指定課程薪酬 百分比 班型學費 LINE 綁定 查看自己的薪酬 代學員請假 替學員改期 本人請假 整堂改期 工作權限 授課時間 顧客標頭 加入為老師 今天起 更正過去資料 升遷 調薪 歷史拆帳",
  "steps": [
    "在基本資料填姓名與需要的聯絡資訊；生日、緊急聯絡等選填資料收在更多資料，授課身分不用另選後台角色。",
    "到授課與拆帳的「授課資格」分頁勾選可教項目，可全選；切換「方案計酬」分頁，再於各收費方案按「修改」，選沿用預設、比例拆帳（%）或固定費用（元／次）。",
    "到工作權限與 LINE 選擇帳號，依需要分別開啟查看自己的薪酬、代學員請假、替學員改期、本人課次請假及整堂改期；再到授課時間與課表查看已排課次與可授課時間。共用底部儲存後留在原視窗核對。"
  ],
  "important": "分潤試算只依目前班型定價，不是折扣、贈課或結算後薪資；空白與明確 0% 不同。改教師彈性拆帳比例不會清除既有指定課程設定。",
  "success": "重新開啟後基本資料、已選課程、老師／指定課程拆帳及 LINE 狀態一致，清單立即反映且沒有隱藏剛儲存教師。",
  "details": [
    "教學項目可搜尋並依已選／未選篩選；「全選全部教學項目」選取全部啟用項目，不受搜尋條件限制。系統產生的尾碼不會顯示在課程名稱，但同名項目仍是獨立課程，顯示名稱簡化不改財務規則。",
    "新增後仍留在原視窗；基本資料與可授課時間依序儲存，部分成功會保留成功內容，失敗或結果不明保留草稿供重試。",
    "關閉有實際修改才提示繼續編輯或放棄；單純搜尋與篩選不算修改。每週授課時段及既有課次另有衝突與交接規則。",
    "五個工作權限彼此獨立且預設關閉；代學員請假／改期不等於教師可替自己的課次請假／整堂改期。整堂改期只處理一堂未開始課次，仍檢查教室、教師、衝突與權限，不會更換教師或教室。",
    "只有 Owner 且具人員管理權限可調整這些工作權限；查看薪酬仍需店家月結總開關與已確認月結。教師授課身分與後台人員權限分開，綁定 LINE 不自動授予店長權限。",
    "已有學員可從顧客視窗標頭的「加入為老師」進入授課身分表單，稱呼依店家設定；未儲存前不算新增。入口沿用原人員管理角色、權限與查看模式限制，不因位置前移授予店長或薪酬權限。",
    "一般費率、教學項目預設及體驗拆帳調整，依台灣上課日期只套用今天起適用課次；過去課次與原月結保留，個別人員／方案約定優先。輸入錯誤須從授課人員「⋯ → 更正過去資料」指定範圍並先查看影響，見HIST01；升遷或調薪不要用歷史更正。商品漲價不改已售方案或原收款，既有預約及自訂報價保留。"
  ],
  "modules": [
    "course"
  ],
  "permission": "staff.manage",
  "additionalPermissions": [
    "staff.view"
  ],
  "feature": null,
  "kind": "howto",
  "verification": "source-reviewed",
  "sources": [
    "src/app/(dashboard)/dashboard/courses/staff-workspace.tsx",
    "src/components/admin/music-teacher-fee-editor.tsx",
    "src/server/actions/course-staff.ts",
    "src/server/services/course-teacher-fee.ts",
    "src/app/(dashboard)/dashboard/courses/member-workspace.tsx",
    "src/server/services/course-financial-recalculation.ts",
    "src/server/actions/course-fee-history-correction.ts"
  ]
},
];
