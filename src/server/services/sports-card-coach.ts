import "server-only";
import {courseCalendarRead} from './course-calendar-read-scope';
import {readCourseCalendarSessions} from '@/server/queries/course-session-detail';
import type {Prisma} from "../../../generated/course-client";
import {cardChargeSettings,courseChargeAllowsProvider,courseChargeSettings} from "@/lib/course-charge-settings";

export function sportsCardCoachCheck(tx:Pick<Prisma.TransactionClient,"$queryRaw">&Partial<Pick<Prisma.TransactionClient,"courseSession">>,storeId:string,sessionId?:string){
 const calendar=sessionId?courseCalendarRead(tx,storeId,sessionId):undefined;
 const qualifications=new Map<string,Promise<Array<{courseQualifiedTemplateIds:string[]}>>>();
 return async (card:NonNullable<Parameters<typeof cardChargeSettings>[0]>,session:{templateId:string;coachId?:string})=>{
  const saved=cardChargeSettings(card);
  if(saved==null)return true;
  const charge=courseChargeSettings.safeParse(saved);
  const {coachId,templateId}=session;
  if(!charge.success||!coachId)return false;
  const current=courseChargeSettings.safeParse(card.plan?.chargeSettings);
  if(charge.data.providerScope!==undefined||!current.success||current.data.providerScope==="SELECTED"){
   return courseChargeAllowsProvider(charge.data,coachId);
  }
  if(current.data.providerScope===undefined&&courseChargeAllowsProvider(charge.data,coachId))return true;
  // A legacy list predates qualification-based plans. Check the scheduled item
  // against the same confirmed staff qualifications used when scheduling it.
  let staff=qualifications.get(coachId);
  if(!staff){
   if(calendar&&sessionId){
    // The authorized detail query already has all visible session coaches.
    // Ask for only these IDs, lazily on the first legacy qualification check.
    staff=calendar.once('sports-coach-qualifications',async()=>{
     const sessions=await readCourseCalendarSessions(tx,storeId,sessionId);
     if(!sessions)throw new Error('Calendar qualification scope missing');
     const coachIds=[...new Set(sessions.flatMap(row=>row.coachId?[row.coachId]:[]))];
     const rows=coachIds.length?await tx.$queryRaw<Array<{id:string;courseQualifiedTemplateIds:string[]}>>`
      SELECT id,"courseQualifiedTemplateIds" FROM "Staff"
      WHERE id=ANY(${coachIds}::text[]) AND "storeId"=${storeId} AND status::text='ACTIVE'
        AND "courseCoachEnabled" AND "courseQualificationsConfirmed"`:[];
     return {sessions:new Map(sessions.map(row=>[row.id,row.coachId])),staff:new Map(rows.map(row=>[row.id,row.courseQualifiedTemplateIds]))};
    }).then(batch=>{
     const ids=batch.staff.get(coachId);
     return batch.sessions.get(sessionId)===coachId&&ids?[{courseQualifiedTemplateIds:ids}]:[];
    });
   }else staff=tx.$queryRaw<Array<{courseQualifiedTemplateIds:string[]}>>`
    SELECT "courseQualifiedTemplateIds" FROM "Staff"
    WHERE id=${coachId} AND "storeId"=${storeId} AND status::text='ACTIVE'
      AND "courseCoachEnabled" AND "courseQualificationsConfirmed"`;
   qualifications.set(coachId,staff);
  }
  return (await staff)[0]?.courseQualifiedTemplateIds.includes(templateId)??false;
 };
}
