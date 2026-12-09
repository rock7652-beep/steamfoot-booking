"use server";

import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireWritablePermission } from "@/lib/permissions";
import { resolveWriteStoreId } from "@/lib/store";
import { hashDigitalButlerSensitiveValue } from "@/lib/digital-butler-crypto";
import { FEATURES } from "@/lib/feature-flags";
import { hasStoreFeature } from "@/lib/feature-gate";
import { changeStoreAiOwnership, decodeOwnershipButton, OWNERSHIP_BUTTON_TTL_MS } from "@/server/services/ai-conversation-ownership";
import { activeManualReplyCase, sendStoreAiManualReply } from "@/server/services/store-ai-manual-reply";
import { readManualReplies } from "@/server/services/store-ai-manual-reply-state";
import { storeAiScopeKey } from "@/server/services/store-ai-line";
import { readStoreAiModule, resolveStoreAiLineMember } from "@/server/services/store-ai-module";
import { HUMAN_SUPPORT_COMPLETION_ACTION_KEY } from "@/server/services/human-support-handoff";

async function authorize(thread: string) {
  const target = decodeOwnershipButton(thread);
  if (!target || target.action !== "take" || Date.now() - target.issuedAt > OWNERSHIP_BUTTON_TTL_MS) return null;
  const actor = await requireWritablePermission("customer.update");
  const storeId = await resolveWriteStoreId(actor);
  if (storeId !== target.storeId || !(await hasStoreFeature(storeId, FEATURES.DIGITAL_BUTLER))
    || !(await hasStoreFeature(storeId, FEATURES.AI_BUTLER))) return null;
  return { ...target, actor };
}

export async function readStoreAiReplyAction(thread: string) {
  const target = await authorize(thread).catch(() => null);
  if (!target) return null;
  const hash = hashDigitalButlerSensitiveValue(target.customer);
  const [active, replies, memory, store, openCase, returned, linkTake] = await Promise.all([
    activeManualReplyCase(prisma, target.storeId, hash),
    readManualReplies(prisma, target.storeId, hash),
    prisma.storeAiConversation.findUnique({ where: { scopeKey: storeAiScopeKey(target.storeId, target.customer) } }),
    prisma.store.findUnique({ where: { id: target.storeId }, select: { name: true } }),
    prisma.digitalButlerLead.findFirst({ where: { storeId: target.storeId,
      completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY, status: { in: ["NEW", "CONTACTING", "QUOTED"] },
      conversation: { provider: "LINE", senderIdHash: hash } }, select: { id: true } }),
    prisma.digitalButlerExecutionLog.findFirst({ where: { storeId: target.storeId,
      eventType: "AI_OWNERSHIP_RETURN", outcome: "RETURNED",
      conversation: { storeId: target.storeId, provider: "LINE", senderIdHash: hash } }, select: { id: true } }),
    prisma.digitalButlerExecutionLog.findFirst({ where: { storeId: target.storeId,
      eventType: "AI_OWNERSHIP_TAKE", outcome: { in: ["TAKEN", "ALREADY_TAKEN"] },
      webhookEventId: `reply-link:${hashDigitalButlerSensitiveValue(thread)}` }, select: { id: true } }),
  ]);
  const aiModule = active?.customerDisplayName ? null : await readStoreAiModule(target.storeId);
  const member = aiModule ? await resolveStoreAiLineMember(target.storeId, aiModule, target.customer).catch(() => null) : null;
  const state = memory && memory.expiresAt.getTime() > Date.now() ? memory.state as {
    recent?: { speaker: "user" | "assistant"; text: string }[]; held?: { text: string; at: number }[];
  } : null;
  const latest = [
    ...(state?.held ?? []).map(({ text, at }) => ({ speaker: "user" as const, text, at })),
    ...replies.sent.map(({ text, at }) => ({ speaker: "staff" as const, text, at })),
  ].sort((a, b) => a.at - b.at).slice(-12);
  return { active: Boolean(active), returnedToAi: Boolean(linkTake && returned && !openCase && !replies.pending),
    name: active?.customerDisplayName ?? member?.name, storeName: store?.name,
    messages: [...(state?.recent ?? []).slice(-4), ...latest.map(({ speaker, text }) => ({ speaker, text }))],
    pending: replies.pending ? { id: replies.pending.id, text: replies.pending.text } : null };
}

export async function changeStoreAiReplyAction(thread: string, action: "take" | "return") {
  if (action !== "take" && action !== "return") return "INVALID";
  const target = await authorize(thread).catch(() => null);
  if (!target) return "INVALID";
  return changeStoreAiOwnership({
    storeId: target.storeId, customer: target.customer, action, actorKey: target.actor.id, timestamp: Date.now(),
    ...(action === "take" ? { webhookEventId: `reply-link:${hashDigitalButlerSensitiveValue(thread)}` } : {}),
  }).catch(() => "FAILED" as const);
}

export async function sendStoreAiReplyAction(thread: string, requestId: string, text: string) {
  const parsed = z.object({ requestId: z.string().uuid(), text: z.string().trim().min(1).max(500) }).safeParse({ requestId, text });
  if (!parsed.success) return "REJECTED";
  const target = await authorize(thread).catch(() => null);
  if (!target) return "NOT_TAKEN";
  return sendStoreAiManualReply({ ...parsed.data, storeId: target.storeId, customer: target.customer, actor: target.actor.id })
    .catch(() => "PENDING" as const);
}
