import { setTimeout as delay } from "node:timers/promises";
import type { PrismaClient } from "@prisma/client";
import { STORE_AI_TRIAL_MESSAGE_MAX } from "./store-ai-trial";

const COLLECT_MS = 2_000;
const MAX_COLLECTION_MS = 4_000;
const ABANDONED_BATCH_MS = 4_000;
const STATE_TTL_MS = 30 * 60_000;
const MAX_RECENT_EVENTS = 40;

type Fragment = { eventId: string; text: string; occurredAt: number };
type Batch = { openedAt: number; closesAt: number; fragments: Fragment[] };
type BatchState = { seen: string[]; batches: Batch[] };

/**
 * Only plain messages already routed to the store AI enter this buffer. The latest arrival in each
 * batch owns the reply token. No tokens are stored, and text is removed when a batch is taken.
 * Use a separate key in the existing short-lived conversation table so a model result cannot
 * overwrite the buffer while it saves conversation history.
 */
export async function collectStoreAiLineText(
  database: PrismaClient, storeId: string, scopeKey: string, fragment: Fragment,
): Promise<string | null> {
  const update = <T>(run: (state: BatchState, now: number) => T) => database.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${scopeKey}))`;
    const row = await tx.storeAiConversation.findUnique({ where: { scopeKey } });
    const now = Date.now();
    const state: BatchState = row && row.expiresAt.getTime() > now
      ? row.state as BatchState : { seen: [], batches: [] };
    // A request stopped before the batch was taken must not carry its old text into a new turn.
    state.batches = state.batches.filter((batch) => batch.closesAt + ABANDONED_BATCH_MS > now);
    const value = run(state, now);
    const expiresAt = new Date(now + STATE_TTL_MS);
    await tx.storeAiConversation.upsert({ where: { scopeKey },
      create: { scopeKey, storeId, state, expiresAt }, update: { state, expiresAt } });
    return value;
  });

  const readyAt = await update((state, now) => {
    if (state.seen.includes(fragment.eventId)) return null;
    state.seen = [...state.seen, fragment.eventId].slice(-MAX_RECENT_EVENTS);
    const last = state.batches.at(-1);
    const size = last?.fragments.reduce((length, item) => length + item.text.length + 1, 0) ?? 0;
    if (last && last.closesAt > now && size + fragment.text.length <= STORE_AI_TRIAL_MESSAGE_MAX) {
      last.fragments.push(fragment);
      last.closesAt = Math.min(last.openedAt + MAX_COLLECTION_MS, now + COLLECT_MS);
      return last.closesAt;
    }
    const closesAt = now + COLLECT_MS;
    state.batches.push({ openedAt: now, closesAt, fragments: [fragment] });
    return closesAt;
  });
  if (readyAt === null) return null;
  await delay(Math.max(0, readyAt - Date.now()));

  return update((state) => {
    const index = state.batches.findIndex((batch) => batch.fragments.at(-1)?.eventId === fragment.eventId);
    if (index === -1) return null;
    const [batch] = state.batches.splice(index, 1);
    return batch.fragments.sort((left, right) => left.occurredAt - right.occurredAt).map((item) => item.text).join("\n");
  });
}
