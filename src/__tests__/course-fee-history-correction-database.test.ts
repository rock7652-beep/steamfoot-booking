import {PGlite} from "@electric-sql/pglite";
import {beforeAll,afterAll,beforeEach,it,expect,vi} from "vitest";
import type {Prisma} from "../../generated/course-client";
import type {CourseFeeHistoryInput} from "@/lib/course-fee-history-correction";
const refresh=vi.hoisted(()=>vi.fn());
vi.mock('@/server/services/course-financial-recalculation',()=>({refreshCourseSettlementMonths:refresh}));
vi.mock('@/server/services/course-teacher-fee',async()=>({
 capturedTeacherFee:(await import('@/server/services/course-captured-teacher-fee')).capturedTeacherFee,
 readTeacherFeeSeats:async()=>new Map([['class',[{id:'a',customerName:'甲',status:'ATTENDED',bookingKind:'CARD',sportsCharge:600,planId:'plan'},{id:'b',customerName:'乙',status:'ATTENDED',bookingKind:'CARD',sportsCharge:600,planId:'plan'}]]]),
}));
import {previewCourseFeeHistory,applyCourseFeeHistory} from '@/server/services/course-fee-history-correction';
let db:PGlite;
beforeAll(async()=>{db=new PGlite();await db.exec(`CREATE TABLE "Staff"(id text,"storeId" text);CREATE TABLE "CourseTemplate"(id text,"storeId" text);
 CREATE TABLE "CourseSession"(id text,"storeId" text,"startsAt" timestamptz,"endsAt" timestamptz,"cancelledAt" timestamptz,"teacherAttendance" text,"templateId" text);
 CREATE TABLE "CourseCompensationSnapshot"("sessionId" text,"storeId" text,"staffId" text,rule jsonb,revision int,"durationMinutes" int,"musicPricePerLesson" int,"musicTeacherFeeBase" int,"musicTrialMode" text);
 CREATE TABLE "CourseFeePayment"(id text,"storeId" text,"sessionId" text,amount int,"voidedAt" timestamptz);
 CREATE TABLE "AuditLog"(id text PRIMARY KEY,"actorUserId" text,"storeId" text,module text,"targetType" text,"targetId" text,action text,summary text,"beforeJson" jsonb,"afterJson" jsonb);`);},30000);
afterAll(()=>db.close());
const raw=async(parts:TemplateStringsArray,...values:unknown[])=>(await db.query(parts.reduce((q,s,i)=>q+s+(i<values.length?'$'+(i+1):''),''),values)).rows;
const tx={$queryRaw:raw,$executeRaw:raw} as unknown as Prisma.TransactionClient;
const actor={storeId:'store',userId:'owner'};
const input:CourseFeeHistoryInput={expectedStoreId:'store',staffId:'teacher',from:'2026-11-01',to:'2026-11-30',rule:{mode:'SHARE',value:60},reason:'輸入錯誤'};
beforeEach(async()=>{refresh.mockReset();await db.exec(`TRUNCATE "Staff","CourseTemplate","CourseSession","CourseCompensationSnapshot","CourseFeePayment","AuditLog";
 INSERT INTO "Staff" VALUES ('teacher','store');INSERT INTO "CourseTemplate" VALUES ('item','store');
 INSERT INTO "CourseSession" VALUES ('class','store','2026-11-17T10:00Z','2026-11-17T11:00Z',NULL,'SCHEDULED','item'),('old','store','2026-10-31T15:59:59Z','2026-10-31T16:00Z',NULL,'SCHEDULED','item'),('foreign','other','2026-11-17T10:00Z','2026-11-17T11:00Z',NULL,'SCHEDULED','item');
 INSERT INTO "CourseCompensationSnapshot" VALUES ('class','store','teacher','{"mode":"SHARE","value":50,"calculationVersion":3,"durationMinutes":60,"planRules":{"plan":{"mode":"SHARE","value":50}}}',1,60,NULL,NULL,NULL),('old','store','teacher','{"mode":"SHARE","value":50,"calculationVersion":3}',1,60,NULL,NULL,NULL),('foreign','other','teacher','{"mode":"SHARE","value":50,"calculationVersion":3}',1,60,NULL,NULL,NULL);
 INSERT INTO "CourseFeePayment" VALUES ('paid','store','class',650,NULL);`);});
it('previews the real fee calculation without any write, including already paid difference',async()=>{
 const p=await previewCourseFeeHistory(tx,actor,input);
 expect(p).toMatchObject({sessions:1,months:['2026-11'],before:600,after:720,difference:120,paid:650,balance:70});
 expect((await db.query('SELECT * FROM "AuditLog"')).rows).toEqual([]);expect(refresh).not.toHaveBeenCalled();
});
it('applies only the previewed class, preserves payments, and retries without a second revision',async()=>{
 const p=await previewCourseFeeHistory(tx,actor,input);
 await applyCourseFeeHistory(tx,actor,input,p.fingerprint,'request');
 await applyCourseFeeHistory(tx,actor,input,p.fingerprint,'request');
 const rows=(await db.query<{sessionId:string;rule:{value:number;historicalFeeCorrection?:boolean}}>('SELECT "sessionId",rule FROM "CourseCompensationSnapshot" ORDER BY "sessionId"')).rows;
 expect(rows.map(r=>[r.sessionId,r.rule.value])).toEqual([['class',60],['foreign',50],['old',50]]);
 expect(rows[0].rule.historicalFeeCorrection).toBe(true);expect(refresh).toHaveBeenCalledOnce();
 expect((await db.query('SELECT amount FROM "CourseFeePayment"')).rows).toEqual([{amount:650}]);
 expect((await db.query('SELECT * FROM "AuditLog"')).rows).toHaveLength(1);
});
it('rejects stale payment data rather than confirming an outdated preview',async()=>{
 const p=await previewCourseFeeHistory(tx,actor,input);await db.exec('UPDATE "CourseFeePayment" SET amount=700');
 await expect(applyCourseFeeHistory(tx,actor,input,p.fingerprint,'request')).rejects.toThrow('已有更新');
 expect((await db.query('SELECT * FROM "AuditLog"')).rows).toEqual([]);expect(refresh).not.toHaveBeenCalled();
});
it('rejects reusing an intent with a different correction',async()=>{
 const p=await previewCourseFeeHistory(tx,actor,input);await applyCourseFeeHistory(tx,actor,input,p.fingerprint,'request');
 await expect(applyCourseFeeHistory(tx,actor,{...input,reason:'不同原因'},p.fingerprint,'request')).rejects.toThrow('已使用');
});
it('rolls back the fee change if the monthly update fails',async()=>{
 const p=await previewCourseFeeHistory(tx,actor,input);refresh.mockRejectedValueOnce(Error('month conflict'));
 await db.exec('BEGIN');await expect(applyCourseFeeHistory(tx,actor,input,p.fingerprint,'request')).rejects.toThrow('month conflict');await db.exec('ROLLBACK');
 expect((await previewCourseFeeHistory(tx,actor,input)).before).toBe(600);expect((await db.query('SELECT * FROM "AuditLog"')).rows).toEqual([]);
});
it('does not disclose a different store or a foreign teaching item',async()=>{
 await expect(previewCourseFeeHistory(tx,{...actor,storeId:'other'},input)).rejects.toThrow('本店');
 await expect(previewCourseFeeHistory(tx,actor,{...input,templateId:'foreign-item'})).rejects.toThrow('本店');
});
