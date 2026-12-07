import Link from "next/link";
import { PUBLIC_TRIAL_COPY, PUBLIC_WORK_ORDER_DEPENDENCY } from "@/lib/public-marketing-copy";
import { DayStory } from "../business/day-story";
import { MarketingNavigation } from "@/components/marketing-navigation";
import { MarketingFooter } from "@/components/marketing-footer";
import { BOOKING_TYPES } from "../booking-types";

const stories = {
  beauty: {
    name: "美業模組", title: "美容工作室 LINE 預約系統", intro: "適合美容、美體、美甲、美睫、按摩與 SPA。顧客從 LINE 開啟自助預約入口，店內集中查看顧客預約、服務項目與服務人員安排；LINE／LIFF 入口需先完成串接。",
    scenes: [
      { question: "這位顧客，約了誰、要做什麼？", answer: "從預約核對顧客、服務項目、時間與服務人員，減少在聊天與紙本之間來回查找。", caption: "櫃檯｜顧客預約", rows: [["顧客", "範例顧客 A"], ["服務項目", "舒壓按摩"], ["服務人員", "範例服務人員 B"]] },
      { question: "今天有哪些服務要接待？", answer: "集中查看當日預約與人員安排，開啟明細核對本次服務及備註，方便現場接待與交接。", caption: "服務人員｜今日安排", rows: [["14:00", "舒壓按摩"], ["16:00", "臉部保養"], ["服務備註", "開啟預約明細查看"]] },
      { question: "顧客想加做服務，或帶份下午茶？", answer: "依門市開通的功能追加商品或服務，核對項目與金額。加購商品與加做項目為獨立功能，依方案內含或另外加購。", caption: "櫃檯｜追加消費示意", rows: [["加購商品", "下午茶、輔銷品"], ["加做項目", "追加服務與金額"], ["收費方式", "依方案確認開通"]] },
    ],
    details: "服務項目、人員安排與顧客預約集中管理。加購商品與加做項目需依門市選用方案確認開通，選擇美業模組不會自動開通這兩項功能；內含項目、加購條件與費用以正式方案頁為準。",
  },
  slots: {
    name: "時段預約", title: "蒸足 LINE 預約系統", intro: "適合蒸足與固定場次體驗。把可預約時間、接待名額與當日名單放在一起，讓顧客自行選擇時段，店長核對每天的接待安排。",
    scenes: [
      { question: "客人一直問，什麼時間有空？", answer: "顧客自己選日期、時段與人數，完成預約後，名單進入店長後台。", caption: "顧客｜選擇時段", rows: [["14:00", "剩餘 3 位"], ["15:00", "已額滿"], ["16:00", "剩餘 2 位"]] },
      { question: "今天誰要來？還能再接客嗎？", answer: "查看各時段的名單與名額，打開預約即可核對方案次數、到期日與服務備註。", caption: "店長｜14:00 當日預約", rows: [["範例顧客 A", "1 位・已預約"], ["範例顧客 B", "2 位・已預約"], ["剩餘名額", "3 位"]] },
      { question: "臨時休息，或想多開一個時段？", answer: "當日時段可加開、關閉或重新開放，儲存前先確認。關閉只停止新預約，既有預約仍保留。", caption: "店長｜確認時段調整", rows: [["17:00", "停止接受新預約"], ["18:00", "當日加開"], ["既有預約", "保留，另行聯繫顧客"]] },
    ],
    details: "可設定每週固定時段、特定日期的營業安排與預約開放期限。店內備註與本次備註分開記錄；已開通現金抽屜的店家，可在預約管理直接登記當日手動收支。",
  },
  fitness: {
    name: "運動教室", title: "運動教室管理系統", intro: "適合運動教室、瑜珈與皮拉提斯。集中核對課表、老師、教室與學員方案，依門市開放設定提供學員自助預約，讓櫃檯與教練掌握當堂名單及出席紀錄。",
    scenes: [
      { question: "學員一直問，明天還有哪堂課？", answer: "學員從顧客入口查看課表、剩餘名額與自己的預約，依店家規則預約或取消，減少來回確認。", caption: "學員｜選擇課程", rows: [["09:00 瑜珈", "剩餘 3 位"], ["11:00 皮拉提斯", "已額滿"], ["我的預約", "明天 09:00"]] },
      { question: "今天誰來上課？還剩幾堂？", answer: "店長與教練查看當堂學員名單、堂數與備註，記錄出席、請假或未到，依課程規則核對扣堂。", caption: "教練｜當堂學員", rows: [["範例學員 A", "出席・剩餘 5 堂"], ["範例學員 B", "請假"], ["範例學員 C", "待確認"]] },
      { question: "老師請假，課表怎麼調整？", answer: "從日、週、月課表查看老師與教室安排，處理單堂或後續課程異動。教練也能從「我的工作」核對自己的授課行程。", caption: "店長｜課表安排", rows: [["原課程", "週三 18:00"], ["調整後", "週四 19:00"], ["教練行程", "查看異動後課程"]] },
    ],
    details: "可安排個別與團體課程，管理老師、教室、學員方案與課程容量。預約及取消期限依店家設定；出席、請假、未到與扣堂依課型規則處理。LINE 顧客入口需完成串接，進階功能依購買方案開通。",
  },
  music: {
    name: "音樂教室", title: "音樂教室管理系統", intro: "適合音樂教室、鋼琴與吉他等樂器教學、才藝課程。把固定課表、老師與教室安排、學員方案及上課紀錄放在一起，方便櫃檯處理請假補課、核對剩餘堂數與續報。",
    scenes: [
      { question: "這位學員，每週跟誰上課？", answer: "固定課表集中顯示學員、老師與教室，可查看日、週、月安排；個別課與團體課各自保留上課規則。", caption: "櫃檯｜固定課表", rows: [["週二 18:00", "範例學員 A・吉他"], ["授課老師", "範例老師 B"], ["上課教室", "教室 1"]] },
      { question: "臨時請假或調課，怕漏掉哪一堂？", answer: "保留請假與課程異動紀錄，依課型處理補課。調課可選這堂、連續幾週或之後的課程，讓櫃檯核對原課與新安排。", caption: "櫃檯｜核對課程異動", rows: [["原固定課", "週二 18:00"], ["這堂調整", "週四 19:00"], ["後續固定課", "維持原時段"]] },
      { question: "上到第幾堂？老師鐘點怎麼算？", answer: "查看學員本期進度與下期繳費，續報沿用原資料。已開通月結管理時，可核對老師授課明細與鐘點，依店內設定計算。", caption: "櫃檯｜進度與帳務", rows: [["本期進度", "第 4／4 堂"], ["下期繳費", "已繳 8 堂"], ["老師鐘點", "月結明細核對"]] },
    ],
    details: "可安排個別、雙人與團體課程，管理固定課與約課、期數、方案期限及續報。請假、未到與補課依課型規則處理；老師鐘點或拆帳依店內設定，月結管理依方案內含或另外加購。",
  },
} as const;

export function BookingStory({ kind }: { kind: keyof typeof stories }) {
  const story = stories[kind];
  return <div className="min-h-screen bg-[#F8F5EE] text-[#153B31]">
    <MarketingNavigation active="features" />
    <main className="mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-12">
      <nav aria-label="預約方式" className="flex flex-wrap gap-2 text-sm">
        {BOOKING_TYPES.map(({ id, name }) => <Link key={id} href={`/pricing/features/${id}`} aria-current={kind === id ? "page" : undefined} className={`inline-flex min-h-11 items-center rounded-full border border-[#153B31]/20 px-4 focus-visible:outline-2 focus-visible:outline-offset-4 ${kind === id ? "bg-[#123E32] text-white" : "bg-white"}`}>{name}</Link>)}
      </nav>
      <p className="mt-8 text-sm font-medium text-[#74603C]">{story.name}</p>
      <h1 className="mt-3 text-balance text-3xl font-semibold leading-snug sm:text-4xl">{story.title}</h1>
      <p className="mt-4 max-w-2xl text-base leading-7 text-[#4C6259]">{story.intro}</p>
      {kind === "slots" && <section aria-labelledby="steam-store-title" className="mt-8 rounded-2xl border border-[#153B31]/15 bg-white/70 p-5 sm:p-7">
        <p className="text-sm font-medium text-[#967039]">蒸足門市情境示意・非真實客戶案例</p>
        <h2 id="steam-store-title" className="mt-3 text-xl font-semibold leading-snug sm:text-2xl">顧客問還有沒有位，先看同一份時段與名單。</h2>
        <p className="mt-3 text-base leading-7 text-[#4C6259]">假設一家蒸足門市每天提供數個固定場次。有顧客想與朋友一起到店，先從預約入口選擇日期、時段與人數；店長再從當日名單核對預約與剩餘名額。臨時需要休息時，先停止該時段的新預約，再另行聯繫已預約的顧客。</p>
        <p className="mt-3 text-base leading-7 text-[#4C6259]">LINE／LIFF 完成串接後，顧客可從 LINE 開啟網頁預約入口，自行選擇並送出預約。這與直接在 LINE 對話請 AI 代辦預約或改約不同。</p>
        <div className="mt-5 space-y-5">
          <div><h3 className="text-lg font-semibold">顧客可以自己選日期、時段與人數嗎？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">顧客可從自助預約入口選擇日期、可預約時段與人數。實際可約內容依門市開放時間、名額、預約期限與所用入口設定；預約成立後可在店長後台核對。</p></div>
          <div><h3 className="text-lg font-semibold">店長怎麼看今天誰要來、還能接幾位？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">從當日預約核對各時段的名單、人數與剩餘名額，開啟明細查看本次預約及備註。方案次數與到期日依顧客實際資料核對。</p></div>
          <div><h3 className="text-lg font-semibold">臨時關閉時段，已預約的顧客會自動取消嗎？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">不會。關閉時段是停止接受新預約，既有預約仍保留，需要另行聯繫顧客處理。需要加開、重新開放或調整名額時，先依當日營業安排核對；名額設為 0 與關閉時段是不同操作。</p></div>
          <div><h3 className="text-lg font-semibold">從 LINE 預約，需要先完成串接嗎？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">需要。網頁前台可先使用；從 LINE 開啟的入口需完成 LINE／LIFF 串接，並確認門市相關設定。預約由顧客在網頁上自行選擇並送出。</p></div>
          <div><h3 className="text-lg font-semibold">系統費用按顧客或人員人數計算嗎？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">基本版與專業版為單店方案，依功能選擇；所有方案皆不限顧客、人員、後台帳號及預約筆數，人員操作仍依角色權限。主方案、加購、分店及外部服務費用，以正式方案頁與開通前確認內容為準。</p><Link href="/pricing" className="mt-1 inline-flex min-h-11 items-center underline underline-offset-4">查看正式方案與價格 →</Link></div>
          <div><h3 className="text-lg font-semibold">30 天試用從何時起算？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">{PUBLIC_TRIAL_COPY.activation}</p><div className="mt-1 flex flex-wrap gap-x-5"><Link href="/pricing#trial-details" className="inline-flex min-h-11 items-center underline underline-offset-4">查看試用條件 →</Link><Link href="/apply?intent=trial&utm_content=slots" className="inline-flex min-h-11 items-center underline underline-offset-4">申請 30 天免費試用 →</Link></div></div>
        </div>
      </section>}
      {kind === "fitness" && <section aria-labelledby="fitness-studio-title" className="mt-8 rounded-2xl border border-[#153B31]/15 bg-white/70 p-5 sm:p-7">
        <p className="text-sm font-medium text-[#967039]">運動教室情境示意・非真實客戶案例</p>
        <h2 id="fitness-studio-title" className="mt-3 text-xl font-semibold leading-snug sm:text-2xl">排課、學員預約與點名，接在同一份課程紀錄。</h2>
        <p className="mt-3 text-base leading-7 text-[#4C6259]">假設教室有兩位教練，分別帶領瑜珈與皮拉提斯課程。櫃檯先從課表核對老師、教室與名額；學員依開放設定查看可約課程。上課時，教練或有權限的人員核對當堂名單並記錄出席，櫃檯再依學員方案查看剩餘堂數與期限。</p>
        <p className="mt-3 text-base leading-7 text-[#4C6259]">LINE／LIFF 完成串接後，可從 LINE 開啟學員網頁入口；能否自助預約或請假，仍依門市開關與課程規則。這與直接在 LINE 對話請 AI 代辦預約、請假或改課不同。</p>
        <div className="mt-5 space-y-5">
          <div><h3 className="text-lg font-semibold">老師與教室的課表怎麼一起核對？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">從日、週、月課表查看上課時間、老師與教室安排，依課程設定核對名額與學員名單；教練可從自己的工作入口查看授課行程，能查看或操作的內容依角色權限。</p></div>
          <div><h3 className="text-lg font-semibold">學員都能自己預約或取消嗎？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">需先確認門市有開放學員自助預約及請假／取消，課程也符合可預約條件。實際操作受課程名額、適用方案與預約／取消期限限制；未開放或超過期限時，需聯繫店家處理。</p></div>
          <div><h3 className="text-lg font-semibold">教練怎麼點名、查看學員剩餘堂數？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">有權限的人員可查看當堂名單，記錄出席、請假或未到，再從方案與上課紀錄核對剩餘堂數及期限。出席狀態與扣堂需依課型和實際方案核對，不能把收到款項直接當成已上課。</p></div>
          <div><h3 className="text-lg font-semibold">請假後怎麼核對後續安排？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">先從原課與請假紀錄核對課型、方案及可用名額，再由店家確認後續安排。請假不代表系統會自動安排補課或發補課券；運動課程保留自己的規則。</p></div>
          <div><h3 className="text-lg font-semibold">系統費用按教練或學員人數計算嗎？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">基本版與專業版為單店方案，依功能選擇；所有方案皆不限顧客、人員、後台帳號及預約筆數。課程候補等功能需確認方案內含、免費任選或另行加購，費用與條件以正式方案頁為準。</p><Link href="/pricing" className="mt-1 inline-flex min-h-11 items-center underline underline-offset-4">查看正式方案與價格 →</Link></div>
          <div><h3 className="text-lg font-semibold">30 天試用從何時起算？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">{PUBLIC_TRIAL_COPY.activation}</p><div className="mt-1 flex flex-wrap gap-x-5"><Link href="/pricing#trial-details" className="inline-flex min-h-11 items-center underline underline-offset-4">查看試用條件 →</Link><Link href="/apply?intent=trial&utm_content=fitness" className="inline-flex min-h-11 items-center underline underline-offset-4">申請 30 天免費試用 →</Link></div></div>
        </div>
      </section>}
      {kind === "beauty" && <section aria-labelledby="beauty-studio-title" className="mt-8 rounded-2xl border border-[#153B31]/15 bg-white/70 p-5 sm:p-7">
        <p className="text-sm font-medium text-[#967039]">兩人工作室情境示意・非真實客戶案例</p>
        <h2 id="beauty-studio-title" className="mt-3 text-xl font-semibold leading-snug sm:text-2xl">兩個人輪流接客，先看清楚誰有空。</h2>
        <p className="mt-3 text-base leading-7 text-[#4C6259]">假設你和一位夥伴經營美容工作室，各自提供臉部保養與身體舒壓服務。接客前，先在班表核對兩人的服務時間與顧客預約；顧客則在自助預約頁選擇服務、人員及可約時間。</p>
        <p className="mt-3 text-base leading-7 text-[#4C6259]">這裡的 LINE 預約，是從 LINE 開啟網頁入口，由顧客自行選擇並送出預約；並非直接在 LINE 對話請 AI 代辦預約或改約。</p>
        <div className="mt-5 space-y-5">
          <div><h3 className="text-lg font-semibold">兩個人怎麼排班和看預約？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">店內可為兩位服務人員設定可服務項目、每週服務時間與指定日期休假，再從班表集中核對時間、人員與顧客預約。兩人各用自己的後台帳號，能查看或操作的內容依角色權限。</p></div>
          <div><h3 className="text-lg font-semibold">顧客能否指定服務人員？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">可以。自助預約頁提供「指定技師」與「不指定」選項；指定時，可從能提供該服務的人員中選擇，再依可預約時段安排。</p></div>
          <div><h3 className="text-lg font-semibold">費用按人還是按店？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">基本版與專業版為單店方案，依功能選擇，不按服務人員逐位計費；所有方案的人員與後台帳號皆不限數量。主方案、加購、分店與外部服務費用，以正式方案頁及開通前確認內容為準。</p><Link href="/pricing" className="mt-1 inline-flex min-h-11 items-center underline underline-offset-4">查看正式方案與價格 →</Link></div>
          <div><h3 className="text-lg font-semibold">30 天試用從何時起算？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">{PUBLIC_TRIAL_COPY.activation}</p><div className="mt-1 flex flex-wrap gap-x-5"><Link href="/pricing#trial-details" className="inline-flex min-h-11 items-center underline underline-offset-4">查看試用條件 →</Link><Link href="/apply?intent=trial" className="inline-flex min-h-11 items-center underline underline-offset-4">申請 30 天免費試用 →</Link></div></div>
        </div>
      </section>}
      {kind === "music" && <section aria-labelledby="music-school-title" className="mt-8 rounded-2xl border border-[#153B31]/15 bg-white/70 p-5 sm:p-7">
        <p className="text-sm font-medium text-[#967039]">音樂教室情境示意・非真實客戶案例</p>
        <h2 id="music-school-title" className="mt-3 text-xl font-semibold leading-snug sm:text-2xl">固定課、請假補課與續報，從同一份學員資料核對。</h2>
        <p className="mt-3 text-base leading-7 text-[#4C6259]">假設教室有兩位老師，分別教授鋼琴與吉他。櫃檯每天先看固定課表，核對學員、老師與教室；有學員臨時請假，就從原課紀錄確認後續補課安排。準備續報時，再查看本期進度與下期繳費狀態。</p>
        <p className="mt-3 text-base leading-7 text-[#4C6259]">LINE／LIFF 完成串接後，可從 LINE 開啟學員網頁入口。這與直接在 LINE 對話請 AI 代辦預約、請假或改課不同；本頁介紹的是既有課表與教室管理功能。</p>
        <div className="mt-5 space-y-5">
          <div><h3 className="text-lg font-semibold">每週固定課，需要一堂一堂重排嗎？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">可建立固定課表，安排學員、老師、教室與上課時間，再從日、週、月課表核對。需要調整時，先確認是只改本堂、連續幾週或之後的課程，保留原課與異動紀錄。</p></div>
          <div><h3 className="text-lg font-semibold">學員請假後，怎麼追蹤補課？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">從學員的原課請假紀錄核對待補課與已安排的內容，再確認授課老師、教室及可用時間。是否扣堂、可補課條件與期限，需依實際課型和所用方案核對。</p></div>
          <div><h3 className="text-lg font-semibold">怎麼知道學員還剩幾堂、何時到期？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">從學員的已購方案與上課紀錄核對剩餘堂數、期限及本期進度；不同方案分開核對，準備續報時再確認下期繳費狀態。</p></div>
          <div><h3 className="text-lg font-semibold">續報需要重新建立學員資料嗎？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">續報可沿用原學員資料與既有紀錄，再核對下一期課程、堂數、期限與繳費狀態。若要核對老師授課明細與鐘點，需先確認月結管理已開通，計算依教室設定。</p></div>
          <div><h3 className="text-lg font-semibold">系統費用按老師人數計算嗎？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">基本版與專業版為單店方案，依功能選擇；所有方案的人員與後台帳號皆不限數量。主方案、月結管理等加購條件及外部服務費用，以正式方案頁與開通前確認內容為準。</p><Link href="/pricing" className="mt-1 inline-flex min-h-11 items-center underline underline-offset-4">查看正式方案與價格 →</Link></div>
          <div><h3 className="text-lg font-semibold">30 天試用從何時起算？</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">{PUBLIC_TRIAL_COPY.activation}</p><div className="mt-1 flex flex-wrap gap-x-5"><Link href="/pricing#trial-details" className="inline-flex min-h-11 items-center underline underline-offset-4">查看試用條件 →</Link><Link href="/apply?intent=trial&utm_content=music" className="inline-flex min-h-11 items-center underline underline-offset-4">申請 30 天免費試用 →</Link></div></div>
        </div>
      </section>}
      <div className="mt-8 space-y-5">
        {story.scenes.map((scene, i) => <section key={scene.question} aria-labelledby={`scene-${i}`} className="grid items-center gap-4 sm:gap-6 rounded-2xl border border-[#153B31]/15 bg-white/70 p-5 sm:p-7 md:grid-cols-2">
          <div><p className="text-sm font-medium text-[#967039]">0{i + 1}・店裡的日常</p><h2 id={`scene-${i}`} className="mt-3 text-xl font-semibold leading-snug sm:text-2xl">{scene.question}</h2><p className="mt-3 text-base leading-7 text-[#4C6259]">{scene.answer}</p></div>
          <figure className="min-w-0 rounded-xl bg-[#E9F1EB] p-4 sm:p-5"><p className="font-semibold">{scene.caption}</p><dl className="mt-3 divide-y divide-[#153B31]/15">{scene.rows.map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-3 text-sm"><dt>{label}</dt><dd className="font-medium">{value}</dd></div>)}</dl><figcaption className="mt-2 text-xs leading-5 text-[#4C6259]">功能示意・範例資料，非實際預約畫面</figcaption></figure>
        </section>)}
      </div>
      {kind === "slots" ? <details id="slot-walkthrough" className="mt-6 scroll-mt-24 border-y border-[#153B31]/15 py-3">
        <summary className="cursor-pointer py-2 font-semibold">想看操作畫面？展開店長的一天</summary>
        <div className="pt-5"><DayStory /></div>
      </details> : null}
      <details className="mt-6 border-y border-[#153B31]/15 py-3"><summary className="cursor-pointer py-2 font-medium">還有哪些安排方式？</summary><p className="pb-2 pt-3 text-base leading-7 text-[#4C6259]">{story.details}</p>{kind === "beauty" && <Link href="/pricing#addons" className="inline-flex min-h-11 items-center underline underline-offset-4">查看方案與加購條件 →</Link>}</details>
      {kind === "music" && <section className="mt-6 border-t border-[#153B31]/15 pt-5"><h2 className="text-xl font-semibold">教學之外，也有樂器維修保養？</h2><p className="mt-2 text-base leading-7 text-[#4C6259]">鋼琴調音、管弦與吉他維修保養，可用工單管理需求、進度、工費、收款與取件。{PUBLIC_WORK_ORDER_DEPENDENCY}</p><Link href="/pricing/features#work-orders" className="mt-2 inline-flex min-h-11 items-center underline underline-offset-4">查看工單管理 →</Link></section>}
      <div className="py-7"><h2 className="text-xl font-semibold">日常店務，也一起照顧。</h2><p className="mt-2 text-base leading-7 text-[#4C6259]">顧客資料、預約紀錄、方案次數與基本收款，接起每天的工作。操作方式依所選模組提供。</p><Link href="/pricing/features#daily" className="mt-2 inline-flex min-h-11 items-center underline underline-offset-4">查看共用與進階功能 →</Link></div>
      <section className="rounded-2xl bg-[#123E32] p-6 text-white sm:p-8"><h2 className="text-2xl font-semibold">這和你的店很像嗎？</h2><p className="mt-3 leading-7 text-[#D4E0D8]">先聊聊現有的安排方式，再確認適合的體驗內容。</p><div className="mt-4 flex flex-wrap items-center gap-4"><Link href={`/apply?intent=trial&utm_source=website&utm_medium=organic&utm_campaign=trial-interest&utm_content=${kind}`} className="inline-flex min-h-12 items-center rounded-full bg-[#F5EFE3] px-6 py-3 font-semibold text-[#123E32]">申請體驗 →</Link><a href="https://lin.ee/SGy5UBz" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-4">先加 LINE 聊聊 ↗</a></div><Link href="/pricing" className="mt-4 inline-flex min-h-11 items-center text-sm underline underline-offset-4">查看方案與價格 →</Link></section>
    </main>
    <MarketingFooter />
  </div>;
}
