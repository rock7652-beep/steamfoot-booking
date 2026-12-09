import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { decryptDigitalButlerValue, encryptDigitalButlerValue, hashDigitalButlerSensitiveValue } from "@/lib/digital-butler-crypto";

// Exact-message lookup, separate from the short conversation window. Existing expiry cleanup removes these rows.
export const LINE_QUOTE_RETENTION_MS = 30 * 24 * 60 * 60_000;
export const LINE_QUOTE_MAX_CHARS = 5000;
/** notice: an automatic store notification (care, balance, expiry) confirmed delivered to this customer. */
export type StoredLineQuote = { speaker: "user" | "assistant" | "staff" | "notice"; text: string };
const SPEAKERS: readonly string[] = ["user", "assistant", "staff", "notice"];

function identity(storeId: string, customer: string, messageId: string) {
  return hashDigitalButlerSensitiveValue(JSON.stringify(["store-ai-line-quote:v1", storeId, customer, messageId]));
}

/** Only call with the verified one-to-one webhook identity or a confirmed send to this customer. */
export async function rememberStoreAiLineQuote(input: {
  storeId: string; customer: string; messageId: string; speaker: StoredLineQuote["speaker"]; text: string; at?: number;
}, database: Prisma.TransactionClient = prisma, now = Date.now()) {
  if (!/^\d{1,40}$/.test(input.messageId) || !input.text || input.text.length > LINE_QUOTE_MAX_CHARS) return;
  const at = input.at ?? now;
  if (!Number.isFinite(at) || at <= now - LINE_QUOTE_RETENTION_MS || at > now + 5 * 60_000) return;
  const scopeKey = identity(input.storeId, input.customer, input.messageId);
  const sealed = encryptDigitalButlerValue(JSON.stringify({ scopeKey, speaker: input.speaker, text: input.text }));
  try {
    await database.storeAiConversation.create({ data: { scopeKey, storeId: input.storeId,
      state: { ciphertext: sealed.ciphertext.toString("base64url"), iv: sealed.iv.toString("base64url"),
        authTag: sealed.authTag.toString("base64url"), keyVersion: sealed.keyVersion },
      expiresAt: new Date(at + LINE_QUOTE_RETENTION_MS) } });
  } catch (error) {
    // An unsend tombstone or prior delivery wins; retrying cannot replace its content or extend retention.
    if (!error || typeof error !== "object" || !("code" in error) || error.code !== "P2002") throw error;
    const prior = await database.storeAiConversation.findUnique({ where: { scopeKey } });
    if (prior?.state && typeof prior.state === "object" && !Array.isArray(prior.state) && prior.state.removed === true)
      return "REMOVED" as const;
  }
}

export async function readStoreAiLineQuote(storeId: string, customer: string, messageId: string,
  database: Prisma.TransactionClient = prisma, now = Date.now()): Promise<StoredLineQuote | null> {
  if (!/^\d{1,40}$/.test(messageId)) return null;
  const scopeKey = identity(storeId, customer, messageId);
  const row = await database.storeAiConversation.findUnique({ where: { scopeKey } });
  if (!row || row.storeId !== storeId || row.expiresAt.getTime() <= now) return null;
  if (!row.state || typeof row.state !== "object" || Array.isArray(row.state)) return null;
  const state = row.state as Record<string, unknown>;
  if (state.removed || state.keyVersion !== "v1" || typeof state.ciphertext !== "string"
    || typeof state.iv !== "string" || typeof state.authTag !== "string") return null;
  try {
    const body: unknown = JSON.parse(decryptDigitalButlerValue({ keyVersion: "v1",
      ciphertext: Buffer.from(state.ciphertext, "base64url"), iv: Buffer.from(state.iv, "base64url"),
      authTag: Buffer.from(state.authTag, "base64url") }));
    if (!body || typeof body !== "object") return null;
    const value = body as Record<string, unknown>;
    if (value.scopeKey !== scopeKey || !SPEAKERS.includes(String(value.speaker))
      || typeof value.text !== "string" || !value.text || value.text.length > LINE_QUOTE_MAX_CHARS) return null;
    return { speaker: value.speaker as StoredLineQuote["speaker"], text: value.text };
  } catch { return null; }
}

/** Keep no content; the tombstone also prevents an out-of-order webhook from restoring an unsent message. */
export async function forgetStoreAiLineQuote(storeId: string, customer: string, messageId: string,
  database: Prisma.TransactionClient = prisma) {
  if (!/^\d{1,40}$/.test(messageId)) return;
  const scopeKey = identity(storeId, customer, messageId);
  await database.storeAiConversation.upsert({ where: { scopeKey },
    create: { scopeKey, storeId, state: { removed: true }, expiresAt: new Date(Date.now() + LINE_QUOTE_RETENTION_MS) },
    update: { state: { removed: true } } });
}
