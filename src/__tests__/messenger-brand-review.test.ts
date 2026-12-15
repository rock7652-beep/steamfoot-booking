import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BRAND_REVIEW_PAGE as page, reviewEventAllowed } from '@/lib/messenger-brand-review';
import { POST } from '@/app/api/messenger/webhook/route';
import { sendMessengerMessages, sendMessengerUtilityTemplate } from '@/lib/messenger';

const spies = vi.hoisted(() => ({
  resolve: vi.fn(), capture: vi.fn(), runtime: vi.fn(), test: vi.fn(), network: vi.fn(),
}));
vi.mock('@/lib/messenger-config', () => ({
  getMessengerAppSecret: () => 'fixture', getMessengerVerifyToken: vi.fn(),
  resolveMessengerStoreByPageId: spies.resolve,
}));
vi.mock('@/lib/runtime-env', () => ({ isPreviewExternalIntegrationBlocked: () => false }));
vi.mock('@/lib/messenger-delivery-authorization', () => ({ canDeliverMessengerPage: async () => true }));
vi.mock('@/server/services/messenger-inquiry', () => ({ captureMessengerInquiry: spies.capture }));
vi.mock('@/server/services/store-channel-onboarding', () => ({
  handleMessengerConnectionTest: spies.test, readChannelConnection: vi.fn(),
}));
vi.mock('@/server/services/messenger-legacy-migration', () => ({ handleLegacyMessengerTest: vi.fn() }));
vi.mock('@/server/services/digital-butler-runtime', () => ({
  DigitalButlerRuntime: class { handleText = spies.runtime; },
}));
vi.mock('@/server/services/trial-booking-chat-link', () => ({ createTrialBookingChatLink: vi.fn() }));

const event = (id: string) => ({
  sender: { id }, recipient: { id: page }, timestamp: Date.now(), message: { mid: id, text: 'hours' },
});
const store = { id: 'demo', connection: { storeId: 'demo', accountId: page, credential: {}, enabled: true } };
async function receive(...messaging: unknown[]) {
  const body = JSON.stringify({ object: 'page', entry: [{ id: page, messaging }] });
  const sig = createHmac('sha256','fixture').update(body).digest('hex');
  const response = await POST(new Request('https://example.org', { method: 'POST', body,
    headers: { 'x-hub-signature-256': 'sha256=' + sig } }));
  expect(response.status).toBe(200);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', spies.network);
  spies.resolve.mockResolvedValue(store);
  spies.runtime.mockResolvedValue({ handled: false });
  for (const [name, value] of Object.entries({
    MESSENGER_ONBOARDING_RELEASE: 'review', MESSENGER_ONBOARDING_REVIEW_STORE_IDS: 'demo',
    MESSENGER_ONBOARDING_REVIEW_USER_IDS: 'reviewer', MESSENGER_BRAND_REVIEW_PSID: '222',
    MESSENGER_BRAND_REVIEW_START_UTC: new Date(Date.now()-60000).toISOString(),
    MESSENGER_BRAND_REVIEW_END_UTC: new Date(Date.now()+60000).toISOString(),
  })) vi.stubEnv(name, value);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('drops ordinary messages, referrals, pairing, postbacks and echoes before lookup', async () => {
  await receive(event('333'), { ...event('333'), referral: { ad_id: '123' } },
    { ...event('333'), message: { mid: 'p', text: 'SF-PAIR-' + 'a'.repeat(32) } },
    { ...event('333'), postback: { mid: 'p', payload: 'BOOK' } },
    { ...event(page), recipient: { id: '333' }, message: { mid: 'e', is_echo: true } },
    { ...event('222'), recipient: { id: 'other' } }, { ...event('222'), timestamp: 1 });
  for (const spy of Object.values(spies)) expect(spy).not.toHaveBeenCalled();
});
it('only handles the tester in a mixed signed batch', async () => {
  await receive(event('333'), event('222'), event('444'));
  expect(spies.capture).toHaveBeenCalledTimes(1);
  expect(spies.test).toHaveBeenCalledTimes(1);
  expect(spies.runtime).toHaveBeenCalledTimes(1);
  expect(spies.runtime).toHaveBeenCalledWith(expect.objectContaining({ senderId: '222' }));
  expect(reviewEventAllowed({ ...event(page), recipient: { id: '222' }, message: { is_echo: true } })).toBe(true);
});
it('rejects other stores, legacy routes and revoked credentials', async () => {
  for (const row of [{ id: 'demo' }, { ...store, id: 'other' },
    { ...store, connection: { ...store.connection, credential: { revoked: true } } }]) {
    spies.resolve.mockResolvedValueOnce(row);
    await receive(event('222'));
  }
  expect(spies.capture).not.toHaveBeenCalled();
  expect(spies.test).not.toHaveBeenCalled();
  expect(spies.runtime).not.toHaveBeenCalled();
});
it.each([
  ['MESSENGER_ONBOARDING_RELEASE','public'], ['MESSENGER_ONBOARDING_RELEASE','off'],
  ['MESSENGER_BRAND_REVIEW_PSID',''], ['MESSENGER_ONBOARDING_REVIEW_STORE_IDS','demo,b'],
  ['MESSENGER_BRAND_REVIEW_END_UTC','2000-01-01T00:00:00Z'],
  ['MESSENGER_BRAND_REVIEW_END_UTC','2099-01-01T00:00:00Z'],
])('fails closed when %s is %s', async (name,value) => {
  vi.stubEnv(name,value);
  await receive(event('222'));
  expect(spies.resolve).not.toHaveBeenCalled();
});
it('rechecks recipients and expiration at send time and blocks utility templates', async () => {
  const base = { pageId: page, pageAccessToken: 'fixture', recipientId: '222' };
  const send = (recipientId: string) => sendMessengerMessages({ ...base, recipientId, messages: [{ text: 'test' }] });
  expect((await send('333')).success).toBe(false);
  expect((await sendMessengerUtilityTemplate({ ...base, template: { name: 'sample', language: 'en_US', parameters: [] } })).success).toBe(false);
  vi.stubEnv('MESSENGER_BRAND_REVIEW_END_UTC', '');
  expect((await send('222')).success).toBe(false);
  expect(spies.network).not.toHaveBeenCalled();
});
