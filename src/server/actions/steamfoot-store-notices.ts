"use server";
import {readReceivableNoticeState} from '@/server/services/store-receivable-notices';
import {readCustomerRequestNoticeState} from '@/server/services/store-customer-request-notices';
import {noticeWindow} from "@/lib/store-notice-lifecycle";
import {sortOpenRequests} from "@/lib/store-notice-requests";
import {z} from "zod";
import {prisma} from "@/lib/db";
import {requirePermission,requireWritablePermission,checkPermission} from "@/lib/permissions";
import {getActiveStoreForRead,resolveWriteStoreId} from "@/lib/store";
import {getStoreIndustryModule} from "@/lib/industry-module-server";
import {AppError,handleActionError} from "@/lib/errors";
import {recordOperationAudit} from "@/server/services/operation-audit";
import type {StoreNoticeItem,StoreNoticeLoadResult,StoreNoticeMarkResult,StoreNoticeRequestStatusResult} from "@/lib/store-notices";
import {noticeReadStep,withNoticeDiagnostics} from '@/server/services/notice-read-timing';
import {CUSTOMER_REQUEST_CATEGORIES,CUSTOMER_REQUEST_OUTCOMES,CUSTOMER_REQUEST_STATUSES,customerRequestOutcome,customerRequestRestoreStatus,type CustomerRequestStatus} from "@/lib/customer-request-categories";
const id=z.string().min(1).max(100);
/** Open requests listed at the top; more than this is shown as a count (a customer may hold at most five open). */
const OPEN_REQUEST_LIMIT=200;
async function scope(storeId:string,permission:"booking.read"|"booking.update"|"business_hours.manage") {
 const user=permission==="booking.read"?await requirePermission(permission):await requireWritablePermission(permission);
 const current=permission==="booking.read"?await getActiveStoreForRead(user):await resolveWriteStoreId(user);
 if(current!==storeId)throw new AppError("CONFLICT","門市已切換，請重新整理");
 if(await getStoreIndustryModule(storeId)!=="steamfoot")throw new AppError("FORBIDDEN","此通知僅適用蒸足模組");
 return user;
}
/** Requests the store AI handed to the manager point at a booking: show the customer and the
 * request (kept in the audit log), so the item is useful even if its LINE notice was not delivered. */
/** Without an audit entry (e.g. a LINE member with no login account), the request's own identity still says what it is. */
function aiRequestFromKey(key:string){
 const late=/^ai-late:[^:]+:(\d+)/.exec(key);if(late)return `顧客告知約晚到 ${late[1]} 分鐘，請門市安排`;
 if(key.startsWith('ai-late:'))return '顧客告知會晚到，請門市安排';
 const people=/^ai-people-request:[^:]+:(\d+)-(\d+)/.exec(key);if(people)return `顧客希望人數由 ${people[1]} 位改為 ${people[2]} 位，請店長決定`;
 if(key.startsWith('ai-booking:'))return '顧客表示臨時無法前來，請店長決定';
 return '顧客提出預約調整需求，詳情請查看與顧客的對話';
}
async function describeAiManagerRequests(storeId:string,rows:Array<{kind:string;targetId?:string|null;customerName:string}>){
 const ai=rows.filter(n=>n.kind==='SUPPORT'&&n.targetId&&n.customerName.startsWith('eventKey:'));
 if(!ai.length)return;
 const ids=[...new Set(ai.map(n=>n.targetId!))];
 const [bookings,audits]=await Promise.all([
  prisma.booking.findMany({where:{storeId,id:{in:ids}},select:{id:true,customer:{select:{name:true}}}}),
  prisma.auditLog.findMany({where:{storeId,targetType:'Booking',targetId:{in:ids},action:'AUTO_AI_MANAGER_REQUEST'},orderBy:{createdAt:'desc'},select:{targetId:true,summary:true,afterJson:true}}),
 ]);
 const names=new Map(bookings.map(b=>[b.id,b.customer.name]));
 for(const n of ai){
  const key=n.customerName.slice(9);
  const summary=audits.find(a=>a.targetId===n.targetId&&(a.afterJson as {eventKey?:string}|null)?.eventKey===key)?.summary??aiRequestFromKey(key);
  n.customerName=`${names.get(n.targetId!)??'顧客'}${summary?`｜${summary.slice(0,120)}`:''}`;
 }
}
/** 處理歷程 for the expanded item: status changes and the customer's earlier versions, newest first. */
function requestHistoryLines(history:unknown){
 if(!Array.isArray(history))return [];
 return history.slice(-10).reverse().flatMap(h=>{
  if(!h||typeof h!=='object'||typeof (h as {at?:unknown}).at!=='string')return [];
  const e=h as {at:string;kind?:string;from?:string;to?:string;by?:string;outcome?:string;summary?:string;preferredDate?:string|null;people?:number|null};
  if(e.kind==='status'){
   const from=CUSTOMER_REQUEST_STATUSES[e.from as CustomerRequestStatus],to=e.to==='DONE'?CUSTOMER_REQUEST_OUTCOMES[e.outcome==='DISMISSED'?'DISMISSED':'HANDLED']:CUSTOMER_REQUEST_STATUSES[e.to as CustomerRequestStatus];
   return from&&to?[{at:e.at,text:e.from==='DONE'?`${e.by??'門市人員'}：復原為${to}`:`${e.by??'門市人員'}：${from} → ${to}`}]:[];
  }
  return [{at:e.at,text:`顧客更新需求（原為：${e.summary??''}${e.preferredDate?`，${e.preferredDate.slice(5,7)}/${e.preferredDate.slice(8,10)}`:''}${e.people?`，${e.people} 位`:''}）`}];
 });
}
/** Customer needs the AI relayed: show who and what in the item itself. A verified member's item opens the customer;
 * a LINE customer who is not a member yet has no record to open (the store replies in the LINE Official Account). */
/** The request fields of a reminder item, from the request row (shared by the list and a status change's receipt). */
function requestState(r:{status:string;revision:number;statusByName:string|null;statusChangedAt:Date|null;history:unknown;createdAt?:Date}){
 const status=(r.status in CUSTOMER_REQUEST_STATUSES?r.status:'PENDING') as CustomerRequestStatus;
 return {requestStatus:status,requestRevision:r.revision,requestStatusByName:r.statusByName,requestStatusAt:r.statusChangedAt?.toISOString()??null,
  ...(status==='DONE'?{requestOutcome:customerRequestOutcome(r.history),requestRestoreTo:customerRequestRestoreStatus(r.history)}:{}),
  requestHistory:requestHistoryLines(r.history),...(r.createdAt?{requestCreatedAt:r.createdAt.toISOString()}:{})};
}
async function describeCustomerRequests(storeId:string,viewer:{plans:boolean},rows:Array<{kind:string;targetId?:string|null;customerName:string}&Pick<StoreNoticeItem,'requestStatus'|'requestRevision'|'requestStatusAt'|'requestStatusByName'|'requestHistory'|'requestOutcome'|'requestRestoreTo'|'requestEvidence'>>){
 const list=rows.filter(n=>n.kind==='REQUEST'&&n.customerName.startsWith('request:'));
 if(!list.length)return;
 const requests=await prisma.storeCustomerRequest.findMany({where:{storeId,id:{in:list.map(n=>n.customerName.slice(8))}},select:{id:true,customerId:true,displayName:true,category:true,summary:true,preferredDate:true,people:true,status:true,statusByName:true,statusChangedAt:true,revision:true,history:true,createdAt:true}});
 const byId=new Map(requests.map(r=>[r.id,r]));
 // 建議結案: read-only, fail-closed; a hint never closes anything.
 const evidence=await import("@/server/services/store-customer-request-evidence").then(m=>m.customerRequestClosureEvidence(storeId,requests,prisma,new Date(),viewer)).catch(()=>new Map<string,string>());
 for(const n of list){
  const r=byId.get(n.customerName.slice(8));
  if(!r){n.customerName='顧客需求（已移除）';n.targetId=null;continue;}
  const label=(CUSTOMER_REQUEST_CATEGORIES as Record<string,string>)[r.category]??'顧客需求';
  const when=[r.preferredDate?`${r.preferredDate.slice(5,7)}/${r.preferredDate.slice(8,10)}`:'',r.people?`${r.people} 位`:''].filter(Boolean).join('・');
  // Never truncated (name ≤60, summary ≤200, date/people short): the item is the full record for non-members.
  n.customerName=`${r.displayName??'LINE 顧客'}${r.customerId?'':'（未綁定會員）'}｜${label}：${r.summary}${when?`（${when}）`:''}`;
  n.targetId=r.customerId;
  Object.assign(n,requestState(r),{requestEvidence:evidence.get(r.id)??null});
 }
}
export async function loadSteamfootStoreNotices(input:unknown):Promise<StoreNoticeLoadResult> {
 return withNoticeDiagnostics(()=>readSteamfootStoreNotices(input));
}
async function readSteamfootStoreNotices(input:unknown):Promise<StoreNoticeLoadResult> {
 try {
  const d=z.object({storeId:id,handled:z.boolean(),summaryOnly:z.boolean().default(false),offset:z.number().int().min(0).max(100000).default(0)}).parse(input);const window=noticeWindow(d.handled);
  const user=await noticeReadStep('access',()=>scope(d.storeId,"booking.read"));
  const receivables=await readReceivableNoticeState(prisma,d.storeId,'steamfoot',window.now),receivableIds=[...receivables.keys()].map(id=>id.slice(8));
  const requests=await readCustomerRequestNoticeState(d.storeId,window.retainedAfter);
  if(d.summaryOnly){
   const totals=await noticeReadStep('count_query',()=>prisma.$queryRaw<Array<{count:number;latest:Date|null}>>`SELECT count(*)::int AS count,max("publishedAt") AS latest FROM (SELECT "publishedAt" FROM public."SteamfootStoreNotice" WHERE "storeId"=${d.storeId} AND kind NOT IN ('COMPLETE','NO_SHOW','RESTORE') AND "readAt" IS NULL AND "publishedAt">${window.retainedAfter} AND "publishedAt"<=${window.now} UNION ALL SELECT "publishedAt" FROM public."DigitalManagerNotice" WHERE "storeId"=${d.storeId} AND "handledAt" IS NULL AND ("eventType"<>'OUTSTANDING_PAYMENT' OR id=ANY(${receivableIds}::text[])) AND ("eventType" IN ('OUTSTANDING_PAYMENT','DIGITAL_BUTLER_LEAD_CREATED','HUMAN_SUPPORT_REQUESTED','HUMAN_SUPPORT_FINAL_REMINDER','VIP_INTEREST','INCOMPLETE_SERVICE_REMINDER','DAILY_ACTION_DIGEST','CUSTOMER_REQUEST') OR ("eventType"='TRANSFER_PENDING_CONFIRMATION' AND "eventKey" LIKE 'pending-payment:%')) AND "publishedAt"<=${window.now} AND (id=ANY(${requests.open}::text[]) OR ("eventType"<>'CUSTOMER_REQUEST' AND "readAt" IS NULL AND "publishedAt">${window.retainedAfter}))) AS pending`);
   return {success:true,storeId:d.storeId,enabled:true,items:[],count:totals[0]?.count??0,latestAt:totals[0]?.latest?.toISOString()??null,canHandle:false,more:false};
  }
  const child=user.role!=="ADMIN"&&user.storeId!==d.storeId;
  type Row=Omit<StoreNoticeItem,"startsAt"|"previousStartsAt"|"handledAt"|"createdAt"|"updatedAt">&{startsAt:Date;previousStartsAt:Date|null;handledAt:Date|null;createdAt:Date;updatedAt:Date;publishedAt?:Date};
  // 顧客需求置頂: every open request (待處理／處理中) of the store, apart from the paged list and never limited by read state
  // or the notice retention; closed ones stay in history (Reminder Center 減法優化).
  const openRequestRows=d.handled||!requests.open.length?Promise.resolve([] as Row[]):prisma.$queryRaw<Row[]>`SELECT 'digital:'||id AS id,'REQUEST' AS kind,"targetId",'request:'||"targetId" AS "customerName",''::text AS "courseName",''::text AS "coachName",NULL::text AS "previousCoachName","createdAt" AS "startsAt",NULL::timestamptz AS "previousStartsAt",1 AS "affectedCount",'{}'::jsonb AS details,"readAt" AS "handledAt","readByName" AS "handledByName",revision,"createdAt","updatedAt","publishedAt" FROM public."DigitalManagerNotice" WHERE "storeId"=${d.storeId} AND "eventType"='CUSTOMER_REQUEST' AND "handledAt" IS NULL AND id=ANY(${requests.open}::text[]) AND "publishedAt"<=${window.through} ORDER BY "createdAt" DESC LIMIT ${OPEN_REQUEST_LIMIT}`;
  const [rows,totals,canHandle,canPayment,canCustomers,canReceivableRead,canWallet,openRows]=await Promise.all([
   prisma.$queryRaw<Row[]>`SELECT * FROM (
 (
    SELECT id,kind,"bookingId" AS "targetId","customerName","serviceName" AS "courseName","staffName" AS "coachName","previousStaffName" AS "previousCoachName","startsAt","previousStartsAt","affectedCount",details,"readAt" AS "handledAt","readByName" AS "handledByName",revision,"createdAt","updatedAt","publishedAt" FROM public."SteamfootStoreNotice" WHERE "storeId"=${d.storeId} AND kind NOT IN ('COMPLETE','NO_SHOW','RESTORE') AND "publishedAt">${window.after} AND "publishedAt"<=${window.through} AND ((${!d.handled} AND "readAt" IS NULL) OR (${d.handled} AND ("readAt" IS NOT NULL OR "publishedAt"<=${window.latestAfter}))) ORDER BY "publishedAt" DESC,id DESC LIMIT ${d.offset+51}
    ) UNION ALL ( SELECT 'digital:'||id AS id,CASE "eventType" WHEN 'OUTSTANDING_PAYMENT' THEN 'RECEIVABLE' WHEN 'TRANSFER_PENDING_CONFIRMATION' THEN 'PAYMENT' WHEN 'DIGITAL_BUTLER_LEAD_CREATED' THEN 'LEAD' WHEN 'VIP_INTEREST' THEN 'VIP' WHEN 'INCOMPLETE_SERVICE_REMINDER' THEN 'REMINDER' WHEN 'DAILY_ACTION_DIGEST' THEN 'DIGEST' WHEN 'CUSTOMER_REQUEST' THEN 'REQUEST' ELSE 'SUPPORT' END,CASE WHEN "eventType"='HUMAN_SUPPORT_REQUESTED' AND "eventKey" LIKE 'ai-%' THEN "targetId" WHEN "eventType"='CUSTOMER_REQUEST' THEN "targetId" END,CASE WHEN "eventType"='HUMAN_SUPPORT_REQUESTED' AND "eventKey" LIKE 'ai-%' THEN 'eventKey:'||"eventKey" WHEN "eventType"='CUSTOMER_REQUEST' THEN 'request:'||"targetId" ELSE CASE "eventType" WHEN 'OUTSTANDING_PAYMENT' THEN '顧客' WHEN 'TRANSFER_PENDING_CONFIRMATION' THEN '方案付款' WHEN 'DIGITAL_BUTLER_LEAD_CREATED' THEN '顧客詢問' WHEN 'VIP_INTEREST' THEN '續購需求' WHEN 'INCOMPLETE_SERVICE_REMINDER' THEN '服務未完成' WHEN 'DAILY_ACTION_DIGEST' THEN '門市' ELSE '真人客服' END END,''::text,''::text,NULL::text,"createdAt",NULL::timestamptz,1,'{}'::jsonb,"readAt" AS "handledAt","readByName" AS "handledByName",revision,"createdAt","updatedAt","publishedAt" FROM public."DigitalManagerNotice" WHERE "storeId"=${d.storeId} AND "handledAt" IS NULL AND ("eventType"<>'OUTSTANDING_PAYMENT' OR id=ANY(${receivableIds}::text[])) AND ("eventType" IN ('OUTSTANDING_PAYMENT','DIGITAL_BUTLER_LEAD_CREATED','HUMAN_SUPPORT_REQUESTED','HUMAN_SUPPORT_FINAL_REMINDER','VIP_INTEREST','INCOMPLETE_SERVICE_REMINDER','DAILY_ACTION_DIGEST','CUSTOMER_REQUEST') OR ("eventType"='TRANSFER_PENDING_CONFIRMATION' AND "eventKey" LIKE 'pending-payment:%')) AND "publishedAt"<=${window.through} AND (CASE WHEN id=ANY(${requests.open}::text[]) THEN false WHEN "eventType"='CUSTOMER_REQUEST' THEN ${d.handled} AND ("publishedAt">${window.after} OR id=ANY(${requests.done}::text[])) ELSE "publishedAt">${window.after} AND ((${!d.handled} AND "readAt" IS NULL) OR (${d.handled} AND ("readAt" IS NOT NULL OR "publishedAt"<=${window.latestAfter}))) END) ORDER BY "publishedAt" DESC,id DESC LIMIT ${d.offset+51}
   )
 ) AS notices ORDER BY "publishedAt" DESC,id DESC OFFSET ${d.offset} LIMIT 51`,
   prisma.$queryRaw<Array<{count:number;latest:Date|null}>>`SELECT count(*)::int AS count,max("publishedAt") AS latest FROM (SELECT "publishedAt" FROM public."SteamfootStoreNotice" WHERE "storeId"=${d.storeId} AND kind NOT IN ('COMPLETE','NO_SHOW','RESTORE') AND "readAt" IS NULL AND "publishedAt">${window.retainedAfter} AND "publishedAt"<=${window.now} UNION ALL SELECT "publishedAt" FROM public."DigitalManagerNotice" WHERE "storeId"=${d.storeId} AND "handledAt" IS NULL AND ("eventType"<>'OUTSTANDING_PAYMENT' OR id=ANY(${receivableIds}::text[])) AND ("eventType" IN ('OUTSTANDING_PAYMENT','DIGITAL_BUTLER_LEAD_CREATED','HUMAN_SUPPORT_REQUESTED','HUMAN_SUPPORT_FINAL_REMINDER','VIP_INTEREST','INCOMPLETE_SERVICE_REMINDER','DAILY_ACTION_DIGEST','CUSTOMER_REQUEST') OR ("eventType"='TRANSFER_PENDING_CONFIRMATION' AND "eventKey" LIKE 'pending-payment:%')) AND "publishedAt"<=${window.now} AND (id=ANY(${requests.open}::text[]) OR ("eventType"<>'CUSTOMER_REQUEST' AND "readAt" IS NULL AND "publishedAt">${window.retainedAfter}))) AS pending`,
   child?Promise.resolve(false):checkPermission(user.role,user.staffId,"booking.update"),
   child?Promise.resolve(false):checkPermission(user.role,user.staffId,"transaction.create"),
   child?Promise.resolve(false):checkPermission(user.role,user.staffId,"customer.read"),
   child?Promise.resolve(false):checkPermission(user.role,user.staffId,"transaction.read"),
   // 建議結案 for a plan extension shows the plan and its expiry dates: only with plan read access (Codex P1).
   child?Promise.resolve(false):checkPermission(user.role,user.staffId,"wallet.read"),
   openRequestRows
  ]);
  await describeAiManagerRequests(d.storeId,rows);
  await describeCustomerRequests(d.storeId,{plans:canWallet},[...rows,...openRows]);
  const item=(n:Row):StoreNoticeItem=>({...n,targetId:n.kind==='RECEIVABLE'&&canReceivableRead?receivables.get(n.id)?.targetId:n.targetId,amountDue:n.kind==='RECEIVABLE'&&canReceivableRead?receivables.get(n.id)?.amount:undefined,customerName:n.kind==='RECEIVABLE'&&canReceivableRead?receivables.get(n.id)?.customerName??'顧客':n.customerName,canViewCourse:n.kind==='RECEIVABLE'?canReceivableRead:n.kind==='PAYMENT'?canPayment:n.kind==='LEAD'||n.kind==='SUPPORT'||n.kind==='VIP'?canCustomers:n.kind==='REQUEST'?canCustomers&&!!n.targetId:n.kind==='REMINDER'||n.kind==='DIGEST'?!child:true,startsAt:n.startsAt.toISOString(),previousStartsAt:n.previousStartsAt?.toISOString()??null,handledAt:n.handledAt?.toISOString()??null,createdAt:n.createdAt.toISOString(),updatedAt:n.updatedAt.toISOString(),publishedAt:(n.publishedAt??n.createdAt).toISOString()});
  // A request removed meanwhile (describeCustomerRequests found no row) is not an open request.
  const open=sortOpenRequests(openRows.map(item).filter(n=>n.requestStatus&&n.requestStatus!=='DONE'));
  return {success:true,storeId:d.storeId,enabled:true,count:totals[0]?.count??0,latestAt:totals[0]?.latest?.toISOString()??null,canHandle,more:rows.length>50,items:rows.slice(0,50).map(item),
   ...(d.handled?{}:{requests:open,requestCount:openRows.length>=OPEN_REQUEST_LIMIT?Math.max(open.length,requests.open.length):open.length})};
 }catch(e){const r=handleActionError(e);return {success:false,error:r.success?"操作失敗":r.error};}
}
export async function loadSteamfootVipNoticeTarget(input:unknown) {
 try {
  const d=z.object({storeId:id,id:id}).parse(input),user=await scope(d.storeId,"booking.read");
  if(user.role!=="ADMIN"&&user.storeId!==d.storeId)throw new AppError("FORBIDDEN","請切換至本店操作");
  if(!await checkPermission(user.role,user.staffId,"customer.read"))throw new AppError("FORBIDDEN","需要顧客查閱權限");
  if(!d.id.startsWith("digital:"))throw new AppError("NOT_FOUND","找不到通知");
  const rows=await prisma.$queryRaw<Array<{id:string;kind:'customer'|'lead'}>>`SELECT c.id,'customer'::text AS kind FROM public."DigitalManagerNotice" n JOIN public."Customer" c ON c.id=n."targetId" AND c."storeId"=n."storeId" AND c."mergedIntoCustomerId" IS NULL WHERE n.id=${d.id.slice(8)} AND n."storeId"=${d.storeId} AND n."eventType"='VIP_INTEREST' AND n."eventKey" LIKE 'vip-interest:%'
   UNION ALL SELECT l.id,'lead'::text AS kind FROM public."DigitalManagerNotice" n JOIN public."DigitalButlerLead" l ON l.id=n."targetId" AND l."storeId"=n."storeId" WHERE n.id=${d.id.slice(8)} AND n."storeId"=${d.storeId} AND n."eventType"='VIP_INTEREST' AND n."eventKey" LIKE 'renewal-interest:%'`;
  if(!rows[0])throw new AppError("NOT_FOUND","找不到本店顧客");
  return {success:true as const,storeId:d.storeId,data:{id:rows[0].id,kind:rows[0].kind}};
 }catch(e){const r=handleActionError(e);return {success:false as const,error:r.success?"通知讀取失敗":r.error};}
}
export async function loadSteamfootReminderTarget(input:unknown) {
 try {
  const d=z.object({storeId:id,id:id}).parse(input);await scope(d.storeId,"booking.read");
  if(!d.id.startsWith("digital:"))throw new AppError("NOT_FOUND","找不到通知");
  const rows=await prisma.$queryRaw<Array<{id:string}>>`SELECT b.id FROM public."DigitalManagerNotice" n JOIN public."Booking" b ON b.id=n."targetId" AND b."storeId"=n."storeId" WHERE n.id=${d.id.slice(8)} AND n."storeId"=${d.storeId} AND n."eventType"='INCOMPLETE_SERVICE_REMINDER' AND n."eventKey" LIKE 'incomplete-service-reminder:%'`;
  if(!rows[0])throw new AppError("NOT_FOUND","找不到本店預約");
  return {success:true as const,storeId:d.storeId,data:{id:rows[0].id}};
 }catch(e){const r=handleActionError(e);return {success:false as const,error:r.success?"通知讀取失敗":r.error};}
}
export async function markSteamfootStoreNotice(input:unknown):Promise<StoreNoticeMarkResult> {
 try {
  const d=z.object({storeId:id,id,handled:z.boolean(),revision:z.number().int().nonnegative()}).parse(input);const window=noticeWindow(d.handled);
  const user=await scope(d.storeId,"booking.update");
  const openRequests=d.id.startsWith('digital:')?(await readCustomerRequestNoticeState(d.storeId,window.retainedAfter)).open:[];
  const data=await prisma.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM public."Store" WHERE id=${d.storeId} FOR UPDATE`;
   const digital=d.id.startsWith('digital:'),actualId=digital?d.id.slice(8):d.id;
   const rows=digital?await tx.$queryRaw<Array<{id:string;revision:number;handledAt:Date|null;handledByName:string|null}>>`UPDATE public."DigitalManagerNotice" SET "readAt"=${d.handled?new Date():null},"readById"=${d.handled?user.id:null},"readByName"=${d.handled?user.name??"門市人員":null},revision=revision+1,"updatedAt"=now() WHERE "storeId"=${d.storeId} AND id=${actualId} AND ("eventType" IN ('OUTSTANDING_PAYMENT','DIGITAL_BUTLER_LEAD_CREATED','HUMAN_SUPPORT_REQUESTED','HUMAN_SUPPORT_FINAL_REMINDER','VIP_INTEREST','INCOMPLETE_SERVICE_REMINDER','DAILY_ACTION_DIGEST','CUSTOMER_REQUEST') OR ("eventType"='TRANSFER_PENDING_CONFIRMATION' AND "eventKey" LIKE 'pending-payment:%')) AND revision=${d.revision} AND ("publishedAt">${window.retainedAfter} OR id=ANY(${openRequests}::text[])) AND "publishedAt"<=${window.now} RETURNING id,revision,"readAt" AS "handledAt","readByName" AS "handledByName"`:await tx.$queryRaw<Array<{id:string;revision:number;handledAt:Date|null;handledByName:string|null}>>`UPDATE public."SteamfootStoreNotice" SET "readAt"=${d.handled?new Date():null},"readById"=${d.handled?user.id:null},"readByName"=${d.handled?user.name??"門市人員":null},revision=revision+1,"updatedAt"=now() WHERE "storeId"=${d.storeId} AND id=${actualId} AND revision=${d.revision} AND "publishedAt">${window.retainedAfter} AND "publishedAt"<=${window.now} RETURNING id,revision,"readAt" AS "handledAt","readByName" AS "handledByName"`;
   const saved=rows[0];if(!saved)throw new AppError("CONFLICT","通知已更新，請重新確認");
   await recordOperationAudit({actorUserId:user.id,actorNameSnapshot:user.name,storeId:d.storeId,module:"STEAM",targetType:digital?"DigitalManagerNotice":"SteamfootStoreNotice",targetId:actualId,action:d.handled?"HANDLE_NOTICE":"REOPEN_NOTICE",summary:d.handled?"標記門市訊息已讀":"恢復門市訊息未讀"},tx);
   return {...saved,id:digital?`digital:${saved.id}`:saved.id,handledAt:saved.handledAt?.toISOString()??null};
  });
  return {success:true,storeId:d.storeId,data};
 }catch(e){const r=handleActionError(e);return {success:false,error:r.success?"操作失敗":r.error};}
}
export async function saveSteamfootNoticeSetting(input:unknown) {
 try {
  const d=z.object({storeId:id,enabled:z.boolean(),previous:z.boolean()}).parse(input);
  await scope(d.storeId,"business_hours.manage");
  throw new AppError("VALIDATION","門市通知持續接收；提示音可在小鈴噹內調整");
 }catch(e){return handleActionError(e);}
}

/** Marks all pages in this store together; leaves bookings and delivery settings intact. */
export async function markAllSteamfootStoreNotices(input:unknown) {
 try {
 const d=z.object({storeId:id}).parse(input);const window=noticeWindow(false);
 const user=await scope(d.storeId,"booking.update");
 const count=await prisma.$transaction(async tx=>{
 await tx.$queryRaw`SELECT id FROM public."Store" WHERE id=${d.storeId} FOR UPDATE`;
 const rows0=await tx.$executeRaw`UPDATE public."SteamfootStoreNotice" SET "readAt"=now(),"readById"=${user.id},"readByName"=${user.name??"門市人員"},revision=revision+1,"updatedAt"=now() WHERE "storeId"=${d.storeId} AND "readAt" IS NULL AND "publishedAt">${window.retainedAfter} AND "publishedAt"<=${window.now}`;
 const rows1=await tx.$executeRaw`UPDATE public."DigitalManagerNotice" SET "readAt"=now(),"readById"=${user.id},"readByName"=${user.name??"門市人員"},revision=revision+1,"updatedAt"=now() WHERE "storeId"=${d.storeId} AND ("eventType" IN ('OUTSTANDING_PAYMENT','DIGITAL_BUTLER_LEAD_CREATED','HUMAN_SUPPORT_REQUESTED','HUMAN_SUPPORT_FINAL_REMINDER','VIP_INTEREST','INCOMPLETE_SERVICE_REMINDER','DAILY_ACTION_DIGEST','CUSTOMER_REQUEST') OR ("eventType"='TRANSFER_PENDING_CONFIRMATION' AND "eventKey" LIKE 'pending-payment:%')) AND "readAt" IS NULL AND "publishedAt">${window.retainedAfter} AND "publishedAt"<=${window.now}`;
 // Read state only: open customer requests stay in 最新消息 until staff complete them.
 await recordOperationAudit({actorUserId:user.id,actorNameSnapshot:user.name,storeId:d.storeId,module:"STEAM",targetType:"SteamfootStoreNotice",targetId:d.storeId,action:"HANDLE_ALL_NOTICES",summary:"全部標為已讀"},tx);
 return rows0+rows1;
 });
 return {success:true as const,storeId:d.storeId,count};
 }catch(e){const r=handleActionError(e);return {success:false as const,error:r.success?"操作失敗":r.error};}
}

/** 待處理 / 處理中 / 已結案（已處理・無需處理）/ 復原 for a customer request, from its reminder item (same permission as handling reminders). */
export async function setSteamfootCustomerRequestStatus(input:unknown):Promise<StoreNoticeRequestStatusResult> {
 try {
  const d=z.object({storeId:id,id,status:z.enum(['PENDING','IN_PROGRESS','DONE']),outcome:z.enum(['HANDLED','DISMISSED']).optional(),revision:z.number().int().nonnegative()}).parse(input);
  if(!d.id.startsWith('digital:'))throw new AppError("NOT_FOUND","找不到顧客需求");
  const user=await scope(d.storeId,"booking.update");
  const {setCustomerRequestStatus}=await import("@/server/services/store-customer-requests");
  const r=await setCustomerRequestStatus({storeId:d.storeId,noticeId:d.id.slice(8),status:d.status,outcome:d.outcome,revision:d.revision,actor:{id:user.id,name:user.name??null}});
  if(!r.ok)throw new AppError(r.error==="NOT_FOUND"?"NOT_FOUND":"CONFLICT",r.error==="NOT_FOUND"?"找不到顧客需求":"顧客需求已更新，請重新確認");
  // A closed or reopened request carries no 建議結案 hint until the list is read again.
  return {success:true,storeId:d.storeId,data:{id:d.id,...requestState({status:r.status,revision:r.revision,statusByName:r.statusByName,statusChangedAt:r.statusChangedAt,history:r.history}),requestEvidence:null}};
 }catch(e){const r=handleActionError(e);return {success:false,error:r.success?"操作失敗":r.error};}
}
