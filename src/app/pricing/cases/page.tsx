import { PUBLIC_STORE_CASES } from "@/lib/public-store-cases";
import { marketingMetadata } from "@/lib/marketing-seo";
import { StoreTestimonial } from "@/components/store-testimonial";
import { MarketingNavigation } from "@/components/marketing-navigation";
import { MarketingFooter } from "@/components/marketing-footer";
import { MarketingIcon } from "../marketing-icon";
import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";

export const metadata: Metadata = {
  ...marketingMetadata("/cases"),
  title: "蒸管家店家案例｜自助預約與 LINE 提醒",
  description: "暖暖蒸足的線上體驗預約，以及暖沐蒸足的預約提醒與後台確認紀錄。查看實際使用情境與已標明的功能示意；LINE 入口及提醒需完成串接並依門市設定啟用。",
};

const cases = PUBLIC_STORE_CASES;

export default async function StoreCasesPage({
  searchParams,
}: {
  searchParams: Promise<{ store?: string | string[] }>;
}) {
  const selected = (await searchParams).store;
  const current = cases.find((item) => item.id === selected) ?? cases[0];
  const trialUrl = "/apply?intent=trial&utm_source=website&utm_medium=organic&utm_campaign=trial-interest&utm_content=case-" + current.id;

  return (
    <div className="min-h-screen bg-[#F8F5EE] text-[#153B31]">
      <MarketingNavigation active="cases" />
      <main className="mx-auto max-w-5xl px-5 py-7 sm:px-8 sm:py-10">
        <p className="text-sm text-[#74603C]">真實店家案例</p>
        <h1 className="mt-2 text-3xl font-semibold leading-snug sm:text-4xl">店家案例：自助預約與 LINE 提醒</h1>
        <p className="mt-3 text-base leading-7 text-[#4C6259]">以暖暖蒸足的自助體驗預約、暖沐蒸足的預約提醒，了解店長如何核對名單與回覆。LINE 入口與提醒須完成串接，並依門市設定使用。</p>
        <nav aria-label="選擇店家案例" className="mt-5 grid grid-cols-2 gap-3">
          {cases.map((item) => (
            <Link key={item.id} href={"/cases?store=" + item.id} scroll={false}
              aria-current={current.id === item.id ? "page" : undefined}
              className={"rounded-xl border p-4 focus-visible:outline-2 focus-visible:outline-offset-4 " + (current.id === item.id ? "border-[#123E32] bg-[#123E32] text-white" : "border-[#153B31]/20 bg-white hover:bg-[#EEE9DD]")}>
              <span className="block text-base font-semibold">{item.label}・{item.name}</span>
              <span className={"mt-1 block text-sm " + (current.id === item.id ? "text-[#D4E0D8]" : "text-[#4C6259]")}>{item.topic}</span>
            </Link>
          ))}
        </nav>

        {current.id === "nuanmu" ? <section aria-label="暖沐蒸足店長使用心得" className="mt-5"><StoreTestimonial /></section> : null}

        <article aria-labelledby="case-title" className="mt-5 rounded-2xl border border-[#153B31]/15 bg-white p-5 sm:p-7">
          <p className="text-sm text-[#74603C]">{current.name}｜{current.topic}</p>
          <h2 id="case-title" className="mt-2 text-2xl font-semibold leading-snug">{current.title}</h2>
          {current.id === "nuannuan" ? (
            <figure className="mt-5">
              <a href="/pricing/business-assets/booking-time-original.png" target="_blank" rel="noopener noreferrer" aria-label="另開暖暖蒸足真實預約原圖"
                className="block overflow-hidden rounded-xl border border-[#153B31]/15 bg-[#F8F5EE] focus-visible:outline-2 focus-visible:outline-offset-4">
                <Image src="/pricing/business-assets/booking-time-original.png" width={1532} height={1364} unoptimized
                  alt="暖暖蒸足體驗預約頁，顧客可查看可約日期與時段"
                  className="mx-auto h-auto max-h-[440px] w-full object-contain" />
              </a>
              <figcaption className="mt-2 text-sm leading-6 text-[#4C6259]">門市真實預約畫面・點圖放大查看</figcaption>
            </figure>
          ) : (
            <figure className="mt-5 grid items-center gap-4 sm:grid-cols-[minmax(0,360px)_1fr]">
              <a href="/pricing/business-assets/brand-reminder-example.jpeg" target="_blank" rel="noopener noreferrer" aria-label="放大暖沐預約提醒示意圖（另開視窗）"
                className="block overflow-hidden rounded-xl border border-[#153B31]/15 bg-[#FAF8F2] focus-visible:outline-2 focus-visible:outline-offset-4">
                <Image src="/pricing/business-assets/brand-reminder-example.jpeg" width={1058} height={1487} unoptimized
                  alt="暖沐蒸足預約提醒示意：林小姐的預約時間、服務資訊，以及改時段與取消前往選項"
                  className="mx-auto h-auto max-h-[480px] w-full object-contain" />
              </a>
              <figcaption>
                <h3 className="text-lg font-semibold">少一則手動提醒，少一輪來回確認。</h3>
                <p className="mt-2 text-base leading-7 text-[#4C6259]">預約資訊隨卡片送達，顧客可自行改期或取消，讓店長省下逐筆提醒與確認的時間。</p>
                <p className="mt-2 text-sm leading-6 text-[#4C6259]">新版提醒示意・姓名與預約資料為範例・點圖放大</p>
              </figcaption>
            </figure>
          )}

          <p className="mt-3 text-base leading-7 text-[#4C6259]">{current.intro}</p>



          
          <section aria-label="店長工作前後對照" className="mt-5 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-[#153B31]/15 bg-[#F8F5EE] p-4">
              <h3 className="flex items-center gap-2 text-base font-semibold"><MarketingIcon kind="chat" />原本，店長一件件處理</h3>
              <ul className="mt-3 space-y-2 text-base leading-7 text-[#4C6259]">
                {(current.id === "nuannuan" ? ["來回問時段", "抄資料、建立預約", "逐筆傳訊息提醒"] : ["找出明天的預約", "逐筆傳訊息提醒", "整理顧客回覆"]).map(text => <li key={text}>{text}</li>)}
              </ul>
            </div>
            <div className="rounded-xl border border-[#153B31]/15 bg-[#EEF4F0] p-4">
              <h3 className="flex items-center gap-2 text-base font-semibold"><MarketingIcon kind="calendar" />現在，交給蒸管家</h3>
              <ul className="mt-3 space-y-2 text-base leading-7">
                {(current.id === "nuannuan" ? ["顧客自己選時間", "資料、預約自動建好", "依設定發送 LINE 提醒"] : ["依規則安排提醒", "顧客點選確認會到", "店長在後台看確認狀態"]).map(text => <li key={text}>{text}</li>)}
              </ul>
            </div>
          </section>

          <details className="mt-5 rounded-xl border border-[#153B31]/15 p-4">
            <summary className="cursor-pointer text-lg font-semibold">看看少了哪些來回與手動工作</summary>
            <div className="mt-3 space-y-3">
              {current.costs.map(([manual, automated], index) => (
                <div key={manual} className="overflow-hidden rounded-xl border border-[#153B31]/15 md:grid md:grid-cols-2">
                  <div className="bg-[#F8F5EE] p-4">
                    <p className="text-sm font-medium text-[#74603C]">{index + 1}・店長手動處理時</p>
                    <p className="mt-2 text-base leading-7 text-[#4C6259]">{manual}</p>
                  </div>
                  <div className="bg-[#EEF4F0] p-4">
                    <p className="text-sm font-semibold">交給蒸管家</p>
                    <p className="mt-2 text-base leading-7">{automated}</p>
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-sm leading-6 text-[#4C6259]">通知依門市已完成的 LINE 串接與啟用設定運作；改期、取消須完成預約操作。</p>
          </details>
          <div className="mt-5 rounded-xl border-l-4 border-[#967039] bg-[#EEF4F0] p-4">
            <h3 className="text-lg font-semibold">把這些時間，留給顧客。</h3>
            <p className="mt-2 text-base leading-7">{current.benefit}</p>
          </div>
          <p className="mt-4 text-base leading-7 text-[#4C6259]">{current.fit}</p>
          {current.id === "nuanmu" ? (
            <p className="mt-4 text-sm leading-6 text-[#4C6259]">
              想先了解介面？<Link href="/pricing/features#reminders" className="underline underline-offset-4">查看 LINE 自動提醒的功能示意</Link>。
            </p>
          ) : null}
        </article>

        <section aria-labelledby="case-cta" className="mt-6">
          <h2 id="case-cta" className="text-xl font-semibold">把時間留給服務，把日常交給管家。</h2>
          <p className="mt-2 text-base leading-7 text-[#4C6259]">填寫需求，由專人聯繫安排適合的體驗。</p>
          <div className="mt-4 flex flex-wrap items-center gap-5">
            <a href={trialUrl} className="inline-flex min-h-12 items-center rounded-full bg-[#123E32] px-6 py-3 text-base font-semibold text-white hover:bg-[#245A49]">申請體驗帳號</a>
            <Link href="/pricing" className="py-3 text-base underline underline-offset-4">查看方案價格</Link>
            <Link href="/guides" className="py-3 text-base underline underline-offset-4">閱讀店長經營指南</Link>
          </div>
        </section>
      </main>
      <MarketingFooter />
    </div>
  );
}
