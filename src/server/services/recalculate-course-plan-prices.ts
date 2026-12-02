import "server-only";
import type {Prisma} from "../../../generated/course-client";
import {todayRange} from "@/lib/date-utils";
import {courseChargeSnapshot} from "@/lib/course-charge-settings";
/** Catalog prices update today's/future uncollected quotes; existing sales keep their agreed prices. */
export async function recalculateCoursePlanPrices(tx:Prisma.TransactionClient,actor:{storeId:string;userId:string},planId:string,previousPrice:number,price:number){
 if(previousPrice===price)return;
 const effectiveFrom=todayRange().start;
 const sessions=await tx.$queryRaw<Array<{id:string;chargeSnapshot:unknown}>>`
  SELECT s.id,s."chargeSnapshot" FROM "CourseSession" s
  WHERE s."storeId"=${actor.storeId} AND s."chargeSnapshot"->>'planId'=${planId}
    AND s."cancelledAt" IS NULL AND s."startsAt">=${effectiveFrom}
    AND NOT EXISTS (SELECT 1 FROM "CourseBooking" b WHERE b."storeId"=s."storeId" AND b."sessionId"=s.id AND b.status<>'CANCELLED')
  ORDER BY s.id FOR UPDATE`;
 for(const session of sessions){
  const parsed=courseChargeSnapshot.safeParse(session.chargeSnapshot);
  if(!parsed.success)continue;
  const units=previousPrice>0?parsed.data.price/previousPrice:1;
  // Preserve explicit class-specific quotes rather than guessing their head count.
  if(!Number.isSafeInteger(units)||units<1)continue;
  const next={...parsed.data,price:price*units,trialFeeBase:price*units};
  await tx.$executeRaw`UPDATE "CourseSession" SET "chargeSnapshot"=${JSON.stringify(next)}::jsonb WHERE "storeId"=${actor.storeId} AND id=${session.id}`;
  await tx.$executeRaw`INSERT INTO "AuditLog" (id,"actorUserId","storeId",module,"targetType","targetId",action,"beforeJson","afterJson")
    VALUES (${crypto.randomUUID()},${actor.userId},${actor.storeId},'COURSE','CourseSession',${session.id},'UPDATE_FUTURE_QUOTE',${JSON.stringify(parsed.data)}::jsonb,${JSON.stringify({quote:next,effectiveFrom})}::jsonb)`;
 }
}
