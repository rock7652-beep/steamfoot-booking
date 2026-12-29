import {isLineDeliveryEventCurrent} from "@/lib/line-delivery-pause";
import { isLineQuotaExceeded, LINE_QUOTA_REFUSED_NOTE } from "@/lib/line-quota-policy";
import type { RunReason } from "@/lib/ops-run";
import { lineReason, runReason } from "@/server/services/ops-diagnosis";
import { prisma } from "@/lib/db";
import { buildManagerNotificationCard, type ManagerCardPostback } from "./manager-notification-card";
import { type LineMessage, pushMessage } from "@/lib/line";
import {
  managerPreferences,
  managerNotificationOptions,
  MANAGER_EVENT_PREFERENCE,
} from "@/lib/manager-notification-preferences";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";

/** Convert legacy routes once. Existing paused recipients are never reactivated. */
export async function migrateManagerRecipients(storeId: string) {
  const store = await prisma.store.findUnique({
    where: { id: storeId },
    select: { managerRecipientsMigrated: true, slug: true, industryModule: true },
  });
  if (!store || store.managerRecipientsMigrated || ["COURSE", "BEAUTY"].includes(store.industryModule)) return;
  await prisma.$transaction(async (tx) => {
    const claim = await tx.store.updateMany({
      where: { id: storeId, managerRecipientsMigrated: false },
      data: { managerRecipientsMigrated: true },
    });
    if (!claim.count) return;
    const legacy =
      process.env[
        `LINE_MANAGER_USER_ID_${store.slug.replace(/[^a-zA-Z0-9]/g, "_").toUpperCase()}`
      ]?.trim();
    const existingLegacy = legacy
      ? await tx.storeLineNotificationRecipient.findUnique({
          where: { storeId_lineUserId: { storeId, lineUserId: legacy } },
        })
      : null;
    if (legacy)
      await tx.storeLineNotificationRecipient.upsert({
        where: { storeId_lineUserId: { storeId, lineUserId: legacy } },
        update: {},
        create: {
          storeId,
          lineUserId: legacy,
          displayName: "原店長通知收件人",
          roleLabel: "店長",
          isActive: true,
          linkedAt: new Date(),
          preferences: { vip: false },
        },
      });
    const staff = await tx.staff.findMany({
      where: { storeId, status: "ACTIVE" },
      select: {
        id: true,
        displayName: true,
        user: {
          select: {
            accounts: {
              where: { provider: "line" },
              select: { providerAccountId: true },
            },
          },
        },
      },
    });
    for (const person of staff)
      for (const account of person.user.accounts) {
        const lineUserId = account.providerAccountId.trim();
        if (!lineUserId) continue;
        const existing = await tx.storeLineNotificationRecipient.findUnique({
          where: { storeId_lineUserId: { storeId, lineUserId } },
        });
        if (existing) {
          // An environment-only recipient could also receive assigned/owner VIP requests.
          if (lineUserId === legacy && !existingLegacy)
            await tx.storeLineNotificationRecipient.update({
              where: { id: existing.id },
              data: {
                legacyStaffId: person.id,
                preferences: { vip: true, incomplete: false },
              },
            });
          continue;
        }
        await tx.storeLineNotificationRecipient.create({
          data: {
            storeId,
            lineUserId,
            displayName: person.displayName,
            roleLabel: "店長",
            isActive: true,
            linkedAt: new Date(),
            legacyStaffId: person.id,
            preferences: {
              trial: false,
              vip: true,
              lead: false,
              support: false,
              payment: false,
              incomplete: false,
              digest: false,
            },
          },
        });
      }
  });
}

export type ManagerDeliveryResult =
  /** reasons: one code per recipient it did not reach. */
  | { status: "sent"; sentCount: number; failedCount: number; reasons?: RunReason[] }
  | { status: "skipped"; reason: "recipient_not_configured" | "delivery_disabled" }
  /** attempted false: every failure was recorded by an earlier attempt and nothing was sent now. */
  | { status: "failed"; error: string; reasons?: RunReason[]; attempted?: boolean };

/**
 * LINE refused this store for its monthly quota within the last hour. The same notice then waits instead of asking LINE
 * again on every run; it is retried hourly with its own retry key, so a topped-up quota is noticed without a new message.
 */
async function quotaRetryWaits(storeId: string): Promise<boolean> {
  const setting = await prisma.lineQuotaSetting.findUnique({ where: { storeId }, select: { lastCheckedAt: true, lastError: true } }).catch(() => null);
  return !!setting?.lastCheckedAt && Date.now() - setting.lastCheckedAt.getTime() < 55 * 60 * 1000
    && !!setting.lastError?.includes(LINE_QUOTA_REFUSED_NOTE);
}

export async function deliverManagerNotification(input: {
  storeId: string;
  eventKey: string;
  type: string;
  messages: { type: "text"; text: string }[];
  /** Postback buttons on the card (same for every recipient; each tap is re-checked against the tapper). */
  postbacks?: ManagerCardPostback[];
  sameDayTrial?: boolean;
  eventCreatedAt?:Date;
  assignedStaffId?: string | null;
  /** Server-only observer rechecks its own current business subject. */
  beforeDeliver?: () => Promise<boolean>;
  /**
   * Content that depends on who receives it (e.g. the daily report under each recipient's own permissions).
   * Resolved per recipient before the payload is persisted; null (or a failure) keeps `messages`, [] skips the recipient.
   */
  messagesFor?: (recipient: { id: string; lineUserId: string; staffId: string | null; legacyStaffId: string | null; preferences: ReturnType<typeof managerPreferences> }) => Promise<{ type: "text"; text: string }[] | null>;
}): Promise<ManagerDeliveryResult> {
  try {
    // AI 數位店長日報 is the AI 數位管家's own daily work, not a preference: every active, LINE-bound recipient gets it,
    // and its per-recipient content (messagesFor) decides who may see what (no linked back-office account, nothing).
    const automatic = input.type === "STORE_MANAGER_REPORT";
    const key = MANAGER_EVENT_PREFERENCE[input.type];
    if (!key && !automatic) return { status: "failed", error: "Unknown notification type" };
    const wants = (p: ReturnType<typeof managerPreferences>) => automatic || p[key!] || (input.sameDayTrial && p.sameDay);
    const scope = await prisma.store.findUnique({where:{id:input.storeId},select:{industryModule:true}});
    const beauty = scope?.industryModule === "BEAUTY";
    // 美業 human-support and customer-request notices come only from the store AI (P4-1), so they are deliverable there.
    if (beauty && !automatic && !managerNotificationOptions(false,true,true).some(option=>option.key===key)) return {status:"skipped",reason:"delivery_disabled"};
    const allowed = async () => {
      if (beauty) {
        const { beautyManagerDeliveryAllowed } = await import("@/server/beauty/manager-notifications");
        if (!await beautyManagerDeliveryAllowed(input.storeId)) return false;
      }
      return !input.beforeDeliver || await input.beforeDeliver();
    };
    if (!await allowed()) return {status:"skipped",reason:"delivery_disabled"};
    await migrateManagerRecipients(input.storeId);
    const recipients = await prisma.storeLineNotificationRecipient.findMany({
      where: {
        storeId: input.storeId,
        isActive: true,
        lineUserId: { not: null },
      },
    });
    const store = recipients.length ? await prisma.store.findUnique({
      where: { id: input.storeId }, select: { name: true, slug: true },
    }) : null;
    let sentCount = 0;
    const reasons: RunReason[] = [];
    let attempted = false;
    for (const recipient of recipients) {
      const p = managerPreferences(
        recipient.preferences,
        recipient.sameDayBookingEnabled,
      );
      if (!wants(p)) continue;
      if (input.type === "VIP_INTEREST" && recipient.legacyStaffId) {
        const staff = await prisma.staff.findFirst({
          where: {
            id: recipient.legacyStaffId,
            storeId: input.storeId,
            status: "ACTIVE",
            OR: [{ isOwner: true }, { id: input.assignedStaffId ?? "" }],
          },
          select: { id: true },
        });
        if (!staff) continue;
      }
      // Recheck after resolving legacy scopes, so paused preferences are honored.
      const current = await prisma.storeLineNotificationRecipient.findFirst({
        where: { id: recipient.id, storeId: input.storeId, isActive: true },
      });
      if (!current?.lineUserId) continue;
      const latest = managerPreferences(
        current.preferences,
        current.sameDayBookingEnabled,
      );
      if (!wants(latest)) continue;
      if (!await allowed()) continue;
      // A failed per-recipient render falls back to the shared messages (which carry no recipient-specific content);
      // an empty render means there is nothing for this recipient.
      const messages = input.messagesFor
        ? (await input.messagesFor({ id: current.id, lineUserId: current.lineUserId, staffId: current.staffId, legacyStaffId: current.legacyStaffId, preferences: latest }).catch((error) => {
            console.error("[ManagerNotification] per-recipient content failed", { storeId: input.storeId, type: input.type, error: error instanceof Error ? error.message : "Unknown error" });
            return null;
          })) ?? input.messages
        : input.messages;
      if (!messages.length) continue;
      const rendered = {
        renderedMessages: [buildManagerNotificationCard(
          messages.map(m => m.text).join("\n"), store?.name ?? store?.slug ?? "門市通知", store?.slug, input.postbacks,
        )] as unknown as Prisma.InputJsonValue,
        renderedBody: messages.map((m) => m.text).join("\n"),
      };
      let log;
      try {
        log = await prisma.managerNotificationLog.create({
          data: {
            id: randomUUID(),
            storeId: input.storeId,
            recipientId: recipient.id,
            recipientName: current.displayName,
            eventKey: input.eventKey,
            type: input.type,
            ...rendered,
          },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          const existing = await prisma.managerNotificationLog.findUnique({
            where: {
              storeId_recipientId_eventKey: {
                storeId: input.storeId,
                recipientId: recipient.id,
                eventKey: input.eventKey,
              },
            },
          });
          if (existing?.status === "SENT") {
            sentCount++;
            continue;
          }
          // Retry only the same persisted payload within LINE's 24-hour retry-key window.
          if (!existing || existing.status !== "FAILED") {
            attempted = true;
            reasons.push("IN_PROGRESS");
            continue;
          }
          if (
            Date.now() - existing.createdAt.getTime() >= 23 * 60 * 60 * 1000 ||
            (isLineQuotaExceeded(existing.errorMessage) && await quotaRetryWaits(input.storeId))
          ) {
            reasons.push(lineReason({ error: existing.errorMessage }));
            continue;
          }
          // Per-recipient content is re-rendered under the recipient's current permissions; the retry sends that,
          // never an earlier payload rendered before a permission change (Codex P1).
          const claimed = await prisma.managerNotificationLog.updateMany({
            where: { id: existing.id, status: "FAILED" },
            data: { status: "PENDING", ...(input.messagesFor ? rendered : {}) },
          });
          if (!claimed.count) {
            attempted = true;
            reasons.push("IN_PROGRESS");
            continue;
          }
          log = input.messagesFor ? { ...existing, ...rendered } : existing;
        } else throw error;
      }
      attempted = true;
      try {
        if (!await allowed()) {
          await prisma.managerNotificationLog.update({where:{id:log.id},data:{status:"SKIPPED",errorMessage:"發送前通知或服務狀態已變更"}});
          continue;
        }
        const finalRecipient = await prisma.storeLineNotificationRecipient.findFirst({where:{id:recipient.id,storeId:input.storeId,isActive:true}});
        const finalPreferences = managerPreferences(finalRecipient?.preferences,finalRecipient?.sameDayBookingEnabled);
        if (!finalRecipient?.lineUserId || finalRecipient.lineUserId!==current.lineUserId || !wants(finalPreferences)) {
          await prisma.managerNotificationLog.update({where:{id:log.id},data:{status:"SKIPPED",errorMessage:"收件人已暫停、解除綁定或變更偏好"}});
          continue;
        }
        if(!isLineDeliveryEventCurrent(input.eventCreatedAt??log.createdAt)){await prisma.managerNotificationLog.update({where:{id:log.id},data:{status:"SKIPPED",errorMessage:"停發期間的舊通知不補發"}});continue;}
        const result = await pushMessage(input.storeId, current.lineUserId, log.renderedMessages
            ? log.renderedMessages as unknown as LineMessage[]
            : [{ type: "text", text: log.renderedBody }], log.id, input.eventCreatedAt??log.createdAt);
        await prisma.managerNotificationLog.update({
          where: { id: log.id },
          data: {
            status: result.success ? "SENT" : "FAILED",
            sentAt: result.success ? new Date() : null,
            errorMessage: result.success
              ? null
              : (result.error ?? "LINE 傳送失敗"),
          },
        });
        if (result.success) sentCount++;
        else reasons.push(lineReason(result));
      } catch (error) {
        reasons.push(runReason(error));
        await prisma.managerNotificationLog.update({
          where: { id: log.id },
          data: {
            status: "FAILED",
            errorMessage:
              error instanceof Error ? error.message : "LINE 傳送失敗",
          },
        });
      }
    }
    if (sentCount) return { status: "sent", sentCount, failedCount: reasons.length, ...(reasons.length ? { reasons } : {}) };
    if (reasons.length)
      return { status: "failed", error: "LINE 傳送失敗，請查看發送紀錄", reasons, attempted };
    return { status: "skipped", reason: "recipient_not_configured" };
  } catch (error) {
    console.error("[ManagerNotification] failed", {
      storeId: input.storeId,
      type: input.type,
      error,
    });
    return { status: "failed", error: "通知服務暫時無法使用", reasons: [runReason(error)] };
  }
}
