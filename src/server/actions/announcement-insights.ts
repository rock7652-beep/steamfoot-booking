"use server";
import { after } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requirePermission, requireWritablePermission } from "@/lib/permissions";
import { getActiveStoreForRead, resolveWriteStoreId } from "@/lib/store";
import { AppError, handleActionError } from "@/lib/errors";
import { recordOperationAudit } from "@/server/services/operation-audit";
import { announcementInsightsEnabled, processDueAnnouncementInsights, type AnnouncementInsightContent } from "@/server/services/announcement-insights";

export type AnnouncementInsightView = {
  assetId: string; status: "PENDING" | "READY" | "NO_EVENT" | "FAILED"; excluded: boolean;
  content: AnnouncementInsightContent | null; recognizedAt: string | null; retrying: boolean;
};
export type AnnouncementInsightsResult =
  | { success: true; storeId: string; enabled: boolean; items: AnnouncementInsightView[] }
  | { success: false; error: string };

const MAX_ATTEMPTS = 3;
const id = z.string().uuid();

async function view(storeId: string): Promise<AnnouncementInsightsResult> {
  const [enabled, rows] = await Promise.all([
    announcementInsightsEnabled(storeId).catch(() => false),
    prisma.imageAnnouncementInsight.findMany({ where: { storeId },
      select: { assetId: true, status: true, excluded: true, content: true, recognizedAt: true, attempts: true } }),
  ]);
  return { success: true, storeId, enabled, items: rows.map((r) => ({
    assetId: r.assetId, status: r.status as AnnouncementInsightView["status"], excluded: r.excluded,
    content: (r.content as AnnouncementInsightContent | null) ?? null, recognizedAt: r.recognizedAt?.toISOString() ?? null,
    retrying: r.status === "PENDING" || (r.status === "FAILED" && r.attempts < MAX_ATTEMPTS),
  })) };
}

/** What the store AI read from this store's announcements (read-only for anyone who can view announcements). */
export async function readAnnouncementInsights(input: unknown): Promise<AnnouncementInsightsResult> {
  try {
    const { storeId } = z.object({ storeId: z.string().min(1).max(100) }).parse(input);
    const user = await requirePermission("business_hours.view");
    if (await getActiveStoreForRead(user) !== storeId) throw new AppError("CONFLICT", "門市已切換，請重新整理");
    return await view(storeId);
  } catch (error) { const r = handleActionError(error); return { success: false, error: r.success ? "讀取失敗" : r.error }; }
}

async function writable(storeId: string, assetId: string) {
  const user = await requireWritablePermission("business_hours.manage");
  if (await resolveWriteStoreId(user) !== storeId) throw new AppError("CONFLICT", "門市已切換，請重新整理");
  const asset = await prisma.imageAnnouncementAsset.findFirst({ where: { id: assetId, storeId }, select: { id: true } });
  if (!asset) throw new AppError("NOT_FOUND", "找不到這張圖片，請重新整理");
  return user;
}

/** Read this image again (e.g. after a misread). Runs in the background; the page shows progress. */
export async function reRecognizeAnnouncement(input: unknown): Promise<AnnouncementInsightsResult> {
  try {
    const { storeId, assetId } = z.object({ storeId: z.string().min(1).max(100), assetId: id }).parse(input);
    const user = await writable(storeId, assetId);
    if (!(await announcementInsightsEnabled(storeId))) throw new AppError("BUSINESS_RULE", "門市尚未啟用 AI 數位管家，不會辨識圖片");
    const current = await prisma.imageAnnouncementInsight.findUnique({ where: { assetId }, select: { status: true, updatedAt: true } });
    // A read already in progress (or just requested) is not started twice.
    if (!(current?.status === "PENDING" && Date.now() - current.updatedAt.getTime() < 60_000)) {
      await prisma.imageAnnouncementInsight.upsert({ where: { assetId },
        create: { assetId, storeId, status: "PENDING" },
        update: { status: "PENDING", attempts: 0, nextAttemptAt: new Date(), errorCode: null } });
      await recordOperationAudit({ actorUserId: user.id, storeId, module: "SHARED", targetType: "ImageAnnouncementInsight", targetId: assetId,
        action: "REQUEST_ANNOUNCEMENT_RECOGNITION", summary: "重新辨識圖片公告" }).catch(() => undefined);
      after(() => processDueAnnouncementInsights({ storeId, limit: 1 }).catch(() => undefined));
    }
    return await view(storeId);
  } catch (error) { const r = handleActionError(error); return { success: false, error: r.success ? "操作失敗" : r.error }; }
}

/** Stop (or resume) the AI using what it read from this image; the announcement itself is unchanged. */
export async function setAnnouncementCited(input: unknown): Promise<AnnouncementInsightsResult> {
  try {
    const { storeId, assetId, cited } = z.object({ storeId: z.string().min(1).max(100), assetId: id, cited: z.boolean() }).parse(input);
    const user = await writable(storeId, assetId);
    const changed = await prisma.imageAnnouncementInsight.updateMany({ where: { assetId, storeId }, data: { excluded: !cited, excludedById: cited ? null : user.id } });
    if (!changed.count) throw new AppError("NOT_FOUND", "這張圖片尚未辨識");
    await recordOperationAudit({ actorUserId: user.id, storeId, module: "SHARED", targetType: "ImageAnnouncementInsight", targetId: assetId,
      action: cited ? "RESUME_ANNOUNCEMENT_CITATION" : "STOP_ANNOUNCEMENT_CITATION", summary: cited ? "恢復 AI 引用圖片公告" : "停止 AI 引用圖片公告" }).catch(() => undefined);
    return await view(storeId);
  } catch (error) { const r = handleActionError(error); return { success: false, error: r.success ? "操作失敗" : r.error }; }
}
