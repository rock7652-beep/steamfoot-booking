import {expect,it} from "vitest";
import {managerAllowed,parseControl,resolveSelection} from "@/lib/brand-manager-policy";
const stores=[{id:"a",name:"甲"},{id:"b",name:"乙"}];
it("never guesses another tenant or accepts a forged selection",()=>{
  expect(resolveSelection(stores,null)).toBeNull();
  expect(resolveSelection(stores,"a","乙")?.id).toBe("b");
  expect(resolveSelection(stores,"a","丙")).toBeNull();
  expect(resolveSelection(stores,"c")).toBeNull();
  expect(resolveSelection([stores[0]],null)?.id).toBe("a");
  expect(resolveSelection([stores[0],stores[0]],null,"甲")).toBeNull();
});
it("requires current management grant and never projects HQ",()=>{
  for (const role of ["ADMIN","CUSTOMER","STAFF","PARTNER"]) expect(managerAllowed(role,true)).toBe(false);
  expect(managerAllowed("OWNER",false)).toBe(true);
  expect(managerAllowed("MANAGER",true)).toBe(true);
  expect(managerAllowed("MANAGER",false)).toBe(false);
});
it("consumes even invalid pairing commands before model invocation",()=>{
  expect(parseControl("連結管理者 abc")).toEqual({kind:"pair",token:null});
  expect(parseControl("連結管理者 "+"a".repeat(32))?.kind).toBe("pair");
  expect(parseControl("如何新增量測數據？")).toBeNull();
  expect(parseControl("切換門市 乙")).toEqual({kind:"store",target:"乙"});
});
