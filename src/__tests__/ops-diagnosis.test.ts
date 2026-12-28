import {it,expect,vi} from "vitest";
import {inferCause} from "@/server/services/ops-diagnosis";
import {groupOps,explainOps,type OpsRow} from "@/lib/ops-incident";
vi.mock("server-only",()=>({}));
const row:OpsRow={scope:"test",source:"系統",code:"UNKNOWN",count:1,first:new Date(),last:new Date(),industry:null,store:null};
it.each([
 ["429 too many requests rate limit exceeded","RATE"],
 ["connect ETIMEDOUT network timeout","NETWORK"],
 ["Transaction API error: Transaction not found","TX_LOST"],
 ["Unique constraint failed on the fields","UNIQUE_VIOLATION"],
 ["random sensitive text",null],
 ["foreign key constraint violated unique constraint failed on the fields",null],
] as const)("classifies or abstains for %s",(message,expected)=>expect(inferCause(message)).toBe(expected));
it("a hypothesis cannot enable repair or certify success",()=>{
 const suspected={...row,hypothesis:"RATE"};
 expect(groupOps(suspected)).toBe("待處理");
 expect(explainOps(suspected).reason).toContain("可能原因");
 expect(explainOps({...suspected,code:"LINE_QUOTA"}).action).toContain("店長");
 expect(groupOps({...row,code:"AUDIT"})).toBe("修復中");
 expect(groupOps({...row,verified:new Date()})).toBe("觀察中");
 expect(groupOps({...row,closed:new Date()})).toBe("已結案");
});
