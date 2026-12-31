import {describe,it,expect,vi,beforeAll,beforeEach,afterAll} from "vitest";
import {randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {PrismaClient} from "@prisma/client";
import {resolveBookingConcurrencyTestDatabaseUrl} from "./helpers/booking-concurrency-test-db";
vi.mock("server-only",()=>({}));
vi.mock("@/lib/audit-db-context",()=>({withoutAuditActor:(fn:()=>unknown)=>fn()}));
vi.mock("@/lib/db",()=>({get prisma(){return db;}}));
import {deliverOperationAudits,AUDIT_FAST_ATTEMPTS,AUDIT_MAX_ATTEMPTS} from "@/server/services/operation-audit-outbox";
import {collectOps,readOps,recordCalendarProof,reviewOpsIncident} from "@/server/services/ops-incident";
import {runResponse,withOpsHeartbeat} from "@/server/services/ops-heartbeat";
import {followsAnother,groupOps,incidentStatus} from "@/lib/ops-incident";

// Real incidents replayed with synthetic stores and contents only.
const url=resolveBookingConcurrencyTestDatabaseUrl(process.env);
const quota="You have reached your monthly limit.";
let db:PrismaClient;
describe.skipIf(!url)("ops incident lifecycle",()=>{
 const schema="ops_"+randomUUID().replaceAll("-","");
 // eslint-disable-next-line @typescript-eslint/no-explicit-any
 let client:any;
 const q=(sql:string,args:unknown[]=[])=>client.query(sql,args);
 const rows=async()=>(await readOps("ADMIN",null,false))!.rows;
 const find=async(source:string,code:string,scope="a")=>(await rows()).find(r=>r.source===source&&r.code===code&&r.scope===scope);
 const ai=(id:string,hours:number,outcome:string,diagnostics:object={},channel="LINE",store="a")=>q(
  `INSERT INTO "StoreAiTrialLog"(id,"storeId","actorUserId",channel,outcome,diagnostics,"createdAt") VALUES ($1,$2,'u',$3,$4,$5,now()-$6*interval '1 hour')`,[id,store,channel,outcome,diagnostics,hours]);
 const message=(id:string,hours:number,status:string,error:string|null=null,store="a",route="STORE")=>q(
  `INSERT INTO "MessageLog"(id,"customerId","storeId",channel,status,"errorMessage","lineRoute","createdAt","sentAt","renderedBody") VALUES ($1,'c',$2,'LINE',$3::text::"MessageLogStatus",$4,$5::text::"ReminderLineRoute",now()-$6*interval '1 hour',CASE WHEN $3::text='SENT' THEN now()-$6*interval '1 hour' END,'demo')`,[id,store,status,error,route,hours]);
 const cron=(id:string,job:string,hours:number,status:string,summary:object|null=null)=>q(
  `INSERT INTO "CronRunLog"(id,"jobName","startedAt",status,summary) VALUES ($1,$2,now()-$3*interval '1 hour',$4::text::"CronRunStatus",$5)`,[id,job,hours,status,summary&&JSON.stringify(summary)]);
 const blocked=(code:string)=>({failures:[{stage:"validation",code:"X"},{stage:"validation",code}]});

 beforeAll(async()=>{
  const {Client}=createRequire(import.meta.url)("pg");
  client=new Client({connectionString:url});
  await client.connect();
  await q(`CREATE SCHEMA "${schema}"`);await q(`SET search_path TO "${schema}"`);await q(`SET timezone='UTC'`);
  const ddl=execFileSync("node_modules/.bin/prisma",["migrate","diff","--from-empty","--to-schema-datamodel","prisma/schema.prisma","--script"],{encoding:"utf8",maxBuffer:8000000});
  await q(ddl.split(";").filter(s=>/CREATE (TABLE|TYPE|(?:UNIQUE )?INDEX)/.test(s)&&!s.includes("OpsIncidentSignal")).join(";"));
  for(const m of ["20261228170000_ops_incident_journal","20261229090000_ops_incident_proof"])
   await q(readFileSync(`prisma/migrations/${m}/migration.sql`,"utf8"));
  await q(`ALTER TABLE "Store" RENAME TO original_store; CREATE TABLE "Store"(id text primary key,slug text,name text,"industryModule" text);
   INSERT INTO "Store" VALUES ('a','demo-a','A','COURSE'),('b','demo-b','B','BEAUTY')`);
  const scoped=new URL(url!);scoped.searchParams.set("schema",schema);
  db=new PrismaClient({datasources:{db:{url:scoped.href}}});
 },90000);
 afterAll(async()=>{
  await db?.$disconnect();
  if(client){await q(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);await client.end();}
 });
 beforeEach(async()=>{
  vi.unstubAllEnvs();
  await q(`TRUNCATE "OpsIncidentSignal","CronRunLog","ErrorLog","MessageLog","ManagerNotificationLog","PlanActivationNotification","SessionBalanceNotification","TrialCareLog","StoreAiTrialLog","BrandAiReplyLog","OperationAuditOutbox","AuditLog" CASCADE`);
  await q(`UPDATE "Store" SET slug='demo-a' WHERE id='a'`);
 });

 it("replays the 31 seeded calendar errors once, even with concurrent collectors",async()=>{
  await q(`UPDATE "Store" SET slug='silverlily' WHERE id='a'`);
  await Promise.all([collectOps(),collectOps(),collectOps()]);
  expect(await find("OPS-1800","CALENDAR")).toMatchObject({count:31,cycle:1,verified:null,closed:null,cause:"CALENDAR"});
  const store=(id:string,scope:string|null)=>q(`INSERT INTO "ErrorLog"(id,category,message,"storeId",metadata) VALUES ($1,'UNKNOWN','x',$2,'{"incident":"TX_LOST","operation":"sports_sync"}')`,[id,scope]);
  await store("e1","a");await store("e2","b");
  await collectOps();
  expect((await find("OPS-1800","CALENDAR"))?.count).toBe(32);
  // Another sports store has its own incident; the first store's proof never settles it.
  expect(await find("固定課","CALENDAR","b")).toMatchObject({count:1,cause:"CALENDAR"});
  await q(`INSERT INTO "OpsIncidentSignal"(scope,source,code,ref,"at",ok,via) VALUES ('a','OPS-1800','CALENDAR','s1',now()+interval '1 hour',true,'path'),('a','OPS-1800','CALENDAR','s2',now()+interval '25 hours',true,'path')`);
  expect(await find("OPS-1800","CALENDAR")).toMatchObject({closed:expect.any(Date),how:"path"});
  expect((await find("固定課","CALENDAR","b"))?.closed).toBeNull();
 },30000);

 it("records calendar proof for any store, but a success only while its incident is open",async()=>{
  const proof=(ref:string,ok:boolean,store="b")=>recordCalendarProof(store,ref,ok);
  await proof("s0",true);
  expect(await rows()).toEqual([]);
  await proof("s1",false);
  expect(await find("固定課","CALENDAR","b")).toMatchObject({count:1,closed:null});
  await proof("s2",true);
  expect((await q(`SELECT ok,via FROM "OpsIncidentSignal" WHERE ref='s2'`)).rows).toEqual([{ok:true,via:"path"}]);
  expect(await find("固定課","CALENDAR","b")).toMatchObject({verified:expect.any(Date),closed:null});
  await proof("s3",true,"a");
  expect(await rows()).toHaveLength(1);
 });

 it("natural recovery needs two runs of the same job, one a day later, and recurrence opens a new cycle",async()=>{
  await cron("1","test",48,"FAILED");
  await cron("x1","other",40,"OK");await cron("x2","other",20,"OK");
  await collectOps();
  expect(await find("排程 · test","RUN","")).toMatchObject({verified:null,closed:null});
  await cron("2","test",40,"OK");await cron("3","test",30,"OK");await collectOps();
  expect(await find("排程 · test","RUN","")).toMatchObject({verified:expect.any(Date),closed:null});
  await cron("4","test",20,"OK");await collectOps();
  expect(await find("排程 · test","RUN","")).toMatchObject({closed:expect.any(Date),how:"path"});
  const n=async()=>(await q('SELECT count(*)::int n FROM "OpsIncidentSignal"')).rows[0].n;
  const before=await n();await cron("6","test",18,"OK");await collectOps();
  expect(await n()).toBe(before); // a closed incident stops growing the journal
  await q('DELETE FROM "CronRunLog"');
  await cron("5","test",1,"FAILED");await collectOps();
  const again=await find("排程 · test","RUN","");
  expect(again).toMatchObject({cycle:2,closed:null,verified:null,count:1,closures:[expect.any(Date)]});
  const stats=(await readOps("ADMIN",null,false))!.stats!;
  expect(stats.week).toMatchObject({auto:0,natural:1,recurred:1,rate:null,minutes:null});
 });

 it("reopens false closures made by unrelated successes and never closes them the same way again",async()=>{
  // Journal as the previous release left it: failure plus two unrelated successes without "via".
  await message("lost",70,"FAILED","temporary");
  await ai("claim",60,"ERROR",blocked("OPERATION_CLAIM"));
  await q(`INSERT INTO "OpsIncidentSignal"(scope,source,code,ref,"at",ok) SELECT 'a','LINE','FAILED','lost',"createdAt",false FROM "MessageLog" WHERE id='lost'`);
  await q(`INSERT INTO "OpsIncidentSignal"(scope,source,code,ref,"at",ok) VALUES
   ('a','LINE','FAILED','other1',now()-interval '40h',true),('a','LINE','FAILED','other2',now()-interval '20h',true),
   ('a','AI 客服 · LINE','ERROR','claim',now()-interval '60h',false),
   ('a','AI 客服 · LINE','ERROR','chat1',now()-interval '30h',true),('a','AI 客服 · LINE','ERROR','chat2',now()-interval '20h',true)`);
  await message("other1",40,"SENT");await message("other2",20,"SENT");
  await ai("chat1",30,"ANSWER",{delivered:true});await ai("chat2",20,"ANSWER",{delivered:true,failures:[{stage:"validation",code:"OPERATION_CLAIM"}]});
  await collectOps();
  expect(await find("LINE","FAILED")).toMatchObject({closed:null,verified:null,cycle:1,unsettled:1});
  const claim=await find("AI 客服 · LINE","OPERATION_CLAIM");
  expect(claim).toMatchObject({closed:null,verified:null,cause:"AI_CLAIM",repeats:1});
  expect(groupOps(claim!)).toBe("待處理");
  expect(await find("AI 客服 · LINE","ERROR")).toBeUndefined();
  // The original message itself being sent is the proof.
  await q(`UPDATE "MessageLog" SET status='SENT',"sentAt"=now() WHERE id='lost'`);await collectOps();
  expect(await find("LINE","FAILED")).toMatchObject({closed:expect.any(Date),how:"task"});
 });

 it("keeps an unapproved price open for HQ and an AI outage on natural recovery",async()=>{
  await ai("price",50,"ERROR",blocked("UNAPPROVED_PRICE"));await ai("down",50,"ERROR",{},"MSGR");
  await ai("p1",30,"ANSWER",{delivered:true});await ai("p2",20,"ANSWER",{delivered:true});
  await ai("m1",30,"ANSWER",{delivered:true},"MSGR");await ai("m2",20,"ANSWER",{delivered:false},"MSGR");
  await collectOps();
  expect(await find("AI 客服 · LINE","UNAPPROVED_PRICE")).toMatchObject({closed:null,cause:"AI_PRICE"});
  expect(await find("AI 客服 · Messenger","ERROR")).toMatchObject({verified:expect.any(Date),closed:null});
  await ai("m3",10,"ANSWER",{delivered:true},"MSGR");await collectOps();
  expect(await find("AI 客服 · Messenger","ERROR")).toMatchObject({closed:expect.any(Date),how:"path"});
 });

 it("groups one exhausted LINE quota across senders and never lets another store or channel settle it",async()=>{
  await message("m1",50,"FAILED",quota);
  await cron("r1","reminders",49,"PARTIAL",{reminders:{details:[{status:"FAILED",error:quota},{status:"SENT"}]},courseReminders:{failed:0}});
  await cron("r2","reminders",48,"PARTIAL",{reminders:{details:[{status:"FAILED",error:quota},{status:"FAILED",error:"500"}]}});
  await message("b1",30,"SENT",null,"b");await message("b2",10,"SENT",null,"b");
  await message("c1",30,"SENT",null,"a","CENTRAL");await message("c2",10,"SENT",null,"a","CENTRAL");
  await collectOps();
  expect(await find("LINE","LINE_QUOTA")).toMatchObject({count:1,closed:null,verified:null,cause:"LINE_QUOTA"});
  expect((await find("排程 · reminders","RUN",""))?.cause).toBe("RUN"); // the newest one had another failure too
  await q(`DELETE FROM "CronRunLog" WHERE id='r2'`);await q(`DELETE FROM "OpsIncidentSignal" WHERE ref='r2'`);
  const all=await rows();
  expect(followsAnother(all.find(r=>r.code==="RUN")!,all)).toBe(true);
  // The shared central account has its own incident and its own proof.
  await message("z1",40,"FAILED",quota,"a","CENTRAL");await collectOps();
  expect(await find("LINE","LINE_QUOTA","")).toMatchObject({closed:expect.any(Date),how:"path"});
  expect((await find("LINE","LINE_QUOTA"))?.closed).toBeNull();
  await message("a1",20,"SENT");await message("a2",10,"SENT");await collectOps();
  expect(await find("LINE","LINE_QUOTA")).toMatchObject({closed:expect.any(Date),how:"path"});
 });

 it("a reminder backup run settles exactly the main run it completed",async()=>{
  await cron("main1","reminders",30,"PARTIAL",{});await cron("main2","reminders",6,"FAILED",{});
  await cron("retry","reminders",5,"OK",{retryOf:"main2"});await collectOps();
  expect(await find("排程 · reminders","RUN","")).toMatchObject({closed:null,unsettled:1});
  await cron("retry1","reminders",4,"OK",{retryOf:"main1"});await collectOps();
  expect(await find("排程 · reminders","RUN","")).toMatchObject({closed:expect.any(Date),how:"task"});
 });

 it("repairs an interrupted audit write once and proves it against the written record",async()=>{
  await q(`INSERT INTO "OperationAuditOutbox"(id,payload,attempts,"nextAttemptAt") VALUES
   ('task','{"storeId":"a","actorUserId":"demo","action":"UPDATE","targetId":"t","targetType":"Booking","module":"STEAMFOOT"}',1,'2020-01-01')`);
  await collectOps();
  expect(await find("操作稽核","AUDIT")).toMatchObject({verified:null,closed:null});
  expect(await Promise.all([deliverOperationAudits(),deliverOperationAudits()])).toHaveLength(2);
  // Response lost after the write: the retry finds the same record instead of writing another.
  await q(`UPDATE "OperationAuditOutbox" SET "deliveredAt"=null,"nextAttemptAt"='2020-01-01'`);
  expect(await deliverOperationAudits()).toMatchObject({delivered:1});
  expect((await q('SELECT count(*)::int n FROM "AuditLog"')).rows[0].n).toBe(1);
  // A record under another store is not proof.
  await q(`UPDATE "AuditLog" SET "storeId"='b'`);await collectOps();
  expect((await find("操作稽核","AUDIT"))?.closed).toBeNull();
  await q(`UPDATE "AuditLog" SET "storeId"='a'`);await collectOps();
  expect(await find("操作稽核","AUDIT")).toMatchObject({closed:expect.any(Date),how:"task"});
  expect((await readOps("ADMIN",null,false))!.stats!.week).toMatchObject({auto:1,natural:0,rate:100});
 });

 it("stops automatic repair at its limits, breaks on an outage and honours the emergency stop",async()=>{
  const bad=(id:string,attempts:number)=>q(`INSERT INTO "OperationAuditOutbox"(id,payload,attempts,"nextAttemptAt") VALUES ($1,'{"storeId":"a"}',$2,'2020-01-01')`,[id,attempts]);
  await bad("limit",AUDIT_MAX_ATTEMPTS);await bad("slow",AUDIT_FAST_ATTEMPTS-1);
  vi.stubEnv("OPS_AUTO_REPAIR","off");
  expect(await deliverOperationAudits()).toMatchObject({stopped:true});
  vi.unstubAllEnvs();
  expect(await deliverOperationAudits()).toMatchObject({delivered:0,pending:1});
  const {rows:[slow]}=await q(`SELECT attempts,"nextAttemptAt">timezone('UTC',now())+interval '23 hours' AS daily FROM "OperationAuditOutbox" WHERE id='slow'`);
  expect(slow).toEqual({attempts:AUDIT_FAST_ATTEMPTS,daily:true});
  await collectOps();
  const incident=(await find("操作稽核","AUDIT"))!;
  expect(incident).toMatchObject({exhausted:true,auditRetry:"stopped"});
  expect(incidentStatus(incident)).toBe("重試已停止 · 待總部查核");
  await q(`UPDATE "OperationAuditOutbox" SET "deliveredAt"=timezone('UTC',now()) WHERE id='limit'`);
  await bad("not-in-this-incident",AUDIT_MAX_ATTEMPTS);
  const daily=(await find("操作稽核","AUDIT"))!;
  expect(daily).toMatchObject({closed:null,exhausted:false,auditRetry:"daily"});
  expect(incidentStatus(daily)).toBe("每日重試中 · 待總部查核");
  await q(`DELETE FROM "OperationAuditOutbox"`);
  for(let i=0;i<9;i++)await bad(`d${i}`,0);
  await deliverOperationAudits();
  expect((await q(`SELECT count(*)::int n FROM "OperationAuditOutbox" WHERE attempts=1`)).rows[0].n).toBe(5);
 });

 it("HQ review closes only what it saw, leaves an audit record and recurrence reopens",async()=>{
  const error=(id:string,hours:number)=>q(`INSERT INTO "ErrorLog"(id,category,message,"storeId",metadata,"createdAt") VALUES ($1,'UNKNOWN',$2,'b','{"release":"abc123"}',now()-$3*interval '1 hour')`,[id,"429 Too many requests rate limit exceeded private-secret",hours]);
  await error("e1",5);await collectOps();
  const seen=(await find("系統","UNKNOWN","b"))!;
  expect(seen).toMatchObject({cause:"RATE",release:"abc123"});
  expect(JSON.stringify(await rows())).not.toContain("private-secret");
  await error("e2",4);await collectOps();
  expect(await reviewOpsIncident(seen,"hq")).toBe(false);
  const latest=(await find("系統","UNKNOWN","b"))!;
  // Happened before the review but not collected yet: nobody has seen it.
  await error("unseen",3);
  expect((await Promise.all([reviewOpsIncident(latest,"hq"),reviewOpsIncident(latest,"hq")])).filter(Boolean)).toHaveLength(1);
  expect(await find("系統","UNKNOWN","b")).toMatchObject({closed:expect.any(Date),how:"review",count:2});
  expect((await q(`SELECT action,"actorUserId","storeId" FROM "AuditLog"`)).rows).toEqual([{action:"OPS_INCIDENT_REVIEWED",actorUserId:"hq",storeId:"b"}]);
  await collectOps();
  expect(await find("系統","UNKNOWN","b")).toMatchObject({cycle:1,closed:null,count:3,unsettled:1});
  expect(await reviewOpsIncident((await find("系統","UNKNOWN","b"))!,"hq")).toBe(true);
  await error("e3",-0.01);await collectOps();
  expect(await find("系統","UNKNOWN","b")).toMatchObject({cycle:2,closed:null,count:1});
 });

 it("one exhausted LINE quota opens one incident, and never hides a failure of the job itself",async()=>{
  vi.stubEnv("VERCEL_ENV","production");
  const job="daily-action-digest",limit={stage:"DELIVER",code:"LINE_QUOTA",count:1} as const,gate={stage:"READ",code:"PERMISSION",count:1} as const;
  const run=(sent:number,failures:Array<typeof limit|typeof gate>)=>withOpsHeartbeat(job,1440,async()=>runResponse({},{sent,skipped:4,failures:[...failures]}))(new Request("http://localhost"));
  const kept=async()=>(await q(`SELECT status,sent,skipped,failed,summary FROM "CronRunLog" WHERE "jobName"=$1 ORDER BY id`,[job])).rows;
  await message("m1",0,"FAILED",quota);
  await run(0,[limit]);await run(0,[limit]);await collectOps();await collectOps();
  expect(await kept()).toEqual([{status:"PARTIAL",sent:0,skipped:4,failed:1,summary:{failures:[limit]}}]);
  expect((await rows()).map(r=>[r.source,r.code,r.count])).toEqual([["LINE","LINE_QUOTA",1]]);
  // The job is running: a quota failure is not silence.
  expect(await find("排程 · "+job,"LATE","")).toBeUndefined();
  await run(1,[gate,limit]);await run(0,[limit]);await collectOps();
  expect(await kept()).toHaveLength(2);
  expect(await find("排程 · "+job,"RUN","")).toMatchObject({count:1,cause:"RUN_DEFECT",run:{status:"PARTIAL",sent:1,skipped:4,failures:[gate,limit]}});
  const all=await rows();
  expect(followsAnother(all.find(r=>r.code==="RUN")!,all)).toBe(false);
 });

 it("checks jobs that never started, without inventing a successful heartbeat",async()=>{
  await collectOps();
  expect(await find("排程 · trial-care","LATE","")).toBeUndefined();
  await q(`UPDATE "CronRunLog" SET "startedAt"=now()-interval '31 minutes' WHERE id='ops-monitor-start'`);
  await collectOps();await collectOps();
  expect(await find("排程 · trial-care","LATE","")).toMatchObject({count:1});
  expect(await find("排程 · audit-retention","LATE","")).toBeUndefined();
  expect((await readOps("ADMIN",null,false))!.heartbeat).toBeNull();
 });

 it("notices silent jobs, a silent collector and failing jobs",async()=>{
  vi.stubEnv("VERCEL_ENV","production");
  const call=(status:number,body:object={})=>withOpsHeartbeat("trial-care",5,async()=>Response.json(body,{status}))(new Request("http://localhost"));
  expect((await call(401)).status).toBe(401);
  expect((await q(`SELECT count(*)::int n FROM "CronRunLog"`)).rows[0].n).toBe(0);
  await call(200);await call(200);
  expect((await q(`SELECT count(*)::int n FROM "CronRunLog"`)).rows[0].n).toBe(1);
  await message("m",0,"FAILED","temporary");
  expect(await (await call(500,{failed:1})).json()).toEqual({failed:1});
  await expect(withOpsHeartbeat("trial-care",5,async()=>{throw Error("down");})(new Request("http://localhost"))).rejects.toThrow("down");
  await collectOps();
  // A message failure elsewhere never hides a failing job.
  expect(await find("排程 · trial-care","RUN","")).toMatchObject({count:1});
  // Still failing later in the same hour is a failure, not silence.
  await q(`UPDATE "CronRunLog" SET "startedAt"="startedAt"-interval '50 minutes'`);
  await collectOps();
  expect(await find("排程 · trial-care","LATE","")).toBeUndefined();
  await q(`UPDATE "CronRunLog" SET "finishedAt"="startedAt"`);
  await q(`UPDATE "CronRunLog" SET "startedAt"="startedAt"-interval '2 hours'`);
  await collectOps();await collectOps();
  expect(await find("排程 · trial-care","LATE","")).toMatchObject({count:1,cause:"LATE"});
  expect((await readOps("ADMIN",null,false))!.heartbeat).toBeNull();
  await cron("beat:operation-audit-retry","operation-audit-retry",0,"OK",{lateAfterMinutes:30});
  expect((await readOps("ADMIN",null,false))!.heartbeat).toBeInstanceOf(Date);
 });

 it("keeps the journal closed to browser roles",async()=>{
  const {rows:[r]}=await q(`SELECT relrowsecurity,(SELECT count(*)::int FROM pg_policies WHERE schemaname=$1 AND tablename='OpsIncidentSignal') AS policies,
   (SELECT 'security_invoker=true'=ANY(reloptions) FROM pg_class WHERE oid='"OpsIncidentHistory"'::regclass) AS invoker FROM pg_class WHERE oid='"OpsIncidentSignal"'::regclass`,[schema]);
  expect(r).toEqual({relrowsecurity:true,policies:0,invoker:true});
  await expect(q(`INSERT INTO "OpsIncidentSignal"(scope,source,code,ref,"at",ok,via) VALUES ('','x','x','x',now(),false,'task')`)).rejects.toThrow("via_check");
 });

 it("stays fast with a mass outage and a large journal",async()=>{
  await q(`INSERT INTO "OpsIncidentSignal"(scope,source,code,ref,"at",ok,via)
    SELECT 's'||(i%200),'LINE',CASE i%2 WHEN 0 THEN 'FAILED' ELSE 'LINE_QUOTA' END,'r'||i,timezone('UTC',now())-(i%40000)*interval '1 minute',i%5=0,CASE WHEN i%5=0 THEN 'path' END FROM generate_series(1,60000) i`);
  await q(`INSERT INTO "MessageLog"(id,"customerId","storeId",channel,status,"errorMessage","lineRoute","createdAt","renderedBody")
    SELECT 'big'||i,'c',CASE i%2 WHEN 0 THEN 'a' ELSE 'b' END,'LINE',CASE i%10 WHEN 0 THEN 'FAILED' ELSE 'SENT' END::"MessageLogStatus",CASE i%10 WHEN 0 THEN 'x' END,'STORE'::"ReminderLineRoute",timezone('UTC',now())-i*interval '5 second','demo' FROM generate_series(1,50000) i`);
  await q(`ANALYZE "OpsIncidentSignal"`);await q(`ANALYZE "MessageLog"`);
  let t=Date.now();await collectOps();const collect=Date.now()-t;
  t=Date.now();await collectOps();const repeat=Date.now()-t;
  t=Date.now();const n=(await rows()).length;const read=Date.now()-t;
  console.info("[ops performance]",{collect,repeat,read,incidents:n});
  expect(Math.max(collect,repeat)).toBeLessThan(15000);expect(read).toBeLessThan(8000);
 },60000);
});
