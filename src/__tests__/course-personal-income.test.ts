import { beforeEach, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import type { SettlementLine } from "@/lib/course-monthly-settlement";
import { personalIncomeView, summarizePersonalIncome } from "@/lib/course-personal-income";
const mocks = vi.hoisted(()=>({account:vi.fn(),link:vi.fn(),feature:vi.fn(),settings:vi.fn(),report:vi.fn(),transaction:vi.fn(),grant:vi.fn()}));
vi.mock("@/lib/course-db",()=>({coursePrisma:{$queryRaw:mocks.link,$transaction:mocks.transaction}}));
vi.mock("@/lib/feature-gate",()=>({hasStoreFeature:mocks.feature}));
vi.mock("@/server/services/course-access",()=>({courseAccount:mocks.account}));
vi.mock("@/server/services/course-monthly-settlement",()=>({readSettlementSettings:mocks.settings,readCourseMonthlySettlement:mocks.report}));
import {readMyCourseIncome} from "@/server/services/course-personal-income";
const line=(overrides:Partial<SettlementLine>={}):SettlementLine=>({kind:"FEE",id:"session-a",staffId:"self",name:"私人姓名",label:"團課",date:"2026-08-01T01:00:00.000Z",amount:600,paid:0,issue:null,payments:[],...overrides});
const revision=(snapshot:SettlementLine[])=>({revision:1,createdAt:new Date("2026-09-01T01:00:00.000Z"),snapshot});
beforeEach(()=>{
 vi.resetAllMocks();
 mocks.account.mockResolvedValue({user:{id:"member"},storeId:"store-a"});
 mocks.link.mockResolvedValue([{staffId:"self"}]);
 mocks.feature.mockResolvedValue(true);
 mocks.settings.mockResolvedValue({personalIncomeEnabled:true});
 mocks.report.mockResolvedValue({settings:{personalIncomeEnabled:true},lines:[line()],revisions:[revision([line()])]});
 mocks.grant.mockResolvedValue([{staffId:"self"}]);
 mocks.transaction.mockImplementation(work=>work({$queryRaw:mocks.grant}));
});
it("does not turn unconfirmed income into zero or expose live amounts",()=>{
 expect(personalIncomeView("self",[line()])).toEqual({confirmed:false,pending:false,revision:null,confirmedAt:null,lines:[]});
});
it("filters other personnel and strips identifiers, notes and reasons",()=>{
 const own=line({paid:600,payments:[{id:"secret-payment",amount:600,date:"2026-09-01",note:"bank account",reason:"internal",voided:false}]});
 const view=personalIncomeView("self",[own,line({staffId:"other",id:"other-id"})],revision([own,line({staffId:"other",label:"other-label"})]));
 expect(view.lines).toHaveLength(1);
 expect(JSON.stringify(view)).not.toMatch(/secret-payment|bank account|internal|other-label|私人姓名|session-a|staffId/);
});
it("keeps confirmed obligations while refund awaits confirmation; payments remain live",()=>{
 const view=personalIncomeView("self",[line({amount:300,paid:600})],revision([line()]));
 expect(view.pending).toBe(true);expect(view.lines[0]).toMatchObject({amount:600,paid:600});
});
it("payment-only changes do not require reconfirmation",()=>{
 expect(personalIncomeView("self",[line({paid:600})],revision([line()])).pending).toBe(false);
});
it("does not reveal unrelated personnel changes through pending status",()=>{
 expect(personalIncomeView("self",[line(),line({staffId:"other",amount:900})],revision([line(),line({staffId:"other"})])).pending).toBe(false);
});
it("reassigned live rows cannot expose the new assignee's payment",()=>{
 const view=personalIncomeView("self",[line({staffId:"other",paid:999})],revision([line()]));
 expect(view.pending).toBe(true);expect(view.lines[0].paid).toBeNull();expect(view.lines[0].payments).toEqual([]);
});
it("preserves separate fee and profit lines for dual roles",()=>{
 const lines=[line(),line({kind:"PROFIT",amount:2000})];
 expect(personalIncomeView("self",lines,revision(lines)).lines.map(l=>l.kind)).toEqual(["FEE","PROFIT"]);
});
it.each(["feature","settings","link"])("denies access when %s is unavailable before reading income",async gate=>{
 if(gate==="feature")mocks.feature.mockResolvedValue(false);
 if(gate==="settings")mocks.settings.mockResolvedValue({personalIncomeEnabled:false});
 if(gate==="link")mocks.link.mockResolvedValue([]);
 await expect(readMyCourseIncome("2026-08")).rejects.toThrow("尚未開放");
 expect(mocks.report).not.toHaveBeenCalled();
});
it("derives identity and store from session; requires active same-store unrevoked link",async()=>{
 const view=await readMyCourseIncome("2026-08");
 expect(view.lines).toHaveLength(1);
 expect(mocks.link).toHaveBeenCalledWith(expect.any(Array),"member","store-a",null);
 expect(mocks.report).toHaveBeenCalledWith({$queryRaw:mocks.grant},"store-a","2026-08");
});
it("rejects a revoked individual grant before loading salary rows",async()=>{
 mocks.grant.mockResolvedValue([]);
 await expect(readMyCourseIncome("2026-08")).rejects.toThrow("權限已關閉");
 expect(mocks.report).not.toHaveBeenCalled();
});
it("does not return a salary payload if access is revoked during the read",async()=>{
 mocks.link.mockResolvedValueOnce([{staffId:"self"}]).mockResolvedValueOnce([]);
 await expect(readMyCourseIncome("2026-08")).rejects.toThrow("已變更");
});
it("does not return the former instructor's rows if the account link changed",async()=>{
 mocks.link.mockResolvedValueOnce([{staffId:"self"}]).mockResolvedValueOnce([{staffId:"other"}]);
 await expect(readMyCourseIncome("2026-08")).rejects.toThrow("已變更");
});
it("rechecks the logged-in account, store, instructor and explicit grant inside the transaction",async()=>{
 await readMyCourseIncome("2026-08");
 const [sql,...values]=mocks.grant.mock.calls[0];
 expect(values).toEqual(["member","store-a","self"]);
 expect(sql.join("")).toContain("p.granted=true");
 expect(sql.join("")).toContain("l.\"revokedAt\" IS NULL");
});
it("rejects unauthenticated or deactivated accounts without querying income",async()=>{
 mocks.account.mockRejectedValue(new Error("帳號已停用"));
 await expect(readMyCourseIncome("2026-08")).rejects.toThrow("帳號已停用");expect(mocks.report).not.toHaveBeenCalled();
});
it("rechecks disabled setting in the report transaction",async()=>{
 mocks.report.mockResolvedValue({settings:{personalIncomeEnabled:false}});
 await expect(readMyCourseIncome("2026-08")).rejects.toThrow("已關閉");
});
it("rejects invalid month before querying",async()=>{
 await expect(readMyCourseIncome("2026-13")).rejects.toThrow();expect(mocks.account).not.toHaveBeenCalled();
});
it("does not offset one unpaid item against another overpaid item",()=>{
 expect(summarizePersonalIncome([{amount:500,paid:1000},{amount:500,paid:0}])).toEqual({total:1000,paid:1000,remaining:500,overpaid:500});
});
it("keeps unavailable payment amounts unknown instead of zero",()=>{
 expect(summarizePersonalIncome([{amount:600,paid:null}])).toEqual({total:600,paid:null,remaining:null,overpaid:null});
});
it("separates zero income from fully registered payment",()=>{
 expect(summarizePersonalIncome([{amount:0,paid:0}])).toEqual({total:0,paid:0,remaining:0,overpaid:0});
 expect(summarizePersonalIncome([{amount:600,paid:600}])).toEqual({total:600,paid:600,remaining:0,overpaid:0});
});

it("permits the active linked member of a synthetic instructor and rejects suspended real accounts",async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
    CREATE TABLE "User"(id text PRIMARY KEY,status text,role text);
    CREATE TABLE "Staff"(id text PRIMARY KEY,"userId" text,"storeId" text,status text,"courseCoachEnabled" bool);
    CREATE TABLE "StaffMemberLink"("staffId" text,"storeId" text,"userId" text,"revokedAt" timestamptz);
    CREATE TABLE "StaffPermission"("staffId" text,permission text,granted bool);
    INSERT INTO "User" VALUES ('member','ACTIVE','CUSTOMER'),('course-user:store-a:instructor','SUSPENDED','CUSTOMER'),
      ('real-suspended','SUSPENDED','STAFF'),('other','ACTIVE','CUSTOMER');
    INSERT INTO "Staff" VALUES ('course-person:store-a:instructor','course-user:store-a:instructor','store-a','ACTIVE',true),
      ('real-instructor','real-suspended','store-a','ACTIVE',true);
    INSERT INTO "StaffMemberLink" VALUES ('course-person:store-a:instructor','store-a','member',null),
      ('real-instructor','store-a','other',null);
    INSERT INTO "StaffPermission" VALUES ('course-person:store-a:instructor','teacher.income.read.self',true),
      ('real-instructor','teacher.income.read.self',true);
  `);
  const query=async (parts:TemplateStringsArray,...args:unknown[])=>
   (await db.query(parts.reduce((sql,part,index)=>sql+(index?`$${index}`:"")+part,""),args)).rows;
  mocks.link.mockImplementation(query);
  mocks.grant.mockImplementation(query);
  const own=line({staffId:"course-person:store-a:instructor"});
  mocks.report.mockResolvedValue({settings:{personalIncomeEnabled:true},lines:[own],revisions:[revision([own])]});
  expect((await readMyCourseIncome("2026-08")).lines).toMatchObject([{amount:600}]);
  mocks.account.mockResolvedValue({user:{id:"other"},storeId:"store-a"});
  await expect(readMyCourseIncome("2026-08")).rejects.toThrow("尚未開放");
  mocks.account.mockResolvedValue({user:{id:"member"},storeId:"store-a"});
  await db.exec(`UPDATE "User" SET status='SUSPENDED' WHERE id='member'`);
  await expect(readMyCourseIncome("2026-08")).rejects.toThrow("尚未開放");
 }finally{await db.close();}
});
