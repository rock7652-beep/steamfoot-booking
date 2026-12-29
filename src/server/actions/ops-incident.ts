"use server";
import {z} from "zod";
import type {ActionResult} from "@/types";
import {AppError,handleActionError} from "@/lib/errors";
import {reviewable} from "@/lib/ops-incident";
import {requirePermission} from "@/lib/permissions";
import {requireAdminSession} from "@/lib/session";
import {reviewCandidate,reviewOpsIncident} from "@/server/services/ops-incident";

const input=z.object({scope:z.string().max(100),source:z.string().min(1).max(100),code:z.string().min(1).max(100),last:z.date()});
/** HQ only, never store view. Closes the incident on screen; it repeats no failed operation and sends nothing. */
export async function reviewOpsIncidentAction(value:z.input<typeof input>):Promise<ActionResult<null|{authMs:number;lookupMs:number;writeMs:number}>>{
 try{
  const measure=process.env.VERCEL_ENV==="preview"&&process.env.VERCEL_GIT_COMMIT_REF==="ui/ops-focus";
  const now=()=>measure?performance.now():0;
  const begin=now();
  const user=await requireAdminSession();
  // The HQ role authorizes the write; reading the audit evidence also requires its shared grant.
  await requirePermission("audit.read");
  const target=input.parse(value);
  const authorized=now();
  const row=await reviewCandidate(target);
  const found=now();
  if(!row||!reviewable(row)||!await reviewOpsIncident(target,user.id))
   throw new AppError("CONFLICT","事件已更新，請重新整理後再確認");
  return {success:true,data:measure?{
   authMs:Math.round(authorized-begin),lookupMs:Math.round(found-authorized),writeMs:Math.round(now()-found),
  }:null};
 }catch(e){return handleActionError(e);}
}
