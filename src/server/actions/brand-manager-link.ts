"use server";
import {requireStaffSession} from "@/lib/session";
import {manageLink,type LinkView} from "@/server/services/brand-manager-link";

export async function managerLinkAction(action:"status"|"start"|"confirm"|"remove", value=""):Promise<LinkView> {
  const user=await requireStaffSession();
  if (user.role==="ADMIN" || !user.staffId || !user.storeId || ("customerReviewStoreId" in user && user.customerReviewStoreId))
    return {state:"hidden"};
  if (!["status","start","confirm","remove"].includes(action) || typeof value!=="string" || value.length>32)
    return {state:"error"};
  try {
    return await manageLink(user.id,action,value.trim());
  } catch {
    return {state:"error",message:"連結未完成，請確認帳號是否已連結其他 LINE，再重試。"};
  }
}
