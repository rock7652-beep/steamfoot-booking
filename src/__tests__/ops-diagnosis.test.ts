import {existsSync} from "node:fs";
import {it,expect,vi,describe} from "vitest";
vi.mock("server-only",()=>({}));
import {inferCause} from "@/server/services/ops-diagnosis";
import {queueFor,collectorState,diagnose,firstCase,followsAnother,groupOps,incidentStatus,opsStats,opsTitle,ownerOf,playbookOf,reviewable,OPS_STALE_MS,type OpsClosure,type OpsRow} from "@/lib/ops-incident";
import {playbooks} from "@/lib/ops-playbook";
const now=Date.parse("2026-12-28T12:00:00Z"),ago=(h:number)=>new Date(now-h*3600000);
const row:OpsRow={scope:"test",source:"系統",code:"UNKNOWN",cause:"UNKNOWN",cycle:1,count:1,first:ago(2),last:ago(2),industry:null,store:null};

it.each([
 ["429 too many requests rate limit exceeded","RATE"],
 ["connect ETIMEDOUT network timeout","NETWORK"],
 ["Transaction API error: Transaction not found","TX_LOST"],
 ["Unique constraint failed on the fields","UNIQUE_VIOLATION"],
 ["random sensitive text",null],
 ["foreign key constraint violated unique constraint failed on the fields",null],
] as const)("classifies or abstains for %s",(message,expected)=>expect(inferCause(message)).toBe(expected));

describe("root cause rules",()=>{
 it.each([
  [{source:"LINE",code:"LINE_QUOTA"},{},"LINE_QUOTA"],
  [{source:"排程 · reminders",code:"RUN"},{quotaOnly:true},"LINE_QUOTA"],
  [{source:"排程 · reminders",code:"RUN"},{},"RUN"],
  [{source:"LINE",code:"FAILED"},{unconfirmed:true,notice:"course-low-balance"},"CARD_NOTICE_POOL"],
  [{source:"LINE",code:"FAILED"},{unconfirmed:true,notice:"other"},"MESSAGE"],
  [{source:"LINE",code:"FAILED"},{notice:"course-low-balance"},"MESSAGE"],
  [{source:"剩餘堂數",code:"FAILED"},{},"NOTICE_RETRY"],
  [{source:"AI 客服 · LINE",code:"OPERATION_CLAIM"},{},"AI_CLAIM"],
  [{source:"AI 客服 · LINE",code:"UNAPPROVED_PRICE"},{},"AI_PRICE"],
  [{source:"品牌 AI",code:"ERROR"},{},"AI_SERVICE"],
  [{source:"系統",code:"UNKNOWN"},{hypothesis:"POOL_WAIT"},"DB_TRANSACTION"],
  [{source:"系統",code:"UNKNOWN"},{hypothesis:null},"UNKNOWN"],
  [{source:"系統",code:"constructor"},{},"UNKNOWN"],
 ] as const)("%o with %o",(r,evidence,cause)=>expect(diagnose(r,evidence)).toBe(cause));
 it("calls a cause confirmed only with a regression test or LINE's own answer, and points at real files",()=>{
  for(const [cause,p] of Object.entries(playbooks) as Array<[string,{certainty:string;tests?:string[];files?:string[]}]>){
   if(p.certainty==="confirmed"&&cause!=="LINE_QUOTA")expect(p.tests?.length,cause).toBeGreaterThan(0);
   for(const f of p.files??[])expect(existsSync(f),f).toBe(true);
   for(const t of p.tests??[])expect(existsSync(`src/__tests__/${t}.test.ts`),t).toBe(true);
  }
 });
 it("only safe repeats are automatic",()=>{
  expect(Object.entries(playbooks).filter(([,p])=>p.level==="L1").map(([k])=>k).sort()).toEqual(["AI_SERVICE","AUDIT","NOTICE_RETRY","RUN"]);
 });
});

describe("four states",()=>{
 it.each([
  ["待處理",row],["修復中",{...row,cause:"AUDIT"}],["待處理",{...row,cause:"AUDIT",exhausted:true}],
  ["待處理",{...row,cause:"AUDIT",cycle:3}],["待處理",{...row,cause:"RUN",first:ago(25),last:ago(25)}],
  ["觀察中",{...row,verified:ago(1)}],["已結案",{...row,closed:ago(1)}],
 ] as const)("%s",(group,r)=>expect(groupOps(r as OpsRow,now)).toBe(group));
 it("a fresh failure cannot postpone escalation of an unresolved cycle",()=>{
  const repeated={...row,cause:"RUN" as const,first:ago(24),last:ago(0),count:288};
  expect(groupOps(repeated,now-1)).toBe("修復中");
  expect(reviewable(repeated,now)).toBe(true);
 });
 it("never calls natural recovery or a human closure a repair",()=>{
  const status=(how:OpsRow["how"])=>incidentStatus({...row,closed:ago(1),how},now);
  expect([status("task"),status("path"),status("review")]).toEqual(["已自動修復","已恢復","人工確認結案"]);
 });
 it("leaves quota with the store and lets HQ close only what waits for a person",()=>{
  const quota={...row,source:"LINE",code:"LINE_QUOTA",cause:"LINE_QUOTA" as const};
  expect([ownerOf(quota),incidentStatus(quota,now),reviewable(quota,now)]).toEqual(["門市處理","待店長處理",true]);
  expect([ownerOf(row),reviewable(row,now),reviewable({...row,cause:"AUDIT"},now),reviewable({...row,verified:ago(1)},now)]).toEqual(["總部查核",true,false,false]);
  expect(ownerOf({...quota,scope:""})).toBe("總部查核"); // the shared central account
  const reminders={...row,source:"排程 · reminders",code:"RUN",cause:"LINE_QUOTA" as const};
  expect(followsAnother(reminders,[reminders,quota])).toBe(true);
  expect(followsAnother(reminders,[reminders,{...quota,closed:ago(1)}])).toBe(false);
  expect(followsAnother(quota,[reminders,quota])).toBe(false);
 });
});

it("counts real results only",()=>{
 const c=(o:Partial<OpsClosure>):OpsClosure=>({cause:"AUDIT",how:"task",first:ago(3),closed:ago(1),cycle:1,open:null,...o});
 expect(opsStats([],7,now)).toEqual({auto:0,natural:0,review:0,recurred:0,rate:null,minutes:null});
 expect(opsStats([c({how:"path"}),c({how:"review"})],7,now)).toMatchObject({auto:0,natural:1,review:1,rate:null});
 expect(opsStats([c({}),c({closed:null,how:null,open:"待處理",cycle:2}),c({closed:ago(24*8)})],7,now)).toEqual({auto:1,natural:0,review:0,recurred:1,rate:50,minutes:120});
});
it("a silent collector is never healthy",()=>{
 expect(collectorState(null,now)).toBe("stopped");
 expect(collectorState(new Date(now-OPS_STALE_MS),now)).toBe("running");
 expect(collectorState(new Date(now-OPS_STALE_MS-1),now)).toBe("stopped");
});
it("shows plain titles and keeps the 31 seeded events exact",()=>{
 expect(opsTitle({source:"排程 · reminders",code:"RUN"})).toBe("每日提醒 · 排程執行失敗");
 expect(opsTitle({source:"LINE",code:"LINE_QUOTA"})).toBe("LINE 每月額度已用完");
 expect(new Set(firstCase.originalTimes).size).toBe(31);
 expect(playbookOf({cause:"CALENDAR"}).pr).toBe(1800);
});

it("separates HQ decisions, technical backlog, store work and unverified retries",()=>{
 const sample={...row,first:new Date(now-1000),cycle:1,scope:"a"};
 expect(queueFor({...sample,cause:"CARD_NOTICE_POOL"},now)).toBe("需要你確認");
 expect(queueFor({...sample,cause:"LINE_QUOTA"},now)).toBe("門市處理");
 expect(queueFor({...sample,cause:"DB_TRANSACTION"},now)).toBe("待技術處理");
 expect(queueFor({...sample,cause:"RUN"},now)).toBe("系統追蹤");
 expect(queueFor({...sample,cause:"RUN",exhausted:true},now)).toBe("待技術處理");
 expect(queueFor({...sample,cause:"MESSAGE",closed:new Date(now)},now)).toBe("已結案");
});
