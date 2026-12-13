import type { PrismaClient } from '@prisma/client';
import { createHash, createHmac } from 'node:crypto';

type PilotEnv = Readonly<Record<string, string | undefined>>;
export function identity(env: PilotEnv, store: string, page: string, customer: string) {
  const secret = env.MESSENGER_APP_SECRET?.trim();
  if (!secret || !store || !/^\d+$/.test(page) || !/^\d+$/.test(customer) || page === customer
      || !/^\d+$/.test(env.MESSENGER_APP_ID?.trim() ?? '')) return null;
  return createHmac('sha256', secret)
    .update(JSON.stringify(['messenger-pilot-v1', store, page, customer])).digest('hex');
}

export function pilotKey(env: PilotEnv, store: string, page: string, customer: string) {
  if (env.STORE_AI_MESSENGER_STORE_IDS?.trim() !== store) return null;
  const key = identity(env, store, page, customer);
  return env.STORE_AI_MESSENGER_PILOT_KEY?.trim() === key ? key : null;
}

// A signed outbound event from an unknown app may also be a staff reply.
// Never use the echo body as AI input. Replays cannot extend the original deadline.
export function echoDeadline(appId: string, source: unknown, timestamp: unknown, now: number) {
  if ((typeof source === 'string' || typeof source === 'number') && String(source) === appId) return null;
  if (typeof timestamp !== 'number' || !Number.isSafeInteger(timestamp) || timestamp > now + 60000) return null;
  const until = timestamp + 86400000;
  return until > now ? new Date(until) : null;
}

// A server-provisioned, short-lived challenge can record one candidate only.
// This record is never consulted for rollout, login, membership or message delivery.
export const pilotChallenge = /^SF-PAIR-[a-f0-9]{32}$/;
export function pairingScope(store: string, page: string, code: string) {
  return createHash('sha256').update(JSON.stringify(['sf-pair-v1', store, page, code])).digest('hex');
}
export async function recordPilotCandidate(db: Pick<PrismaClient, 'storeAiConversation'>, env: PilotEnv,
  store: string, page: string, customer: string, code: string, timestamp: number | undefined) {
  const now = Date.now();
  if (!pilotChallenge.test(code) || !timestamp || !Number.isSafeInteger(timestamp)
    || timestamp < now - 300000 || timestamp > now + 60000) return false;
  const candidate = identity(env, store, page, customer);
  if (!candidate) return false;
  const result = await db.storeAiConversation.updateMany({
    where: { scopeKey: pairingScope(store, page, code), storeId: store, revision: 0,
      expiresAt: { gt: new Date(now), lte: new Date(now + 1800000) },
      state: { equals: { purpose: 'messenger-pilot-pair-v1', page } } },
    data: { revision: { increment: 1 }, state: { purpose: 'messenger-pilot-candidate-v1', page, candidate } },
  });
  return result.count === 1;
}
