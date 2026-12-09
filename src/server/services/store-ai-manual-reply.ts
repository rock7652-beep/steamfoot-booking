import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { hashDigitalButlerSensitiveValue } from "@/lib/digital-butler-crypto";
import { pushMessage } from "@/lib/line";
import { LINE_TOKEN_NOT_CONFIGURED_ERROR } from "@/lib/line-config";
import { latestStoreAiTakeover } from "./ai-conversation-ownership";
import { HUMAN_SUPPORT_COMPLETION_ACTION_KEY, lockStoreAiConversation } from "./human-support-handoff";
import { readManualReplies, writeManualReplies } from "./store-ai-manual-reply-state";
import { rememberStoreAiLineQuote } from "./store-ai-line-quotes";

export async function activeManualReplyCase(db: Prisma.TransactionClient, storeId: string, senderIdHash: string) {
  const takeover = await latestStoreAiTakeover(db, storeId, senderIdHash);
  if (!takeover?.conversationId) return null;
  return db.digitalButlerLead.findFirst({ where: { storeId, conversationId: takeover.conversationId,
    completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY, status: { in: ["CONTACTING", "QUOTED"] },
    conversation: { provider: "LINE", senderIdHash },
  }, select: { id: true, customerDisplayName: true } });
}

export async function sendStoreAiManualReply(input: {
  storeId: string; customer: string; actor: string; requestId: string; text: string;
}, database = prisma, push = pushMessage): Promise<"SENT" | "NOT_TAKEN" | "PENDING" | "REJECTED"> {
  const { storeId, customer, requestId, text, actor } = input;
  const senderIdHash = hashDigitalButlerSensitiveValue(customer);
  const preparation = await database.$transaction(async (tx) => {
    await lockStoreAiConversation(tx, storeId, senderIdHash);
    const state = await readManualReplies(tx, storeId, senderIdHash);
    const prior = state.sent.find((reply) => reply.id === requestId);
    if (prior) return prior.text === text ? "SENT" as const : "REJECTED" as const;
    if (!await activeManualReplyCase(tx, storeId, senderIdHash)) return "NOT_TAKEN" as const;
    if (state.pending) {
      if (state.pending.id !== requestId || state.pending.text !== text || state.pending.attemptUntil > Date.now()) return "PENDING" as const;
    }
    const pending = { ...(state.pending ?? { id: requestId, text, actor, at: Date.now() }), attemptUntil: Date.now() + 20_000 };
    await writeManualReplies(tx, storeId, senderIdHash, { ...state, pending });
    return pending;
  });
  if (typeof preparation === "string") return preparation;

  // LINE's retry key is unchanged even when the network result or the local save is uncertain.
  const delivery = await push(storeId, customer, [{ type: "text", text }], requestId, preparation.at, { format: "native-text" })
    .catch((): Awaited<ReturnType<typeof pushMessage>> => ({ success: false }));
  if (delivery.success) for (const messageId of delivery.sentMessageIds ?? []) {
    await rememberStoreAiLineQuote({ storeId, customer, messageId, text, speaker: "staff" }, database)
      .catch(() => console.warn(JSON.stringify({ event: "store_ai_quote_write_failed", storeId })));
  }
  return database.$transaction(async (tx) => {
    await lockStoreAiConversation(tx, storeId, senderIdHash);
    const state = await readManualReplies(tx, storeId, senderIdHash);
    if (state.sent.some((reply) => reply.id === requestId)) return "SENT";
    if (state.pending?.id !== requestId || state.pending.attemptUntil !== preparation.attemptUntil) return "PENDING";
    if (delivery.success) {
      const accepted = { id: requestId, actor: state.pending.actor, text, at: Date.now() };
      await writeManualReplies(tx, storeId, senderIdHash, { sent: [...state.sent, accepted].slice(-12) });
      await tx.digitalButlerLead.updateMany({ where: { storeId,
        completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY, status: { in: ["CONTACTING", "QUOTED"] },
        conversation: { provider: "LINE", senderIdHash } }, data: { lastContactedAt: new Date(accepted.at) } });
      return "SENT";
    }
    if (delivery.deliveryAttempted === false || delivery.error === LINE_TOKEN_NOT_CONFIGURED_ERROR
      || delivery.errorType === "preview_blocked" || delivery.errorType === "delivery_paused"
      || (delivery.httpStatus && delivery.httpStatus >= 400 && delivery.httpStatus < 500 && delivery.httpStatus !== 409)) {
      await writeManualReplies(tx, storeId, senderIdHash, { sent: state.sent });
      return "REJECTED";
    }
    await writeManualReplies(tx, storeId, senderIdHash, { ...state, pending: { ...state.pending, attemptUntil: 0 } });
    return "PENDING";
  });
}
