import {expect,it} from 'vitest';
import {capturedTeacherFee} from '@/server/services/course-captured-teacher-fee';
import {courseChargeSettings,courseChargeSnapshot} from '@/lib/course-charge-settings';
import type {TeacherFeeSeat} from '@/lib/teacher-fee-types';
const seat:TeacherFeeSeat={id:'trial',planId:'single',customerName:'體驗學員',bookingKind:'TRIAL',status:'ATTENDED',absenceKind:null,originalUnitPrice:900,trialReceipt:800};
it.each([40,60])('uses each teacher captured %s percent with the selected trial basis',percent=>{
 const captured={revision:1,rule:{mode:'SHARE',value:50,calculationVersion:2,planRules:{single:{mode:'SHARE',value:percent}}}};
 const regular=capturedTeacherFee(captured,[seat]);
 expect(regular.amount).toBe(900*percent/100);
 expect(regular.details[0]).toMatchObject({base:900,reason:`實收 $800｜拆帳 $900 × ${percent}%`});
 expect(capturedTeacherFee(captured,[{...seat,originalUnitPrice:800}]).amount).toBe(800*percent/100);
});
it('pays fixed compensation once per class and preserves free trial agreement',()=>{
 const captured={revision:1,musicTrialMode:'FREE',musicTeacherFeeBase:325,rule:{mode:'SHARE',value:60,calculationVersion:2}};
 expect(capturedTeacherFee(captured,[{...seat,trialFeeBase:900,trialReceipt:0}]).amount).toBe(540);
 expect(capturedTeacherFee(captured,[{...seat,trialFeeBase:0,trialReceipt:0}]).amount).toBe(0);
 expect(capturedTeacherFee(captured,[{...seat,trialFeeBase:undefined,trialReceipt:undefined}]).amount).toBe(195);
 expect(capturedTeacherFee({...captured,rule:{mode:'CLASS',value:500,calculationVersion:2}},[seat,{...seat,id:'two'}]).amount).toBe(500);
});
it('accepts old snapshots and freezes the independently selected new basis',()=>{
 const settings={kind:'single',durationMinutes:50,trialPrice:800,trialDuration:null,providerScope:'QUALIFIED',providerIds:[]};
 const old={planId:'single',name:'鋼琴單次',price:900,settings,trialPrice:800,isTrial:true};
 expect(courseChargeSnapshot.parse(old).trialFeeBasis).toBeUndefined();
 expect(courseChargeSnapshot.parse({...old,trialFeeBasis:'REGULAR_PRICE',trialFeeBase:900})).toMatchObject({price:900,trialPrice:800,trialFeeBase:900});
 expect(courseChargeSettings.safeParse({...settings,trialFeeBasis:'unexpected'}).success).toBe(false);
});

import {vi} from 'vitest';
import {resolveScheduleCharge} from '@/server/services/course-charge';
import type {Prisma} from '../../generated/course-client';
it('captures the store default and per-fee exception separately from the receipt',async()=>{
 const settings={kind:'single',durationMinutes:50,trialPrice:800,trialDuration:null,providerScope:'QUALIFIED',providerIds:[]};
 const plan={id:'single',name:'鋼琴單次',price:900,storeCost:0,templateIds:['piano'],sportsMode:'LEGACY',chargeSettings:settings};
 const tx={coursePointPlan:{findFirst:vi.fn().mockResolvedValue(plan)},courseTemplate:{findFirst:vi.fn().mockResolvedValue({id:'piano',musicSubjectId:'piano'}),findMany:vi.fn().mockResolvedValue([{id:'piano',musicSubjectId:'piano'}])},courseBookingRule:{findUnique:vi.fn().mockResolvedValue({musicTrialFeeBasis:'REGULAR_PRICE'})},$queryRaw:vi.fn().mockResolvedValueOnce([{id:'teacher',qualificationIds:['piano']}]).mockResolvedValueOnce([{id:'music-grant'}])};
 const input={chargePlanId:'single',templateId:'piano',coachId:'teacher',isTrial:true,open:false,defaultTrialPrice:800,durationMinutes:50};
 const quote=await resolveScheduleCharge(tx as unknown as Prisma.TransactionClient,'store',input);
 expect(quote?.snapshot).toMatchObject({trialPrice:800,trialFeeBasis:'REGULAR_PRICE',trialFeeBase:900});
 tx.coursePointPlan.findFirst.mockResolvedValue({...plan,chargeSettings:{...settings,trialFeeBasis:'TRIAL_PRICE'} as typeof settings});
 tx.$queryRaw.mockResolvedValueOnce([{id:'teacher',qualificationIds:['piano']}]).mockResolvedValueOnce([{id:'music-grant'}]);
 expect((await resolveScheduleCharge(tx as unknown as Prisma.TransactionClient,'store',input))?.snapshot).toMatchObject({trialPrice:800,trialFeeBasis:'TRIAL_PRICE'});
 expect(quote?.snapshot.trialFeeBase).toBe(900);
});

import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
it('migrates existing defaults and rejects invalid stored rules',async()=>{
 const db=new PGlite();
 try {
  await db.exec('CREATE TABLE "CourseBookingRule" ("storeId" text PRIMARY KEY); INSERT INTO "CourseBookingRule" VALUES (\'old\');');
  await db.exec(readFileSync('prisma/migrations/20261130210000_music_trial_fee_basis/migration.sql','utf8'));
  expect((await db.query('SELECT "musicTrialFeeBasis" FROM "CourseBookingRule"')).rows).toEqual([{musicTrialFeeBasis:'TRIAL_PRICE'}]);
  await db.exec('UPDATE "CourseBookingRule" SET "musicTrialFeeBasis"=\'REGULAR_PRICE\';');
  await expect(db.exec('UPDATE "CourseBookingRule" SET "musicTrialFeeBasis"=\'INVALID\';')).rejects.toThrow();
 } finally {await db.close();}
},30000);
