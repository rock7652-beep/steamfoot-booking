import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { toLocalDateStr } from "@/lib/date-utils";
import { activeAnnouncements, announcementListSchema } from "@/lib/image-announcements";

/** What the store AI may use from the store's image announcements (read side of Part B; no model calls here). */
export type AnnouncementEvent = {
  title: string; dates: string[]; yearPrinted?: boolean; timeText: string; location: string; signup: string; priceText: string; notes: string;
};
export type AnnouncementInsightContent = { hasEvent: boolean; events: AnnouncementEvent[]; otherText: string };

const text = (max: number) => z.string().max(max);
export const announcementInsightContentSchema = z.object({
  hasEvent: z.boolean(),
  events: z.array(z.object({
    title: text(80), dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(10), yearPrinted: z.boolean().default(false), timeText: text(80), location: text(80),
    signup: text(160), priceText: text(120), notes: text(200),
  }).strict()).max(6),
  otherText: text(300),
}).strict();


const contentSchema = announcementInsightContentSchema;

const shortDate = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/**
 * What the AI may use this turn: only announcements shown right now (enabled, within their dates),
 * read successfully, not excluded by the store, and only events not entirely in the past.
 */
export async function activeAnnouncementKnowledge(storeId: string, database = prisma, today = toLocalDateStr()) {
  const set = await database.imageAnnouncementSet.findUnique({ where: { storeId } });
  const items = announcementListSchema.safeParse(set?.items ?? []);
  if (!items.success) return null;
  const shown = activeAnnouncements(items.data, today).map((i) => i.id);
  if (!shown.length) return null;
  const insights = await database.imageAnnouncementInsight.findMany({
    where: { storeId, assetId: { in: shown }, status: "READY", excluded: false }, select: { assetId: true, content: true } });
  const lines: string[] = [];
  for (const id of shown) {
    const parsed = contentSchema.safeParse(insights.find((i) => i.assetId === id)?.content);
    if (!parsed.success) continue;
    for (const e of parsed.data.events) {
      if (e.dates.length && e.dates.every((d) => d < today)) continue; // The event is over.
      lines.push(`- ${[e.title || "活動", e.dates.length ? `日期 ${e.dates.map(shortDate).join("、")}` : "", e.timeText && `時間 ${e.timeText}`,
        e.location && `地點 ${e.location}`, e.signup && `參加方式 ${e.signup}`, e.priceText && `公告寫的價格或優惠 ${e.priceText}`, e.notes].filter(Boolean).join("｜")}`);
    }
    if (parsed.data.otherText) lines.push(`- 公告：${parsed.data.otherText}`);
  }
  return lines.length ? lines.join("\n").slice(0, 3000) : null;
}
