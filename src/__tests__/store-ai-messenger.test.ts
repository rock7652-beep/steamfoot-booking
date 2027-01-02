import { beforeEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({
  support: vi.fn(), gate: vi.fn(), page: vi.fn(), module: vi.fn(), run: vi.fn(), reply: vi.fn(), handoff: vi.fn(), lock: vi.fn(),
  db: { storeAiConversation: { findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn(), upsert: vi.fn() },
    digitalButlerLead: { findMany: vi.fn() }, storeAiTrialLog: { update: vi.fn(), findUnique: vi.fn() }, $transaction: vi.fn() },
}));
vi.mock('@/lib/feature-gate', () => ({ hasStoreFeature: m.support }));
vi.mock('@/lib/db', () => ({ prisma: m.db }));
vi.mock('@/lib/digital-butler-crypto', () => ({ hashDigitalButlerSensitiveValue: (id: string) => `hash:${id}` }));
vi.mock('@/lib/messenger-outbound-page', () => ({ resolveMessengerOutboundPage: m.page }));
vi.mock('@/lib/messenger', () => ({ sendMessengerMessages: m.reply }));
vi.mock('@/server/services/store-ai-serving', () => ({ storeAiServingGate: m.gate, storeAiChannelDailyLimit: () => 300 }));
vi.mock('@/server/services/store-ai-module', () => ({ readStoreAiModule: m.module }));
vi.mock('@/server/services/store-ai-trial', () => ({ runStoreAiTrial: m.run, StoreAiTrialError: class extends Error {} }));
vi.mock('@/server/services/human-support-handoff', () => ({ HUMAN_SUPPORT_COMPLETION_ACTION_KEY: '__human_support_handoff__',
  lockStoreAiConversation: m.lock, openHumanSupportFromStoreAi: m.handoff }));
import { dispatchPilotFixed, prepareStoreAiMessengerTurn, storeAiMessengerScopeKey } from '@/server/services/store-ai-messenger';
import { StoreAiTrialError } from '@/server/services/store-ai-trial';
const input = () => ({ storeId: 'warm', storeSlug: 'zhubei', pageId: '123', senderId: '456', messageId: 'event-one',
  text: '現在可以詢問服務嗎？', occurredAt: new Date(), env: { STORE_AI_MESSENGER_STORE_IDS: 'warm', MESSENGER_APP_SECRET: 'test-secret' } });
const lead = (status = 'NEW') => ({ id: 'lead', status, updatedAt: new Date(), assignedStaffId: null, lastContactedAt: null });
beforeEach(() => {
  vi.resetAllMocks();
  m.support.mockResolvedValue(true);
  m.gate.mockResolvedValue({ humanHandoff: { resume: 'MANUAL', idleMinutes: 30 } });
  m.page.mockResolvedValue({ ready: true, pageId: '123', accessToken: 'test-token', authorization: 'legacy' });
  m.module.mockResolvedValue('steamfoot'); m.db.storeAiConversation.findUnique.mockResolvedValue(null);
  m.db.storeAiConversation.create.mockResolvedValue({}); m.db.storeAiConversation.updateMany.mockResolvedValue({ count: 1 });
  m.db.storeAiConversation.upsert.mockResolvedValue({}); m.db.digitalButlerLead.findMany.mockResolvedValue([]);
  m.db.storeAiTrialLog.update.mockResolvedValue({}); m.db.storeAiTrialLog.findUnique.mockResolvedValue({ diagnostics: { requester: 'safe-hash', cost: 1 } });
  m.db.$transaction.mockImplementation(async fn => fn(m.db));
  m.run.mockImplementation(async args => { args.onAnswering(); return { text: '可以，請問需要了解哪一項服務？', outcome: 'ANSWER', logId: 'log' }; });
  m.reply.mockResolvedValue({ success: true }); m.handoff.mockResolvedValue('OPENED');
});
describe('Messenger adapter uses the shared AI without LINE identities', () => {
  it('has no reads, model call or delivery by default', async () => {
    expect(await prepareStoreAiMessengerTurn({ ...input(), env: {} })).toBeNull(); expect(m.gate).not.toHaveBeenCalled();
    expect(m.run).not.toHaveBeenCalled(); expect(m.reply).not.toHaveBeenCalled();
  });
  it.each(['warm-other', 'prefixwarm', ''])('requires exact rollout store (%s)', async storeId => {
    expect(await prepareStoreAiMessengerTurn({ ...input(), storeId })).toBeNull(); expect(m.gate).not.toHaveBeenCalled();
  });
  it.each([new Date(NaN), new Date(Date.now() - 24 * 60 * 60_000 - 1), new Date(Date.now() + 120_000)])('refuses invalid/stale/future timestamps', async occurredAt => {
    expect(await prepareStoreAiMessengerTurn({ ...input(), occurredAt })).toBeNull(); expect(m.run).not.toHaveBeenCalled();
  });
  it.each([{ senderId: 'U-line-id' }, { pageId: '' }, { text: 'x'.repeat(501) }, { messageId: '' }])('refuses invalid envelope %j', async change => {
    expect(await prepareStoreAiMessengerTurn({ ...input(), ...change })).toBeNull();
  });
  it('shares store/HQ/service-hours gates, but no LINE delivery pause', async () => {
    m.gate.mockResolvedValue(null); expect(await prepareStoreAiMessengerTurn(input())).toBeNull(); expect(m.page).not.toHaveBeenCalled();
  });
  it.each([{ ready: false }, { ready: true, pageId: '999' }])('refuses a blocked/wrong Page', async page => {
    m.page.mockResolvedValue(page); expect(await prepareStoreAiMessengerTurn(input())).toBeNull(); expect(m.run).not.toHaveBeenCalled();
  });
  it('separates store, Page and PSID memory and never resolves a LINE member', async () => {
    const key = storeAiMessengerScopeKey('test-secret', 'warm', '123', '456');
    expect(key).not.toBe(storeAiMessengerScopeKey('test-secret', 'other', '123', '456'));
    expect(key).not.toBe(storeAiMessengerScopeKey('test-secret', 'warm', '999', '456'));
    expect(key).not.toBe(storeAiMessengerScopeKey('test-secret', 'warm', '123', '789'));
    const turn = await prepareStoreAiMessengerTurn(input()); expect(await turn!.answer()).toBe('REPLIED');
    expect(m.run).toHaveBeenCalledWith(expect.objectContaining({ channel: 'MSGR', module: 'steamfoot',
      customerLimit: expect.objectContaining({ key }), webhookEventId: expect.stringMatching(/^msgr-[0-9a-f]{64}$/) }));
    expect(m.run.mock.calls[0][0]).not.toHaveProperty('customer');
    expect(m.reply).toHaveBeenCalledWith(expect.objectContaining({ pageId: '123', recipientId: '456', authorization: 'legacy', authorizationReader: m.db }));
    expect(m.db.storeAiTrialLog.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      diagnostics: expect.objectContaining({ requester: 'safe-hash', cost: 1, delivered: true, verifiedCustomer: false }) }) }));
  });
  it('holds before the fixed-flow path when a human owns this Messenger conversation', async () => {
    m.db.digitalButlerLead.findMany.mockResolvedValue([lead()]); const turn = await prepareStoreAiMessengerTurn(input());
    expect(turn!.held).toBe(true); expect(await turn!.answer()).toBe('HUMAN_HANDOFF'); expect(m.run).not.toHaveBeenCalled();
    expect(m.db.digitalButlerLead.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
      conversation: { provider: 'MESSENGER', channelAccountId: '123', senderIdHash: 'hash:456' } }) }));
  });
  it('blocks delivery after a person takes over AND closes the case while the model runs', async () => {
    m.run.mockImplementation(async args => { args.onAnswering(); m.db.digitalButlerLead.findMany.mockResolvedValue([lead('WON')]);
      expect(await args.beforeOperation()).toBe(false); return { text: 'old answer', outcome: 'ANSWER', logId: 'log' }; });
    const turn = await prepareStoreAiMessengerTurn(input()); expect(await turn!.answer()).toBe('HUMAN_HANDOFF'); expect(m.reply).not.toHaveBeenCalled();
  });
  it('uses the existing provider-scoped human case and allows only its own unchanged acknowledgement', async () => {
    m.run.mockImplementation(async args => { args.onAnswering();
      m.handoff.mockImplementation(async () => { m.db.digitalButlerLead.findMany.mockResolvedValue([lead()]); return 'OPENED'; });
      const result = await args.channelTools[0].run({}); expect(JSON.parse(result.text).handedOver).toBe(true);
      return { text: '已轉給門市人員。', outcome: 'ANSWER', logId: 'log' }; });
    const turn = await prepareStoreAiMessengerTurn(input()); expect(await turn!.answer()).toBe('REPLIED');
    expect(m.handoff).toHaveBeenCalledWith(expect.objectContaining({ provider: 'MESSENGER', channelAccountId: '123', senderId: '456' }));
  });
  it.each([[['get_available_slots'], { checkedSlots: true }], [['get_my_bookings'], {}]])('records only a real slot read for the next turn: %j', async (lookups, record) => {
    m.run.mockResolvedValue({ text: 'answer', outcome: 'ANSWER', logId: 'log', lookups });
    const turn = await prepareStoreAiMessengerTurn(input()); expect(await turn!.answer()).toBe('REPLIED');
    expect(m.db.storeAiConversation.create.mock.calls[0][0].data.state.recent.at(-1)).toEqual({ speaker: 'assistant', text: 'answer', ...record });
  });
  it('does not claim a failed handoff was successful', async () => {
    m.handoff.mockResolvedValue('FAILED'); m.run.mockImplementation(async args => {
      expect(JSON.parse((await args.channelTools[0].run({})).text).handedOver).toBe(false);
      return { text: '請直接聯繫門市。', outcome: 'ANSWER', logId: 'log' }; });
    const turn = await prepareStoreAiMessengerTurn(input()); expect(await turn!.answer()).toBe('REPLIED');
  });
  it('does not re-run a duplicate turn', async () => {
    m.run.mockRejectedValue({ code: 'P2002' }); const turn = await prepareStoreAiMessengerTurn(input());
    expect(await turn!.answer()).toBe('DUPLICATE'); expect(m.reply).not.toHaveBeenCalled();
  });
  it('uses the existing cost-limit refusal without retrying the model', async () => {
    m.run.mockRejectedValue(new StoreAiTrialError('DAILY_COST_LIMIT')); const turn = await prepareStoreAiMessengerTurn(input());
    expect(await turn!.answer()).toBe('REPLIED'); expect(m.run).toHaveBeenCalledTimes(1); expect(m.reply).toHaveBeenCalledTimes(1);
  });
  it('honours WAIT and failed delivery without claiming a sent answer or saving it', async () => {
    m.run.mockResolvedValue({ text: '', outcome: 'WAIT', logId: 'log' }); let turn = await prepareStoreAiMessengerTurn(input());
    expect(await turn!.answer()).toBe('WAITED'); expect(m.reply).not.toHaveBeenCalled();
    vi.clearAllMocks(); m.run.mockResolvedValue({ text: 'answer', outcome: 'ANSWER', logId: 'log' }); m.reply.mockResolvedValue({ success: false });
    turn = await prepareStoreAiMessengerTurn(input()); expect(await turn!.answer()).toBe('REPLY_FAILED'); expect(m.db.storeAiConversation.create).not.toHaveBeenCalled();
  });
  it('keeps tx alive through authorization, then releases before waiting for the provider response', async () => {
    let inTx = false, finish!: () => void;
    m.db.$transaction.mockImplementation(async fn => { inTx = true; const out = await fn(m.db); inTx = false; finish(); return out; });
    m.reply.mockImplementation(async args => { await Promise.resolve(); expect(inTx).toBe(true); args.onDispatch();
      await new Promise<void>(resolve => { finish = resolve; }); expect(inTx).toBe(false); return { success: true }; });
    const turn = await prepareStoreAiMessengerTurn(input()); expect(await turn!.answer()).toBe('REPLIED');
  });
  it('does not turn a successful send into retry on a context conflict/save failure', async () => {
    m.db.storeAiConversation.create.mockRejectedValue({ code: 'P2002' }); const turn = await prepareStoreAiMessengerTurn(input());
    expect(await turn!.answer()).toBe('REPLIED'); expect(m.reply).toHaveBeenCalledTimes(1);
  });
  it('does not let an expired support entitlement hold the standalone AI', async () => {
    m.support.mockResolvedValue(false); m.db.digitalButlerLead.findMany.mockResolvedValue([lead()]);
    const turn = await prepareStoreAiMessengerTurn(input()); expect(turn!.held).toBe(false);
    expect(await turn!.answer()).toBe('REPLIED'); expect(m.db.digitalButlerLead.findMany).not.toHaveBeenCalled();
  });
  it('does not restart a human idle timer after the AI has resumed', async () => {
    m.gate.mockResolvedValue({ humanHandoff: { resume: 'AUTO', idleMinutes: 10 } });
    m.db.digitalButlerLead.findMany.mockResolvedValue([{ ...lead('CONTACTING'), updatedAt: new Date(Date.now() - 40 * 60_000) }]);
    const turn = await prepareStoreAiMessengerTurn(input()); expect(turn!.held).toBe(false); expect(await turn!.answer()).toBe('REPLIED');
    const stored = m.db.storeAiConversation.create.mock.calls[0][0].data;
    m.db.storeAiConversation.findUnique.mockResolvedValue({ ...stored, revision: 0 });
    expect((await prepareStoreAiMessengerTurn({ ...input(), messageId: 'next' }))!.held).toBe(false);
  });
  it('answers a free-form question during an existing guidance flow with channel-correct context', async () => {
    const turn = await prepareStoreAiMessengerTurn(input());
    expect(await turn!.answer('請選擇想了解的服務')).toBe('REPLIED');
    const sources = m.run.mock.calls[0][0].contextSources;
    expect(sources[0]).toMatchObject({ id: 'messenger-pending-question', title: '門市引導流程尚未回答的問題' });
    expect(sources[0].text).toContain('門市 Messenger 引導流程');
    expect(sources[0].text).not.toContain('LINE 引導流程');
  });
  it('replaces expired context with revision protection and remembers the next exchange', async () => {
    m.db.storeAiConversation.findUnique.mockResolvedValue({ revision: 7,
      expiresAt: new Date(Date.now() - 1), state: { recent: [{ speaker: 'user', text: 'expired question' }] } });
    const turn = await prepareStoreAiMessengerTurn(input());
    expect(await turn!.answer()).toBe('REPLIED');
    expect(m.run.mock.calls[0][0].recent).toEqual([]);
    expect(m.db.storeAiConversation.create).not.toHaveBeenCalled();
    const saved = m.db.storeAiConversation.updateMany.mock.calls[0][0];
    expect(saved.where).toEqual({ scopeKey: storeAiMessengerScopeKey('test-secret', 'warm', '123', '456'), revision: 7 });
    expect(saved.data.revision).toEqual({ increment: 1 });
    m.db.storeAiConversation.findUnique.mockResolvedValue({ ...saved.data, revision: 8 });
    const next = await prepareStoreAiMessengerTurn({ ...input(), messageId: 'next' });
    expect(await next!.answer()).toBe('REPLIED');
    expect(m.run.mock.calls[1][0].recent).toEqual([
      { speaker: 'user', text: input().text }, { speaker: 'assistant', text: '可以，請問需要了解哪一項服務？' },
    ]);
  });
  it('fails closed on an ownership read error', async () => {
    m.db.digitalButlerLead.findMany.mockRejectedValue(Error('db')); const turn = await prepareStoreAiMessengerTurn(input());
    expect(turn!.held).toBe(true); expect(m.run).not.toHaveBeenCalled();
  });
});

it('stops the fixed reply if staff opened a case during the flow', async () => {
  const turn = await prepareStoreAiMessengerTurn(input());
  const deliver = vi.fn(async () => true);
  m.db.digitalButlerLead.findMany.mockResolvedValue([lead()]);
  expect(await dispatchPilotFixed('warm', '123', '456', 'pilot', undefined, turn!.canContinue, deliver)).toBe(false);
  expect(m.lock).toHaveBeenCalled();
  expect(deliver).not.toHaveBeenCalled();
});
it('checks pilot hold under lock again between outgoing messages', async () => {
  const deliver = vi.fn(async () => true);
  const check = async () => true;
  expect(await dispatchPilotFixed('warm', '123', '456', 'pilot', undefined, check, deliver)).toBe(true);
  m.db.storeAiConversation.findUnique.mockResolvedValue({ expiresAt: new Date(Date.now() + 60000) });
  expect(await dispatchPilotFixed('warm', '123', '456', 'pilot', undefined, check, deliver)).toBe(false);
  expect(deliver).toHaveBeenCalledTimes(1);
  expect(m.lock).toHaveBeenCalledTimes(2);
});
