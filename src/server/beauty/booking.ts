import {captureTrialFeeBase} from '@/lib/trial-fee-basis';
import {expandServiceJourney} from '@/lib/beauty/expand-service-journey';
import {beautyOpenTimeWindows} from "@/lib/beauty/open-time-windows";
import {assertTechnicianCanComplete} from './technician-service';
import {prepareBeautyBookingGoods,persistBeautyBookingGoods} from './booking-shared-goods';
import {isBeautyServiceAddOnsEnabled} from '@/server/services/add-on-access';
import {baseServiceCollected} from "@/lib/beauty/add-on-finance";
import {resolveAddOns,addOnTotals,addOnSnapshots} from "@/lib/beauty/add-ons";
import {serviceDuration} from "@/lib/beauty/service-duration";
import {beautyRetiredSettings} from '@/lib/beauty/retired-settings';
import {beautyServiceStoreCost} from '@/lib/beauty/sale-allocation';
import {readBeautyChargeFinance} from './charge-finance';
import {beautyChargeRulesEnabled,isEmptyBeautyStore,readCatalogCharge,readCardCharge,readAppointmentCharge,chargeAllowedIds,writeAppointmentCharge} from './charge-runtime';
import {assertBeautyTrialEligibility} from "./trial-eligibility";
import {beautyPaymentVisibility} from "./transaction-revisions";
import "server-only";
import {recordBeautyStoreNotice} from "./store-notices";
import {resolveDigitalManagerNotice} from "@/server/services/digital-manager-notices";
import {beautyNotificationDeliveryBlocked} from "@/lib/beauty/notification-policy";
import { cardAllowsRecipient,halfHourRule } from "@/lib/beauty/member-booking";
import { AppError } from "@/lib/errors";
import {
  dayRange,
  formatTWDateTime,
  parseTaipeiDateTime,
  toLocalDateStr,
  addTaiwanDuration,
} from "@/lib/date-utils";
import {
  type Hour,
  type Special,
} from "@/lib/course-business-hours";
import { serviceDayRule } from "@/server/services/service-hours-state";
import {
  applySlotOverrides,
  type SlotOverrideRow,
} from "@/lib/business-hours-resolver";
import { allocateParty, serviceFee } from "@/lib/beauty/allocation";
import type { PartyInput } from "@/lib/beauty/contracts";
import type {
  Prisma,
  BeautyAppointment,
  BeautyCard,
} from "../../../generated/beauty-client";
import { command, audit, type BeautyActor } from "./access";
export type Tx = Prisma.TransactionClient;
type CardAvailabilityCache={cards:Map<string,Promise<BeautyCard|null>>;held:Map<string,Promise<number>>};
export type BookingPartyInput=Omit<PartyInput,'people'>&{memberTrialChoices?:boolean;people:(PartyInput['people'][number]&{pendingIdentity?:boolean})[]};
/** Same customer occupancy rule as the exclusion constraint, under the Store lock. */
export async function assertCustomerAvailable(
  tx: Tx,
  storeId: string,
  customerId: string | null,
  startsAt: Date,
  occupiedEndsAt: Date,
  excludeId?: string,
) {
  if (!customerId) return;
  if (await tx.beautyAppointment.count({
    where: {
      storeId,
      customerId,
      ...(excludeId ? { id: { not: excludeId } } : {}),
      status: { not: "CANCELLED" },
      startsAt: { lt: occupiedEndsAt },
      occupiedEndsAt: { gt: startsAt },
    },
  })) throw new AppError("CONFLICT", `${formatTWDateTime(startsAt)}–${formatTWDateTime(occupiedEndsAt)} 服務者已有重疊預約（含整理時間），請改選其他時間`);
}
export async function settings(tx: Tx, storeId: string) {
  const current=await tx.beautySetting.findUnique({where:{storeId}});
  if(current)return {...current,...beautyRetiredSettings};
  const selfBooking=beautyChargeRulesEnabled(storeId)&&await isEmptyBeautyStore(tx,storeId)?false:true;
  return (
    {
      storeId,
      trialFeeBasis: "TRIAL_PRICE",
      revision: 0,
      notifications: false,
      backendNoticesEnabled:true,
      serviceAddOnsEnabled:false,
      selfBooking,
      selfCancel: true,
      selfReschedule: true,
      cancelDeduct: false,
      noShowDeduct: false,
      leadMinutes: 0,
      cancelLeadMinutes: 240,
      bookableDays: 30,
      bookableUntilDate:null,
    }
  );
}
export async function loadAvailability(
  tx: Tx,
  a: BeautyActor,
  date: string,
  excludeIds: string[] = [],
) {
  const range = dayRange(date);
  const [
    services,
    technicians,
    locations,
    occupied,
    hours,
    specials,
    policy,
    overrides,
    rentalOccupancy,
  ] = await Promise.all([
    tx.beautyService.findMany({
      where: { storeId: a.storeId, active: true },
    }),
    tx.beautyTechnician.findMany({
      where: { storeId: a.storeId, active: true },
    }),
    tx.$queryRaw<
      Array<{ id: string }>
    >`SELECT id FROM "CourseRoom" WHERE "storeId"=${a.storeId} AND "isActive"=true`,
    tx.beautyAppointment.findMany({
      where: {
        storeId: a.storeId,
        id: { notIn: excludeIds },
        status: { not: "CANCELLED" },
        startsAt: { lt: range.end },
        occupiedEndsAt: { gt: range.start },
      },
    }),
    tx.$queryRaw<
      Hour[]
    >`SELECT * FROM "BusinessHours" WHERE "storeId"=${a.storeId}`,
    tx.$queryRaw<
      Special[]
    >`SELECT * FROM "SpecialBusinessDay" WHERE "storeId"=${a.storeId} AND date=${new Date(date + "T00:00:00Z")}::date`,
    settings(tx, a.storeId),
    tx.$queryRaw<
      SlotOverrideRow[]
    >`SELECT date,"startTime",type,capacity,reason FROM "SlotOverride" WHERE "storeId"=${a.storeId} AND date=${new Date(date + "T00:00:00Z")}::date`,
    tx.$queryRaw<{id:string;roomId:string;occupiedStartsAt:Date;occupiedEndsAt:Date}[]>`SELECT id,"roomId","occupiedStartsAt","occupiedEndsAt" FROM "CourseRental" WHERE "storeId"=${a.storeId} AND "cancelledAt" IS NULL AND "occupiedStartsAt"<${range.end} AND "occupiedEndsAt">${range.start}`,
  ]);
  const rule=serviceDayRule({hours,specials:specials.map((s,i)=>({...s,id:String(i)})),overrides},date);
  const memberSlots=applySlotOverrides(halfHourRule(rule),overrides).filter(s=>s.isEnabled&&s.capacity>0&&/:(00|30)$/.test(s.startTime)).map(s=>s.startTime);
  return {
    cardAvailabilityCache:{cards:new Map(),held:new Map()} as CardAvailabilityCache,
    catalogChargeCache:new Map<string,Promise<Awaited<ReturnType<typeof readCatalogCharge>>>>(),
    cardChargeCache:new Map<string,Promise<Awaited<ReturnType<typeof readCardCharge>>>>(),
    services,
    technicians,
    locations,
    occupied,
    hours,
    specials,
    policy,
    memberSlots,
    openWindows:beautyOpenTimeWindows(rule,overrides),
    rentalOccupancy,
    slots: applySlotOverrides(
      serviceDayRule(
        {
          hours,
          specials: specials.map((s, i) => ({ ...s, id: String(i) })),
          overrides,
        },
        date,
      ),
      overrides,
    )
      .filter((s) => s.isEnabled && s.capacity > 0)
      .map((s) => s.startTime),
  };
}
export async function findAllocation(
  tx: Tx,
  a: BeautyActor,
  d: Pick<PartyInput, "date" | "time" | "people" | "expectedArrangement"> & {isTrial?:boolean},
  excludeIds: string[] = [],
  onlyLocation?: string,
  loaded?: Awaited<ReturnType<typeof loadAvailability>>,
  allowPast = false,
  serviceSnapshot?:{serviceId:string;duration:number;buffer:number},
  trustedChargeSnapshots?:Awaited<ReturnType<typeof readCardCharge>>[],
) {
  if (!a.manager && d.people.some(p=>p.specifiedLocationId)) throw new AppError("FORBIDDEN", "位置由店家安排");
  const startsAt = parseTaipeiDateTime(d.date, d.time);
  if (!startsAt) throw new AppError("VALIDATION", "日期時間無效");
  const availability=loaded??await loadAvailability(tx,a,d.date,excludeIds);
  const {
    services:rawServices,
    technicians,
    locations,
    occupied,
    openWindows,
    policy,
    slots,
    memberSlots,
    rentalOccupancy=[],
  } = availability;
  const addOnsEnabled=!!serviceSnapshot||await isBeautyServiceAddOnsEnabled(a.storeId,tx);
  if(!addOnsEnabled&&d.people.some(p=>p.addOnIds?.length||p.additionalServices?.some(s=>s.addOnIds?.length)))throw new AppError('FORBIDDEN','附加選購已關閉，請重新確認服務');
  const services=addOnsEnabled?rawServices:rawServices.map(s=>({...s,addOnGroups:[]}));
  let people;try{people=expandServiceJourney(d.people,services);}catch(error){throw new AppError('VALIDATION',error instanceof Error?error.message:'請核對服務行程');}
  if(!a.manager&&people.some(p=>p.specifiedLocationId))throw new AppError("FORBIDDEN","位置由店家安排");
  if(people.some(p=>p.journeySegmentIndex>0)&&(!a.customerId&&!a.manager||!a.manager&&people.some(p=>p.journeySegmentIndex>0&&p.customerId!==a.customerId)))throw new AppError('FORBIDDEN','合併服務須使用本人方案');
  for(const p of people)if(p.cardId&&people.some(row=>row.journeyPersonIndex===p.journeyPersonIndex&&row.journeySegmentIndex>0))await assertCard(tx,a,p.cardId,p.customerId,p.serviceId,new Date(+startsAt+p.startOffsetMinutes*60000),undefined,undefined,availability.cardAvailabilityCache);


  if (
    !allowPast &&
    ((!a.manager && startsAt.getTime() <= Date.now() + policy.leadMinutes * 60000) ||
      (d.date > (policy.bookableUntilDate??addTaiwanDuration(toLocalDateStr(), policy.bookableDays, "DAY")) && !(a.manager && startsAt.getTime() <= Date.now())))
  )
    throw new AppError("VALIDATION", "此時間尚未開放或已超過預約截止");
  if (!allowPast && !slots.includes(d.time) && !memberSlots.includes(d.time))
    throw new AppError("VALIDATION", "此開始時間未開放，請依營業預約單位選擇");
  if(d.expectedArrangement&&!a.manager)throw new AppError("FORBIDDEN","位置由店家安排");
  if(d.expectedArrangement?.some((assigned,i)=>!people[i]||(people[i].specifiedTechnicianId&&people[i].specifiedTechnicianId!==assigned.technicianId)||(people[i].specifiedLocationId&&people[i].specifiedLocationId!==assigned.locationId)))throw new AppError("CONFLICT","指定安排已變更，請重新核對");
  let chargeSnapshots:Awaited<ReturnType<typeof readCardCharge>>[]|undefined;
  if(beautyChargeRulesEnabled(a.storeId)){
    chargeSnapshots=[];
    if(trustedChargeSnapshots){
      if(trustedChargeSnapshots.length!==people.length)throw new AppError('CONFLICT','收費核對人數不符');
      chargeSnapshots=trustedChargeSnapshots;
    }
    const original=excludeIds.length===1?await readAppointmentCharge(tx,a.storeId,excludeIds[0]):null;
    for(const p of trustedChargeSnapshots?[]:people){
      if(original){
        if(people.length!==1||p.serviceId!==original.item.serviceId)throw new AppError('CONFLICT','改期服務與原預約不符');
        chargeSnapshots.push(original.snapshot);
      }else if(p.cardId){
        if(p.isTrial??d.isTrial)throw new AppError('VALIDATION','體驗不使用一般方案');
        const card=await assertCard(tx,a,p.cardId,p.customerId,p.serviceId,startsAt,undefined,p.pendingIdentity?(a.customerId??people[0]?.customerId):undefined,availability.cardAvailabilityCache);
        const cacheKey=a.storeId+':'+card.id;
        let pending=availability.cardChargeCache?.get(cacheKey);
        if(!pending){pending=readCardCharge(tx,a.storeId,card);availability.cardChargeCache?.set(cacheKey,pending);}
        chargeSnapshots.push(await pending);
      }else{
        const cacheKey=a.storeId+':'+p.serviceId;
        let pending=availability.catalogChargeCache?.get(cacheKey);
        if(!pending){pending=readCatalogCharge(tx,a.storeId,'single',p.serviceId);availability.catalogChargeCache?.set(cacheKey,pending);}
        const charge=await pending;
        if(charge.row.singlePriceConfigured===false)throw new AppError('BUSINESS_RULE','此服務尚未完成收費設定');
        chargeSnapshots.push(charge.snapshot);
      }
    }
  }
  for(const person of people){
    const service=services.find(s=>s.id===person.serviceId);
    try{if(!serviceSnapshot)resolveAddOns(service?.addOnGroups,person.addOnIds);}catch(error){throw new AppError("VALIDATION",error instanceof Error?error.message:"請核對附加項目");}
  }
  let arrangementIssue:string|undefined;
  const result = allocateParty({
    onUnavailable:reason=>{arrangementIssue??=reason;},
    date: d.date,
    startsAt,
    people:people.map((p,i)=>({...p,...(chargeSnapshots?{allowedTechnicianIds:chargeAllowedIds(chargeSnapshots[i],a.storeId,p.serviceId)}:{}),isTrial:p.isTrial??d.isTrial??false,...(d.expectedArrangement?{specifiedTechnicianId:d.expectedArrangement[i].technicianId,specifiedLocationId:d.expectedArrangement[i].locationId}:{})})),
    services:serviceSnapshot?services.map(s=>s.id===serviceSnapshot.serviceId?{...s,duration:serviceSnapshot.duration,buffer:serviceSnapshot.buffer,trialDuration:null,addOnGroups:[]}:s):services,
    technicians,
    locationIds: locations
      .filter((l) => !onlyLocation || l.id === onlyLocation)
      .map((l) => l.id),
    occupied: [...occupied.map((o) => ({
      start: +o.startsAt,
      end: +o.occupiedEndsAt,
      technicianId: o.technicianId,
      locationId: o.locationId,
      duration: o.duration,
      status: o.status,
    })),...rentalOccupancy.map(r=>({start:+r.occupiedStartsAt,end:+r.occupiedEndsAt,technicianId:"rental:"+r.id,locationId:r.roomId,duration:0,status:"RESERVED"}))],
    hours: openWindows,
  });
  if (!result)
    throw new AppError("CONFLICT", `${formatTWDateTime(startsAt)} ${arrangementIssue?`此時段無法安排：${arrangementIssue}`:"此時段無法安排，請核對服務、技師與位置"}`);
  // Use the same customer occupancy window as reservation, including cleanup.
  // Availability already has the scoped day snapshot; do not query per slot.
  const customerConflict = people.flatMap((person, index) => person.customerId ? occupied.filter(o =>
    o.customerId === person.customerId && o.status !== "CANCELLED" &&
    !excludeIds.includes(o.id) && o.startsAt < result[index].occupiedEndsAt &&
    o.occupiedEndsAt > (result[index].startsAt??startsAt),
  ) : []).sort((a,b)=>+a.startsAt-+b.startsAt)[0];
  if(customerConflict)throw new AppError("CONFLICT", `${formatTWDateTime(startsAt)} 服務者已有重疊預約：${formatTWDateTime(customerConflict.startsAt)}–${formatTWDateTime(customerConflict.occupiedEndsAt)}（含整理時間），請改選其他時間`);
  return { startsAt, services, policy, result, chargeSnapshots, people };
}
export async function assertCard(
  tx: Tx,
  a: BeautyActor,
  cardId: string,
  customerId: string | null,
  serviceId: string,
  startsAt: Date,
  excludeId?: string,
  sponsorId?: string | null,
  cache?:CardAvailabilityCache,
) {
  const cacheKey=a.storeId+':'+cardId;
  const cached=excludeId?undefined:cache;
  let pendingCard=cached?.cards.get(cacheKey);
  if(!pendingCard){pendingCard=Promise.resolve(tx.beautyCard.findFirst({where:{id:cardId,storeId:a.storeId,closedAt:null}}));cached?.cards.set(cacheKey,pendingCard);}
  const card=await pendingCard;
  if (
    !card ||
    card.expiresAt <= startsAt ||
    !card.serviceIds.includes(serviceId) ||
    !cardAllowsRecipient(card,customerId,sponsorId)
  )
    throw new AppError("FORBIDDEN", "此方案不適用或未授權此服務者");
  if (!a.manager && (!a.customerId || !card.memberIds.includes(a.customerId)))
    throw new AppError("FORBIDDEN", "無權使用此共用方案");
  let pendingHeld=cached?.held.get(cacheKey);
  if(!pendingHeld){pendingHeld=Promise.resolve(tx.beautyAppointment.count({where:{storeId:a.storeId,cardId,status:'RESERVED',id:{not:excludeId}}}));cached?.held.set(cacheKey,pendingHeld);}
  const held=await pendingHeld;
  if (card.remaining - held < 1)
    throw new AppError("CONFLICT", "方案可用次數不足");
  return card;
}
export async function reserveParty(
  tx: Tx,
  a: BeautyActor,
  d: BookingPartyInput,
  entry?: {
    linkId: string;
    chatIdentity: string;
    channel: string;
    customerId?: string;
  },
) {
  if(!a.manager&&!a.customerId&&d.people.some(p=>p.additionalServices?.length))throw new AppError("FORBIDDEN","公開體驗不提供合併服務");
  return command(tx, a, d.requestKey, d, async () => {
    const sharedGoods=await prepareBeautyBookingGoods(a.storeId,d.sharedGoods,d.people.flatMap(p=>[p.serviceId,...(p.additionalServices??[]).map(s=>s.serviceId)]));
    let groupCustomerId = a.customerId ?? (a.manager?d.people[0]?.customerId??null:null);
    if (entry?.channel === "LINE") {
      groupCustomerId = entry.customerId ?? crypto.randomUUID();
      if (!entry.customerId) {
        // Recheck under the Store lock; a concurrent booking cannot make a
        // supplied phone authorize an existing customer.
        const matches = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Customer" WHERE "storeId"=${a.storeId} AND phone=${d.phone} AND "mergedIntoCustomerId" IS NULL LIMIT 1`;
        if (matches.length) throw new AppError("CONFLICT", "此手機已有資料，請先由店家核對 LINE 身分");
        await tx.$executeRaw`INSERT INTO "Customer" (id,"storeId",name,phone,"authSource","customerStage","selfBookingEnabled","lineUserId","lineLinkStatus","lineLinkedAt","createdAt","updatedAt") VALUES (${groupCustomerId},${a.storeId},${d.contactName},${d.phone},'MANUAL','LEAD',false,${entry.chatIdentity},'LINKED',NOW(),NOW(),NOW())`;
      }
      const contact = d.people.find((p) => p.phone === d.phone);
      if (contact) contact.customerId = groupCustomerId;
    }
    const { startsAt, services, policy, result, chargeSnapshots, people } = await findAllocation(
      tx,
      a,
      d,
    );
    if (
      d.policyRevision !== policy.revision ||
      people.some(
        (p) =>
          services.find((s) => s.id === p.serviceId)?.revision !==
          p.serviceRevision,
      )
    )
      throw new AppError(
        "CONFLICT",
        "服務價格或預約規則已更新，請重新載入核對後預約",
      );
    if (!a.manager && !policy.selfBooking)
      throw new AppError("FORBIDDEN", "店家已關閉自行預約");
    if (!a.manager && !a.customerId && !d.isTrial)
      throw new AppError("FORBIDDEN", "請先登入會員");
    if(!a.manager&&(!a.customerId||!d.memberTrialChoices)&&people.some(p=>p.isTrial!==undefined&&p.isTrial!==d.isTrial))throw new AppError("FORBIDDEN","收費方式須由店家核對");
    if(people.some(p=>p.cardId&&(p.isTrial??d.isTrial)))throw new AppError("VALIDATION","體驗不使用一般方案");
    const partyKeys = new Set<string>();
    for (const p of people) {
      const pending=p.pendingIdentity===true;
      if(pending&&((!a.manager&&!a.customerId)||!groupCustomerId||p===people[0]||p.customerId||p.phone))throw new AppError("FORBIDDEN","同行者資料待店家補齊");
      if(pending)p.name=`同行者 ${people.indexOf(p)}`;
      if (!pending &&
        !a.manager &&
        p.customerId &&
        p.customerId !== a.customerId &&
        p.customerId !== groupCustomerId
      ) {
        if (!p.cardId)
          throw new AppError("FORBIDDEN", "代約會員須有具名共用方案授權");
        await assertCard(tx, a, p.cardId, p.customerId, p.serviceId, new Date(+startsAt+p.startOffsetMinutes*60000));
      }
      if (p.customerId) {
        const rows = await tx.$queryRaw<
          Array<{ id: string; name: string; phone: string }>
        >`SELECT id,name,phone FROM "Customer" WHERE id=${p.customerId} AND "storeId"=${a.storeId} AND "mergedIntoCustomerId" IS NULL`;
        if (!rows.length) throw new AppError("FORBIDDEN", "服務者不屬於本店");
        p.name = rows[0].name;
        p.phone = rows[0].phone;
      } else if(!pending) {
        if (p.cardId)
          throw new AppError("FORBIDDEN", "使用方案須選擇具名授權成員");
        const exists = await tx.$queryRaw<
          Array<{ id: string }>
        >`SELECT id FROM "Customer" WHERE "storeId"=${a.storeId} AND phone=${p.phone}`;
        if (!exists.length) {
          p.customerId = crypto.randomUUID();
          await tx.$executeRaw`INSERT INTO "Customer" (id,"storeId",name,phone,"authSource","customerStage","selfBookingEnabled","createdAt","updatedAt") VALUES (${p.customerId},${a.storeId},${p.name},${p.phone},'MANUAL','LEAD',false,NOW(),NOW())`;
          // This is a new unlinked lead, never a member found solely by phone.
          if (!groupCustomerId && p.phone === d.phone)
            groupCustomerId = p.customerId;
        }
      }
      // Known customer identity is authoritative; unnamed companions remain distinct slots.
      if(!pending){
        const identity=p.customerId?`customer:${p.customerId}`:`phone:${p.phone}`;
        if(p.journeySegmentIndex===0&&partyKeys.has(identity))throw new AppError("VALIDATION","同一位顧客不可重複加入本次預約");
        partyKeys.add(identity);
      }
      if (p.isTrial??d.isTrial) {
        const s = services.find((s) => s.id === p.serviceId);
        if (s?.trialPrice == null)
          throw new AppError("VALIDATION", "此服務未開放體驗");
        await assertBeautyTrialEligibility(tx,a.storeId,p);
      }
      await assertCustomerAvailable(tx, a.storeId, p.customerId, new Date(+startsAt+p.startOffsetMinutes*60000),
        result[people.indexOf(p)].occupiedEndsAt);
    }
    const group = await tx.beautyGroup.create({
      data: {
        storeId: a.storeId,
        customerId: groupCustomerId,
        contactName: d.contactName,
        phone: d.phone,
        startsAt,
      },
    });
    const costs=beautyChargeRulesEnabled(a.storeId)?await readBeautyChargeFinance(tx,a.storeId,people.filter(p=>!p.cardId).map(p=>({kind:'single',id:p.serviceId}))):new Map<string,{storeCost:number|null;trialStoreCost:number|null}>();
    const ids: string[] = [];
    const sessions: import("@/app/(dashboard)/dashboard/courses/workspace").Session[] = [];
    for (const [i, p] of people.entries()) {
      const s = services.find((s) => s.id === p.serviceId)!,
        allocation = result[i];
      const segmentStartsAt=allocation.startsAt??startsAt;
      if (p.cardId) {
        await assertCard(tx, a, p.cardId, p.customerId, p.serviceId, new Date(+startsAt+p.startOffsetMinutes*60000), undefined, p.pendingIdentity?groupCustomerId:undefined);
      }
      const extras=resolveAddOns(s.addOnGroups,p.addOnIds);
      const item = await tx.beautyAppointment.create({
        data: {
          storeId: a.storeId,
          groupId: group.id,
          customerId: p.customerId,
          personName: p.name,
          personPhone: p.phone,
          serviceId: s.id,
          serviceName: s.name,
          addOnItems: extras,
          serviceImageId:s.imageId,
          baseServiceDuration: serviceDuration(s,p.isTrial??d.isTrial),
          technicianId: allocation.technicianId,
          locationId: allocation.locationId,
          preference: p.preference,
          specifiedTechnicianId: p.specifiedTechnicianId,
          startsAt:segmentStartsAt,
          endsAt: allocation.endsAt,
          occupiedEndsAt: allocation.occupiedEndsAt,
          duration: Math.round((allocation.endsAt.getTime()-segmentStartsAt.getTime())/60000),
          buffer: s.buffer,
          price: (p.isTrial??d.isTrial) ? s.trialPrice! : s.price,
          isTrial: p.isTrial??d.isTrial,
          trialFeeBase:(p.isTrial??d.isTrial)?captureTrialFeeBase(policy.trialFeeBasis,s.trialFeeBasis,s.trialPrice!,s.price).base:null,
          cardId: p.cardId,
          rate: allocation.rate,
          cancelDeduct: policy.cancelDeduct,
          noShowDeduct: policy.noShowDeduct,
          notes: p.notes,
        },
      });
      if(chargeSnapshots)await writeAppointmentCharge(tx,a.storeId,item.id,chargeSnapshots[i]);
      if(!p.cardId&&beautyChargeRulesEnabled(a.storeId))await audit(tx,a,'SERVICE_FINANCE_RULE',JSON.stringify({storeCost:beautyServiceStoreCost(costs.get('single:'+s.id),p.isTrial??d.isTrial)}),item.id);
      ids.push(item.id);
      if(a.manager)sessions.push({id:item.id,templateId:s.id,nameSnapshot:s.name,startsAt:segmentStartsAt.toISOString(),endsAt:allocation.endsAt.toISOString(),occupiedEndsAt:allocation.occupiedEndsAt.toISOString(),coachId:allocation.technicianId,roomId:allocation.locationId,capacity:1,pointCost:p.cardId?1:0,isTrial:p.isTrial??d.isTrial,servicePalette:true,serviceCustomer:{name:p.name,phone:p.phone},service:{...(d.people[p.journeyPersonIndex].additionalServices?.length?{groupLabel:`合併服務 · ${p.journeySegmentIndex+1}/${1+d.people[p.journeyPersonIndex].additionalServices!.length} 段`,groupProgress:'同筆預約'}:{}),groupId:group.id,personName:p.name,status:'RESERVED',endsAt:allocation.endsAt.toISOString(),occupiedEndsAt:allocation.occupiedEndsAt.toISOString(),buffer:s.buffer,paymentStatus:p.cardId?(addOnTotals(extras).price>0?'方案＋加做待收款':'使用方案'):((p.isTrial??d.isTrial)?s.trialPrice:s.price)===0?'無須收款':'待收款'},bookings:[{id:item.id,customerId:p.customerId,customerName:p.name,status:'RESERVED',bookingKind:(p.isTrial??d.isTrial)?'TRIAL':'REGULAR'}]});
      await recordBeautyStoreNotice(tx,a,policy.backendNoticesEnabled,item,"BOOKING");
      if (p.cardId)
        await tx.beautyLedger.create({
          data: {
            storeId: a.storeId,
            cardId: p.cardId,
            appointmentId: item.id,
            kind: "RESERVE",
            delta: 0,
            actorUserId: a.userId,
          },
        });
      await tx.beautyEvent.create({
        data: {
          storeId: a.storeId,
          kind: "BOOKED",
          status: policy.notifications && !beautyNotificationDeliveryBlocked() ? "PENDING" : "SKIPPED",
          appointmentId: item.id,
          customerId: p.customerId ?? groupCustomerId,
          body: `${s.name}｜${formatTWDateTime(segmentStartsAt)}｜預約成功`,
        },
      });
    }
    await persistBeautyBookingGoods(tx,a,group.id,sharedGoods);
    if (entry) {
      const n =
        await tx.$executeRaw`UPDATE "TrialBookingLink" SET "consumedAt"=NOW() WHERE id=${entry.linkId} AND "storeId"=${a.storeId} AND "consumedAt" IS NULL AND "expiresAt">NOW()`;
      if (n !== 1) throw new AppError("CONFLICT", "預約連結已失效");
    }
    await audit(
      tx,
      a,
      "BOOK_GROUP",
      JSON.stringify({ groupId: group.id, ids, managerNoticeEligible: policy.notifications && !beautyNotificationDeliveryBlocked() }),
    );
    return { groupId: group.id, ids, ...(a.manager?{sessions}:{}) };
  });
}
export async function ownsItem(tx: Tx, a: BeautyActor, id: string) {
  const b = await tx.beautyAppointment.findFirst({
    where: { storeId: a.storeId, id },
    include: { group: true },
  });
  if (!b) throw new AppError("NOT_FOUND", "找不到本店預約");
  if (a.technicianId) {
    const current = await tx.beautyTechnician.findFirst({
      where: {
        id: a.technicianId,
        storeId: a.storeId,
        userId: a.userId,
        active: true,
      },
    });
    if (!current || b.technicianId !== current.id)
      throw new AppError("FORBIDDEN", "只能處理自己的服務");
  } else if (
    !a.manager &&
    b.customerId !== a.customerId &&
    b.group.customerId !== a.customerId
  )
    throw new AppError("FORBIDDEN", "無權操作此預約");
  return b;
}
export async function transition(
  tx: Tx,
  a: BeautyActor,
  input: { id: string; revision: number; target: string; reason: string; noShowDeduct?:boolean },
) {
  const b = await ownsItem(tx, a, input.id);
  if (b.revision !== input.revision)
    throw new AppError("CONFLICT", "預約已更新，請重新核對");
  const policy = await settings(tx, a.storeId);
  if (a.technicianId) {
    const t = await tx.beautyTechnician.findFirstOrThrow({
      where: { storeId: a.storeId, id: a.technicianId },
    });
    if (
      !t.grants.includes(input.target === "CANCELLED" ? "cancel" : "complete")
    )
      throw new AppError("FORBIDDEN", "未授權此工作操作");
  } else if (!a.manager) {
    if (
      input.target !== "CANCELLED" ||
      !policy.selfCancel ||
      b.status !== "RESERVED" ||
      +b.startsAt <= Date.now() + policy.cancelLeadMinutes * 60000
    )
      throw new AppError("FORBIDDEN", "此預約請聯絡店家處理");
  }
  if(input.noShowDeduct!==undefined&&(!a.manager||input.target!=='NO_SHOW'))throw new AppError('FORBIDDEN','只有後台可選擇未出席扣次方式');
  if(input.noShowDeduct===true&&!b.cardId)throw new AppError('BUSINESS_RULE','此預約未使用方案，無法扣次');
  // Automatic policy deductions stay retired; only an explicit authorized
  // back-office attendance correction can deduct a no-show from its plan.
  const debit=input.target==='COMPLETED'||input.target==='NO_SHOW'&&input.noShowDeduct===true;
  const hadCardBinding=!!b.cardId;
  if (input.target === b.status&&(input.noShowDeduct===undefined||debit===b.debit)) return { id: b.id };
  if(debit)await assertTechnicianCanComplete(tx,a.storeId,b);
  // Completion may use existing paid single-service rights, or an eligible
  // item card selected under this transaction. Never silently complete unpaid.
  if(!b.cardId&&!b.isTrial&&(input.target==='COMPLETED'||input.target==='NO_SHOW'&&debit)){
    const {serviceCharges}=await import('./service-charges');
    const [charge]=await serviceCharges(tx,a.storeId,[b]);
    if(charge.due>0){
      if(charge.collected>0)throw new AppError('VALIDATION','此服務尚有未收款，請先完成繳費，再確認出席');
      const {findBeautyItemCard}=await import('./item-entitlement');
      const card=b.customerId?await findBeautyItemCard(tx,a.storeId,b.customerId,b.serviceId,b.startsAt,b.id,b.group.customerId):null;
      if(!card)throw new AppError('VALIDATION','請先繳費／購買適用方案，再確認出席；尚未扣次');
      if(beautyChargeRulesEnabled(a.storeId)){
        const chargeRule=await readCardCharge(tx,a.storeId,card);
        if(chargeAllowedIds(chargeRule,a.storeId,b.serviceId)?.includes(b.technicianId)===false)throw new AppError('VALIDATION','方案授權需核對目前技師，尚未扣次');
        await writeAppointmentCharge(tx,a.storeId,b.id,chargeRule);
      }
      await tx.beautyAppointment.update({where:{id:b.id},data:{cardId:card.id}});
      await tx.beautyLedger.create({data:{storeId:a.storeId,cardId:card.id,appointmentId:b.id,kind:'RESERVE',delta:0,actorUserId:a.userId}});
      b.cardId=card.id;
    }
  }
  if(input.target==='COMPLETED'&&b.cardId&&addOnTotals(addOnSnapshots.parse(b.addOnItems??[])).price>0){
    const {serviceCharges}=await import('./service-charges');const [charge]=await serviceCharges(tx,a.storeId,[b]);
    if(charge.due>0)throw new AppError('VALIDATION','附加項目尚有未收款，請先完成收款，尚未扣次');
  }
  if(b.isTrial&&b.status==='CANCELLED'&&input.target!=='CANCELLED')await assertBeautyTrialEligibility(tx,a.storeId,{serviceId:b.serviceId,customerId:b.customerId,phone:b.personPhone},b.id);
  if (input.target === "RESERVED") {
    await assertCustomerAvailable(tx, a.storeId, b.customerId, b.startsAt,
      b.occupiedEndsAt, b.id);
    const date = toLocalDateStr(b.startsAt),
      time = b.startsAt.toLocaleTimeString("en-GB", {
        timeZone: "Asia/Taipei",
        hour: "2-digit",
        minute: "2-digit",
      });
    await findAllocation(
      tx,
      a,
      {
        date,
        time,
        people: [
          {
            serviceId: b.serviceId,
            preference: b.preference as "ANY" | "FEMALE" | "MALE",
            specifiedTechnicianId: b.technicianId,
          } as PartyInput["people"][number],
        ],
      },
      [b.id],
      b.locationId,
      undefined,
      !!a.manager,
      {serviceId:b.serviceId,duration:b.duration,buffer:b.buffer},
    );
  }
  let card: null | Awaited<ReturnType<typeof assertCard>> = null;
  if(hadCardBinding&&b.status==='RESERVED'&&!b.debit&&b.cardId&&!b.isTrial&&debit&&(input.target==='COMPLETED'||input.target==='NO_SHOW')){
    const {findBeautyItemCard}=await import('./item-entitlement');
    const selected=b.customerId?await findBeautyItemCard(tx,a.storeId,b.customerId,b.serviceId,b.startsAt,b.id,b.group.customerId):null;
    if(!selected)throw new AppError('VALIDATION','請先繳費／購買本服務項目的有效方案，尚未完成服務或扣次');
    if(selected.id!==b.cardId){
      const previousCardId=b.cardId;
      let previousCharge:unknown=null,nextCharge:unknown=null;
      if(beautyChargeRulesEnabled(a.storeId)){
        previousCharge=(await readAppointmentCharge(tx,a.storeId,b.id)).snapshot;
        nextCharge=await readCardCharge(tx,a.storeId,selected);
        if(chargeAllowedIds(nextCharge,a.storeId,b.serviceId)?.includes(b.technicianId)===false)throw new AppError('VALIDATION','方案授課資格需核對，尚未改卡或扣次');
        await writeAppointmentCharge(tx,a.storeId,b.id,nextCharge);
      }
      await tx.beautyAppointment.update({where:{id:b.id},data:{cardId:selected.id}});
      for(const [cardId,kind] of [[previousCardId,'RELEASE'],[selected.id,'RESERVE']] as const)await tx.beautyLedger.create({data:{storeId:a.storeId,cardId,appointmentId:b.id,kind,delta:0,actorUserId:a.userId}});
      await audit(tx,a,'RECONCILE_ITEM_CARD',JSON.stringify({before:{cardId:previousCardId,charge:previousCharge},after:{cardId:selected.id,charge:nextCharge},reason:'同服務項目先買先扣；保留原預約、購買與扣次歷程'}),b.id);
      b.cardId=selected.id;
    }
  }
  if (b.cardId) {
    if (debit && !b.debit)
      card = await assertCard(
        tx,
        { ...a, manager: a.manager || !!a.technicianId },
        b.cardId,
        b.customerId!,
        b.serviceId,
        b.startsAt,
        b.id,
        b.group.customerId,
      );
    else
      card = await tx.beautyCard.findFirst({
        where: { storeId: a.storeId, id: b.cardId },
      });
    if(input.target==='RESERVED'&&card&&!cardAllowsRecipient(card,b.customerId,b.group.customerId))throw new AppError("FORBIDDEN","此方案已無共用授權，請先由店家核對");
    if (!card || card.closedAt)
      throw new AppError("CONFLICT", "方案已結清，請先核對退款與更正");
    if (input.target === "RESERVED") {
      const held = await tx.beautyAppointment.count({
        where: {
          storeId: a.storeId,
          cardId: card.id,
          status: "RESERVED",
          id: { not: b.id },
        },
      });
      if (
        card.expiresAt < b.startsAt ||
        card.remaining + Number(b.debit) - held < 1
      )
        throw new AppError("CONFLICT", "方案不足或已過期，無法恢復預約");
    }
    const delta = Number(b.debit) - Number(debit);
    if (delta) {
      await tx.beautyCard.update({
        where: { id: card.id },
        data: { remaining: { increment: delta } },
      });
      await tx.beautyLedger.create({
        data: {
          storeId: a.storeId,
          cardId: card.id,
          appointmentId: b.id,
          kind: "CORRECTION",
          delta,
          actorUserId: a.userId,
        },
      });
    }
  }
  const payments = await tx.beautyPayment.findMany({
    where: {
      storeId: a.storeId,
      appointmentId: b.id,
      kind: { in: ["SALE", "REFUND"] },
      ...(await beautyPaymentVisibility(tx,a.storeId)),
    },
  });
  const paid = payments.reduce((s, p) => s + p.amount, 0);
  const fee =
    input.target === "COMPLETED"
      ? serviceFee(
          b.rate,
          card?.listPrice ?? b.price,
          card?.paid ?? baseServiceCollected(b.price,paid,b.addOnItems),
          card?.sessions ?? 1,
          b.baseServiceDuration??b.duration,
          b.isTrial && !b.cardId ? b.trialFeeBase : null,
        )
      : 0;
  // Technician disbursement is handled by the shop. Historical FEE rows remain
  // append-only evidence and must not prevent an authorized service correction.
  await tx.beautyAppointment.update({
    where: { id: b.id },
    data: { status: input.target, debit, fee, revision: { increment: 1 } },
  });
  if(b.status==='RESERVED'&&input.target!=='RESERVED')await resolveDigitalManagerNotice(tx,{storeId:a.storeId,eventKey:`beauty-incomplete:${b.id}:${b.endsAt.toISOString()}`,actorUserId:a.userId??'system',actorName:a.name??'系統'});
  await recordBeautyStoreNotice(tx,a,policy.backendNoticesEnabled,b,({COMPLETED:"COMPLETE",CANCELLED:"CANCEL",NO_SHOW:"NO_SHOW",RESERVED:"RESTORE"} as const)[input.target as "COMPLETED"|"CANCELLED"|"NO_SHOW"|"RESERVED"]);
  await audit(
    tx,
    a,
    "STATUS",
    JSON.stringify({
      before: b.status,
      after: input.target,
      ...(input.noShowDeduct!==undefined?{noShowDeduct:input.noShowDeduct,beforeDebit:b.debit,afterDebit:debit}:{}),
      reason: input.reason,
      fee,
    }),
    b.id,
  );
  if(input.target==="COMPLETED"&&b.isTrial&&b.customerId) {
    const id=`beauty-trial-completed:${b.id}`;
    await tx.beautyEvent.upsert({where:{id},create:{id,storeId:a.storeId,kind:"TRIAL_CARE_COMPLETED",status:"AUDIT",appointmentId:b.id,customerId:b.customerId,body:"體驗首次完成；關懷啟用前不補發"},update:{}});
  }
  await tx.beautyEvent.create({
    data: {
      storeId: a.storeId,
      kind: input.target,
      status: policy.notifications && !beautyNotificationDeliveryBlocked() ? "PENDING" : "SKIPPED",
      appointmentId: b.id,
      customerId: b.customerId ?? b.group.customerId,
      body: `${b.serviceName}｜${toLocalDateStr(b.startsAt)}｜${({ COMPLETED: "服務完成", CANCELLED: "預約取消", NO_SHOW: "未到紀錄", RESERVED: "恢復預約" } as Record<string, string>)[input.target]}`,
    },
  });
  return { id: b.id };
}
export function publicReceipt(b: BeautyAppointment) {
  return {
    id: b.id,
    serviceName: b.serviceName,
    addOnItems: b.addOnItems,
    serviceImageId:b.serviceImageId,
    startsAt: b.startsAt.toISOString(),
    endsAt: b.endsAt.toISOString(),
    status: b.status,
    price: b.price,
    personName: b.personName,
    preference: b.preference,
    cancelDeduct: beautyRetiredSettings.cancelDeduct,
    noShowDeduct: beautyRetiredSettings.noShowDeduct,
    isTrial: b.isTrial,
  };
}
