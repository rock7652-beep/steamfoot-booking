import { BOOKING_TYPES } from "@/lib/public-booking-types";
import { marketingMetadata } from "@/lib/marketing-seo";
import { PUBLIC_TRIAL_COPY, PUBLIC_SUBSCRIPTION_RETENTION } from "@/lib/public-marketing-copy";
import { ALLIANCE_BRANCH_PRICING_COPY } from "@/lib/alliance-subscription";
import { MarketingNavigation } from "@/components/marketing-navigation";
import { MarketingFooter } from "@/components/marketing-footer";
import { AddonOffer, PricingOffer, PricingOfferTerms } from "./pricing-offer";
import { PUBLIC_PRICING_PLANS as plans, PUBLIC_MONTHLY_SUBSCRIPTION_COPY } from "@/lib/public-pricing-offer";

export const dynamic = "force-dynamic";
import { PLAN_LIMITS } from "@/lib/feature-flags";

export const metadata = {
  ...marketingMetadata("/pricing"),
  title: "蒸管家方案與價格｜單店、多店與 30 天試用",
  description: "蒸管家｜店務管理系統，適用於預約制門市、工作室與服務品牌。比較單店與多店方案、功能與加購條件，查看月繳、年繳費用及 30 天試用說明。",
};
const TRIAL_URL = "/apply";
const featureLinks: Record<string, string> = {
  "加購商品": "product-addons", "加做項目": "service-addons",
  "LINE 自動提醒": "reminders", "資料匯出": "export", "現金抽屜": "cash",
  "工單管理": "work-orders", "進銷存管理": "inventory", "顧客經營": "care", "健康追蹤": "health", "月結管理": "settlement", "分析": "analysis", "課程候補": "waitlist", "顧客標籤": "labels",
};
const limits = [
  { label: "可啟用人員", field: "maxStaff", unit: "位" },
  { label: "顧客資料", field: "maxCustomers", unit: "筆" },
  { label: "每月預約", field: "maxMonthlyBookings", unit: "筆" },
  { label: "自動提醒", field: "maxReminderSends", unit: "次" },
] as const;
const comparisonRows = [
  { label: "LINE 自動提醒", values: ["內含", "內含", "內含"] },
  { label: "顧客標籤", values: ["內含", "內含", "內含"] },
  { label: "資料匯出", values: ["免費任選", "內含", "內含"] },
  { label: "現金抽屜", values: ["免費任選", "內含", "內含"] },
  { label: "顧客經營", values: ["額外加購", "內含", "內含"] },
  { label: "分析", values: ["額外加購", "內含", "內含"] },
  { label: "健康追蹤", values: ["額外加購", "免費任選", "內含"] },
  { label: "月結管理", values: ["額外加購", "免費任選", "內含"] },
  { label: "課程候補", values: ["額外加購", "免費任選", "內含"] },
  { label: "加購商品", values: ["額外加購", "額外加購", "內含"] },
  { label: "加做項目", values: ["額外加購", "額外加購", "額外加購"] },
  { label: "進銷存管理", values: ["額外加購", "額外加購", "額外加購"] },
  { label: "工單管理", values: ["額外加購", "額外加購", "額外加購"] },
] as const;

function OnlinePayment() {
  const methods = [
    { title: "一般付款", description: "信用卡一次付清／ATM 轉帳／Apple Pay", href: "https://p.ecpay.com.tw/034265F", button: "一般付款", installment: false },
    { title: "信用卡 3 期", description: "年繳分 3 期，適用年繳優惠與贈送活動。", href: "https://p.ecpay.com.tw/025288F", button: "信用卡 3 期付款", installment: true },
  ];
  return <section id="payment" aria-labelledby="payment-title" className="mt-8 scroll-mt-24 rounded-2xl border border-[#153B31]/20 bg-white p-5 sm:p-6">
    <p className="text-sm font-semibold tracking-widest text-[#74603C]">綠界 ECPay 金流</p>
    <h2 id="payment-title" className="mt-1 text-2xl font-semibold">線上付款</h2>
    <p className="mt-2 text-base leading-7 text-[#4C6259]">請先與專人確認方案、加購項目及完整金額，再進行付款。此處年繳付款不代表授權自動續扣；月繳則透過綠界信用卡定期定額授權按月扣款。</p>
    <div className="mt-4 grid gap-3 md:grid-cols-2">
      {methods.map(method => <article key={method.href} className="flex min-w-0 flex-col gap-y-2 rounded-xl border border-[#153B31]/15 bg-[#F8F5EE] p-4">
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-6 w-6 shrink-0"><rect x="2" y="5" width="20" height="14" rx="3" /><path d="M2 10h20M6 15h4" /></svg>
          {method.title}
        </h3>
        <p className="mt-2 text-base leading-7 text-[#4C6259]">{method.description}</p>
        {method.installment && <p className="mt-1 text-sm leading-6 text-[#4C6259]">請輸入完整總額，非每期金額；可用銀行依綠界付款頁顯示為準。</p>}
        <a href={method.href} target="_blank" rel="noopener noreferrer" aria-label={method.button + "（開啟綠界付款頁，新分頁）"} className="mt-auto inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-[#123E32] px-4 py-3 text-base font-semibold text-white hover:bg-[#245A49] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#123E32]">
          {method.button}<span aria-hidden="true">↗</span>
        </a>
      </article>)}
    </div>
    <div className="mt-4 flex flex-col gap-1 border-t border-[#153B31]/15 pt-3 text-base leading-7 sm:flex-row sm:items-center sm:justify-between">
      <p><span className="font-semibold">月繳訂閱</span><span className="ml-2 text-[#4C6259]">{PUBLIC_MONTHLY_SUBSCRIPTION_COPY}</span></p>
      <a href="https://lin.ee/SGy5UBz" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 shrink-0 items-center font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4">洽詢月繳與授權 ↗</a>
    </div>
    <div className="mt-2 space-y-1 text-sm leading-6 text-[#4C6259]">
      <p>付款後由總部核對訂單與付款結果後開通；綠界付款頁顯示的收款商店名稱為「陸比音樂」。</p>
      <p>綠界 ATM 付款金額限 NT$16～49,999；超過上限請使用信用卡或洽專人確認轉帳方式。</p>
    </div>
  </section>;
}

function FeatureComparison() {
  return <section aria-labelledby="comparison" className="mt-8">
    <h2 id="comparison" className="scroll-mt-24 text-2xl font-semibold">每個方案，包含什麼？</h2>
    <div id="comparison-help" className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm sm:text-base">
      <span className="inline-flex items-center gap-2"><span aria-hidden="true" className="font-bold text-[#28684D]">✓</span>已包含</span>
      <span className="rounded-md border border-[#D7B771] bg-[#FFF6DF] px-2 py-1 text-[#79591D]">免費任選</span>
      <span className="text-[#64756D]">加購：另外付費</span>
    </div>
    <p className="mt-3 text-base leading-7 text-[#4C6259]"><strong className="text-[#153B31]">三版皆內含：</strong>預約管理、顧客資料、方案堂數、基本收款與 LINE 顧客入口。</p>
    <table aria-describedby="comparison-help" className="mt-4 w-full table-fixed border-separate border-spacing-0 text-sm sm:text-base">
      <caption className="sr-only">蒸管家三方案功能與使用規模比較；淡金色合併儲存格所涵蓋的項目共用一個免費名額。</caption>
      <colgroup><col className="w-[37%] sm:w-[43%]" /><col /><col /><col /></colgroup>
      <thead className="sticky top-20 z-10">
        <tr><th scope="col" className="rounded-tl-xl bg-[#123E32] px-2 py-3 text-left font-medium text-white sm:px-4">功能</th>{plans.map((plan, i) => <th id={"comparison-plan-" + i} key={plan.id} scope="col" className={"bg-[#123E32] px-1 py-3 font-medium text-white " + (i === 2 ? "rounded-tr-xl" : "")}>{plan.name}</th>)}</tr>
      </thead>
      <tbody>
        {comparisonRows.map(row => <tr key={row.label}>
          <th id={"comparison-" + featureLinks[row.label]} scope="row" className="border-b border-[#153B31]/10 bg-white px-2 py-1 text-left font-normal leading-6 sm:px-4"><a href={"/pricing/features#" + featureLinks[row.label]} className="inline-flex min-h-11 items-center gap-1 rounded-sm hover:text-[#28684D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#123E32]">{row.label}<span aria-hidden="true" className="text-[#64756D]">↗</span></a></th>
          {row.values.map((value, i) => {
            if (value === "免費任選") {
              const startsChoice = (i === 0 && row.label === "資料匯出") || (i === 1 && row.label === "健康追蹤");
              if (!startsChoice) return null;
              const optionIds = i === 0 ? "comparison-export comparison-cash" : "comparison-health comparison-settlement comparison-waitlist";
              return <td key={i} rowSpan={i === 0 ? 2 : 3} headers={"comparison-plan-" + i + " " + optionIds} className="border border-[#D7B771] bg-[#FFF6DF] px-1 py-2 text-center align-middle text-[#79591D]">
                <span className="block font-semibold">免費</span><span className="block font-semibold">{i === 0 ? "2 選 1" : "3 選 1"}</span>
                <span className="mt-2 block leading-5 text-[#79591D]"><span className="block">其餘</span><span className="block">可加購</span></span>
              </td>;
            }
            return <td key={i} headers={"comparison-plan-" + i + " comparison-" + featureLinks[row.label]} className={"border-b border-[#153B31]/10 px-1 py-1 text-center " + (i === 1 ? "bg-[#F6F8F5] " : "bg-white ")}>
              {value === "內含" ? <><span aria-hidden="true" className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#EAF3EC] text-xl font-semibold text-[#28684D]">✓</span><span className="sr-only">已包含</span></> : <span className="text-[#64756D]">加購</span>}
            </td>;
          })}
        </tr>)}
      </tbody>
      <tbody>
        <tr><th colSpan={4} scope="rowgroup" className="bg-[#E9F1EB] px-3 py-2 text-left text-base font-semibold sm:px-4">使用規模</th></tr>
        {limits.map(item => <tr key={item.field}><th scope="row" className="border-b border-[#153B31]/10 bg-white px-2 py-3 text-left font-normal sm:px-4">{item.label}</th>{plans.map(plan => {
          const value = PLAN_LIMITS[plan.id][item.field];
          return <td key={plan.id} className={"border-b border-[#153B31]/10 px-1 py-3 text-center font-semibold " + (plan.id === "GROWTH" ? "bg-[#F6F8F5]" : "bg-white")}>{value === null ? "不限" : <>{value.toLocaleString("zh-TW")}<span className="ml-0.5 font-normal">{item.unit}</span></>}</td>;
        })}</tr>)}
        <tr><th scope="row" className="rounded-bl-xl bg-white px-2 py-1 text-left font-normal sm:px-4"><a href="/pricing/features#multi-store" className="inline-flex min-h-11 items-center gap-1 rounded-sm hover:text-[#28684D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#123E32]">多店管理<span aria-hidden="true" className="text-[#64756D]">↗</span></a></th><td className="bg-white px-1 py-1 text-center">單店</td><td className="bg-[#F6F8F5] px-1 py-1 text-center">單店</td><td className="rounded-br-xl bg-white px-1 py-1 text-center leading-6">總部管理<br />分店另計</td></tr>
      </tbody>
    </table>
    <details className="mt-3 border-b border-[#153B31]/15 text-base leading-7">
      <summary className="min-h-11 cursor-pointer py-2 font-medium focus-visible:outline-2 focus-visible:outline-offset-4">查看使用說明</summary>
      <div className="space-y-2 pb-3 text-[#4C6259]">
        <p>基本版：資料匯出／現金抽屜免費 2 選 1；專業版：健康追蹤／月結管理／課程候補免費 3 選 1。免費任選可之後再決定，由總部協助開通；同一淡金色區塊選 1 項免費，其餘可加購。</p>
        <p>展店版欄位指總部本身；旗下分店須各自購買基本版或專業版。</p>
        <p>所有方案與體驗版皆不限顧客、人員、後台帳號及預約筆數；每位人員使用自己的帳號，操作仍依角色權限。</p>
        <p>方案依功能區分。LINE 自動提醒功能內含、不限次數；LINE 官方帳號訊息費依 LINE 計費規則另計，金流與分店費用於開通前確認。</p>
      </div>
    </details>
  </section>;
}
export default async function PricingPage() {
  // Request-time timestamp for SSR; passed unchanged to the first client render.
  // eslint-disable-next-line react-hooks/purity
  const initialNow = Date.now();
  return <div className="min-h-screen bg-[#F8F5EE] text-[#153B31]">
    <MarketingNavigation active="pricing" />
    <main id="plans" className="mx-auto max-w-6xl px-5 py-5 sm:px-8 sm:py-6">
      <section aria-labelledby="trial-title" className="mb-5">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div>
            <p className="text-sm font-semibold text-[#74603C]">新客 30 天免費體驗</p>
            <h1 id="trial-title" className="mt-1 text-3xl font-semibold leading-snug sm:text-4xl">蒸管家方案與價格</h1>
            <p className="mt-2 text-lg font-medium leading-7">先免費用 30 天，再決定。</p>
            <p className="mt-2 max-w-2xl text-base leading-7 text-[#4C6259]">單店功能完整開放。體驗期間的顧客、預約與方案資料，轉正式直接沿用，不用重新建檔。</p>
            <ul aria-label="免費體驗優勢" className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-base font-semibold">
              {["30 天完全免費", "單店功能完整開放", "轉正式資料沿用"].map(text => <li key={text} className="flex items-center gap-2"><span aria-hidden="true" className="text-[#805C1B]">✓</span>{text}</li>)}
            </ul>
          </div>
          <a href={TRIAL_URL} className="inline-flex min-h-11 shrink-0 items-center justify-center self-start rounded-full bg-[#123E32] px-6 py-3 text-base font-semibold text-white hover:bg-[#245A49] focus-visible:outline-2 focus-visible:outline-offset-4 lg:self-center">申請 30 天免費體驗<span aria-hidden="true" className="ml-2">→</span></a>
        </div>
        <details id="trial-details" className="mt-3 scroll-mt-24 border-t border-[#153B31]/15 text-base leading-7">
          <summary className="min-h-11 cursor-pointer py-2 font-medium focus-visible:outline-2 focus-visible:outline-offset-4">查看體驗與使用說明</summary>
          <div className="space-y-2 pb-2 text-[#4C6259]">
            {Object.entries(PUBLIC_TRIAL_COPY).map(([key, text]) => <p key={key}>{text}</p>)}
          </div>
        </details>
        <nav aria-label="依店型查看預約方式" className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-base">
          <p className="w-full text-[#4C6259]">先確認你的預約方式，再比較需要的功能。</p>
          {BOOKING_TYPES.map(item => <a key={item.id} href={`/pricing/features/${item.id}`} className="inline-flex min-h-11 items-center underline underline-offset-4">{item.name} →</a>)}
        </nav>
      </section>
      <h2 className="mb-3 text-2xl font-semibold">方案價格與優惠</h2>
      <PricingOffer initialNow={initialNow} trialUrl={TRIAL_URL} />
      <FeatureComparison />
      <section aria-labelledby="addons" className="mt-8 border-t border-[#153B31]/15 pt-6">
        <h2 id="addons" className="scroll-mt-24 text-2xl font-semibold">需要更多功能，再加購。</h2>
        <p className="mt-3 text-base leading-7"><a href="/pricing/features" className="inline-flex min-h-11 items-center underline underline-offset-4">看看每項功能，能幫店裡少做哪些事 →</a></p>
        <AddonOffer initialNow={initialNow} />
        <p className="mt-3 text-base leading-7 text-[#4C6259]">任選項目可之後再決定，由總部協助開通；超出名額才需額外加購。</p>
        <details id="fee-details" className="mt-4 scroll-mt-24 border-t border-[#153B31]/15 py-3"><summary className="min-h-11 cursor-pointer py-2 font-medium focus-visible:outline-2 focus-visible:outline-offset-4">方案與費用說明</summary>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-base leading-7 text-[#4C6259]">
            <li><PricingOfferTerms initialNow={initialNow} /></li>
            <li>展店版月繳 NT$2,980／月，最低承諾 12 個月（合計 NT$35,760，無贈送）；或年繳 NT$35,760，優惠期間使用 14 個月。年繳包含總部管理。{ALLIANCE_BRANCH_PRICING_COPY} 各分店另購基本版或專業版。首間分店免串接費；例如 6 間分店的串接費共 $2,300／月；各分店基本版 NT$1,480／月、專業版 NT$2,480／月。</li>
            <li>年繳總額僅計主方案，額外模組與分店串接管理費另計；使用期間自正式啟用日起算。</li>
            <li>LINE 顧客入口（LIFF）可預約、取消與查詢堂數；各門市保留獨立開關。LINE 自動回覆不列入全含範圍，需另行確認開通。</li>
          </ul>
        </details>
        <details className="mt-4 border-t border-[#153B31]/15 py-3"><summary className="min-h-11 cursor-pointer py-2 font-medium focus-visible:outline-2 focus-visible:outline-offset-4">申請前須知</summary>
          <dl className="mt-3 grid gap-4 text-base leading-7 sm:grid-cols-3">
            <div><dt className="font-medium">體驗怎麼開始？</dt><dd className="mt-1 text-[#4C6259]">填寫門市需求後，由專人聯繫，確認體驗內容與期限，再提供登入方式。</dd></div>
            <div><dt className="font-medium">開通前確認哪些費用？</dt><dd className="mt-1 text-[#4C6259]">確認選用項目、額外費用與優惠期間後再開通；LINE 自動回覆另行確認開通，LINE 訊息等第三方費用另外確認。</dd></div>
            <div><dt className="font-medium">健康追蹤提供什麼？</dt><dd className="mt-1 text-[#4C6259]">量測紀錄、歷史數據與變化趨勢，協助體態追蹤；不作醫療診斷或效果保證。</dd></div>
          </dl></details>
      </section>
      <section id="data-retention" aria-labelledby="retention-title" className="mt-6 scroll-mt-24 border-t border-[#153B31]/15 pt-5"><h2 id="retention-title" className="text-xl font-semibold">停用與到期，資料怎麼處理？</h2><p className="mt-2 text-base leading-7 text-[#4C6259]">{PUBLIC_SUBSCRIPTION_RETENTION}</p><p className="mt-2 text-sm leading-6 text-[#4C6259]">試用有獨立的 30 天資料保留期，請查看上方體驗說明。<a href="/terms" className="inline-flex min-h-11 items-center underline underline-offset-4">服務條款 →</a></p></section>
      <OnlinePayment />
    </main>
    <section className="bg-[#123E32] px-5 py-8 text-center text-white">
      <h2 className="text-2xl font-semibold"><span className="block sm:inline">每一家店，</span><span>都值得擁有一位<span className="whitespace-nowrap">數位管家。</span></span></h2>
      <p className="mx-auto mt-3 max-w-4xl text-base leading-7 text-[#D4E0D8]">預約、堂數、收款一次整理，專心照顧顧客。</p>
      <a href="https://lin.ee/SGy5UBz" target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex min-h-11 items-center rounded-full border border-white/50 px-5 py-3 font-medium">還不確定？加 LINE 聊聊</a>
    </section>
    <MarketingFooter />
  </div>;
}
