import {describe,it,expect,vi} from "vitest";
import {randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {PrismaClient} from "@prisma/client";
import {resolveBookingConcurrencyTestDatabaseUrl} from "./helpers/booking-concurrency-test-db";
import {deliverOperationAudits} from "@/server/services/operation-audit-outbox";
vi.mock("@/lib/audit-db-context",()=>({withoutAuditActor:(fn:()=>unknown)=>fn()}));
import {collectOps,readOps} from "@/server/services/ops-incident";
vi.mock("server-only",()=>({}));
vi.mock("@/lib/db",()=>({get prisma(){return db;}}));
const url=resolveBookingConcurrencyTestDatabaseUrl(process.env);
let db:PrismaClient;
describe.skipIf(!url)("permanent incident journal",()=>{
 it("isolates scopes, deduplicates, retains history and reopens after verified recovery",async()=>{
  const schema="ops_"+randomUUID().replaceAll("-","");
  const scoped=new URL(url!);
  const {Client}=createRequire(import.meta.url)("pg");
  const client=new Client({connectionString:url});
  scoped.searchParams.set("schema",schema);
  db=new PrismaClient({datasources:{db:{url:scoped.href}}});
  await client.connect();
  try{
   await client.query(`CREATE SCHEMA "${schema}"; SET search_path TO "${schema}"`);
   const ddl=execFileSync("node_modules/.bin/prisma",["migrate","diff","--from-empty","--to-schema-datamodel","prisma/schema.prisma","--script"],{encoding:"utf8",maxBuffer:8000000});
   await client.query(ddl.split(";").filter(s=>/CREATE (TABLE|TYPE)/.test(s)&&!s.includes("OpsIncidentSignal")).join(";"));
   await client.query(readFileSync("prisma/migrations/20261228170000_ops_incident_journal/migration.sql","utf8"));
   await client.query(`
    ALTER TABLE "Store" RENAME TO original_store;
    CREATE TABLE "Store"(id text,slug text,name text,"industryModule" text);
    INSERT INTO "Store" VALUES ('a','silverlily','A','COURSE');
    INSERT INTO "CronRunLog"(id,"jobName","startedAt",status) VALUES ('1','test',now()-interval '48h','FAILED')`);
   await Promise.all([collectOps(),collectOps()]);
   const read=async()=> (await readOps("ADMIN",null,false))!.rows;
   expect(await read()).toHaveLength(2);
   expect((await read()).find(r=>r.source==="OPS-1800")?.count).toBe(31);
   const latest=async()=> (await read()).find(r=>r.code==="RUN");
   await client.query(`INSERT INTO "OpsIncidentSignal" VALUES ('b','排程 · test','RUN','2',now()-interval '40h',true),('b','排程 · test','RUN','3',now()-interval '20h',true)`);
   expect(await latest()).toMatchObject({cycle:1,verified:null,closed:null,count:1});
   async function run(id:number,hours:number,status="OK"){
    await client.query(`INSERT INTO "CronRunLog"(id,"jobName","startedAt",status) VALUES ($1,'test',now()-$2*interval '1 hour',$3)`,[id,hours,status]);
    await collectOps();
   }
   await run(2,40);
   expect(await latest()).toMatchObject({verified:expect.any(Date),closed:null});
   await run(3,30);
   expect((await latest())?.closed).toBeNull();
   await run(4,20);
   expect((await latest())?.closed).toBeInstanceOf(Date);
   await run(6,18);
   expect((await client.query(`SELECT count(*)::int n FROM "OpsIncidentSignal" WHERE scope='' AND code='RUN'`)).rows[0].n).toBe(4);
   await client.query('DELETE FROM "CronRunLog"');
   await run(5,1,"FAILED");
   expect(await latest()).toMatchObject({cycle:2,closed:null,verified:null,count:1,closures:[expect.any(Date)]});
   await client.query(`INSERT INTO "ErrorLog"(id,category,message,"storeId",metadata)
    VALUES ('same','UNKNOWN','test','a','{"incident":"TX_LOST","operation":"sports_sync"}'),
    ('other','UNKNOWN','test','b','{"incident":"TX_LOST","operation":"sports_sync"}'),
    ('unknown','UNKNOWN','test',null,'{"incident":"TX_LOST"}')`);
   await collectOps();
   expect((await read()).find(r=>r.source==="OPS-1800")?.count).toBe(32);
   expect((await read()).filter(r=>r.code==="TX_LOST").map(r=>r.scope).sort()).toEqual(["","b"]);
   await client.query(`INSERT INTO "ErrorLog"(id,category,message,"storeId")
    VALUES ('rate','UNKNOWN','429 Too many requests rate limit exceeded private-secret','c');
    INSERT INTO "OperationAuditOutbox"(id,payload,attempts,"nextAttemptAt") VALUES
    ('task','{"storeId":"a","actorUserId":"demo","action":"UPDATE","targetId":"target","targetType":"Booking","module":"STEAMFOOT"}',1,'2020-01-01')`);
   await collectOps();
   const status=async()=> (await read()).find(r=>r.code==="AUDIT");
   expect(await status()).toMatchObject({scope:"a",verified:null});
   expect((await read()).find(r=>r.scope==="c")?.hypothesis).toBe("RATE");
   expect(JSON.stringify(await read())).not.toContain("private-secret");
   expect(await deliverOperationAudits()).toMatchObject({delivered:1});
   expect(await deliverOperationAudits()).toMatchObject({delivered:0});
   await client.query(`UPDATE "AuditLog" SET "storeId"='b'`);
   await collectOps();
   expect((await status())?.verified).toBeNull();
   await client.query(`UPDATE "OperationAuditOutbox" SET "deliveredAt"=null`);
   expect(await deliverOperationAudits()).toEqual({delivered:0,pending:1});
   await client.query(`UPDATE "AuditLog" SET "storeId"='a'; UPDATE "OperationAuditOutbox" SET "nextAttemptAt"='2020-01-01'`);
   expect(await deliverOperationAudits()).toEqual({delivered:1,pending:0});
   expect((await client.query('SELECT count(*)::int n FROM "AuditLog"')).rows[0].n).toBe(1);
   await collectOps();
   expect(await status()).toMatchObject({verified:expect.any(Date),closed:null,count:1});
   await client.query(`INSERT INTO "PlanActivationNotification"(id,"storeId","customerId",status,"errorMessage",module,"sourceId","entitlementId",snapshot,body,"retryKey")
     VALUES ('quota','a','test','FAILED','429 monthly limit exceeded','MUSIC','demo','e','{}','demo','key');
     INSERT INTO "StoreAiTrialLog"(id,"storeId","actorUserId",channel,outcome,diagnostics)
     VALUES ('price','a','test','LINE','ERROR','{"failures":[{"code":"UNAPPROVED_PRICE"},{"code":"SECRET"}]}')`);
   await collectOps();
   expect((await read()).filter(r=>r.code==="LINE_QUOTA")).toHaveLength(1);
   expect((await read()).some(r=>r.source==="方案啟用")).toBe(false);
   expect((await read()).find(r=>r.source==="AI 客服 · LINE")?.findings).toEqual(["UNAPPROVED_PRICE"]);
  }finally{
   await db.$disconnect();
   await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
   await client.end();
  }
 },60000);
});
