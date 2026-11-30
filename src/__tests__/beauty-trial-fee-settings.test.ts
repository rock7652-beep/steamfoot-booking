import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({manager:vi.fn(),transaction:vi.fn(),audit:vi.fn(),settings:vi.fn(),upsert:vi.fn()}));
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}));
vi.mock('@/server/beauty/access',()=>({beautyManager:m.manager,beautyTransaction:m.transaction,audit:m.audit,command:async(_tx:unknown,_a:unknown,_key:unknown,_payload:unknown,work:()=>unknown)=>work()}));
vi.mock('@/server/beauty/booking',()=>({settings:m.settings}));
import {saveBeautyTrialFeeBasis} from '@/server/actions/beauty-trial-fee-basis';
const input={expectedStoreId:'store',basis:'REGULAR_PRICE',expectedBasis:'TRIAL_PRICE',requestKey:'11111111-1111-4111-8111-111111111111'};
beforeEach(()=>{
 vi.resetAllMocks();m.manager.mockResolvedValue({storeId:'store',userId:'owner'});
 m.settings.mockResolvedValue({storeId:'store',trialFeeBasis:'TRIAL_PRICE',revision:2});
 m.transaction.mockImplementation((_a,work)=>work({beautySetting:{upsert:m.upsert}}));
});
it('requires staff management and returns a store-scoped settings receipt',async()=>{
 expect(await saveBeautyTrialFeeBasis(input)).toMatchObject({success:true,storeId:'store',data:{basis:'REGULAR_PRICE'}});
 expect(m.manager).toHaveBeenCalledWith('staff.manage',true);
 expect(m.upsert).toHaveBeenCalledWith(expect.objectContaining({where:{storeId:'store'},update:{trialFeeBasis:'REGULAR_PRICE',revision:{increment:1}}}));
 expect(m.audit).toHaveBeenCalledTimes(1);
});
it('rejects foreign stores and insufficient permission before any transaction',async()=>{
 expect(await saveBeautyTrialFeeBasis({...input,expectedStoreId:'foreign'})).toMatchObject({success:false});
 m.manager.mockRejectedValue(Error('denied'));
 expect(await saveBeautyTrialFeeBasis(input)).toMatchObject({success:false});
 expect(m.transaction).not.toHaveBeenCalled();
});
it('rejects stale settings and safely replays the selected current value',async()=>{
 expect(await saveBeautyTrialFeeBasis({...input,expectedBasis:'REGULAR_PRICE'})).toMatchObject({success:false});
 expect(m.upsert).not.toHaveBeenCalled();
 m.settings.mockResolvedValue({storeId:'store',trialFeeBasis:'REGULAR_PRICE',revision:3});
 expect(await saveBeautyTrialFeeBasis(input)).toMatchObject({success:true,data:{basis:'REGULAR_PRICE'}});
 expect(m.upsert).not.toHaveBeenCalled();
});
