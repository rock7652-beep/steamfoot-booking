import {expect,it,vi} from 'vitest';
import {captureTrialFeeBase} from '@/lib/trial-fee-basis';
import {serviceFee} from '@/lib/beauty/allocation';
import {beautyChargeDraft} from '@/lib/beauty/charge-editor';
import {resolveScheduleCharge} from '@/server/services/course-charge';
import type {Prisma} from '../../generated/course-client';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
it.each([40,60])('beauty respects %s%% for store default and individual overrides',value=>{
 const rule={mode:'PERCENT',value,base:'PAID'};
 const normal=captureTrialFeeBase('REGULAR_PRICE','INHERIT',800,900);
 const exception=captureTrialFeeBase('REGULAR_PRICE','TRIAL_PRICE',800,900);
 expect(serviceFee(rule,800,800,1,60,normal.base)).toBe(900*value/100);
 expect(serviceFee(rule,800,800,1,60,exception.base)).toBe(800*value/100);
 expect(serviceFee(rule,800,700,1,60,null)).toBe(700*value/100); // Historical PAID rule.
 expect(serviceFee({...rule,base:'LIST'},800,700,1,60,null)).toBe(800*value/100);
 // Subsequent changes and payment corrections do not change the captured original price.
 captureTrialFeeBase('TRIAL_PRICE','INHERIT',100,1000);
 expect(serviceFee(rule,800,500,1,60,normal.base)).toBe(900*value/100);
});
it('preserves zero, fixed and hourly compensation and rejects corrupt bases',()=>{
 const zero=captureTrialFeeBase('TRIAL_PRICE','INHERIT',0,900);
 expect(serviceFee({mode:'PERCENT',value:60,base:'LIST'},900,0,1,60,zero.base)).toBe(0);
 expect(serviceFee({mode:'FIXED',value:500},800,800,1,60,900)).toBe(500);
 expect(serviceFee({mode:'HOURLY',value:500},800,800,1,30,900)).toBe(250);
 expect(()=>captureTrialFeeBase('INVALID','INHERIT',800,900)).toThrow();
 expect(()=>serviceFee({mode:'PERCENT',value:60,base:'PAID'},800,800,1,60,-1)).toThrow();
});
it('stores exceptions only on beauty single charges',()=>{
 const single={expectedStoreId:'store',serviceId:'service',name:'單次',technicianIds:['tech'],price:900,kind:'single',sessions:1,trialPrice:800,trialMinutes:60};
 expect(beautyChargeDraft.parse({...single,trialFeeBasis:'REGULAR_PRICE'})).toHaveProperty('trialFeeBasis','REGULAR_PRICE');
 expect(beautyChargeDraft.parse(single)).not.toHaveProperty('trialFeeBasis');
 expect(beautyChargeDraft.safeParse({...single,trialFeeBasis:'INVALID'}).success).toBe(false);
 expect(beautyChargeDraft.safeParse({expectedStoreId:'store',serviceId:'service',name:'多次',technicianIds:['tech'],price:900,kind:'plan',sessions:4,validDays:90,allowShared:false,trialFeeBasis:'REGULAR_PRICE'}).success).toBe(false);
});
it('fitness captures the store default and a per-charge exception',async()=>{
 const settings={kind:'single',durationMinutes:50,trialPrice:800,trialDuration:null,providerScope:'QUALIFIED',providerIds:[]};
 const plan={id:'single',name:'舞蹈單次',price:900,storeCost:0,templateIds:['dance'],sportsMode:'ASSIGNED',sportsSubjectId:'dance',chargeSettings:settings};
 const tx={coursePointPlan:{findFirst:vi.fn().mockResolvedValue(plan)},courseTemplate:{findFirst:vi.fn().mockResolvedValue({id:'dance',musicSubjectId:'dance'}),findMany:vi.fn().mockResolvedValue([{id:'dance',musicSubjectId:'dance'}])},courseBookingRule:{findUnique:vi.fn().mockResolvedValue({musicTrialFeeBasis:'REGULAR_PRICE'})},$queryRaw:vi.fn().mockResolvedValueOnce([{id:'teacher',qualificationIds:['dance']}]).mockResolvedValueOnce([{id:'fitness-grant'}])};
 const input={chargePlanId:'single',templateId:'dance',coachId:'teacher',isTrial:true,open:false,defaultTrialPrice:800,durationMinutes:50,sports:true};
 expect((await resolveScheduleCharge(tx as unknown as Prisma.TransactionClient,'store',input))?.snapshot).toMatchObject({trialPrice:800,trialFeeBasis:'REGULAR_PRICE',trialFeeBase:900});
 tx.coursePointPlan.findFirst.mockResolvedValue({...plan,chargeSettings:{...settings,trialFeeBasis:'TRIAL_PRICE'} as typeof settings});
 tx.$queryRaw.mockResolvedValueOnce([{id:'teacher',qualificationIds:['dance']}]).mockResolvedValueOnce([{id:'fitness-grant'}]);
 expect((await resolveScheduleCharge(tx as unknown as Prisma.TransactionClient,'store',input))?.snapshot).toMatchObject({trialPrice:800,trialFeeBasis:'TRIAL_PRICE'});
 tx.coursePointPlan.findFirst.mockResolvedValue({...plan,chargeSettings:{...settings,kind:'plan',trialPrice:null} as unknown as typeof settings});
 tx.$queryRaw.mockResolvedValueOnce([{id:'teacher',qualificationIds:['dance']}]).mockResolvedValueOnce([{id:'fitness-grant'}]);
 await expect(resolveScheduleCharge(tx as unknown as Prisma.TransactionClient,'store',{...input,open:true})).rejects.toThrow('請選擇單次收費方式');
 tx.courseBookingRule.findUnique.mockResolvedValue({musicTrialFeeBasis:'REGULAR_PRICE'});
 await expect(resolveScheduleCharge(tx as unknown as Prisma.TransactionClient,'store',{...input,chargePlanId:undefined})).rejects.toThrow('請先選擇單次收費方式');
});
it('adds beauty defaults without recalculating historical appointments',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`CREATE TABLE "BeautySetting" ("storeId" text PRIMARY KEY); CREATE TABLE "BeautyService" (id text PRIMARY KEY); CREATE TABLE "BeautyAppointment" (id text PRIMARY KEY,fee int); INSERT INTO "BeautySetting" VALUES ('old'); INSERT INTO "BeautyService" VALUES ('single'); INSERT INTO "BeautyAppointment" VALUES ('historical',480);`);
  await db.exec(readFileSync('prisma/migrations/20261130230000_shared_trial_fee_basis/migration.sql','utf8'));
  expect((await db.query('SELECT * FROM "BeautyAppointment"')).rows).toEqual([{id:'historical',fee:480,trialFeeBase:null}]);
  expect((await db.query('SELECT "trialFeeBasis" FROM "BeautySetting"')).rows).toEqual([{trialFeeBasis:'TRIAL_PRICE'}]);
  await expect(db.exec(`UPDATE "BeautyService" SET "trialFeeBasis"='INVALID'`)).rejects.toThrow();
  await expect(db.exec(`UPDATE "BeautyAppointment" SET "trialFeeBase"=-1`)).rejects.toThrow();
 }finally{await db.close();}
},30000);
