"use server";

import { getStoreIndustryModule } from "@/lib/industry-module-server";
import { FEATURES } from "@/lib/feature-flags";
import { migrateManagerRecipients } from "@/server/services/manager-notification-delivery";
import { managerPreferences, managerNotificationOptions, MANAGER_NOTIFICATION_OPTIONS } from "@/lib/manager-notification-preferences";
import { settingsStep } from "@/server/services/settings-timing";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AppError, handleActionError } from "@/lib/errors";
import { getLineConfigForStore } from "@/lib/line-config";
import { requirePermission } from "@/lib/permissions";
import { getActiveStoreForRead } from "@/lib/store";
import type { ActionResult } from "@/types";

const recipientSchema = z.object({
  displayName: z.string().trim().min(1, "請輸入通知人員姓名").max(30),
  roleLabel: z.enum(["店長", "店主", "合夥人", "值班主管"]),
});

async function requireStore(expectedStoreId?: string) {
  return (await requireStoreActor(expectedStoreId)).storeId;
}

/** The acting person's own identity in this store: their staff record here, or themselves as an HQ administrator. */
async function actorStaffId(storeId: string, user: { id?: string | null; role?: string | null; staffId?: string | null }) {
  const { actorReportIdentity } = await import("@/server/services/manager-report-identity");
  return actorReportIdentity(storeId, user);
}

async function requireStoreActor(expectedStoreId?: string) {
  const user = await settingsStep("authorization", () => requirePermission("business_hours.manage"));
  const storeId = await settingsStep("store_scope", () => getActiveStoreForRead(user));
  if (expectedStoreId && storeId !== expectedStoreId) throw new AppError("FORBIDDEN", "店家範圍已變更，請重新整理");
  if (!storeId) throw new AppError("FORBIDDEN", "請先切換至特定店舖");
  const industry = await getStoreIndustryModule(storeId);
  if (industry === "beauty") {
    const [{beautyManager},{requireStoreFeature}] = await Promise.all([import("@/server/beauty/access"),import("@/lib/feature-gate")]);
    const actor = await beautyManager("business_hours.manage", true);
    if (actor.storeId !== storeId) throw new AppError("FORBIDDEN", "店家範圍已變更，請重新整理");
    await requireStoreFeature(storeId,FEATURES.LINE_REMINDER);
  }
  if (industry === "course") {
    const [{courseManager},{requireStoreFeature}] = await Promise.all([
      import("@/server/services/course-access"), import("@/lib/feature-gate"),
    ]);
    const actor = await courseManager("business_hours.manage");
    if (actor.storeId !== storeId) throw new AppError("FORBIDDEN", "店家範圍已變更，請重新整理");
    await requireStoreFeature(storeId,FEATURES.LINE_REMINDER);
  }
  return { storeId, user };
}

export async function listStoreLineNotificationRecipients() {
  const storeId = await requireStore();
  await migrateManagerRecipients(storeId);
  const rows = await prisma.storeLineNotificationRecipient.findMany({
    where: { storeId },
    orderBy: [{ isActive: "desc" }, { createdAt: "asc" }],
    select: {
      id: true,
      displayName: true,
      roleLabel: true,
      isActive: true,
      sameDayBookingEnabled: true,
      preferences: true,
      legacyStaffId: true,
      staffId: true,
      linkedAt: true,
    },
  });
  // Binding codes are never listed: a code proves its issuer's back-office identity, so only the person who
  // generates it receives it (from the create / resume / confirm action) (Codex P1).
  // The confirmed back-office account's name (AI 數位店長日報 follows that account's permissions).
  const { resolveReportIdentity } = await import("@/server/services/manager-report-identity");
  const ids = [...new Set(rows.flatMap((row) => row.staffId ?? row.legacyStaffId ?? []))];
  const names = new Map(await Promise.all(ids.map(async (id) => [id, (await resolveReportIdentity(storeId, id))?.name ?? null] as const)));
  return rows.map(({ staffId, ...row }) => ({ ...row, staffName: names.get(staffId ?? row.legacyStaffId ?? "") ?? null }));
}

export async function createStoreLineNotificationRecipient(
  input: z.infer<typeof recipientSchema>,
): Promise<ActionResult<{ bindUrl: string }>> {
  try {
    const { storeId, user } = await requireStoreActor();
    const values = recipientSchema.parse(input);
    if (await getStoreIndustryModule(storeId) === "beauty") {
      const {beautyNotificationDeliveryBlocked} = await import("@/lib/beauty/notification-policy");
      if (beautyNotificationDeliveryBlocked()) throw new AppError("BUSINESS_RULE", "LINE 維持關閉，暫不建立綁定");
    }
    const basicId = getLineConfigForStore(storeId).expectedBasicId;
    if (!basicId) throw new AppError("BUSINESS_RULE", "此分店尚未完成 LINE 官方帳號設定");
    const bindingCode = randomBytes(5).toString("hex").toUpperCase();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await prisma.storeLineNotificationRecipient.create({
      // 「綁定我的 LINE」: the code belongs to the staff member who generated it, confirmed when it is sent from LINE.
      data: { storeId, ...values, bindingCode, bindingCodeExpiresAt: expiresAt, bindingStaffId: await actorStaffId(storeId, user) },
    });
    const command = `綁定通知 ${bindingCode}`;
    const bindUrl = `https://line.me/R/oaMessage/${encodeURIComponent(basicId)}/?${encodeURIComponent(command)}`;
    revalidatePath("/dashboard/reminders");
    revalidatePath("/dashboard/courses/reminders");
    revalidatePath("/dashboard/beauty/reminders");
    revalidatePath("/dashboard/beauty");
    return { success: true, data: { bindUrl } };
  } catch (error) {
    return handleActionError(error);
  }
}

/** Resume the same pending recipient; never turn an unverified identity on. */
export async function resumeStoreLineNotificationRecipient(id:string,expectedStoreId:string):Promise<ActionResult<{bindUrl:string}>>{
  try {
    z.string().min(1).max(100).parse(id);
    const {storeId,user}=await requireStoreActor(expectedStoreId);
    if(await getStoreIndustryModule(storeId)==="beauty"){
      const {beautyNotificationDeliveryBlocked}=await import("@/lib/beauty/notification-policy");
      if(beautyNotificationDeliveryBlocked())throw new AppError("BUSINESS_RULE","LINE 維持關閉，暫不建立綁定");
    }
    const basicId=getLineConfigForStore(storeId).expectedBasicId;
    if(!basicId)throw new AppError("BUSINESS_RULE","此分店尚未完成 LINE 官方帳號設定");
    const recipient=await prisma.storeLineNotificationRecipient.findFirst({where:{id,storeId}});
    if(!recipient)throw new AppError("NOT_FOUND","找不到本店通知人員");
    if(recipient.lineUserId||recipient.linkedAt)throw new AppError("CONFLICT","已完成綁定，請重新整理提醒管理");
    // The person continuing the binding now owns the code (it is their own LINE they open).
    const bindingStaffId=await actorStaffId(storeId,user);
    let bindingCode=recipient.bindingCode;
    // A new owner always gets a new code, so a link issued to someone else can never confirm this person (Codex P1).
    const fresh=!bindingCode||!recipient.bindingCodeExpiresAt||recipient.bindingCodeExpiresAt<=new Date()||recipient.bindingStaffId!==bindingStaffId;
    if(fresh)bindingCode=randomBytes(5).toString("hex").toUpperCase();
    const updated=await prisma.storeLineNotificationRecipient.updateMany({where:{id,storeId,lineUserId:null,linkedAt:null,bindingCode:recipient.bindingCode},
      data:{bindingStaffId,...(fresh?{bindingCode,bindingCodeExpiresAt:new Date(Date.now()+24*60*60*1000)}:{})}});
    if(updated.count!==1)throw new AppError("CONFLICT","綁定狀態已有更新，請重新整理後再試");
    return {success:true,data:{bindUrl:`https://line.me/R/oaMessage/${encodeURIComponent(basicId)}/?${encodeURIComponent(`綁定通知 ${bindingCode}`)}`}};
  }catch(error){return handleActionError(error);}
}

/**
 * AI 數位店長日報: confirm that an already bound LINE is the acting staff member's own. The staff member sends the
 * returned code from that same LINE; only then is the recipient linked to their back-office account (and its permissions).
 */
export async function confirmStoreLineNotificationRecipientStaff(id:string,expectedStoreId:string):Promise<ActionResult<{bindUrl:string}>>{
  try {
    z.string().min(1).max(100).parse(id);
    const {storeId,user}=await requireStoreActor(expectedStoreId);
    const bindingStaffId=await actorStaffId(storeId,user);
    if(!bindingStaffId)throw new AppError("FORBIDDEN","請以本人的後台帳號（本店人員或總部管理者）操作");
    const basicId=getLineConfigForStore(storeId).expectedBasicId;
    if(!basicId)throw new AppError("BUSINESS_RULE","此分店尚未完成 LINE 官方帳號設定");
    const recipient=await prisma.storeLineNotificationRecipient.findFirst({where:{id,storeId},select:{lineUserId:true}});
    if(!recipient)throw new AppError("NOT_FOUND","找不到本店通知人員");
    if(!recipient.lineUserId)throw new AppError("CONFLICT","尚未完成 LINE 綁定，請先點選「繼續綁定」");
    const bindingCode=randomBytes(5).toString("hex").toUpperCase();
    await prisma.storeLineNotificationRecipient.updateMany({where:{id,storeId,lineUserId:recipient.lineUserId},
      data:{bindingCode,bindingCodeExpiresAt:new Date(Date.now()+24*60*60*1000),bindingStaffId}});
    return {success:true,data:{bindUrl:`https://line.me/R/oaMessage/${encodeURIComponent(basicId)}/?${encodeURIComponent(`綁定通知 ${bindingCode}`)}`}};
  }catch(error){return handleActionError(error);}
}

export async function setStoreLineNotificationRecipientActive(
  id: string,
  isActive: boolean,
  expectedStoreId?: string,
): Promise<ActionResult> {
  try {
    const storeId = await requireStore(expectedStoreId);
    const recipient = await prisma.storeLineNotificationRecipient.findFirst({
      where: { id, storeId },
      select: { lineUserId: true },
    });
    if (!recipient) throw new AppError("NOT_FOUND", "找不到通知人員");
    if (isActive && !recipient.lineUserId) {
      throw new AppError("BUSINESS_RULE", "請先完成 LINE 綁定");
    }
    await prisma.storeLineNotificationRecipient.updateMany({
      where: { id, storeId },
      data: { isActive },
    });
    revalidatePath("/dashboard/reminders");
    revalidatePath("/dashboard/courses/reminders");
    revalidatePath("/dashboard/beauty/reminders");
    revalidatePath("/dashboard/beauty");
    return { success: true, data: undefined };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function removeStoreLineNotificationRecipient(id: string): Promise<ActionResult> {
  try {
    const storeId = await requireStore();
    await prisma.storeLineNotificationRecipient.deleteMany({ where: { id, storeId } });
    revalidatePath("/dashboard/reminders");
    revalidatePath("/dashboard/courses/reminders");
    revalidatePath("/dashboard/beauty/reminders");
    revalidatePath("/dashboard/beauty");
    return { success: true, data: undefined };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function setSameDayBookingReminder(
  id: string,
  enabled: boolean,
): Promise<ActionResult> {
  try {
    const storeId = await requireStore();
    const values = z.object({ id: z.string().min(1), enabled: z.boolean() }).parse({ id, enabled });
    const recipient = await prisma.storeLineNotificationRecipient.findFirst({
      where: { id: values.id, storeId },
      select: { lineUserId: true, isActive: true },
    });
    if (!recipient) throw new AppError("NOT_FOUND", "找不到通知人員");
    if (values.enabled && (!recipient.lineUserId || !recipient.isActive)) {
      throw new AppError("BUSINESS_RULE", "請先完成 LINE 綁定並啟用通知人員");
    }
    await prisma.storeLineNotificationRecipient.updateMany({
      where: { id: values.id, storeId },
      data: { sameDayBookingEnabled: values.enabled },
    });
    revalidatePath("/dashboard/reminders");
    revalidatePath("/dashboard/courses/reminders");
    revalidatePath("/dashboard/beauty/reminders");
    revalidatePath("/dashboard/beauty");
    return { success: true, data: undefined };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function setManagerNotificationPreference(id: string, key: string, enabled: boolean, expectedStoreId?: string): Promise<ActionResult> {
  try {
    const storeId = await requireStore(expectedStoreId);
    z.object({ id: z.string().min(1), key: z.enum(MANAGER_NOTIFICATION_OPTIONS.map(o => o.key) as [string, ...string[]]), enabled: z.boolean() }).parse({ id, key, enabled });
    if (enabled && await getStoreIndustryModule(storeId) === "course" && !managerNotificationOptions(true).some(option => option.key === key)) {
      throw new AppError("BUSINESS_RULE", "此通知尚未接入課程流程");
    }
    if (enabled && await getStoreIndustryModule(storeId) === "beauty" && !managerNotificationOptions(false,true).some(option => option.key === key)) {
      throw new AppError("BUSINESS_RULE", "此通知尚未接入美業流程");
    }
    await settingsStep("transaction", () => prisma.$transaction(async tx => {
      await settingsStep("db_lock", () => tx.$queryRaw`SELECT id FROM "StoreLineNotificationRecipient" WHERE id = ${id} AND "storeId" = ${storeId} FOR UPDATE`);
      const recipient = await tx.storeLineNotificationRecipient.findFirst({ where: { id, storeId } });
      if (!recipient) throw new AppError("NOT_FOUND", "找不到通知人員");
      if (enabled && (!recipient.isActive || !recipient.lineUserId)) throw new AppError("BUSINESS_RULE", "請先綁定 LINE 並開啟接收通知");
      // AI 數位店長日報: only where the store's AI is live, and only for a LINE confirmed as a staff member's own.
      if (enabled && key === "managerReport") {
        const { storeManagerReportEnabled } = await import("@/server/services/store-manager-report");
        if (!(await storeManagerReportEnabled(storeId).catch(() => false))) throw new AppError("BUSINESS_RULE", "本店尚未啟用 AI 數位管家，無法開啟 AI 數位店長日報");
        const { resolveReportIdentity } = await import("@/server/services/manager-report-identity");
        const identity = await resolveReportIdentity(storeId, recipient.staffId ?? recipient.legacyStaffId, tx as typeof prisma);
        if (!identity) throw new AppError("BUSINESS_RULE", "請先以本人的後台帳號確認此 LINE，才能接收 AI 數位店長日報");
      }
      const preferences = managerPreferences(recipient.preferences, recipient.sameDayBookingEnabled);
      await tx.storeLineNotificationRecipient.update({ where: { id }, data: {
        preferences: { ...preferences, [key]: enabled },
        ...(key === "sameDay" ? { sameDayBookingEnabled: enabled } : {}),
      } });
    }));
    revalidatePath("/dashboard/reminders");
    revalidatePath("/dashboard/courses/reminders");
    revalidatePath("/dashboard/beauty/reminders");
    revalidatePath("/dashboard/beauty");
    return { success: true, data: undefined };
  } catch (error) { return handleActionError(error); }
}
