import { afterEach, expect, it, vi } from 'vitest';
import { FEATURES } from '@/lib/feature-flags';
import type { ChannelConnection } from '@/lib/store-channel-credentials';
import { messengerEntitled, requestedPublicAI } from '@/server/services/messenger-public';

afterEach(() => { vi.unstubAllEnvs(); });

it('requires both releases, matching store and page, verification and explicit consent', () => {
  const row = { storeId: 'a', accountId: '111', verifiedAt: new Date(), enabled: true, credential: { aiEnabled: true } } as ChannelConnection;
  vi.stubEnv('MESSENGER_ONBOARDING_RELEASE', 'review');
  vi.stubEnv('MESSENGER_AI_RELEASE', 'public');
  expect(requestedPublicAI(row, 'a', '111')).toBe(false);
  vi.stubEnv('MESSENGER_ONBOARDING_RELEASE', 'public');
  expect(requestedPublicAI(row, 'a', '111')).toBe(true);
  const legacy = { ...row, credential: { ...row.credential } };
  Reflect.deleteProperty(legacy.credential, 'aiEnabled');
  expect(requestedPublicAI(legacy, 'a', '111')).toBe(false);
  expect(requestedPublicAI(row, 'b', '111')).toBe(false);
  expect(requestedPublicAI(row, 'a', '222')).toBe(false);
  for (const change of [{ enabled: false }, { verifiedAt: null }, ...[{ revoked: true }, { pending: true }, { aiEnabled: false }].map(fields => ({ credential: { ...row.credential, ...fields } }))]) {
    expect(requestedPublicAI({ ...row, ...change }, 'a', '111')).toBe(false);
  }
  vi.stubEnv('MESSENGER_AI_RELEASE', '');
  expect(requestedPublicAI(row, 'a', '111')).toBe(false);
});

it('checks both HQ grants for the current store and denies locked, hidden and expired access', async () => {
  const findMany = vi.fn();
  const db = { storeFeatureEntitlement: { findMany } } as unknown as Parameters<typeof messengerEntitled>[0];
  const base = { featureKey: FEATURES.AI_BUTLER, status: 'ENABLED', startsAt: null, expiresAt: null };
  const grant = { ...base, featureKey: FEATURES.MESSENGER_AI };
  findMany.mockResolvedValue([base, grant]);
  expect(await messengerEntitled(db, 'a')).toBe(true);
  expect(findMany.mock.calls[0][0].where.storeId).toBe('a');
  for (const rows of [[base], [grant], ...[{ status: 'HIDDEN' }, { status: 'LOCKED' }, { expiresAt: new Date(0) }].map(change => [base, { ...grant, ...change }])]) {
    findMany.mockResolvedValue(rows);
    expect(await messengerEntitled(db, 'a')).toBe(false);
  }
});
