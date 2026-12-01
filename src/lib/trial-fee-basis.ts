import {z} from 'zod';
export const trialFeeBasis=z.enum(['TRIAL_PRICE','REGULAR_PRICE']);
export const trialFeeBasisOverride=z.enum(['INHERIT','TRIAL_PRICE','REGULAR_PRICE']);
export const trialFeeSetting=z.object({basis:trialFeeBasis});
export const trialFeeSettingResult=trialFeeSetting.extend({
 recalculation:z.object({updated:z.number().int().nonnegative(),needsReview:z.number().int().nonnegative()}).optional(),
});
export const trialFeeSettingInput=trialFeeSetting.extend({expectedStoreId:z.string().min(1),expectedBasis:trialFeeBasis});
export const trialFeeBasisLabels={TRIAL_PRICE:'依體驗價',REGULAR_PRICE:'依單次課原價'} as const;
/** Resolve once at booking time. Existing bookings retain their captured basis. */
export function captureTrialFeeBase(storeBasis:unknown,override:unknown,trialPrice:number,regularPrice:number){
 const selected=trialFeeBasisOverride.parse(override??'INHERIT');
 const basis=selected==='INHERIT'?trialFeeBasis.parse(storeBasis??'TRIAL_PRICE'):selected;
 const base=basis==='REGULAR_PRICE'?regularPrice:trialPrice;
 if(!Number.isSafeInteger(base)||base<0)throw Error('體驗拆帳金額待核對');
 return {basis,base};
}
