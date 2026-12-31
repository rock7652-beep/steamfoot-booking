import "server-only";
import {courseCalendarRead} from "@/server/services/course-calendar-read-scope";
import {coursePrisma} from "@/lib/course-db";
import {memoizeCourseReadRequest} from "@/server/services/course-read-request-memo";
import type {Prisma} from "../../../generated/course-client";

const SESSION_SELECT={id:true,coachId:true,enrollmentMode:true,bookingAudience:true,chargeSnapshot:true,startsAt:true,templateId:true,requestKey:true,requestIndex:true,pointCost:true,teacherNote:true,teacherAttendance:true,teacherAttendanceReason:true,teacherMakeupForSessionId:true,template:{select:{classType:true,musicTermLessons:true,musicSubjectId:true,musicSubject:{select:{isActive:true}},waitlistStopMinutes:true,waitlistEnabled:true,waitlistLimit:true}}} as const;

/** Shared session metadata for the detail, waitlist and balance readers.
 * Financial rows remain independent live queries; no cross-request cache. */
export function readCourseCalendarSessions(reader:Partial<Pick<Prisma.TransactionClient,"courseSession">>,storeId:string,sessionId:string){
  const calendar=courseCalendarRead(reader,storeId,sessionId);
  if(!calendar)return undefined;
  // Only the caller's authorized ordinary reader can reach the session query.
  const sessions=reader.courseSession;
  return sessions?calendar.once('sessions',()=>sessions.findMany({relationLoadStrategy:'join',where:{storeId,id:{in:[...calendar.sessionIds]}},select:SESSION_SELECT})):undefined;
}
export function readCourseSessionDetail(storeId:string,sessionId:string){
  const sessions=readCourseCalendarSessions(coursePrisma,storeId,sessionId);
  if(sessions)return sessions.then(rows=>rows.find(row=>row.id===sessionId)??null);
  return memoizeCourseReadRequest(coursePrisma,JSON.stringify(["session",storeId,sessionId]),()=>coursePrisma.courseSession.findFirst({
    relationLoadStrategy:"join",
    where:{id:sessionId,storeId},
    select:SESSION_SELECT,
  }));
}
