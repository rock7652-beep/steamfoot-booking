import "server-only";
import { prisma } from "@/lib/db";
import type { AiDialogueTool } from "./brand-ai-provider";
import type { StoreAiCustomer, StoreAiSession } from "./store-ai-customer-tools";
import { scrubImageDescription } from "./store-ai-customer-image";

/**
 * AI Native Framework D: long-term memory (docs/ai-native-next-phase-plan.md §D). A LINE-linked member's stable
 * preferences, kept per store only after the member agrees in a later message (server-held consent, like smart
 * confirmation), readable, correctable and removable by the member, shown and removable in the back office, and
 * removed after 180 days unused, when the member unlinks LINE, or with the member. Bookings, entitlements and any
 * live fact are always looked up, never remembered.
 */
// Usual time and party size are read from the store's own booking records instead (M2, 2026-12-06:
// store-ai-customer-habits.ts); only what the records cannot tell is kept here, with the member's consent.
export const STORE_AI_MEMORY_KEYS = ["preferred_name", "communication"] as const;
export type StoreAiMemoryKey = (typeof STORE_AI_MEMORY_KEYS)[number];
export const STORE_AI_MEMORY_LABELS: Record<StoreAiMemoryKey, string> = {
  preferred_name: "稱呼", communication: "溝通方式",
};
export const STORE_AI_MEMORY_RETENTION_DAYS = 180;
export const STORE_AI_MEMORY_SOURCE_ID = "customer-memory";
/** The memory tools' results echo what the customer said: evidence for memory claims, never an approved fact. */
export const STORE_AI_MEMORY_TOOL_SOURCE_ID = "tool-customer-memory";
const CONTEXT_ITEMS = 5;
// Within the approved 5 items / 500 bytes; 400 keeps the 12,000 bytes the worst-case turn leaves for tool results.
const CONTEXT_BYTES = 400;
// 20 characters keeps every key within the 400 bytes a turn carries, so nothing remembered is left out (Codex P2).
const VALUE_MAX = 20;
const CONSENT_TTL_MS = 30 * 60_000;
const DAY_MS = 86_400_000;

export type StoreAiMemory = { key: StoreAiMemoryKey; value: string; sourceTurnAt: Date; lastUsedAt: Date; expiresAt: Date };
const isKey = (key: unknown): key is StoreAiMemoryKey => STORE_AI_MEMORY_KEYS.includes(key as StoreAiMemoryKey);
const expiry = (now: number) => new Date(now + STORE_AI_MEMORY_RETENTION_DAYS * DAY_MS);

/** A value worth keeping: short, one line, and nothing the personal-data scrub would remove (contacts, IDs, numbers). */
export function memoryValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  if (!text || text.length > VALUE_MAX || scrubImageDescription(text) !== text) return null;
  return text;
}

/** The member's remembered preferences in this store (expired ones are never read). */
export async function listStoreAiMemories(storeId: string, customerId: string, database = prisma, now = Date.now()): Promise<StoreAiMemory[]> {
  const rows = await database.storeAiCustomerMemory.findMany({
    where: { storeId, customerId, status: "ACTIVE", expiresAt: { gt: new Date(now) } },
    orderBy: [{ lastUsedAt: "desc" }, { key: "asc" }],
    select: { key: true, value: true, sourceTurnAt: true, lastUsedAt: true, expiresAt: true },
  });
  return rows.filter((row) => isKey(row.key) && row.value).map((row) => ({ ...row, key: row.key as StoreAiMemoryKey, value: row.value! }));
}

/** Keys the member said not to remember (no values kept), so they are not offered again in later conversations. */
export async function listStoreAiDeclinedKeys(storeId: string, customerId: string, database = prisma, now = Date.now()): Promise<StoreAiMemoryKey[]> {
  const rows = await database.storeAiCustomerMemory.findMany({
    where: { storeId, customerId, status: "DECLINED", expiresAt: { gt: new Date(now) } }, select: { key: true } });
  return rows.map((row) => row.key).filter(isKey);
}

/** What this turn may use: at most 5 items and 400 bytes, shown to the AI as data the member agreed to. */
export function storeAiMemorySource(memories: StoreAiMemory[], declined: StoreAiMemoryKey[] = []) {
  const lines: string[] = [];
  let bytes = 0;
  for (const memory of memories.slice(0, CONTEXT_ITEMS)) {
    const line = `${STORE_AI_MEMORY_LABELS[memory.key]}：${memory.value}`;
    const size = Buffer.byteLength(line, "utf8") + 1;
    if (bytes + size > CONTEXT_BYTES) break;
    lines.push(line);
    bytes += size;
  }
  // Kept short: every byte here is taken from the room left for tool results (AI Core Framework capacity rule).
  return { id: STORE_AI_MEMORY_SOURCE_ID, title: "顧客同意記住的偏好",
    text: `${lines.length ? lines.join("\n") : "（目前沒有）"}\n僅供參考，預約與堂數以查詢為準。`
      + (declined.length ? `\n顧客不希望記住（勿再詢問）：${declined.map((key) => STORE_AI_MEMORY_LABELS[key]).join("、")}` : "") };
}

/** Used this turn: the 180-day clock restarts (at most once a day per member, so a turn rarely writes). */
export async function touchStoreAiMemories(storeId: string, customerId: string, database = prisma, now = Date.now()) {
  await database.storeAiCustomerMemory.updateMany({
    where: { storeId, customerId, status: "ACTIVE", expiresAt: { gt: new Date(now) }, lastUsedAt: { lt: new Date(now - DAY_MS) } },
    data: { lastUsedAt: new Date(now), expiresAt: expiry(now) },
  });
}

async function write(storeId: string, customerId: string, key: StoreAiMemoryKey, value: string | null, sourceTurnAt: Date,
  database: typeof prisma, now: number) {
  const data = { status: value === null ? "DECLINED" : "ACTIVE", value, sourceTurnAt, lastUsedAt: new Date(now), expiresAt: expiry(now) };
  await database.storeAiCustomerMemory.upsert({
    where: { storeId_customerId_key: { storeId, customerId, key } },
    create: { storeId, customerId, key, ...data },
    update: { ...data, revision: { increment: 1 } },
  });
}

/** Removes one remembered item, or all of them (including earlier refusals) when no key is given. */
export async function forgetStoreAiMemories(storeId: string, customerId: string, key?: StoreAiMemoryKey, database = prisma) {
  return (await database.storeAiCustomerMemory.deleteMany({ where: { storeId, customerId, ...(key ? { key } : {}) } })).count;
}

/** 180 days unused (and refusals after the same period): removed by the existing AI memory sweep. */
export async function purgeExpiredStoreAiMemories(database = prisma, now = Date.now()) {
  return (await database.storeAiCustomerMemory.deleteMany({ where: { expiresAt: { lte: new Date(now) } } })).count;
}

/**
 * The member's memory tools. Saving needs the member's agreement in a later message than the proposal (held on the
 * server, never trusted from the model); correcting an item the member already agreed to keep, and forgetting, run
 * at once. Scope (store, member) is always the server-verified customer.
 */
export function storeAiMemoryTools(input: { storeId: string; customer: StoreAiCustomer; session: StoreAiSession;
  /** The AI's reply the member is answering now (the previous assistant turn), as the member saw it. */
  previousReply?: string;
  database?: typeof prisma; now?: () => number }): AiDialogueTool[] {
  const { storeId, customer, session, previousReply = "", database = prisma, now = Date.now } = input;
  const compact = (text: string) => text.replace(/[\s「」『』"']/g, "");
  /** The previous reply asked the member whether to remember exactly this content (a proposal in words). */
  // A proposal in words: one sentence that asks (？／嗎) whether to remember (記住／記下) this exact content, and does
  // not say it will not be remembered (Codex P2: 「不會記住「4 位」。要幫您查空位嗎？」 is not a proposal).
  const sentences = previousReply.split(/(?<=[。！!？?\n])/);
  const proposes = (sentence: string) => /記住|記下/.test(sentence) && /[？?]|嗎/.test(sentence) && !/不會|不要|不用|不再|不記|無法|不能/.test(sentence);
  const askedToRemember = sentences.some(proposes);
  const shownInPreviousReply = (value: string) => sentences.some((sentence) => proposes(sentence) && compact(sentence).includes(compact(value)));
  const customerId = customer.customerId;
  const keyParam = { type: "string", enum: [...STORE_AI_MEMORY_KEYS],
    description: "稱呼／溝通方式（常約時段與人數由預約紀錄得知，不需記住）" };
  return [{
    name: "remember_preference",
    description: "記住會員的一項穩定偏好（不記健康、付款、證件、他人資料）。提議時先以 customerAgreed=false 呼叫再詢問；顧客下一則同意才以相同內容 customerAgreed=true 呼叫，"
      + "拒絕時 declined=true。更正已記住的項目直接以新內容 customerAgreed=true 呼叫。",
    parameters: { type: "object", additionalProperties: false, required: ["key", "value", "customerAgreed", "declined"], properties: {
      key: keyParam,
      value: { type: "string", description: `${VALUE_MAX} 字內，如「叫我小美」「訊息簡短就好」` },
      customerAgreed: { type: "boolean" },
      declined: { type: "boolean" },
    } },
    sourceId: STORE_AI_MEMORY_TOOL_SOURCE_ID,
    run: async (args) => {
      const { key, value: raw, customerAgreed, declined } = (args ?? {}) as Record<string, unknown>;
      if (!isKey(key)) return { text: JSON.stringify({ saved: false, error: "UNSUPPORTED_KEY" }) };
      const value = memoryValue(raw);
      const at = now();
      const existing = await database.storeAiCustomerMemory.findUnique({
        where: { storeId_customerId_key: { storeId, customerId, key } }, select: { status: true, value: true, expiresAt: true } });
      const live = existing && existing.expiresAt.getTime() > at ? existing : null;
      const pending = session.pendingMemory;
      // Consent is the member's very next message after the proposal: one registered by this tool in the previous
      // turn, or the previous reply itself showing the member this exact content to remember.
      const registered = !!pending && pending.key === key && pending.turn === session.turn - 1 && at - pending.at <= CONSENT_TTL_MS;
      const shown = !!value && shownInPreviousReply(value);
      if (declined === true) {
        if (!registered && !askedToRemember)
          return { text: JSON.stringify({ saved: false, error: "NOTHING_PROPOSED" }) };
        await write(storeId, customerId, key, null, new Date(registered ? pending!.at : at), database, at);
        session.pendingMemory = undefined;
        return { text: JSON.stringify({ saved: false, declined: true, key, note: "已記錄顧客不希望記住此項，之後不再詢問" }) };
      }
      if (!value) return { text: JSON.stringify({ saved: false, error: "INVALID_VALUE", reason: `內容需為 ${VALUE_MAX} 字內的一般偏好，不能含聯絡方式、號碼或證件資料` }) };
      // A refused item is not offered again; only the member asking for it themselves reopens it (with the same consent).
      if (live?.status === "DECLINED" && customerAgreed !== true)
        return { text: JSON.stringify({ saved: false, error: "DECLINED_BEFORE", reason: "顧客先前已表示不要記住此項，不再詢問" }) };
      // Correction of an item the member already agreed to keep.
      const correcting = live?.status === "ACTIVE";
      // After a refusal only the member's own request reopens the item: a proposal in words does not (Codex P2).
      const consented = (registered && pending!.value === value) || (shown && live?.status !== "DECLINED");
      if (customerAgreed === true && (correcting || consented)) {
        if (correcting && live!.value === value) return { text: JSON.stringify({ saved: true, alreadySaved: true, key, value }) };
        await write(storeId, customerId, key, value, new Date(registered && !correcting ? pending!.at : at), database, at);
        session.pendingMemory = undefined;
        return { text: JSON.stringify({ saved: true, ...(correcting ? { corrected: true } : {}), key, label: STORE_AI_MEMORY_LABELS[key], value,
          keptDays: STORE_AI_MEMORY_RETENTION_DAYS }) };
      }
      session.pendingMemory = { key, value, turn: session.turn, at };
      return { text: JSON.stringify({ saved: false, needsCustomerConsent: true, key, label: STORE_AI_MEMORY_LABELS[key], value,
        reason: `尚未記住。請詢問顧客是否同意本店記住這項偏好（保存 ${STORE_AI_MEMORY_RETENTION_DAYS} 天，可隨時查閱、更正或刪除），顧客同意後才會記住` }) };
    },
  }, {
    name: "forget_memory",
    description: "僅在顧客要求刪除已記住的偏好時使用（拒絕提議改用 declined）。指定 key，或 all=true 全部刪除。",
    parameters: { type: "object", additionalProperties: false, required: ["key", "all"], properties: {
      // The keys are described once, on remember_preference.
      key: { type: ["string", "null"], enum: [...STORE_AI_MEMORY_KEYS, null] },
      all: { type: "boolean" },
    } },
    sourceId: STORE_AI_MEMORY_TOOL_SOURCE_ID,
    run: async (args) => {
      const { key, all } = (args ?? {}) as Record<string, unknown>;
      if (all !== true && !isKey(key)) return { text: JSON.stringify({ deleted: false, error: "UNSUPPORTED_KEY" }) };
      const count = await forgetStoreAiMemories(storeId, customerId, all === true ? undefined : key as StoreAiMemoryKey, database);
      if (session.pendingMemory && (all === true || session.pendingMemory.key === key)) session.pendingMemory = undefined;
      return { text: JSON.stringify({ deleted: true, all: all === true, ...(all === true ? {} : { key }), removed: count }) };
    },
  }];
}
