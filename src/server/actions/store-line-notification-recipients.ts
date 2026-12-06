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
      lineUserId: true,
      linkedAt: true,
    },
  });
  // Binding codes and LINE ids never leave the server.
  return Promise.all(rows.map(async ({ staffId, lineUserId, ...row }) => ({ ...row,
    ...(await reportGrantSummary(storeId, Boolean(lineUserId) && managerPreferences(row.preferences, row.sameDayBookingEnabled).managerReport ? staffId : null)) })));
}

export type ReportGrantSummary = { reportGrantedBy: string | null; reportIncludesRevenue: boolean };

/** AI 數位店長日報 follows the person who turned it on (staffId = 開啟者): whose permissions, and whether that includes revenue. */
async function reportGrantSummary(storeId: string, staffId: string | null): Promise<ReportGrantSummary> {
  if (!staffId) return { reportGrantedBy: null, reportIncludesRevenue: false };
  const [{ resolveReportIdentity }, { staffReportView }] = await Promise.all([
    import("@/server/services/manager-report-identity"), import("@/server/services/store-manager-report"),
  ]);
  // Display only: a lookup failure must never fail a save that has already committed.
  try {
    const grantor = await resolveReportIdentity(storeId, staffId);
    const view = grantor ? await staffReportView(storeId, { id: grantor.staffId, role: grantor.role }, grantor.check) : null;
    return { reportGrantedBy: grantor?.name ?? null, reportIncludesRevenue: Boolean(view?.revenue) };
  } catch {
    return { reportGrantedBy: null, reportIncludesRevenue: false };
  }
}

export async function createStoreLineNotificationRecipient(
  input: z.infer<typeof recipientSchema>,
): Promise<ActionResult<{ bindUrl: string }>> {
  try {
    const { storeId } = await requireStoreActor();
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
      data: { storeId, ...values, bindingCode, bindingCodeExpiresAt: expiresAt },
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
    const {storeId}=await requireStoreActor(expectedStoreId);
    if(await getStoreIndustryModule(storeId)==="beauty"){
      const {beautyNotificationDeliveryBlocked}=await import("@/lib/beauty/notification-policy");
      if(beautyNotificationDeliveryBlocked())throw new AppError("BUSINESS_RULE","LINE 維持關閉，暫不建立綁定");
    }
    const basicId=getLineConfigForStore(storeId).expectedBasicId;
    if(!basicId)throw new AppError("BUSINESS_RULE","此分店尚未完成 LINE 官方帳號設定");
    const recipient=await prisma.storeLineNotificationRecipient.findFirst({where:{id,storeId}});
    if(!recipient)throw new AppError("NOT_FOUND","找不到本店通知人員");
    if(recipient.lineUserId||recipient.linkedAt)throw new AppError("CONFLICT","已完成綁定，請重新整理提醒管理");
    let bindingCode=recipient.bindingCode;
    const fresh=!bindingCode||!recipient.bindingCodeExpiresAt||recipient.bindingCodeExpiresAt<=new Date();
    if(fresh){
      bindingCode=randomBytes(5).toString("hex").toUpperCase();
      const updated=await prisma.storeLineNotificationRecipient.updateMany({where:{id,storeId,lineUserId:null,linkedAt:null,bindingCode:recipient.bindingCode},
        data:{bindingCode,bindingCodeExpiresAt:new Date(Date.now()+24*60*60*1000)}});
      if(updated.count!==1)throw new AppError("CONFLICT","綁定狀態已有更新，請重新整理後再試");
    }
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

export async function setManagerNotificationPreference(id: string, key: string, enabled: boolean, expectedStoreId?: string): Promise<ActionResult<ReportGrantSummary | undefined>> {
  try {
    const { storeId, user } = await requireStoreActor(expectedStoreId);
    z.object({ id: z.string().min(1), key: z.enum(MANAGER_NOTIFICATION_OPTIONS.map(o => o.key) as [string, ...string[]]), enabled: z.boolean() }).parse({ id, key, enabled });
    const industry = enabled ? await getStoreIndustryModule(storeId) : null;
    if (industry === "course" && !managerNotificationOptions(true, false, true).some(option => option.key === key)) {
      throw new AppError("BUSINESS_RULE", "此通知尚未接入課程流程");
    }
    // 美業 offers human-support / customer-request notices only where the store has the store AI (their only source);
    // AI 數位店長日報 is checked below with every other module's (storeManagerReportEnabled).
    if (industry === "beauty" && !managerNotificationOptions(false, true, key === "managerReport", key === "support" && await (await import("@/lib/feature-gate")).hasStoreFeature(storeId, FEATURES.AI_BUTLER)).some(option => option.key === key)) {
      throw new AppError("BUSINESS_RULE", "此通知尚未接入美業流程");
    }
    // AI 數位店長日報 is authorised by the person who turns it on: its content follows that person's identity and
    // permissions, re-checked before every send. Only this switch sets or clears the authoriser (staffId); every other
    // preference leaves it untouched. The store and actor checks do not depend on the recipient row, so they run before
    // the transaction: the row lock is held only for its own read and write (a cold module load or slow lookup inside
    // it once exceeded the 5 s interactive-transaction limit).
    let reportGrant: { staffId: string | null } | Record<string, never> = {};
    if (key === "managerReport") {
      if (enabled) {
        const { storeManagerReportEnabled } = await import("@/server/services/store-manager-report");
        const [reportEnabled, staffId] = await Promise.all([
          settingsStep("feature", () => storeManagerReportEnabled(storeId).catch(() => false)),
          settingsStep("authorization", () => actorStaffId(storeId, user)),
        ]);
        if (!reportEnabled) throw new AppError("BUSINESS_RULE", "本店尚未啟用 AI 數位管家，無法開啟 AI 數位店長日報");
        if (!staffId) throw new AppError("FORBIDDEN", "請以本店後台帳號開啟 AI 數位店長日報");
        reportGrant = { staffId };
      } else reportGrant = { staffId: null };
    }
    await settingsStep("transaction", () => prisma.$transaction(async tx => {
      await settingsStep("db_lock", () => tx.$queryRaw`SELECT id FROM "StoreLineNotificationRecipient" WHERE id = ${id} AND "storeId" = ${storeId} FOR UPDATE`);
      const recipient = await tx.storeLineNotificationRecipient.findFirst({ where: { id, storeId },
        select: { isActive: true, lineUserId: true, preferences: true, sameDayBookingEnabled: true } });
      if (!recipient) throw new AppError("NOT_FOUND", "找不到通知人員");
      if (enabled && (!recipient.isActive || !recipient.lineUserId)) throw new AppError("BUSINESS_RULE", "請先綁定 LINE 並開啟接收通知");
      const preferences = managerPreferences(recipient.preferences, recipient.sameDayBookingEnabled);
      await tx.storeLineNotificationRecipient.update({ where: { id }, data: {
        preferences: { ...preferences, [key]: enabled },
        ...(key === "sameDay" ? { sameDayBookingEnabled: enabled } : {}),
        ...reportGrant,
      } });
    }));
    revalidatePath("/dashboard/reminders");
    revalidatePath("/dashboard/courses/reminders");
    revalidatePath("/dashboard/beauty/reminders");
    revalidatePath("/dashboard/beauty");
    return { success: true, data: key === "managerReport" ? await reportGrantSummary(storeId, "staffId" in reportGrant ? reportGrant.staffId : null) : undefined };
  } catch (error) { return handleActionError(error); }
}
