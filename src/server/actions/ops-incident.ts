"use server";
import {revalidatePath} from "next/cache";
import {z} from "zod";
import type {ActionResult} from "@/types";
import {AppError,handleActionError} from "@/lib/errors";
import {reviewable} from "@/lib/ops-incident";
import {requirePermission} from "@/lib/permissions";
import {requireAdminSession} from "@/lib/session";
import {readOps,reviewOpsIncident} from "@/server/services/ops-incident";

const input=z.object({scope:z.string().max(100),source:z.string().min(1).max(100),code:z.string().min(1).max(100),last:z.date()});
/** HQ only, never store view. Closes the incident on screen; it repeats no failed operation and sends nothing. */
export async function reviewOpsIncidentAction(value:z.input<typeof input>):Promise<ActionResult<null>>{
 try{
  const user=await requireAdminSession();
  // The HQ role authorizes the write; reading the audit evidence also requires its shared grant.
  await requirePermission("audit.read");
  const target=input.parse(value);
  const row=(await readOps(user.role,null,false))?.rows.find(r=>r.scope===target.scope&&r.source===target.source&&r.code===target.code);
  if(!row||!reviewable(row)||!await reviewOpsIncident(target,user.id))
   throw new AppError("CONFLICT","事件已更新，請重新整理後再確認");
  revalidatePath("/dashboard/system-status");
  return {success:true,data:null};
 }catch(e){return handleActionError(e);}
}
