// Disposable PostgreSQL only. Exercises the actual Prisma readers with one
// pooled connection; no real store, authentication, migration or notifications.
import {beforeAll,afterAll,it,expect,vi} from 'vitest';
import {execFileSync} from 'node:child_process';
import {PrismaClient} from '../../generated/course-client';
const connection=process.env.PLAN_GRID_MAKEUP_PG_URL;
const schema=`plan_grid_makeup_${Date.now()}`;
const clients=vi.hoisted(()=>({course:null as unknown}));
vi.mock('@/lib/course-db',()=>({get coursePrisma(){return clients.course;}}));
import {readCoursePhonePlanGrids} from '@/server/queries/course-phone-plan-grids';
import {readCourseProgressMakeups} from '@/server/services/course-progress-makeups';
let db:PrismaClient,admin:PrismaClient;
beforeAll(async()=>{
 if(!connection)return;
 const base=new URL(connection);
 if(!['127.0.0.1','localhost'].includes(base.hostname)||base.pathname!=='/postgres')throw Error('Only a disposable loopback PostgreSQL database is permitted');
 admin=new PrismaClient({datasourceUrl:connection});
 await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
 base.searchParams.set('schema',schema);base.searchParams.set('connection_limit','1');base.searchParams.set('pool_timeout','10');
 db=new PrismaClient({datasourceUrl:base.toString()});clients.course=db;
 const ddl=execFileSync('node_modules/.bin/prisma',['migrate','diff','--from-empty','--to-schema-datamodel','course-prisma/schema.prisma','--script'],{encoding:'utf8'});
 for(const statement of ddl.split(';').map(s=>s.trim()).filter(Boolean))await db.$executeRawUnsafe(statement);
 await db.$executeRawUnsafe('CREATE TABLE "AuditLog" (id text PRIMARY KEY,"storeId" text,"targetType" text,"targetId" text,action text,"afterJson" jsonb,"createdAt" timestamp DEFAULT now())');
 await db.courseRoom.create({data:{id:'room',storeId:'store',name:'合成教室'}});
 await db.courseTemplate.create({data:{id:'template',storeId:'store',name:'合成課程',durationMinutes:60,pointCost:1,capacity:1}});
 await db.coursePointPlan.create({data:{id:'plan',storeId:'store',name:'合成方案',unit:'SESSION',points:8,validDays:90}});
 for(const id of ['paid','coupon'])await db.coursePointCard.create({data:{id,storeId:'store',planId:'plan',nameSnapshot:id,unit:'SESSION',remaining:id==='paid'?7:1,requestKey:id==='paid'?'purchase:paid':'music-leave-makeup:source',members:{create:{customerId:'person'}}}});
 for(const [id,date] of [['original-session','2026-07-07T02:00Z'],['makeup-session','2026-07-14T02:00Z']])await db.courseSession.create({data:{id,storeId:'store',templateId:'template',roomId:'room',coachId:'synthetic-coach',nameSnapshot:'合成課程',startsAt:new Date(date),endsAt:new Date(new Date(date).getTime()+3600000),pointCost:1,capacity:1,requestKey:id,requestIndex:0,createdById:'synthetic-actor'}});
 for(const [id,cardId,sessionId,status,absenceKind] of [['source','paid','original-session','CANCELLED','STUDENT_LEAVE'],['child','coupon','makeup-session','RESERVED',null]] as const)await db.courseBooking.create({data:{id,storeId:'store',cardId:cardId!,sessionId:sessionId!,status:status!,absenceKind,customerId:'person',customerName:'合成學員',pointCost:1,operatorUserId:'synthetic-actor',operatorName:'合成操作人',requestKey:id!}});
 for(const [id,cardId,bookingId,kind,points] of [['grant','paid',null,'GRANT',8],['debit','paid','source','DEBIT',1],['coupon-grant','coupon',null,'GRANT',1]] as const)await db.coursePointEntry.create({data:{id,storeId:'store',cardId,bookingId,kind,points,actorUserId:'synthetic-actor',createdAt:new Date('2026-07-07T03:00Z')}});
},60000);
afterAll(async()=>{
 await db?.$disconnect();
 if(admin){await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);await admin.$disconnect();}
});
const grid=async()=> (await readCoursePhonePlanGrids('store','person',['paid'])).get('paid');
const financialSnapshot=async()=>({cards:await db.coursePointCard.findMany({orderBy:{id:'asc'},select:{id:true,remaining:true,closedAt:true}}),entries:await db.coursePointEntry.findMany({orderBy:{id:'asc'}}),purchases:await db.coursePurchase.count()});
async function occupyConnection(){
 const [{pid}]=await db.$queryRaw<Array<{pid:number}>>`SELECT pg_backend_pid() AS pid`;
 const done=db.$queryRaw`SELECT pg_sleep(2.5)::text`.then(()=>undefined);
 // Prove the blocker owns the sole connection before requesting a transaction;
 // merely constructing PrismaPromises lets the transaction win the pool race.
 const deadline=Date.now()+2000;let sleeping=false;
 while(!sleeping&&Date.now()<deadline){
  const rows=await admin.$queryRaw<Array<{wait_event:string|null}>>`SELECT wait_event FROM pg_stat_activity WHERE pid=${pid}`;
  sleeping=rows[0]?.wait_event==='PgSleep';
  if(!sleeping)await new Promise(resolve=>setTimeout(resolve,10));
 }
 expect(sleeping).toBe(true);
 return {done};
}
it.skipIf(!connection)('single-connection member read projects reserved, attended, cancelled, re-leave, rebooked and corrected states without financial writes',async()=>{
 const before=await financialSnapshot();
 expect(await grid()).toMatchObject({total:8,completed:[{date:'2026-07-07T02:00:00.000Z',usageKind:'LEAVE',makeup:{state:'SCHEDULED'}}]});
 await db.coursePointCard.update({where:{id:'coupon'},data:{closedAt:new Date('2026-07-10')}});
 expect(await grid()).toMatchObject({completed:[{makeup:{state:'SCHEDULED',records:[{status:'SCHEDULED'}]}}]});
 await db.courseBooking.update({where:{id:'child'},data:{status:'ATTENDED'}});
 expect(await grid()).toMatchObject({completed:[{makeup:{state:'COMPLETED'}}]});
 await db.coursePointCard.update({where:{id:'coupon'},data:{closedAt:null}});
 await db.courseBooking.update({where:{id:'child'},data:{status:'CANCELLED'}});
 expect((await grid())?.completed?.[0].makeup?.state).toBeUndefined();
 await db.courseBooking.update({where:{id:'child'},data:{absenceKind:'STUDENT_LEAVE'}});
 expect((await grid())?.completed?.[0].makeup?.state).toBeUndefined();
 await db.courseBooking.create({data:{id:'rebook',storeId:'store',sessionId:'makeup-session',cardId:'coupon',status:'ATTENDED',customerId:'person',customerName:'合成學員',pointCost:1,operatorUserId:'synthetic-actor',operatorName:'合成操作人',requestKey:'rebook'}});
 expect(await grid()).toMatchObject({completed:[{makeup:{state:'COMPLETED',records:[{status:'LEAVE'},{status:'COMPLETED'}]}}]});
 await db.courseBooking.update({where:{id:'rebook'},data:{status:'NO_SHOW'}});
 expect((await grid())?.completed?.[0].makeup?.state).toBeUndefined();
 expect(await financialSnapshot()).toEqual(before);
 // Current settlement changes, rather than coupon balance, determine whether
 // the original debit occupies a cell after an attendance correction.
 await db.coursePointEntry.create({data:{id:'return',storeId:'store',cardId:'paid',bookingId:'source',kind:'RELEASE:correction',points:1,actorUserId:'synthetic-actor',createdAt:new Date('2026-07-15')}});
 expect((await grid())?.completed).toEqual([]);
},20000);
it.skipIf(!connection)('exact source relation is required even when another reservation has the same person and date',async()=>{
 const result=await db.$transaction(tx=>readCourseProgressMakeups(tx,'other-store',[{id:'source',cardId:'paid',customerId:'person',status:'NO_SHOW',absenceKind:null}]),{isolationLevel:'RepeatableRead'});
 expect(result.size).toBe(0);
});
it.skipIf(!connection)('portal history and multiple learner grids queue on one connection without interactive-transaction P2028',async()=>{
 const before=await financialSnapshot();
 // Hold the real pool connection longer than Prisma's default interactive
 // transaction maxWait. This models concurrent history/member-record reads.
 const control=await occupyConnection();
 await expect(db.$transaction(tx=>tx.coursePointCard.count())).rejects.toMatchObject({code:'P2028'});
 await control.done;
 const occupied=await occupyConnection();
 const grids=Promise.all([grid(),grid(),grid()]);
 const [,results]=await Promise.all([occupied.done,grids]);
 for(const result of results)expect(result?.total).toBe(8);
 expect(await financialSnapshot()).toEqual(before);
},20000);
