'use server';
import {readReceivableNoticeState} from '@/server/services/store-receivable-notices';
import {noticeWindow} from "@/lib/store-notice-lifecycle";
import {z} from 'zod';
import {beautyPrisma} from '@/lib/beauty-db';
import {beautyManager,beautyTransaction,audit} from '@/server/beauty/access';
import {getCurrentUser} from '@/lib/session';
import {hasStoreFeature} from '@/lib/feature-gate';
import {FEATURES} from '@/lib/feature-flags';
import {checkPermission} from '@/lib/permissions';
import {resolveStoreViewContextFromCookie} from '@/lib/store-view-context-server';
import {isReadOnlyStoreTarget} from '@/lib/store-read-only';
import {AppError,handleActionError} from '@/lib/errors';
import {toLocalDateStr} from '@/lib/date-utils';
import type {StoreNoticeItem,StoreNoticeLoadResult,StoreNoticeMarkResult} from '@/lib/store-notices';
import {noticeReadStep,withNoticeDiagnostics} from '@/server/services/notice-read-timing';
import type {StoreNoticeRequestStatusResult} from '@/lib/store-notices';
import {prisma} from '@/lib/db';
import {recordOperationAudit} from '@/server/services/operation-audit';
import {readCustomerRequestNoticeState} from '@/server/services/store-customer-request-notices';
import {describeCustomerRequests} from '@/server/services/store-customer-request-items';
import {storeOperationModule} from '@/server/services/store-operation-module';
import {CUSTOMER_REQUEST_NOTICE_PATTERNS,changeCustomerRequestStatus,classifyDigitalNotices,customerRequestStatusInput,markAllDigitalManagerNotices,markDigitalManagerNotice,mergeNoticePage,moduleNoticePatterns,noticeTotals,pinnedRequests,readCustomerRequestNotices} from '@/server/services/store-notice-center';
const key=z.string().min(1).max(100);
const failure=(e:unknown)=>{const r=handleActionError(e);return {success:false as const,error:r.success?'操作失敗':r.error};};
async function reader(storeId:string){
 const a=await beautyManager('booking.read');if(a.storeId!==storeId)throw new AppError('FORBIDDEN','門市已切換');
 const user=await getCurrentUser();if(!user)throw new AppError('FORBIDDEN','請重新登入');
 const [view,customer,staff,edit,finance]=await Promise.all([resolveStoreViewContextFromCookie(user),checkPermission(user.role,user.staffId,'customer.read'),checkPermission(user.role,user.staffId,'staff.view'),checkPermission(user.role,user.staffId,'booking.update'),checkPermission(user.role,user.staffId,'transaction.read')]);
 const [customerFeature,staffFeature]=await Promise.all([hasStoreFeature(a.storeId,FEATURES.CUSTOMER_MANAGEMENT),hasStoreFeature(a.storeId,FEATURES.STAFF_MANAGEMENT)]);
 return {a,customer:customer&&customerFeature,staff:staff&&staffFeature,finance:finance&&!view?.isViewMode&&!isReadOnlyStoreTarget(user,a.storeId),canHandle:edit&&!view?.isViewMode&&!isReadOnlyStoreTarget(user,a.storeId)};
}
export async function loadBeautyStoreNotices(input:unknown):Promise<StoreNoticeLoadResult>{
 return withNoticeDiagnostics(()=>readBeautyStoreNotices(input));
}
async function readBeautyStoreNotices(input:unknown):Promise<StoreNoticeLoadResult>{
 try{const d=z.object({storeId:key,handled:z.boolean(),summaryOnly:z.boolean().default(false),offset:z.number().int().min(0).max(100000).default(0)}).parse(input),scope=await noticeReadStep('access',()=>reader(d.storeId)),storeId=scope.a.storeId,window=noticeWindow(d.handled);
 const receivables=await readReceivableNoticeState(beautyPrisma,storeId,'beauty',window.now),receivableIds=[...receivables.keys()].map(id=>id.slice(8));
 // 顧客需求 (shared with every module) are read through the main client: Beauty's runtime role only sees Beauty events.
 const requests=await noticeReadStep('requests',()=>readCustomerRequestNoticeState(storeId,window.retainedAfter,window.now)),events=moduleNoticePatterns('beauty');
 const countRows=await noticeReadStep('count_query',()=>beautyPrisma.$queryRaw<{count:number;latest:Date|null}[]>`SELECT COUNT(*)::int AS count,max("publishedAt") AS latest FROM (SELECT "publishedAt" FROM "CourseStoreNotice" WHERE "storeId"=${storeId} AND kind NOT IN ('COMPLETE','NO_SHOW','RESTORE') AND "subjectKey" LIKE 'beauty:%' AND "readAt" IS NULL AND "publishedAt">${window.retainedAfter} AND "publishedAt"<=${window.now} UNION ALL SELECT "publishedAt" FROM "DigitalManagerNotice" WHERE "storeId"=${storeId} AND "handledAt" IS NULL AND ("eventType"<>'OUTSTANDING_PAYMENT' OR id=ANY(${receivableIds}::text[])) AND ("eventType"||':'||"eventKey") LIKE ANY(${events}::text[]) AND "readAt" IS NULL AND "publishedAt">${window.retainedAfter} AND "publishedAt"<=${window.now}) AS pending`);
 const totals=noticeTotals(countRows[0],requests);
 if(d.summaryOnly)return {success:true,storeId,enabled:true,items:[],...totals,canHandle:false,more:false};
 type Row=Omit<StoreNoticeItem,'startsAt'|'previousStartsAt'|'handledAt'|'createdAt'|'updatedAt'|'targetId'>&{targetId?:string|null;eventType?:string|null;eventKey?:string|null;startsAt:Date;previousStartsAt:Date|null;handledAt:Date|null;createdAt:Date;updatedAt:Date;publishedAt?:Date};
 const [moduleRows,requestRows]=await Promise.all([beautyPrisma.$queryRaw<Row[]>`SELECT * FROM (
 (
 SELECT id,kind,NULL::text AS "eventType",NULL::text AS "eventKey",NULL::text AS "targetId","customerName","courseName","coachName","previousCoachName","startsAt","previousStartsAt","affectedCount",details,"readAt" AS "handledAt","readByName" AS "handledByName",revision,"createdAt","updatedAt","publishedAt" FROM "CourseStoreNotice" WHERE "storeId"=${storeId} AND kind NOT IN ('COMPLETE','NO_SHOW','RESTORE') AND "subjectKey" LIKE 'beauty:%' AND "publishedAt">${window.after} AND "publishedAt"<=${window.through} AND ((${!d.handled} AND "readAt" IS NULL) OR (${d.handled} AND ("readAt" IS NOT NULL OR "publishedAt"<=${window.latestAfter}))) ORDER BY "publishedAt" DESC,id DESC LIMIT ${d.offset+51}
 ) UNION ALL ( SELECT 'digital:'||id AS id,NULL::text AS kind,"eventType","eventKey","targetId",''::text,''::text,''::text,NULL::text,"createdAt",NULL::timestamptz,1,'{}'::jsonb,"readAt" AS "handledAt","readByName" AS "handledByName",revision,"createdAt","updatedAt","publishedAt" FROM "DigitalManagerNotice" WHERE "storeId"=${storeId} AND "handledAt" IS NULL AND ("eventType"<>'OUTSTANDING_PAYMENT' OR id=ANY(${receivableIds}::text[])) AND ("eventType"||':'||"eventKey") LIKE ANY(${events}::text[]) AND "publishedAt">${window.after} AND "publishedAt"<=${window.through} AND ((${!d.handled} AND "readAt" IS NULL) OR (${d.handled} AND ("readAt" IS NOT NULL OR "publishedAt"<=${window.latestAfter}))) ORDER BY "publishedAt" DESC,id DESC LIMIT ${d.offset+51}
 )
 ) AS notices ORDER BY "publishedAt" DESC,id DESC LIMIT ${d.offset+51}`,readCustomerRequestNotices(storeId,{handled:d.handled,offset:d.offset,window,requests})]);
 const rows=mergeNoticePage(classifyDigitalNotices('beauty',moduleRows),requestRows.history as Row[],d.offset),openRows=requestRows.pinned as Row[];
 await describeCustomerRequests(storeId,{plans:scope.finance,module:'beauty'},[...rows,...openRows]);
 const shown=(r:Row):StoreNoticeItem=>({...r,targetId:r.kind==='REQUEST'?r.targetId??undefined:undefined,customerName:r.kind==='RECEIVABLE'&&scope.finance?receivables.get(r.id)?.customerName??'顧客':r.id.startsWith('digital:')?r.customerName:scope.customer?r.customerName:'顧客',coachName:r.id.startsWith('digital:')?'':scope.staff?r.coachName:'技師',previousCoachName:scope.staff?r.previousCoachName:null,details:{},amountDue:r.kind==='RECEIVABLE'&&scope.finance?receivables.get(r.id)?.amount:undefined,canViewCourse:r.kind==='RECEIVABLE'?scope.finance:r.kind==='PAYMENT'?scope.finance:r.kind==='REMINDER'?scope.customer:r.kind==='DIGEST'?scope.canHandle:r.kind==='REQUEST'?scope.customer&&!!r.targetId:scope.customer,startsAt:r.startsAt.toISOString(),previousStartsAt:r.previousStartsAt?.toISOString()??null,handledAt:r.handledAt?.toISOString()??null,handledByName:scope.staff?r.handledByName:null,createdAt:r.createdAt.toISOString(),updatedAt:r.updatedAt.toISOString(),publishedAt:(r.publishedAt??r.createdAt).toISOString()});
 // Beauty shows customer details only to customer readers: a request then keeps its status but not who or what.
 const item=(r:Row):StoreNoticeItem=>{const v=shown(r);return r.kind==='REQUEST'&&!scope.customer?{...v,customerName:'顧客需求',targetId:undefined,requestHistory:undefined,requestEvidence:null,canViewCourse:false}:v;};
 return {success:true,storeId,enabled:true,...totals,canHandle:scope.canHandle,more:rows.length>50,items:rows.slice(0,50).map(item),
  ...(d.handled?{}:pinnedRequests(openRows.map(item),openRows.length,requests))};
 }catch(e){return failure(e);}
}
/** A customer request's reminder item: read state through the main client (Beauty's runtime role never sees requests). */
async function markBeautyRequestNotice(a:{storeId:string;userId:string|null;name?:string|null},d:{id:string;handled:boolean;revision:number},openRequests:string[],window:ReturnType<typeof noticeWindow>){
 const actorId=a.userId;if(!actorId)throw new AppError('FORBIDDEN','請重新登入');
 // Resolved before the transaction: the main client has one connection, held by the transaction.
 const auditModule=await storeOperationModule(a.storeId);
 return prisma.$transaction(async tx=>{
  const saved=await markDigitalManagerNotice(tx,{storeId:a.storeId,id:d.id,handled:d.handled,revision:d.revision,actorId,actorName:a.name??'店家人員',patterns:CUSTOMER_REQUEST_NOTICE_PATTERNS,openRequests,window});
  if(!saved)throw new AppError('CONFLICT','通知已更新或不屬於本店，請重新確認');
  await recordOperationAudit({actorUserId:actorId,actorNameSnapshot:a.name??null,storeId:a.storeId,module:auditModule,targetType:'DigitalManagerNotice',targetId:saved.id,action:d.handled?'HANDLE_NOTICE':'REOPEN_NOTICE',summary:d.handled?'標記門市訊息已讀':'恢復門市訊息未讀'},tx);
  return saved;
 });
}
export async function markBeautyStoreNotice(input:unknown):Promise<StoreNoticeMarkResult>{
 try{const d=z.object({storeId:key,id:key,handled:z.boolean(),revision:z.number().int().nonnegative()}).parse(input),a=await beautyManager('booking.update',true),window=noticeWindow(false);if(a.storeId!==d.storeId)throw new AppError('FORBIDDEN','門市已切換');
 const digital=d.id.startsWith('digital:'),actualId=digital?d.id.slice(8):d.id;
 if(digital){
  const requests=await readCustomerRequestNoticeState(a.storeId,window.retainedAfter,window.now);
  if(requests.open.includes(actualId)||requests.done.includes(actualId)){
   const saved=await markBeautyRequestNotice(a,{id:actualId,handled:d.handled,revision:d.revision},requests.open,window);
   return {success:true,storeId:a.storeId,data:{...saved,id:d.id,handledAt:saved.handledAt?.toISOString()??null}};
  }
 }
 const data=await beautyTransaction(a,async tx=>{
 const rows=digital?[await markDigitalManagerNotice(tx,{storeId:a.storeId,id:actualId,handled:d.handled,revision:d.revision,actorId:a.userId,actorName:a.name??'店家人員',patterns:moduleNoticePatterns('beauty'),openRequests:[],window})].filter(r=>r!==undefined):await tx.$queryRaw<{id:string;revision:number;handledAt:Date|null;handledByName:string|null}[]>`UPDATE "CourseStoreNotice" SET "readAt"=${d.handled?new Date():null},"readById"=${d.handled?a.userId:null},"readByName"=${d.handled?a.name??'店家人員':null},revision=revision+1,"updatedAt"=NOW() WHERE id=${actualId} AND "storeId"=${a.storeId} AND "subjectKey" LIKE 'beauty:%' AND revision=${d.revision} AND "publishedAt">${window.retainedAfter} AND "publishedAt"<=${window.now} RETURNING id,revision,"readAt" AS "handledAt","readByName" AS "handledByName"`;
 if(!rows[0])throw new AppError('CONFLICT','通知已更新或不屬於本店，請重新確認');await audit(tx,a,d.handled?'HANDLE_NOTICE':'REOPEN_NOTICE',JSON.stringify({id:d.id,revision:d.revision}));return {...rows[0],id:digital?`digital:${rows[0].id}`:rows[0].id,handledAt:rows[0].handledAt?.toISOString()??null};
 });return {success:true,storeId:a.storeId,data};}catch(e){return failure(e);}
}
export async function loadBeautyStoreNoticeTarget(input:unknown){
 try{const d=z.object({storeId:key,id:key}).parse(input),scope=await reader(d.storeId);if(d.id.startsWith('digital:')?!scope.customer&&!scope.finance:!scope.customer)throw new AppError('FORBIDDEN','沒有檢視此提醒的權限');
 const rows=d.id.startsWith('digital:')?await beautyPrisma.$queryRaw<{id:string;startsAt:Date}[]>`SELECT b.id,b."startsAt" FROM "DigitalManagerNotice" n JOIN "BeautyAppointment" b ON n."targetId"=b.id AND b."storeId"=n."storeId" WHERE n.id=${d.id.slice(8)} AND n."storeId"=${scope.a.storeId} AND ((n."eventType"='INCOMPLETE_SERVICE_REMINDER' AND n."eventKey" LIKE 'beauty-incomplete:%' AND ${scope.customer}) OR (n."eventType"='OUTSTANDING_PAYMENT' AND n."eventKey" LIKE 'beauty-receivable:service:%' AND ${scope.finance}))`:await beautyPrisma.$queryRaw<{id:string;startsAt:Date}[]>`SELECT b.id,b."startsAt" FROM "CourseStoreNotice" n JOIN "BeautyAppointment" b ON n."subjectKey"='beauty:'||b.id AND b."storeId"=n."storeId" WHERE n.id=${d.id} AND n."storeId"=${scope.a.storeId}`;
 if(!rows[0])throw new AppError('NOT_FOUND','找不到本店對應的預約');return {success:true as const,storeId:scope.a.storeId,data:{id:rows[0].id,date:toLocalDateStr(rows[0].startsAt)}};
 }catch(e){return failure(e);}
}

/** Marks all pages in this store together; leaves bookings and delivery settings intact. */
export async function markAllBeautyStoreNotices(input:unknown) {
 try {
 const d=z.object({storeId:key}).parse(input);const window=noticeWindow(false);
 const user=await beautyManager('booking.update',true);if(user.storeId!==d.storeId)throw new AppError("CONFLICT","門市已切換");
 const count=await beautyTransaction(user,async tx=>{
 const rows0=await tx.$executeRaw`UPDATE "CourseStoreNotice" SET "readAt"=now(),"readById"=${user.userId},"readByName"=${user.name??"店家人員"},revision=revision+1,"updatedAt"=now() WHERE "storeId"=${d.storeId} AND "subjectKey" LIKE 'beauty:%' AND "readAt" IS NULL AND "publishedAt">${window.retainedAfter} AND "publishedAt"<=${window.now}`;
 const rows1=await markAllDigitalManagerNotices(tx,{storeId:d.storeId,actorId:user.userId,actorName:user.name??"店家人員",patterns:moduleNoticePatterns('beauty'),window});
 await audit(tx,user,"HANDLE_ALL_NOTICES",JSON.stringify({count:rows0+rows1}));
 return rows0+rows1;
 });
 // Customer request items are read state only (open ones stay pinned until completed); main client, as above.
 const actorId=user.userId,auditModule=actorId?await storeOperationModule(d.storeId):null;
 const requestCount=!actorId||!auditModule?0:await prisma.$transaction(async tx=>{
  const n=await markAllDigitalManagerNotices(tx,{storeId:d.storeId,actorId,actorName:user.name??"店家人員",patterns:CUSTOMER_REQUEST_NOTICE_PATTERNS,window});
  if(n)await recordOperationAudit({actorUserId:actorId,actorNameSnapshot:user.name??null,storeId:d.storeId,module:auditModule,targetType:'DigitalManagerNotice',targetId:d.storeId,action:'HANDLE_ALL_NOTICES',summary:'全部標為已讀（顧客需求）'},tx);
  return n;
 });
 return {success:true as const,storeId:d.storeId,count:count+requestCount};
 }catch(e){const r=handleActionError(e);return {success:false as const,error:r.success?"操作失敗":r.error};}
}

/** 待處理 / 處理中 / 已結案 / 復原 for a customer request (same permission as handling Beauty reminders). */
export async function setBeautyCustomerRequestStatus(input:unknown):Promise<StoreNoticeRequestStatusResult>{
 try{const d=customerRequestStatusInput.parse(input);
 if(!d.id.startsWith('digital:'))throw new AppError('NOT_FOUND','找不到顧客需求');
 const a=await beautyManager('booking.update',true);if(a.storeId!==d.storeId)throw new AppError('FORBIDDEN','門市已切換');
 if(!a.userId)throw new AppError('FORBIDDEN','請重新登入');
 const user=await getCurrentUser();if(!user)throw new AppError('FORBIDDEN','請重新登入');
 // Staff without customer access may still handle a request, but its history is customer data: returned only to customer readers.
 const [customer,customerFeature]=await Promise.all([checkPermission(user.role,user.staffId,'customer.read'),hasStoreFeature(a.storeId,FEATURES.CUSTOMER_MANAGEMENT)]);
 const r=await changeCustomerRequestStatus(a.storeId,d,{id:a.userId,name:a.name??null});
 return customer&&customerFeature?r:{...r,data:{...r.data,requestHistory:undefined}};
 }catch(e){return failure(e);}
}
