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
  if (!state.batches.some(b => owns(b, id))) return false;
  state.batches = [];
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
): Promise<string[] | null> {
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
    // One unresolved group per customer, including the gap between timer expiry and pickup.
    const openedAt = last && !last.running ? last.openedAt : now;
    const closesAt = Math.min(openedAt + MAX_COLLECTION_MS, now + COLLECT_MS);
    const fragments = [...(last?.fragments ?? []), fragment].slice(-MAX_RECENT_EVENTS);
    state.batches = [{openedAt, closesAt, fragments}];
    return closesAt;
  });
  if (readyAt === null) return null;
  await delay(Math.max(0, readyAt - Date.now()));

  return update((state) => {
    const batch = state.batches.at(-1);
    if (batch?.fragments.at(-1)?.eventId !== fragment.eventId) return null;
    batch.running = true;
    // Preserve LINE order without changing the input limit. Earlier chunks are user history,
    // never additional answer jobs. Sorting a copy preserves the arrival token for ownership.
    const chunks: string[] = [];
    for (const item of [...batch.fragments].sort((a,b) => a.occurredAt - b.occurredAt)) {
      const tail = chunks.at(-1);
      if (tail && tail.length + 1 + item.text.length <= STORE_AI_TRIAL_MESSAGE_MAX)
        chunks[chunks.length-1] = tail + "\n" + item.text;
      else chunks.push(item.text);
    }
    return chunks;
  });
}
