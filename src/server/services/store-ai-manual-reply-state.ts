import type { Prisma } from "@prisma/client";
import { hashDigitalButlerSensitiveValue } from "@/lib/digital-butler-crypto";

type ManualReply = { id: string; text: string; at: number; actor: string };
export type ManualReplyState = { sent: ManualReply[]; pending?: ManualReply & { attemptUntil: number } };

function scopeKey(storeId: string, senderIdHash: string) {
  return hashDigitalButlerSensitiveValue(JSON.stringify(["store-ai-manual-reply", storeId, senderIdHash]));
}

export async function readManualReplies(db: Prisma.TransactionClient, storeId: string, senderIdHash: string): Promise<ManualReplyState> {
  const row = await db.storeAiConversation.findUnique({ where: { scopeKey: scopeKey(storeId, senderIdHash) } });
  if (!row || row.expiresAt.getTime() <= Date.now()) return { sent: [] };
  return row.state as ManualReplyState;
}

export async function writeManualReplies(tx: Prisma.TransactionClient, storeId: string, senderIdHash: string, state: ManualReplyState) {
  const key = scopeKey(storeId, senderIdHash);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60_000);
  await tx.storeAiConversation.upsert({
    where: { scopeKey: key }, create: { scopeKey: key, storeId, state, expiresAt }, update: { state, expiresAt },
  });
}
