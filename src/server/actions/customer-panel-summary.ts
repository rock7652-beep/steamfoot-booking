"use server";
import { OperationTiming } from "@/lib/operation-timing";
import { prisma } from "@/lib/db";
import { checkPermission, requirePermission } from "@/lib/permissions";
import { getManagerCustomerWhere, getStoreFilter } from "@/lib/manager-visibility";
import { getActiveStoreForRead } from "@/lib/store";
import { resolveStoreViewContextFromCookie, storeIdForViewContext, userForViewContext } from "@/lib/store-view-context-server";
import { AppError, handleActionError } from "@/lib/errors";
import { hasStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { getLatestNativeHealthRecord, getNativeHealthSummary, listNativeHealthRecordsForStaff } from "@/lib/native-health-service";
import { getStoreIndustryModule } from "@/lib/industry-module-server";
import { isStoreSubscriptionWriteBlocked } from "@/lib/subscription-guard";
import { getNowTaipeiHHmm } from "@/lib/date-utils";
import { todayRange } from "@/lib/date-utils";
import { PENDING_STATUSES } from "@/lib/booking-constants";
import type { HealthRecord } from "@/lib/health-service";
import type { ActionResult } from "@/types";
import type { StaffHealthModule } from "./staff-customer-health";

/** Full local history only on the health tab; never an external HealthFlow request. */
export async function getCustomerHealthTracking(customerId:string, manage = false, module: StaffHealthModule = "steamfoot") {
  try {
    const user=await requirePermission("customer.read");
    if(typeof customerId!=="string"||!customerId.trim())throw new AppError("VALIDATION","請指定顧客");
    const context=await resolveStoreViewContextFromCookie(user);
    const storeId=storeIdForViewContext(await getActiveStoreForRead(user),context);
    const readUser=userForViewContext(user,context);
    if (module === "beauty" || module === "course") {
      const actor = module === "beauty"
        ? await (await import("@/server/beauty/access")).beautyManager("customer.read")
        : await (await import("@/server/services/course-access")).courseManagerRead("customer.read");
      if (actor.storeId !== storeId) throw new AppError("FORBIDDEN", "無權查看此門市的量測");
    } else if (module !== "steamfoot") {
      throw new AppError("VALIDATION", "無法辨識健康紀錄的營業模組");
    }
    const customerScope = module === "steamfoot"
      ? getStoreFilter(readUser, storeId)
      : getManagerCustomerWhere(readUser.role, readUser.staffId, storeId);
    const customer=await prisma.customer.findFirst({where:{id:customerId,...customerScope,mergedIntoCustomerId:null},select:{id:true,storeId:true,user:{select:{status:true}}}});
    if(!customer||customer.user?.status==="SUSPENDED")throw new AppError("NOT_FOUND","顧客不存在");
    const healthEnabled = module === "beauty"
      ? await (await import("@/server/beauty/health")).beautyHealthEnabled(customer.storeId)
      : await hasStoreFeature(customer.storeId, FEATURES.AI_HEALTH_SUMMARY);
    if (!healthEnabled) throw new AppError("FORBIDDEN", "此店尚未開放健康追蹤");
    const local = user.storeId === customer.storeId;
    const canDelete = local && ["OWNER", "MANAGER", "PARTNER"].includes(user.role);
    const canEdit = module === "steamfoot" ? canDelete : local || user.role === "ADMIN";
    const canManage = manage && !context?.isViewMode && canEdit &&
      await checkPermission(user.role, user.staffId, "customer.update") &&
      await getStoreIndustryModule(customer.storeId) === module &&
      !await isStoreSubscriptionWriteBlocked(customer.storeId);
    const [data, records] = await Promise.all([
      getNativeHealthSummary(customer.id, customer.storeId),
      canManage || module !== "steamfoot"
        ? listNativeHealthRecordsForStaff(customer.id, customer.storeId, canManage ? undefined : 100)
        : null,
    ]);
    const management = canManage && records ? { storeId: customer.storeId, records, canDelete } : null;
    return { success: true as const, data, management, readOnlyRecords: management ? undefined : records ?? undefined };
  }catch(error){return handleActionError(error);}
}

export type CustomerPanelSummary = { next: {date:Date; time:string} | null; pending: {id:string;walletId:string|null;label:string;amount:number;method:string}[]; canConfirm:boolean; healthEnabled:boolean; health:HealthRecord|null };
export async function getCustomerPanelSummary(customerId:string):Promise<ActionResult<CustomerPanelSummary>> {
  const timing = new OperationTiming("customer-drawer-summary-phases");
  try {
    const user=await requirePermission("customer.read", timing);
    const context=await timing.measure("viewContext", () => resolveStoreViewContextFromCookie(user));
    const storeId=storeIdForViewContext(await timing.measure("activeStore", () => getActiveStoreForRead(user)),context);
    const readUser=userForViewContext(user,context);
    const customer=await timing.measure("customerScope", () => prisma.customer.findFirst({where:{id:customerId,...getStoreFilter(readUser,storeId),mergedIntoCustomerId:null},select:{id:true,storeId:true,user:{select:{status:true}}}}));
    if(!customer || customer.user?.status === "SUSPENDED")throw new AppError("NOT_FOUND","顧客不存在");
    const [canReadBookings,canReadPayments,canConfirm,healthEnabled]=await timing.measure("grantsAndFeature", () => Promise.all([
      checkPermission(readUser.role,readUser.staffId,"booking.read"),checkPermission(readUser.role,readUser.staffId,"transaction.read"),
      checkPermission(readUser.role,readUser.staffId,"transaction.create"),hasStoreFeature(customer.storeId,FEATURES.AI_HEALTH_SUMMARY),
    ]));
    const where={customerId:customer.id,storeId:customer.storeId};
    const [next,pending,health]=await Promise.all([
      canReadBookings ? timing.measure("nextBooking", () => prisma.booking.findFirst({where:{...where,OR:[{bookingDate:{gt:todayRange().end}},{bookingDate:{gte:todayRange().start,lte:todayRange().end},slotTime:{gte:getNowTaipeiHHmm()}}],bookingStatus:{in:[...PENDING_STATUSES]}},orderBy:[{bookingDate:"asc"},{slotTime:"asc"}],select:{bookingDate:true,slotTime:true}})) : null,
      canReadPayments ? timing.measure("pendingPayments", () => prisma.transaction.findMany({where:{...where,paymentStatus:"PENDING",status:"SUCCESS"},orderBy:{createdAt:"desc"},select:{id:true,customerPlanWalletId:true,planNameSnapshot:true,amount:true,paymentMethod:true}})) : [],
      healthEnabled ? timing.measure("health", () => getLatestNativeHealthRecord(customer.id,customer.storeId)) : null,
    ]);
    return {success:true,data:{next:next ? {date:next.bookingDate,time:next.slotTime} : null,pending:pending.map(t=>({id:t.id,walletId:t.customerPlanWalletId,label:t.planNameSnapshot || "待收款",amount:Number(t.amount),method:t.paymentMethod})),canConfirm:!context?.isViewMode && canConfirm,healthEnabled,health}};
  }catch(error){return handleActionError(error);}finally{timing.finish();}
}
