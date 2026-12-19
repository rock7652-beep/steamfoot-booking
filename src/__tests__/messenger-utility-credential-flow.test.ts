import { beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ resolve: vi.fn(), send: vi.fn(), link: vi.fn(), log: vi.fn(), claim: vi.fn(), update: vi.fn(), enabled: true }));
vi.mock('@/lib/db', () => ({ prisma: { trialBookingLink: { findUnique: state.link }, messageLog: { create: state.log }, digitalButlerExecutionLog: { create: state.claim, update: state.update } } }));
vi.mock('@/lib/digital-butler-crypto', () => ({ decryptDigitalButlerValue: () => 'synthetic-recipient' }));
vi.mock('@/lib/messenger-config', () => ({ messengerUtilityRemindersEnabled: () => state.enabled, getMessengerUtilityTemplateConfig: () => ({ name: 'approved-template', language: 'zh_TW', parameterOrder: ['shopName', 'bookingDate', 'bookingTime', 'people', 'bookingLink'] }) }));
vi.mock('@/lib/messenger-outbound-page', () => ({ resolveMessengerOutboundPage: state.resolve }));
vi.mock('@/lib/messenger', () => ({ sendMessengerUtilityTemplate: state.send }));
import { sendMessengerUtilityReminder, sendMessengerUtilityTestReminder, previewMessengerUtilityTestReminder } from '@/server/services/messenger-utility-reminder';
const input = { ruleId: 'rule-a', templateId: null, booking: { id: 'booking-a', storeId: 'a', customerId: 'customer-a', bookingDate: new Date('2030-01-01T00:00:00Z'), slotTime: '10:00', people: 1 }, triggerAt: new Date('2029-12-31T10:00:00Z'), store: { slug: 'alpha', shopName: '合成門市' }, bookingLink: 'https://example.invalid/booking' };
beforeEach(() => {
  vi.clearAllMocks(); state.enabled = true;
  state.resolve.mockResolvedValue({ ready: true, pageId: 'page-a', accessToken: 'managed-token', authorization: { storeId: 'a', revision: 'managed-r1' } });
  state.link.mockResolvedValue({ storeId: 'a', channel: 'MESSENGER', identityCiphertext: Buffer.from('fixture'), identityIv: Buffer.alloc(12), identityAuthTag: Buffer.alloc(16), identityKeyVersion: 'v1' });
  state.send.mockResolvedValue({ success: true }); state.claim.mockResolvedValue({ id: 'claim-a' }); state.log.mockResolvedValue({}); state.update.mockResolvedValue({});
});
it.each(['manual', 'scheduled'])('passes the store credential and revision through the %s reminder path', async mode => {
  const result = mode === 'manual' ? await sendMessengerUtilityTestReminder(input) : await sendMessengerUtilityReminder(input);
  expect(result).toEqual({ code: 'SENT', quotaConsumed: true });
  expect(state.resolve).toHaveBeenCalledWith('a', 'alpha');
  expect(state.send).toHaveBeenCalledWith(expect.objectContaining({ pageId: 'page-a', pageAccessToken: 'managed-token', authorization: { storeId: 'a', revision: 'managed-r1' }, recipientId: 'synthetic-recipient' }));
  expect(state.claim).toHaveBeenCalledTimes(mode === 'manual' ? 0 : 1);
});
it('keeps the automatic reminder switch off and does not resolve credentials or claim a delivery', async () => {
  state.enabled = false;
  expect(await sendMessengerUtilityReminder(input)).toEqual({ code: 'SKIPPED_DISABLED', quotaConsumed: false });
  expect(state.resolve).not.toHaveBeenCalled(); expect(state.send).not.toHaveBeenCalled(); expect(state.claim).not.toHaveBeenCalled();
});
it.each(['manual', 'scheduled'])('does not send or consume a claim for an inactive managed credential in %s mode', async mode => {
  state.resolve.mockResolvedValue({ ready: false, code: 'FAILED_AUTHORIZATION_INACTIVE' });
  const result = mode === 'manual' ? await sendMessengerUtilityTestReminder(input) : await sendMessengerUtilityReminder(input);
  expect(result).toEqual({ code: 'FAILED_AUTHORIZATION_INACTIVE', quotaConsumed: false });
  expect(state.send).not.toHaveBeenCalled(); expect(state.claim).not.toHaveBeenCalled();
});
it('keeps the preview safe and rejects a recipient link from another store', async () => {
  expect(await previewMessengerUtilityTestReminder(input)).toEqual({ code: 'READY' }); expect(state.send).not.toHaveBeenCalled();
  state.link.mockResolvedValue({ storeId: 'b', channel: 'MESSENGER' });
  expect(await sendMessengerUtilityTestReminder(input)).toEqual({ code: 'FAILED_IDENTITY_SCOPE', quotaConsumed: false }); expect(state.send).not.toHaveBeenCalled();
});
