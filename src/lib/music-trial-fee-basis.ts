import {z} from 'zod';
export const musicTrialFeeBasis = z.enum(['TRIAL_PRICE','REGULAR_PRICE']);
export const musicTrialFeeSetting = z.object({basis:musicTrialFeeBasis});
export const musicTrialFeeSettingInput = musicTrialFeeSetting.extend({expectedStoreId:z.string().min(1),expectedBasis:musicTrialFeeBasis});
export const musicTrialFeeBasisLabels = {TRIAL_PRICE:'依體驗價',REGULAR_PRICE:'依單次課原價'} as const;
