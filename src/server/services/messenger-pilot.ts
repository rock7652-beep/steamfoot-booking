import { createHmac } from 'node:crypto';

type PilotEnv = Readonly<Record<string, string | undefined>>;
export function pilotKey(env: PilotEnv, store: string, page: string, customer: string) {
  const secret = env.MESSENGER_APP_SECRET?.trim();
  if (!secret || !store || !/^\d+$/.test(page) || !/^\d+$/.test(customer) || page === customer
      || !/^\d+$/.test(env.MESSENGER_APP_ID?.trim() ?? '')
      || env.STORE_AI_MESSENGER_STORE_IDS?.trim() !== store) return null;
  const key = createHmac('sha256', secret)
    .update(JSON.stringify(['messenger-pilot-v1', store, page, customer])).digest('hex');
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
