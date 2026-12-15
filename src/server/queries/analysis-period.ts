import { prisma } from "@/lib/db";
import { bookingDateToday, parseTaipeiDateTime, analysisComparisonRanges, analysisRetentionCohort, parseTaiwanDateToDbDate, type AnalysisRange } from "@/lib/date-utils";
import { selectConversionCustomerIds, selectRenewalCustomerIds, type CompletedTrial, type PackagePurchase } from "./conversion-metrics";
import { hydrateCustomerSegment } from "./customer-segment-list";
import type { CustomerKpiSegment } from "./customer-kpi-segments";
import { loadIndividualBookingFacts, replaceGroupedBookingFacts } from "./booking-participant-facts";

type Visit = CompletedTrial & { bookingType: string };
export function selectPeriodFacts(range: AnalysisRange, previous: AnalysisRange, visits: Visit[], first: Map<string, Date>, trials: CompletedTrial[], purchases: PackagePurchase[]) {
  const within = (date: Date, r: AnalysisRange) => date >= parseTaiwanDateToDbDate(r.startDate) && date <= parseTaiwanDateToDbDate(r.endDate);
  const rows = visits.filter(v => within(v.bookingDate, range));
  const visitors = new Set(rows.flatMap(v => v.customerId ? [v.customerId] : []));
  const newVisitors = new Set([...visitors].filter(id => first.has(id) && within(first.get(id)!, range)));
  const returning = new Set([...visitors].filter(id => first.has(id) && first.get(id)! < parseTaiwanDateToDbDate(range.startDate)));
  const trialRows = rows.filter(v => v.bookingType === "FIRST_TRIAL");
  const trialIds = new Set(trialRows.flatMap(v => v.customerId ? [v.customerId] : []));
  const conversion = selectConversionCustomerIds(range.startDate.slice(0, 7), trials, purchases, range);
  const cohort = new Set(visits.filter(v => within(v.bookingDate, previous)).flatMap(v => v.customerId ? [v.customerId] : []));
  const returned = new Set([...cohort].filter(id => visitors.has(id)));
  const notReturned = new Set([...cohort].filter(id => !visitors.has(id)));
  const attendees = (items: CompletedTrial[]) => items.reduce((sum, v) => sum + (v.attendedPeople ?? v.people ?? 1), 0);
  const trialAttendees = attendees(trialRows);
  const currentConverted = conversion.currentTrialConvertedCustomerIds.size;
  return {
    counts: {
      uniqueVisitors: visitors.size, newVisitors: newVisitors.size, returningVisitors: returning.size,
      trialCustomers: conversion.trialCustomerIds.size,
      trialAttendees, unidentifiedTrialVisits: trialRows.reduce((sum, row) => sum + Math.max(0, (row.attendedPeople ?? row.people ?? 1) - (row.customerId ? 1 : 0)), 0),
      trialBookingGroups: new Set(trialRows.map((row, index) => row.bookingId ?? row.id ?? `legacy-${index}`)).size, completedServices: attendees(rows),
      currentTrialConversions: currentConverted, trackedConversions: conversion.trackedConvertedCustomerIds.size,
      cohortConvertedCustomers: conversion.cohortConvertedCustomerIds.size,
      convertedCustomers: conversion.convertedCustomerIds.size,
      renewedCustomers: selectRenewalCustomerIds(range.startDate.slice(0, 7), purchases, range).size,
      observingTrialCustomers: conversion.observingTrialCustomerIds.size,
      conversionRate: conversion.trialCustomerIds.size ? conversion.cohortConvertedCustomerIds.size / conversion.trialCustomerIds.size * 100 : 0,
      unconvertedCustomers: conversion.unconvertedCustomerIds.size,
      returnedCustomers: returned.size, retentionRate: cohort.size ? returned.size / cohort.size * 100 : 0,
      unreturnedCustomers: notReturned.size,
    },
    segments: {
      "monthly-customers": visitors, "monthly-new": newVisitors, "monthly-returning": returning,
      "monthly-conversion-trial": conversion.trialCustomerIds,
      "monthly-renewed": selectRenewalCustomerIds(range.startDate.slice(0, 7), purchases, range),
      "monthly-trial": trialIds, "monthly-converted": conversion.convertedCustomerIds,
      "monthly-current-trial-converted": conversion.currentTrialConvertedCustomerIds,
      "monthly-tracked-converted": conversion.trackedConvertedCustomerIds,
      "monthly-unconverted": conversion.unconvertedCustomerIds,
      "monthly-returned": returned, "monthly-not-returned": notReturned,
    } satisfies Record<CustomerKpiSegment, Set<string>>,
  };
}

async function loadPeriodFacts(storeId: string, ranges: AnalysisRange[]) {
  const latest = ranges.map(r => r.endDate).sort().at(-1)!;
  const [groupedVisits, groupedTrials, individual] = await Promise.all([
    prisma.booking.findMany({ where: { storeId, bookingStatus: "COMPLETED", OR: ranges.map(r => ({ bookingDate: { gte: parseTaiwanDateToDbDate(r.startDate), lte: parseTaiwanDateToDbDate(r.endDate) } })) }, select: { id: true, customerId: true, bookingDate: true, bookingType: true, people: true, attendedPeople: true } }),
    prisma.booking.findMany({ where: { storeId, bookingStatus: "COMPLETED", bookingType: "FIRST_TRIAL", bookingDate: { lte: parseTaiwanDateToDbDate(latest) } }, select: { id: true, customerId: true, bookingDate: true, people: true, attendedPeople: true } }),
    loadIndividualBookingFacts(storeId, parseTaiwanDateToDbDate(latest)),
  ]);
  const visits = [...replaceGroupedBookingFacts(groupedVisits, individual.groupIds), ...individual.visits, ...(individual.unregisteredVisits ?? [])];
  const trials = [...replaceGroupedBookingFacts(groupedTrials, individual.groupIds), ...individual.visits.filter(visit => visit.bookingType === "FIRST_TRIAL")];
  const ids = [...new Set(visits.flatMap(v => v.customerId ? [v.customerId] : []))];
  const [firstRows, purchases] = await Promise.all([
    ids.length ? prisma.booking.groupBy({ by: ["customerId"], where: { storeId, bookingStatus: "COMPLETED", customerId: { in: ids },
      ...(individual.groupIds.size ? { id: { notIn: [...individual.groupIds] } } : {}) }, _min: { bookingDate: true } }) : [],
    prisma.transaction.findMany({ where: { storeId, customerId: { not: null }, transactionType: "PACKAGE_PURCHASE", status: "SUCCESS", paymentStatus: { in: ["SUCCESS", "CONFIRMED"] }, customerPlanWalletId: { not: null },
      OR: [{ paidAt: { lte: new Date() } }, { paidAt: null, transactionDate: { lte: new Date() } }] }, select: { id: true, customerId: true, transactionDate: true, paidAt: true, amount: true,
      refunds: { where: { status: "SUCCESS", paymentStatus: { in: ["SUCCESS", "CONFIRMED"] } }, select: { amount: true } }, customerPlanWallet: { select: { id: true, status: true } } } }),
  ]);
  const first = new Map(firstRows.flatMap(r => r._min.bookingDate ? [[r.customerId, r._min.bookingDate] as const] : []));
  for (const visit of individual.visits) if (!first.has(visit.customerId) || visit.bookingDate < first.get(visit.customerId)!) first.set(visit.customerId, visit.bookingDate);
  return { visits, trials, purchases: purchases.flatMap(purchase => purchase.customerId ? [{ ...purchase, customerId: purchase.customerId,
    netAmount: Number(purchase.amount) + purchase.refunds.reduce((sum, refund) => sum + Number(refund.amount), 0),
  }] : []), first };
}

export async function getAnalysisPeriodMetrics(storeId: string, range: AnalysisRange, preset: string, includeRetentionCustomers = false) {
  const periods = analysisComparisonRanges(range, preset);
  const currentCohort = analysisRetentionCohort(periods.current);
  const previousCohort = analysisRetentionCohort(periods.previous);
  const yearCohort = analysisRetentionCohort(periods.year);
  const facts = await loadPeriodFacts(storeId, [periods.current, currentCohort, periods.previous, previousCohort, periods.year, yearCohort]);
  const select = (r: AnalysisRange, cohort: AnalysisRange) => selectPeriodFacts(r, cohort, facts.visits, facts.first, facts.trials, facts.purchases);
  const currentSelection = select(periods.current, currentCohort);
  const current = currentSelection.counts;
  const previous = select(periods.previous, previousCohort).counts;
  const year = select(periods.year, yearCohort).counts;
  const compare = (n: number, b: number) => ({ difference: n - b, percentage: b ? (n - b) / b * 100 : null });
  const metrics = Object.fromEntries(Object.entries(current).map(([key, value]) => [key, { current: value, mom: compare(value, previous[key as keyof typeof previous]), yoy: compare(value, year[key as keyof typeof year]) }])) as Record<keyof typeof current, { current: number; mom: ReturnType<typeof compare>; yoy: ReturnType<typeof compare> }>;
  const returnedIds = currentSelection.segments["monthly-returned"];
  const pendingIds = currentSelection.segments["monthly-not-returned"];
  const cohortIds = [...returnedIds, ...pendingIds];
  const retentionCustomers = includeRetentionCustomers ? await hydrateCustomerSegment(storeId, cohortIds) : null;
  const upcomingWhere = { storeId, bookingStatus: { in: ["PENDING", "CONFIRMED"] as ("PENDING" | "CONFIRMED")[] }, bookingDate: { gte: bookingDateToday() } };
  const upcoming = !includeRetentionCustomers || !pendingIds.size ? [] : process.env.BOOKING_PARTICIPANTS_ENABLED === "true"
    ? await prisma.booking.findMany({ where: { ...upcomingWhere,
        OR: [{ customerId: { in: [...pendingIds] } }, { participantGroup: { participants: { some: { storeId, customerId: { in: [...pendingIds] }, status: "PENDING" } } } }] },
        select: { customerId: true, bookingDate: true, slotTime: true, participantGroup: { select: { participants: { where: { storeId, status: "PENDING", customerId: { in: [...pendingIds] } }, select: { customerId: true } } } } } })
    : (await prisma.booking.findMany({ where: { ...upcomingWhere, customerId: { in: [...pendingIds] } }, select: { customerId: true, bookingDate: true, slotTime: true } })).map(b => ({ ...b, participantGroup: null }));
  const bookedIds = new Set(upcoming.filter(b => { const at = parseTaipeiDateTime(b.bookingDate.toISOString().slice(0, 10), b.slotTime); return at && at > new Date(); }).flatMap(b => b.participantGroup ? b.participantGroup.participants.map(p => p.customerId) : [b.customerId]));
  return { metrics, periods, retentionCohort: currentCohort,
    retentionCustomers: retentionCustomers?.map(c => ({ id: c.customerId, name: c.customerName, phone: c.customerPhone, returned: returnedIds.has(c.customerId), booked: bookedIds.has(c.customerId) })) ?? null };
}

export async function getAnalysisPeriodCustomers(storeId: string, range: AnalysisRange, preset: string, segment: CustomerKpiSegment) {
  const periods = analysisComparisonRanges(range, preset);
  const cohort = analysisRetentionCohort(periods.current);
  const facts = await loadPeriodFacts(storeId, [periods.current, cohort]);
  const selection = selectPeriodFacts(periods.current, cohort, facts.visits, facts.first, facts.trials, facts.purchases);
  return hydrateCustomerSegment(storeId, selection.segments[segment]);
}
