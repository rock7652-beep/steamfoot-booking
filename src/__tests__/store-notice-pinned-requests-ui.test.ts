// @vitest-environment jsdom
// 門市提醒減法優化: open customer requests are pinned above the general notices until closed (正式站 #1669 驗收截圖:
// requests were buried among many booking notices). Closing collapses the row, moves it to history, updates the
// count and offers 復原 in the footer, without reloading the panel.
import {act,createElement} from "react";
import {createRoot,type Root} from "react-dom/client";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {StoreNoticeBell} from "@/components/admin/store-notice-bell";
import {sortOpenRequests} from "@/lib/store-notice-requests";
import type {StoreNoticeItem} from "@/lib/store-notices";
let host:HTMLDivElement,root:Root;
const base={courseName:'',coachName:'',previousCoachName:null,startsAt:'2030-01-11T02:00:00Z',previousStartsAt:null,affectedCount:1,details:{},handledAt:null,handledByName:null,revision:0,updatedAt:'2030-01-10T02:00:00Z',canViewCourse:false};
const general=(i:number):StoreNoticeItem=>({...base,id:`b${i}`,kind:'BOOKING',customerName:`預約顧客${i}`,createdAt:'2030-01-10T02:00:00Z',canViewCourse:true});
const request=(id:string,name:string,need:string,status:'PENDING'|'IN_PROGRESS'|'DONE',createdAt:string,extra:Partial<StoreNoticeItem>={}):StoreNoticeItem=>({...base,id,kind:'REQUEST',customerName:`${name}｜${need}`,createdAt,requestCreatedAt:createdAt,requestStatus:status,requestRevision:0,requestStatusAt:null,requestStatusByName:null,requestHistory:[],...extra});
type State={requests:StoreNoticeItem[];history:StoreNoticeItem[];general:number};
let state:State;
const load=vi.fn(async({handled}:{handled:boolean})=>({success:true as const,storeId:'s',enabled:true,canHandle:true,
 items:handled?state.history:Array.from({length:Math.min(50,state.general)},(_,i)=>general(i)),more:!handled&&state.general>50,
 count:state.general+state.requests.length,...(handled?{}:{requests:state.requests,requestCount:state.requests.length})}));
const status=vi.fn();
const click=async(label:string)=>{const button=[...document.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.startsWith(label)||b.getAttribute('aria-label')===label);expect(button,label).toBeTruthy();await act(async()=>button!.click());};
const text=()=>document.body.textContent??'';
async function render(){
 await act(async()=>root.render(createElement(StoreNoticeBell,{storeId:'s',namespace:'steamfoot',initialEnabled:true,loadNotices:load,markNotice:vi.fn(),setRequestStatus:status})));
 await click(`數位店長｜門市提醒，${state.general+state.requests.length} 筆未讀`);
}
beforeEach(()=>{vi.clearAllMocks();Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 state={general:120,history:[],requests:[
  request('digital:sun','孫雅亭','方案異動：課卡延期','PENDING','2030-01-08T02:00:00Z',{requestEvidence:'系統紀錄 已執行：課卡延期。如確認已滿足需求，可標為已處理。'}),
  request('digital:ada','Ada Lin','付款確認：已轉帳 5,591，請確認','IN_PROGRESS','2030-01-10T01:00:00Z'),
 ]};
 host=document.createElement('div');document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});

it('the order is most urgent first: over 24 hours, then 待處理 before 處理中, then the longest waiting', ()=>{
 const now=Date.parse('2030-01-10T12:00:00Z');
 const list=[request('a','A','x','IN_PROGRESS','2030-01-10T10:00:00Z'),request('b','B','x','PENDING','2030-01-10T11:00:00Z'),
  request('c','C','x','IN_PROGRESS','2030-01-08T00:00:00Z'),request('d','D','x','PENDING','2030-01-10T09:00:00Z'),request('e','E','x','PENDING','2030-01-09T00:00:00Z')];
 expect(sortOpenRequests(list,now).map(r=>r.id)).toEqual(['e','c','d','b','a']);
});

it('with many general notices, open requests stay pinned at the top with their count; general notices keep their own list and paging', async()=>{
 await render();
 const section=document.querySelector('section')!;
 expect(section.querySelector('h3')?.textContent).toBe('顧客需求待處理 2');
 expect([...section.querySelectorAll('strong')].map(s=>s.textContent)).toEqual(['孫雅亭','Ada Lin']);
 // Every general notice is below the section, and paging still belongs to the general list.
 expect(section.compareDocumentPosition(document.querySelector('[aria-label="標為已讀：預約顧客0"]')!)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
 expect(document.querySelectorAll('[aria-label^="標為已讀：預約顧客"]')).toHaveLength(50);
 expect([...document.querySelectorAll('button')].some(b=>b.textContent==='下一頁'&&!b.disabled)).toBe(true);
 expect(text()).toContain('一般通知已讀後移至歷史，顧客需求保留至結案。');
 // One status per row: no 「顧客需求」 kind label repeated inside the section.
 expect(section.textContent!.match(/顧客需求/g)).toHaveLength(1);
});

it('expanding shows an arrow, the 建議結案 hint and the three actions without a repeated status line', async()=>{
 await render();
 const toggle=[...document.querySelectorAll<HTMLButtonElement>('section button[aria-expanded]')][0];
 expect(toggle.querySelector('svg')?.getAttribute('class')).not.toContain('rotate-180');
 await act(async()=>toggle.click());
 expect(toggle.getAttribute('aria-expanded')).toBe('true');expect(toggle.querySelector('svg')?.getAttribute('class')).toContain('rotate-180');
 expect(text()).toContain('建議結案');expect(text()).not.toContain('處理狀態：');
 for(const label of ['開始處理','已處理','無需處理'])expect([...document.querySelectorAll('section button')].some(b=>b.textContent===label)).toBe(true);
});

it('closing collapses the row, moves it to history and updates the counts in place; 復原 brings it back as it was', async()=>{
 await render();
 const panel=document.querySelector<HTMLElement>('[role=tabpanel]')!;panel.scrollTop=240;
 status.mockImplementationOnce(async()=>{const [sun,...rest]=state.requests;state.requests=rest;
  state.history=[{...sun,requestStatus:'DONE',requestOutcome:'HANDLED',requestRestoreTo:'PENDING',requestRevision:1}];
  return {success:true,storeId:'s',data:{id:'digital:sun',requestStatus:'DONE',requestOutcome:'HANDLED',requestRestoreTo:'PENDING',requestRevision:1,requestStatusAt:'2030-01-10T03:00:00Z',requestStatusByName:'店長甲',requestEvidence:null}};});
 await click('孫雅亭');await click('已處理');
 expect(status).toHaveBeenCalledWith({storeId:'s',id:'digital:sun',status:'DONE',outcome:'HANDLED',revision:0});
 expect(document.querySelector('section h3')?.textContent).toBe('顧客需求待處理 1');
 expect(document.querySelector('section')?.textContent).not.toContain('孫雅亭');
 expect(document.querySelectorAll('[role=tabpanel] [aria-expanded=true]')).toHaveLength(0);
 expect(document.querySelector('[aria-label^="數位店長｜門市提醒"]')?.getAttribute('aria-label')).toBe('數位店長｜門市提醒，121 筆未讀');
 const footer=[...document.querySelectorAll('[role=status]')].find(e=>e.textContent?.includes('已移至歷史訊息'))!;
 expect(footer.textContent).toBe('孫雅亭｜已標為已處理，已移至歷史訊息復原');
 // Same panel and list, no reload of the window: the scroll position is kept.
 expect(document.querySelector('[role=tabpanel]')).toBe(panel);expect(panel.scrollTop).toBe(240);
 status.mockImplementationOnce(async()=>{const sun={...state.history[0],requestStatus:'PENDING' as const,requestRevision:2};state.history=[];state.requests=sortOpenRequests([...state.requests,sun]);
  return {success:true,storeId:'s',data:{id:'digital:sun',requestStatus:'PENDING',requestRevision:2,requestStatusAt:'2030-01-10T03:01:00Z',requestStatusByName:'店長甲'}};});
 await click('復原');
 expect(status).toHaveBeenLastCalledWith({storeId:'s',id:'digital:sun',status:'PENDING',revision:1});
 expect([...document.querySelectorAll('section strong')].map(s=>s.textContent)).toEqual(['孫雅亭','Ada Lin']);
 expect(document.querySelector('section h3')?.textContent).toBe('顧客需求待處理 2');
 expect(text()).toContain('孫雅亭｜已復原為待處理');
});

it('the section disappears once the last open request is closed; history lists it with its outcome', async()=>{
 state.requests=[state.requests[1]];
 await render();
 status.mockImplementationOnce(async()=>{state.history=[{...state.requests[0],requestStatus:'DONE',requestOutcome:'DISMISSED',requestRestoreTo:'IN_PROGRESS',requestRevision:1}];state.requests=[];
  return {success:true,storeId:'s',data:{id:'digital:ada',requestStatus:'DONE',requestOutcome:'DISMISSED',requestRestoreTo:'IN_PROGRESS',requestRevision:1,requestStatusAt:null,requestStatusByName:'店長乙'}};});
 await click('Ada Lin');await click('無需處理');
 expect(document.querySelector('section')).toBeNull();expect(text()).not.toContain('一般通知預約');
 await click('歷史訊息');
 expect(text()).toContain('Ada Lin');expect(text()).toContain('無需處理');
 // 復原 from history: back to 處理中 and pinned in 最新消息 again.
 status.mockImplementationOnce(async()=>{state.requests=[{...state.history[0],requestStatus:'IN_PROGRESS',requestRevision:2}];state.history=[];
  return {success:true,storeId:'s',data:{id:'digital:ada',requestStatus:'IN_PROGRESS',requestRevision:2,requestStatusAt:null,requestStatusByName:'店長乙'}};});
 await click('Ada Lin');await click('復原');
 expect(status).toHaveBeenLastCalledWith({storeId:'s',id:'digital:ada',status:'IN_PROGRESS',revision:1});
 expect(text()).toContain('Ada Lin｜已復原為處理中，已移回最新消息');
 await click('最新消息');
 expect(document.querySelector('section h3')?.textContent).toBe('顧客需求待處理 1');
});

it('a failed save leaves the request where and as it was, with no success message', async()=>{
 await render();
 status.mockResolvedValueOnce({success:false,error:'操作失敗'});
 await click('孫雅亭');await click('已處理');
 expect(document.querySelector('section h3')?.textContent).toBe('顧客需求待處理 2');
 expect(document.querySelector('section')?.textContent).toContain('孫雅亭');
 expect(text()).not.toContain('已移至歷史訊息');expect(text()).toContain('操作失敗');
 status.mockRejectedValueOnce(new Error('network'));
 await click('已處理');
 expect(document.querySelector('section')?.textContent).toContain('孫雅亭');expect(text()).toContain('儲存結果未確認，請重試核對');
});

it('another manager closed it first: the conflict is stated and the list shows the latest state (no second close)', async()=>{
 await render();
 status.mockImplementationOnce(async()=>{state.requests=state.requests.slice(1);return {success:false,error:'顧客需求已更新，請重新確認'};});
 await click('孫雅亭');await click('已處理');
 expect(text()).toContain('顧客需求已更新，請重新確認（已更新為最新狀態）');
 expect(document.querySelector('section h3')?.textContent).toBe('顧客需求待處理 1');
 expect(document.querySelector('section')?.textContent).not.toContain('孫雅亭');
});

it('no open requests: no section, and modules without customer requests keep their retention text', async()=>{
 state.requests=[];
 await render();
 expect(document.querySelector('section')).toBeNull();expect(text()).not.toContain('一般通知預約');
 await act(async()=>root.render(createElement(StoreNoticeBell,{storeId:'s',namespace:'course',initialEnabled:true,loadNotices:load,markNotice:vi.fn()})));
 expect(text()).toContain('已讀或滿 3 天移至歷史訊息');
});
