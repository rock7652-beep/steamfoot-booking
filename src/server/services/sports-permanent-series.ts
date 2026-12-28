import {calendarPhase,calendarSyncPhase,calendarCount} from "./course-calendar-timing";
import { findSportsCard } from "./sports-card-selection";
import { sportsBookingEnrollment } from "@/lib/sports-entitlement";
import {sportsProductionEnabled} from "../../../scripts/sports-production-scope.mjs";
import {verifySportsPermanentReadiness} from "../../../scripts/sports-permanent-readiness.mjs";
import {sportsSeriesTable,assertSportsPermanentCreationAllowed} from "@/lib/sports-series-storage";
import "server-only";
import {createHash} from "node:crypto";
import {z} from "zod";
import {sportsNativePreview} from "@/lib/sports-native-preview";
import {sportsScheduleRule,type SportsScheduleRule} from "@/lib/sports-staging-types";
import {fixedSeriesOccurrenceOnDate,findFixedSeriesConflicts,findOngoingFixedSeriesConflicts,type FixedCourseSeries} from "@/lib/course-series";
import {addTaiwanDuration,toLocalDateStr,parseTaipeiDateTime} from "@/lib/date-utils";
import {AppError} from "@/lib/errors";
import type {Prisma} from "../../../generated/course-client";
import type {CourseActor} from "./course-booking";
type Tx=Prisma.TransactionClient;
export const sportsLearners=z.array(z.object({customerId:z.string(),cardId:z.string().nullable().optional(),stopDate:z.string().optional()}));
export type SportsSeries=FixedCourseSeries&{id:string;storeId:string;templateId:string;nameSnapshot:string;capacity:number;pointCost:number;createdById:string;enrollmentMode:string;learnerSnapshot:unknown;generatedThrough:Date};
export async function readSportsSeries(tx:Pick<Tx,"$queryRaw"|"$queryRawUnsafe">,storeId:string){
 if(!(await calendarPhase("series_scope",()=>sportsNativePreview(storeId))))return [];
 if(sportsProductionEnabled(storeId))await calendarPhase("series_readiness",()=>verifySportsPermanentReadiness(sql=>tx.$queryRawUnsafe<Array<Record<string,unknown>>>(sql)));
 return calendarPhase("series_rows",()=>tx.$queryRaw<SportsSeries[]>`SELECT * FROM ${sportsSeriesTable(storeId)} WHERE "storeId"=${storeId} AND id LIKE 'sports-series:%'`);
}
export async function assertSportsSeriesFree(tx:Tx,storeId:string,ranges:Array<{startsAt:Date;endsAt:Date}>,resources:{roomId:string;coachId:string},requestKey?:string,frequency?:string,excludedOwnDates?:string[]){
 if(!(await sportsNativePreview(storeId)))return;
 const rules=await readSportsSeries(tx,storeId);
 // Moving selected occurrences must not exempt the rest of their ongoing rule.
 const active=rules.filter(r=>!r.cancelledAt&&(r.requestKey!==requestKey||excludedOwnDates!==undefined))
  .map(r=>r.requestKey===requestKey&&excludedOwnDates!==undefined?{...r,excludedDates:[...new Set([...r.excludedDates,...excludedOwnDates])]}:r);
 if(frequency&&frequency!=="SINGLE"){
  const relevantRules=active.filter(rule=>rule.roomId===resources.roomId||rule.coachId===resources.coachId);
  const [sessions,rentals,exceptions]=await Promise.all([
   tx.courseSession.findMany({where:{storeId,...(requestKey?{requestKey:{not:requestKey}}:{}),cancelledAt:null,releasedAt:null,endsAt:{gt:ranges[0].startsAt},OR:[{roomId:resources.roomId},{coachId:resources.coachId}]},select:{startsAt:true,endsAt:true,roomId:true,coachId:true}}),
   tx.courseRental.findMany({where:{storeId,roomId:resources.roomId,cancelledAt:null,occupiedEndsAt:{gt:ranges[0].startsAt}},select:{occupiedStartsAt:true,occupiedEndsAt:true,roomId:true}}),
   relevantRules.length ? tx.courseSession.findMany({
    where:{storeId,requestKey:{in:relevantRules.map(rule=>rule.requestKey)},endsAt:{gt:ranges[0].startsAt},cancelledAt:{not:null}},
    select:{requestKey:true,startsAt:true,endsAt:true},
   }) : [],
  ]);
  const rulesByKey=new Map(relevantRules.map(rule=>[rule.requestKey,{...rule,excludedDates:[...rule.excludedDates]}]));
  for(const exception of exceptions){
   const rule=rulesByKey.get(exception.requestKey);
   if(!rule)continue;
   const {startsAt,endsAt}=exception;
   const date=toLocalDateStr(startsAt);
   const occurrence=fixedSeriesOccurrenceOnDate(rule,date);
   if(occurrence&&+occurrence.startsAt===+startsAt&&+occurrence.endsAt===+endsAt)rule.excludedDates.push(date);
  }
  const proposed={...resources,...ranges[0],requestKey:requestKey??"",frequency,untilDate:null,excludedDates:[],cancelledAt:null};
  const issues=findOngoingFixedSeriesConflicts(proposed,[...rulesByKey.values()],[...sessions,...rentals.map(r=>({startsAt:r.occupiedStartsAt,endsAt:r.occupiedEndsAt,roomId:r.roomId}))]);
  if(issues.length)throw new AppError("CONFLICT",`${issues.map(issue=>`${issue.date} · ${issue.reason}`).join("；")}；固定時段尚未建立，請調整排課時段或先處理衝突課次`);
 }else for(const range of ranges){
  for(const rule of active){
   const conflicts=findFixedSeriesConflicts([rule],[range],resources);
   for(const conflict of conflicts){
    // An exception frees this fixed occurrence, not the entire proposed class.
    // Check every overlap separately so one released date cannot free another.
    const startsAt=conflict.startsAt;
    const endsAt=new Date(startsAt.getTime()+rule.endsAt.getTime()-rule.startsAt.getTime());
    const released=await tx.courseSession.findFirst({where:{storeId,requestKey:rule.requestKey,OR:[{startsAt,endsAt,releasedAt:{not:null}},{startsAt,endsAt,cancelledAt:{not:null}},{rescheduledFromStartsAt:startsAt,rescheduledFromEndsAt:endsAt}]},select:{id:true}});
    if(!released)throw new AppError("CONFLICT",`${conflict.date} · ${conflict.reason}（持續固定課），請選擇其他時段`);
   }
  }
 }
}
export async function persistSportsSeries(tx:Tx,actor:CourseActor,requestKey:string,rule:SportsScheduleRule){
 if(!(await sportsNativePreview(actor.storeId))||!rule.perpetual)return;
 assertSportsPermanentCreationAllowed(actor.storeId);
 const s=await tx.courseSession.findFirst({where:{storeId:actor.storeId,requestKey},orderBy:{requestIndex:"asc"}});
 if(!s)throw new AppError("NOT_FOUND","固定課不存在");
 const id=`sports-series:${createHash("sha256").update(actor.storeId+":"+requestKey).digest("hex").slice(0,32)}`;
 await tx.$executeRaw`INSERT INTO ${sportsSeriesTable(actor.storeId)} (id,"storeId","requestKey","templateId","nameSnapshot","roomId","coachId","startsAt","endsAt","pointCost",capacity,frequency,"enrollmentMode","learnerSnapshot","generatedThrough","createdById","updatedAt") VALUES (${id},${actor.storeId},${requestKey},${s.templateId},${s.nameSnapshot},${s.roomId},${s.coachId},${s.startsAt},${s.endsAt},${s.pointCost},${s.capacity},${rule.frequency},${rule.enrollment},${JSON.stringify(rule.students)}::jsonb,${toLocalDateStr(s.startsAt)}::date,${actor.userId},NOW()) ON CONFLICT ("storeId","requestKey") DO NOTHING`;
}
class SportsFixedCapacityError extends AppError {}
function assertSportsFixedCapacity(capacity:number,learners:number){
 if(!Number.isSafeInteger(capacity)||capacity<1||learners>capacity)throw new SportsFixedCapacityError("VALIDATION","固定課指定學員超過人數上限，請先調整容量或名單");
}
/** No card is reserved for an ongoing assigned place. Attendance resolves the current paid card. */
export async function addSportsFixedLearners(tx:Tx,actor:CourseActor,session:{id:string;templateId:string;startsAt:Date;endsAt:Date;pointCost:number;capacity:number},rule:SportsScheduleRule){
 if(!(await sportsNativePreview(actor.storeId))||!rule.perpetual)throw new AppError("FORBIDDEN","此店尚未開放運動固定課");
 if(rule.enrollment!=="ASSIGNED")assertSportsFixedCapacity(session.capacity,rule.students.length);
 if(!rule.students.length)return;
 const occupied=await tx.courseBooking.count({where:{storeId:actor.storeId,sessionId:session.id,status:{not:"CANCELLED"}}});
 if(rule.enrollment!=="ASSIGNED")assertSportsFixedCapacity(session.capacity,occupied+rule.students.length);
 for(const learner of rule.students){
  const customer=await tx.$queryRaw<Array<{name:string}>>`SELECT name FROM "Customer" WHERE id=${learner.customerId} AND "storeId"=${actor.storeId} AND "mergedIntoCustomerId" IS NULL`;
  if(!customer.length)throw new AppError("VALIDATION","學員不屬於本店");
  const duplicate=await tx.courseBooking.findFirst({where:{storeId:actor.storeId,customerId:learner.customerId,status:{not:"CANCELLED"},session:{cancelledAt:null,releasedAt:null,startsAt:{lt:session.endsAt},endsAt:{gt:session.startsAt}}}});
  if(duplicate)throw new AppError("CONFLICT","指定學員同時段已有課程");
  await tx.courseBooking.create({data:{storeId:actor.storeId,sessionId:session.id,customerId:learner.customerId,customerName:customer[0].name,cardId:null,bookingKind:"UNPAID",pointCost:0,operatorUserId:actor.userId,operatorName:actor.name,requestKey:`sports-fixed:${session.id}:${learner.customerId}`}});
 }
}
/** Automatic calendar expansion also checks subscription state before writing. */
type ExpectedSession={id:string;customers:string[]};
export async function materializeSportsMonth(tx:Tx,actor:CourseActor,first:string,last:string,target?:{requestKey:string;indexes:number[];created?:ExpectedSession[]}){
 if(!(await sportsNativePreview(actor.storeId)))return;
 const {assertStoreSubscriptionWritable}=await import("@/lib/subscription-guard");
 await assertStoreSubscriptionWritable(actor.storeId);
 const rules=await readSportsSeries(tx,actor.storeId);
 let skippedCapacity=false;
 for(const series of rules){
  if(target && series.requestKey!==target.requestKey)continue;
  if(series.cancelledAt)continue;
  const learners=sportsLearners.parse(series.learnerSnapshot);
  const source=await tx.$queryRaw<Array<{payload:unknown}>>`SELECT r.payload FROM "SportsStagingSessionRule" r JOIN "CourseSession" s ON s.id=r."sessionId" AND s."storeId"=r."storeId" WHERE r."storeId"=${actor.storeId} AND s."requestKey"=${series.requestKey} ORDER BY s."requestIndex" LIMIT 1`;
  if(!source.length)throw new AppError("CONFLICT","固定課規則不完整，請核對");
  const original=sportsScheduleRule.parse(source[0].payload);
  // Validate the entire pending series before its first write. A bad legacy
  // roster must neither partially expand nor roll back another healthy series.
  const pending:Array<{date:string;range:{startsAt:Date;endsAt:Date};index:number;students:SportsScheduleRule["students"]}>=[];
  try{
   for(let date=first;date<=last;date=addTaiwanDuration(date,1,"DAY")){
    const range=fixedSeriesOccurrenceOnDate(series,date);if(!range)continue;
    const index=Math.round((Date.parse(date+"T12:00:00Z")-Date.parse(toLocalDateStr(series.startsAt)+"T12:00:00Z"))/86400000)/(series.frequency==="BIWEEKLY"?14:7);
    if(await tx.courseSession.findUnique({where:{storeId_requestKey_requestIndex:{storeId:actor.storeId,requestKey:series.requestKey,requestIndex:index}}}))continue;
    const students=learners.filter(l=>!l.stopDate||date<l.stopDate).map(l=>({customerId:l.customerId,cardId:null}));
    if(original.enrollment!=="ASSIGNED")assertSportsFixedCapacity(series.capacity,students.length);
    pending.push({date,range,index,students});
   }
  }catch(error){
   if(!(error instanceof SportsFixedCapacityError))throw error;
   skippedCapacity=true;continue;
  }
  for(const {date,range,index,students} of pending){
   if(target && !target.indexes.includes(index))continue;
   await assertSportsSeriesFree(tx,actor.storeId,[range],series,series.requestKey);
   const conflict=await tx.courseSession.findFirst({where:{storeId:actor.storeId,cancelledAt:null,releasedAt:null,startsAt:{lt:range.endsAt},endsAt:{gt:range.startsAt},OR:[{roomId:series.roomId},{coachId:series.coachId}]}});
   const rental=await tx.courseRental.findFirst({where:{storeId:actor.storeId,roomId:series.roomId,cancelledAt:null,occupiedStartsAt:{lt:range.endsAt},occupiedEndsAt:{gt:range.startsAt}}});
   if(conflict||rental)throw new AppError("CONFLICT",`${date} 固定課時段有衝突，請先處理`);
   const s=await tx.courseSession.create({data:{...range,storeId:actor.storeId,templateId:series.templateId,nameSnapshot:series.nameSnapshot,roomId:series.roomId,coachId:series.coachId,pointCost:series.pointCost,capacity:series.capacity,requestKey:series.requestKey,requestIndex:index,createdById:series.createdById}});
   const {attachSportsSessionRules}=await import("./sports-staging-schedule");
   await attachSportsSessionRules(tx,actor,series.requestKey,{...original,students},[s.id]);
   target?.created?.push({id:s.id,customers:students.map(student=>student.customerId)});
  }
 }
 if(skippedCapacity)return "部分固定課名單超過人數上限，已略過異常系列；其他正常固定課繼續展課，既有課表仍可查看。";
}
export async function bindSportsAttendanceCard(tx:Tx,actor:CourseActor,bookingId:string){
 const b=await tx.courseBooking.findFirst({where:{id:bookingId,storeId:actor.storeId},include:{session:true}});
 if(!b||b.cardId||b.bookingKind!=="UNPAID")return;
 if(!(await sportsNativePreview(actor.storeId))||actor.customerId)throw new AppError("FORBIDDEN","固定課點名僅限本店授權人員");
 const [rule]=await tx.$queryRaw<Array<{planId:string|null;enrollment:string;payload:unknown}>>`SELECT "planId",enrollment,payload FROM "SportsStagingSessionRule" WHERE "storeId"=${actor.storeId} AND "sessionId"=${b.sessionId}`;
 if(!rule)throw new AppError("VALIDATION","找不到固定課權益規則，尚未扣抵");
 const picked=await findSportsCard(tx,actor.storeId,b.customerId!,[b.session],{...rule,enrollment:sportsBookingEnrollment(rule,b)??rule.enrollment});
 if(!picked)throw new AppError("VALIDATION","學員沒有適用且足額的有效方案；尚未扣堂，請先購買或續課");
 await tx.courseBooking.update({where:{id:b.id},data:{cardId:picked.card.id,bookingKind:"CARD",...(b.requestKey.startsWith("sports-makeup:")?{makeupForBookingId:b.requestKey.split(":")[1]}:{}),pointCost:picked.cost}});
}

/** Batch only the existence check. Cancelled/moved rows still occupy their original index. */
export async function sportsMonthHasMissingOccurrences(tx:Pick<Tx,"courseSession">,storeId:string,rules:FixedCourseSeries[],first:string,last:string){
 return (await missingSportsBatches(tx,storeId,rules,first,last)).length>0;
}

// This is a work list, never authority to write. Re-read the current series,
// exclusions, roster and unique occurrence keys under the store lock.
async function missingSportsBatches(tx:Pick<Tx,"courseSession">,storeId:string,rules:FixedCourseSeries[],first:string,last:string){
 const batches:Array<{requestKey:string;indexes:number[]}>=[];
 const expected=calendarSyncPhase("missing_plan",()=>rules.map(series=>{
  const indexes:number[]=[];
  for(let date=first;date<=last;date=addTaiwanDuration(date,1,"DAY"))if(fixedSeriesOccurrenceOnDate(series,date))indexes.push(Math.round((Date.parse(date+"T12:00:00Z")-Date.parse(toLocalDateStr(series.startsAt)+"T12:00:00Z"))/86400000)/(series.frequency==="BIWEEKLY"?14:7));
  return {requestKey:series.requestKey,indexes};
 }).filter(row=>row.indexes.length));
 // Bound SQL parameters for large stores without reverting to one round-trip per series.
 for(let offset=0;offset<expected.length;offset+=250){
  const batch=expected.slice(offset,offset+250);
  calendarCount("missing_batches",Math.floor(offset/250)+1);
  const rows=await calendarPhase("missing_batch",()=>tx.courseSession.findMany({where:{storeId,OR:batch.map(row=>({requestKey:row.requestKey,requestIndex:{in:row.indexes}}))},select:{requestKey:true,requestIndex:true}}));
  const existing=new Map<string,Map<number,number>>();
  for(const row of rows){
   const indexes=existing.get(row.requestKey)??new Map<number,number>();
   indexes.set(row.requestIndex,(indexes.get(row.requestIndex)??0)+1);
   existing.set(row.requestKey,indexes);
  }
  for(const row of batch){
   const missing=row.indexes.filter(index=>existing.get(row.requestKey)?.get(index)!==1);
   // Limit lock hold time without extending the transaction timeout.
   for(let i=0;i<missing.length;i+=2){
    batches.push({requestKey:row.requestKey,indexes:missing.slice(i,i+2)});
   }
  }
 }
 return batches;
}

/** Existing/cancelled/moved occurrences count as generated; never resurrect an exception. */
export async function ensureSportsMonth(actor:CourseActor,first:string,last:string,verify=false){
 if(!(await calendarPhase("sports_scope",()=>sportsNativePreview(actor.storeId))))return;
 const {isStoreSubscriptionWriteBlocked}=await import("@/lib/subscription-guard");
 if(await calendarPhase("subscription",()=>isStoreSubscriptionWriteBlocked(actor.storeId)))return;
 const {coursePrisma}=await import("@/lib/course-db");
 // Reconcile previously recorded no-shows in this visible range, without
 // touching debit entries, makeup credit, or any other tenant.
 const releasedCandidates=await calendarPhase("release_candidates",()=>coursePrisma.courseSession.findMany({where:{storeId:actor.storeId,cancelledAt:null,releasedAt:null,startsAt:{gte:parseTaipeiDateTime(first,"00:00")!,lt:parseTaipeiDateTime(addTaiwanDuration(last,1,"DAY"),"00:00")!},bookings:{some:{status:"NO_SHOW"},none:{status:{notIn:["CANCELLED","NO_SHOW"]}}}},select:{id:true}}));
 calendarCount("release_candidates",releasedCandidates.length);
 if(releasedCandidates.length){const {courseTransaction}=await import("./course-access");const {syncCourseRelease}=await import("./course-booking");await calendarPhase("release_transaction",()=>courseTransaction(actor.storeId,async tx=>{for(const s of releasedCandidates)await syncCourseRelease(tx,actor.storeId,s.id);}));}
 const rules=await calendarPhase("series",()=>readSportsSeries(coursePrisma,actor.storeId));
 calendarCount("series",rules.length);
 const batches=await calendarPhase("missing_occurrences",()=>missingSportsBatches(coursePrisma,actor.storeId,rules,first,last));
 if(!batches.length)return;
 const {courseTransaction}=await import("./course-access");
 return calendarPhase("materialize",async()=>{
  let warning:string|undefined;
  const created:ExpectedSession[]=[];
  for(const batch of batches){
   const result=await courseTransaction(actor.storeId,tx=>materializeSportsMonth(tx,actor,first,last,verify?{...batch,created}:batch));
   if(result)warning=result;
  }
  if(!warning&&created.length){
   // Only a committed materialization can provide recovery evidence.
   try{
    const {after}=await import("next/server");
    after(async()=>{
     try{
      const {prisma}=await import("@/lib/db");
      const storeId=actor.storeId;
      if(!await prisma.store.findFirst({where:{id:storeId,slug:"silverlily"},select:{id:true}}))return;
      let ok=!await sportsMonthHasMissingOccurrences(coursePrisma,storeId,rules,first,last);
      for(let i=0;ok&&i<created.length;i+=100){
       const batch=created.slice(i,i+100);
       const saved=await coursePrisma.courseSession.findMany({
        where:{storeId,id:{in:batch.map(s=>s.id)},cancelledAt:null},
        select:{id:true,bookings:{where:{storeId,status:"RESERVED"},select:{customerId:true}}},
       });
       ok=batch.every(s=>{
        const roster=saved.find(r=>r.id===s.id)?.bookings;
        return roster?.length===s.customers.length&&s.customers.every(id=>roster.some(b=>b.customerId===id));
       });
      }
      await prisma.$executeRaw`INSERT INTO "OpsIncidentSignal"(scope,source,code,ref,"at",ok)
       VALUES (${storeId},'OPS-1800','CALENDAR',${created[0].id},timezone('UTC',now()),${ok}) ON CONFLICT DO NOTHING`;
     }catch{console.warn("Calendar verification unavailable");}
    });
   }catch{console.warn("Calendar verification could not start");}
  }
  return warning;
 });
}
