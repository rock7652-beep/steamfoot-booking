import {digitalManagerCronPreviewScope} from "../../../scripts/digital-manager-cron-preview-scope.mjs";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { addDelivery, addFailure, quotaOnly, type RunFailure } from "@/lib/ops-run";
import { COURSE_ACTIVATION_REQUIRED } from "@/lib/sports-production-store";
import { runReason } from "@/server/services/ops-diagnosis";
import { addTaiwanDuration, formatTWDateTime, parseTaipeiDateTime, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { HUMAN_SUPPORT_COMPLETION_ACTION_KEY } from "@/server/services/human-support-handoff";
import { notifyStoreManagerOnLine } from "@/server/services/store-manager-line-notifications";
import {recordDigitalManagerNotice} from "@/server/services/digital-manager-notices";
import type { ReportTodo } from "@/server/services/store-manager-report";
import { dailyDigestEventKey, dailyTodoCounts, type DailyTodoDay } from "@/server/services/daily-todo";

export interface DailyActionDigestResult {
  storesScanned: number;
  storesNotified: number;
  storesSkipped: number;
  /** Stores with any failure; failures says at which stage and why. */
  failed: number;
  failures: RunFailure[];
}

export function yesterdayBookingDateTaipei(now = new Date()): Date {
  const todayDate = parseTaiwanDateToDbDate(toLocalDateStr(now));
  todayDate.setUTCDate(todayDate.getUTCDate() - 1);
  return todayDate;
}

export function yesterdayIncompleteBookingWhere(
  storeId: string,
  now = new Date(),
): Prisma.BookingWhereInput {
  return {
    storeId,
    bookingDate: yesterdayBookingDateTaipei(now),
    bookingStatus: { in: ["PENDING", "CONFIRMED"] },
  };
}

/**
 * AI 數位店長日報 is sent once a day at 22:00 Taiwan time (2026-12-13), reporting the day so far; the 09:00 to-do digest
 * stays in the morning. A store still open after 22:00 is reported as of 22:00, not as a closed day's final numbers.
 */
export const STORE_MANAGER_REPORT_TIME = "22:00";
/** The one report a store sends for a day (per-recipient log key: a re-run or a second trigger never sends it twice). */
export const storeManagerReportEventKey = (storeId: string, day: string) => `store-manager-report:${storeId}:${day}`;
/**
 * The earliest time a report for `day` counts as the evening report. On the day of the switch the 09:00 report was already
 * sent under the same key (so no second report goes out that evening); it carried the day before's to-dos, so it never
 * replaces the next morning's digest.
 */
export const storeManagerReportEveningFrom = (day: string) => parseTaipeiDateTime(day, "21:00")!;

/** Services still not completed: yesterday's (09:00 digest) or today's whose time has come by now (22:00 report). */
export function incompleteBookingWhere(storeId: string, now: Date, day: DailyTodoDay = "yesterday"): Prisma.BookingWhereInput {
  if (day === "yesterday") return yesterdayIncompleteBookingWhere(storeId, now);
  return { storeId, bookingDate: parseTaiwanDateToDbDate(toLocalDateStr(now)), bookingStatus: { in: ["PENDING", "CONFIRMED"] },
    slotTime: { lt: formatTWDateTime(now).slice(11, 16) } };
}

export async function countYesterdayIncompleteServices(
  storeId: string,
  now = new Date(),
): Promise<number> {
  return prisma.booking.count({
    where: yesterdayIncompleteBookingWhere(storeId, now),
  });
}

/** Payments a customer said they made (or still owes) that the store has not confirmed: the digest's 待確認付款. */
export function pendingPaymentWhere(storeId: string): Prisma.TransactionWhereInput {
  return { storeId, paymentStatus: "PENDING", paymentMethod: { in: ["TRANSFER", "UNPAID"] }, status: "SUCCESS" };
}

/** The listed to-dos behind the report's counts, for its 優先待辦 (who, how much, since when), as of 22:00. Oldest first. */
async function todoDetails(storeId: string, now: Date): Promise<Pick<ReportTodo, "payments" | "services">> {
  const [payments, services] = await Promise.all([
    prisma.transaction.findMany({ where: pendingPaymentWhere(storeId), orderBy: { createdAt: "asc" }, take: 6,
      select: { amount: true, paymentMethod: true, createdAt: true, customerId: true, customer: { select: { name: true } } } }),
    prisma.booking.findMany({ where: incompleteBookingWhere(storeId, now, "today"), orderBy: [{ slotTime: "asc" }, { createdAt: "asc" }], take: 6,
      select: { slotTime: true, people: true, customer: { select: { name: true } } } }),
  ]);
  return {
    payments: payments.map((p) => ({ name: p.customer?.name ?? "未建檔顧客", customerId: p.customerId, amount: Number(p.amount), method: p.paymentMethod,
      since: p.createdAt.toISOString() })),
    services: services.map((b) => ({ name: b.customer?.name ?? "未建檔顧客", slotTime: b.slotTime, people: b.people })),
  };
}

/**
 * AI 數位店長日報 for one store (stores whose store AI is live): one report, rendered per recipient, carrying the
 * day's to-dos for recipients who also receive the to-do digest (one notification instead of two).
 * Returns whether any part of it failed, so the cron result reports it (Codex P2), and the report's event key when
 * the store sends one; it never stops the to-do digest, which still reaches everyone the report did not carry it to.
 * A failed send is retried once (not when LINE's monthly quota is the only reason): the per-recipient log only resends the recipients that failed, with LINE's retry key.
 */
export async function sendStoreManagerReport(storeId: string, storeSlug: string, today: string, now: Date, todo: ReportTodo,
  /** 蒸足 lists who the to-dos are from its own records; other modules give the counts only. */ details = !todo.course):
  Promise<{ failed: boolean; eventKey: string | null; failures?: RunFailure[] }> {
  const eventKey = storeManagerReportEventKey(storeId, today);
  try {
    const { storeManagerReportEnabled, buildStoreManagerReport } = await import("@/server/services/store-manager-report");
    if (!(await storeManagerReportEnabled(storeId))) return { failed: false, eventKey: null };
    // Who the to-dos are: a failed read keeps the digest's counts (the report then lists them by number).
    const listed = !details ? {} : await todoDetails(storeId, now).catch((error) => {
      console.error("[DailyActionDigest] to-do details unavailable", { storeId, error: error instanceof Error ? error.message : "Unknown error" });
      return {};
    });
    const report = await buildStoreManagerReport(storeId, now, undefined, { ...todo, ...listed });
    const failuresOf = (d: Awaited<ReturnType<typeof notifyStoreManagerOnLine>>) => { const list: RunFailure[] = []; addDelivery(list, d); return list; };
    const failed = (d: Awaited<ReturnType<typeof notifyStoreManagerOnLine>>) => d.status === "failed" || (d.status === "sent" && d.failedCount > 0);
    // The per-recipient log (store, recipient, eventKey) keeps a re-run from sending the same day's report twice.
    let delivery = await notifyStoreManagerOnLine({ type: "STORE_MANAGER_REPORT", eventKey, storeId, storeSlug, report });
    if (failed(delivery) && !quotaOnly(failuresOf(delivery))) delivery = await notifyStoreManagerOnLine({ type: "STORE_MANAGER_REPORT", eventKey, storeId, storeSlug, report });
    return { failed: delivery.status === "failed" || (delivery.status === "sent" && delivery.failedCount > 0), eventKey, failures: failuresOf(delivery) };
  } catch (error) {
    console.error("[DailyActionDigest] store manager report failed", { storeId, error: error instanceof Error ? error.message : "Unknown error" });
    return { failed: true, eventKey, failures: [{ stage: "READ", code: runReason(error), count: 1 }] };
  }
}

/** 真人客服 waiting for someone to take it (count, and the latest five with who and since when). */
async function waitingSupport(storeId: string) {
  const [count, leads] = await Promise.all([
    prisma.digitalButlerLead.count({
      where: {
        storeId,
        completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY,
        status: "NEW",
        assignedStaffId: null,
      },
    }),
    prisma.digitalButlerLead.findMany({
      where: { storeId, completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY, status: "NEW", assignedStaffId: null },
      select: { customerDisplayName: true, customerReference: true, conversation: { select: { provider: true } }, lastMessageAt: true },
      orderBy: [
        { lastMessageAt: { sort: "desc", nulls: "last" } },
        { createdAt: "desc" },
      ],
      take: 5,
    }),
  ]);
  return { count, details: leads.map((lead) => ({ name: lead.customerDisplayName ?? lead.customerReference ?? "未辨識顧客", provider: lead.conversation.provider, lastMessageAt: lead.lastMessageAt })) };
}

/**
 * The stores the 蒸足／課程 daily notifications cover (美業 sends its own from its notification cron). A course store with
 * neither course module has nothing to report: the module gate rejects every read, so it is left out, not failed.
 */
function dailyStores(storeIds?: string[]) {
  return prisma.store.findMany({
    where: {
      ...(storeIds ? { id: { in: storeIds } } : {}),
      industryModule: { not: "BEAUTY" },
      isDemo: false,
      operatingStatus: { in: ["ACTIVE", "TRIAL"] },
      NOT: COURSE_ACTIVATION_REQUIRED,
    },
    select: { id: true, slug: true, industryModule: true },
  });
}

/**
 * 22:00: AI 數位店長日報 for the day so far, one per store and day. The to-dos it carries (for recipients who also receive
 * the digest) are those as of 22:00: payments awaiting confirmation, today's services already due, 真人客服 waiting.
 */
export async function runStoreManagerReports(now = new Date()): Promise<DailyActionDigestResult> {
  const acceptance = digitalManagerCronPreviewScope();
  now = acceptance?.now ?? now;
  const todayTW = toLocalDateStr(now);
  const stores = await dailyStores(acceptance?.storeIds);
  const result: DailyActionDigestResult = { storesScanned: stores.length, storesNotified: 0, storesSkipped: 0, failed: 0, failures: [] };
  for (const store of stores) {
    try {
      const course = store.industryModule === "COURSE";
      const [counts, support] = await Promise.all([dailyTodoCounts(course ? "course" : "steamfoot", store.id, now, undefined, "today"), waitingSupport(store.id)]);
      const sent = await sendStoreManagerReport(store.id, store.slug, todayTW, now, {
        pendingPayment: counts.pendingPayment, incompleteService: counts.incompleteService, waitingSupport: support.count,
        waitingSupportNames: support.details.map((item) => item.name), course,
        support: support.details.map((item) => ({ name: item.name, since: item.lastMessageAt ? item.lastMessageAt.toISOString() : null })) });
      for (const f of sent.failures ?? []) addFailure(result.failures, f.stage, f.code, f.count);
      if (sent.failed) result.failed += 1;
      else if (sent.eventKey) result.storesNotified += 1;
      else result.storesSkipped += 1;
    } catch (error) {
      result.failed += 1;
      addFailure(result.failures, "READ", runReason(error));
      console.error("[StoreManagerReport] store failed", { storeId: store.id, error: error instanceof Error ? error.message : "Unknown error" });
    }
  }
  return result;
}

/**
 * 09:00: the to-do digest (yesterday's services, payments and 真人客服 waiting). A recipient whose report last night
 * already carried the to-dos gets no separate digest; a failed or missing report keeps the digest (nothing is lost).
 */
export async function runDailyActionDigest(now = new Date()): Promise<DailyActionDigestResult> {
 const acceptance=digitalManagerCronPreviewScope();
 now=acceptance?.now??now;
  const todayTW = toLocalDateStr(now);
  const lastNight = addTaiwanDuration(todayTW, -1, "DAY");
  const stores = await dailyStores(acceptance?.storeIds);

  const result: DailyActionDigestResult = {
    storesScanned: stores.length,
    storesNotified: 0,
    storesSkipped: 0,
    failed: 0,
    failures: [],
  };

  for (const store of stores) {
    const todoModule = store.industryModule === "COURSE" ? "course" as const : "steamfoot" as const;
    const eventKey = dailyDigestEventKey(todoModule, store.id, todayTW);
    let claimId: string | null = null;

    try {
      const [counts, support] = await Promise.all([dailyTodoCounts(todoModule, store.id, now), waitingSupport(store.id)]);
      const { pendingPayment: pendingPaymentCount, incompleteService: incompleteServiceCount } = counts;
      const { count: waitingSupportCount, details: waitingSupportDetails } = support;

      if (pendingPaymentCount + incompleteServiceCount + waitingSupportCount === 0) {
        result.storesSkipped += 1;
        continue;
      }
      await recordDigitalManagerNotice(prisma,{storeId:store.id,eventKey,eventType:"DAILY_ACTION_DIGEST",targetId:store.id});
      if (store.industryModule === "COURSE") {
        const [{ hasStoreFeature }, { FEATURES }] = await Promise.all([import("@/lib/feature-gate"), import("@/lib/feature-flags")]);
        if(!await hasStoreFeature(store.id,FEATURES.LINE_REMINDER)){result.storesSkipped+=1;continue;}
      }

      try {
        const claim = await prisma.digitalButlerExecutionLog.create({
          data: {
            storeId: store.id,
            eventKey,
            eventType: "DAILY_ACTION_DIGEST",
            outcome: "CLAIMED",
          },
          select: { id: true },
        });
        claimId = claim.id;
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          result.storesSkipped += 1;
          continue;
        }
        throw error;
      }

      const delivery = await notifyStoreManagerOnLine({
        type: "DAILY_ACTION_DIGEST",
        eventKey,
        storeId: store.id,
        storeSlug: store.slug,
        course: store.industryModule === "COURSE",
        pendingPaymentCount,
        incompleteServiceCount,
        waitingSupportCount,
        waitingSupportDetails,
        // Last night's report (AI 數位店長日報, 22:00) carried these to-dos to recipients who receive both.
        mergedReportEventKey: storeManagerReportEventKey(store.id, lastNight),
        mergedReportSentFrom: storeManagerReportEveningFrom(lastNight).toISOString(),
      });

      addDelivery(result.failures, delivery);
      if (delivery.status === "sent") {
        result.storesNotified += 1;
        if (delivery.failedCount > 0) result.failed += 1;
        await prisma.digitalButlerExecutionLog.update({
          where: { id: claimId },
          data: { outcome: delivery.failedCount > 0 ? "PARTIAL" : "SENT" },
        });
      } else if (delivery.status === "skipped") {
        result.storesSkipped += 1;
        await prisma.digitalButlerExecutionLog.delete({ where: { id: claimId } });
      } else {
        result.failed += 1;
        await prisma.digitalButlerExecutionLog.delete({ where: { id: claimId } });
      }
    } catch (error) {
      result.failed += 1;
      addFailure(result.failures, claimId ? "DELIVER" : "READ", runReason(error));
      if (claimId) {
        await prisma.digitalButlerExecutionLog
          .delete({ where: { id: claimId } })
          .catch(() => undefined);
      }
      console.error("[DailyActionDigest] store failed", {
        storeId: store.id,
        error: error instanceof Error ? error.message : "Unknown error",
      });
    }
  }

  return result;
}
