import { marketingMetadata } from "@/lib/marketing-seo";
import type { Metadata } from "next";
import { BookingStory } from "../booking-story";

export const metadata: Metadata = {
  ...marketingMetadata("/pricing/features/slots"),
  title: "蒸足 LINE 預約系統｜時段、名額與顧客預約管理 — 蒸管家",
  description: "蒸足門市如何管理每個時段的接待名額與顧客預約？蒸管家提供時段自助預約、當日名單與營業安排核對。了解 LINE 入口串接、臨時關閉時段，以及正式方案與 30 天試用說明。",
};

export default function SlotFeaturesPage() {
  return <BookingStory kind="slots" />;
}
