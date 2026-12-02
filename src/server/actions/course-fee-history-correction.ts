"use server";
import {settingsSaveUncertain} from "@/server/services/settings-save-error";
import {z} from "zod";
import {revalidatePath} from "next/cache";
import {courseFeeHistoryInput} from "@/lib/course-fee-history-correction";
import {AppError,handleActionError} from "@/lib/errors";
import {requireWritablePermission} from "@/lib/permissions";
import {coursePrisma} from "@/lib/course-db";
import {courseManager,courseTransaction} from "@/server/services/course-access";
import {requireMusicFinance} from "@/server/services/music-finance-access";
import {previewCourseFeeHistory,applyCourseFeeHistory} from "@/server/services/course-fee-history-correction";
async function authorize(input:unknown){
 const data=courseFeeHistoryInput.parse(input),actor=await courseManager("teacher.compensation.manage");
 if(actor.storeId!==data.expectedStoreId)throw new AppError("CONFLICT","目前門市已切換，請重新開啟更正");
 if(!["OWNER","ADMIN"].includes(actor.user.role))throw new AppError("FORBIDDEN","歷史拆帳更正限店主或總部操作");
 await requireMusicFinance(actor.user,actor.storeId,"teacher.compensation.manage",data.staffId);
 await requireMusicFinance(actor.user,actor.storeId,"teacher.settlement.read",data.staffId);
 await requireMusicFinance(actor.user,actor.storeId,"teacher.settlement.confirm");
 return {...actor,data};
}
export async function previewCourseFeeCorrection(input:unknown){try{
 const {data,storeId,user}=await authorize(input);
 const preview=await coursePrisma.$transaction(tx=>previewCourseFeeHistory(tx,{storeId,userId:user.id},data),{isolationLevel:"RepeatableRead",timeout:15000});
 return {success:true as const,preview};
}catch(error){const r=handleActionError(error);return {success:false as const,error:r.success?"無法完成核對":r.error};}}
export async function applyCourseFeeCorrection(input:unknown){try{
 const receipt=z.object({expectedFingerprint:z.string().regex(/^[a-f0-9]{64}$/),requestKey:z.string().uuid()}).parse(input);
 const {data,storeId,user}=await authorize(input);
 await requireWritablePermission("teacher.compensation.manage");await requireWritablePermission("teacher.settlement.confirm");
 const preview=await courseTransaction(storeId,tx=>applyCourseFeeHistory(tx,{storeId,userId:user.id},data,receipt.expectedFingerprint,receipt.requestKey));
 let syncWarning=false;try{revalidatePath("/dashboard","layout");}catch{syncWarning=true;}
 return {success:true as const,preview,syncWarning};
}catch(error){const r=handleActionError(error);return {success:false as const,error:r.success?"更正失敗":r.error,uncertain:settingsSaveUncertain(error)};}}
