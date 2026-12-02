"use server";
import { settingsStep, settingsSyncStep } from "@/server/services/settings-timing";
import { selfBookingReceipt } from "@/lib/course-self-booking-save";
import { z } from "zod";
import { enqueueOperationAudit } from "@/server/services/operation-audit-outbox";
import { courseSelfBookingEnabled } from "@/lib/course-self-booking";
import { revalidatePath } from "next/cache";
import { revalidateShopConfig, revalidateShopConfigInRoute } from "@/lib/revalidation";
import {
  courseManager,
  courseTransaction,
} from "@/server/services/course-access";
import { updateShopBankInfo } from "./shop";
import { AppError, handleActionError } from "@/lib/errors";
import { readCourseSettingsSection } from "@/server/services/course-settings-section-read";
import { settingsSaveUncertain } from "@/server/services/settings-save-error";
import { courseSettingsSectionReceipt, courseSettingsSectionRevision, courseSettingsSectionSchema } from "@/lib/course-settings-sections";
import { assertStoreSubscriptionWritable } from "@/lib/subscription-guard";

/** This setting writes only its own field and shares the course store mutation lock. */
export async function saveCourseSelfBookingSettings(input: unknown) {
  try {
    const { enabled, receipt } = z.object({ enabled: z.boolean(), receipt:selfBookingReceipt.optional() }).strict().parse(input);
    const { user, storeId } = await courseManager("business_hours.manage");
    if(receipt && receipt.expectedStoreId!==storeId)throw new AppError("CONFLICT","目前門市已切換，請重新開啟設定。");
    await assertStoreSubscriptionWritable(storeId);
    const saved = await courseTransaction(storeId, async tx => {
      const before = await tx.courseBookingRule.findUnique({ where: { storeId } });
      if (courseSelfBookingEnabled(before) === enabled) return { enabled, revision: before?.selfBookingRevision ?? 0 };
      if(receipt && (before?.selfBookingRevision??0)!==receipt.expectedRevision)throw new AppError("CONFLICT","設定已由其他人更新，請核對目前狀態後再編輯。");
      const updated = await tx.courseBookingRule.upsert({
        where: { storeId },
        create: { storeId, selfBookingEnabled: enabled, selfBookingRevision: 1 },
        update: { selfBookingEnabled: enabled, selfBookingRevision: { increment: 1 } },
        select: { selfBookingRevision: true },
      });
      await enqueueOperationAudit({
        actorUserId: user.id, actorNameSnapshot: user.name, storeId, module: "COURSE",
        targetType: "CourseBookingRule", targetId: storeId,
        action: enabled ? "ENABLE_STUDENT_SELF_BOOKING" : "DISABLE_STUDENT_SELF_BOOKING",
        summary: enabled ? "開啟學員自行預約" : "關閉學員自行預約，保留既有預約與候補順位",
        before: { selfBookingEnabled: courseSelfBookingEnabled(before) },
        after: { selfBookingEnabled: enabled },
      }, tx);
      return { enabled, revision: updated.selfBookingRevision };
    });
    let syncWarning=false;
    try{revalidatePath("/dashboard", "layout");revalidatePath("/book");}catch(error){if(!receipt)throw error;syncWarning=true;}
    if(receipt)return {success:true as const,storeId,data:saved,syncWarning};
    return { success: true as const, ...saved };
  } catch (error) {
    const result = handleActionError(error);
    return { success: false as const, error: result.success ? "儲存失敗，請重試" : result.error,uncertain:settingsSaveUncertain(error) };
  }
}

/** Each editor writes only its own fields: stale drafts cannot overwrite another section. */
export async function saveCourseSettingsSection(input: unknown) {
  try {
    const receipt=z.object({receipt:courseSettingsSectionReceipt.optional()}).parse(input).receipt;
    const d = courseSettingsSectionSchema.parse(input);
    const { storeId } = await settingsStep("authorization", () => courseManager(d.section === "payment" ? "plans.edit" : "business_hours.manage"));
    if(receipt&&receipt.expectedStoreId!==storeId)throw new AppError("CONFLICT","目前門市已切換，請重新開啟設定。");
    await settingsStep("subscription", () => assertStoreSubscriptionWritable(storeId));
    const saved=await settingsStep("transaction", () => courseTransaction(storeId, async tx => {
      if(receipt){const current=await readCourseSettingsSection(tx,storeId,d.section);if(courseSettingsSectionRevision(current)!==receipt.expectedRevision){if(courseSettingsSectionRevision(current)===courseSettingsSectionRevision(d))return current;throw new AppError("CONFLICT","設定已有更新，輸入已保留。請重新開啟後核對。");}}
      if (d.section === "personnel") {
        await tx.$executeRaw`INSERT INTO "ShopConfig" (id,"storeId","coursePersonnelLabel","updatedAt") VALUES (${crypto.randomUUID()},${storeId},${d.personnelLabel},NOW()) ON CONFLICT ("storeId") DO UPDATE SET "coursePersonnelLabel"=EXCLUDED."coursePersonnelLabel","updatedAt"=NOW()`;
      } else if (d.section === "booking") {
        const rules = { bookingLeadMinutes: d.bookingLeadMinutes, cancellationLeadMinutes: d.cancellationLeadMinutes };
        await tx.courseBookingRule.upsert({ where: { storeId }, create: { storeId, ...rules }, update: rules });
      } else if (d.section === "store") {
        await tx.$executeRaw`UPDATE "Store" SET name=${d.name}, "updatedAt"=NOW() WHERE id=${storeId}`;
        await tx.$executeRaw`INSERT INTO "ShopConfig" (id,"storeId","shopName",address,"shopPhone","mapUrl","lineOfficialUrl","updatedAt") VALUES (${crypto.randomUUID()},${storeId},${d.name},${d.address || null},${d.shopPhone || null},${d.mapUrl || null},${d.lineOfficialUrl || null},NOW()) ON CONFLICT ("storeId") DO UPDATE SET "shopName"=EXCLUDED."shopName",address=EXCLUDED.address,"shopPhone"=EXCLUDED."shopPhone","mapUrl"=EXCLUDED."mapUrl","lineOfficialUrl"=EXCLUDED."lineOfficialUrl","updatedAt"=NOW()`;
        if (d.lineOfficialId !== undefined) await tx.$executeRaw`UPDATE "ShopConfig" SET "lineOfficialId"=${d.lineOfficialId || null} WHERE "storeId"=${storeId}`;
      } else {
        await tx.$executeRaw`INSERT INTO "ShopConfig" (id,"storeId","bankName","bankCode","bankAccountNumber","updatedAt") VALUES (${crypto.randomUUID()},${storeId},${d.bankName || null},${d.bankCode || null},${d.bankAccountNumber || null},NOW()) ON CONFLICT ("storeId") DO UPDATE SET "bankName"=EXCLUDED."bankName","bankCode"=EXCLUDED."bankCode","bankAccountNumber"=EXCLUDED."bankAccountNumber","updatedAt"=NOW()`;
      }
      if(receipt)return readCourseSettingsSection(tx,storeId,d.section);
    }));
    let syncWarning=false;
    try {
    settingsSyncStep("cache", () => {
    if(receipt)revalidateShopConfigInRoute();else revalidateShopConfig();
    revalidatePath("/dashboard", "layout");
    revalidatePath("/book");
    });
    }catch(error){if(!receipt)throw error;syncWarning=true;}
    return { success: true as const,storeId,data:receipt?{values:saved!,revision:courseSettingsSectionRevision(saved)}:undefined,syncWarning };
  } catch (error) { return {...handleActionError(error),uncertain:settingsSaveUncertain(error)}; }
}
export async function saveCourseSettings(input: unknown) {
  try {
    const { storeId } = await courseManager("business_hours.manage");
    const d = z
      .object({
        name: z.string().trim().min(1).max(100),
        address: z.string().trim().max(300).default(""),
        mapUrl: z.union([z.string().url().refine((v) => v.startsWith("https://"), "請使用 HTTPS 網址"), z.literal("")]).default(""),
        lineOfficialUrl: z.union([z.string().url().refine((v) => v.startsWith("https://"), "請使用 HTTPS 網址"), z.literal("")]).default(""),
        bankName: z.string().trim().max(80).optional(),
        bankCode: z.string().trim().max(10).optional(),
        bankAccountNumber: z.string().trim().max(40).optional(),
        bookingLeadMinutes: z.number().int().min(0).max(43200),
        cancellationLeadMinutes: z.number().int().min(0).max(43200),
      })
      .refine(data => [data.bankName,data.bankCode,data.bankAccountNumber].every(v=>v===undefined) || [data.bankName,data.bankCode,data.bankAccountNumber].every(v=>v!==undefined), "銀行資訊需完整提交，避免清除未編輯欄位")
      .parse(input);
    const includesBank = d.bankName !== undefined || d.bankCode !== undefined || d.bankAccountNumber !== undefined;
    if (includesBank) await courseManager("plans.edit");
    await courseTransaction(storeId, async (tx) => {
      await tx.$executeRaw`UPDATE "Store" SET name = ${d.name}, "updatedAt" = NOW() WHERE id = ${storeId}`;
      await tx.$executeRaw`INSERT INTO "ShopConfig" (id, "storeId", "shopName", address, "mapUrl", "lineOfficialUrl", "updatedAt") VALUES (${`course-config:${storeId}`}, ${storeId}, ${d.name}, ${d.address || null}, ${d.mapUrl || null}, ${d.lineOfficialUrl || null}, NOW()) ON CONFLICT ("storeId") DO UPDATE SET "shopName" = EXCLUDED."shopName", address = EXCLUDED.address, "mapUrl" = EXCLUDED."mapUrl", "lineOfficialUrl" = EXCLUDED."lineOfficialUrl", "updatedAt" = NOW()`;
      if (includesBank) await tx.$executeRaw`UPDATE "ShopConfig" SET "bankName"=${d.bankName||null}, "bankCode"=${d.bankCode||null}, "bankAccountNumber"=${d.bankAccountNumber||null} WHERE "storeId"=${storeId}`;
      const rules = {
        bookingLeadMinutes: d.bookingLeadMinutes,
        cancellationLeadMinutes: d.cancellationLeadMinutes,
      };
      await tx.courseBookingRule.upsert({
        where: { storeId },
        create: { storeId, ...rules },
        update: rules,
      });
    });
    revalidateShopConfig();
    revalidatePath("/dashboard", "layout");
    revalidatePath("/book");
    return { success: true as const };
  } catch (e) {
    return handleActionError(e);
  }
}

/** Mature payment settings service with course membership/write-store checks. */
export async function saveCoursePaymentSettings(input: Parameters<typeof updateShopBankInfo>[0]) {
  try {
    await courseManager("plans.edit");
    const result = await updateShopBankInfo(input);
    if (result.success) revalidatePath("/dashboard/courses");
    return result;
  } catch (error) { return handleActionError(error); }
}

export async function saveMusicTrialFeeBasis(input:unknown) {
  try {
    const {musicTrialFeeSettingInput}=await import('@/lib/music-trial-fee-basis');
    const {recalculateCourseTrialFees}=await import('@/server/services/recalculate-course-trial-fees');
    const d=musicTrialFeeSettingInput.parse(input);
    const {storeId,user}=await courseManager('staff.manage');
    if(d.expectedStoreId!==storeId)throw new AppError('CONFLICT','目前門市已切換，請重新開啟設定');
    const {prisma}=await import('@/lib/db');
    const grant=await prisma.storeFeatureEntitlement.findFirst({where:{storeId,featureKey:{in:['business.music','business.fitness']},status:'ENABLED'},select:{id:true}});
    if(!grant)throw new AppError('FORBIDDEN','此設定僅適用已開通課程的門市');
    const {requireMusicFinance}=await import('@/server/services/music-finance-access');
    await requireMusicFinance(user,storeId,'teacher.settlement.confirm');
    await assertStoreSubscriptionWritable(storeId);
    const data=await courseTransaction(storeId,async tx=>{
      const current=await tx.courseBookingRule.findUnique({where:{storeId}});
      const before=current?.musicTrialFeeBasis??'TRIAL_PRICE';
      if(before!==d.expectedBasis && before!==d.basis)throw new AppError('CONFLICT','設定已有更新，請重新開啟後核對');
      if(before!==d.basis){
        await tx.courseBookingRule.upsert({where:{storeId},create:{storeId,musicTrialFeeBasis:d.basis},update:{musicTrialFeeBasis:d.basis}});
      }
      const recalculation=await recalculateCourseTrialFees(tx,storeId,d.basis);
      const {refreshCourseSettlementMonths}=await import("@/server/services/course-financial-recalculation");
      await refreshCourseSettlementMonths(tx,{storeId,userId:user.id},recalculation.months,"修改體驗拆帳基準後重算月結");
      if(before!==d.basis || recalculation.updated){
        await enqueueOperationAudit({actorUserId:user.id,actorNameSnapshot:user.name,storeId,module:'COURSE',targetType:'CourseBookingRule',targetId:storeId,action:'UPDATE',summary:'儲存體驗課拆帳基準並重算相關課次與月結',before:{basis:before},after:{basis:d.basis,recalculation}},tx);
      }
      return {basis:d.basis,recalculation};
    });
    let syncWarning=false;
    try{revalidatePath('/dashboard','layout');}catch{syncWarning=true;}
    return {success:true as const,storeId,data,syncWarning};
  }catch(error){return {...handleActionError(error),uncertain:settingsSaveUncertain(error)};}
}
