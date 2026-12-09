import {expect,it} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {captureTeachingPlanFees} from '@/server/services/course-plan-compensation';
import {capturedTeacherFee} from '@/server/services/course-captured-teacher-fee';
import type {Prisma} from '../../generated/course-client';

it('preserves no-plan trial fees and captures the incoming teacher plan override',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`
   CREATE TABLE "CourseSession"(id text,"storeId" text,"templateId" text,"coachId" text,"requestKey" text);
   CREATE TABLE "CourseCompensationSnapshot"("sessionId" text,"storeId" text,rule jsonb);
   CREATE TABLE "CourseTemplate"(id text,"storeId" text,"musicSubjectId" text);
   CREATE TABLE "CoursePointPlan"(id text,"storeId" text,"templateIds" text[],"sportsSubjectId" text,"sportsSubjectIds" text[],"chargeSettings" jsonb);
   CREATE TABLE "CoursePointCard"("storeId" text,"planId" text,"templateIds" text[],"sportsSubjectId" text,"sportsSubjectIds" text[]);
   CREATE TABLE "CourseTeacherCompensationSetting"("storeId" text,"staffId" text,"subjectRules" jsonb,"defaultRatio" numeric);
   CREATE TABLE "CourseCompensation"("storeId" text,"staffId" text,"templateId" text,rules jsonb);
   INSERT INTO "CourseSession" VALUES('s','store','teaching-trial:piano','teacher-a','req');
   INSERT INTO "CourseTemplate" VALUES('teaching-trial:piano','store','piano'),('tuition','store','piano');
   INSERT INTO "CourseCompensationSnapshot" VALUES('s','store','{"mode":"SHARE","value":60,"calculationVersion":2}');
  `);
  const tx={$executeRaw:async(parts:TemplateStringsArray,...values:unknown[])=>{
   const query=parts.reduce((sql,part,i)=>sql+(i?'$'+i:'')+part,'');
   return (await db.query(query,values)).affectedRows??0;
  }} as unknown as Pick<Prisma.TransactionClient,'$executeRaw'>;
  const rule=async()=>((await db.query<{rule:unknown}>('SELECT rule FROM "CourseCompensationSnapshot"')).rows[0].rule);
  const trial={id:'b',customerName:'合成學員',status:'ATTENDED',bookingKind:'TRIAL',absenceKind:null,originalUnitPrice:800};
  await captureTeachingPlanFees(tx,'store',null,'req');
  expect(capturedTeacherFee({rule:await rule(),revision:1},[trial]).amount).toBe(480);
  await db.exec(`
   INSERT INTO "CoursePointPlan" VALUES('single','store',ARRAY['tuition'],null,ARRAY[]::text[],'{"providerScope":"QUALIFIED"}');
   INSERT INTO "CourseTeacherCompensationSetting" ("storeId","staffId","subjectRules") VALUES('store','teacher-a','{"plan:single":{"mode":"SHARE","value":60}}'),('store','teacher-b','{"plan:single":{"mode":"SHARE","value":40}}');
  `);
  await captureTeachingPlanFees(tx,'store',null,'req');
  expect(capturedTeacherFee({rule:await rule(),revision:1},[{...trial,planId:'single'}]).amount).toBe(480);
  // A reassignment trigger replaces the base snapshot before the caller recaptures plan rules.
  await db.exec(`UPDATE "CourseSession" SET "coachId"='teacher-b'; UPDATE "CourseCompensationSnapshot" SET rule='{"mode":"SHARE","value":50,"calculationVersion":2}';`);
  await captureTeachingPlanFees(tx,'store',['s'],'req');
  expect(capturedTeacherFee({rule:await rule(),revision:1},[{...trial,planId:'single'}]).amount).toBe(320);
  expect(await rule()).not.toHaveProperty('tuitionRules');
 } finally {await db.close();}
},20000);

it('uses plan-only capture for both new trial classes and teacher reassignment',()=>{
 const action=readFileSync('src/server/actions/course.ts','utf8');
 expect(action).toContain('captureTeachingPlanFees(tx,storeId,null,data.requestKey)');
 expect(action).toContain('captureTeachingPlanFees(tx,storeId,selectedIds,source.requestKey)');
});
