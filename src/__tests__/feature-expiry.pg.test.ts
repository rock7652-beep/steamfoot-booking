import {describe,it,expect,vi,beforeAll,beforeEach,afterAll} from "vitest";
import {randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {PrismaClient} from "@prisma/client";
import {resolveBookingConcurrencyTestDatabaseUrl} from "./helpers/booking-concurrency-test-db";
const send=vi.hoisted(()=>vi.fn());
vi.mock("server-only",()=>({}));
vi.mock("next/cache",()=>({unstable_cache:(fn:unknown)=>fn,revalidateTag:vi.fn(),revalidatePath:vi.fn()}));
vi.mock("@/lib/session",()=>({}));
vi.mock("@/lib/base-url",()=>({deriveBaseUrl:()=>"https://fixture.example.com"}));
vi.mock("@/lib/notification-email",()=>({sendNotificationEmail:send}));
vi.mock("@/lib/db",()=>({get prisma(){return db;}}));
import {runFeatureExpiry} from "@/server/services/feature-expiry";
import {collectOps,readOps,reviewOpsIncident} from "@/server/services/ops-incident";
import {groupOps,incidentStatus,opsTitle} from "@/lib/ops-incident";

// Synthetic stores and addresses only.
const url=resolveBookingConcurrencyTestDatabaseUrl(process.env);
let db:PrismaClient;
describe.skipIf(!url)("store feature expiry",()=>{
 const schema="expiry_"+randomUUID().replaceAll("-","");
 // eslint-disable-next-line @typescript-eslint/no-explicit-any
 let client:any;
 const q=(sql:string,args:unknown[]=[])=>client.query(sql,args);
 const tw=(text:string)=>new Date(text+"+08:00");
 const end=(day:string)=>new Date(Date.parse(day+"T23:59:59.999+08:00"));
 const grant=(id:string,storeId:string,featureKey:string,expiresAt:Date|null,status:"ENABLED"|"LOCKED"="ENABLED")=>
  db.storeFeatureEntitlement.create({data:{id,storeId,featureKey,expiresAt,status}});
 const incidents=async()=>(await readOps("ADMIN",null,false))!.rows;
 const subjects=()=>send.mock.calls.map(([mail])=>mail.subject as string);
 const age=()=>q(`UPDATE "CronRunLog" SET "finishedAt"="finishedAt"-interval '11 minutes'`);

 beforeAll(async()=>{
  const {Client}=createRequire(import.meta.url)("pg");
  client=new Client({connectionString:url});
  await client.connect();
  await q(`CREATE SCHEMA "${schema}"`);await q(`SET search_path TO "${schema}"`);await q(`SET timezone='UTC'`);
  const ddl=execFileSync("node_modules/.bin/prisma",["migrate","diff","--from-empty","--to-schema-datamodel","prisma/schema.prisma","--script"],{encoding:"utf8",maxBuffer:8000000});
  await q(ddl.split(";").filter(s=>/CREATE (TABLE|TYPE|(?:UNIQUE )?INDEX)/.test(s)&&!s.includes("OpsIncidentSignal")).join(";"));
  for(const m of ["20261228170000_ops_incident_journal","20261229090000_ops_incident_proof"])
   await q(readFileSync(`prisma/migrations/${m}/migration.sql`,"utf8"));
  // One connection, like production: a nested wait would time out here.
  const scoped=new URL(url!);scoped.searchParams.set("schema",schema);scoped.searchParams.set("connection_limit","1");
  db=new PrismaClient({datasources:{db:{url:scoped.href}}});
 },90000);
 afterAll(async()=>{
  await db?.$disconnect();
  if(client){await q(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);await client.end();}
 });
 beforeEach(async()=>{
  vi.clearAllMocks();send.mockResolvedValue("sent");
  await q(`TRUNCATE "Store","User","StoreFeatureEntitlement","OpsIncidentSignal","CronRunLog","AuditLog" CASCADE`);
  await db.store.createMany({data:[
   {id:"basic",name:"合成店",slug:"basic",plan:"BASIC"},{id:"full",name:"全包店",slug:"full",plan:"ALLIANCE"},
   {id:"demo",name:"展示店",slug:"demo",plan:"BASIC",isDemo:true},{id:"gone",name:"封存店",slug:"gone",plan:"BASIC",archivedAt:new Date()}]});
  await db.user.createMany({data:[
   {id:"hq",name:"HQ",email:"HQ@example.com",role:"ADMIN",status:"ACTIVE"},
   {id:"old",name:"Old",email:"old@example.com",role:"ADMIN",status:"SUSPENDED"},
   {id:"owner",name:"Owner",email:"owner@example.com",role:"OWNER",status:"ACTIVE"}]});
 });

 it("tells HQ once at 14, 3 and 0 days, in Taiwan time, and nobody else",async()=>{
  await grant("g","basic","ai_butler",end("2027-02-28"));
  for(const t of ["2027-02-13T12:00","2027-02-14T08:59","2027-02-14T09:00","2027-02-14T09:05","2027-02-20T09:00","2027-02-25T09:00","2027-02-27T10:00","2027-02-28T09:00","2027-02-28T23:58"])
   await runFeatureExpiry(tw(t));
  expect(subjects()).toEqual(Array(3).fill("蒸管家｜合成店「AI 數位管家」將於 2027-02-28 到期"));
  expect(send.mock.calls.map(([mail])=>mail.to)).toEqual(Array(3).fill("hq@example.com"));
  expect(send.mock.calls[0][0].text).toMatch(/最後可用日：2027-02-28\n[\s\S]*\/hq\/dashboard\/stores\/basic\/features/);
  expect(JSON.stringify(await db.cronRunLog.findMany())).not.toContain("@example.com");
  expect(await db.opsIncidentSignal.count()).toBe(0);
 });

 it("catches up a missed day, and an extended date is announced again",async()=>{
  await grant("g","basic","cash_drawer",end("2027-02-28"));
  await runFeatureExpiry(tw("2027-02-19T10:00"));
  await db.storeFeatureEntitlement.update({where:{id:"g"},data:{expiresAt:end("2027-06-30")}});
  await runFeatureExpiry(tw("2027-02-28T10:00"));
  await runFeatureExpiry(tw("2027-06-28T10:00"));
  expect(subjects()).toEqual(["蒸管家｜合成店「現金抽屜」將於 2027-02-28 到期","蒸管家｜合成店「現金抽屜」將於 2027-06-30 到期"]);
 });

 it("skips unlimited, switched-off, demo and archived grants",async()=>{
  await grant("1","basic","ai_butler",null);await grant("2","basic","cash_drawer",end("2027-02-28"),"LOCKED");
  await grant("3","demo","ai_butler",end("2027-02-28"));await grant("4","gone","ai_butler",end("2027-02-28"));
  await runFeatureExpiry(tw("2027-02-28T10:00"));await runFeatureExpiry(tw("2027-03-01T10:00"));
  expect(send).not.toHaveBeenCalled();
  expect(await db.opsIncidentSignal.count()).toBe(0);
 });

 it("sends once under concurrent runs",async()=>{
  await grant("g","basic","ai_butler",end("2027-02-28"));
  await Promise.all([1,2,3].map(()=>runFeatureExpiry(tw("2027-02-28T10:00"))));
  expect(send).toHaveBeenCalledTimes(1);
 });

 it("a refused email is an incident, is retried with the same key after ten minutes, and then closes it",async()=>{
  const now=new Date(Date.now()+untilTenTomorrow());
  await grant("g","basic","ai_butler",new Date(now.getTime()+2*86400000));
  send.mockRejectedValueOnce(Error("connect ETIMEDOUT network timeout"));
  await runFeatureExpiry(now);await runFeatureExpiry(now);
  expect(send).toHaveBeenCalledTimes(1);
  await collectOps();
  const failed=(await incidents()).find(r=>r.code==="RUN")!;
  expect(opsTitle(failed)).toBe("功能到期通知 · 排程執行失敗");
  expect(failed.run?.failures).toEqual([{stage:"DELIVER",code:"NETWORK",count:1}]);
  await age();await runFeatureExpiry(now);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][0].key).toBe(send.mock.calls[0][0].key);
  await collectOps();
  expect((await incidents()).find(r=>r.code==="RUN")).toMatchObject({closed:expect.any(Date),how:"task"});
  await age();await runFeatureExpiry(now);
  expect(send).toHaveBeenCalledTimes(2);
 });

 it("a retry on the next day repeats the same content under the same key",async()=>{
  await grant("g","basic","ai_butler",end("2027-02-28"));
  send.mockRejectedValueOnce(Error("connect ETIMEDOUT network timeout"));
  await runFeatureExpiry(tw("2027-02-14T23:50"));await age();await runFeatureExpiry(tw("2027-02-15T09:00"));
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0]);
 });

 it("the next stage settles an earlier notice that failed, with one email and no open incident",async()=>{
  await grant("g","basic","ai_butler",end("2027-02-28"));
  send.mockRejectedValueOnce(Error("connect ETIMEDOUT network timeout"));
  await runFeatureExpiry(tw("2027-02-24T23:50"));await collectOps();
  expect((await incidents()).find(r=>r.code==="RUN")?.closed).toBeNull();
  await age();await runFeatureExpiry(tw("2027-02-25T09:00"));await collectOps();
  expect(send).toHaveBeenCalledTimes(2);
  expect((await incidents()).find(r=>r.code==="RUN")).toMatchObject({closed:expect.any(Date),how:"task"});
  await age();await runFeatureExpiry(tw("2027-02-25T09:30"));
  expect(send).toHaveBeenCalledTimes(2);
 });

 it("stops retrying a notice after 23 hours and reports a missing HQ address",async()=>{
  await q(`UPDATE "User" SET status='SUSPENDED' WHERE id='hq'`);
  const now=new Date(Date.now()+untilTenTomorrow());
  await grant("g","basic","ai_butler",new Date(now.getTime()+2*86400000));
  await runFeatureExpiry(now);
  expect(await db.cronRunLog.findFirst()).toMatchObject({status:"FAILED",sent:0,summary:{failures:[{stage:"DELIVER",code:"ENV_MISSING",count:1}]}});
  await q(`UPDATE "User" SET status='ACTIVE' WHERE id='hq'`);
  await q(`UPDATE "CronRunLog" SET "startedAt"="startedAt"-interval '24 hours',"finishedAt"="finishedAt"-interval '24 hours'`);
  await runFeatureExpiry(now);
  expect(send).not.toHaveBeenCalled();
 });

 it("opens one incident for a lost feature, none when the plan still includes it",async()=>{
  const past=new Date(Date.now()-3600000);
  await grant("ai","basic","ai_butler",past);await grant("music","basic","business.music",past);await grant("cash","full","cash_drawer",past);
  await runFeatureExpiry();await runFeatureExpiry();
  const rows=await incidents();
  expect(rows.map(opsTitle).sort()).toEqual(["AI 數位管家 · 已到期","音樂模組 · 已到期"].sort());
  expect(rows[0]).toMatchObject({scope:"basic",store:"合成店",count:1,cause:"FEATURE_EXPIRED",closed:null});
  expect(groupOps(rows[0])).toBe("待處理");
  expect(send).not.toHaveBeenCalled();
 });

 it("closes as an HQ decision on extension, and expiring again opens a second cycle",async()=>{
  await grant("ai","basic","ai_butler",new Date(Date.now()-7200000));
  await runFeatureExpiry();
  await db.storeFeatureEntitlement.update({where:{id:"ai"},data:{expiresAt:new Date(Date.now()+90*86400000)}});
  await runFeatureExpiry();
  const closed=(await incidents())[0];
  expect(closed).toMatchObject({closed:expect.any(Date),how:"review"});
  expect(incidentStatus(closed)).toBe("人工確認結案");
  await db.storeFeatureEntitlement.update({where:{id:"ai"},data:{expiresAt:new Date()}});
  await new Promise(r=>setTimeout(r,20));
  await runFeatureExpiry();
  expect((await incidents())[0]).toMatchObject({cycle:2,closed:null});
 });

 it.each(["LOCKED","HIDDEN"] as const)("closes when HQ sets the feature to %s",async(status)=>{
  await grant("ai","basic","ai_butler",new Date(Date.now()-3600000));await runFeatureExpiry();
  await db.storeFeatureEntitlement.update({where:{id:"ai"},data:{status}});await runFeatureExpiry();
  expect((await incidents())[0]).toMatchObject({closed:expect.any(Date),how:"review"});
 });

 it("stays closed after HQ reviews it without renewing",async()=>{
  await grant("ai","basic","ai_butler",new Date(Date.now()-3600000));await runFeatureExpiry();
  const [row]=await incidents();
  expect(await reviewOpsIncident(row,"hq")).toBe(true);
  await runFeatureExpiry();
  expect((await incidents())[0]).toMatchObject({closed:expect.any(Date),how:"review",cycle:1});
 });
});
/** Offset to 10:00 tomorrow in Taiwan, so the notice window is open whenever the suite runs. */
function untilTenTomorrow(){
 const now=Date.now(),local=(now+8*3600000)%86400000;
 return 86400000-local+10*3600000;
}
