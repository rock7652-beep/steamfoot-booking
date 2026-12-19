import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { hashDigitalButlerSensitiveValue } from "@/lib/digital-butler-crypto";
import { hasStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import type { LineMessage, LineTextMessage } from "@/lib/line";
import { readManualReplies } from "./store-ai-manual-reply-state";
import { deriveBaseUrl } from "@/lib/base-url";
import { buildManagerNotificationCard } from "@/lib/manager-notification-card";
import { readAiButlerSettings } from "./ai-butler-settings";
import { HUMAN_SUPPORT_COMPLETION_ACTION_KEY, createHumanSupportCase, lockStoreAiConversation } from "./human-support-handoff";

/**
 * Conversation ownership from the manager's LINE notice (minimal human-AI cooperation, 2026-12-04).
 *
 * The open human support case (Digital Butler lead) stays the only record of who owns a customer's conversation
 * (store-ai-line `humanSupportHold`). These buttons, on the manager notices the store already receives, only open or
 * close that same case: 我來回覆 = a person owns it now (case 聯繫中), 交還 AI = the case is set aside (暫緩) and the
 * AI answers the customer's next message. No new notification, setting or table.
 *
 * The button carries an encrypted, authenticated reference (store + customer LINE id + issue time): the manager's
 * device never sees the customer's id, and a forged or altered button fails to decrypt. Only an active, bound
 * notification recipient of the same store may use it; each event is applied once and in order.
 */
const PREFIX = "aiown:";
/** Buttons on notices older than this are refused (the back office still works). */
export const OWNERSHIP_BUTTON_TTL_MS = 3 * 24 * 60 * 60_000;
const OPEN = ["NEW", "CONTACTING", "QUOTED"] as const;

function ownershipEventPrefix(senderIdHash: string) {
  return `ai-ownership:${senderIdHash.slice(0, 32)}:`;
}

export function latestStoreAiTakeover(database: Prisma.TransactionClient, storeId: string, senderIdHash: string) {
  return database.digitalButlerExecutionLog.findFirst({
    where: { storeId, eventKey: { startsWith: ownershipEventPrefix(senderIdHash) }, eventType: "AI_OWNERSHIP_TAKE",
      outcome: { in: ["TAKEN", "ALREADY_TAKEN"] } },
    orderBy: { eventKey: "desc" },
    select: { eventKey: true, conversationId: true },
  });
}

function key() {
  // A key derived (HMAC under the Digital Butler secret) for this purpose only, so a button never decrypts as any
  // other stored value; without that secret no button is issued or accepted.
  return Buffer.from(hashDigitalButlerSensitiveValue("ai-ownership-button:v1"), "hex");
}

function seal(text: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

function open(token: string): string | null {
  try {
    const raw = Buffer.from(token, "base64url");
    if (raw.length < 29) return null;
    const decipher = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export type OwnershipAction = "take" | "return";

export function ownershipPostbackData(action: OwnershipAction, storeId: string, customerLineUserId: string, now = Date.now()) {
  return `${PREFIX}${action === "take" ? "t" : "r"}:${seal(JSON.stringify([storeId, customerLineUserId, Math.floor(now / 1000)]))}`;
}

export function decodeOwnershipButton(data: string | undefined) {
  const match = data ? /^aiown:([tr]):([A-Za-z0-9_-]{40,400})$/.exec(data) : null;
  const payload = match ? open(match[2]) : null;
  try {
    const parsed: unknown = payload ? JSON.parse(payload) : null;
    if (!match || !Array.isArray(parsed) || parsed.length !== 3 || typeof parsed[0] !== "string"
      || typeof parsed[1] !== "string" || !/^U[0-9a-f]{32}$/.test(parsed[1]) || !Number.isSafeInteger(parsed[2])) return null;
    return { storeId: parsed[0] as string, customer: parsed[1] as string, issuedAt: Number(parsed[2]) * 1000,
      action: (match[1] === "t" ? "take" : "return") as OwnershipAction };
  } catch {
    return null;
  }
}

export function ownershipPostbackStoreId(data: string | undefined) {
  return decodeOwnershipButton(data)?.storeId ?? null;
}

export function managerReplyUrl(storeSlug: string, data: string) {
  return `${deriveBaseUrl()}/s/${encodeURIComponent(storeSlug)}/admin/dashboard/digital-butler/reply?thread=${encodeURIComponent(data)}`;
}

export function isOwnershipPostback(data: string | undefined) {
  return Boolean(data?.startsWith(PREFIX));
}

function quickReply(storeId: string, customerLineUserId: string, actions: OwnershipAction[]): NonNullable<LineTextMessage["quickReply"]> {
  return { items: actions.map((action) => ({ type: "action" as const, action: {
    type: "postback" as const, label: action === "take" ? "我來回覆" : "交還 AI",
    data: ownershipPostbackData(action, storeId, customerLineUserId),
    displayText: action === "take" ? "我來回覆" : "交還 AI",
  } })) };
}

/**
 * The 我來回覆／交還 AI buttons for a manager notice about one LINE customer, only while the store AI can answer
 * that customer (AI butler on, plus the support cases that hold it). Fail closed: no buttons on any error.
 */
export async function ownershipButtonsFor(storeId: string, customerLineUserId: string | null | undefined, database = prisma) {
  if (!customerLineUserId) return undefined;
  try {
    if (!(await hasStoreFeature(storeId, FEATURES.AI_BUTLER)) || !(await hasStoreFeature(storeId, FEATURES.DIGITAL_BUTLER))) return undefined;
    if (!(await readAiButlerSettings(storeId, database)).settings.enabled) return undefined;
    return quickReply(storeId, customerLineUserId, ["take", "return"]).items.map(({ action }) => action as { label: string; data: string; displayText?: string });
  } catch {
    return undefined;
  }
}

/** The customer's LINE id behind a support case (for its notices' buttons); null when it cannot be read. */
export async function supportCaseCustomerLineUserId(storeId: string, leadId: string, database = prisma) {
  try {
    const lead = await database.digitalButlerLead.findFirst({ where: { id: leadId, storeId, completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY,
      conversation: { provider: "LINE" } }, select: { conversation: { select: { senderIdCiphertext: true, senderIdIv: true, senderIdAuthTag: true, senderIdKeyVersion: true } } } });
    const c = lead?.conversation;
    if (!c?.senderIdCiphertext || !c.senderIdIv || !c.senderIdAuthTag || !c.senderIdKeyVersion) return null;
    const { decryptDigitalButlerValue } = await import("@/lib/digital-butler-crypto");
    return decryptDigitalButlerValue({ ciphertext: Buffer.from(c.senderIdCiphertext), iv: Buffer.from(c.senderIdIv),
      authTag: Buffer.from(c.senderIdAuthTag), keyVersion: c.senderIdKeyVersion as "v1" });
  } catch {
    return null;
  }
}

export type OwnershipOutcome = "TAKEN" | "ALREADY_TAKEN" | "RETURNED" | "ALREADY_AI" | "STALE" | "DUPLICATE"
  | "EXPIRED" | "INVALID" | "NOT_RECIPIENT" | "NO_SUPPORT_CHANNEL" | "FAILED" | "REPLY_PENDING";

const REPLIES: Record<OwnershipOutcome, string> = {
  TAKEN: "已由門市接手這位顧客，AI 暫停回覆。請到 LINE 官方帳號聊天回覆顧客；處理完按「交還 AI」。",
  ALREADY_TAKEN: "這位顧客已由門市接手，AI 維持暫停。處理完按「交還 AI」。",
  RETURNED: "已交還 AI：這位顧客的下一則訊息由 AI 回覆。",
  ALREADY_AI: "這位顧客目前由 AI 回覆，不需要交還。",
  STALE: "這個按鈕之後已有人變更接手狀態，未套用。",
  DUPLICATE: "這個操作已處理過。",
  EXPIRED: "這則通知的按鈕已過期，請到後台「LINE 自動回覆名單」處理。",
  INVALID: "無法確認這個按鈕，請到後台處理。",
  NOT_RECIPIENT: "只有本店已綁定的通知接收人可以使用這個按鈕。",
  NO_SUPPORT_CHANNEL: "本店尚未開放線上真人客服，無法暫停 AI 回覆；請到後台確認設定。",
  REPLY_PENDING: "有一則 LINE 回覆待確認。請回到回覆欄重試原訊息，再交還 AI。",
  FAILED: "暫時無法變更接手狀態，請稍後再試或到後台處理。",
};

/**
 * A manager tapped 我來回覆 or 交還 AI. Checks, in order: the button is genuine and for this store, not expired, the
 * tapper is an active bound recipient of this store, the event is new (LINE redelivery or double tap applies once),
 * and no later ownership change happened after the tap. Every applied or refused tap is kept in the execution log.
 */
/** A case changed (outside the lock) after the tap read it; the tap is rolled back as stale. */
class OwnershipStale extends Error {}

export async function handleOwnershipPostback(input: {
  storeId: string; senderLineUserId: string; data: string; timestamp: number; webhookEventId?: string; channelAccountId?: string;
}, database = prisma): Promise<{ outcome: OwnershipOutcome; messages: LineMessage[] }> {
  const done = (outcome: OwnershipOutcome, buttons?: { storeId: string; customer: string; actions: OwnershipAction[] }): { outcome: OwnershipOutcome; messages: LineMessage[] } =>
    ({ outcome, messages: [{ type: "text", text: REPLIES[outcome],
      ...(buttons ? { quickReply: quickReply(buttons.storeId, buttons.customer, buttons.actions) } : {}) }] });
  const button = decodeOwnershipButton(input.data);
  if (!button || button.storeId !== input.storeId || !Number.isFinite(input.timestamp)) return done("INVALID");
  if (input.timestamp - button.issuedAt > OWNERSHIP_BUTTON_TTL_MS) return done("EXPIRED");
  const recipient = await database.storeLineNotificationRecipient.findFirst({
    where: { storeId: input.storeId, lineUserId: input.senderLineUserId, isActive: true }, select: { id: true } });
  if (!recipient) return done("NOT_RECIPIENT");
  const outcome = await changeStoreAiOwnership({ ...input, customer: button.customer, action: button.action, actorKey: recipient.id }, database);
  if (outcome === "TAKEN" || outcome === "ALREADY_TAKEN") {
    const store = await database.store.findUnique({ where: { id: input.storeId }, select: { slug: true, name: true } });
    if (store) return { outcome, messages: [buildManagerNotificationCard("已接手\nAI 已暫停回覆。", store.name, store.slug, [
      { label: "開啟回覆", uri: managerReplyUrl(store.slug, ownershipPostbackData("take", input.storeId, button.customer)) },
      { label: "交還 AI", data: ownershipPostbackData("return", input.storeId, button.customer) },
    ])] };
  }
  return done(outcome, outcome === "RETURNED" ? { storeId: input.storeId, customer: button.customer, actions: ["take"] } : undefined);
}

/** Caller must authenticate the actor and authorize this exact store before changing ownership. */
export async function changeStoreAiOwnership(input: {
  storeId: string; customer: string; action: OwnershipAction; actorKey: string; timestamp: number;
  webhookEventId?: string; channelAccountId?: string;
}, database = prisma): Promise<OwnershipOutcome> {
  const { customer, action } = input;
  if (!(await hasStoreFeature(input.storeId, FEATURES.DIGITAL_BUTLER))) return "NO_SUPPORT_CHANNEL";
  // Ownership changes are ordered by when the manager tapped (LINE's event time, never later than now), not by when
  // the server processed them: a delayed delivery keeps its place in the order (Codex P2). Button changes write that
  // time as the case's updatedAt; back-office saves and a customer's new request write their own save time, so one
  // ordering covers all of them.
  const tappedAt = new Date(Math.min(input.timestamp, Date.now()));
  const senderIdHash = hashDigitalButlerSensitiveValue(customer);
  // Per-customer ordering marker (no customer id: a keyed hash), fixed-width tap time, then the event: a 交還 AI that
  // found nothing open still records that the manager's latest choice was the AI (Codex P2).
  const prefix = ownershipEventPrefix(senderIdHash);
  const at = (date: Date) => String(date.getTime()).padStart(13, "0");
  // Applied once: the LINE event id (or the tap itself) is the claim; a redelivery or second tap finds it.
  const eventKey = `${prefix}${at(tappedAt)}:${action === "take" ? "t" : "r"}:${input.webhookEventId ?? input.actorKey}`.slice(0, 190);
  // A LINE redelivery carries the same event id (and tap time, so the same key); the id alone also catches it.
  if (input.webhookEventId && await database.digitalButlerExecutionLog.findFirst({ where: { storeId: input.storeId,
    webhookEventId: input.webhookEventId.slice(0, 200), eventType: { in: ["AI_OWNERSHIP_TAKE", "AI_OWNERSHIP_RETURN"] } }, select: { id: true } }))
    return "DUPLICATE";
  let claimId: string;
  try {
    claimId = (await database.digitalButlerExecutionLog.create({ data: { storeId: input.storeId, eventKey,
      eventType: action === "take" ? "AI_OWNERSHIP_TAKE" : "AI_OWNERSHIP_RETURN", outcome: "CLAIMED",
      ...(input.webhookEventId ? { webhookEventId: input.webhookEventId.slice(0, 200) } : {}) }, select: { id: true } })).id;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return "DUPLICATE";
    return "FAILED";
  }

  const later = (a: Date | null | undefined, b: Date) => (a && a > b ? a : b);
  let result: { outcome: OwnershipOutcome; conversationId?: string };
  try {
    result = await database.$transaction(async (tx) => {
      // The same per-customer lock the AI's own handover takes, so a tap and a handover never open two cases.
      await lockStoreAiConversation(tx, input.storeId, senderIdHash);
      const scope = { storeId: input.storeId, completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY, conversation: { provider: "LINE" as const, senderIdHash } };
      // Every open case for this customer: a customer can hold more than one (one per guidance conversation), and the
      // AI stays held while any is open, so a change of hands covers them all (Codex P2).
      const openCases = await tx.digitalButlerLead.findMany({ where: { ...scope, status: { in: [...OPEN] } }, orderBy: { updatedAt: "desc" },
        select: { id: true, status: true, conversationId: true, lastContactedAt: true, updatedAt: true, createdAt: true } });
      const openCase = openCases[0];
      // The back office saves cases without this lock, so each write is conditional on the state read here: a save that
      // lands in between makes the tap stale and rolls the whole tap back, never overwritten (Codex P2).
      const applyIfUnchanged = async (lead: (typeof openCases)[number], data: Prisma.DigitalButlerLeadUpdateManyMutationInput) => {
        const { count } = await tx.digitalButlerLead.updateMany({ where: { id: lead.id, status: lead.status, updatedAt: lead.updatedAt }, data });
        if (count !== 1) throw new OwnershipStale();
      };
      const decide = async (): Promise<{ outcome: OwnershipOutcome; conversationId?: string }> => {
        if (action === "take") {
          if (openCase) {
            // An old 我來回覆 never claims a request the customer opened after the tap: that request keeps its own
            // notice, reminder and buttons (Codex P2). A customer re-asking on an older case only refreshes it.
            if (openCases.some((lead) => lead.createdAt > tappedAt)) return { outcome: "STALE", conversationId: openCase.conversationId };
            for (const lead of openCases)
              await applyIfUnchanged(lead, { status: lead.status === "NEW" ? "CONTACTING" : lead.status,
                lastContactedAt: later(lead.lastContactedAt, tappedAt), updatedAt: later(lead.updatedAt, tappedAt) });
            return { outcome: openCases.some((lead) => lead.status === "NEW") ? "TAKEN" : "ALREADY_TAKEN", conversationId: openCase.conversationId };
          }
          // An old 我來回覆 tapped before the customer was handed back (a 交還 AI tap, even one that found nothing open,
          // or a back-office 暫緩／已成交／已結案): not applied, no silent reopen.
          const closedAfter = await tx.digitalButlerLead.findFirst({ where: { ...scope, status: { notIn: [...OPEN] }, updatedAt: { gt: tappedAt } }, select: { id: true } });
          const returnedAfter = await tx.digitalButlerExecutionLog.findFirst({ where: { storeId: input.storeId, eventType: "AI_OWNERSHIP_RETURN",
            outcome: { in: ["RETURNED", "ALREADY_AI"] }, eventKey: { startsWith: prefix, gt: `${prefix}${at(tappedAt)}:~` } }, select: { id: true } });
          if (closedAfter || returnedAfter) return { outcome: "STALE" };
          const store = input.channelAccountId ? null : await tx.store.findUnique({ where: { id: input.storeId }, select: { lineDestination: true } });
          const created = await createHumanSupportCase(tx, { storeId: input.storeId, provider: "LINE",
            channelAccountId: input.channelAccountId ?? store?.lineDestination ?? "", senderId: customer, senderIdHash,
            // Dated at the tap, so the case's place in the order is the manager's action, not the processing time.
            lead: { status: "CONTACTING", lastContactedAt: tappedAt, createdAt: tappedAt, updatedAt: tappedAt } });
          return created ? { outcome: "TAKEN", conversationId: created.conversationId } : { outcome: "NO_SUPPORT_CHANNEL" };
        }
        if (!openCase) return { outcome: "ALREADY_AI" };
        if ((await readManualReplies(tx, input.storeId, senderIdHash)).pending) return { outcome: "REPLY_PENDING" };
        // An old 交還 AI tapped before the case's latest change (opened by the customer, taken over, or edited in the
        // back office): not applied.
        if (openCases.some((lead) => lead.updatedAt > tappedAt)) return { outcome: "STALE", conversationId: openCase.conversationId };
        for (const lead of openCases) await applyIfUnchanged(lead, { status: "PAUSED", updatedAt: tappedAt });
        return { outcome: "RETURNED", conversationId: openCase.conversationId };
      };
      const decided = await decide();
      // Recorded inside the same lock, so the next tap for this customer already sees this one in the order.
      await tx.digitalButlerExecutionLog.update({ where: { id: claimId },
        data: { outcome: decided.outcome, ...(decided.conversationId ? { conversationId: decided.conversationId } : {}) } });
      return decided;
    });
  } catch (error) {
    result = { outcome: error instanceof OwnershipStale ? "STALE" : "FAILED" };
    await database.digitalButlerExecutionLog.update({ where: { id: claimId }, data: { outcome: result.outcome } }).catch(() => undefined);
  }
  console.info(JSON.stringify({ event: "store_ai_ownership", storeId: input.storeId, action, outcome: result.outcome }));
  return result.outcome;
}
