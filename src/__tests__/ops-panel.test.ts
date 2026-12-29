// @vitest-environment jsdom
import React,{act,createElement} from "react";
import {createRoot} from "react-dom/client";
import {it,vi,expect} from "vitest";
import {OpsPanel} from "@/app/(dashboard)/dashboard/system-status/ops-panel";
import {opsStats,type OpsRow} from "@/lib/ops-incident";
const m=vi.hoisted(()=>({review:vi.fn(),refresh:vi.fn()}));
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:m.refresh})}));
vi.mock("@/server/actions/ops-incident",()=>({reviewOpsIncidentAction:m.review}));
it("shows decisions first, preserves a failed review and changes counts only after acknowledgement",async()=>{
 vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
 vi.stubGlobal("React",React);
 const host=document.createElement("div");
 const root=createRoot(host);
 const d=new Date();
 const row:OpsRow={scope:"a",store:"測試門市",industry:null,source:"LINE",code:"FAILED",cause:"CARD_NOTICE_POOL",first:d,last:d,cycle:1,count:3};
 const rows:OpsRow[]=[row,{...row,source:"系統",code:"TX_LOST",cause:"DB_TRANSACTION"}];
 const button=(label:string)=>Array.from(host.querySelectorAll("button")).find(b=>b.textContent?.startsWith(label))!;
 const click=async(label:string)=>{await act(async()=>button(label).click());};
 try{
  await act(async()=>root.render(createElement(OpsPanel,{rows,available:true,heartbeat:d,checkedAt:+d,coreIssues:[],stats:{week:opsStats([],7),month:opsStats([],30)}})));
  const drawer=host.querySelector("dialog")!;
  drawer.showModal=()=>{drawer.open=true;};
  drawer.close=()=>{drawer.open=false;};
  drawer.scrollTo=vi.fn();
  expect(host.textContent).toContain("1 件需要你確認");
  expect(button("系統 ·")).toBeUndefined();
  await click("LINE ·");await click("已確認，結案");
  m.review.mockResolvedValueOnce({success:false,error:"事件已更新"});
  await click("確認結案");
  expect(drawer.open).toBe(true);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("事件已更新");
  expect(m.refresh).not.toHaveBeenCalled();
  await click("已確認，結案");
  let done!:()=>void;
  m.review.mockReturnValueOnce(new Promise(resolve=>{done=()=>resolve({success:true,data:null});}));
  await click("確認結案");await click("處理中");
  expect(m.review).toHaveBeenCalledTimes(2);
  expect(button("已結案").textContent).toBe("已結案0");
  await act(async()=>done());
  expect(drawer.open).toBe(false);
  expect(button("已結案").textContent).toBe("已結案1");
  expect(m.refresh).toHaveBeenCalledTimes(1);
  await click("已結案");expect(button("LINE ·").textContent).toContain("人工確認結案");
  await click("待處理");expect(button("系統 ·").textContent).toContain("待技術處理");
 }finally{await act(async()=>root.unmount());vi.unstubAllGlobals();}
});
