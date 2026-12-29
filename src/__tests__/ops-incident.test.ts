import {expect,it,vi,beforeEach,afterEach,describe} from "vitest";
const m=vi.hoisted(()=>({query:vi.fn(),beat:vi.fn(),exec:vi.fn(),tx:vi.fn(),session:vi.fn(),permission:vi.fn()}));
vi.mock("server-only",()=>({}));
vi.mock("next/cache",()=>({revalidatePath:vi.fn()}));
vi.mock("@/lib/permissions",()=>({requirePermission:m.permission}));
vi.mock("@/lib/session",()=>({requireAdminSession:m.session}));
vi.mock("@/lib/db",()=>({prisma:{$queryRaw:m.query,$executeRaw:m.exec,$transaction:m.tx,cronRunLog:{findFirst:m.beat}}}));
import {readOps} from "@/server/services/ops-incident";
import {crons} from "../../vercel.json";
import {readFileSync} from "node:fs";
import {monitoredMinutes,withOpsHeartbeat} from "@/server/services/ops-heartbeat";
import {reviewOpsIncidentAction} from "@/server/actions/ops-incident";
import {GET} from "@/app/api/health/ops/route";
const last=new Date("2026-12-28T01:00:00Z");
const raw={source:"系統",scope:"store-secret",store:"合成店",industry:"課程",code:"UNKNOWN",cycle:1,count:1,first:last,last,closed:null,verified:null,position:1,
 sample:"Invalid `prisma.booking.create()` invocation private-secret",notice:null,unconfirmed:null,quotaOnly:null,gaveUp:null};
beforeEach(()=>{vi.resetAllMocks();m.beat.mockResolvedValue({startedAt:new Date()});m.query.mockResolvedValue([raw]);});
afterEach(()=>vi.unstubAllEnvs());

describe("HQ only",()=>{
 it.each(["OWNER","PARTNER","STAFF","MANAGER","CUSTOMER"])("denies global reads to %s",async role=>{
  expect(await readOps(role,null,false)).toBeNull();
  expect(m.query).not.toHaveBeenCalled();
 });
 it("does not query in either HQ store mode",async()=>{
  expect(await readOps("ADMIN",null,true)).toBeNull();
  expect(await readOps("ADMIN","a",false)).toBeNull();
  expect(m.query).not.toHaveBeenCalled();
 });
 it("distinguishes empty results from an outage and never returns the raw message",async()=>{
  const read=await readOps("ADMIN",null,false);
  expect(read).toMatchObject({available:true,rows:[{operation:"booking.create",cause:"UNKNOWN"}]});
  expect(JSON.stringify(read)).not.toContain("private-secret");
  m.query.mockRejectedValueOnce(Error("private"));
  expect(await readOps("ADMIN",null,false)).toEqual({rows:[],available:false,heartbeat:null,stats:null});
 });
});

describe("review action",()=>{
 const input={scope:raw.scope,source:raw.source,code:raw.code,last};
 it("refuses non-HQ users before reading anything",async()=>{
  m.session.mockRejectedValue(Error("FORBIDDEN"));
  expect((await reviewOpsIncidentAction(input)).success).toBe(false);
  expect(m.query).not.toHaveBeenCalled();
 });
 it("requires the shared audit grant before reading or writing",async()=>{
  m.session.mockResolvedValue({id:"hq",role:"ADMIN"});
  m.permission.mockRejectedValue(Error("FORBIDDEN"));
  expect((await reviewOpsIncidentAction(input)).success).toBe(false);
  expect(m.permission).toHaveBeenCalledWith("audit.read");
  expect(m.query).not.toHaveBeenCalled();
  expect(m.tx).not.toHaveBeenCalled();
 });
 it.each([["preview","ui/ops-focus",true],["production","ui/ops-focus",false],["preview","other",false]] as const)("limits timings to %s %s",async(env,branch,measured)=>{
  vi.stubEnv("VERCEL_ENV",env);vi.stubEnv("VERCEL_GIT_COMMIT_REF",branch);
  m.session.mockResolvedValue({id:"hq",role:"ADMIN"});m.tx.mockResolvedValue(true);
  const result=await reviewOpsIncidentAction(input);
  expect(result).toEqual({success:true,data:measured?{authMs:expect.any(Number),lookupMs:expect.any(Number),writeMs:expect.any(Number)}:null});
 });
 it("closes a reviewable incident once and refuses the rest",async()=>{
  m.session.mockResolvedValue({id:"hq",role:"ADMIN"});m.tx.mockResolvedValue(true);
  expect(await reviewOpsIncidentAction(input)).toEqual({success:true,data:null});
  expect(m.beat).not.toHaveBeenCalled();
  m.query.mockResolvedValueOnce([{...raw,verified:last}]);
  expect((await reviewOpsIncidentAction(input)).success).toBe(false);
  expect(m.tx).toHaveBeenCalledTimes(1);
  m.tx.mockResolvedValue(false);
  expect((await reviewOpsIncidentAction(input)).success).toBe(false);
 });
});

describe("independent health check",()=>{
 const call=(token="probe")=>GET(new Request("http://localhost",{headers:{authorization:`Bearer ${token}`}}));
 it("needs its own secret",async()=>{
  expect((await call()).status).toBe(500);
  vi.stubEnv("CRON_HEALTHCHECK_SECRET","probe");
  expect((await call("wrong")).status).toBe(401);
  expect(m.query).not.toHaveBeenCalled();
 });
 it("reports a stopped collector or journal, and never a store",async()=>{
  vi.stubEnv("CRON_HEALTHCHECK_SECRET","probe");
  const ok=await call();const body=await ok.text();
  expect(ok.status).toBe(200);expect(body).toContain('"cause":"UNKNOWN"');
  for(const secret of ["store-secret","合成店","private-secret"])expect(body).not.toContain(secret);
  m.beat.mockResolvedValue({startedAt:new Date(Date.now()-3600000)});
  expect((await call()).status).toBe(503);
  m.query.mockRejectedValue(Error("private"));
  const down=await call();expect(down.status).toBe(503);expect(await down.text()).not.toContain("private");
 });
});

describe("heartbeat",()=>{
 it("covers the deployed schedule even before a job runs",()=>{
  const jobs=crons.filter(c=>!c.path.endsWith("/reminders-retry"));
  expect(Object.keys(monitoredMinutes).sort()).toEqual(jobs.map(c=>c.path.split("/").pop()).sort());
  for(const {path,schedule} of jobs){
   const name=path.split("/").pop()!;
   const minutes=schedule.startsWith("*/")?Number(schedule.slice(2).split(" ")[0]):schedule.startsWith("* ")?1:1440;
   expect(monitoredMinutes[name]).toBe(minutes);
   if(!["reminders","course-coach-notifications"].includes(name)){
    const code=readFileSync("src/app"+path+"/route.ts","utf8").replace(/\s/g,"");
    expect(code).toContain('withOpsHeartbeat("'+name+'",'+minutes+',');
   }
  }
 });
 const request=new Request("http://localhost");
 it("writes nothing outside production or for rejected callers",async()=>{
  await withOpsHeartbeat("j",5,async()=>Response.json({}))(request);
  vi.stubEnv("VERCEL_ENV","production");
  await withOpsHeartbeat("j",5,async()=>Response.json({},{status:401}))(request);
  expect(m.exec).not.toHaveBeenCalled();
 });
 it("never changes the job's result when its own write fails",async()=>{
  vi.stubEnv("VERCEL_ENV","production");m.exec.mockRejectedValue(Error("db"));
  vi.spyOn(console,"error").mockImplementation(()=>{});
  const response=await withOpsHeartbeat("j",5,async()=>Response.json({sent:1}))(request);
  expect(await response.json()).toEqual({sent:1});
 });
});
