import {readInitialAnnouncements} from '@/server/services/image-announcements';
import { OperationTiming } from "@/lib/operation-timing";
import { coursePersonnelText } from "@/lib/course-personnel-label";
import { readCoursePersonnelLabel } from "@/server/services/course-personnel-label";
import { sportsCourseName } from "@/lib/course-template-presentation";
import {sportsNativePreview} from "@/lib/sports-native-preview";
import {sportsScheduleRule} from "@/lib/sports-staging-types";
import {assertSportsProductionReady,sportsRulesAvailable} from "@/server/services/sports-production-readiness";
import {sportsStagingEnabled} from '@/lib/sports-staging';
import { isMusicOpeningMakeupBooking } from "@/lib/music-opening-runtime";
import { courseCardPublicMembers } from "@/lib/course-card-public-members";
import { getCourseSharedCardState } from "@/server/services/course-shared-card";
import { authorizeFrontendPreview, resolveCoursePreviewIdentity, type FrontendPreviewSelection } from "@/server/services/frontend-preview";
import { cookies } from "next/headers";
import { coursePortalRoleCookie, resolveCoursePortalRole } from "@/lib/course-portal-role";
import { getReferralShareContext } from "@/server/queries/referral-share-context";
import { prisma } from "@/lib/db";
import { resolveCustomerBookingWindow } from "@/lib/shop-config";
import { courseAccount } from "@/server/services/course-access";
import { coursePrisma } from "@/lib/course-db";
import { getCourseCards } from "@/server/queries/course-members";
import { getCourseMemberRecords } from "@/server/queries/course-member-records";
import { readCoursePhonePlanGrids } from "@/server/queries/course-phone-plan-grids";
import { getCoursePlanHistory } from "@/server/queries/course-plan-history";
import { readCoursePhoneLearners } from '@/server/services/course-phone-view';
import { CoursePortalClient } from "./course-portal-client";
import { monthRange, toLocalMonthStr, parseTaipeiDateTime, dayRange, toLocalDateStr, addTaiwanDuration } from "@/lib/date-utils";
import { hasStoreFeature } from "@/lib/feature-gate";
import { getNativeHealthSummary } from "@/lib/native-health-service";
import { FEATURES } from "@/lib/feature-flags";
import { getStoreContext } from "@/lib/store-context";
import { personalIncomeAccess } from "@/server/services/course-personal-income";
export async function loadCoursePortal(requestedMonth?: string, preview?: FrontendPreviewSelection) {
  const timing = new OperationTiming("course.member.portal");
  try { return await readCoursePortal(requestedMonth, preview, timing); }
  finally { timing.finish(); }
}

async function readCoursePortal(requestedMonth: string | undefined, preview: FrontendPreviewSelection | undefined, timing: OperationTiming) {
  const month =
    requestedMonth && /^20\d{2}-(0[1-9]|1[0-2])$/.test(requestedMonth)
      ? requestedMonth
      : toLocalMonthStr();
  const range = monthRange(month),
    now = new Date();
  const access = preview ? await authorizeFrontendPreview(preview) : null;
  if (access && access.moduleId !== "course") throw new Error("課程模組不符");
  const previewIdentity = access ? await resolveCoursePreviewIdentity(access) : null;
  const { user, storeId, customer } = access
    ? { user: { id: access.personUserId ?? "" }, storeId: access.storeId, customer: { id: previewIdentity!.customerId, name: access.name } }
    : await timing.measure("account", () => courseAccount());
  const [
    identity,
    link,
    store,
    config,
    context,
    hours,
    special,
    healthEnabled,
    emergencyContact,
    incomeAccess,
  ] = await timing.measure("metadata", async () => Promise.all([
    prisma.staffMemberLink.findUnique({
      where: { uq_staff_member_link_user_store: { userId: user.id, storeId } },
      select: { courseMemberEnabled: true },
    }),
    prisma.staffMemberLink.findFirst({
      where: {
        userId: user.id,
        storeId,
        revokedAt: null,
        staff: { status: "ACTIVE", courseCoachEnabled:true },
      },
      select: { staffId: true },
    }),
    prisma.store.findUniqueOrThrow({
      where: { id: storeId },
      select: { name: true, slug: true },
    }),
    prisma.shopConfig.findUnique({
      where: { storeId },
      select: {
        bankName: true,
        bookableUntilDate: true, bookingOpensAt: true, bookingWindowDays: true,
        bankCode: true,
        bankAccountNumber: true,
        lineOfficialUrl: true,
        address: true,
        mapUrl: true,
      },
    }),
    access ? Promise.resolve({ storeSlug: (await prisma.store.findUniqueOrThrow({ where: { id: storeId }, select: { slug: true } })).slug }) : getStoreContext(),
    prisma.businessHours.findMany({
      where: { storeId },
      select: { dayOfWeek: true, isOpen: true },
    }),
    prisma.specialBusinessDay.findMany({
      where: { storeId, date: { gte: range.start, lte: range.end } },
      select: { date: true, type: true },
    }),
    hasStoreFeature(storeId, FEATURES.AI_HEALTH_SUMMARY).catch(() => false),
    prisma.customer.findFirst({ where: { id: customer.id, storeId, mergedIntoCustomerId: null }, select: { emergencyContactName: true, emergencyContactPhone: true } }),
    access ? Promise.resolve(null) : personalIncomeAccess(user.id, storeId),
  ]));
  const memberEnabled = access ? previewIdentity!.memberEnabled : identity?.courseMemberEnabled !== false;
  const workLink = access ? (previewIdentity!.workStaffId ? { staffId: previewIdentity!.workStaffId } : null) : link;
  const personnelLabel = await readCoursePersonnelLabel(storeId);
  const musicStore = !!await prisma.storeFeatureEntitlement.findFirst({where:{storeId,featureKey:"business.music",status:"ENABLED"},select:{storeId:true}});
  const sharedCardState = musicStore ? "ENABLED" as const : await getCourseSharedCardState(storeId);
  const waitlistFeature = await hasStoreFeature(storeId, FEATURES.COURSE_WAITLIST);
  const waitlistSetting = waitlistFeature
    ? await coursePrisma.courseWaitlistSetting.findUnique({ where: { storeId } })
    : null;
  const waitlistEnabled = waitlistFeature && (waitlistSetting?.enabled ?? false);
  const cards = memberEnabled ? (await timing.measure("cards", () => getCourseCards(storeId, customer.id, {where:{},entries:false}))).filter(card => !musicStore || card.unit === "SESSION") : [];
  let gridLearners=[customer.id],phoneGrantSnapshot:string|null=null;
  // A read-only preview must not borrow the real actor's family grant.
  if(!access&&memberEnabled){
    try{
      const group=await readCoursePhoneLearners();
      if(group.status==='phone_group'&&group.learners.some(learner=>learner.id===customer.id)){
        gridLearners=group.learners.map(learner=>learner.id);phoneGrantSnapshot=JSON.stringify(group.learners);
      }
    }catch{/* Personal scope remains available without a usable family grant. */}
  }
  const memberRecordsPromise = memberEnabled ? getCourseMemberRecords(storeId,customer.id,musicStore) : Promise.resolve([]);
  const [planHistory,planGrids] = await Promise.all([timing.measure("plan_history", () => getCoursePlanHistory(storeId, customer.id, cards.map(card => card.id), now)), timing.measure("plan_grids",()=>readCoursePhonePlanGrids(storeId,customer.id,cards.map(card=>card.id),undefined,gridLearners))]);
  // Independent opening rights are visible only to their own learner. Shared
  // cards/reserver identity never grant access to another learner's entitlement.
  const memberBookingAccess = {
    OR: [
      {
        bookingKind: { not: "OPENING_MAKEUP" },
        musicOpeningMakeupEntitlementId: null,
        OR: [
          { cardId: { in: cards.map(card => card.id) } },
          { cardId: null, customerId: customer.id },
          { reserverCustomerId: customer.id },
        ],
      },
      {
        bookingKind: "OPENING_MAKEUP", customerId: customer.id,
        cardId: null, pointCost: 0, makeupForBookingId: null,
        musicOpeningMakeupEntitlement: { is: { storeId, customerId: customer.id } },
      },
    ],
  };
  const cardProjectionById = new Map(cards.map(card=>[card.id,card]));
  const projectedExpiry = (cardId:string|null,fallback:Date|null|undefined) => { const card=cardProjectionById.get(cardId??"");return card?card.expiresAt:fallback?.toISOString()??null; };
  const sessionInclude = {
    room: { select: { name: true } },
    template: { select: { musicSubjectId:true,classType: true, precautions: true, waitlistEnabled: true, waitlistLimit: true, waitlistStopMinutes: true } },
    _count: {
      select: { bookings: { where: { status: { not: "CANCELLED" } } } },
    },
  } as const;
  const workInclude = {
    room: { select: { name: true } },
    bookings: {
      orderBy: { createdAt: "asc" },
      include: {
        trialPayments: {where:{status:"SUCCESS"},select:{amount:true}},
        card: { select: { nameSnapshot: true, expiresAt: true, unit: true, remaining: true, closedAt: true, termSessionIds: true, plan: {select: {allowShared: true}}, bookings: { where: { storeId, status: "RESERVED" }, select: { pointCost: true } } } },
      },
    },
  } as const;
  if ((await sportsStagingEnabled(storeId))) await coursePrisma.$transaction(tx=>assertSportsProductionReady(tx,storeId));
  const sportsRules=(await sportsRulesAvailable(coursePrisma,storeId))?await coursePrisma.$queryRaw<Array<{sessionId:string;enrollment:string;planId:string|null;trialPrice:number;payload?:unknown}>>`SELECT "sessionId",enrollment,"planId","trialPrice",payload FROM "SportsStagingSessionRule" WHERE "storeId"=${storeId}`:[];
  const sportsWaitlist=new Map((await sportsNativePreview(storeId))?sportsRules.flatMap(row=>{const parsed=sportsScheduleRule.safeParse(row.payload);return parsed.success&&parsed.data.waitlist?[[row.sessionId,{enabled:parsed.data.enrollment==="OPEN"&&parsed.data.waitlist.limit>0,limit:parsed.data.waitlist.limit}] as const]:[];}):[]);
  const assignedSportsIds=sportsRules.filter(row=>row.enrollment==='ASSIGNED').map(row=>row.sessionId);
  const [
    sessions,
    bookings,
    work,
    plans,
    orders,
    templates,
    health,
    healthCount,
    nextBooking,
    nextWork,
    bookingRule,
  ] = await timing.measure("member_reads", async () => Promise.all([
    memberEnabled
      ? coursePrisma.courseSession.findMany({
          where: {
            storeId,
            cancelledAt: null,
            bookingAudience: "OPEN",
            template: {isActive:true,visibility:"PUBLIC"},
            ...(assignedSportsIds.length?{id:{notIn:assignedSportsIds}}:{}),
            startsAt: { gte: range.start, lte: range.end },
          },
          include: sessionInclude,
          orderBy: { startsAt: "asc" },
        })
      : [],
    memberEnabled
      ? coursePrisma.courseBooking.findMany({
          where: {
            storeId,
            AND:[memberBookingAccess,{OR:[{customerId:customer.id},{reserverCustomerId:customer.id}]}],
            session: { startsAt: { gte: range.start, lte: range.end } },
          },
          include: {
            trialPayments: {where:{status:"SUCCESS"},select:{amount:true}},
            session: {
              select: {
                nameSnapshot: true, templateId: true, bookingAudience:true, cancelledAt:true,
                template: { select: { classType: true } },
                startsAt: true,
                coachId: true,
                room: { select: { name: true } },
              },
            },
            card: {
              select: { nameSnapshot: true, expiresAt: true, unit: true },
            },
          },
          orderBy: { createdAt: "asc" },
        })
      : [],
    workLink
      ? coursePrisma.courseSession.findMany({
          where: {
            storeId,
            coachId: workLink!.staffId,
            cancelledAt: null,
            OR: [
              { startsAt: { gte: dayRange(addTaiwanDuration(toLocalDateStr(range.start), -6, "DAY")).start, lte: dayRange(addTaiwanDuration(toLocalDateStr(range.end), 6, "DAY")).end } },
              { endsAt: { lte: now }, bookings: { some: { status: "RESERVED" } } },
              { startsAt: { gte: dayRange(toLocalDateStr(now)).start, lte: dayRange(toLocalDateStr(now)).end } },
            ],
          },
          include: workInclude,
          orderBy: { startsAt: "asc" },
        })
      : [],
    memberEnabled
      ? coursePrisma.coursePointPlan.findMany({
          where: { storeId, isActive: true, customerPurchasable: true, ...(musicStore ? {unit:"SESSION" as const} : {}) },
          orderBy: { price: "asc" },
        })
      : [],
    memberEnabled
      ? coursePrisma.coursePurchase.findMany({
          where: { storeId, customerId: customer.id },
          include: { refunds: { where: {storeId}, select:{id:true,amount:true,method:true,createdAt:true}, orderBy:{createdAt:"asc"} } },
          orderBy: { createdAt: "desc" },
        })
      : [],
    coursePrisma.courseTemplate.findMany({
      where: { storeId },
      select: { id: true, name: true },
    }),
    memberEnabled && healthEnabled
      ? prisma.customerHealthRecord.findMany({
          where: { storeId, customerId: customer.id },
          orderBy: { measuredAt: "desc" },
          take: 100,
        })
      : [],
    memberEnabled && healthEnabled
      ? prisma.customerHealthRecord.count({
          where: { storeId, customerId: customer.id },
        })
      : 0,
    memberEnabled
      ? coursePrisma.courseBooking.findFirst({
          where: {
            storeId,
            AND:[memberBookingAccess,{OR:[{customerId:customer.id},{reserverCustomerId:customer.id}]}],
            status: "RESERVED",
            session: { cancelledAt: null, startsAt: { gte: now } },
          },
          include: {
            session: {
              select: {
                nameSnapshot: true, templateId: true, bookingAudience:true, cancelledAt:true,
                startsAt: true,
                coachId: true,
                room: { select: { name: true } },
              },
            },
          },
          orderBy: { session: { startsAt: "asc" } },
        })
      : null,
    workLink
      ? coursePrisma.courseSession.findFirst({
          where: {
            storeId,
            coachId: workLink!.staffId,
            cancelledAt: null,
            startsAt: { gte: now },
          },
          select: {
            id: true,
            nameSnapshot: true, templateId: true, bookingAudience:true, cancelledAt:true,
            startsAt: true,
            room: { select: { name: true } },
          },
          orderBy: { startsAt: "asc" },
        })
      : null,
    memberEnabled
      ? coursePrisma.courseBookingRule.findUnique({
          where: { storeId },
          select: { cancellationLeadMinutes: true, assignedSchedulingEnabled:true, selfBookingEnabled: true, selfLeaveEnabled:true, selfRescheduleEnabled:true },
        })
      : null,
  ]));
  const waitlistRows = waitlistEnabled && sessions.length
    ? await coursePrisma.courseWaitlistEntry.findMany({
        where: { storeId, sessionId: { in: sessions.map(session => session.id) }, status: "WAITING" },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, sessionId: true, customerId: true, operatorCustomerId: true, groupKey: true, createdAt: true },
      })
    : [];
  const waitlistMeta = new Map<string, { count: number; ownPosition: number | null }>();
  for (const session of sessions) {
    const rows = waitlistRows.filter(row => row.sessionId === session.id);
    const groups = new Map<string, typeof rows>();
    for (const row of rows) groups.set(row.groupKey, [...(groups.get(row.groupKey) ?? []), row]);
    const ordered = [...groups.values()].sort((a, b) =>
      a[0].createdAt.getTime() - b[0].createdAt.getTime() || a[0].id.localeCompare(b[0].id),
    );
    const ownIndex = ordered.findIndex(group => group.some(row => row.operatorCustomerId === customer.id || row.customerId === customer.id));
    waitlistMeta.set(session.id, { count: rows.length, ownPosition: ownIndex >= 0 ? ownIndex + 1 : null });
  }

  const coachIds = [...new Set([
    ...sessions.map((session) => session.coachId),
    ...bookings.map((booking) => booking.session.coachId),
    ...(nextBooking ? [nextBooking.session.coachId] : []),
  ])];
  const [coaches, nextParticipants] = await Promise.all([
    coachIds.length
      ? prisma.staff.findMany({
          where: { storeId, id: { in: coachIds } },
          select: { id: true, displayName: true },
        })
      : [],
    nextBooking
      ? coursePrisma.courseBooking.findMany({
          where: {
            storeId,
            sessionId: nextBooking.sessionId,
            status: "RESERVED",
            AND:[memberBookingAccess,{OR:[{customerId:customer.id},{reserverCustomerId:customer.id}]}],
          },
          select: { id: true, customerId: true, customerName: true },
          orderBy: { createdAt: "asc" },
        })
      : [],
  ]);
  const coachNames = new Map(coaches.map((coach) => [coach.id, coach.displayName]));
  const referralShare = memberEnabled && !access ? await getReferralShareContext({ customerId: customer.id, storeId, storeSlug: store.slug }) : null;
  // Only customers on this authorized coach's own sessions are read.
  const workCustomers = work.length ? await prisma.customer.findMany({
    where: {storeId, id:{in:[...new Set(work.flatMap(s=>s.bookings.map(b=>b.customerId).filter((id): id is string => !!id)))]}},
    select:{id:true, serviceNote:true, notes:true},
  }) : [];
  const rolePreferenceKey = coursePortalRoleCookie(user.id, storeId);
  const initialRole = access ? (access.role === "work" ? "coach" as const : "member" as const) : resolveCoursePortalRole((await cookies()).get(rolePreferenceKey)?.value, memberEnabled, !!link);
  if(phoneGrantSnapshot){
    try{const current=await readCoursePhoneLearners();if(current.status!=='phone_group'||JSON.stringify(current.learners)!==phoneGrantSnapshot)planGrids.clear();}
    catch{planGrids.clear();}
  }
  const announcementItems = await readInitialAnnouncements(storeId,!!preview);
  return {
    ...(announcementItems ? {announcementItems} : {}),
    personnelLabel,
    storeId,
    rolePreferenceKey,
    initialRole,
    referralShare: referralShare?.available ? referralShare : null,
    month,
    serverNow: now.getTime(),
    customerId: customer.id,
    customerName: customer.name,
    emergencyContact: memberEnabled ? emergencyContact : null,
    storeName: store.name,
    prefix: context?.storeSlug ? `/s/${context.storeSlug}` : "",
    memberEnabled,
    hasWork: !!workLink,
    incomeAvailable: !!incomeAccess,
    teacherChangePermissions:workLink&&!access?(await prisma.staffPermission.findMany({where:{staffId:workLink.staffId,granted:true,permission:{in:["teacher.booking.leave","teacher.booking.reschedule","teacher.session.leave","teacher.session.reschedule"]}},select:{permission:true}})).map(p=>p.permission):[],
    healthEnabled: memberEnabled && healthEnabled,
    cancellationLeadMinutes: bookingRule?.cancellationLeadMinutes ?? 0,
    selfBookingEnabled: bookingRule?.selfBookingEnabled ?? true,
    assignedSchedulingEnabled:bookingRule?.assignedSchedulingEnabled??true,
    selfLeaveEnabled:bookingRule?.selfLeaveEnabled??true,
    selfRescheduleEnabled:bookingRule?.selfRescheduleEnabled??bookingRule?.selfBookingEnabled??true,
    waitlistEnabled,
    music: musicStore,
    companionBookingEnabled: !musicStore,
    musicStore,
    sharedCardState,
    config,
    // Shared membership grants names and shared balance, never another member's contact/profile fields.
    cards: cards.map(card => ({ ...card, grid:planGrids.get(card.id)??null, members: courseCardPublicMembers(card.members), history: planHistory.find(history => history.cardId === card.id) ?? { createdAt: null, count: 0, lessons: [] },
      // Only this customer's existing purchase records may appear beside a shared card.
      purchases: orders.filter(order => order.cardId === card.id).map(order => ({ id: order.id, points: order.points, price:order.price, createdAt: order.createdAt.toISOString(), status: order.status })),
    })),
    bookingWindow: {closesAt:resolveCustomerBookingWindow(config,now).closesAt.toISOString(),opensAt:config?.bookingOpensAt?.toISOString()??null},
    plans:plans.map(p=>({id:p.id,name:p.name,points:p.points,price:p.price,unit:p.unit,validDays:p.validDays,...({sportsMode:p.sportsMode,sportsSubjectId:p.sportsSubjectId,sportsSubjectIds:p.sportsSubjectIds,sportsCost:p.sportsCost} as Partial<{sportsMode:string;sportsSubjectId:string|null;sportsSubjectIds?:string[];sportsCost:number|null}>),templateIds:p.templateIds,termSessionIds:p.termSessionIds})),
    templates,
    hours,
    special: special.map((s) => ({
      date: s.date.toISOString().slice(0, 10),
      type: s.type,
    })),
    nextBooking: nextBooking
      ? {
          openingMakeup: isMusicOpeningMakeupBooking(nextBooking),
          name: sportsCourseName(nextBooking.session.nameSnapshot,nextBooking.session.templateId),
          startsAt: nextBooking.session.startsAt.toISOString(),
          coach: coachNames.get(nextBooking.session.coachId) ?? coursePersonnelText(musicStore ? "教師待確認" : "教練待確認",personnelLabel),
          room: nextBooking.session.room.name,
          participants: [...new Map(nextParticipants.map((participant) => [participant.id, {
            id: participant.id,
            name: participant.customerName,
          }])).values()],
        }
      : null,
    nextWork: nextWork
      ? {
          id: nextWork.id,
          name: sportsCourseName(nextWork.nameSnapshot,nextWork.templateId),
          startsAt: nextWork.startsAt.toISOString(),
          room: nextWork.room.name,
        }
      : null,
    memberRecords: await memberRecordsPromise,
    sessions: await Promise.all((bookingRule?.selfBookingEnabled === false ? [] : sessions).map(async (s) => ({
      ...({sportsEnrollment:sportsRules.find(r=>r.sessionId===s.id)?.enrollment??null,sportsPlanId:sportsRules.find(r=>r.sessionId===s.id)?.planId??null,sportsSubjectId:s.template.musicSubjectId} as Partial<{sportsEnrollment:string|null;sportsPlanId:string|null;sportsSubjectId:string|null}>),
      compatibleTemplateIds:!musicStore?await (await import("@/server/services/sports-teaching-templates")).readSportsTeachingTemplates(coursePrisma,storeId,s.template.musicSubjectId):[],
      sportsTrialPrice:s.isTrial?sportsRules.find(r=>r.sessionId===s.id)?.trialPrice??null:null,
      id: s.id,
      templateId: s.templateId,
      classType: s.template.classType,
      name: sportsCourseName(s.nameSnapshot,s.templateId),
      startsAt: s.startsAt.toISOString(),
      coachId: s.coachId,
      coach: coachNames.get(s.coachId) ?? coursePersonnelText(musicStore ? "教師待確認" : "教練待確認",personnelLabel),
      room: s.room.name,
      cost: s.pointCost,
      capacity: s.capacity,
      occupied: s._count.bookings,
      precautions: s.template.precautions,
      waitlistAllowed: waitlistEnabled && (sportsWaitlist.get(s.id)?.enabled??s.template.waitlistEnabled),
      waitlistCount: waitlistMeta.get(s.id)?.count ?? 0,
      waitlistPosition: waitlistMeta.get(s.id)?.ownPosition ?? null,
      waitlistRemaining: Math.max(0, (sportsWaitlist.get(s.id)?.limit??(s.template.waitlistLimit || waitlistSetting?.defaultLimit || 5)) - (waitlistMeta.get(s.id)?.count ?? 0)),
    }))),
    bookings: bookings.map((b) => ({
      id: b.id,
      openingMakeup: isMusicOpeningMakeupBooking(b),
      bookingKind: b.bookingKind,
      makeupForBookingId: b.makeupForBookingId,
      sessionId: b.sessionId,
      classType: b.session.template.classType,
      name: sportsCourseName(b.session.nameSnapshot,b.session.templateId),
      startsAt: b.session.startsAt.toISOString(),
      coach: coachNames.get(b.session.coachId) ?? coursePersonnelText(musicStore ? "教師待確認" : "教練待確認",personnelLabel),
      room: b.session.room.name,
      ...({bookingAudience: sportsRules.find(r=>r.sessionId===b.sessionId)?.enrollment??b.session.bookingAudience, sessionCancelled:!!b.session.cancelledAt} as Partial<{bookingAudience:string;sessionCancelled:boolean}>),
      customerName: b.customerName,
      customerId: b.customerId,
      operatorName: b.operatorName,
      reserverCustomerId: b.reserverCustomerId,
      status: b.status,
      notes: "",
      cost: b.pointCost,
      trialPaid: b.trialPayments.at(0)?.amount ?? null,
      trialPrice: b.trialPrice,
      unit: isMusicOpeningMakeupBooking(b) ? "SESSION" : b.card?.unit ?? "TRIAL",
      planName: b.card?.nameSnapshot ?? null,
      expiresAt: projectedExpiry(b.cardId,b.card?.expiresAt),
    })),
    work: work.map((s) => ({
      teacherAttendance:s.teacherAttendance,
      id: s.id,
      name: sportsCourseName(s.nameSnapshot,s.templateId),
      cost: s.pointCost,
      startsAt: s.startsAt.toISOString(),
      endsAt: s.endsAt.toISOString(),
      room: s.room.name,
      bookings: s.bookings.map((b) => ({
        id: b.id,
        customerId: b.customerId,
        cardId: b.cardId,
        companionIndex: b.companionIndex,
        reserverName: b.reserverName,
        canAddCompanion: !isMusicOpeningMakeupBooking(b) && sharedCardState === "ENABLED" && !musicStore && !b.companionIndex && !!b.customerId && !!b.card && !b.card.termSessionIds.length && b.card.plan.allowShared,
        customerName: b.customerName,
        status: b.status,
        checkedIn: !!b.checkedInAt,
        updatedAt: b.updatedAt.toISOString(),
        notes: b.notes,
        serviceNote: workCustomers.filter(c=>c.id===b.customerId).flatMap(c=>[c.serviceNote,c.notes]).filter(Boolean).join("\n"),
        available: cardProjectionById.get(b.cardId??"")?.available ?? (b.card ? (b.card.closedAt || b.card.expiresAt === null || b.card.expiresAt < now ? 0 : Math.max(0, b.card.remaining - b.card.bookings.reduce((sum, booking) => sum + booking.pointCost, 0))) : null),
        cost: b.pointCost,
        unit: isMusicOpeningMakeupBooking(b) ? "SESSION" : b.card?.unit ?? "TRIAL",
        planName: isMusicOpeningMakeupBooking(b) ? "期初補課（獨立權益，請由店家處理）" : b.card?.nameSnapshot ?? "體驗（不使用方案）",
        expiresAt: projectedExpiry(b.cardId,b.card?.expiresAt),
      })),
    })),
    orders: orders.map((o) => ({
      id:o.id,name:o.name,price:o.price,status:o.status,transferLastFive:o.transferLastFive,
      points:o.points,unit:o.unit,termSizes:o.musicTermSizes,bonus:o.musicBonusLessons,listPrice:o.listPrice,
      paymentMethod:o.paymentMethod,transferLastFour:o.transferLastFour,voidReason:o.voidReason,
      refunds: (o.refunds??[]).map(r=>({...r,createdAt:r.createdAt.toISOString()})),
      createdAt: o.createdAt.toISOString(),
      confirmedAt: o.confirmedAt?.toISOString() ?? null,
    })),
    healthCount,
    previewHealthSummary: access && memberEnabled && healthEnabled ? await getNativeHealthSummary(customer.id, storeId) : null,
    health: health.map((h) => ({
      id: h.id,
      measuredAt: h.measuredAt.toISOString().slice(0, 10),
      weight: h.weight,
      bodyFat: h.bodyFat,
      bmi: h.bmi,
      muscleMass: h.muscleMass,
      boneMass: h.boneMass,
      visceralFat: h.visceralFat,
      bmr: h.bmr,
      bodyWater: h.bodyWater,
      metabolicAge: h.metabolicAge,
    })),
  };
}
type LoadedCoursePortalData=Awaited<ReturnType<typeof loadCoursePortal>>;
export type CoursePortalData = Omit<LoadedCoursePortalData,"selfLeaveEnabled"|"selfRescheduleEnabled"|"teacherChangePermissions"|"assignedSchedulingEnabled"|"memberRecords"> & Partial<Pick<LoadedCoursePortalData,"selfLeaveEnabled"|"selfRescheduleEnabled"|"teacherChangePermissions"|"assignedSchedulingEnabled"|"memberRecords">>;
export async function CoursePortal({ month, date, view }: { month?: string; date?: string; view?: string }) {
  const selectedDate = date && /^20\d{2}-\d{2}-\d{2}$/.test(date) && parseTaipeiDateTime(date, "00:00") ? date : undefined;
  const data = await loadCoursePortal(selectedDate?.slice(0,7) ?? month);
  return <CoursePortalClient key={data.rolePreferenceKey} {...data} initialDate={selectedDate} initialCoach={view === "work"} initialView={view === "work" ? "schedule" : view === "bookings" ? "bookings" : view === "plans" ? "plans" : view === "shop" ? "shop" : view === "schedule" ? "schedule" : "home"} />;
}
