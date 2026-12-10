"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireWritablePermission } from "@/lib/permissions";
import { resolveWriteStoreId } from "@/lib/store";
import { requireStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { AppError, handleActionError } from "@/lib/errors";
import { getManagerCustomerWhere } from "@/lib/manager-visibility";
import {
  CARE_AUTOMATION_KINDS,
  CARE_AUTOMATION_SELECTABLE_MODES,
  CARE_AUTOMATION_DAILY_STORE_CAP,
  validateCareAutomationBody,
} from "@/lib/care-automation";
import { dismissCareAutomation, sendConfirmedCareAutomation } from "@/server/services/care-automation";

const kind = z.enum(CARE_AUTOMATION_KINDS);
const settingSchema = z.object({
  storeId: z.string().min(1),
  kinds: z.array(z.object({ kind, mode: z.enum(["OFF", "CONFIRM", "AUTO"]), body: z.string().max(2000).nullable() })).min(1).max(CARE_AUTOMATION_KINDS.length),
});

/** 提醒管理 → 顧客通知 → 回店關懷。自動關懷本階段不開放，伺服器端一併拒絕。 */
export async function saveCareAutomationSettings(input: z.infer<typeof settingSchema>) {
  try {
    const user = await requireWritablePermission("business_hours.manage");
    const storeId = await resolveWriteStoreId(user);
    const data = settingSchema.parse(input);
    if (data.storeId !== storeId) throw new AppError("CONFLICT", "目前店家已切換，請重新整理後設定");
    await requireStoreFeature(storeId, FEATURES.LINE_REMINDER);
    const store = await prisma.store.findUnique({ where: { id: storeId }, select: { industryModule: true } });
    if (store?.industryModule !== "STEAMFOOT") throw new AppError("FORBIDDEN", "回店關懷目前只在蒸足門市試行");
    for (const row of data.kinds) {
      if (!CARE_AUTOMATION_SELECTABLE_MODES.includes(row.mode)) throw new AppError("FORBIDDEN", "自動關懷需完成試行驗收並經店長明確授權，目前尚未開放");
      if (row.body !== null) { const error = validateCareAutomationBody(row.body); if (error) throw new AppError("VALIDATION", error); }
    }
    await prisma.$transaction(data.kinds.map(row => prisma.careAutomationSetting.upsert({
      where: { storeId_kind: { storeId, kind: row.kind } },
      create: { storeId, kind: row.kind, module: "STEAMFOOT", mode: row.mode, body: row.body?.trim() || null, updatedById: user.id },
      update: { mode: row.mode, body: row.body?.trim() || null, updatedById: user.id },
    })));
    revalidatePath("/dashboard/reminders");
    revalidatePath("/dashboard/growth");
    return { success: true as const };
  } catch (e) { return handleActionError(e); }
}

const target = z.object({ customerId: z.string().min(1), kind, episodeKey: z.string().min(1).max(80) });
const sendSchema = z.object({ storeId: z.string().min(1), targets: z.array(target).min(1).max(CARE_AUTOMATION_DAILY_STORE_CAP) });

/** 顧客經營：店長確認後送出（單筆或整區）。每位顧客送出前都重新檢查。 */
export async function sendCareAutomationAction(input: z.infer<typeof sendSchema>) {
  try {
    const user = await requireWritablePermission("customer.update");
    const storeId = await resolveWriteStoreId(user);
    const data = sendSchema.parse(input);
    if (data.storeId !== storeId) throw new AppError("CONFLICT", "目前店家已切換，請重新整理後再送出");
    await requireStoreFeature(storeId, FEATURES.LINE_REMINDER);
    await requireStoreFeature(storeId, FEATURES.CUSTOMER_CARE);
    // 與記錄關懷相同的顧客可見範圍：只負責部分顧客的人員，不能送給範圍外的顧客。
    const visible = new Set((await prisma.customer.findMany({ where: { id: { in: data.targets.map(t => t.customerId) }, ...getManagerCustomerWhere(user.role, user.staffId, storeId) }, select: { id: true } })).map(c => c.id));
    if (data.targets.some(t => !visible.has(t.customerId))) throw new AppError("NOT_FOUND", "找不到本店顧客");
    const outcomes = await sendConfirmedCareAutomation({ storeId, actorUserId: user.id, targets: data.targets });
    revalidatePath("/dashboard/growth");
    return { success: true as const, data: { outcomes } };
  } catch (e) { return handleActionError(e); }
}

const dismissSchema = z.object({ storeId: z.string().min(1), target });
export async function dismissCareAutomationAction(input: z.infer<typeof dismissSchema>) {
  try {
    const user = await requireWritablePermission("customer.update");
    const storeId = await resolveWriteStoreId(user);
    const data = dismissSchema.parse(input);
    if (data.storeId !== storeId) throw new AppError("CONFLICT", "目前店家已切換，請重新整理");
    await requireStoreFeature(storeId, FEATURES.CUSTOMER_CARE);
    const customer = await prisma.customer.findFirst({ where: { id: data.target.customerId, ...getManagerCustomerWhere(user.role, user.staffId, storeId) }, select: { id: true } });
    if (!customer) throw new AppError("NOT_FOUND", "找不到本店顧客");
    await dismissCareAutomation({ storeId, actorUserId: user.id, target: data.target });
    revalidatePath("/dashboard/growth");
    return { success: true as const };
  } catch (e) { return handleActionError(e); }
}
