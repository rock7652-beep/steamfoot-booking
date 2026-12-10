"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireWritablePermission } from "@/lib/permissions";
import { resolveWriteStoreId } from "@/lib/store";
import { requireStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { AppError, handleActionError } from "@/lib/errors";
import { CARE_AUTOMATION_AUTO_KINDS, readCareAutomationMode } from "@/lib/care-automation";

const switchSchema = z.object({ storeId: z.string().min(1), on: z.boolean() });

/**
 * 提醒管理 → AI 自動關懷：店家唯一的開關（2026-12-10 使用者核准）。開啟＝系統自動挑選、撰寫並發送；
 * 關閉立即停止（發送前會再確認設定）。只改目前開放自動關懷的類型；值沒變時不寫入，避免更動觀察期與發送前核對。
 */
export async function saveCareAutomationSwitch(input: z.infer<typeof switchSchema>) {
  try {
    const user = await requireWritablePermission("business_hours.manage");
    const storeId = await resolveWriteStoreId(user);
    const data = switchSchema.parse(input);
    if (data.storeId !== storeId) throw new AppError("CONFLICT", "目前店家已切換，請重新整理後設定");
    // 與發送條件同一判斷（HQ 三態）：LINE 通知與顧客經營都開通才可設定。
    await requireStoreFeature(storeId, FEATURES.LINE_REMINDER);
    await requireStoreFeature(storeId, FEATURES.CUSTOMER_CARE);
    const store = await prisma.store.findUnique({ where: { id: storeId }, select: { industryModule: true } });
    if (store?.industryModule !== "STEAMFOOT") throw new AppError("FORBIDDEN", "AI 自動關懷目前只在蒸足門市試行");
    const mode = data.on ? "AUTO" : "OFF";
    const current = await prisma.careAutomationSetting.findMany({ where: { storeId, kind: { in: [...CARE_AUTOMATION_AUTO_KINDS] } }, select: { kind: true, mode: true } });
    const changed = CARE_AUTOMATION_AUTO_KINDS.filter(kind => readCareAutomationMode(current.find(row => row.kind === kind)?.mode) !== mode);
    if (changed.length) await prisma.$transaction(changed.map(kind => prisma.careAutomationSetting.upsert({
      where: { storeId_kind: { storeId, kind } },
      create: { storeId, kind, module: "STEAMFOOT", mode, updatedById: user.id },
      update: { mode, updatedById: user.id },
    })));
    revalidatePath("/dashboard/reminders");
    revalidatePath("/dashboard/growth");
    revalidatePath("/profile");
    // 以資料庫實際狀態回覆（不是請求值），畫面只顯示伺服器確認後的結果。
    const stored = await prisma.careAutomationSetting.findMany({ where: { storeId, kind: { in: [...CARE_AUTOMATION_AUTO_KINDS] } }, select: { mode: true } });
    return { success: true as const, on: stored.length > 0 && stored.every(row => readCareAutomationMode(row.mode) === "AUTO") };
  } catch (e) { return handleActionError(e); }
}
