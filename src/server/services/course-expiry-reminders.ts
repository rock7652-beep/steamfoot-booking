import "server-only";
import { courseReminderAlreadySent } from "./course-reminder-merge-dedupe";
import {deliverCourseCardNotification} from "./course-card-notification-delivery";
import {createHash} from "node:crypto";
import {prisma} from "@/lib/db";
import {coursePrisma} from "@/lib/course-db";
import {addTaiwanDuration,dayRange,toLocalDateStr} from "@/lib/date-utils";
import {parseCourseExpiryPlan} from "@/lib/course-plan-reminders";
import {courseExpirySettingId, courseExpiryPlanPrefix, courseExpiryPlanId} from "@/lib/course-expiry-reminder";
import {courseReminderStoreGate} from "./course-reminder-store-gate";
import {courseMemberNotificationUrl} from "./course-delivery-links";
import {buildPlanExpiryLineMessages} from "./plan-expiry-notifications";

export async function getCourseExpiryCandidates(storeId:string,now=new Date()) {
  if(!(await prisma.store.findFirst({where:{id:storeId,industryModule:"COURSE"},select:{id:true}}))) return [];
  const settings = await prisma.messageTemplate.findMany({where:{storeId,id:{startsWith:courseExpiryPlanPrefix(storeId)}},select:{id:true,body:true}});
  const rules = new Map(settings.map(row => [row.id, parseCourseExpiryPlan(row.body)]));
  const dayOffsets = [...new Set([14,7,...[...rules.values()].filter(rule=>rule.enabled).flatMap(rule=>rule.days)])];
  const dates=dayOffsets.map(days=>({days,date:addTaiwanDuration(toLocalDateStr(now),days,"DAY")}));
  const cards=await coursePrisma.coursePointCard.findMany({where:{storeId,closedAt:null,remaining:{gt:0},OR:dates.map(d=>({expiresAt:{gte:dayRange(d.date).start,lte:dayRange(d.date).end}}))},include:{members:true,bookings:{where:{storeId,status:"RESERVED"},select:{pointCost:true}}}});
  return cards.flatMap(card=>{
    const expiry = card.expiresAt;
    if (expiry === null) return []; // No-expiry never produces an expiry reminder.
    const rule = rules.get(courseExpiryPlanId(storeId,card.planId)) ?? parseCourseExpiryPlan();
    const phase=rule.enabled ? dates.find(d=>rule.days.includes(d.days) && d.date===toLocalDateStr(expiry)) : undefined;
    const held=card.bookings.reduce((n,b)=>n+b.pointCost,0);
    return phase&&card.remaining>held?[{card,held,...phase}]:[];
  });
}

export async function runCourseExpiryReminders(now=new Date(),onlyStoreId?:string) {
  const summary={total:0,sent:0,skipped:0,failed:0,storesNotActivated:0,storeErrors:0};
  const settings=await prisma.messageTemplate.findMany({where:{id:{startsWith:"course-expiry-reminder-enabled:"},body:"enabled",...(onlyStoreId?{storeId:onlyStoreId}:{}),store:{industryModule:"COURSE"}},include:{store:{select:{id:true,slug:true,name:true}}}});
  for(const setting of settings) {
    const store=setting.store;
    if(!store || setting.id!==courseExpirySettingId(store.id)) continue;
    // One store's module state or failure never stops the other stores' reminders.
    let gate;
    try { gate=await courseReminderStoreGate(store.id); }
    catch (error) { summary.storeErrors++;summary.failed++;console.error("[Course expiry reminders] store check failed",{storeId:store.id,error:error instanceof Error?error.name:"Unknown"});continue; }
    if(gate==="NOT_ACTIVATED"){summary.storesNotActivated++;continue;}
    if(gate!=="READY") continue;
    try {
    for(const candidate of await getCourseExpiryCandidates(store.id,now)) {
      const people=await prisma.customer.findMany({where:{storeId:store.id,id:{in:candidate.card.members.map(m=>m.customerId)},mergedIntoCustomerId:null},select:{id:true,name:true,lineUserId:true,lineLinkStatus:true}});
      for(const person of people) {
        summary.total++;
        const hash=createHash("sha256").update(`${store.id}:${candidate.card.id}:${person.id}:${candidate.date}:${candidate.days}`).digest("hex");
        const id=`course-expiry:${hash}`;
        const key=`${hash.slice(0,8)}-${hash.slice(8,12)}-4${hash.slice(13,16)}-a${hash.slice(17,20)}-${hash.slice(20,32)}`;
        try {
          const status=await prisma.$transaction(async tx=>{
            await tx.$queryRaw`SELECT id FROM "Store" WHERE id=${store.id} FOR UPDATE`;
            if(!(await tx.messageTemplate.findFirst({where:{id:setting.id,storeId:store.id,body:"enabled"}}))) return "SKIPPED";
            const override = await tx.messageTemplate.findFirst({where:{id:courseExpiryPlanId(store.id,candidate.card.planId),storeId:store.id},select:{body:true}});
            const currentRule = parseCourseExpiryPlan(override?.body);
            if(!currentRule.enabled || !currentRule.days.includes(candidate.days)) return "SKIPPED";
            if(await courseReminderAlreadySent(tx,store.id,person.id,customerId=>`course-expiry:${createHash("sha256").update(`${store.id}:${candidate.card.id}:${customerId}:${candidate.date}:${candidate.days}`).digest("hex")}`)) return "SKIPPED";
            const current=await tx.$queryRaw<Array<{remaining:number;held:number}>>`SELECT c.remaining,COALESCE((SELECT SUM(b."pointCost") FROM "CourseBooking" b WHERE b."storeId"=c."storeId" AND b."cardId"=c.id AND b.status='RESERVED'),0)::int AS held FROM "CoursePointCard" c WHERE c.id=${candidate.card.id} AND c."storeId"=${store.id} AND c."planId"=${candidate.card.planId} AND c."closedAt" IS NULL AND c."expiresAt"=${candidate.card.expiresAt} AND EXISTS(SELECT 1 FROM "CourseCardMember" m WHERE m."cardId"=c.id AND m."storeId"=c."storeId" AND m."customerId"=${person.id})`;
            if(!current[0] || current[0].remaining<=current[0].held) return "SKIPPED";
            const url=courseMemberNotificationUrl(store.slug,"plans");
            const messages=buildPlanExpiryLineMessages({customerName:person.name,planName:candidate.card.nameSnapshot,remainingSessions:current[0].remaining-current[0].held,expiryDate:new Date(candidate.date+"T00:00:00Z"),daysUntilExpiry:candidate.days,storeSlug:store.slug,course:{storeName:store.name,unit:candidate.card.unit==="SESSION"?"SESSION":"POINT",remaining:current[0].remaining,held:current[0].held,url:url.toString(),bookingUrl:courseMemberNotificationUrl(store.slug,"schedule",undefined,"book").toString(),purchaseUrl:courseMemberNotificationUrl(store.slug,"shop",undefined,"book").toString()}});
            await tx.messageLog.upsert({where:{id},create:{id,templateId:setting.id,storeId:store.id,customerId:person.id,courseCardId:candidate.card.id,channel:"LINE",status:"PENDING",renderedBody:messages[0].altText},update:{status:"PENDING",errorMessage:null}});
            return deliverCourseCardNotification(tx,{id,storeId:store.id,person,messages,retryKey:key,now});
          },{timeout:25000});
          if(status==="SENT")summary.sent++;else if(status==="FAILED")summary.failed++;else summary.skipped++;
        } catch {
          summary.failed++;
          try {
            await prisma.messageLog.upsert({where:{id},create:{id,templateId:setting.id,storeId:store.id,customerId:person.id,courseCardId:candidate.card.id,channel:"LINE",status:"FAILED",renderedBody:"課程方案到期提醒",errorMessage:"發送結果未確認，重試沿用同一發送識別碼"},update:{}});
            await prisma.messageLog.updateMany({where:{id,storeId:store.id,status:{not:"SENT"}},data:{status:"FAILED",errorMessage:"發送結果未確認，重試沿用同一發送識別碼"}});
          } catch { /* Preserve the cron failure count if the database is unavailable. */ }
          console.error("[Course expiry] delivery result unconfirmed",{storeId:store.id,cardId:candidate.card.id});
        }
      }
    }
    } catch (error) {
      summary.storeErrors++;summary.failed++;
      console.error("[Course expiry reminders] store failed",{storeId:store.id,error:error instanceof Error?error.name:"Unknown"});
    }
  }
  return summary;
}
