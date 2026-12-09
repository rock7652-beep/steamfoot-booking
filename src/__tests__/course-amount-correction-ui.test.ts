// @vitest-environment jsdom
import {act,createElement,type ReactNode} from "react";
import {createRoot,type Root} from "react-dom/client";
import {beforeEach,afterEach,it,expect,vi} from "vitest";
const m=vi.hoisted(()=>({edit:vi.fn(),refresh:vi.fn()}));
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:m.refresh})}));
vi.mock("@/components/admin/modal-panel",()=>({ModalPanel:({children}:{children:ReactNode})=>children}));
vi.mock("@/server/actions/course-purchase-correction",()=>({editCoursePurchase:m.edit,voidCoursePurchase:vi.fn()}));
vi.mock("@/server/actions/course-refund",()=>({refundCoursePurchase:vi.fn()}));
vi.mock("@/server/actions/course-portal",()=>({confirmCoursePurchase:vi.fn()}));
vi.mock("@/lib/music-finance-sync",()=>({publishMusicFinanceChange:vi.fn()}));
import {CourseTransactionActions,type CourseTransactionDetail} from "@/app/(dashboard)/dashboard/revenue/_components/course-transaction-actions";
let host:HTMLDivElement,root:Root;
const order:CourseTransactionDetail={id:"order",name:"爵士鼓",customerName:"測試學員",price:8000,listPrice:15000,status:"CONFIRMED",note:"",revenueStaffId:null,voidReason:null,points:10,remaining:9,reserved:0,attended:1,usedQuota:1,unit:"SESSION",expiresAt:null,transferLastFive:"",refunds:[]};
beforeEach(()=>{vi.resetAllMocks();Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});host=document.createElement("div");document.body.append(host);root=createRoot(host);m.edit.mockResolvedValue({success:true});});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});
const button=(label:string)=>[...host.querySelectorAll('button')].find(b=>b.textContent===label)!;
async function change(node:HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement,value:string){
 const proto=node.tagName==='SELECT'?HTMLSelectElement.prototype:node.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
 await act(async()=>{Object.getOwnPropertyDescriptor(proto,'value')!.set!.call(node,value);node.dispatchEvent(new Event(node.tagName==='SELECT'?'change':'input',{bubbles:true}));});
}
async function open(extra:Partial<CourseTransactionDetail>={}){
 await act(async()=>root.render(createElement(CourseTransactionActions,{initialOpen:true,order:{...order,...extra},allocationSummary:"",canEdit:true,canVoid:true,canRefund:false,canConfirm:false,staffOptions:[]})));
 await act(async()=>button('更正').click());
 await change(host.querySelector('textarea')!,'更正說明');
 await change([...host.querySelectorAll('textarea')].at(-1)!,'原金額登錯');
}
it('submits the corrected amount and the original amount through the regular transaction entry',async()=>{
 await open();await change(host.querySelector('input[type="number"]')!,'7000');
 await act(async()=>button('儲存更正').click());
 expect(m.edit).toHaveBeenCalledWith(expect.objectContaining({purchaseId:'order',price:7000,expectedPrice:8000,reason:'原金額登錯'}));
 expect(m.refresh).toHaveBeenCalledOnce();
});
it('keeps a blank amount unsaved instead of treating it as zero',async()=>{
 await open();await change(host.querySelector('input[type="number"]')!,'');
 expect(button('儲存更正').disabled).toBe(true);expect(m.edit).not.toHaveBeenCalled();
});
it('keeps the same correction payload on a network retry',async()=>{
 m.edit.mockRejectedValueOnce(Error('network')).mockResolvedValueOnce({success:true});
 await open();await change(host.querySelector('input[type="number"]')!,'7000');
 await act(async()=>button('儲存更正').click());
 expect(host.querySelector<HTMLInputElement>('input[type="number"]')!.disabled).toBe(true);
 await act(async()=>button('儲存更正').click());
 expect(m.edit.mock.calls[1][0]).toEqual(m.edit.mock.calls[0][0]);
});
it('requires selecting which installment to correct and sends that receipt ID',async()=>{
 await open({tuitionDue:8000,tuitionReceipts:[{id:'first',date:'2026-11-01',amount:4000,method:'OTHER',lastFour:null},{id:'second',date:'2026-11-17',amount:4000,method:'OTHER',lastFour:null}]});
 await change(host.querySelector('input[type="number"]')!,'7000');
 expect(button('儲存更正').disabled).toBe(true);
 const select=[...host.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.value==='second'))!;
 await change(select,'second');await act(async()=>button('儲存更正').click());
 expect(m.edit).toHaveBeenCalledWith(expect.objectContaining({price:7000,receiptId:'second'}));
});

it('shows and retains the original attribution when it is absent from current staff options',async()=>{
 await open({revenueStaffId:'historical-staff'});
 const select=[...host.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.value==='historical-staff'))!;
 expect(select.value).toBe('historical-staff');
 expect(select.selectedOptions[0].textContent).toBe('原歸屬人員（保留）');
 await change(host.querySelector('input[type="number"]')!,'7000');
 await act(async()=>button('儲存更正').click());
 expect(m.edit).toHaveBeenCalledWith(expect.objectContaining({price:7000,revenueStaffId:'historical-staff'}));
});

it('closes the old detail after an authoritative monetary correction instead of displaying stale amounts',async()=>{
 const closed=vi.fn();
 await act(async()=>root.render(createElement(CourseTransactionActions,{initialOpen:true,onClosed:closed,order,allocationSummary:"",canEdit:true,canVoid:true,canRefund:false,canConfirm:false,staffOptions:[]})));
 await act(async()=>button('更正').click());
 await change(host.querySelector('input[type="number"]')!,'7000');
 await change([...host.querySelectorAll('textarea')].at(-1)!,'原金額登錯');
 await act(async()=>button('儲存更正').click());
 expect(closed).toHaveBeenCalledOnce();expect(host.querySelector('input')).toBeNull();expect(host.textContent).not.toContain('原實付金額');expect(m.refresh).toHaveBeenCalledOnce();
});
