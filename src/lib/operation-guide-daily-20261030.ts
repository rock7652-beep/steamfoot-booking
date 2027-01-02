import type { OperationGuide } from './operation-guide-types';

export const dailyOperationGuides20261030: OperationGuide[] = [
  {
    id: 'F14', "publicHelp": false, category: 'care', title: "LINE 恢復後，為什麼舊通知仍不補發？",
    summary: "外發依核准切換時間、門市與個人偏好處理；未設定或尚未到時間仍停送，入站身分處理獨立。",
    answer: "只核對符合切換後時間的新事件；系統不把舊待送訊息重新當成新事件，不靠店家反覆切換開關恢復。",
    path: '提醒管理 → 發送紀錄；必要時聯絡總部確認系統停送狀態',
    keywords: 'LINE 系統暫停 全站停送 推播 回覆 delivery_paused 開關已開 收不到 不重送 不重綁 舊佇列',
    steps: [
  "先核對原事件時間、門市及發送紀錄，由總部確認已核准的切換時間是否生效。",
  "確認本店「本店 LINE 通知」、收件人及個別通知偏好；既有關閉選擇不會被自動打開。",
  "入站電話與身分驗證可獨立處理；保留原預約／購買並回後台核對，不以沒有歡迎訊息判定失敗。"
],
    important: "程式已從固定全面停送改為核准時間控管；本次沒有讀取或變更正式切換設定，不能據程式已合併宣稱所有店均已恢復送達。",
    success: "能分辨新事件、舊佇列、店家開關與本人連結，不重複建立預約或發送歷史通知。",
    details: [
  "未設定、格式無效或尚未到核准時間，外發仍暫停；符合時間後仍檢查功能、通道、收件人與個別開關。",
  "非同步通知依原事件時間過濾；切換前、缺少時間或不合理未來時間不當作新事件送出。",
  "加入好友的歡迎訊息已移除；加入好友不代表通知授權、綁定或會員登入已完成。",
  "已驗證的入站處理與外發停送切開，不因外發暫停而阻擋本來可安全完成的身分處理。",
  "數位管家後台小鈴噹與 LINE 外發分開；關閉 LINE 不會關閉後台待辦。"
],
    modules: ['steamfoot', 'course', 'beauty'], permission: 'business_hours.manage', feature: null,
    kind: 'troubleshooting', verification: 'source-reviewed',
    sources: [
  "src/lib/line-delivery-pause.ts",
  "src/lib/line.ts",
  "src/app/api/line/webhook/route.ts"
],
  },
  {
  "id": "LN01", "publicHelp": false,
  "category": "customers",
  "title": "店長如何核對顧客 LINE 綁定與會員登入？",
  "summary": "先分清會員登入與通知重綁。顧客出示登入確認碼時，先查原申請，不用開始 15 分鐘重綁。",
  "answer": "有登入確認碼就查「會員登入待確認」，核對本人與同一組有效碼。只有更換通知對象才走重新綁定。",
  "path": "顧客管理 → 顧客總覽 → LINE 通知・管理 → 會員與 LINE 管理",
  "keywords": "LINE 同頁 管理 重新綁定 取消LINE綁定 解除 本人核對 15分鐘 24小時 確認重新綁定 返回 候選身分 狀態旁 手機重綁 不需確認碼 已驗證會員 基本／健康資料 蒸足分頁 LINE身分管理 總覽直達 總覽 LINE通知 管理 返回總覽 通知綁定來源 PHONE CHAT Provider 會員辨識 會員登入待確認 當面核對 確認碼 Provider切換 自動銜接 會員登入待核對 不重複通知 門市信任來源 舊綁定限定修正 到店出示確認碼 首次登入沒提醒 會員與 LINE 管理 申請過期 中央 LINE 帳號 門市登入帳號 雙重身分 收件人衝突",
  "steps": [
    "先核對本人、門市、姓名與手機。從顧客總覽「LINE 通知：…・管理」進入「會員與 LINE 管理」。",
    "蒸足首次登入若有「會員登入待確認」，由具本店寫入及顧客修改權限者當面比對手機上的有效確認碼。相符才選「已核對本人與確認碼，允許重新登入」，到此即可。",
    "只有要重新綁定 LINE 通知時，才填核對原因並開始15分鐘授權，請本人在本店官方 LINE 輸入自己的手機，不要求另外傳確認碼。",
    "後端安全核對通過才自動完成；失敗保留提示並檢查手機或 LINE 是否已屬他人，不重複建顧客或強制覆蓋。",
    "回原概況重新讀取狀態；需要撤銷時取消原申請。解除綁定另有明確確認，並保留預約、方案及收款。"
  ],
  "important": "重新綁定僅具權限的 OWNER／ADMIN 可核准；電話本身不是接管證據，仍檢查已驗證的共用會員、店家與身分衝突。重綁不等於已登入或通知送達。",
  "success": "原頁狀態與實際關聯一致；預約、方案及消費歷史保留，沒有誤改其他顧客或門市。",
  "details": [
    "未綁定顧客不再以產生24小時綁定碼為主要步驟；採店長本人核對後15分鐘手機重綁。",
    "同一人同時有門市登入帳號和中央 LINE 帳號，不代表重複綁定。門市登入帳號不算第二個中央收件人。請在原顧客資料分別查登入和本店通知；若中央帳號或會員歸屬確有衝突，請交總部核對，不要解除原綁定。",
    "符合條件時沿用已驗證中央會員身分；不同會員或衝突仍拒絕，不借別店資料覆蓋。",
    "處理失敗的原申請仍可依提示重試，不能因一次失敗就推定已用完或建立重複申請。",
    "通知恢復與入站處理分開，見 F14；本題只教後台核對與授權，不重建前台指南。",
    "LINE已綁定通知不等於已證明會員身分。只傳電話、可轉傳的聊天連結（PHONE／CHAT）或未記錄來源，不單獨授予會員登入、AI本人資料或店務；可信來源或本人的已驗證LINE登入仍需後端核對。不同Provider的識別值不假定相同，不靠姓名電話覆蓋既有會員。",
    "蒸足一般未綁定且沒有其他人同時申請的首次登入，顧客詳情可先有待確認紀錄，顧客要求通知門市才另嘗試提醒。確認碼自首次申請起 24 小時內有效，通知不會延長期限。逾時或碼不符時不要核准。核准只限原申請、通道與顧客，不等於通知已綁定或當場建立登入。身分、電話、歸屬衝突或逾時須重讀核對，不用通知電話自助核准。顧客下次重新開啟時由系統續接，不必要求重填已核准資料。獨立Provider仍沿本店流程，不借中央流程放行。",
    "切換至本店LINE Provider後，系統能證明是原已驗證會員時，會銜接原會員與權益，不要求重綁、人工核對或另建顧客；電話或可轉傳連結仍不單獨作身分證據。無法證明或有衝突才進「會員登入待核對」，與AI顧客需求分開、不計日報需求。重複申請沿同店同顧客提醒更新，不重複通知；人員允許登入或會員完成登入後自動結案，但若仍有其他未核對申請則保留。未核對申請與通知連結各沿原期限，不用反覆解除綁定。",
    "2026/12/6另案經授權，蒸足三店指定的舊通知綁定已標為門市信任來源，符合原登入條件者可沿用。這是特定既有資料的修正，不是全店免驗證開關，也不延伸到日後未知來源、PHONE／CHAT或其他顧客；未符合條件者仍走原人工核對。本指南不要求店長重做該批修正、不教批次改身分。"
  ],
  "modules": [
    "steamfoot",
    "course"
  ],
  "permission": "customer.identity.rebind",
  "additionalPermissions": [
    "customer.read",
    "customer.update"
  ],
  "feature": null,
  "kind": "howto",
  "verification": "source-reviewed",
  "sources": [
    "src/app/(liff)/liff/onboarding/actions.ts",
    "src/server/services/central-line-recipient.ts",
    "src/server/services/central-line-recipient-loader.ts",
    "src/components/admin/store-member-connection-panel.tsx",
    "src/server/actions/store-member-connection.ts",
    "src/app/(dashboard)/dashboard/customers/_components/customer-panel-advanced.tsx",
    "src/app/(dashboard)/dashboard/customers/[id]/line-binding-section.tsx",
    "src/server/actions/customer-panel-advanced.ts",
    "src/server/actions/customer-line.ts",
    "src/server/services/customer-line-binding-code.ts",
    "src/server/services/customer-line-unlink.ts",
    "src/server/services/line-rebind-execute.ts",
    "src/app/(dashboard)/dashboard/customers/_components/customer-detail-drawer-content.tsx",
    "src/server/services/line-link-trust.ts",
    "src/server/services/store-ai-module.ts",
    "src/server/services/liff-login-review-reminder.ts",
    "src/server/services/liff-login-recovery.ts",
    "src/server/services/store-provider-login-link.ts"
  ]
},
  {
    id: 'C179', "publicHelp": true, category: 'plans', title: '同項目有多張方案，為什麼餘額合計、點名卻提示先繳費？',
    summary: '新版按同授課／服務項目核對有效權益，分單位合計；一般扣用依先買先扣，安排位置不代表已付款。',
    answer: '先核對項目、顧客、有效期、共用授權與可用額度；餘額不等於尚可使用，未繳費者可先安排，但不能略過結算檢查。',
    path: '課表／班表 → 原課次或預約名單 → 餘額、繳費／購買方案與出席狀態',
    keywords: "課後剩餘 目前餘額 方案／剩餘 可用額度 項目權益 先買先扣 同項目方案合計 剩餘 可用 分單位 堂 點 次 先排後付 先繳費 尚未扣堂 音樂 運動 美業 混合課 原固定名單 自由選課 取消後重選 同科目 一次一張 已購快照",
    steps: ['在原名單核對授課／服務項目及顧客；同名課或同價方案不等於同一權益。', '分別查看剩餘與可用；已預約占用會影響可用，堂、點或次不混加，共用卡不重複計算。', '需要購買或繳費時從原名單入口處理並核對原交易；購買成功不會自動點名。若連線中斷先依 FIN02 核對，不重收。', '實際上課／服務後才處理出席或完成。提示先繳費、無有效方案或額度不足時停止，回原顧客權益核對，不手動補點或重建預約。'],
    important: '先買先扣仍需同項目、有效期、單位、名單及共用授權相符。已完成歷史、期初匯入及來源綁定的補課權益保留原規則，不任意換卡。',
    success: '原預約、購買與扣抵歷程能對應；沒有因餘額合計重複扣堂或把尚未付款當作完成。',
    details: [
  "運動與音樂新版一般排課先選項目，可安排未購課的既有學員；名單內購課後更新同項目餘額。出席結算會重新核對可用卡，符合資格者按購買先後扣用，購買時間相同再以固定順序處理。",
  "課程名單的「課後剩餘」若顯示「目前 5 堂」，這 5 堂還沒扣本堂。新版運動的「方案／剩餘」也先看目前餘額，再看扣除預約保留後的「可用」。兩個數字不同，不代表重複扣堂。",
  "同項目合計只是摘要；不會合併實際卡片、改寫購買批次或混合不同單位，退款、更正仍回原交易與帳本。",
  "美業保留已付單次服務及專用帳務流程。未付的一般服務若沒有足額適用方案，不能直接完成；已部分收款仍須先結清，不用新卡默默抵掉未收款。體驗仍依原資格與收費流程。",
  "原本待處理且綁卡的一般預約，結算時可重新核對同項目卡並留下釋放／保留與更換來源紀錄；既有已扣款歷史不因此回寫，取消或恢復仍依原帳本。",
  "運動原生課卡以同店科目核對，固定名單與自由選課皆適用；同科目 A1／A2／A3 可用額度分單位合計，其他科目不計入。已有有效綁卡沿用來源，未綁卡先買先用，一次只扣一張；預約保留、效期、授課資格與共卡權限仍須符合。",
  "適用多科目的卡在已勾選科目共用同一份額度，不是每科各一份；名單合計去重。科目未知的舊卡先核對，不推測為全科通用，操作見 C181。"
],
    modules: ['course', 'beauty'], permission: 'booking.read', additionalPermissions: ['wallet.read'], feature: null,
    kind: 'troubleshooting', verification: 'source-reviewed',
    sources: [
  "src/lib/item-entitlement.ts",
  "src/components/admin/item-balance-summary.tsx",
  "src/app/(dashboard)/dashboard/courses/roster.tsx",
  "src/server/services/sports-card-selection.ts",
  "src/server/services/music-item-cards.ts",
  "src/server/services/course-item-attendance.ts",
  "src/server/services/course-booking.ts",
  "src/server/beauty/item-entitlement.ts",
  "src/server/beauty/booking.ts",
  "src/lib/sports-entitlement.ts",
  "src/server/services/sports-roster-balance.ts"
],
  },
  {
    id: 'FIN02', "publicHelp": false, category: 'money', title: '購買、收款或核帳中斷後，如何接續原請求？',
    summary: '先重新核對原請求；查無紀錄或逾時不等於失敗，未確認前不要再收款或核帳。',
    answer: '保留原門市與顧客，依接續視窗核對處理中、待確認、已完成或已取消；不要換付款方式建立第二筆。',
    path: '原顧客／名單 → 購買方案；美業收款或線上訂單核帳的原接續視窗',
    keywords: '購買中斷 收款中斷 核帳中斷 原請求 重新核對 安全取消 已完成 已取消 結果尚未確認 查無紀錄 不重複收款 音樂 運動 美業',
    steps: ['回原門市及顧客開啟同一購買／收款／核帳入口，先等畫面確認購買狀態。', '結果尚未確認或查無紀錄時按「重新核對」；逾時後原請求仍可能完成，不另外建立新單。', '只有畫面提供時才接續同一原請求或「安全取消原請求」；取消前讀取涵蓋範圍。狀態仍不明時交管理者核對。', '已完成時核對原方案與交易，按「確認完成並繼續購買」或美業的「確認並更新」；已取消時確認取消結果。完成這次核對後，才依實際需求處理下一筆。'],
    important: '安全取消不是退款，也不撤銷已成立購買或已收款；查無紀錄不是失敗證明。不得用重整、更換顧客、付款方式或新請求繞過結果未明。',
    success: '原請求只有一份有效結果，方案、交易與實收能對應，沒有重複發卡、收款或核帳。',
    details: [
  "各模組保留自己的付款規則及權限；購買／線上核帳另需方案建立、收款與顧客查看權限，唯讀不能操作。",
  "美業批次收款的安全取消可能涵蓋原請求中的全部服務；它取消尚未成立的收款請求，不是取消那些服務預約。已完成的原收款須回原交易處理。",
  "本機原請求資訊無法讀取、跨店或顧客已切換時，停止異動並核對原資料；晚到的回應不能當作新顧客的結果。",
  "畫面已確認購買完成但名單更新失敗時，只重新讀取原方案與交易，不再次購買；方案開通與實際 LINE 通知分開，目前核准時間與新事件限制見 F14。",
"美業購買已提交成功但後續畫面同步失敗時，查回原請求的完成結果；重新開啟可恢復已完成交易，不能把舊畫面或跨店失效的識別當成未購買。"
],
    modules: ['course', 'beauty'], permission: 'transaction.create', additionalPermissions: ['wallet.create', 'customer.read'], feature: null,
    kind: 'troubleshooting', verification: 'source-reviewed',
    sources: ['src/app/(dashboard)/dashboard/courses/purchase-recovery.tsx', 'src/components/beauty/collection-recovery.tsx', 'src/components/beauty/online-confirm-recovery.tsx', 'src/server/actions/course-purchase-intent.ts', 'src/server/actions/beauty-collection-intent.ts', 'src/server/actions/beauty-online-confirm-intent.ts', 'src/lib/purchase-intent-coordinator.ts'],
  },
];
