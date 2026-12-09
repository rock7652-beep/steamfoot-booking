import { marketingMetadata } from "@/lib/marketing-seo";
import type { Metadata } from "next";
import { BookingStory } from "../booking-story";

export const metadata: Metadata = {
  ...marketingMetadata("/pricing/features/music"),
  title: "音樂教室管理系統｜固定課表、請假補課與續報 — 蒸管家",
  description: "音樂教室如何安排固定課、處理請假補課、核對剩餘堂數與續報？蒸管家集中管理老師、教室、學員與課程紀錄。查看音樂教室情境、常見問題，以及正式方案與 30 天試用說明。",
};

export default function MusicFeaturesPage() {
  return <BookingStory kind="music" />;
}
