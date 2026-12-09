import { marketingMetadata } from "@/lib/marketing-seo";
import type { Metadata } from "next";
import { BookingStory } from "../booking-story";

export const metadata: Metadata = {
  ...marketingMetadata("/pricing/features/fitness"),
  title: "運動教室管理系統｜瑜珈、皮拉提斯課表與學員預約 — 蒸管家",
  description: "瑜珈與皮拉提斯教室如何安排課表、管理名額並核對學員堂數？蒸管家集中管理教練、教室、學員預約與出席。查看自助預約與取消條件，以及正式方案與 30 天試用說明。",
};

export default function FitnessFeaturesPage() {
  return <BookingStory kind="fitness" />;
}
