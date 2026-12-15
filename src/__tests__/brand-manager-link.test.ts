import {afterEach,expect,it,vi} from "vitest";
import {parseControl} from "@/lib/brand-manager-policy";
import {managerTurn} from "@/server/services/brand-manager-link";

const fixture=vi.hoisted(()=>({
  row:{userId:"u",nonce:"n",stamp:"",selected:"a"},
  stores:[{id:"a",name:"甲",industryModule:"COURSE"},{id:"b",name:"乙",industryModule:"BEAUTY"}],
  state:"ENABLED",grant:true,active:true,archived:false
}));
vi.mock("server-only",()=>({}));
vi.mock("@/lib/staff-session-security",()=>({createStaffSessionStamp:()=>fixture.active?"valid":null}));
vi.mock("@/lib/store",()=>({getAccessibleStores:()=>fixture.stores,validateStoreAccess:async(_:unknown,id:string)=>id}));
vi.mock("@/lib/feature-gate",()=>({getStoreFeaturePresentation:()=>fixture.state,hasStoreFeature:()=>fixture.state==="ENABLED"}));
vi.mock("@/lib/db",()=>({prisma:{
  user:{findUnique:()=>({role:"MANAGER",staff:{id:"staff",storeId:"a",updatedAt:new Date(0),store:{archivedAt:fixture.archived}}})},
  store:{findMany:()=>fixture.stores},
  staffPermission:{findFirst:()=>fixture.grant},
  $queryRaw:()=>[fixture.row],
  $executeRaw:(_:unknown,id:string,nonce:string)=>{Object.assign(fixture.row,{selected:id,nonce});return 1}
}}));
afterEach(()=>{vi.unstubAllEnvs()});
it("isolates conversations and rechecks management, employment, archive and feature on every turn",async()=>{
  vi.stubEnv("AUTH_SECRET","isolated-test");
  const {createHmac}=await import("node:crypto");
  fixture.row.stamp=createHmac("sha256","isolated-test").update(JSON.stringify(["brand-manager-v1","stamp","valid"+new Date(0).toISOString()])).digest("hex");
  const turn=(text="")=>managerTurn("test-sender",parseControl(text));
  const first=(await turn()).scope;
  expect(first).toBeTruthy();
  expect((await turn("切換門市 丙")).reply?.text).not.toContain("丙");
  expect((await turn("切換門市 乙")).reply?.text).toContain("分店唯讀");
  expect((await turn()).scope).not.toEqual(first);
  await turn("切換門市 甲");
  expect((await turn()).scope).not.toEqual(first);
  for(const state of ["LOCKED","HIDDEN"]) {
    fixture.state=state;
    expect((await turn()).scope).toBeUndefined();
  }
  fixture.state="ENABLED";
  fixture.grant=false;
  expect((await turn()).scope).toBeUndefined();
  fixture.grant=true;fixture.active=false;
  expect((await turn()).scope).toBeUndefined();
  fixture.active=true;fixture.archived=true;
  expect((await turn()).scope).toBeUndefined();
});
