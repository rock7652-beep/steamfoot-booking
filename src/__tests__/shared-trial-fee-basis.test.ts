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
});

it('updates only inherited trial snapshots from today while preserving historical months',async({onTestFinished})=>{
 // The only future fixture is 2027-01-01, so "today" must stay before it.
 vi.useFakeTimers({toFake:['Date'],now:new Date('2026-12-15T04:00:00Z')});
 onTestFinished(()=>{vi.useRealTimers();});
 const db=new PGlite();
 try{
  await db.exec(`
   CREATE TABLE "CourseSession" (id text primary key,"storeId" text,"startsAt" timestamptz,"cancelledAt" timestamptz,"isTrial" boolean,"chargeSnapshot" jsonb);
   CREATE TABLE "CourseBooking" ("storeId" text,"sessionId" text,"bookingKind" text,status text,"absenceKind" text);
   CREATE TABLE "CourseCompensationSnapshot" ("storeId" text,"sessionId" text,rule jsonb);
   CREATE TABLE "StaffAdjustmentMonth" ("storeId" text,month text,locked boolean);
   CREATE TABLE "CourseMonthlySettlement" ("storeId" text,month text);
   INSERT INTO "StaffAdjustmentMonth" VALUES ('store','2026-10',false),('store','2026-09',true);
   INSERT INTO "CourseCompensationSnapshot" VALUES ('store','hourly','{"mode":"HOUR"}');
   INSERT INTO "CourseMonthlySettlement" VALUES ('store','2026-08'),('store','2026-10');`);
  const snapshot={planId:'single',name:'體驗',isTrial:true,price:900,trialPrice:800,settings:{kind:'single',durationMinutes:60,trialPrice:800,trialDuration:null,providerIds:['coach']}};
  const fixtures=[
   {id:'open',date:'2026-11-15 05:00Z',snapshot,store:'store'},
   {id:'future',date:'2027-01-01 05:00Z',snapshot,store:'store'},
   {id:'reopened',date:'2026-09-30 16:00Z',snapshot,store:'store'},
   {id:'locked',date:'2026-09-30 15:59Z',snapshot,store:'store'},
   {id:'legacy-closed',date:'2026-08-01 05:00Z',snapshot,store:'store'},
   {id:'override',date:'2026-11-15 05:00Z',snapshot:{...snapshot,settings:{...snapshot.settings,trialFeeBasis:'TRIAL_PRICE'}},store:'store'},
   {id:'unknown',date:'2026-11-15 05:00Z',snapshot:null,store:'store'},
   {id:'hourly',date:'2026-11-15 05:00Z',snapshot:null,store:'store'},
   {id:'other-store',date:'2026-11-15 05:00Z',snapshot,store:'other'},
  ];
  for(const row of fixtures) await db.query('INSERT INTO "CourseSession" VALUES ($1,$2,$3,NULL,true,$4::jsonb)',[row.id,row.store,row.date,JSON.stringify(row.snapshot)]);
  const query=(parts:TemplateStringsArray,...args:unknown[])=>db.query(parts.reduce((sql,part,index)=>sql+(index?`$${index}`:'')+part,''),args);
  const tx={$queryRaw:async (...args:Parameters<typeof query>)=>(await query(...args)).rows,$executeRaw:async (...args:Parameters<typeof query>)=>(await query(...args)).affectedRows};
  const {recalculateCourseTrialFees}=await import('@/server/services/recalculate-course-trial-fees');
  expect(await recalculateCourseTrialFees(tx as unknown as Prisma.TransactionClient,'store','REGULAR_PRICE')).toMatchObject({updated:1,needsReview:0});
  expect(await recalculateCourseTrialFees(tx as unknown as Prisma.TransactionClient,'store','REGULAR_PRICE')).toMatchObject({updated:0,needsReview:0});
  const changed=()=>db.query('SELECT id,"chargeSnapshot" AS snapshot FROM "CourseSession" WHERE "chargeSnapshot" ? \'recalculatedTrialFeeBasis\' ORDER BY id');
  expect((await changed()).rows).toEqual(['future'].map(id=>({id,snapshot:{...snapshot,recalculatedTrialFeeBasis:'REGULAR_PRICE'}})));
  expect(await recalculateCourseTrialFees(tx as unknown as Prisma.TransactionClient,'store','TRIAL_PRICE')).toMatchObject({updated:1,needsReview:0});
  expect((await changed()).rows).toEqual(['future'].map(id=>({id,snapshot:{...snapshot,recalculatedTrialFeeBasis:'TRIAL_PRICE'}})));
 }finally{await db.close();}
});

it('recalculates period fees with the saved price without changing the legacy plan or receipt',async()=>{
 const {readTeacherFeeSeats,capturedTeacherFee}=await import('@/server/services/course-teacher-fee');
 const chargeSnapshot={planId:'single',name:'體驗',price:1500,trialPrice:1400,isTrial:true,settings:{kind:'single',durationMinutes:60,trialPrice:1400,trialDuration:null,providerIds:['coach']}};
 const row={id:'seat',sessionId:'course',bookingKind:'TRIAL',status:'ATTENDED',trialPrice:1400,trialReceipt:1400,cardId:null,customerId:null,planId:null,chargeSnapshot};
 const snapshot={rule:{mode:'SHARE',value:50,calculationVersion:3,planRules:{single:{mode:'SHARE',value:40}}}};
 const query=vi.fn();
 const tx={$queryRaw:query} as unknown as Prisma.TransactionClient;
 for(const [basis,expected] of [['REGULAR_PRICE',750],['TRIAL_PRICE',700]] as const){
  query.mockResolvedValueOnce([{...row,chargeSnapshot:{...chargeSnapshot,recalculatedTrialFeeBasis:basis}}]);
  const seats=(await readTeacherFeeSeats(tx,'store',['course'])).get('course')!;
  expect(seats[0]).toMatchObject({planId:undefined,trialReceipt:1400,trialFeeBase:expected*2});
  expect(capturedTeacherFee(snapshot,seats)).toMatchObject({amount:expected,issue:null});
 }
});
