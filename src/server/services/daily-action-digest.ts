import {digitalManagerCronPreviewScope} from "../../../scripts/digital-manager-cron-preview-scope.mjs";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { HUMAN_SUPPORT_COMPLETION_ACTION_KEY } from "@/server/services/human-support-handoff";
import { notifyStoreManagerOnLine } from "@/server/services/store-manager-line-notifications";
import {recordDigitalManagerNotice} from "@/server/services/digital-manager-notices";

export interface DailyActionDigestResult {
  storesScanned: number;
  storesNotified: number;
  storesSkipped: number;
  failed: number;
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

export async function countYesterdayIncompleteServices(
  storeId: string,
  now = new Date(),
): Promise<number> {
  return prisma.booking.count({
    where: yesterdayIncompleteBookingWhere(storeId, now),
  });
}

/**
 * AI 數位店長日報 for one store (stores whose store AI is live): one report, rendered per recipient.
 * Returns whether any part of it failed, so the cron result reports it (Codex P2); it never stops the to-do digest.
 */
async function sendStoreManagerReport(storeId: string, storeSlug: string, today: string, now: Date): Promise<boolean> {
  try {
    const { storeManagerReportEnabled, buildStoreManagerReport } = await import("@/server/services/store-manager-report");
    if (!(await storeManagerReportEnabled(storeId))) return false;
    const report = await buildStoreManagerReport(storeId, now);
    // The per-recipient log (store, recipient, eventKey) keeps a re-run from sending the same day's report twice.
    const delivery = await notifyStoreManagerOnLine({ type: "STORE_MANAGER_REPORT", eventKey: `store-manager-report:${storeId}:${today}`, storeId, storeSlug, report });
    return delivery.status === "failed" || (delivery.status === "sent" && delivery.failedCount > 0);
  } catch (error) {
    console.error("[DailyActionDigest] store manager report failed", { storeId, error: error instanceof Error ? error.message : "Unknown error" });
    return true;
  }
}

export async function runDailyActionDigest(now = new Date()): Promise<DailyActionDigestResult> {
 const acceptance=digitalManagerCronPreviewScope();
 now=acceptance?.now??now;
  const todayTW = toLocalDateStr(now);
  const stores = await prisma.store.findMany({
    where: {
      ...(acceptance?{id:{in:acceptance.storeIds}}:{}),
      industryModule: { not: "BEAUTY" },
      isDemo: false,
      operatingStatus: { in: ["ACTIVE", "TRIAL"] },
    },
    select: { id: true, slug: true, industryModule: true },
  });

  const result: DailyActionDigestResult = {
    storesScanned: stores.length,
    storesNotified: 0,
    storesSkipped: 0,
    failed: 0,
  };

  for (const store of stores) {
    const eventKey = `daily-action-digest:${store.id}:${todayTW}`;
    let claimId: string | null = null;

    try {
      const courseTodos = store.industryModule === "COURSE"
        ? await (await import("@/server/queries/course-manager-todos")).getCourseManagerTodoCounts(store.id, now)
        : null;
      const [pendingPaymentCount, incompleteServiceCount, waitingSupportCount, waitingSupportLeads] = await Promise.all([
        courseTodos ? Promise.resolve(courseTodos.pendingPaymentCount) : prisma.transaction.count({
          where: {
            storeId: store.id,
            paymentStatus: "PENDING",
            paymentMethod: { in: ["TRANSFER", "UNPAID"] },
            status: "SUCCESS",
          },
        }),
        courseTodos ? Promise.resolve(courseTodos.incompleteServiceCount) : countYesterdayIncompleteServices(store.id, now),
        prisma.digitalButlerLead.count({
          where: {
            storeId: store.id,
            completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY,
            status: "NEW",
            assignedStaffId: null,
          },
        }),
        prisma.digitalButlerLead.findMany({
          where: { storeId: store.id, completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY, status: "NEW", assignedStaffId: null },
          select: { customerDisplayName: true, customerReference: true, conversation: { select: { provider: true } }, lastMessageAt: true },
          orderBy: [
            { lastMessageAt: { sort: "desc", nulls: "last" } },
            { createdAt: "desc" },
          ],
          take: 5,
        }),
      ]);

      // AI 數位店長日報: its own notification and preference (default off), sent every day to recipients who turned it
      // on, independent of whether there are to-dos. A failure here never blocks the to-do digest.
      if (await sendStoreManagerReport(store.id, store.slug, todayTW, now)) result.failed += 1;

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
        waitingSupportDetails: waitingSupportLeads.map((lead) => ({ name: lead.customerDisplayName ?? lead.customerReference ?? "未辨識顧客", provider: lead.conversation.provider, lastMessageAt: lead.lastMessageAt })),
      });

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
