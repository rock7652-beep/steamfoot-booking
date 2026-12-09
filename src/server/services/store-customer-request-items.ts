import "server-only";
import {prisma} from "@/lib/db";
import type {StoreNoticeItem} from "@/lib/store-notices";
import {customerRequestCategoryLabel,CUSTOMER_REQUEST_OUTCOMES,CUSTOMER_REQUEST_STATUSES,customerRequestOutcome,customerRequestRestoreStatus,type CustomerRequestStatus} from "@/lib/customer-request-categories";

/** Customer request reminder items (顧客需求置頂), shared by every module's reminder center. Moved unchanged from the
 * steamfoot reminder center; the store's own data decides what is shown. */
/** 處理歷程 for the expanded item: status changes and the customer's earlier versions, newest first. */
function requestHistoryLines(history:unknown){
 if(!Array.isArray(history))return [];
 return history.slice(-10).reverse().flatMap(h=>{
  if(!h||typeof h!=='object'||typeof (h as {at?:unknown}).at!=='string')return [];
  const e=h as {at:string;kind?:string;from?:string;to?:string;by?:string;outcome?:string;evidence?:string;summary?:string;preferredDate?:string|null;people?:number|null};
  if(e.kind==='status'){
   const from=CUSTOMER_REQUEST_STATUSES[e.from as CustomerRequestStatus],to=e.to==='DONE'?CUSTOMER_REQUEST_OUTCOMES[e.outcome==='DISMISSED'?'DISMISSED':'HANDLED']:CUSTOMER_REQUEST_STATUSES[e.to as CustomerRequestStatus];
   return from&&to?[{at:e.at,text:e.from==='DONE'?`${e.by??'門市人員'}：復原為${to}`:`${e.by??'門市人員'}：${from} → ${to}${e.evidence?`（${e.evidence}）`:''}`}]:[];
  }
  return [{at:e.at,text:`顧客更新需求（原為：${e.summary??''}${e.preferredDate?`，${e.preferredDate.slice(5,7)}/${e.preferredDate.slice(8,10)}`:''}${e.people?`，${e.people} 位`:''}）`}];
 });
}
/** Customer needs the AI relayed: show who and what in the item itself. A verified member's item opens the customer;
 * a LINE customer who is not a member yet has no record to open (the store replies in the LINE Official Account). */
/** The request fields of a reminder item, from the request row (shared by the list and a status change's receipt). */
export function requestState(r:{status:string;revision:number;statusByName:string|null;statusChangedAt:Date|null;history:unknown;createdAt?:Date}){
 const status=(r.status in CUSTOMER_REQUEST_STATUSES?r.status:'PENDING') as CustomerRequestStatus;
 return {requestStatus:status,requestRevision:r.revision,requestStatusByName:r.statusByName,requestStatusAt:r.statusChangedAt?.toISOString()??null,
  ...(status==='DONE'?{requestOutcome:customerRequestOutcome(r.history),requestRestoreTo:customerRequestRestoreStatus(r.history)}:{}),
  requestHistory:requestHistoryLines(r.history),...(r.createdAt?{requestCreatedAt:r.createdAt.toISOString()}:{})};
}
export async function describeCustomerRequests(storeId:string,viewer:{plans:boolean;
 /** Purchases and refunds with their amounts: transaction read access (Codex P1); defaults to `plans`. */ money?:boolean;
 /** M3: the module whose records are checked (every module; steamfoot by default). */ module?:import("@/server/services/store-customer-request-progress").RequestProgressModule},rows:Array<{kind:string;targetId?:string|null;customerName:string}&Pick<StoreNoticeItem,'requestStatus'|'requestRevision'|'requestStatusAt'|'requestStatusByName'|'requestHistory'|'requestOutcome'|'requestRestoreTo'|'requestEvidence'>>){
 const list=rows.filter(n=>n.kind==='REQUEST'&&n.customerName.startsWith('request:'));
 if(!list.length)return;
 // M3 work closure: requests the records show fulfilled close first (system check), so the list shows them closed.
 await import("@/server/services/store-customer-request-autoclose").then(m=>m.closeFulfilledCustomerRequests({storeId,module:viewer.module??'steamfoot',ids:list.map(n=>n.customerName.slice(8))})).catch(()=>undefined);
 const requests=await prisma.storeCustomerRequest.findMany({where:{storeId,id:{in:list.map(n=>n.customerName.slice(8))}},select:{id:true,customerId:true,displayName:true,category:true,summary:true,preferredDate:true,people:true,status:true,statusByName:true,statusChangedAt:true,revision:true,history:true,operations:true,createdAt:true}});
 const byId=new Map(requests.map(r=>[r.id,r]));
 // 建議結案 (M3, every module): read-only, fail-closed; a hint never closes anything.
 const progress=await import("@/server/services/store-customer-request-progress").then(async m=>{const map=await m.customerRequestProgress(storeId,viewer.module??'steamfoot',requests,{plans:viewer.plans,money:viewer.money??viewer.plans});return new Map([...map].map(([id,p])=>[id,m.progressHint(p)]));}).catch(()=>new Map<string,string|null>());
 for(const n of list){
  const r=byId.get(n.customerName.slice(8));
  if(!r){n.customerName='顧客需求（已移除）';n.targetId=null;continue;}
  const label=customerRequestCategoryLabel(r.category);
  const when=[r.preferredDate?`${r.preferredDate.slice(5,7)}/${r.preferredDate.slice(8,10)}`:'',r.people?`${r.people} 位`:''].filter(Boolean).join('・');
  // Never truncated (name ≤60, summary ≤200, date/people short): the item is the full record for non-members.
  n.customerName=`${r.displayName??'LINE 顧客'}${r.customerId?'':'（未綁定會員）'}｜${label}：${r.summary}${when?`（${when}）`:''}`;
  n.targetId=r.customerId;
  Object.assign(n,requestState(r),{requestEvidence:progress.get(r.id)??null});
 }
}
