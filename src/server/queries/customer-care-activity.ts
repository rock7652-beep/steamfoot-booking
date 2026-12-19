import { musicCustomerWhere, musicSessionWhere } from "@/server/services/music-data-scope";
import "server-only";
import { prisma } from "@/lib/db";
import { coursePrisma } from "@/lib/course-db";

import { CARE_NOTICE_DAYS, CARE_REASONS, careDisposition, type CareActivity, type CareNoticeState, type CareReason } from "@/lib/customer-care-lifecycle";
import { TRIAL_CARE_LABELS } from "@/lib/trial-care";
import { CARE_AUTOMATION_KIND_LABELS, isCareAutomationKind, stoppedCareKinds } from "@/lib/care-automation";
import { beautyPlanPreferenceId, beautyPlanStopped } from "@/lib/beauty/reminders";
import { bookingDateToday, formatTWTime, parseTaipeiDateTime, toLocalDateStr } from "@/lib/date-utils";
import { AppError } from "@/lib/errors";
import type { IndustryModuleId } from "@/lib/industry-modules";

/** All reads are bounded to the viewed store and its authorized customer scope. */
export async function getCustomerCareActivity(storeId: string, module: IndustryModuleId, staffScope: string | null, year: number, now = new Date(), dataScope?:string) {
  if (module === "spa") throw new AppError("FORBIDDEN", "SPA 模組已移除");
  const customers = await prisma.customer.findMany({
    where: { storeId, ...musicCustomerWhere(storeId,dataScope), ...(staffScope ? { assignedStaffId: staffScope } : {}), mergedIntoCustomerId: null, NOT: { user: { is: { status: "SUSPENDED" } } } },
    select: { id: true, name: true, phone: true, assignedStaff: { select: { displayName: true, storeId: true } } },
  });
  const ids = customers.map(c => c.id);
  if (!ids.length) return { customers, latest: new Map<string, CareActivity>(), nextBookings: new Map<string, string>(), notices: new Map<string, CareNoticeState>() };
  const followUps = await prisma.customerFollowUp.findMany({
    where: { storeId, customerId: { in: ids }, careReason: { in: [...CARE_REASONS] } },
    select: { id: true, customerId: true, careReason: true, careYear: true, result: true, note: true, createdAt: true, nextFollowUpDate: true, createdBy: { select: { name: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    distinct: ["customerId", "careReason", "careYear"],
  });
  const latest = new Map<string, CareActivity>();
  for (const row of followUps) {
    const reason = row.careReason as CareReason;
    if (reason === "birthday" && row.careYear !== year) continue;
    const key = `${row.customerId}:${reason}`;
    if (latest.has(key)) continue;
    latest.set(key, { id: row.id, reason, year: row.careYear, result: row.result, note: row.note, date: formatTWTime(row.createdAt), createdAt: row.createdAt.toISOString(), by: row.createdBy.name, nextDate: row.nextFollowUpDate?.toISOString().slice(0, 10) ?? null });
  }
  const nextBookings = new Map<string, string>();
  if(module === "beauty") {
    const {beautyPrisma}=await import('@/lib/beauty-db');
    const bookings=await beautyPrisma.beautyAppointment.findMany({where:{storeId,customerId:{in:ids},status:'RESERVED',startsAt:{gte:now}},select:{customerId:true,startsAt:true},orderBy:{startsAt:'asc'}});
    for(const b of bookings)if(b.customerId&&!nextBookings.has(b.customerId))nextBookings.set(b.customerId,formatTWTime(b.startsAt));
  } else if (module === "course") {
    const bookings = await coursePrisma.courseBooking.findMany({
      where: { storeId, customerId: { in: ids }, status: "RESERVED", session: { storeId, ...musicSessionWhere(storeId,dataScope), cancelledAt: null, startsAt: { gt: now } } },
      select: { customerId: true, session: { select: { startsAt: true } } }, orderBy: { session: { startsAt: "asc" } },
    });
    for (const b of bookings) if (b.customerId && !nextBookings.has(b.customerId)) nextBookings.set(b.customerId, formatTWTime(b.session.startsAt));
  } else {
    const bookings = (await prisma.booking.findMany({ where: { storeId, customerId: { in: ids }, bookingStatus: { in: ["PENDING", "CONFIRMED"] }, bookingDate: { gte: bookingDateToday() } }, select: { customerId: true, bookingDate: true, slotTime: true }, orderBy: [{ bookingDate: "asc" }, { slotTime: "asc" }] })).map(b => ({ ...b, time: b.slotTime }));
    for (const b of bookings) {
      const at = parseTaipeiDateTime(b.bookingDate.toISOString().slice(0, 10), b.time);
      if (at && at > now && !nextBookings.has(b.customerId)) nextBookings.set(b.customerId, formatTWTime(at));
    }
  }
  const notices = await getCareNotices(storeId, module, ids, now);
  return { customers, latest, nextBookings, notices };
}

const SESSION_BALANCE_LABELS: Record<string, string> = { LAST_SESSION: "剩最後 1 堂通知", PLAN_USED_UP: "方案用完通知" };
const SESSION_BALANCE_RESPONSES: Record<string, string> = { VIP_INTEREST: "顧客點選：想了解方案", LATER: "顧客點選：之後再看看" };
const BEAUTY_CARE_LABELS: Record<string, string> = { LOW_BALANCE: "剩餘次數提醒", PLAN_USED_UP: "方案用完通知", PLAN_EXPIRY: "方案到期提醒" };

/**
 * Read-only view of the store's existing automatic care messages (sent in the last CARE_NOTICE_DAYS days)
 * and stop choices, per module. Only SENT rows count; a stop is shown only for the message type it covers.
 */
export async function getCareNotices(storeId: string, module: IndustryModuleId, ids: string[], now = new Date(),
  options: { days?: number; withText?: boolean } = {}) {
  const result = new Map<string, CareNoticeState>();
  if (!ids.length) return result;
  const since = new Date(now.getTime() - (options.days ?? CARE_NOTICE_DAYS) * 86_400_000);
  const withText = options.withText === true;
  // The stop label a notice type is covered by (as in `stopped`), so a reader can tell a stopped type apart.
  const extra = (text: string | null | undefined, stopLabel?: string) => withText ? { text: text ?? null, ...(stopLabel ? { stopLabel } : {}) } : {};
  const entry = (customerId: string) => {
    let state = result.get(customerId);
    if (!state) { state = { notices: [], stopped: [] }; result.set(customerId, state); }
    return state;
  };
  const beautyKindPrefix = `beauty-care-kind:${encodeURIComponent(storeId)}:`;
  const sentWhere = { storeId, customerId: { in: ids }, status: "SENT" as const, sentAt: { gte: since } };
  const [trialLogs, trialStops, careLogs, careStops, messageLogs] = await Promise.all([
    prisma.trialCareLog.findMany({ where: { ...sentWhere, status: "SENT" }, select: { customerId: true, stage: true, sentAt: true, ...(withText ? { body: true } : {}) } }),
    prisma.trialCarePreference.findMany({ where: { storeId, customerId: { in: ids }, stoppedAt: { not: null } }, select: { customerId: true } }),
    // E6 回店關懷（各產業共用表，只讀本店）。
    prisma.careAutomationLog.findMany({ where: { ...sentWhere, status: "SENT" }, select: { customerId: true, kind: true, sentAt: true, ...(withText ? { body: true } : {}) } }),
    prisma.trialCarePreference.findMany({ where: { storeId, customerId: { in: ids }, careStoppedKinds: { isEmpty: false } }, select: { customerId: true, careStoppedKinds: true } }),
    prisma.messageLog.findMany({
      where: { ...sentWhere, OR: module === "beauty" ? [{ templateId: { startsWith: beautyKindPrefix } }]
        : module === "course" ? [{ courseCardId: { not: null } }]
        : [{ id: { startsWith: "plan-expiry-" } }] },
      select: { customerId: true, id: true, templateId: true, sentAt: true, ...(withText ? { renderedBody: true } : {}) },
    }),
  ]);
  // Trial care stages are stored zero-based, the same index as TRIAL_CARE_LABELS.
  for (const log of trialLogs) if (log.sentAt) entry(log.customerId).notices.push({ label: `體驗後關懷・${TRIAL_CARE_LABELS[log.stage] ?? `第 ${log.stage + 1} 則`}`, date: formatTWTime(log.sentAt), at: log.sentAt.toISOString(), reason: "trial", ...extra((log as { body?: string | null }).body, "體驗後關懷") });
  for (const stop of trialStops) entry(stop.customerId).stopped.push("體驗後關懷");
  for (const log of careLogs) if (log.sentAt && isCareAutomationKind(log.kind)) entry(log.customerId).notices.push({ label: CARE_AUTOMATION_KIND_LABELS[log.kind], date: formatTWTime(log.sentAt), at: log.sentAt.toISOString(), reason: log.kind, ...extra((log as { body?: string | null }).body, CARE_AUTOMATION_KIND_LABELS[log.kind]) });
  for (const stop of careStops) for (const kind of stoppedCareKinds(stop.careStoppedKinds)) entry(stop.customerId).stopped.push(CARE_AUTOMATION_KIND_LABELS[kind]);
  for (const log of messageLogs) {
    if (!log.sentAt) continue;
    let label: string | undefined;
    let reason: CareReason | undefined;
    // Beauty template ids are `beauty-care-kind:<store>:<kind>`, where expiry kinds carry the day count (PLAN_EXPIRY:14).
    if (module === "beauty") {
      const kind = log.templateId?.slice(beautyKindPrefix.length).split(":")[0] ?? "";
      label = BEAUTY_CARE_LABELS[kind];
      reason = kind === "PLAN_EXPIRY" ? "expiring" : "low";
    } else if (module === "course") {
      const low = log.templateId?.startsWith("course-low-balance:") === true;
      label = low ? "課程額度提醒" : "方案到期提醒";
      reason = low ? "low" : "expiring";
    } else { label = "方案到期提醒"; reason = "expiring"; }
    const stopLabel = module === "beauty" ? "方案提醒" : module === "course" && reason === "low" ? "課程額度提醒" : undefined;
    if (label) entry(log.customerId).notices.push({ label, date: formatTWTime(log.sentAt), at: log.sentAt.toISOString(), reason,
      ...extra((log as { renderedBody?: string | null }).renderedBody, stopLabel) });
  }
  if (module === "steamfoot") {
    const balance = await prisma.sessionBalanceNotification.findMany({ where: sentWhere, select: { customerId: true, type: true, sentAt: true, responseAction: true, ...(withText ? { renderedBody: true } : {}) } });
    for (const n of balance) if (n.sentAt) entry(n.customerId).notices.push({ label: SESSION_BALANCE_LABELS[n.type] ?? "方案通知", date: formatTWTime(n.sentAt), at: n.sentAt.toISOString(), response: n.responseAction ? SESSION_BALANCE_RESPONSES[n.responseAction] ?? null : null, reason: "low", ...extra((n as { renderedBody?: string | null }).renderedBody) });
  } else if (module === "course") {
    const stops = await coursePrisma.courseBalanceReminderPreference.findMany({ where: { storeId, customerId: { in: ids }, stoppedAt: { not: null } }, select: { customerId: true } });
    for (const stop of stops) entry(stop.customerId).stopped.push("課程額度提醒");
  } else if (module === "beauty") {
    const preferences = await prisma.messageTemplate.findMany({ where: { storeId, id: { in: ids.map(id => beautyPlanPreferenceId(storeId, id)) } }, select: { id: true, body: true } });
    const byId = new Map(ids.map(id => [beautyPlanPreferenceId(storeId, id), id]));
    for (const preference of preferences) { const customerId = byId.get(preference.id); if (customerId && beautyPlanStopped(preference.body)) entry(customerId).stopped.push("方案提醒"); }
  }
  for (const state of result.values()) state.notices.sort((a, b) => b.at.localeCompare(a.at));
  return result;
}

export function getCareItemState(reason: CareReason, year: number, activity: CareActivity | null, nextBooking: string | null) {
  return careDisposition(reason, year, toLocalDateStr(), activity, nextBooking);
}
