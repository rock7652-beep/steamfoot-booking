import { beforeEach, describe, expect, it, vi } from 'vitest';
const { query, execute, send } = vi.hoisted(() => ({ query: vi.fn(), execute: vi.fn(), send: vi.fn() }));
vi.mock('@/lib/db', () => ({ prisma: { $queryRaw: query, $executeRaw: execute } }));
vi.mock('@/lib/permissions', () => ({ requireWritablePermission: vi.fn() }));
vi.mock('@/lib/store', () => ({ resolveWriteStoreId: vi.fn() }));
vi.mock('@/lib/feature-gate', () => ({ requireStoreFeature: vi.fn() }));
vi.mock('@/lib/runtime-env', () => ({ isPreviewExternalIntegrationBlocked: () => false }));
vi.mock('@/lib/messenger', () => ({ sendMessengerMessages: send }));
vi.mock('@/lib/liff/central-member-config', () => ({ resolveStoreProviderAcceptanceLiff: () => null }));
import { beginMessengerTest, connectionToken, handleMessengerConnectionTest, sealChannelValue, type ChannelConnection } from '@/server/services/store-channel-onboarding';
import { hashDigitalButlerSensitiveValue } from '@/lib/digital-butler-crypto';
const makeConnection = (): ChannelConnection => ({ storeId: 'store-a', provider: 'MESSENGER', accountId: 'page-a', accountName: '暖暖蒸足', credential: sealChannelValue({ storeId: 'store-a', accountId: 'page-a', token: 'private-page-token' }), enabled: false, verifiedAt: null, testHash: hashDigitalButlerSensitiveValue('test-code'), testExpiresAt: new Date(Date.now() + 60000), revision: 'revision-a' });
beforeEach(() => { vi.clearAllMocks(); process.env.DIGITAL_BUTLER_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString('base64url'); execute.mockResolvedValue(1); });
describe('Messenger onboarding test boundary', () => {
  it('binds encrypted credentials to the store and page', () => {
    const row = makeConnection();
    expect(connectionToken(row)).toBe('private-page-token');
    expect(() => connectionToken({ ...row, storeId: 'store-b' })).toThrow();
    expect(() => connectionToken({ ...row, accountId: 'page-b' })).toThrow();
    expect(JSON.stringify(row.credential)).not.toContain('private-page-token');
  });
  it('does not reply to ordinary messages or expired test codes', async () => {
    expect(await handleMessengerConnectionTest(makeConnection(), '普通顧客問題', 'sender')).toBe(false);
    expect(await handleMessengerConnectionTest({ ...makeConnection(), testExpiresAt: new Date(0) }, 'test-code', 'sender')).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
  it('marks verified only after a real send succeeds', async () => {
    send.mockResolvedValue({ success: false });
    await expect(handleMessengerConnectionTest(makeConnection(), 'test-code', 'sender')).rejects.toThrow();
    expect(execute).toHaveBeenCalledTimes(2); // claim and restore after rejection
    execute.mockClear();
    send.mockResolvedValue({ success: true });
    expect(await handleMessengerConnectionTest(makeConnection(), 'test-code', 'sender')).toBe(true);
    expect(execute).toHaveBeenCalledTimes(2); // atomic claim then verified
  });
  it('stores a hash of a short-lived code and rejects stale revisions', async () => {
    const code = await beginMessengerTest('store-a', 'revision-a');
    expect(code).toMatch(/^STEAMFOOT-[a-f0-9]{24}$/);
    const parameters = execute.mock.calls[0].slice(1);
    expect(parameters).toContain(hashDigitalButlerSensitiveValue(code));
    expect(parameters).not.toContain(code);
    execute.mockResolvedValue(0);
    await expect(beginMessengerTest('store-a', 'old-revision')).rejects.toThrow();
  });
});
