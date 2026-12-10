import "server-only";
import { requireDigitalButlerConversationActivation } from "@/lib/digital-butler-entitlement";
import { prisma } from "@/lib/db";
import { hashDigitalButlerSensitiveValue } from "@/lib/digital-butler-crypto";
import { hasStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { readAiButlerSettings } from "./ai-butler-settings";
import { readHumanSupportHold, storeAiScopeKey } from "./store-ai-line";
import { latestStoreAiTakeover } from "./ai-conversation-ownership";
import { lockStoreAiConversation } from "./human-support-handoff";
/** Read even when the AI is off: a fixed reply must still respect the person's ownership. */
export async function fixedReplyOwnershipSnapshot(storeId: string, customer: string, database = prisma) {
  const senderIdHash = hashDigitalButlerSensitiveValue(customer);
  const { settings } = await readAiButlerSettings(storeId, database);
  const row = await database.storeAiConversation.findUnique({ where: { scopeKey: storeAiScopeKey(storeId, customer) } });
  const state = row && row.expiresAt > new Date() ? row.state as { lastCustomerAt?: number } : null;
  return { senderIdHash, handoff: settings.humanHandoff, lastCustomerAt: state?.lastCustomerAt ?? null,
    takeover: (await latestStoreAiTakeover(database, storeId, senderIdHash))?.eventKey ?? null,
    held: await readHumanSupportHold(database, storeId, senderIdHash, settings.humanHandoff, state?.lastCustomerAt ?? null) };
}
/**
 * 自動通知（體驗後關懷、AI 回店關懷）送出前共用：此對話是否由真人處理中。
 * 與 humanSupportHold 同一前提：未開通數位管家或未設定加密金鑰時不可能有真人接手，不擋發送；其餘無法確認時視為處理中（不送）。
 */
export async function conversationHeldByPerson(storeId: string, lineUserId: string): Promise<boolean> {
  try {
    if (!(await hasStoreFeature(storeId, FEATURES.DIGITAL_BUTLER))) return false;
  } catch {
    return true;
  }
  try { hashDigitalButlerSensitiveValue(lineUserId); } catch { return false; }
  try {
    return (await fixedReplyOwnershipSnapshot(storeId, lineUserId)).held;
  } catch {
    return true;
  }
}
export async function dispatchFixedReplyIfOwned(storeId: string, snapshot: Awaited<ReturnType<typeof fixedReplyOwnershipSnapshot>>, send: () => Promise<void>, flow: { id: string; versionId: string }, database = prisma) {
  await requireDigitalButlerConversationActivation(storeId);
  const dispatch = await database.$transaction(async (tx) => {
    await lockStoreAiConversation(tx, storeId, snapshot.senderIdHash);
    const active = await tx.storeDigitalButlerFlow.findFirst({ where: { id: flow.id, storeId, enabled: true, status: "PUBLISHED", currentPublishedVersionId: flow.versionId,
      store: { digitalButlerEnabled: true, operatingStatus: { in: ["ACTIVE", "TRIAL"] } } }, select: { id: true } });
    if (!active) return null;
    if ((await latestStoreAiTakeover(tx, storeId, snapshot.senderIdHash))?.eventKey !== (snapshot.takeover ?? undefined)) return null;
    if (await readHumanSupportHold(tx, storeId, snapshot.senderIdHash, snapshot.handoff, snapshot.lastCustomerAt)) return null;
    return { pending: send() };
  });
  if (dispatch) await dispatch.pending;
}
