"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { parseTaipeiDateTime, toLocalDateStr } from "@/lib/date-utils";
import { AppError, handleActionError } from "@/lib/errors";
import { requireStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { healthRecordFormData, healthRecordInputSchema } from "@/lib/health-record-input";
import { requireSteamfootStore } from "@/lib/industry-module-server";
import { calculateNativeBmi } from "@/lib/native-health-service";
import { checkPermission, requireWritablePermission } from "@/lib/permissions";
import { resolveWriteStoreId } from "@/lib/store";
import type { SaveCustomerHealthRecordState } from "./customer-health-record";

const scopeSchema = z.object({ storeId: z.string().min(1), customerId: z.string().min(1) });
const revisionSchema = z.object({ id: z.string().min(1), updatedAt: z.string().datetime() });

async function authorize(scope: unknown) {
  const { storeId, customerId } = scopeSchema.parse(scope);
  const user = await requireWritablePermission("customer.update");
  if (!["OWNER", "MANAGER", "PARTNER"].includes(user.role) ||
      user.storeId !== storeId || !await checkPermission(user.role, user.staffId, "customer.read")) {
    throw new AppError("FORBIDDEN", "僅有權限的本店店長或店主可管理量測");
  }
  if (await resolveWriteStoreId(user) !== storeId) {
    throw new AppError("CONFLICT", "門市已切換，請重新開啟顧客詳情");
  }
  await Promise.all([
    requireSteamfootStore(storeId),
    requireStoreFeature(storeId, FEATURES.CUSTOMER_MANAGEMENT),
    requireStoreFeature(storeId, FEATURES.AI_HEALTH_SUMMARY),
  ]);
  return { user, storeId, customerId };
}

async function mutate(
  scope: unknown,
  change:
    | { type: "save"; record: z.infer<typeof revisionSchema> | null; data: z.infer<typeof healthRecordInputSchema> }
    | { type: "delete"; record: z.infer<typeof revisionSchema> },
) {
  const { user, storeId, customerId } = await authorize(scope);
  await prisma.$transaction(async tx => {
    const customerWhere = {
      id: customerId, storeId, mergedIntoCustomerId: null,
      OR: [{ userId: null }, { user: { is: { status: { not: "SUSPENDED" as const } } } }],
    };
    const customer = await tx.customer.findFirst({ where: customerWhere, select: { height: true } });
    if (!customer) throw new AppError("NOT_FOUND", "找不到本店顧客");

    const recordWhere = (record: z.infer<typeof revisionSchema>) => ({
      id: record.id, storeId, customerId, updatedAt: new Date(record.updatedAt), customer: customerWhere,
    });
    let targetId: string;
    let action: "CREATE" | "UPDATE" | "DELETE";
    if (change.type === "delete") {
      const result = await tx.customerHealthRecord.deleteMany({ where: recordWhere(change.record) });
      if (!result.count) throw new AppError("CONFLICT", "量測紀錄已變更或刪除，請重新讀取後再操作");
      targetId = change.record.id;
      action = "DELETE";
    } else {
      const { requestId, measuredAt, ...metrics } = change.data;
      const data = {
        ...metrics,
        bmi: metrics.bmi ?? calculateNativeBmi(metrics.weight, customer.height),
        measuredAt: new Date(`${measuredAt}T00:00:00.000Z`),
      };
      if (change.record) {
        const result = await tx.customerHealthRecord.updateMany({ where: recordWhere(change.record), data });
        if (!result.count) throw new AppError("CONFLICT", "量測紀錄已變更或刪除，請重新讀取後再操作");
        targetId = change.record.id;
        action = "UPDATE";
      } else {
        const [created] = await tx.customerHealthRecord.createManyAndReturn({
          data: { ...data, storeId, customerId, source: "STEAMFOOT", sourceRecordId: `dashboard:${storeId}:${customerId}:${requestId}` },
          skipDuplicates: true,
          select: { id: true },
        });
        if (!created) return;
        targetId = created.id;
        action = "CREATE";
      }
    }
    await tx.auditLog.create({
      data: { actorUserId: user.id, storeId, targetType: "CustomerHealthRecord", targetId, action },
    });
  });
  revalidatePath(`/dashboard/customers/${customerId}/health`);
  revalidatePath("/dashboard/health");
}

export async function saveSteamCustomerHealth(
  scope: unknown, revision: unknown, form: FormData,
): Promise<SaveCustomerHealthRecordState & { saved?: true }> {
  try {
    const record = revision === null ? null : revisionSchema.parse(revision);
    const parsed = healthRecordInputSchema.safeParse(healthRecordFormData(form));
    if (!parsed.success) {
      return { error: "請檢查量測內容", fieldErrors: parsed.error.flatten().fieldErrors };
    }
    if (!parseTaipeiDateTime(parsed.data.measuredAt, "00:00") || parsed.data.measuredAt > toLocalDateStr()) {
      return { error: "請選擇今天或之前的有效量測日期" };
    }
    await mutate(scope, { type: "save", record, data: parsed.data });
    return { error: null, saved: true };
  } catch (error) {
    const result = handleActionError(error);
    return { error: result.success ? "量測紀錄無法儲存" : result.error };
  }
}

export async function deleteSteamCustomerHealth(scope: unknown, revision: unknown) {
  try {
    await mutate(scope, { type: "delete", record: revisionSchema.parse(revision) });
    return { success: true as const };
  } catch (error) {
    return handleActionError(error);
  }
}
