import {PGlite} from "@electric-sql/pglite";
import {beforeAll,afterAll,beforeEach,afterEach,it,expect,vi} from "vitest";
import type {Prisma} from "../../generated/course-client";
import {recalculateCoursePlanPrices} from "@/server/services/recalculate-course-plan-prices";
let db:PGlite;
beforeAll(async()=>{db=new PGlite();await db.exec(`CREATE TABLE "CourseSession"(id text,"storeId" text,"startsAt" timestamptz,"cancelledAt" timestamptz,"chargeSnapshot" jsonb);
 CREATE TABLE "CourseBooking"(id text,"storeId" text,"sessionId" text,status text);
 CREATE TABLE "AuditLog"(id text,"actorUserId" text,"storeId" text,module text,"targetType" text,"targetId" text,action text,"beforeJson" jsonb,"afterJson" jsonb);`);},30000);
afterAll(()=>db.close());afterEach(()=>vi.useRealTimers());
const raw=async(parts:TemplateStringsArray,...values:unknown[])=>(await db.query(parts.reduce((q,s,i)=>q+s+(i<values.length?'$'+(i+1):''),''),values)).rows;
const tx={$queryRaw:raw,$executeRaw:raw} as unknown as Prisma.TransactionClient;
const quote={planId:'plan',name:'單次',price:1200,trialPrice:800,isTrial:true,trialFeeBase:1200,settings:{kind:'single',durationMinutes:60,trialPrice:800,trialDuration:60,providerIds:['teacher']}};
beforeEach(async()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-03T10:00:00+08:00'));await db.exec('TRUNCATE "CourseSession","CourseBooking","AuditLog"');
for(const [id,store,date] of [['past','store','2026-12-02T15:59:59Z'],['today','store','2026-12-02T16:00:00Z'],['future','store','2026-12-05T00:00:00Z'],['agreed','store','2026-12-05T00:00:00Z'],['foreign','other','2026-12-05T00:00:00Z']])await db.query('INSERT INTO "CourseSession" VALUES ($1,$2,$3,NULL,$4)',[id,store,date,quote]);
await db.exec(`INSERT INTO "CourseBooking" VALUES ('reserved','store','agreed','RESERVED')`);});
it('updates only unbooked quotes from Taipei today, preserving agreed and historical prices',async()=>{
 await recalculateCoursePlanPrices(tx,{storeId:'store',userId:'owner'},'plan',600,700);
 const rows=(await db.query<{id:string;chargeSnapshot:{price:number}}>('SELECT id,"chargeSnapshot" FROM "CourseSession" ORDER BY id')).rows;
 expect(rows.map(r=>[r.id,r.chargeSnapshot.price])).toEqual([['agreed',1200],['foreign',1200],['future',1400],['past',1200],['today',1400]]);
 expect((await db.query('SELECT * FROM "AuditLog"')).rows).toHaveLength(2);
});
it('does not guess a custom class price or head count',async()=>{
 await db.query('UPDATE "CourseSession" SET "chargeSnapshot"=$1 WHERE id=$2',[{...quote,price:1300},'future']);
 await recalculateCoursePlanPrices(tx,{storeId:'store',userId:'owner'},'plan',600,700);
 expect((await db.query<{chargeSnapshot:{price:number}}>(`SELECT "chargeSnapshot" FROM "CourseSession" WHERE id='future'`)).rows[0].chargeSnapshot.price).toBe(1300);
});
