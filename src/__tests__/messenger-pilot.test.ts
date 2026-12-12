import { createHmac } from 'node:crypto';
import { expect, it } from 'vitest';
import { pilotKey, echoDeadline } from '@/server/services/messenger-pilot';

const key = createHmac('sha256', 'synthetic').update(JSON.stringify(['messenger-pilot-v1', 'warm', '11', '22'])).digest('hex');
const env = { MESSENGER_APP_ID: '33', MESSENGER_APP_SECRET: 'synthetic',
  STORE_AI_MESSENGER_STORE_IDS: 'warm', STORE_AI_MESSENGER_PILOT_KEY: key };

it('requires the exact store, Page and pilot customer', () => {
  expect(pilotKey(env, 'warm', '11', '22')).toBe(key);
  expect(pilotKey(env, 'other', '11', '22')).toBeNull();
  expect(pilotKey(env, 'warm', '12', '22')).toBeNull();
  expect(pilotKey(env, 'warm', '11', '23')).toBeNull();
  expect(pilotKey({ ...env, STORE_AI_MESSENGER_PILOT_KEY: '' }, 'warm', '11', '22')).toBeNull();
});
it('ignores our own application and expired or future events', () => {
  const now = Date.now();
  for (const id of [33, '33']) expect(echoDeadline('33', id, now, now)).toBeNull();
  expect(echoDeadline('33', undefined, now - 86400000, now)).toBeNull();
  expect(echoDeadline('33', undefined, now + 70000, now)).toBeNull();
});
it('uses a stable deadline for staff or unclassified replies', () => {
  const now = Date.now();
  for (const id of [undefined, 44]) {
    expect(echoDeadline('33', id, now, now + 1000)?.getTime()).toBe(now + 86400000);
  }
});
