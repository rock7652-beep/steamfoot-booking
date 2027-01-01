import { setTimeout as delay } from "node:timers/promises";
import type { Prisma, PrismaClient } from "@prisma/client";
import { STORE_AI_TRIAL_MESSAGE_MAX } from "./store-ai-trial";

const COLLECT_MS = 1_100;
const MAX_COLLECTION_MS = 4_000;
const ABANDONED_BATCH_MS = 4_000;
const STATE_TTL_MS = 30 * 60_000;
const MAX_RECENT_EVENTS = 40;

type Fragment = { eventId: string; text: string; occurredAt: number };
type Batch = { running?: boolean; openedAt: number; closesAt: number; fragments: Fragment[] };
type BatchState = { seen: string[]; batches: Batch[] };

// The same per-conversation lock orders arrivals, the first write and LINE dispatch.
// Neither a model call nor an external network wait holds a connection.
async function locked(tx: Prisma.TransactionClient, key: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  const row = await tx.storeAiConversation.findUnique({where:{scopeKey:key}});
  return row && row.expiresAt.getTime() > Date.now() ? row.state as BatchState : null;
}

const owns = (batch: Batch, id: string) => batch.running && batch.fragments.at(-1)?.eventId === id;

/** Consume once before the first side effect. A later message must never inherit an executed request. */
export async function claimLineText(tx: Prisma.TransactionClient, scopeKey: string, id: string) {
  const state = await locked(tx, scopeKey);
  if (!state) return false;
  const index = state.batches.findIndex(b => owns(b, id));
  if (index < 0) return false;
  state.batches.splice(index, 1);
  await tx.storeAiConversation.update({where:{scopeKey}, data:{state}});
  return true;
}

export async function currentLineText(db: PrismaClient, scopeKey: string, id: string) {
  const row = await db.storeAiConversation.findUnique({where:{scopeKey}});
  return !!row && row.expiresAt.getTime() > Date.now() && (row.state as BatchState).batches.some(b => owns(b,id));
}

/** Keep the ordered question replaceable while a read-only answer is in flight. Never persist reply tokens. */
export async function collectStoreAiLineText(
  database: PrismaClient, storeId: string, scopeKey: string, fragment: Fragment,
): Promise<string | null> {
  const update = <T>(run: (state: BatchState, now: number) => T) => database.$transaction(async (tx) => {
    const state = await locked(tx,scopeKey) ?? { seen: [], batches: [] };
    const now = Date.now();
    state.batches = state.batches.filter(b => b.closesAt + (b.running ? 30_000 : ABANDONED_BATCH_MS) > now);
    const value = run(state, now);
    if (value === null) return null;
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
    if (last && (last.running || last.closesAt > now) && size + fragment.text.length <= STORE_AI_TRIAL_MESSAGE_MAX) {
      if (last.running) {
        // The previous answer is now obsolete. The new token owns all unanswered fragments.
        delete last.running;
        last.openedAt = now;
      }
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
    const batch = state.batches[index];
    batch.running = true;
    return [...batch.fragments].sort((left, right) => left.occurredAt - right.occurredAt).map((item) => item.text).join("\n");
  });
}
