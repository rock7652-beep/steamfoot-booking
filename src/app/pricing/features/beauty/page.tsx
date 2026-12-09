import type { Metadata } from "next";
import { marketingMetadata } from "@/lib/marketing-seo";
import { BookingStory } from "../booking-story";

export const metadata: Metadata = {
  ...marketingMetadata("/pricing/features/beauty"),
  title: "美容工作室 LINE 預約系統｜人員排班與顧客預約 — 蒸管家",
  description: "兩人美容工作室如何排班、看預約，讓顧客指定服務人員？蒸管家提供從 LINE 開啟的自助預約入口，集中管理服務與人員安排。查看正式方案計費方式與 30 天免費試用起算說明。",
};

export default function BeautyFeaturesPage() {
  return <BookingStory kind="beauty" />;
}
