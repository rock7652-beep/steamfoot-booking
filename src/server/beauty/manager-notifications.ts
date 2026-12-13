import "server-only";
import { prisma } from "@/lib/db";
import { beautyPrisma } from "@/lib/beauty-db";
import { beautyNotificationDeliveryBlocked,beautyNotificationActivationAt } from "@/lib/beauty/notification-policy";
import { hasStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { addTaiwanDuration, dayRange, formatTWDateTime, parseTaipeiDateTime, toLocalDateStr } from "@/lib/date-utils";
import { deriveBaseUrl } from "@/lib/base-url";
import { deliverManagerNotification, type ManagerDeliveryResult } from "@/server/services/manager-notification-delivery";
import { dailyDigestEventKey, dailyTodoCounts, dailyTodoLines, dailyTodoTotal } from "@/server/services/daily-todo";

/** Final authoritative opt-in, also used by the common transport. Never imports recipients. */
export async function beautyManagerDeliveryAllowed(storeId: string) {
  if (beautyNotificationDeliveryBlocked()) return false;
  const store = await prisma.store.findFirst({where:{id:storeId,industryModule:"BEAUTY",isDemo:false,operatingStatus:"ACTIVE"},select:{id:true}});
  if (!store || !await hasStoreFeature(storeId,FEATURES.LINE_REMINDER)) return false;
  return !!(await beautyPrisma.beautySetting.findUnique({where:{storeId},select:{notifications:true}}))?.notifications;
}
function managerUrl(slug:string, date:Date, payment=false) {
  const url = new URL(`/s/${encodeURIComponent(slug)}/admin/dashboard/beauty`,deriveBaseUrl());
  url.searchParams.set("tab",payment?"營運":"班表");
  url.searchParams.set("date",toLocalDateStr(date));
  return url.toString();
}
async function storeFor(storeId:string) {
  if (!await beautyManagerDeliveryAllowed(storeId)) return null;
  return prisma.store.findFirst({where:{id:storeId,industryModule:"BEAUTY"},select:{id:true,name:true,slug:true}});
}
const fresh = (date:Date,now:Date) => {
  const activatedAt=beautyNotificationActivationAt();
  return date<=now && now.getTime()-date.getTime()<15*60_000 && (!activatedAt||date>=activatedAt);
};

/** Post-commit observers: a notification error can never undo a booking/purchase.
 * No scanning/backfill on re-enable. Same request uses the original group/order key. */
export async function notifyBeautyBookingManagers(storeId:string,groupId:string,now=new Date()) {
  if (beautyNotificationDeliveryBlocked()) return;
  try {
    const store=await storeFor(storeId);
    if (!store) return;
    const group=await beautyPrisma.beautyGroup.findFirst({where:{id:groupId,storeId},include:{items:true}});
    if (!group || !fresh(group.createdAt,now) || !group.items.length || group.items.some(b=>b.status!=="RESERVED"||b.startsAt<=now)) return;
    const trial=group.items.every(b=>b.isTrial);
    const sameDay=group.items.every(b=>toLocalDateStr(b.startsAt)===toLocalDateStr(now));
    if (!trial && !sameDay) return;
    // An AUDIT row is the original authenticated actor; manager-created groups are not customer notices.
    const source=await beautyPrisma.beautyEvent.findFirst({where:{storeId,kind:"BOOK_GROUP",status:"AUDIT",body:{contains:groupId}},select:{userId:true,body:true}});
    if (!source) return;
    const origin=JSON.parse(source.body);
    if (origin.groupId!==groupId || origin.managerNoticeEligible!==true) return;
    if (!trial) {
      if (!source.userId || !group.customerId || !await prisma.customer.findFirst({where:{id:group.customerId,storeId,userId:source.userId,mergedIntoCustomerId:null},select:{id:true}})) return;
    }
    await deliverManagerNotification({storeId,eventCreatedAt:group.createdAt,eventKey:`beauty-booking-created:${group.id}`,type:trial?"PUBLIC_TRIAL_BOOKING_CREATED":"SAME_DAY_BOOKING_CREATED",sameDayTrial:trial&&sameDay,
      messages:[{type:"text",text:[trial?"新體驗預約":"今日新增預約",store.name,`預約人：${group.contactName}`,`人數：${new Set(group.items.map((item,index)=>item.customerId??`slot:${index}`)).size} 位${new Set(group.items.map(item=>+item.startsAt)).size>1?` · ${group.items.length} 段服務`:""}`,...group.items.map(b=>`${b.personName}｜${b.serviceName}｜${formatTWDateTime(b.startsAt)}–${formatTWDateTime(b.endsAt).slice(11)}`),`查看預約：${managerUrl(store.slug,group.startsAt)}`].join("\n")}],
      beforeDeliver:async()=>fresh(group.createdAt,new Date())&&await beautyPrisma.beautyAppointment.count({where:{storeId,groupId,status:"RESERVED",startsAt:{gt:new Date()}}})===group.items.length,
    });
  } catch { console.error("[Beauty manager notification] booking observer failed",{storeId}); }
}
export async function notifyBeautyPurchaseManagers(storeId:string,purchaseId:string,now=new Date()) {
  if (beautyNotificationDeliveryBlocked()) return;
  try {
    const store=await storeFor(storeId);
    if (!store) return;
    const order=await beautyPrisma.beautyPurchase.findFirst({where:{id:purchaseId,storeId,status:"PENDING"}});
    if (!order||!fresh(order.createdAt,now)) return;
    const source=await beautyPrisma.beautyEvent.findFirst({where:{storeId,kind:"PURCHASE_PENDING",status:"AUDIT",body:{contains:purchaseId}},select:{body:true}});
    if(!source)return;
    const origin=JSON.parse(source.body);
    if(origin.orderId!==purchaseId||origin.managerNoticeEligible!==true)return;
    const customer=await prisma.customer.findFirst({where:{id:order.customerId,storeId,mergedIntoCustomerId:null},select:{name:true}});
    const plan=order.snapshot as {name?:unknown;price?:unknown};
    if (!customer||typeof plan?.name!=="string"||typeof plan?.price!=="number") return;
    await deliverManagerNotification({storeId,eventCreatedAt:order.createdAt,eventKey:`beauty-purchase-pending:${order.id}`,type:"TRANSFER_PENDING_CONFIRMATION",messages:[{type:"text",text:["美業方案待確認付款",store.name,`顧客：${customer.name}`,`方案：${plan.name}`,`應付金額：NT$${plan.price}`,`後四碼：${order.lastFour}`,`查看待核帳訂單：${managerUrl(store.slug,now,true)}`].join("\n")}],beforeDeliver:async()=>!!await beautyPrisma.beautyPurchase.findFirst({where:{id:purchaseId,storeId,status:"PENDING"},select:{id:true}})});
  } catch { console.error("[Beauty manager notification] purchase observer failed",{storeId}); }
}

/** The start of a daily quarter-hour window when now is inside it (and after delivery was activated); otherwise null. */
function dailyWindowStart(day:string,time:string,now:Date,activatedAt:Date|null|undefined){
  const at=parseTaipeiDateTime(day,time)!;
  if(now<at||now.getTime()-at.getTime()>=15*60_000||activatedAt&&at<activatedAt)return null;
  return at;
}

/** Existing Beauty cron, no new schedule. Reads Beauty data only after every off guard.
 * End time is actual service duration; no steamfoot fixed one-hour assumption. */
export async function runBeautyManagerReminders(now=new Date()) {
  const result={sent:0,skipped:0,failed:0};
  if (beautyNotificationDeliveryBlocked()) return result;
  const stores=await prisma.store.findMany({where:{industryModule:"BEAUTY",operatingStatus:"ACTIVE",isDemo:false},select:{id:true,name:true,slug:true}});
  const count=(r:ManagerDeliveryResult)=>{if(r.status==="sent"){result.sent+=r.sentCount;result.failed+=r.failedCount;}else if(r.status==="failed")result.failed++;else result.skipped++;};
  for (const store of stores) {
    try {
      if (!await beautyManagerDeliveryAllowed(store.id)) continue;
      const today=toLocalDateStr(now),yesterday=dayRange(addTaiwanDuration(today,-1,"DAY"));
      const due=new Date(now.getTime()-60*60_000);
      const activatedAt=beautyNotificationActivationAt();
      const starts=activatedAt&&activatedAt>yesterday.start?activatedAt:yesterday.start;
      const candidates=await beautyPrisma.beautyAppointment.findMany({where:{storeId:store.id,status:"RESERVED",endsAt:{gte:starts,lte:due}},orderBy:{endsAt:"asc"},take:100});
      for (const b of candidates) count(await deliverManagerNotification({storeId:store.id,eventCreatedAt:new Date(b.endsAt.getTime()+60*60_000),type:"INCOMPLETE_SERVICE_REMINDER",eventKey:`beauty-incomplete:${b.id}:${b.endsAt.toISOString()}`,messages:[{type:"text",text:["服務尚未完成",store.name,`${b.personName}｜${b.serviceName}`,`${formatTWDateTime(b.startsAt)}–${formatTWDateTime(b.endsAt).slice(11)}`,"服務結束一小時後仍未完成，請核對。",`前往後台處理：${managerUrl(store.slug,b.startsAt)}`].join("\n")}],beforeDeliver:async()=>!!await beautyPrisma.beautyAppointment.findFirst({where:{id:b.id,storeId:store.id,status:"RESERVED",endsAt:b.endsAt},select:{id:true}})}));
      // Only the 22:00 and 09:00 quarter-hour windows, never late catch-up after a disabled period.
      const {sendStoreManagerReport,storeManagerReportEventKey,storeManagerReportEveningFrom,STORE_MANAGER_REPORT_TIME}=await import("@/server/services/daily-action-digest");
      const evening=dailyWindowStart(today,STORE_MANAGER_REPORT_TIME,now,activatedAt);
      if(evening){
        // AI 數位店長日報 (P4-3), at 22:00 for the day so far: the shared report, sent to recipients who turned it on
        // (only where the store AI is live); it carries today's to-dos to recipients who also receive the digest.
        const todayTodo=await dailyTodoCounts("beauty",store.id,now,undefined,"today");
        const sent=await sendStoreManagerReport(store.id,store.slug,today,now,{...todayTodo,waitingSupport:0,waitingSupportNames:[]},false);
        if(sent.failed)result.failed++;
        continue;
      }
      const nine=dailyWindowStart(today,"09:00",now,activatedAt);
      if(!nine)continue;
      const todo=await dailyTodoCounts("beauty",store.id,now);
      if(!dailyTodoTotal(todo))continue;
      // Last night's report already carried the to-dos to recipients who receive both: they get no separate digest.
      const lastNight=addTaiwanDuration(today,-1,"DAY"),reportKey=storeManagerReportEventKey(store.id,lastNight),reportFrom=storeManagerReportEveningFrom(lastNight);
      // The shared 每日待辦 wording (P3-2), with the store name 美業 has always shown.
      const text=["☀️ 今日待辦",store.name,"",...dailyTodoLines("beauty",todo),"",`共 ${dailyTodoTotal(todo)} 件待處理`,"",`前往後台：${managerUrl(store.slug,now,true)}`].join("\n");
      count(await deliverManagerNotification({storeId:store.id,eventCreatedAt:nine,type:"DAILY_ACTION_DIGEST",eventKey:dailyDigestEventKey("beauty",store.id,today),messages:[{type:"text",text}],beforeDeliver:async()=>{const current=await dailyTodoCounts("beauty",store.id,now);return current.pendingPayment===todo.pendingPayment&&current.incompleteService===todo.incompleteService;},
        messagesFor:async(recipient:{id:string})=>(await (await import("@/server/services/daily-report-merge")).reportCarriedTodo(store.id,recipient.id,reportKey,undefined,reportFrom))?[]:null}));
    } catch { result.failed++;console.error("[Beauty manager notification] reminder scan failed",{storeId:store.id}); }
  }
  return result;
}
