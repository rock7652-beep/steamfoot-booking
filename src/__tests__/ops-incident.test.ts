import {expect,it,vi,beforeEach} from "vitest";
import {classify,firstCase,type OpsRow} from "@/lib/ops-incident";
const query=vi.hoisted(()=>vi.fn());
vi.mock("server-only",()=>({}));
vi.mock("@/lib/db",()=>({prisma:{$queryRaw:query}}));
import {readOps} from "@/server/services/ops-incident";
const row:OpsRow={source:"系統",scope:"a",store:"合成店",industry:"課程",code:"POOL_WAIT",count:1,first:new Date(firstCase.deployed),last:new Date(firstCase.deployed)};
beforeEach(()=>query.mockReset());
it.each(["OWNER","PARTNER","STAFF","MANAGER","CUSTOMER"])("denies global reads to %s",async role=>{
 expect(await readOps(role,null,false)).toBeNull();
 expect(query).not.toHaveBeenCalled();
});
it("does not query in either HQ store mode",async()=>{
 expect(await readOps("ADMIN",null,true)).toBeNull();
 expect(await readOps("ADMIN","a",false)).toBeNull();
 expect(query).not.toHaveBeenCalled();
});
it("distinguishes empty results from an outage",async()=>{
 query.mockResolvedValueOnce([]).mockRejectedValueOnce(Error("private"));
 expect(await readOps("ADMIN",null,false)).toEqual({rows:[],available:true});
 expect(await readOps("ADMIN",null,false)).toEqual({rows:[],available:false});
});
it("keeps quota handling with the store",()=>{
 expect(classify({...row,source:"LINE",code:"LINE_QUOTA"})).toMatchObject({owner:"門市處理",candidate:false});
 expect(classify({...row,source:"LINE",code:"FAILED"}).owner).toBe("總部查核");
});
it.each(firstCase.signals)("requires post-release evidence for %s",code=>{
 expect(classify({...row,code}).candidate).toBe(true);
 expect(classify({...row,code,last:new Date(row.last.getTime()-1)}).candidate).toBe(false);
 expect(classify({...row,code,source:"AI 客服"}).candidate).toBe(false);
});
it("keeps initial evidence out of new alerts without hiding unrelated records",async()=>{
 expect(new Set(firstCase.originalTimes).size).toBe(31);
 expect(firstCase.originalTimes.every(t=>t<Date.parse(firstCase.deployed))).toBe(true);
 query.mockResolvedValueOnce([{...row,source:firstCase.id},row]);
 expect((await readOps("ADMIN",null,false))?.rows).toEqual([{...row,source:firstCase.id},row]);
});
