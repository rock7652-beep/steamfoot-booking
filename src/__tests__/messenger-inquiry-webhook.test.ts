import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/messenger/webhook/route';

const mocks = vi.hoisted(() => ({
  write: vi.fn(), handle: vi.fn(), resolve: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ prisma: { messengerInquiryEvent: { createMany: mocks.write } } }));
vi.mock('@/lib/messenger-config', () => ({
  getMessengerAppSecret: () => 'test-secret', resolveMessengerStoreByPageId: mocks.resolve,
}));
vi.mock('@/lib/runtime-env', () => ({ isPreviewExternalIntegrationBlocked: () => true }));
vi.mock('@/lib/messenger-delivery-authorization', () => ({ canDeliverMessengerPage: () => false }));
vi.mock('@/lib/booking-links', () => ({ ZHUBEI_EXPERIENCE_BOOKING_URL: 'https://example.invalid' }));
vi.mock('@/server/services/digital-butler-runtime', () => ({
  DigitalButlerRuntime: class { handleText = mocks.handle; },
}));
vi.mock('@/server/services/store-channel-onboarding', () => ({ handleMessengerConnectionTest: () => false }));
vi.mock('@/server/services/messenger-legacy-migration', () => ({ handleLegacyMessengerTest: () => false }));
vi.mock('@/server/services/trial-booking-chat-link', () => ({}));
vi.mock('@/server/services/messenger-pilot', () => ({ pilotChallenge: /^SF-PAIR-/, pilotKey: () => null }));

const base = { sender: { id: '123' }, recipient: { id: '456' }, timestamp: 1700000000000 };
const message = { ...base, message: { mid: 'abc', text: 'hello' } };
const click = { ...base, referral: { source: 'ADS', ad_id: '123456' } };
const store = { id: 'a', slug: 'test', connection: { enabled: true } };
async function send(messaging: unknown[], secret = 'test-secret') {
  const body = JSON.stringify({ object: 'page', entry: [{ id: '456', messaging }] });
  return POST(new Request('https://example.invalid/api/messenger/webhook', {
    method: 'POST', body,
    headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(body).digest('hex') },
  }));
}
beforeEach(() => {
  vi.stubEnv('MESSENGER_APP_SECRET', 'test-secret');
  mocks.resolve.mockResolvedValue(store);
  mocks.handle.mockResolvedValue({ handled: false });
});
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); vi.restoreAllMocks(); });

it('does not record invalid signatures or disabled connections', async () => {
  expect((await send([message], 'bad')).status).toBe(401);
  mocks.resolve.mockResolvedValueOnce({ ...store, connection: { enabled: false } });
  await send([click, message]);
  expect(mocks.write).not.toHaveBeenCalled();
});
it('records standalone referrals without invoking replies and captures inquiries outside AI pilot', async () => {
  expect((await send([click, message])).status).toBe(200);
  expect(mocks.write).toHaveBeenCalledTimes(2);
  expect(mocks.write.mock.calls[0][0].data[0]).toMatchObject({ kind: 'REFERRAL', adId: '123456' });
  expect(mocks.write.mock.calls[1][0].data[0].kind).toBe('INQUIRY');
  expect(mocks.handle).toHaveBeenCalledTimes(1);
});
it('keeps reply processing independent of a failed analytics write', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  mocks.write.mockRejectedValueOnce(new Error('sensitive details'));
  expect((await send([message])).status).toBe(200);
  expect(mocks.handle).toHaveBeenCalledOnce();
  expect(warn).toHaveBeenCalledWith('[Messenger] Inquiry recording failed', { storeId: 'a' });
});
