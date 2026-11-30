'use server';
import {revalidatePath} from 'next/cache';
import {trialFeeSettingInput} from '@/lib/trial-fee-basis';
import {beautyManager,beautyTransaction,command,audit} from '@/server/beauty/access';
import {settings} from '@/server/beauty/booking';
import {AppError,handleActionError} from '@/lib/errors';
import {settingsSaveUncertain} from '@/server/services/settings-save-error';
import {z} from 'zod';
export async function saveBeautyTrialFeeBasis(raw:unknown){
 try {
  const d=trialFeeSettingInput.extend({requestKey:z.string().uuid()}).parse(raw);
  const a=await beautyManager('staff.manage',true);
  if(a.storeId!==d.expectedStoreId)throw new AppError('FORBIDDEN','店家已切換，請重新開啟設定');
  const data=await beautyTransaction(a,tx=>command(tx,a,d.requestKey,d,async()=>{
   const current=await settings(tx,a.storeId);
   if(current.trialFeeBasis===d.basis)return {basis:d.basis};
   if(current.trialFeeBasis!==d.expectedBasis)throw new AppError('CONFLICT','設定已有更新，請重新開啟後核對');
   await tx.beautySetting.upsert({where:{storeId:a.storeId},create:{...current,trialFeeBasis:d.basis,revision:1},update:{trialFeeBasis:d.basis,revision:{increment:1}}});
   await audit(tx,a,'TRIAL_FEE_BASIS',JSON.stringify({before:current.trialFeeBasis,basis:d.basis}));
   return {basis:d.basis};
  }));
  let syncWarning=false;try{revalidatePath('/dashboard/beauty');}catch{syncWarning=true;}
  return {success:true as const,storeId:a.storeId,data,syncWarning};
 }catch(error){return {...handleActionError(error),uncertain:settingsSaveUncertain(error)};}
}
