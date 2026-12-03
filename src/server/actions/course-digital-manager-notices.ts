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
import {describeCustomerRequests,requestState} from '@/server/services/store-customer-request-items';
import {sortOpenRequests} from '@/lib/store-notice-requests';
import type {StoreNoticeRequestStatusResult} from '@/lib/store-notices';
/** Open customer requests listed at the top (same limit as the steamfoot reminder center). */
const OPEN_REQUEST_LIMIT=200;

const id = z.string().min(1).max(100);
type NoticeRow = { id:string; eventType:string; handledAt:Date|null; handledByName:string|null; revision:number; createdAt:Date };

type CombinedRow = {id:string;kind:StoreNoticeItem["kind"];targetId?:string|null;subjectKey:string;customerName:string;courseName:string;coachName:string;previousCoachName:string|null;startsAt:Date;previousStartsAt:Date|null;affectedCount:number;details:unknown;handledAt:Date|null;handledByName:string|null;revision:number;createdAt:Date;updatedAt:Date;publishedAt?:Date};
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
  // Customer requests the store AI relayed (顧客需求): open ones stay until staff complete them, as in steamfoot.
  const requests=await noticeReadStep('requests',()=>readCustomerRequestNoticeState(storeId,window.retainedAfter));
  const counts=await noticeReadStep('count_query',()=>coursePrisma.$queryRaw<Array<{count:number;latest:Date|null}>>`SELECT count(*)::int AS count,max("publishedAt") AS latest FROM (SELECT "publishedAt" FROM public."CourseStoreNotice" WHERE "storeId"=${storeId} AND kind NOT IN ('COMPLETE','NO_SHOW','RESTORE') AND "readAt" IS NULL AND "publishedAt">${window.retainedAfter} AND "publishedAt"<=${window.now} UNION ALL SELECT "publishedAt" FROM public."DigitalManagerNotice" WHERE "storeId"=${storeId} AND "handledAt" IS NULL AND ("eventType"<>'OUTSTANDING_PAYMENT' OR id=ANY(${receivableIds}::text[])) AND "eventType" IN ('VIP_INTEREST','OUTSTANDING_PAYMENT','TRANSFER_PENDING_CONFIRMATION','DIGITAL_BUTLER_LEAD_CREATED','HUMAN_SUPPORT_REQUESTED','HUMAN_SUPPORT_FINAL_REMINDER','INCOMPLETE_SERVICE_REMINDER','DAILY_ACTION_DIGEST','CUSTOMER_REQUEST') AND "publishedAt"<=${window.now} AND (id=ANY(${requests.open}::text[]) OR ("eventType"<>'CUSTOMER_REQUEST' AND "readAt" IS NULL AND "publishedAt">${window.retainedAfter}))) AS pending`);
  const count=counts[0]?.count??0,latestAt=counts[0]?.latest?.toISOString()??null;
  if(d.summaryOnly)return {success:true,storeId,enabled:true,items:[],count,latestAt,canHandle:false,more:false};
  const openRequestRows=d.handled||!requests.open.length?Promise.resolve([] as CombinedRow[]):coursePrisma.$queryRaw<CombinedRow[]>`SELECT 'digital:'||id AS id,'REQUEST' AS kind,''::text AS "subjectKey",'request:'||"targetId" AS "customerName",''::text AS "courseName",''::text AS "coachName",NULL::text AS "previousCoachName","createdAt" AS "startsAt",NULL::timestamptz AS "previousStartsAt",1 AS "affectedCount",'{}'::jsonb AS details,"readAt" AS "handledAt","readByName" AS "handledByName",revision,"createdAt","updatedAt","publishedAt","targetId" FROM public."DigitalManagerNotice" WHERE "storeId"=${storeId} AND "eventType"='CUSTOMER_REQUEST' AND "handledAt" IS NULL AND id=ANY(${requests.open}::text[]) AND "publishedAt"<=${window.through} ORDER BY "createdAt" DESC LIMIT ${OPEN_REQUEST_LIMIT}`;
  const [rows,canHandle,canTransactions,canCustomers,openRows]=await Promise.all([
   coursePrisma.$queryRaw<CombinedRow[]>`SELECT * FROM (
 (
    SELECT id,kind,"subjectKey","customerName","courseName","coachName","previousCoachName","startsAt","previousStartsAt","affectedCount",details,"readAt" AS "handledAt","readByName" AS "handledByName",revision,"createdAt","updatedAt","publishedAt",NULL::text AS "targetId" FROM public."CourseStoreNotice" WHERE "storeId"=${storeId} AND kind NOT IN ('COMPLETE','NO_SHOW','RESTORE') AND "publishedAt">${window.after} AND "publishedAt"<=${window.through} AND ((${!d.handled} AND "readAt" IS NULL) OR (${d.handled} AND ("readAt" IS NOT NULL OR "publishedAt"<=${window.latestAfter}))) ORDER BY "publishedAt" DESC,id DESC LIMIT ${d.offset+51}
    ) UNION ALL (
    SELECT 'digital:'||id AS id,CASE "eventType" WHEN 'VIP_INTEREST' THEN 'VIP' WHEN 'OUTSTANDING_PAYMENT' THEN 'RECEIVABLE' WHEN 'TRANSFER_PENDING_CONFIRMATION' THEN 'PAYMENT' WHEN 'DIGITAL_BUTLER_LEAD_CREATED' THEN 'LEAD' WHEN 'INCOMPLETE_SERVICE_REMINDER' THEN 'REMINDER' WHEN 'DAILY_ACTION_DIGEST' THEN 'DIGEST' WHEN 'CUSTOMER_REQUEST' THEN 'REQUEST' ELSE 'SUPPORT' END AS kind,''::text AS "subjectKey",CASE "eventType" WHEN 'CUSTOMER_REQUEST' THEN 'request:'||"targetId" WHEN 'VIP_INTEREST' THEN '續購需求' WHEN 'OUTSTANDING_PAYMENT' THEN '顧客' WHEN 'TRANSFER_PENDING_CONFIRMATION' THEN '方案付款' WHEN 'DIGITAL_BUTLER_LEAD_CREATED' THEN '顧客詢問' WHEN 'INCOMPLETE_SERVICE_REMINDER' THEN '課程出席' WHEN 'DAILY_ACTION_DIGEST' THEN '門市' ELSE '真人客服' END AS "customerName",''::text AS "courseName",''::text AS "coachName",NULL::text AS "previousCoachName","createdAt" AS "startsAt",NULL::timestamptz AS "previousStartsAt",1 AS "affectedCount",'{}'::jsonb AS details,"readAt" AS "handledAt","readByName" AS "handledByName",revision,"createdAt","updatedAt","publishedAt",CASE WHEN "eventType"='CUSTOMER_REQUEST' THEN "targetId" END AS "targetId" FROM public."DigitalManagerNotice" WHERE "storeId"=${storeId} AND "handledAt" IS NULL AND ("eventType"<>'OUTSTANDING_PAYMENT' OR id=ANY(${receivableIds}::text[])) AND "eventType" IN ('VIP_INTEREST','OUTSTANDING_PAYMENT','TRANSFER_PENDING_CONFIRMATION','DIGITAL_BUTLER_LEAD_CREATED','HUMAN_SUPPORT_REQUESTED','HUMAN_SUPPORT_FINAL_REMINDER','INCOMPLETE_SERVICE_REMINDER','DAILY_ACTION_DIGEST','CUSTOMER_REQUEST') AND "publishedAt"<=${window.through} AND (CASE WHEN id=ANY(${requests.open}::text[]) THEN false WHEN "eventType"='CUSTOMER_REQUEST' THEN ${d.handled} AND ("publishedAt">${window.after} OR id=ANY(${requests.done}::text[])) ELSE "publishedAt">${window.after} AND ((${!d.handled} AND "readAt" IS NULL) OR (${d.handled} AND ("readAt" IS NOT NULL OR "publishedAt"<=${window.latestAfter}))) END) ORDER BY "publishedAt" DESC,id DESC LIMIT ${d.offset+51}
   )
 ) AS notices ORDER BY "publishedAt" DESC,id DESC OFFSET ${d.offset} LIMIT 51`,
   isChildStoreView?Promise.resolve(false):checkPermission(user.role,user.staffId,"booking.update"),
   isChildStoreView?Promise.resolve(false):checkPermission(user.role,user.staffId,"transaction.read"),
   isChildStoreView?Promise.resolve(false):checkPermission(user.role,user.staffId,"customer.read"),
   openRequestRows,
  ]);
  await describeCustomerRequests(storeId,{plans:false,evidence:false},[...rows,...openRows]);
  const item=(r:CombinedRow):StoreNoticeItem=>r.kind==='REQUEST'?{...r,targetId:r.targetId??undefined,canViewCourse:canCustomers&&!!r.targetId,startsAt:r.startsAt.toISOString(),previousStartsAt:null,handledAt:r.handledAt?.toISOString()??null,createdAt:r.createdAt.toISOString(),updatedAt:r.updatedAt.toISOString(),publishedAt:(r.publishedAt??r.createdAt).toISOString()}:({...r,targetId:r.kind==='RECEIVABLE'&&canTransactions?receivables.get(r.id)?.key.includes(':tuition:')?`tuition:${receivables.get(r.id)?.targetId}`:receivables.get(r.id)?.targetId:undefined,courseName:r.id.startsWith('digital:')?r.courseName:courseDisplayName(r.courseName),customerName:r.kind==='RECEIVABLE'&&canTransactions?receivables.get(r.id)?.customerName??'顧客':r.subjectKey.startsWith("session:")?courseDisplayName(r.customerName):r.customerName,amountDue:r.kind==='RECEIVABLE'&&canTransactions?receivables.get(r.id)?.amount:undefined,canViewCourse:r.kind==='RECEIVABLE'?canTransactions:r.kind==='PAYMENT'?canTransactions:r.kind==='LEAD'||r.kind==='SUPPORT'||r.kind==='VIP'?canCustomers:r.kind==='REMINDER'||r.kind==='DIGEST'?!isChildStoreView:!isChildStoreView&&/^(session|booking):.+/.test(r.subjectKey),startsAt:(r.kind==='RECEIVABLE'&&canTransactions?receivables.get(r.id)?.targetAt??r.startsAt:r.startsAt).toISOString(),previousStartsAt:r.previousStartsAt?.toISOString()??null,handledAt:r.handledAt?.toISOString()??null,createdAt:r.createdAt.toISOString(),updatedAt:r.updatedAt.toISOString(),publishedAt:(r.publishedAt??r.createdAt).toISOString()});
  // A request removed meanwhile (describeCustomerRequests found no row) is not an open request.
  const open=sortOpenRequests(openRows.map(item).filter(n=>n.requestStatus&&n.requestStatus!=='DONE'));
  return {success:true,storeId,enabled:true,count,latestAt,canHandle,more:rows.length>50,items:rows.slice(0,50).map(item),
   ...(d.handled?{}:{requests:open,requestCount:openRows.length>=OPEN_REQUEST_LIMIT?Math.max(open.length,requests.open.length):open.length})};
 }catch(e){const r=handleActionError(e);return {success:false,error:r.success?"通知讀取失敗":r.error};}
}

/** Only generic event labels are returned; financial details remain behind their own permissions. */
export async function loadCourseDigitalManagerNotices(input: unknown) {
  try {
    const d=z.object({storeId:id,handled:z.boolean(),offset:z.number().int().min(0).max(100000).default(0)}).parse(input);const window=noticeWindow(d.handled);
    const {storeId,user,isChildStoreView}=await courseManagerRead("booking.read");
    if(storeId!==d.storeId)throw new AppError("CONFLICT","門市已切換");
    const receivables=await readReceivableNoticeState(coursePrisma,storeId,'course',window.now),receivableIds=[...receivables.keys()].map(id=>id.slice(8));
    const [rows,counts,canHandle]=await Promise.all([
      coursePrisma.$queryRaw<NoticeRow[]>`SELECT id,"eventType","readAt" AS "handledAt","readByName" AS "handledByName",revision,"createdAt" FROM public."DigitalManagerNotice" WHERE "storeId"=${storeId} AND "handledAt" IS NULL AND ("eventType"<>'OUTSTANDING_PAYMENT' OR id=ANY(${receivableIds}::text[])) AND "publishedAt">${window.after} AND "publishedAt"<=${window.through} AND ((${!d.handled} AND "readAt" IS NULL) OR (${d.handled} AND ("readAt" IS NOT NULL OR "publishedAt"<=${window.latestAfter}))) ORDER BY "publishedAt" DESC,id DESC OFFSET ${d.offset} LIMIT 51`,
      coursePrisma.$queryRaw<Array<{count:number}>>`SELECT count(*)::int AS count FROM public."DigitalManagerNotice" WHERE "storeId"=${storeId} AND "handledAt" IS NULL AND ("eventType"<>'OUTSTANDING_PAYMENT' OR id=ANY(${receivableIds}::text[])) AND "readAt" IS NULL AND "publishedAt">${window.retainedAfter} AND "publishedAt"<=${window.now}`,
      isChildStoreView?Promise.resolve(false):checkPermission(user.role,user.staffId,"booking.update"),
    ]);
    return {success:true as const,storeId,enabled:true,count:counts[0]?.count??0,canHandle,more:rows.length>50,items:rows.slice(0,50).map(n=>({...n,createdAt:n.createdAt.toISOString(),handledAt:n.handledAt?.toISOString()??null}))};
  } catch(e) { const r=handleActionError(e);return {success:false as const,error:r.success?"通知讀取失敗":r.error}; }
}

export async function markCourseDigitalManagerNotice(input:unknown) {
  try {
    const d=z.object({storeId:id,id,handled:z.boolean(),revision:z.number().int().nonnegative()}).parse(input);const window=noticeWindow(d.handled);
    const {storeId,user}=await courseManager("booking.update");
    if(storeId!==d.storeId)throw new AppError("CONFLICT","門市已切換");
    const data=await courseTransaction(storeId,async tx=>{
      const rows=await tx.$queryRaw<Array<{id:string;revision:number;handledAt:Date|null;handledByName:string|null}>>`UPDATE public."DigitalManagerNotice" SET "readAt"=${d.handled?new Date():null},"readById"=${d.handled?user.id:null},"readByName"=${d.handled?user.name??"門市人員":null},revision=revision+1,"updatedAt"=now() WHERE id=${d.id} AND "storeId"=${storeId} AND revision=${d.revision} AND "publishedAt">${window.retainedAfter} AND "publishedAt"<=${window.now} RETURNING id,revision,"readAt" AS "handledAt","readByName" AS "handledByName"`;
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
 const rows1=await tx.$executeRaw`UPDATE public."DigitalManagerNotice" SET "readAt"=now(),"readById"=${user.id},"readByName"=${user.name??"門市人員"},revision=revision+1,"updatedAt"=now() WHERE "storeId"=${d.storeId} AND "eventType" IN ('VIP_INTEREST','OUTSTANDING_PAYMENT','TRANSFER_PENDING_CONFIRMATION','DIGITAL_BUTLER_LEAD_CREATED','HUMAN_SUPPORT_REQUESTED','HUMAN_SUPPORT_FINAL_REMINDER','INCOMPLETE_SERVICE_REMINDER','DAILY_ACTION_DIGEST','CUSTOMER_REQUEST') AND "readAt" IS NULL AND "publishedAt">${window.retainedAfter} AND "publishedAt"<=${window.now}`;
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
  const d=z.object({storeId:id,id,status:z.enum(['PENDING','IN_PROGRESS','DONE']),outcome:z.enum(['HANDLED','DISMISSED']).optional(),revision:z.number().int().nonnegative()}).parse(input);
  if(!d.id.startsWith('digital:'))throw new AppError("NOT_FOUND","找不到顧客需求");
  const {storeId,user}=await courseManager("booking.update");
  if(storeId!==d.storeId)throw new AppError("CONFLICT","門市已切換");
  const {setCustomerRequestStatus}=await import("@/server/services/store-customer-requests");
  const r=await setCustomerRequestStatus({storeId,noticeId:d.id.slice(8),status:d.status,outcome:d.outcome,revision:d.revision,actor:{id:user.id,name:user.name??null}});
  if(!r.ok)throw new AppError(r.error==="NOT_FOUND"?"NOT_FOUND":"CONFLICT",r.error==="NOT_FOUND"?"找不到顧客需求":"顧客需求已更新，請重新確認");
  return {success:true,storeId,data:{id:d.id,...requestState({status:r.status,revision:r.revision,statusByName:r.statusByName,statusChangedAt:r.statusChangedAt,history:r.history}),requestEvidence:null}};
 }catch(e){const r=handleActionError(e);return {success:false,error:r.success?"操作失敗":r.error};}
}
