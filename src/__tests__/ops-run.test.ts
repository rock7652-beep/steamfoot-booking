import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
const m=vi.hoisted(()=>({exec:vi.fn()}));
vi.mock("server-only",()=>({}));
vi.mock("@/lib/db",()=>({prisma:{$executeRaw:m.exec}}));
import {AppError} from "@/lib/errors";
import {addDelivery,describeFailure,isDefect,parseFailures,quotaOnly,type RunFailure} from "@/lib/ops-run";
import {diagnose} from "@/lib/ops-incident";
import {lineReason,reminderFailures,runReason} from "@/server/services/ops-diagnosis";
import {runResponse,withOpsHeartbeat} from "@/server/services/ops-heartbeat";

const quota="LINE API 429: You have reached your monthly limit.";
const deliver=(code:RunFailure["code"],count=1):RunFailure=>({stage:"DELIVER",code,count});
const RUN={source:"排程 · daily-action-digest",code:"RUN"};
beforeEach(()=>{vi.resetAllMocks();});
afterEach(()=>vi.unstubAllEnvs());

describe("reasons",()=>{
 it.each([
  [{error:quota},"LINE_QUOTA"],[{error:"LINE API 429: rate limit exceeded"},"LINE_REJECTED"],[{error:"LINE API 400"},"LINE_REJECTED"],
  [{error:"fetch failed"},"LINE_UNCONFIRMED"],[{error:"LINE token not configured for store"},"LINE_CONFIG"],
  [{error:"x",errorType:"delivery_paused"},"LINE_PAUSED"],[{},"LINE_UNCONFIRMED"],
 ] as const)("LINE %o is %s",(result,code)=>expect(lineReason(result)).toBe(code));
 it("an exception keeps its class, never its text",()=>{
  expect(runReason(new AppError("FORBIDDEN","請先開通運動或音樂模組，才能使用課程功能。"))).toBe("PERMISSION");
  expect(runReason(Error("Timed out fetching a new connection from the connection pool"))).toBe("POOL_WAIT");
  expect(runReason(Error("王小明 0912345678"))).toBe("UNKNOWN");
 });
 it("reads back only listed codes and whole counts",()=>{
  expect(parseFailures([deliver("LINE_QUOTA",2),{stage:"DELIVER",code:"private",count:1},{stage:"constructor",code:"UNKNOWN",count:1},{stage:"READ",code:"UNKNOWN",count:"1"},null])).toEqual([deliver("LINE_QUOTA",2)]);
  expect(parseFailures("x")).toEqual([]);
  expect(describeFailure(deliver("LINE_QUOTA",2))).toBe("發送通知：LINE 每月額度已用完（2 筆）");
 });
 it("separates quota, partial success, program failure and no evidence",()=>{
  expect(quotaOnly([])).toBe(false);
  expect(quotaOnly([deliver("LINE_QUOTA"),deliver("LINE_REJECTED")])).toBe(false);
  expect(isDefect({stage:"READ",code:"UNKNOWN",count:1})).toBe(true);
  expect(isDefect({stage:"READ",code:"NETWORK",count:1})).toBe(false);
  for(const code of ["LINE_QUOTA","LINE_REJECTED","UNKNOWN","IN_PROGRESS"] as const)expect(isDefect(deliver(code))).toBe(false);
  expect(diagnose(RUN,{run:[{stage:"READ",code:"PERMISSION",count:1},deliver("LINE_QUOTA")]})).toBe("RUN_DEFECT");
  expect(diagnose(RUN,{run:[deliver("LINE_REJECTED")]})).toBe("RUN");
  expect(diagnose(RUN,{run:[]})).toBe("RUN");
 });
 it("a notice without reasons stays unknown, and an ordinary skip is no failure",()=>{
  const list:RunFailure[]=[];
  addDelivery(list,{status:"skipped"});expect(list).toEqual([]);
  addDelivery(list,{status:"failed"});addDelivery(list,{status:"sent",failedCount:2});
  addDelivery(list,{status:"sent",failedCount:1,reasons:["LINE_QUOTA"]});
  expect(list).toEqual([deliver("UNKNOWN",3),deliver("LINE_QUOTA")]);
 });
 it("reduces the daily reminder run to stages, reasons and counts",()=>{
  const failures=reminderFailures({workOrderNotifications:"processed",
   reminders:{failed:7,details:[...Array(7).fill({status:"FAILED",customerId:"private",error:quota}),{status:"SKIPPED",error:"NO_CENTRAL_USER"}]},
   courseReminders:{failed:0,stores:[{status:"SKIPPED",reason:"未開通"}]}});
  expect(failures).toEqual([deliver("LINE_QUOTA",7)]);
  // Another task that threw is never hidden behind the quota.
  const mixed=reminderFailures({reminders:{failed:1,details:[{status:"FAILED",error:quota}]},courseReminders:{failed:2,failures:[deliver("LINE_REJECTED")],stores:[{status:"FAILED",reason:"private"}]},reportSnapshot:{error:"private"}});
  expect(mixed).toEqual([deliver("LINE_QUOTA"),deliver("LINE_REJECTED"),deliver("UNKNOWN"),{stage:"READ",code:"UNKNOWN",count:1},{stage:"TASK",code:"UNKNOWN",count:1}]);
  expect(JSON.stringify([failures,mixed])).not.toContain("private");
 });
});

describe("what the heartbeat keeps",()=>{
 const run=async(response:()=>Response)=>{vi.stubEnv("VERCEL_ENV","production");return withOpsHeartbeat("j",5,async()=>response())(new Request("http://localhost"));};
 const values=()=>m.exec.mock.calls[0].slice(1);
 it("quota only: the job works, so it answers 200 and is kept as a partial run",async()=>{
  const response=await run(()=>runResponse({failed:2},{sent:0,skipped:1,failures:[deliver("LINE_QUOTA",2)]}));
  expect(response.status).toBe(200);expect(await response.json()).toMatchObject({ok:false,failed:2});
  expect(values()).toEqual(["beat-fail:j:quota:","j","PARTIAL",0,1,2,JSON.stringify({failures:[deliver("LINE_QUOTA",2)]})]);
 });
 it("a program failure answers 500, also when other work was sent",async()=>{
  expect((await run(()=>runResponse({},{sent:1,skipped:4,failures:[{stage:"READ",code:"PERMISSION",count:1}]}))).status).toBe(500);
  expect(values().slice(0,6)).toEqual(["beat-fail:j:","j","PARTIAL",1,4,1]);
 });
 it("nothing done is a failed run, and unlisted text never reaches the row",async()=>{
  await run(()=>Response.json({run:{sent:"x",failures:[{stage:"READ",code:"王小明",count:1},{stage:"READ",code:"UNKNOWN",count:1,note:"private"}]}},{status:500}));
  expect(values()).toEqual(["beat-fail:j:","j","FAILED",0,0,1,JSON.stringify({failures:[{stage:"READ",code:"UNKNOWN",count:1}]})]);
 });
 it("a thrown handler still throws and keeps only its class",async()=>{
  vi.stubEnv("VERCEL_ENV","production");
  await expect(withOpsHeartbeat("j",5,async()=>{throw Error("private text");})(new Request("http://localhost"))).rejects.toThrow("private text");
  expect(values().at(-1)).toBe(JSON.stringify({failures:[{stage:"TASK",code:"UNKNOWN",count:1}]}));
 });
 it("a clean run is a good heartbeat",async()=>{
  await run(()=>runResponse({},{sent:1,skipped:2,failures:[]}));
  expect(values()[0]).toBe("beat:j");
 });
});
