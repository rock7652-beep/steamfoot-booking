import { STEAMFOOT_CARE_HANDOFF_REASON } from "@/lib/digital-butler-answer-summary";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { encryptDigitalButlerValue, hashDigitalButlerSensitiveValue } from "@/lib/digital-butler-crypto";
import { getUserProfile } from "@/lib/line";
import type { DigitalButlerInboundTextMessage } from "@/server/services/digital-butler-channel";
import { notifyStoreManagerOnLine } from "@/server/services/store-manager-line-notifications";
import {recordDigitalManagerNotice,resolveDigitalManagerNotice} from "@/server/services/digital-manager-notices";

export const HUMAN_SUPPORT_COMPLETION_ACTION_KEY = "__human_support_handoff__";

type LineProfile = Awaited<ReturnType<typeof getUserProfile>>;

function safeHttpsAvatarUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "profile.line-scdn.net" ? url.toString() : null;
  } catch {
    return null;
  }
}

const OPTIONAL_LINE_PROFILE_TIMEOUT_MS = 1_000;

async function getOptionalLineProfile(input: DigitalButlerInboundTextMessage): Promise<LineProfile> {
  if (input.provider !== "LINE") return null;
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | null = null;
  try {
    const timeoutProfile = new Promise<null>((resolve) => {
      timeout = setTimeout(() => {
        controller.abort();
        resolve(null);
      }, OPTIONAL_LINE_PROFILE_TIMEOUT_MS);
    });
    const profile = await Promise.race([
      getUserProfile(input.storeId, input.senderId, { signal: controller.signal }),
      timeoutProfile,
    ]);
    if (!profile || profile.error || !profile.displayName.trim()) return null;
    return profile;
  } catch {
    return null;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function claimNotification(storeId: string, eventKey: string, eventType: string): Promise<string | null> {
  // The reminder job sees a waiting customer every 5 minutes; look first so a sent notice is not a database error each time.
  if (await prisma.digitalButlerExecutionLog.findUnique({ where: { storeId_eventKey: { storeId, eventKey } }, select: { id: true } })) return null;
  try {
    const claim = await prisma.digitalButlerExecutionLog.create({
      data: { storeId, eventKey, eventType, outcome: "CLAIMED" },
      select: { id: true },
    });
    return claim.id;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null;
    throw error;
  }
}

async function releaseClaim(claimId: string): Promise<void> {
  await prisma.digitalButlerExecutionLog.delete({ where: { id: claimId } }).catch(() => undefined);
}

export async function recordHumanSupportHandoff(
  input: DigitalButlerInboundTextMessage,
  /** Bind to this exact cancelled conversation (the store AI creates it under a per-customer lock). */
  conversationId?: string,
): Promise<void> {
  try {
    const senderIdHash = hashDigitalButlerSensitiveValue(input.senderId);
    const conversation = await prisma.digitalButlerConversation.findFirst({
      where: {
        ...(conversationId ? { id: conversationId } : {}),
        storeId: input.storeId,
        provider: input.provider,
        channelAccountId: input.channelAccountId,
        senderIdHash,
        status: "CANCELLED",
      },
      orderBy: { updatedAt: "desc" },
      select: { id: true, flowId: true },
    });
    if (!conversation) {
      console.warn("[HumanSupportHandoff] cancelled conversation not found", { storeId: input.storeId });
      return;
    }

    const profile = await getOptionalLineProfile(input);
    const lastMessage = input.text.trim().slice(0, 160);
    const encryptedMessage = lastMessage ? encryptDigitalButlerValue(lastMessage) : null;
    const messageSnapshot = encryptedMessage ? {
      lastMessageCiphertext: new Uint8Array(encryptedMessage.ciphertext),
      lastMessageIv: new Uint8Array(encryptedMessage.iv),
      lastMessageAuthTag: new Uint8Array(encryptedMessage.authTag),
      lastMessageAt: input.occurredAt,
    } : {};
    const profileSnapshot = profile ? {
      customerDisplayName: profile.displayName.trim() || null,
      customerAvatarUrl: safeHttpsAvatarUrl(profile.pictureUrl),
    } : {};
    const lead = await prisma.digitalButlerLead.upsert({
      where: {
        storeId_conversationId_completionActionKey: {
          storeId: input.storeId,
          conversationId: conversation.id,
          completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY,
        },
      },
      update: {
        ...profileSnapshot,
        // A bound case already holds its message, possibly a newer one: only enrich the profile.
        ...(conversationId ? {} : messageSnapshot),
      },
      create: {
        storeId: input.storeId,
        flowId: conversation.flowId,
        conversationId: conversation.id,
        completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY,
        submittedAnswers: { requestType: "HUMAN_SUPPORT", provider: input.provider },
        customerDisplayName: profile?.displayName.trim() || null,
        customerAvatarUrl: safeHttpsAvatarUrl(profile?.pictureUrl),
        customerReference: `客服-${senderIdHash.slice(0, 8)}`,
        ...messageSnapshot,
      },
      select: { id: true },
    });

    const eventKey = `human-support-requested:${lead.id}`;
    const claimId = await claimNotification(input.storeId, eventKey, "HUMAN_SUPPORT_REQUESTED");
    if (!claimId) return;

    const store = await prisma.store.findUnique({
      where: { id: input.storeId },
      select: { slug: true },
    });
    if (!store) {
      await releaseClaim(claimId);
      return;
    }

    const delivery = await notifyStoreManagerOnLine({
      type: "HUMAN_SUPPORT_REQUESTED",
      eventKey,
      storeId: input.storeId,
      storeSlug: store.slug,
      leadId: lead.id,
      provider: input.provider,
    });

    if (delivery.status === "sent") {
      await prisma.digitalButlerExecutionLog.update({
        where: { id: claimId },
        data: { outcome: delivery.failedCount > 0 ? "PARTIAL" : "SENT" },
      });
    } else {
      await releaseClaim(claimId);
    }
  } catch (error) {
    console.error("[HumanSupportHandoff] failed", {
      storeId: input.storeId,
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
}

export interface HumanSupportReminderResult {
  scanned: number;
  sent: number;
  skipped: number;
  failed: number;
}

/** Prioritize unrecorded store reminders without changing the existing LINE retry scan. */
export async function getUnrecordedHumanSupportCandidates(now:Date){
 const threshold=new Date(now.getTime()-30*60*1000);
 return prisma.$queryRaw<Array<{id:string;storeId:string;createdAt:Date;store:{slug:string}}>>`
 SELECT l.id,l."storeId",l."createdAt",jsonb_build_object('slug',s.slug) AS store
 FROM public."DigitalButlerLead" l JOIN public."Store" s ON s.id=l."storeId"
 WHERE l."completionActionKey"=${HUMAN_SUPPORT_COMPLETION_ACTION_KEY} AND l.status::text='NEW' AND l."assignedStaffId" IS NULL AND l."createdAt"<=${threshold}
 AND NOT EXISTS(SELECT 1 FROM public."DigitalManagerNotice" n WHERE n."storeId"=l."storeId" AND n."eventKey"='human-support-final-reminder:'||l.id)
 ORDER BY l."createdAt",l.id LIMIT 200`;
}

export async function runHumanSupportFinalReminders(now = new Date()): Promise<HumanSupportReminderResult> {
  const threshold = new Date(now.getTime() - 30 * 60 * 1000);
  const existingQuery = prisma.digitalButlerLead.findMany({
    where: {
      completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY,
      status: "NEW",
      assignedStaffId: null,
      createdAt: { lte: threshold },
    },
    select: { id: true, storeId: true, createdAt:true, store: { select: { slug: true } } },
    take: 200,
    orderBy: { createdAt: "asc" },
  });
  let existingCandidates:Awaited<typeof existingQuery>=[];
  let existingFailed=false;
  try{existingCandidates=await existingQuery;}catch{existingFailed=true;console.error('[HumanSupportReminder] LINE candidate query failed');}
  let unrecorded:typeof existingCandidates=[];
  let unrecordedFailed=false;
  try{unrecorded=await getUnrecordedHumanSupportCandidates(now);}catch{unrecordedFailed=true;console.error('[HumanSupportReminder] unrecorded candidate query failed');}
  const key=(item:{storeId:string;id:string})=>JSON.stringify([item.storeId,item.id]);
  const lineCandidates=new Set(existingCandidates.map(key));
  const candidates=[...new Map([...unrecorded,...existingCandidates].map(item=>[key(item),item])).values()];

  const result: HumanSupportReminderResult = { scanned: candidates.length, sent: 0, skipped: 0, failed: (unrecordedFailed?1:0)+(existingFailed?1:0) };

  for (const candidate of candidates) {
    const eventKey = `human-support-final-reminder:${candidate.id}`;
    let claimId: string | null = null;
    try {
      const stillWaiting = await prisma.digitalButlerLead.findFirst({
        where: {
          id: candidate.id,
          storeId: candidate.storeId,
          completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY,
          status: "NEW",
          assignedStaffId: null,
        },
        select: { id: true },
      });
      if (!stillWaiting) {
        result.skipped += 1;
        continue;
      }
      await recordDigitalManagerNotice(prisma,{storeId:candidate.storeId,eventKey,eventType:"HUMAN_SUPPORT_FINAL_REMINDER",targetId:candidate.id});
      // Assignment may have completed before this reminder was inserted.
      const stillUnassigned=await prisma.digitalButlerLead.findFirst({where:{id:candidate.id,storeId:candidate.storeId,completionActionKey:HUMAN_SUPPORT_COMPLETION_ACTION_KEY,status:"NEW",assignedStaffId:null},select:{id:true}});
      if(!stillUnassigned){await resolveDigitalManagerNotice(prisma,{storeId:candidate.storeId,eventKey,actorUserId:'system',actorName:'系統'});result.skipped+=1;continue;}
      if(!lineCandidates.has(key(candidate))){result.skipped+=1;continue;}
      claimId = await claimNotification(candidate.storeId, eventKey, "HUMAN_SUPPORT_FINAL_REMINDER");
      if (!claimId) { result.skipped += 1; continue; }
      const latest=await prisma.digitalButlerLead.findFirst({where:{id:candidate.id,storeId:candidate.storeId,completionActionKey:HUMAN_SUPPORT_COMPLETION_ACTION_KEY,status:"NEW",assignedStaffId:null},select:{id:true}});
      if(!latest){await resolveDigitalManagerNotice(prisma,{storeId:candidate.storeId,eventKey,actorUserId:'system',actorName:'系統'});result.skipped+=1;await releaseClaim(claimId);continue;}

      const delivery = await notifyStoreManagerOnLine({
        type: "HUMAN_SUPPORT_FINAL_REMINDER",
        eventCreatedAt:new Date(candidate.createdAt.getTime()+30*60_000),
        eventKey,
        storeId: candidate.storeId,
        storeSlug: candidate.store.slug,
        leadId: candidate.id,
      });

      if (delivery.status === "sent") {
        result.sent += 1;
        if (delivery.failedCount > 0) result.failed += 1;
        await prisma.digitalButlerExecutionLog.update({
          where: { id: claimId },
          data: { outcome: delivery.failedCount > 0 ? "PARTIAL" : "SENT" },
        });
      } else if (delivery.status === "skipped") {
        result.skipped += 1;
        await releaseClaim(claimId);
      } else {
        result.failed += 1;
        await releaseClaim(claimId);
      }
    } catch (error) {
      result.failed += 1;
      if (claimId) await releaseClaim(claimId);
      console.error("[HumanSupportReminder] candidate failed", {
        leadId: candidate.id,
        storeId: candidate.storeId,
        error: error instanceof Error ? error.message : "Unknown error",
      });
    }
  }

  return result;
}

export function lockStoreAiConversation(tx: Prisma.TransactionClient, storeId: string, senderIdHash: string) {
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`store-ai-human-support:${storeId}:${senderIdHash}`}))`;
}

/**
 * Opens the one human support case for a customer (the same records the flow's 「真人客服」 leaves): a cancelled
 * conversation on the store's live flow plus its support lead. Call after checking no case is open within
 * lockStoreAiConversation's transaction. Null: no live flow.
 */
export async function createHumanSupportCase(tx: Prisma.TransactionClient, input: {
  storeId: string; provider: Prisma.DigitalButlerConversationUncheckedCreateInput["provider"]; channelAccountId: string; senderId: string; senderIdHash: string;
  postVisitCare?: boolean;
  lead?: Omit<Prisma.DigitalButlerLeadUncheckedCreateInput, "storeId" | "flowId" | "conversationId" | "completionActionKey" | "submittedAnswers">;
}): Promise<{ conversationId: string; leadId: string } | null> {
  const flow = await tx.storeDigitalButlerFlow.findFirst({
    where: { storeId: input.storeId, enabled: true, status: "PUBLISHED", currentPublishedVersionId: { not: null } },
    orderBy: { updatedAt: "desc" }, select: { id: true, currentPublishedVersionId: true },
  });
  if (!flow?.currentPublishedVersionId) return null;
  // The state the flow leaves when a customer chooses a person: a cancelled conversation.
  const sender = encryptDigitalButlerValue(input.senderId);
  const now = new Date();
  const conversation = await tx.digitalButlerConversation.create({ data: {
    storeId: input.storeId, flowId: flow.id, flowVersionId: flow.currentPublishedVersionId, provider: input.provider,
    channelAccountId: input.channelAccountId, senderIdHash: input.senderIdHash,
    senderIdCiphertext: Uint8Array.from(sender.ciphertext), senderIdIv: Uint8Array.from(sender.iv),
    senderIdAuthTag: Uint8Array.from(sender.authTag), senderIdKeyVersion: sender.keyVersion,
    status: "CANCELLED", cancelledAt: now, expiresAt: now, currentStepKey: null,
  }, select: { id: true } });
  const lead = await tx.digitalButlerLead.create({ data: {
    customerReference: `客服-${input.senderIdHash.slice(0, 8)}`, ...input.lead,
    storeId: input.storeId, flowId: flow.id, conversationId: conversation.id, completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY,
    submittedAnswers: { requestType: "HUMAN_SUPPORT", provider: input.provider,
      ...(input.postVisitCare ? { handoffReason: STEAMFOOT_CARE_HANDOFF_REASON } : {}) },
  }, select: { id: true } });
  return { conversationId: conversation.id, leadId: lead.id };
}

export type StoreAiHumanSupportOutcome = "OPENED" | "ALREADY_OPEN" | "NO_SUPPORT_CHANNEL" | "FAILED";

/**
 * The store AI hands a LINE customer to a person through the same support case
 * the Digital Butler flow opens when a customer chooses 「真人客服」: a support
 * lead on the store's live flow, its manager notification and reminders, and the
 * same pause / resume rules for the AI (see store-ai-line `humanSupportHold`).
 * Any customer qualifies; membership or a booking is not required.
 */
export async function openHumanSupportFromStoreAi(input: DigitalButlerInboundTextMessage & { postVisitCare?: boolean }): Promise<StoreAiHumanSupportOutcome> {
  try {
    // Staff work support cases in the Digital Butler back office: without that entitlement
    // nobody could pick the case up, so the AI must not hand over (or pause) at all.
    const { hasStoreFeature } = await import("@/lib/feature-gate");
    const { FEATURES } = await import("@/lib/feature-flags");
    if (!(await hasStoreFeature(input.storeId, FEATURES.DIGITAL_BUTLER))) return "NO_SUPPORT_CHANNEL";
    const senderIdHash = hashDigitalButlerSensitiveValue(input.senderId);
    const openCase = { storeId: input.storeId, completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY,
      status: { in: ["NEW", "CONTACTING", "QUOTED"] as ("NEW" | "CONTACTING" | "QUOTED")[] },
      conversation: { provider: input.provider, senderIdHash } };
    const lastMessage = input.text.trim().slice(0, 160);
    const message = () => {
      const encrypted = lastMessage ? encryptDigitalButlerValue(lastMessage) : null;
      return encrypted ? { lastMessageCiphertext: Uint8Array.from(encrypted.ciphertext), lastMessageIv: Uint8Array.from(encrypted.iv),
        lastMessageAuthTag: Uint8Array.from(encrypted.authTag), lastMessageAt: input.occurredAt > new Date() ? new Date() : input.occurredAt } : {};
    };
    // One open case per store and customer: concurrent requests are serialized, and the case is
    // created in the same transaction, so a second request finds it instead of opening another.
    const opened = await prisma.$transaction(async (tx) => {
      await lockStoreAiConversation(tx, input.storeId, senderIdHash);
      const existing = await tx.digitalButlerLead.findFirst({ where: openCase, orderBy: { updatedAt: "desc" }, select: { id: true } });
      if (existing) {
        // Asking again records the message and restarts the case's activity, so an idle
        // AUTO-resumed case holds the AI again.
        await tx.digitalButlerLead.update({ where: { id: existing.id }, data: message() });
        return null;
      }
      const created = await createHumanSupportCase(tx, { storeId: input.storeId, provider: input.provider,
        channelAccountId: input.channelAccountId, senderId: input.senderId, senderIdHash, lead: message(), postVisitCare: input.postVisitCare });
      return created ? created.conversationId : "NO_SUPPORT_CHANNEL" as const;
    });
    if (opened === null) return "ALREADY_OPEN";
    if (opened === "NO_SUPPORT_CHANNEL") return "NO_SUPPORT_CHANNEL";
    // The existing recorder completes this exact case: profile snapshot, notification and reminders.
    await recordHumanSupportHandoff(input, opened);
    return "OPENED";
  } catch (error) {
    console.error("[HumanSupportHandoff] store AI handoff failed", { storeId: input.storeId,
      error: error instanceof Error ? error.message : "Unknown error" });
    return "FAILED";
  }
}
