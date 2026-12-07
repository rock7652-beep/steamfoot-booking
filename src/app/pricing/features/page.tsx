import { marketingMetadata } from "@/lib/marketing-seo";
import { PUBLIC_WORK_ORDER_DEPENDENCY, PUBLIC_LINE_DEPENDENCY } from "@/lib/public-marketing-copy";
import { PUBLIC_ADDON_GROUPS } from "@/lib/public-marketing-copy";

export const dynamic = "force-dynamic";

import type { Metadata } from "next";
import Link from "next/link";
import { MarketingNavigation } from "@/components/marketing-navigation";
import { MarketingFooter } from "@/components/marketing-footer";
import { BookingTypes } from "../booking-types";
import { MarketingIcon } from "../marketing-icon";

export const metadata: Metadata = {
  ...marketingMetadata("/pricing/features"),
  title: "蒸管家功能介紹｜預約、堂數、收款與店務管理",
  description: "認識蒸管家的四種預約方式，以及顧客資料、方案堂數、收款紀錄與進階功能。LINE 入口需完成串接，加購與功能開通條件以正式方案頁為準。",
};

const features = [
  { id: "product-addons", name: "加購商品", icon: "store",
    title: "服務之外，顧客還想帶點什麼？",
    before: "下午茶、輔銷品等商品另外記錄，結帳時還要逐筆核對。",
    after: "下午茶、輔銷品、保養品等商品，隨服務一併選購與結帳，清楚記錄商品、數量與金額。",
    manual: ["記下追加商品", "核對數量與金額", "結帳時再找紀錄"],
    takeaway: "服務與加購商品一起核對，交接更清楚。",
    detail: "基本版、專業版需加購，展店版內含；不納入免費任選。加購商品與進銷存為不同功能；進貨、庫存與相關單據管理請另查看進銷存。費用、付款與活動條件以正式方案頁為準。" },
  { id: "service-addons", name: "加做項目", icon: "checklist",
    title: "顧客想多做一個項目，怎麼記才清楚？",
    before: "追加服務只靠口頭交接，結帳時容易漏看項目與金額。",
    after: "依顧客需求追加服務項目，清楚記錄本次加做內容與金額，方便現場交接與結帳核對。",
    manual: ["口頭確認追加服務", "另外記下加做費用", "結帳時重新核對"],
    takeaway: "本次加做哪些項目、增加多少費用，都有紀錄可核對。",
    detail: "各版本皆需加購，不納入免費任選，展店版亦不內含。可用服務與安排方式依所選模組及實際開通內容；費用、付款與活動條件以正式方案頁為準。" },
  { id: "inventory", name: "進銷存管理", icon: "store",
    title: "商品剩多少？這筆銷售有收款嗎？",
    before: "進貨、銷貨與庫存分開記錄，賣出商品後還要重新登記收款。",
    after: "商品、進貨、銷貨與庫存集中管理，銷售收款串接現金收支，減少重複登記。",
    manual: ["翻進貨單", "核對商品庫存", "另登記銷售收款"],
    takeaway: "商品與帳務接在一起，庫存更容易掌握。",
    detail: "商品與庫存依實際單據處理；收款不代表再次出庫。關閉或停用保留商品、庫存與單據資料。" },
  {
    id: "work-orders", name: "工單管理", icon: "checklist",
    title: "維修・保養・施工，進度與欠款一張看清楚。",
    before: "接件需求寫在紙上，處理進度留在聊天裡；顧客來取件時，還要另外找收款紀錄。",
    after: "從鋼琴調音到各類樂器維修保養，集中管理顧客需求、種類／型號、處理內容、材料工費、進度與付款，支援顧客／店家雙聯列印。",
    manual: ["找接件單與顧客需求", "詢問目前處理到哪裡", "取件時再核對有沒有欠款"],
    takeaway: "維修、保養與施工都有紀錄，交班、取件與收款更清楚。",
    detail: "適用於鋼琴調音、管樂與弦樂器維修保養、吉他維修保養，以及其他施工與服務案件。工費預設 0 元，工單預設未付款，可用姓名、電話或單號查找；支援取消、不維修及退款。各門市獨立開通，旗下分店依各自授權。關閉或加購到期後保留原有工單與收款紀錄，重新開通可接續使用。" },
  {
    id: "reminders", name: "LINE 自動提醒", icon: "bell",
    title: "明天的顧客，你還在一個個傳訊息嗎？",
    before: "服務做到晚上，還要翻明天的預約，逐筆提醒，再整理誰回覆會到。",
    after: "依設定發送預約提醒。顧客點選確認會到，店長直接在後台看狀態。",
    manual: ["翻明天的預約名單", "逐筆傳：明天 14:00 記得來喔", "回頭找：這位回覆了嗎？"],
    takeaway: "把逐筆提醒的時間，留給正在店裡的顧客。",
    detail: "LINE 訊息等外部費用另計；需完成 LINE 串接並啟用提醒規則。顧客可依門市規則改期、取消或導航；確認會到不代表保證到店。",
  },
  {
    id: "export", name: "資料匯出", icon: "checklist",
    title: "想整理這個月的資料，又得重新抄一次？",
    before: "資料在後台，整理報表卻得另外開表格，一筆一筆複製、貼上、核對。",
    after: "選擇可匯出的資料與條件，下載 Excel，接著做需要的整理與核對。",
    manual: ["打開顧客或交易明細", "複製到另一份試算表", "核對有沒有漏掉哪一筆"],
    takeaway: "資料帶得走，少做一次重複輸入。",
    detail: "匯出內容依帳號權限與資料類型提供；不包含健康紀錄、內部備註或 LINE 身分資料。",
  },
  {
    id: "cash", name: "現金抽屜", icon: "store",
    title: "準備打烊，抽屜怎麼又差了 200 元？",
    before: "收款、找零、臨時支出混在一起，現金不對時，只能問今天值班的人。",
    after: "整理開帳、現金異動與關帳清點。對照應有金額與實際現金，留下差額及原因。",
    manual: ["早上放了多少零用金？", "下午是不是付了耗材費？", "少的 200 元，要從哪裡查？"],
    takeaway: "差額有紀錄，交班時不用只靠記憶。",
    detail: "現金仍需現場清點，異動需正確登記；系統協助對帳，不會自動辨識未登記的支出。",
  },
  {
    id: "labels", name: "顧客標籤", icon: "checklist",
    title: "想找某一類顧客，還要逐筆翻備註？",
    before: "顧客偏好與分類都寫在備註裡，換人接手時，要重新讀一遍才知道。",
    after: "用店內共用的標籤與固定配色，快速標記顧客，一眼辨識需要的分類。",
    manual: ["逐筆打開顧客資料", "閱讀備註，確認顧客分類", "交班時再口頭說明"],
    takeaway: "備註記細節，標籤讓分類一眼看懂。",
    detail: "標籤可獨立開通或關閉，關閉保留資料。促銷試用依活動公告期限，試用到期不自動收費。",
  },
  {
    id: "care", name: "顧客經營", icon: "return",
    title: "那位常來的顧客，好像很久沒看到了。",
    before: "忙起來只顧眼前的預約，直到想起顧客，才發現已經很久沒回來。",
    after: "從好久不見、堂數偏低、方案快到期等名單，找出需要關心的人，並記下追蹤情況。",
    manual: ["憑印象想起一位顧客", "翻聊天、查剩餘堂數", "上次誰聯繫過？說了什麼？"],
    takeaway: "回訪有方向，關心不必等到突然想起。",
    detail: "名單依店內資料與條件整理；店長仍需主動聯繫，這項功能不等於自動代發關懷訊息。",
  },
  {
    id: "health", name: "健康追蹤", icon: "checklist",
    title: "顧客問：跟上次比，有什麼變化？",
    before: "量測數字散在照片、紙本或聊天裡，要回答顧客，就得先找上次的紀錄。",
    after: "把量測紀錄、歷史數據與趨勢放在一起，陪顧客回顧不同時間的變化。",
    manual: ["找上次量測的照片", "確認是哪一天的數字", "把前後紀錄放在一起比較"],
    takeaway: "讓每一次量測，接得上前一次的對話。",
    detail: "適合有量測與體態追蹤需求的店家。依實際記錄呈現，提供日常追蹤參考，不作醫療診斷或效果保證。",
  },
  {
    id: "settlement", name: "月結管理", icon: "calendar",
    title: "月底對帳，總是重算同一套公式？",
    before: "服務金額、分潤、固定月費與加扣項分開整理。改一個數字，又得重算一次。",
    after: "依服務金額與設定核對月結明細，整理固定月費、分潤及加扣項，保留月結紀錄。",
    manual: ["整理本月服務金額", "找分潤、月費與加扣項", "重新計算，再找上月紀錄"],
    takeaway: "每一筆怎麼算，月底有明細可對照。",
    detail: "適合有月費、分潤或合作結算需求的店家。依門市設定計算，不會自動轉帳付款。",
  },
  {
    id: "waitlist", name: "課程候補", icon: "calendar",
    title: "課程滿班了，有人取消還要逐一聯絡？",
    before: "候補名單留在聊天裡，有人取消時，又要詢問誰還能來。",
    after: "滿班先候補，有空位依順位自動遞補，並透過 LINE 通知學員。",
    manual: ["記下想候補的學員", "有人取消，再逐一聯絡", "確認名額，再補進預約"],
    takeaway: "有空位，讓系統接手補位。",
    detail: "適用音樂、運動等課程模組。需啟用候補並完成 LINE 串接；截止時間後停止自動遞補，LINE 訊息等外部費用於開通前確認。",
  },
  {
    id: "analysis", name: "分析", icon: "bar-chart",
    title: "客人變多了嗎？體驗成交了嗎？舊客回來了嗎？",
    before: "店裡很忙，經營狀況卻要翻好幾份紀錄才知道。",
    after: "來客、成交、回流與方案購買收入，集中看清楚。",
    manual: ["看預約量，感覺最近很忙", "另外加總每月收入", "新客有回來嗎？再翻紀錄"],
    takeaway: "看客源、看成交、看回流，找到下一步該關心的事。",
    detail: "數據依實際完成服務與交易等紀錄計算；趨勢協助判斷，不代表原因或未來營收保證。",
  },
] as const;

type FeatureId = (typeof features)[number]["id"];
const panel = "rounded-xl border border-[#153B31]/15 bg-white p-4";
function Rows({ items }: { items: readonly (readonly [string, string])[] }) {
  return <dl className="divide-y divide-[#153B31]/10">{items.map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3 text-sm sm:text-base"><dt className="text-[#4C6259]">{label}</dt><dd className="font-medium">{value}</dd></div>)}</dl>;
}
function Example({ id }: { id: FeatureId }) {
  if (id === "work-orders") return <div className={panel}><p className="font-semibold">多種樂器服務，都能建立工單</p><ul aria-label="工單適用情境" className="mt-3 grid grid-cols-2 gap-2 text-sm leading-6">{["鋼琴調音", "管樂保養", "提琴維修", "吉他維修保養"].map(item => <li key={item} className="rounded-lg bg-[#E9F1EB] px-3 py-2 font-medium">{item}</li>)}</ul><p className="mt-4 font-semibold">吉他換弦工單｜範例資料</p><Rows items={[["單號", "261007001"], ["種類／型號", "吉他・範例型號 A"], ["問題與需求", "琴弦老化，需換弦與保養"], ["處理內容", "更換琴弦、清潔與調整"]]} /><div className="mt-3 flex flex-wrap gap-2 text-sm"><span className="rounded-full bg-[#E9F1EB] px-3 py-2 font-medium">處理進度：已完成・待取件</span><span className="rounded-full bg-[#FBF4E5] px-3 py-2 font-medium text-[#59441E]">付款狀態：未付款</span></div><Rows items={[["商品材料", "吉他弦 1 組・NT$600"], ["工費", "NT$300"], ["應收／已收／尚欠", "NT$900／NT$0／NT$900"]]} /><p className="mt-3 text-sm leading-6 text-[#4C6259]">商品材料示意需搭配進銷存；可列印顧客聯與店家聯。</p></div>;
  if (id === "product-addons") return <div className={panel}><p className="font-semibold">加購商品｜範例資料</p><Rows items={[["商品", "下午茶 1 份"], ["其他商品", "輔銷品"], ["結帳", "與本次服務一併核對"]]} /></div>;
  if (id === "service-addons") return <div className={panel}><p className="font-semibold">加做項目｜範例資料</p><Rows items={[["原服務", "舒壓按摩"], ["加做項目", "局部加強"], ["加做金額", "依門市設定"]]} /></div>;
  if (id === "inventory") return <div className={panel}><p className="font-semibold">商品與庫存｜範例資料</p><Rows items={[["商品", "範例商品 A"], ["庫存", "進貨 20・銷貨 3・剩餘 17"], ["銷售收款", "串接現金收支"]]} /></div>;
  if (id === "labels") return <div className={panel}><p className="font-semibold">範例顧客 A</p><div aria-label="顧客標籤示意" className="mt-4 flex flex-wrap gap-2"><span className="rounded-full bg-[#E9F1EB] px-3 py-2 text-sm font-medium text-[#153B31]">晚間時段</span><span className="rounded-full bg-[#FBF4E5] px-3 py-2 text-sm font-medium text-[#59441E]">朋友推薦</span></div><Rows items={[["備註", "平日下班後方便安排"]]} /><p className="mt-3 text-sm leading-6 text-[#4C6259]">標籤統一分類，備註保留個別細節。</p></div>;
  if (id === "waitlist") return <div className={panel}><p className="font-semibold">課程候補｜範例資料</p><Rows items={[["課程", "週三 19:00 瑜珈"], ["候補順位", "範例學員 A・第 1 組"], ["空位出現", "依順位自動遞補"]]} /><p className="mt-3 rounded-lg bg-[#E9F1EB] p-3 text-sm leading-6">遞補成功後，以 LINE 通知學員查看預約。</p></div>;
  if (id === "reminders") return <div className="space-y-3">
    <div className={panel}><p className="border-b border-[#153B31]/10 pb-3 font-semibold">LINE｜明天見！</p><Rows items={[["服務", "首次體驗"], ["時間", "明天 14:00"]]} /><p className="mt-2 rounded-lg bg-[#123E32] p-3 text-center text-sm font-medium text-white">確認會到</p><p className="mt-3 text-center text-sm">改期　・　取消　・　導航店家</p></div>
    <p className="rounded-lg bg-[#DCEBE1] p-3 text-sm">店長後台｜範例顧客 <strong className="block pt-1">已確認會到</strong></p>
  </div>;
  if (id === "export") return <div className={panel}>
    <p className="font-semibold">資料匯出</p><Rows items={[["資料類型", "顧客資料"], ["輸出格式", "Excel"]]} />
    <div className="mt-3 overflow-hidden rounded-lg border border-[#153B31]/15 text-sm"><div className="grid grid-cols-2 bg-[#E9F1EB] p-3 font-medium"><span>顧客</span><span>資料整理</span></div><div className="grid grid-cols-2 p-3"><span>範例顧客 A</span><span>匯出資料列</span></div><div className="grid grid-cols-2 border-t border-[#153B31]/10 p-3"><span>範例顧客 B</span><span>匯出資料列</span></div></div><p className="mt-3 rounded-lg bg-[#123E32] p-3 text-center text-sm text-white">下載 Excel，接續整理</p>
  </div>;
  if (id === "cash") return <div className={panel}>
    <p className="font-semibold">今日關帳</p><Rows items={[["系統應有現金", "NT$8,200"], ["實際清點現金", "NT$8,000"]]} /><div className="mt-3 rounded-lg border border-[#B48A42]/40 bg-[#FBF4E5] p-3"><p className="font-semibold">差額 −NT$200</p><p className="mt-2 text-sm leading-6">核對現金異動，補充差額原因。</p></div>
  </div>;
  if (id === "care") return <div className={panel}>
    <p className="font-semibold">今天，先關心誰？</p><Rows items={[["範例顧客 A", "好久不見"], ["範例顧客 B", "剩餘 2 堂"], ["範例顧客 C", "方案快到期"]]} /><div className="mt-3 rounded-lg bg-[#E9F1EB] p-3 text-sm leading-6"><p className="font-semibold">追蹤紀錄｜範例顧客 A</p><p className="mt-1">已聯繫，顧客表示下週再安排時間。</p></div>
  </div>;
  if (id === "health") return <div className={panel}>
    <p className="font-semibold">範例顧客｜歷史量測</p><p className="mt-2 text-sm text-[#4C6259]">體重紀錄 · kg</p><Rows items={[["8 月 1 日", "68.0"], ["8 月 15 日", "67.6"], ["9 月 1 日", "67.8"]]} /><p className="mt-3 rounded-lg bg-[#E9F1EB] p-3 text-sm leading-6">前後紀錄一起看，也保留每次的變化。</p>
  </div>;
  if (id === "settlement") return <div className={panel}>
    <p className="font-semibold">本月月結明細</p><Rows items={[["有效營收", "NT$30,000"], ["分潤金額", "− NT$6,000"], ["固定月費", "+ NT$2,000"], ["其他扣項", "− NT$500"]]} /><p className="mt-3 flex flex-wrap justify-between gap-2 rounded-lg bg-[#E9F1EB] p-3 font-semibold"><span>本月應收</span><span>NT$25,500</span></p>
  </div>;
  return <div className={panel}>
    <p className="flex flex-wrap items-center justify-between gap-2 font-semibold"><span>店長經營儀表板</span><span className="text-sm font-normal text-[#4C6259]">9 月 · 範例資料</span></p>
    <div className="mt-4 grid grid-cols-2 gap-2">
      {[["來客數", "120 位"], ["新客數", "30 位"], ["體驗", "20 人次"], ["本月體驗開卡", "8 位"], ["本月回流", "60 位"], ["方案購買收入", "NT$96,000"]].map(([label, value]) => <div key={label} className="rounded-lg bg-[#E9F1EB] p-3"><p className="text-sm leading-6 text-[#4C6259]">{label}</p><p className="mt-1 text-xl font-semibold tabular-nums">{value}</p></div>)}
    </div>
    <div className="mt-4 rounded-lg border border-[#967039]/30 bg-[#FBF6EB] p-3"><p className="text-sm font-medium">體驗 → 開卡</p><p className="mt-1 text-2xl font-semibold">40% <span className="text-sm font-normal">本月體驗開卡率</span></p><div className="mt-2 h-3 rounded-full bg-[#E8E1D3]"><div className="h-3 w-2/5 rounded-full bg-[#967039]" /></div><p className="mt-2 text-sm leading-6">20 人次體驗，8 位本月體驗開卡。</p></div>
    <p className="mt-4 border-t border-[#153B31]/10 pt-3 text-sm leading-6">客流、成交與回流可比較上月及去年同月；另有六個月經營趨勢。</p>
  </div>;
}


export default async function FeaturesPage() {
  // Request timestamp keeps server and client offer rendering consistent.
  return <div className="min-h-screen bg-[#F8F5EE] text-[#153B31]">
    <MarketingNavigation active="features" />
    <main className="mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-12">
      <p className="text-sm text-[#74603C]">功能介紹｜從店裡的一天開始</p>
      <h1 className="mt-3 max-w-4xl text-3xl font-semibold leading-snug sm:text-4xl lg:text-5xl">預約與店務管理功能</h1>
      <p className="mt-4 max-w-2xl text-base leading-7 text-[#4C6259]">先依門市的服務或課程安排選擇預約方式，再核對顧客資料、方案堂數與收款紀錄。進階功能依購買方案、開通狀態與人員權限使用。</p>
      <nav aria-label="功能介紹閱讀導覽" className="mt-5 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        <a href="#daily" className="inline-flex min-h-11 items-center underline underline-offset-4">日常基本功能 ↓</a>
        <a href="#multi-store" className="inline-flex min-h-11 items-center underline underline-offset-4">多店管理 ↓</a>
        <a href="#labels" className="inline-flex min-h-11 items-center underline underline-offset-4">顧客標籤 ↓</a>
        <a href="#inventory" className="inline-flex min-h-11 items-center underline underline-offset-4">進銷存 ↓</a>
        <a href="#work-orders" className="inline-flex min-h-11 items-center underline underline-offset-4">工單管理 ↓</a>
        <a href="#export" className="inline-flex min-h-11 items-center underline underline-offset-4">資料匯出 ↓</a>
        <a href="#more" className="inline-flex min-h-11 items-center underline underline-offset-4">看看進階功能 ↓</a>
        <Link href="/pricing#comparison" className="inline-flex min-h-11 items-center underline underline-offset-4">比較方案 →</Link>
      </nav>
      <BookingTypes compact />
      <section id="daily" aria-labelledby="daily-title" className="mt-7 scroll-mt-24">
        <div className="flex flex-wrap items-center gap-3"><h2 id="daily-title" className="text-2xl font-semibold">先把每天的店務，放在一起。</h2><span className="rounded-full bg-[#E9F1EB] px-3 py-1 text-sm font-medium">三個方案皆包含</span></div>
        <p className="mt-2 text-base leading-7 text-[#4C6259]">從顧客預約，到店長查資料、確認堂數與收款，接起每天會做的事。</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[
            { icon: "bell", name: "LINE 自動提醒", context: "明天的預約，依規則自動提醒。", benefit: "系統功能內含，LINE 訊息等外部費用另計。" },
            { icon: "checklist", name: "顧客標籤", context: "顧客分類，一眼看懂。", benefit: "全店共用分類，不占選配名額。" },
            { icon: "calendar", name: "預約管理", context: "今天誰要來？幾點有空？", benefit: "集中查看預約，安排店裡的服務時間。" },
            { icon: "return", name: "顧客資料", context: "這位顧客，上次聊了什麼？", benefit: "查詢聯絡資料、備註與服務紀錄，接續照顧。" },
            { icon: "checklist", name: "方案堂數", context: "還剩幾次？什麼時候到期？", benefit: "查看方案剩餘堂數與期限，服務完成後核對扣堂。" },
            { icon: "checklist", name: "人員與權限", context: "誰能查資料？誰能修改或收款？", benefit: "按角色與人員設定操作權限；老師、教練與技師可依身分查看工作行程。" },
            { icon: "store", name: "收款與收支紀錄", context: "應收、已收與尚欠，分清楚。", benefit: "查詢付款與收支紀錄；取消、退款依原交易及人員權限處理，已付款不等於已完成服務。" },
            { icon: "chat", name: "LINE 顧客入口", context: "顧客想預約，不用等你回訊息。", benefit: "從店家 LINE 預約、依規則取消與查詢堂數。" },
          ].map(item => <article key={item.name} className="flex items-start gap-3 rounded-xl border border-[#153B31]/15 bg-white p-4 sm:p-5"><MarketingIcon kind={item.icon as "calendar" | "return" | "checklist" | "store" | "chat" | "bell"} /><div><h3 className="text-lg font-semibold">{item.name}</h3><p className="mt-1 text-sm font-medium leading-6">{item.context}</p><p className="mt-1 text-sm leading-6 text-[#4C6259]">{item.benefit}</p></div></article>)}
          <div className="flex flex-col justify-center rounded-xl bg-[#E9F1EB] p-5"><p className="text-lg font-semibold">顧客方便預約，店長清楚掌握。</p><p className="mt-2 text-sm leading-6 text-[#4C6259]">預約、資料、堂數與收款，接起每天的工作。</p></div>
        </div>
        <p className="mt-3 text-sm leading-6 text-[#4C6259]">{PUBLIC_LINE_DEPENDENCY} 顧客標籤為店內分類，不需依賴 LINE 串接。</p>
      </section>
      <div id="store-management" className="scroll-mt-24" />
      <section id="more" aria-labelledby="more-title" className="mt-10 scroll-mt-24 border-t border-[#153B31]/20 pt-7 sm:mt-12">
        <h2 id="more-title" className="text-2xl font-semibold">哪件事，最想有人幫你分擔？</h2>
        <p className="mt-2 text-base leading-7 text-[#4C6259]">選一項看看：原本怎麼做，使用蒸管家後有什麼不同。</p>
        <nav aria-label="選擇功能情境" className="mt-4 grid gap-3 md:grid-cols-2">
          {PUBLIC_ADDON_GROUPS.map(group => <div key={group.name} className="rounded-xl border border-[#153B31]/15 bg-white p-4 sm:p-5"><h3 className="text-lg font-semibold">{group.name}</h3><div className="mt-3 grid gap-2 sm:grid-cols-2">{group.features.map(item => <a key={item.id} href={"#" + item.id} className="flex min-h-11 items-center justify-between gap-2 rounded-lg bg-[#F8F5EE] px-3 py-2 text-base hover:bg-[#E9F1EB] focus-visible:outline-2 focus-visible:outline-offset-2">{item.name}<span aria-hidden="true">↓</span></a>)}</div></div>)}
        </nav>

        <p className="mt-3 text-sm leading-6 text-[#4C6259]">內含、免費任選與加購費用，統一在方案頁確認。<Link href="/pricing#comparison" className="inline-flex min-h-11 items-center underline underline-offset-4">查看哪些功能已包含 →</Link></p>
      </section>
      <div className="mt-10 space-y-10">
        {features.map((feature, index) => <article key={feature.id} id={feature.id} aria-labelledby={feature.id + "-title"} className="scroll-mt-24 border-t border-[#153B31]/20 pt-6">
          <p className="flex items-center gap-3 text-base font-semibold"><MarketingIcon kind={feature.icon} /><span className="text-[#74603C]">{String(index + 1).padStart(2, "0")}</span>{feature.name}</p>
          <h2 id={feature.id + "-title"} className="mt-3 text-2xl font-semibold leading-snug sm:text-3xl">{feature.title}</h2>
          <p className="mt-3 max-w-4xl text-base leading-7 text-[#4C6259]">{feature.after}</p>
          {feature.id === "work-orders" && <p className="mt-2 text-base font-medium">{PUBLIC_WORK_ORDER_DEPENDENCY}</p>}
          {feature.id === "reminders" && <p className="mt-2 text-sm leading-6 text-[#4C6259]">{PUBLIC_LINE_DEPENDENCY}</p>}
          <details className="group mt-3 rounded-xl border border-[#153B31]/15 bg-white">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 text-base font-medium focus-visible:outline-2 focus-visible:outline-offset-2 [&::-webkit-details-marker]:hidden">查看{feature.name}情境與使用說明<span aria-hidden="true" className="group-open:rotate-45">＋</span></summary>
            <div className="border-t border-[#153B31]/10 p-4 sm:p-5">
              <div className="grid items-start gap-4 md:grid-cols-2"><div><h3 className="text-lg font-semibold">店裡常遇到的事</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">{feature.before}</p><ul className="mt-3 list-disc space-y-2 pl-5 text-base leading-7">{feature.manual.map(text => <li key={text}>{text}</li>)}</ul><p className="mt-4 text-base font-medium">{feature.takeaway}</p></div><figure><Example id={feature.id} /><figcaption className="mt-2 text-sm leading-6 text-[#64756D]">功能示意・範例資料，非真實店家成果</figcaption></figure></div>
              <p className="mt-4 border-t border-[#153B31]/10 pt-3 text-base leading-7 text-[#4C6259]">{feature.detail}{(feature.id === "product-addons" || feature.id === "service-addons") && <><br /><Link href="/pricing#addons" className="mt-1 inline-flex min-h-11 items-center underline underline-offset-4">查看加購費用與條件 →</Link></>}</p>
            </div>
          </details>
        </article>)}
      </div>
      <section aria-labelledby="connected-tools" className="mt-8 border-t border-[#153B31]/15 pt-6"><h2 id="connected-tools" className="text-2xl font-semibold">對話與推薦，也能接續管理。</h2><div className="mt-4 grid gap-4 md:grid-cols-2"><article id="digital-butler" className="scroll-mt-24 rounded-xl border border-[#153B31]/15 bg-white p-5"><h3 className="text-lg font-semibold">LINE 自動回覆</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">依店家設定的 LINE／Messenger 對話流程收集需求、整理名單，並交接真人客服。更新名單狀態不代表已回覆顧客。</p><p className="mt-2 text-base font-medium">此為另行開通的對話功能，與品牌口號不同；使用範圍及外部費用於開通前確認。</p></article><article id="referral-share" className="scroll-mt-24 rounded-xl border border-[#153B31]/15 bg-white p-5"><h3 className="text-lg font-semibold">推薦分享</h3><p className="mt-2 text-base leading-7 text-[#4C6259]">使用分享模板或店家文案，透過 LINE 分享並查看推薦紀錄。可用內容與追蹤範圍依模組、開通狀態及帳號權限。</p><p className="mt-2 text-sm leading-6 text-[#4C6259]">分享不代表已預約或成交，實際結果仍需核對。</p></article></div></section>
      <section id="multi-store" aria-labelledby="multi-store-title" className="mt-8 scroll-mt-24 overflow-hidden rounded-2xl border border-[#B48A42]/35 bg-[#E9F1EB] p-5 sm:p-7">
        <p className="flex items-center gap-3 text-base font-semibold text-[#74603C]"><MarketingIcon kind="stores" />品牌展店・多店管理</p>
        <h2 id="multi-store-title" className="mt-3 text-2xl font-semibold leading-snug sm:text-3xl">店開多了，不必每天等各店傳報表。</h2>
        <p className="mt-3 max-w-3xl text-base leading-7 text-[#4C6259]">從一間店到多間店，總部可依權限切換查看分店的預約、顧客與收款資料；各店繼續處理自己的日常營運。</p>
        <div className="mt-5 grid gap-3 lg:grid-cols-2">
          <div className="rounded-xl border border-[#153B31]/15 bg-white p-4 sm:p-5">
            <p className="font-semibold">總部掌握各店，分店各自營運。</p>
            <figure className="mt-4">
              <div className="rounded-lg bg-[#123E32] p-4 text-white"><p className="font-semibold">品牌總部</p><p className="mt-1 text-sm leading-6 text-[#D4E0D8]">依組織與角色權限，切換查閱已串接分店</p></div>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">{["範例分店 A", "範例分店 B", "範例分店 C"].map(name => <div key={name} className="rounded-lg border border-[#153B31]/15 bg-[#F8F5EE] p-3"><p className="font-semibold">{name}</p><p className="mt-2 text-sm leading-6 text-[#4C6259]">預約・顧客・收款</p><p className="mt-2 text-sm font-medium">總部可查閱</p></div>)}</div>
              <figcaption className="mt-3 text-sm leading-6 text-[#64756D]">串接關係示意・範例資料，非真實店家成果。</figcaption>
            </figure>
          </div>
          <div className="divide-y divide-[#153B31]/15 rounded-xl border border-[#153B31]/15 bg-white px-4 sm:px-5">
            {[
              ["總部直接看，不用逐店詢問", "依權限查閱已串接分店的營運資料，減少來回傳報表與截圖。"],
              ["各店資料，各自保留", "顧客、方案與營收保留在原門市；串接管理關係，不搬動各店資料。"],
              ["分店按需求選方案", "總部使用展店版，分店各自選購基本版或專業版，依現場需要配置功能。"],
            ].map(([title, text]) => <div key={title} className="py-4"><h3 className="text-lg font-semibold">{title}</h3><p className="mt-2 text-sm leading-6 text-[#4C6259]">{text}</p></div>)}
          </div>
        </div>
        <p className="mt-4 border-l-4 border-[#967039] pl-4 text-lg font-medium leading-7">總部看得到，門市管得好，展店有依據。</p>
        <p className="mt-3 text-sm leading-6 text-[#4C6259]">適合多店品牌、母子店與合作門市。總部查閱分店時為唯讀，不可替分店新增或修改資料；可查看範圍依組織關係與帳號權限。</p>
        <p className="mt-4 rounded-lg border border-[#C39A51]/30 bg-[#FBF4E5] px-4 py-3 font-semibold text-[#59441E]">首間分店免串接費・第二間起計費<span className="mt-1 block text-sm font-normal leading-6">各分店系統方案費另計；詳細費用見下方說明。</span></p>
        <details className="mt-4 border-t border-[#153B31]/15 pt-3 text-sm leading-6 text-[#4C6259]"><summary className="min-h-11 cursor-pointer py-2 font-medium">多店管理的開通與費用說明</summary><div className="space-y-2 pb-3"><p>展店版包含總部管理。各分店系統月費與分店串接管理費另計，總部方案不會自動升級分店功能；完整功能試用的範圍與額度請查看方案頁。</p><p><Link href="/pricing#fee-details" className="inline-flex min-h-11 items-center underline underline-offset-4">查看分店串接與費用規則 →</Link></p><p>依需求確認組織關係、查閱權限與可串接間數後開通。</p></div></details>
        <Link href="/pricing#comparison" className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-full bg-[#123E32] px-5 py-3 text-base font-semibold text-white hover:bg-[#245A49] focus-visible:outline-2 focus-visible:outline-offset-4">查看展店版與費用<span aria-hidden="true">→</span></Link>
      </section>
      <section aria-labelledby="next-step" className="mt-12 rounded-2xl bg-[#123E32] p-6 text-white sm:p-8"><h2 id="next-step" className="text-2xl font-semibold">找到需要的功能，再選適合的方案。</h2><p className="mt-3 text-base leading-7 text-[#D4E0D8]">依需求選功能，已包含的不用重複買。選定後由總部協助確認與開通。</p><p className="mt-2 text-sm leading-6 text-[#D4E0D8]">停用與到期資料處理，請查看<Link href="/pricing#data-retention" className="inline-flex min-h-11 items-center underline underline-offset-4">方案頁說明</Link>。</p><div className="mt-5 flex flex-wrap gap-3"><Link href="/pricing#comparison" className="rounded-full bg-white px-5 py-3 text-base font-semibold text-[#123E32]">比較方案與價格</Link><a href="https://lin.ee/SGy5UBz" target="_blank" rel="noopener noreferrer" className="rounded-full border border-white/50 px-5 py-3 text-base">聊聊店裡的需求</a></div></section>
    </main>
    <MarketingFooter />
  </div>;
}
