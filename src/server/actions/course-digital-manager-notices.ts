"use server";
import {readReceivableNoticeState} from '@/server/services/store-receivable-notices';

import {noticeWindow} from "@/lib/store-notice-lifecycle";
import { z } from "zod";
import { coursePrisma } from "@/lib/course-db";
import { checkPermission } from "@/lib/permissions";
import { AppError, handleActionError } from "@/lib/errors";
import { courseManager, courseManagerRead, courseTransaction } from "@/server/services/course-access";
import { enqueueOperationAudit } from "@/server/services/operation-audit-outbox";
import { courseDisplayName } from "@/lib/course-template-presentation";
import type {StoreNoticeItem,StoreNoticeLoadResult} from "@/lib/store-notices";
import {noticeReadStep,withNoticeDiagnostics} from '@/server/services/notice-read-timing';
import {readCustomerRequestNoticeState} from '@/server/services/store-customer-request-notices';
import {describeCustomerRequests} from '@/server/services/store-customer-request-items';
import type {StoreNoticeRequestStatusResult} from '@/lib/store-notices';
import {CUSTOMER_REQUEST_NOTICE_PATTERNS,changeCustomerRequestStatus,classifyDigitalNotices,customerRequestStatusInput,markAllDigitalManagerNotices,markDigitalManagerNotice,mergeNoticePage,moduleNoticePatterns,noticeTotals,pinnedRequests,readCustomerRequestNotices,type RequestNoticeRow} from '@/server/services/store-notice-center';

const id = z.string().min(1).max(100);

type CombinedRow = {id:string;kind:StoreNoticeItem["kind"];targetId?:string|null;eventType?:string|null;eventKey?:string|null;subjectKey:string;customerName:string;courseName:string;coachName:string;previousCoachName:string|null;startsAt:Date;previousStartsAt:Date|null;affectedCount:number;details:unknown;handledAt:Date|null;handledByName:string|null;revision:number;createdAt:Date;updatedAt:Date;publishedAt?:Date};
/** One ordered list and one count across both sources; store scope is checked before SQL. */
export async function loadCombinedCourseStoreNotices(input:unknown):Promise<StoreNoticeLoadResult> {
 return withNoticeDiagnostics(()=>readCombinedCourseStoreNotices(input));
}
async function readCombinedCourseStoreNotices(input:unknown):Promise<StoreNoticeLoadResult> {
 try {
  const d=z.object({storeId:id,handled:z.boolean(),summaryOnly:z.boolean().default(false),offset:z.number().int().min(0).max(100000).default(0)}).parse(input);const window=noticeWindow(d.handled);
  const {storeId,user,isChildStoreView}=await noticeReadStep('access',()=>courseManagerRead("booking.read",{timing:{measure:noticeReadStep}}));
  if(storeId!==d.storeId)throw new AppError("CONFLICT","門市已切換");
  const receivables=await readReceivableNoticeState(coursePrisma,storeId,'course',window.now),receivableIds=[...receivables.keys()].map(id=>id.slice(8));
  // Customer requests the store AI relayed (顧客需求): open ones stay until staff complete them, shared with every module.
  const requests=await noticeReadStep('requests',()=>readCustomerRequestNoticeState(storeId,window.retainedAfter,window.now)),events=moduleNoticePatterns('course');
  const counts=await noticeReadStep('count_query',()=>coursePrisma.$queryRaw<Array<{count:number;latest:Date|null}>>`SELECT count(*)::int AS count,max("publishedAt") AS latest FROM (SELECT "publishedAt" FROM public."CourseStoreNotice" WHERE "storeId"=${storeId} AND kind NOT IN ('COMPLETE','NO_SHOW','RESTORE') AND "readAt" IS NULL AND "publishedAt">${window.retainedAfter} AND "publishedAt"<=${window.now} UNION ALL SELECT "publishedAt" FROM public."DigitalManagerNotice" WHERE "storeId"=${storeId} AND "handledAt" IS NULL AND ("eventType"<>'OUTSTANDING_PAYMENT' OR id=ANY(${receivableIds}::text[])) AND ("eventType"||':'||"eventKey") LIKE ANY(${events}::text[]) AND "readAt" IS NULL AND "publishedAt">${window.retainedAfter} AND "publishedAt"<=${window.now}) AS pending`);
  const {count,latestAt}=noticeTotals(counts[0],requests);
  if(d.summaryOnly)return {success:true,storeId,enabled:true,items:[],count,latestAt,canHandle:false,more:false};
  const [moduleRows,canHandle,canTransactions,canCustomers,requestRows]=await Promise.all([
   coursePrisma.$queryRaw<CombinedRow[]>`SELECT * FROM (
 (
    SELECT id,kind,"subjectKey",NULL::text AS "eventType",NULL::text AS "eventKey","customerName","courseName","coachName","previousCoachName","startsAt","previousStartsAt","affectedCount",details,"readAt" AS "handledAt","readByName" AS "handledByName",revision,"createdAt","updatedAt","publishedAt",NULL::text AS "targetId" FROM public."CourseStoreNotice" WHERE "storeId"=${storeId} AND kind NOT IN ('COMPLETE','NO_SHOW','RESTORE') AND "publishedAt">${window.after} AND "publishedAt"<=${window.through} AND ((${!d.handled} AND "readAt" IS NULL) OR (${d.handled} AND ("readAt" IS NOT NULL OR "publishedAt"<=${window.latestAfter}))) ORDER BY "publishedAt" DESC,id DESC LIMIT ${d.offset+51}
    ) UNION ALL (
    SELECT 'digital:'||id AS id,NULL::text AS kind,''::text AS "subjectKey","eventType","eventKey",''::text AS "customerName",''::text AS "courseName",''::text AS "coachName",NULL::text AS "previousCoachName","createdAt" AS "startsAt",NULL::timestamptz AS "previousStartsAt",1 AS "affectedCount",'{}'::jsonb AS details,"readAt" AS "handledAt","readByName" AS "handledByName",revision,"createdAt","updatedAt","publishedAt","targetId" FROM public."DigitalManagerNotice" WHERE "storeId"=${storeId} AND "handledAt" IS NULL AND ("eventType"<>'OUTSTANDING_PAYMENT' OR id=ANY(${receivableIds}::text[])) AND ("eventType"||':'||"eventKey") LIKE ANY(${events}::text[]) AND "publishedAt">${window.after} AND "publishedAt"<=${window.through} AND ((${!d.handled} AND "readAt" IS NULL) OR (${d.handled} AND ("readAt" IS NOT NULL OR "publishedAt"<=${window.latestAfter}))) ORDER BY "publishedAt" DESC,id DESC LIMIT ${d.offset+51}
   )
 ) AS notices ORDER BY "publishedAt" DESC,id DESC LIMIT ${d.offset+51}`,
   isChildStoreView?Promise.resolve(false):checkPermission(user.role,user.staffId,"booking.update"),
   isChildStoreView?Promise.resolve(false):checkPermission(user.role,user.staffId,"transaction.read"),
   isChildStoreView?Promise.resolve(false):checkPermission(user.role,user.staffId,"customer.read"),
   readCustomerRequestNotices(storeId,{handled:d.handled,offset:d.offset,window,requests}),
  ]);
  const asRow=(r:RequestNoticeRow):CombinedRow=>({...r,subjectKey:''});
  const rows=mergeNoticePage(classifyDigitalNotices('course',moduleRows),requestRows.history.map(asRow),d.offset),openRows=requestRows.pinned.map(asRow);
  await describeCustomerRequests(storeId,{plans:canTransactions,module:'course'},[...rows,...openRows]);
  const item=(r:CombinedRow):StoreNoticeItem=>r.kind==='REQUEST'?{...r,targetId:r.targetId??undefined,canViewCourse:canCustomers&&!!r.targetId,startsAt:r.startsAt.toISOString(),previousStartsAt:null,handledAt:r.handledAt?.toISOString()??null,createdAt:r.createdAt.toISOString(),updatedAt:r.updatedAt.toISOString(),publishedAt:(r.publishedAt??r.createdAt).toISOString()}:({...r,targetId:r.kind==='RECEIVABLE'&&canTransactions?receivables.get(r.id)?.key.includes(':tuition:')?`tuition:${receivables.get(r.id)?.targetId}`:receivables.get(r.id)?.targetId:undefined,courseName:r.id.startsWith('digital:')?r.courseName:courseDisplayName(r.courseName),customerName:r.kind==='RECEIVABLE'&&canTransactions?receivables.get(r.id)?.customerName??'顧客':r.subjectKey.startsWith("session:")?courseDisplayName(r.customerName):r.customerName,amountDue:r.kind==='RECEIVABLE'&&canTransactions?receivables.get(r.id)?.amount:undefined,canViewCourse:r.kind==='RECEIVABLE'?canTransactions:r.kind==='PAYMENT'?canTransactions:r.kind==='LEAD'||r.kind==='SUPPORT'||r.kind==='VIP'?canCustomers:r.kind==='REMINDER'||r.kind==='DIGEST'?!isChildStoreView:!isChildStoreView&&/^(session|booking):.+/.test(r.subjectKey),startsAt:(r.kind==='RECEIVABLE'&&canTransactions?receivables.get(r.id)?.targetAt??r.startsAt:r.startsAt).toISOString(),previousStartsAt:r.previousStartsAt?.toISOString()??null,handledAt:r.handledAt?.toISOString()??null,createdAt:r.createdAt.toISOString(),updatedAt:r.updatedAt.toISOString(),publishedAt:(r.publishedAt??r.createdAt).toISOString()});
  return {success:true,storeId,enabled:true,count,latestAt,canHandle,more:rows.length>50,items:rows.slice(0,50).map(item),
   ...(d.handled?{}:pinnedRequests(openRows.map(item),openRows.length,requests))};
 }catch(e){const r=handleActionError(e);return {success:false,error:r.success?"通知讀取失敗":r.error};}
}

export async function markCourseDigitalManagerNotice(input:unknown) {
  try {
    const d=z.object({storeId:id,id,handled:z.boolean(),revision:z.number().int().nonnegative()}).parse(input);const window=noticeWindow(d.handled);
    const {storeId,user}=await courseManager("booking.update");
    if(storeId!==d.storeId)throw new AppError("CONFLICT","門市已切換");
    // An open customer request stays markable past the notice retention (read before the course transaction).
    const openRequests=(await readCustomerRequestNoticeState(storeId,window.retainedAfter,window.now)).open;
    const data=await courseTransaction(storeId,async tx=>{
      const rows=[await markDigitalManagerNotice(tx,{storeId,id:d.id,handled:d.handled,revision:d.revision,actorId:user.id,actorName:user.name??"門市人員",patterns:[...moduleNoticePatterns('course'),...CUSTOMER_REQUEST_NOTICE_PATTERNS],openRequests,window})].filter(r=>r!==undefined);
      const saved=rows[0];if(!saved)throw new AppError("CONFLICT","通知已更新，請重新確認");
      await enqueueOperationAudit({actorUserId:user.id,actorNameSnapshot:user.name,storeId,module:"COURSE",targetType:"DigitalManagerNotice",targetId:saved.id,action:d.handled?"HANDLE_NOTICE":"REOPEN_NOTICE",summary:d.handled?"標記門市訊息已讀":"恢復門市訊息未讀"},tx);
      return {...saved,handledAt:saved.handledAt?.toISOString()??null};
    });
    return {success:true as const,storeId,data};
  } catch(e) { const r=handleActionError(e);return {success:false as const,error:r.success?"通知更新失敗":r.error}; }
}

/** Marks all pages in this store together; leaves bookings and delivery settings intact. */
export async function markAllCourseStoreNotices(input:unknown) {
 try {
 const d=z.object({storeId:id}).parse(input);const window=noticeWindow(false);
 const {storeId,user}=await courseManager("booking.update");if(storeId!==d.storeId)throw new AppError("CONFLICT","門市已切換");
 const count=await courseTransaction(d.storeId,async tx=>{
 const rows0=await tx.$executeRaw`UPDATE public."CourseStoreNotice" SET "readAt"=now(),"readById"=${user.id},"readByName"=${user.name??"門市人員"},revision=revision+1,"updatedAt"=now() WHERE "storeId"=${d.storeId} AND "readAt" IS NULL AND "publishedAt">${window.retainedAfter} AND "publishedAt"<=${window.now}`;
 const rows1=await markAllDigitalManagerNotices(tx,{storeId:d.storeId,actorId:user.id,actorName:user.name??"門市人員",patterns:[...moduleNoticePatterns('course'),...CUSTOMER_REQUEST_NOTICE_PATTERNS],window});
 // Read state only: open customer requests stay in 最新消息 until staff complete them.
 await enqueueOperationAudit({actorUserId:user.id,actorNameSnapshot:user.name,storeId:d.storeId,module:"COURSE",targetType:"CourseStoreNotice",targetId:d.storeId,action:"HANDLE_ALL_NOTICES",summary:"全部標為已讀"},tx);
 return rows0+rows1;
 });
 return {success:true as const,storeId:d.storeId,count};
 }catch(e){const r=handleActionError(e);return {success:false as const,error:r.success?"操作失敗":r.error};}
}

/** 待處理 / 處理中 / 已結案 / 復原 for a customer request (same permission as handling course reminders). */
export async function setCourseCustomerRequestStatus(input:unknown):Promise<StoreNoticeRequestStatusResult> {
 try {
  const d=customerRequestStatusInput.parse(input);
  if(!d.id.startsWith('digital:'))throw new AppError("NOT_FOUND","找不到顧客需求");
  const {storeId,user}=await courseManager("booking.update");
  if(storeId!==d.storeId)throw new AppError("CONFLICT","門市已切換");
  return await changeCustomerRequestStatus(storeId,d,{id:user.id,name:user.name??null});
 }catch(e){const r=handleActionError(e);return {success:false,error:r.success?"操作失敗":r.error};}
}
