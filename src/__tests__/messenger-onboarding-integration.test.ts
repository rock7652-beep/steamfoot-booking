import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { createMessengerNativeTestDb } from './helpers/messenger-native-test-db';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Actual SQL uses disposable PGlite by default, or an opt-in owned native PostgreSQL
// socket with a real Prisma client and connection_limit=1. Only identity,
// cookie transport, audit sink and the external Meta HTTP boundary are simulated.
const state = vi.hoisted(() => ({ adapter: null as Adapter | null, guardHeld: false, outerGuardReads: 0, actor: 'owner-a', store: 'a', entitled: true, writable: true, cookie: '', audit: vi.fn(), runtime: vi.fn(), replyGuard: vi.fn(), pairUpdate: vi.fn(async () => ({ count: 1 })), aiPrepare: vi.fn() }));
vi.mock('@/server/services/store-ai-messenger', () => ({ prepareStoreAiMessengerTurn: state.aiPrepare, pilotHeld: async () => false, holdMessengerPilot: vi.fn(),
  dispatchPilotFixed: async (...args: unknown[]) => (args[6] as () => Promise<boolean>)() }));
vi.mock('@/lib/db', () => ({ prisma: new Proxy({}, { get: (_, key) => key === 'storeAiConversation' ? { updateMany: state.pairUpdate } : key === '$queryRaw' ? (strings: TemplateStringsArray, ...values: unknown[]) => { if (state.guardHeld) { state.outerGuardReads++; throw Error('OUTER_POOL_READ_INSIDE_CONVERSATION_GUARD'); } return state.adapter!.$queryRaw(strings, ...values); } : state.adapter![key as keyof Adapter] }) }));
vi.mock('@/lib/permissions', () => ({ requireWritablePermission: async () => { if (!state.writable) throw Error('DENIED'); return { id: state.actor, role: 'OWNER' }; } }));
vi.mock('@/lib/store', () => ({ resolveWriteStoreId: async () => state.store }));
vi.mock('@/lib/feature-gate', () => ({ requireStoreFeature: async () => { if (!state.entitled) throw Error('LOCKED'); } }));
vi.mock('@/server/services/operation-audit', () => ({ recordOperationAudit: state.audit }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => state.cookie ? { value: state.cookie } : undefined, set: (_: string, value: string) => { state.cookie = value; }, delete: () => { state.cookie = ''; } }) }));
vi.mock('@/server/services/digital-butler-runtime', () => ({ DigitalButlerRuntime: class { handleText = state.runtime; deliverReplyIfActive = state.replyGuard; } }));
vi.mock('@/server/services/trial-booking-chat-link', () => ({ createTrialBookingChatLink: vi.fn() }));
import { POST } from '@/app/api/store-channels/messenger/route';
import { GET as callback } from '@/app/api/store-channels/messenger/callback/route';
import { POST as webhook } from '@/app/api/messenger/webhook/route';
import { connectionToken, sealChannelValue } from '@/lib/store-channel-credentials';
import { channelStatus, connectMessengerPage, readChannelConnection, beginMessengerTest } from '@/server/services/store-channel-onboarding';
import { POST as deauthorize } from '@/app/api/store-channels/messenger/deauthorize/route';
import { POST as deleteMetaData } from '@/app/api/store-channels/messenger/data-deletion/route';
import { GET as deletionStatus } from '@/app/api/store-channels/messenger/data-deletion/status/route';
import { messengerAuthorizationSubject } from '@/server/services/messenger-authorization-lifecycle';
import { sendMessengerMessages, sendMessengerUtilityTemplate } from '@/lib/messenger';
import { resolveMessengerOutboundPage } from '@/lib/messenger-outbound-page';

const legacyFields = ['message_deliveries', 'messages', 'messaging_optins', 'messaging_postbacks', 'messaging_referrals'];
function configurePilot() {
  configureLegacyPage();
  vi.stubEnv('MESSENGER_PAGE_ID_ALPHA', '111');
  vi.stubEnv('MESSENGER_APP_ID', '333');
  vi.stubEnv('STORE_AI_MESSENGER_STORE_IDS', 'a');
  vi.stubEnv('STORE_AI_MESSENGER_PILOT_KEY', createHmac('sha256', 'synthetic-app-secret')
    .update(JSON.stringify(['messenger-pilot-v1', 'a', '111', '222'])).digest('hex'));
}
function configureLegacyPage() {
  vi.stubEnv('MESSENGER_PAGE_ID_ALPHA', 'page-a'); vi.stubEnv('MESSENGER_PAGE_ACCESS_TOKEN_ALPHA', 'synthetic-legacy-token');
  const original = meta.getMockImplementation()! as (url: string | URL, init?: RequestInit) => Promise<Response>;
  meta.mockImplementation(async (url: string | URL, init?: RequestInit) => new URL(String(url)).pathname.endsWith('/subscribed_apps') && init?.method !== 'POST' ? Response.json({ data: [{ id: 'synthetic-app', subscribed_fields: legacyFields }] }) : original(url, init));
}
async function prepareMigration() {
  await authorize(); configureLegacyPage();
  const response = await post({ storeId: 'a', action: 'prepare-migration', pageId: 'page-a' }); expect(response.status).toBe(200);
  return await response.json() as { code: string; migration: { revision: string; phase: string } };
}
const native = process.env.MESSENGER_ONBOARDING_PG_TESTS === '1' ? createMessengerNativeTestDb() : null;
const embedded = native ? null : new PGlite();
const db = native?.db ?? embedded!;
let meta: ReturnType<typeof vi.fn>;
type Adapter = {
  $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown[]>;
  $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<number>;
  $transaction: (fn: (tx: Adapter) => Promise<unknown>) => Promise<unknown>;
  digitalButlerConversation: { updateMany: (input: { where: { id: string; storeId: string; status: { in: string[] } }; data: { updatedAt: Date } }) => Promise<{ count: number }> };
  store: {
    findUniqueOrThrow: (input: { where: { id: string } }) => Promise<unknown>;
    findMany: () => Promise<unknown[]>;
  };
};
function adapter(client: Pick<PGlite, 'query'>): Adapter {
  const sql = async (strings: TemplateStringsArray, values: unknown[]) => client.query(strings.reduce((q, part, i) => q + (i ? `$${i}` : '') + part, ''), values.map(v => v instanceof Date ? v.toISOString() : v));
  return {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => (await sql(strings, values)).rows,
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => (await sql(strings, values)).affectedRows ?? 0,
    $transaction: async (fn: (tx: Adapter) => Promise<unknown>): Promise<unknown> => embedded!.transaction(tx => fn(adapter(tx))),
    digitalButlerConversation: { updateMany: async ({ where, data }) => {
      const rows = await client.query('UPDATE "DigitalButlerConversation" SET "updatedAt"=$1 WHERE id=$2 AND "storeId"=$3 AND status::text IN (SELECT jsonb_array_elements_text($4::jsonb)) RETURNING id', [data.updatedAt.toISOString(), where.id, where.storeId, JSON.stringify(where.status.in)]);
      return { count: rows.rows.length };
    } },
    store: {
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => { const row = (await client.query('SELECT slug FROM "Store" WHERE id=$1', [where.id])).rows[0]; if (!row) throw Error('NOT_FOUND'); return row; },
      findMany: async () => (await client.query(`SELECT id,slug FROM "Store" WHERE NOT "isDemo" AND "operatingStatus" IN ('ACTIVE','TRIAL')`)).rows,
    },
  };
}
const post = (body: object, origin = 'https://www.steamfoot.com') => POST(new Request('https://www.steamfoot.com/api/store-channels/messenger', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
async function begin() { const response = await post({ storeId: 'a', action: 'authorize' }); expect(response.status).toBe(200); const url = new URL((await response.json()).url); return url.searchParams.get('state')!; }
const redirect = (id: string, extra = 'code=synthetic-oauth-code') => callback(new Request(`https://www.steamfoot.com/api/store-channels/messenger/callback?state=${id}&${extra}`));
async function authorize() { const id = await begin(); const response = await redirect(id); expect(response.headers.get('location')).toBe('https://www.steamfoot.com/s/alpha/admin/dashboard/settings/ai-butler?messenger=authorized'); return state.cookie; }
async function connect() { await authorize(); expect((await post({ storeId: 'a', action: 'connect', pageId: 'page-a' })).status).toBe(200); return (await readChannelConnection('a'))!; }
async function incoming(code: string, signatureValid = true, pageId = 'page-a', sender = 'synthetic-sender') {
  const body = JSON.stringify({ object: 'page', entry: [{ id: pageId, messaging: [{ sender: { id: sender }, recipient: { id: pageId }, timestamp: Date.now(), message: { mid: 'synthetic-message', text: code } }] }] });
  const signature = createHmac('sha256', signatureValid ? 'synthetic-app-secret' : 'wrong-secret').update(body).digest('hex');
  return webhook(new Request('https://www.steamfoot.com/api/messenger/webhook', { method: 'POST', headers: { 'x-hub-signature-256': `sha256=${signature}` }, body }));
}
const count = async (table: string) => Number((await db.query<{ n: string }>(`SELECT count(*) n FROM "${table}"`)).rows[0].n);
const calls = (part: string) => meta.mock.calls.filter(([url]) => String(url).includes(part));
function lifecycleRequest(deletion = false, issuedAt = Math.floor(Date.now() / 1000), userId = '1234567890123', secret = 'synthetic-app-secret') {
  const payload = Buffer.from(JSON.stringify({ algorithm: 'HMAC-SHA256', issued_at: issuedAt, user_id: userId })).toString('base64url');
  const signed = createHmac('sha256', secret).update(payload).digest('base64url') + '.' + payload;
  return new Request(`https://www.steamfoot.com/api/store-channels/messenger/${deletion ? 'data-deletion' : 'deauthorize'}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ signed_request: signed }) });
}

beforeAll(async () => {
  await db.exec(`DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $$; DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$; CREATE TYPE "StoreOperatingStatus" AS ENUM ('TRIAL','ACTIVE','PAUSED','INACTIVE'); CREATE TABLE "Store" (id TEXT PRIMARY KEY, slug TEXT NOT NULL, "isDemo" BOOLEAN DEFAULT false, "operatingStatus" "StoreOperatingStatus" DEFAULT 'ACTIVE'); INSERT INTO "Store" (id,slug) VALUES ('a','alpha'),('b','beta'); CREATE TYPE "DigitalButlerConversationStatus" AS ENUM ('IDLE','IN_PROGRESS','WAITING_INPUT','COMPLETED','CANCELLED','EXPIRED'); CREATE TABLE "DigitalButlerConversation" (id TEXT PRIMARY KEY, "storeId" TEXT NOT NULL, status "DigitalButlerConversationStatus" NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL);`);
  await db.exec(readFileSync('prisma/migrations/20261211090000_store_channel_onboarding/migration.sql', 'utf8'));
  await db.exec(readFileSync('prisma/migrations/20261211150000_meta_authorization_lifecycle/migration.sql', 'utf8'));
  await db.exec(readFileSync('prisma/migrations/20261211163000_messenger_managed_page_barrier/migration.sql', 'utf8'));
  if (native) {
    await native.client.$connect();
    const sessions = await native.client.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) n FROM pg_stat_activity WHERE datname=current_database()`;
    expect(Number(sessions[0].n)).toBeGreaterThanOrEqual(1);
    state.adapter = native.client as unknown as Adapter;
  } else state.adapter = adapter(embedded!);
});
beforeEach(async () => {
  await db.exec('TRUNCATE "DigitalButlerConversation", "StoreChannelConnection", "StoreChannelAuthorization", "MetaAuthorizationRevocation", "MetaDataDeletionReceipt", "MessengerManagedPage"');
  await db.exec(`UPDATE "Store" SET "isDemo"=false,"operatingStatus"='ACTIVE'`);
  state.replyGuard.mockReset(); state.guardHeld = false; state.outerGuardReads = 0; state.actor = 'owner-a'; state.store = 'a'; state.writable = true; state.entitled = true; state.cookie = ''; vi.clearAllMocks();
  for (const [key, value] of Object.entries({ MESSENGER_ONBOARDING_RELEASE: 'review', MESSENGER_ONBOARDING_REVIEW_STORE_IDS: 'a,b', MESSENGER_ONBOARDING_REVIEW_USER_IDS: 'owner-a,owner-b', MESSENGER_APP_ID: 'synthetic-app', MESSENGER_APP_SECRET: 'synthetic-app-secret', MESSENGER_LOGIN_CONFIG_ID: 'synthetic-config', MESSENGER_OAUTH_REDIRECT_URI: 'https://www.steamfoot.com/api/store-channels/messenger/callback', DIGITAL_BUTLER_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64url'), VERCEL_ENV: 'development', PREVIEW_BLOCK_EXTERNAL_INTEGRATIONS: 'false' })) vi.stubEnv(key, value);
  meta = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const path = new URL(String(url));
    if (path.hostname !== 'graph.facebook.com') throw Error('UNEXPECTED_EXTERNAL_HOST');
    if (path.pathname.endsWith('/oauth/access_token')) return Response.json({ access_token: 'synthetic-user-token' });
    if (path.pathname.endsWith('/me')) return Response.json({ id: '1234567890123' });
    if (path.pathname.endsWith('/me/accounts')) return Response.json({ data: [{ id: 'page-a', name: '測試粉專', access_token: 'synthetic-page-token', tasks: ['MESSAGING'] }, { id: 'page-unmanaged', name: '不可管理', access_token: 'must-not-select', tasks: ['ANALYZE'] }] });
    if (path.pathname.endsWith('/subscribed_apps')) return Response.json(init?.method === 'POST' ? { success: true } : { data: [] });
    if (path.pathname.endsWith('/messages') && init?.method === 'POST') return Response.json({ message_id: 'synthetic-delivery' });
    if (path.pathname.endsWith('/page-a')) return Response.json({ id: 'page-a' });
    throw Error('UNEXPECTED_META_PATH');
  });
  vi.stubGlobal('fetch', meta);
  state.runtime.mockResolvedValue({ handled: false, messages: [] });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
afterAll(async () => { if (native) await native.client.$disconnect(); await db.close(); });

describe('Messenger isolated SQL + route + signed webhook integration', () => {

  it('pins RESPONSE credentials using tx and starts transport before releasing the pool-one lock', async () => {
    const row = await connect(); await db.query('UPDATE "StoreChannelConnection" SET enabled=true');
    let finish!: (response: Response) => void;
    const original = meta.getMockImplementation()! as (url: string | URL, init?: RequestInit) => Promise<Response>;
    meta.mockImplementation((url: string | URL, init?: RequestInit) => new URL(String(url)).pathname.endsWith('/messages')
      ? new Promise<Response>(resolve => { finish = resolve; }) : original(url, init));
    const outer = await state.adapter!.$transaction(async tx => {
      let dispatched!: () => void;
      const started = new Promise<void>(resolve => { dispatched = resolve; });
      const pending = sendMessengerMessages({ pageId: row.accountId, pageAccessToken: connectionToken(row), recipientId: 'test',
        messages: [{ text: 'scoped response' }], authorization: { storeId: 'a', revision: row.revision }, authorizationReader: tx as unknown as import("@/lib/messenger-delivery-authorization").MessengerAuthorizationReader, onDispatch: dispatched });
      await Promise.race([started, pending]);
      return { pending };
    }) as { pending: Promise<{ success: boolean }> };
    // The provider response is still pending, but a fresh application read can acquire the single connection.
    expect((await readChannelConnection('a'))!.revision).toBe(row.revision);
    finish(Response.json({ message_id: 'synthetic' })); expect(await outer.pending).toEqual({ success: true });
    const countBefore = calls('/messages').length;
    expect(await sendMessengerMessages({ pageId: row.accountId, pageAccessToken: connectionToken(row), recipientId: 'test',
      messages: [{ text: 'wrong revision' }], authorization: { storeId: 'a', revision: 'stale' } })).toMatchObject({ success: false });
    expect(calls('/messages')).toHaveLength(countBefore);
  });
  it('keeps existing flow replies and invokes shared AI only for an unhandled text', async () => {
    configurePilot();
    const answer = vi.fn(async () => 'REPLIED'); state.aiPrepare.mockResolvedValue({ held: false, answer });
    state.runtime.mockResolvedValueOnce({ handled: false, messages: [], pendingQuestion: '選擇服務' });
    await incoming('ordinary question', true, '111', '222'); expect(answer).toHaveBeenCalledWith('選擇服務');
    expect(await state.runtime.mock.calls[0][0].deferToAi()).toBe(true);
    state.runtime.mockResolvedValueOnce({ handled: true, messages: [{ type: 'text', text: 'existing flow' }] });
    await incoming('flow button', true, '111', '222'); expect(answer).toHaveBeenCalledTimes(1); expect(calls('/messages')).toHaveLength(1);
  });
  it('never routes a pairing command to AI or a customer-facing flow', async () => {
    configurePilot();
    const command = 'SF-PAIR-' + 'a'.repeat(32);
    expect((await incoming(command, false, '111', '222')).status).toBe(401);
    expect(state.pairUpdate).not.toHaveBeenCalled();
    await incoming(command, true, '111', '222');
    expect(state.pairUpdate).toHaveBeenCalledTimes(1);
    expect(state.runtime).not.toHaveBeenCalled();
    expect(state.aiPrepare).not.toHaveBeenCalled();
    expect(calls('/messages')).toHaveLength(0);
  });
  it('keeps a different customer on the existing flow even with a pilot enabled', async () => {
    configurePilot();
    state.runtime.mockResolvedValueOnce({ handled: false, messages: [] });
    await incoming('other customer', true, '111', '444');
    expect(state.aiPrepare).not.toHaveBeenCalled();
    expect(state.runtime).toHaveBeenCalledTimes(1);
  });
  it('suppresses fixed flow and AI when the Messenger conversation is held by a human', async () => {
    configurePilot();
    const answer = vi.fn(); state.aiPrepare.mockResolvedValue({ held: true, answer });
    await incoming('human is replying', true, '111', '222'); expect(state.runtime).not.toHaveBeenCalled(); expect(answer).not.toHaveBeenCalled();
    expect(calls('/messages')).toHaveLength(0);
  });
  it('cancels only the exact owned expired proof after the flow cookie expires, even with release off', async () => {
    const { migration } = await prepareMigration();
    await db.query(`UPDATE "StoreChannelAuthorization" SET "expiresAt"=NOW()-INTERVAL '1 second'`);
    await db.query(`INSERT INTO "StoreChannelAuthorization" (id,"storeId","userId","expiresAt",payload) SELECT id||'-other',"storeId",'owner-b',"expiresAt",payload FROM "StoreChannelAuthorization"`);
    state.cookie = ''; vi.stubEnv('MESSENGER_ONBOARDING_RELEASE', 'off');
    expect((await post({ storeId: 'a', action: 'cancel-migration', revision: migration.revision })).status).toBe(200);
    expect((await db.query<{ userId: string }>('SELECT "userId" FROM "StoreChannelAuthorization"')).rows).toEqual([{ userId: 'owner-b' }]);
    expect(await count('StoreChannelConnection')).toBe(0); expect(await count('MessengerManagedPage')).toBe(0);
    expect(calls('/messages')).toHaveLength(0);
  });
  it('reclaims expired encrypted selections on an authenticated status read without a flow cookie', async () => {
    await prepareMigration(); await db.query(`UPDATE "StoreChannelAuthorization" SET "expiresAt"=NOW()-INTERVAL '1 second'`);
    await db.query(`INSERT INTO "StoreChannelAuthorization" (id,"storeId","userId","expiresAt",payload) SELECT id||'-other',"storeId",'owner-b',"expiresAt",payload FROM "StoreChannelAuthorization"`);
    state.cookie = ''; vi.stubEnv('MESSENGER_ONBOARDING_RELEASE', 'off');
    const response = await post({ storeId: 'a', action: 'status' }); expect(response.status).toBe(200); expect((await response.json()).migration).toBeNull();
    expect((await db.query<{ userId: string }>('SELECT "userId" FROM "StoreChannelAuthorization"')).rows).toEqual([{ userId: 'owner-b' }]);
    expect(await count('StoreChannelConnection')).toBe(0); expect(await count('MessengerManagedPage')).toBe(0);
  });
  it.each(['actor', 'store', 'revision', 'active'])('does not cancel a cookie-less proof with %s mismatch', async mismatch => {
    const { migration } = await prepareMigration();
    if (mismatch !== 'active') await db.query(`UPDATE "StoreChannelAuthorization" SET "expiresAt"=NOW()-INTERVAL '1 second'`);
    state.cookie = '';
    if (mismatch === 'actor') state.actor = 'owner-b';
    if (mismatch === 'store') state.store = 'b';
    expect((await post({ storeId: state.store, action: 'cancel-migration', revision: mismatch === 'revision' ? '11111111-1111-4111-8111-111111111111' : migration.revision })).status).toBe(400);
    expect(await count('StoreChannelAuthorization')).toBe(1); expect(calls('/messages')).toHaveLength(0);
  });
  it('keeps never-managed legacy reminder credentials scoped to the authoritative store', async () => {
    configureLegacyPage();
    expect(await resolveMessengerOutboundPage('a', 'alpha')).toMatchObject({ ready: true, pageId: 'page-a', accessToken: 'synthetic-legacy-token', authorization: 'legacy' });
    expect(await resolveMessengerOutboundPage('a', 'beta')).toEqual({ ready: false, code: 'FAILED_CONFIGURATION' });
    expect(await resolveMessengerOutboundPage('missing', 'alpha')).toEqual({ ready: false, code: 'FAILED_CONFIGURATION' });
  });
  it('uses the managed credential for utility delivery instead of the old environment token', async () => {
    await connect();
    await db.query(`UPDATE "StoreChannelConnection" SET enabled=true,"verifiedAt"=NOW()`);
    configureLegacyPage();
    const page = await resolveMessengerOutboundPage('a', 'alpha'); expect(page.ready).toBe(true); if (!page.ready) return;
    expect(page.accessToken).toBe('synthetic-page-token');
    expect(await sendMessengerUtilityTemplate({ pageId: page.pageId, pageAccessToken: page.accessToken, authorization: page.authorization, recipientId: 'synthetic-recipient', template: { name: 'approved-template', language: 'zh_TW', parameters: [] } })).toEqual({ success: true });
    expect((calls('/messages').at(-1)![1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer synthetic-page-token' });
  });
  it.each(['disabled', 'unverified', 'revoked', 'pending', 'corrupt'])('does not fall back to legacy credentials for a %s managed connection', async kind => {
    await connect(); await db.query(`UPDATE "StoreChannelConnection" SET enabled=true,"verifiedAt"=NOW()`); configureLegacyPage();
    if (kind === 'disabled') await db.query(`UPDATE "StoreChannelConnection" SET enabled=false`);
    if (kind === 'unverified') await db.query(`UPDATE "StoreChannelConnection" SET "verifiedAt"=NULL`);
    if (kind === 'revoked' || kind === 'pending') await db.query(`UPDATE "StoreChannelConnection" SET credential=credential || $1::jsonb`, [JSON.stringify({ [kind]: true })]);
    if (kind === 'corrupt') await db.query(`UPDATE "StoreChannelConnection" SET credential='{}'::jsonb`);
    expect(await resolveMessengerOutboundPage('a', 'alpha')).toEqual({ ready: false, code: 'FAILED_AUTHORIZATION_INACTIVE' });
    expect(calls('/messages')).toHaveLength(0);
  });
  it.each(['demo', 'paused'])('rejects reminder delivery for a %s store', async kind => {
    configureLegacyPage();
    if (kind === 'demo') await db.query(`UPDATE "Store" SET "isDemo"=true WHERE id='a'`);
    else await db.query(`UPDATE "Store" SET "operatingStatus"='PAUSED' WHERE id='a'`);
    expect(await resolveMessengerOutboundPage('a', 'alpha')).toEqual({ ready: false, code: 'FAILED_CONFIGURATION' });
  });
  it.each(['revision', 'store'])('blocks stale utility credentials after %s changes or a legacy Page becomes managed', async changed => {
    configureLegacyPage(); const legacy = await resolveMessengerOutboundPage('a', 'alpha'); expect(legacy.ready).toBe(true); if (!legacy.ready) return;
    vi.stubEnv('MESSENGER_PAGE_ID_ALPHA', ''); await connect();
    await db.query(`UPDATE "StoreChannelConnection" SET enabled=true,"verifiedAt"=NOW()`);
    const managed = await resolveMessengerOutboundPage('a', 'alpha'); expect(managed.ready).toBe(true); if (!managed.ready) return;
    const send = (page: typeof managed) => sendMessengerUtilityTemplate({ pageId: page.pageId, pageAccessToken: page.accessToken, authorization: page.authorization, recipientId: 'synthetic-recipient', template: { name: 'approved-template', language: 'zh_TW', parameters: [] } });
    expect(await send(legacy)).toEqual({ success: false, failureCode: 'FAILED_AUTHORIZATION_INACTIVE' });
    if (changed === 'revision') await db.query(`UPDATE "StoreChannelConnection" SET revision='rotated'`);
    else await db.query(`UPDATE "StoreChannelConnection" SET "storeId"='b'`);
    expect(await send(managed)).toEqual({ success: false, failureCode: 'FAILED_AUTHORIZATION_INACTIVE' });
    expect(calls('/messages')).toHaveLength(0);
  });
  it('rejects tombstoned or cross-store owned legacy pages before resolving a reminder credential', async () => {
    configureLegacyPage(); await db.query(`INSERT INTO "MessengerManagedPage" ("accountId") VALUES ('page-a')`);
    expect(await resolveMessengerOutboundPage('a', 'alpha')).toEqual({ ready: false, code: 'FAILED_AUTHORIZATION_INACTIVE' });
    await db.query(`DELETE FROM "MessengerManagedPage"`); vi.stubEnv('MESSENGER_PAGE_ID_ALPHA', ''); await connect();
    await db.query(`UPDATE "StoreChannelConnection" SET "storeId"='b',enabled=true,"verifiedAt"=NOW()`); configureLegacyPage();
    expect(await resolveMessengerOutboundPage('a', 'alpha')).toEqual({ ready: false, code: 'FAILED_AUTHORIZATION_INACTIVE' });
  });
  it('recovers a managed connection through normal reauthorization and verification without removing its safety barrier', async () => {
    const first = await connect();
    const firstCode = await beginMessengerTest('a', first.revision); await incoming(firstCode);
    expect((await post({ storeId: 'a', action: 'enable', revision: first.revision })).status).toBe(200);
    const enabled = (await readChannelConnection('a'))!;
    expect((await post({ storeId: 'a', action: 'disable', revision: enabled.revision })).status).toBe(200);
    configureLegacyPage();
    expect(await resolveMessengerOutboundPage('a', 'alpha')).toEqual({ ready: false, code: 'FAILED_AUTHORIZATION_INACTIVE' });
    const original = meta.getMockImplementation()! as (url: string | URL, init?: RequestInit) => Promise<Response>;
    meta.mockImplementation(async (url: string | URL, init?: RequestInit) => new URL(String(url)).pathname.endsWith('/me/accounts') ? Response.json({ data: [{ id: 'page-a', name: '重新授權粉專', access_token: 'renewed-managed-token', tasks: ['MESSAGING'] }] }) : original(url, init));
    await authorize(); expect((await post({ storeId: 'a', action: 'connect', pageId: 'page-a' })).status).toBe(200);
    const renewed = (await readChannelConnection('a'))!;
    expect(renewed.enabled).toBe(false); expect(renewed.verifiedAt).toBeNull(); expect(await count('MessengerManagedPage')).toBe(1);
    const code = await beginMessengerTest('a', renewed.revision); await incoming(code);
    expect((await post({ storeId: 'a', action: 'enable', revision: renewed.revision })).status).toBe(200);
    const active = (await readChannelConnection('a'))!;
    expect(await resolveMessengerOutboundPage('a', 'alpha')).toMatchObject({ ready: true, accessToken: 'renewed-managed-token', authorization: { storeId: 'a', revision: active.revision } });
    expect(await count('MessengerManagedPage')).toBe(1); expect(await readChannelConnection('b')).toBeNull();
  });

  it.each(['legacy', 'managed'])('sends a %s reply using the real conversation transaction and its single pooled connection', async binding => {
    if (binding === 'managed') {
      await connect(); await db.query(`UPDATE "StoreChannelConnection" SET enabled=true,"verifiedAt"=NOW()`);
    } else configureLegacyPage();
    await db.query(`INSERT INTO "DigitalButlerConversation" (id,"storeId",status,"updatedAt") VALUES ('guarded-conversation','a','IN_PROGRESS',NOW())`);
    const { DigitalButlerRuntime: RealRuntime } = await vi.importActual<typeof import('@/server/services/digital-butler-runtime')>('@/server/services/digital-butler-runtime');
    const runtime = new RealRuntime();
    state.replyGuard.mockImplementation((storeId, conversationId, deliver) => runtime.deliverReplyIfActive(storeId, conversationId, async tx => { state.guardHeld = true; try { await deliver(tx); } finally { state.guardHeld = false; } }));
    state.runtime.mockResolvedValue({ handled: true, messages: [{ type: 'text', text: 'guarded ordinary reply' }], replyGuard: { requiresActiveConversation: true, conversationId: 'guarded-conversation' } });
    const before = calls('/messages').length;
    await incoming('ordinary customer question');
    expect(state.replyGuard).toHaveBeenCalledOnce(); expect(state.outerGuardReads).toBe(0); expect(calls('/messages')).toHaveLength(before + 1);
  });
  it('does not send when the real transaction finds the conversation already cancelled', async () => {
    configureLegacyPage();
    await db.query(`INSERT INTO "DigitalButlerConversation" (id,"storeId",status,"updatedAt") VALUES ('guarded-conversation','a','CANCELLED',NOW())`);
    const { DigitalButlerRuntime: RealRuntime } = await vi.importActual<typeof import('@/server/services/digital-butler-runtime')>('@/server/services/digital-butler-runtime');
    const runtime = new RealRuntime();
    state.replyGuard.mockImplementation((storeId, conversationId, deliver) => runtime.deliverReplyIfActive(storeId, conversationId, async tx => { state.guardHeld = true; try { await deliver(tx); } finally { state.guardHeld = false; } }));
    state.runtime.mockResolvedValue({ handled: true, messages: [{ type: 'text', text: 'must not send' }], replyGuard: { requiresActiveConversation: true, conversationId: 'guarded-conversation' } });
    await incoming('ordinary customer question'); expect(state.replyGuard).toHaveBeenCalledOnce(); expect(calls('/messages')).toHaveLength(0);
  });
  it.each(['managed-disable', 'legacy-tombstone'])('keeps authorization denial effective inside the real transaction: %s', async kind => {
    if (kind === 'managed-disable') { await connect(); await db.query(`UPDATE "StoreChannelConnection" SET enabled=true,"verifiedAt"=NOW()`); }
    else configureLegacyPage();
    await db.query(`INSERT INTO "DigitalButlerConversation" (id,"storeId",status,"updatedAt") VALUES ('guarded-conversation','a','IN_PROGRESS',NOW())`);
    const { DigitalButlerRuntime: RealRuntime } = await vi.importActual<typeof import('@/server/services/digital-butler-runtime')>('@/server/services/digital-butler-runtime');
    const runtime = new RealRuntime();
    state.replyGuard.mockImplementation((storeId, conversationId, deliver) => runtime.deliverReplyIfActive(storeId, conversationId, async tx => {
      if (!tx) throw Error('real transaction reader required');
      state.guardHeld = true;
      try {
        if (kind === 'managed-disable') await tx.$executeRaw`UPDATE "StoreChannelConnection" SET enabled=false,revision='disabled-after-routing' WHERE "storeId"='a'`;
        else await tx.$executeRaw`INSERT INTO "MessengerManagedPage" ("accountId") VALUES ('page-a')`;
        await deliver(tx);
      } finally { state.guardHeld = false; }
    }));
    state.runtime.mockResolvedValue({ handled: true, messages: [{ type: 'text', text: 'must not send' }], replyGuard: { requiresActiveConversation: true, conversationId: 'guarded-conversation' } });
    await incoming('ordinary customer question');
    expect(state.replyGuard).toHaveBeenCalledOnce(); expect(state.outerGuardReads).toBe(0); expect(calls('/messages')).toHaveLength(0);
  });
  it('prepares a legacy proof without routing writes, subscription writes, plaintext secrets or expiry extension', async () => {
    await authorize(); configureLegacyPage();
    const before = (await db.query<{ expiresAt: Date }>('SELECT "expiresAt" FROM "StoreChannelAuthorization"')).rows[0].expiresAt;
    const response = await post({ storeId: 'a', action: 'prepare-migration', pageId: 'page-a' });
    const result = await response.json(); expect(response.status).toBe(200); expect(result.code).toMatch(/^STEAMFOOT-MIGRATE-[a-f0-9]{24}$/);
    const rows = (await db.query<{ payload: object; expiresAt: Date }>('SELECT payload,"expiresAt" FROM "StoreChannelAuthorization"')).rows;
    expect(new Date(rows[0].expiresAt).getTime()).toBe(new Date(before).getTime());
    expect(JSON.stringify(rows[0].payload)).not.toContain(result.code); expect(JSON.stringify(rows[0].payload)).not.toContain('synthetic-page-token');
    expect(await count('StoreChannelConnection')).toBe(0); expect(await count('MessengerManagedPage')).toBe(0);
    expect(calls('/subscribed_apps').every(([, init]) => init?.method !== 'POST')).toBe(true);
    await incoming('ordinary question'); expect(state.runtime).toHaveBeenCalledOnce();
  });
  it('keeps legacy replies live through test and atomically installs an enabled connection only after confirmation', async () => {
    const { code, migration } = await prepareMigration();
    expect((await post({ storeId: 'a', action: 'complete-migration', revision: migration.revision })).status).toBe(400);
    await incoming(code, false); expect(calls('/messages')).toHaveLength(0);
    await incoming(code); expect(calls('/messages')).toHaveLength(1); expect(state.runtime).not.toHaveBeenCalled();
    expect(await count('StoreChannelConnection')).toBe(0); expect(await count('MessengerManagedPage')).toBe(0);
    const status = await (await post({ storeId: 'a', action: 'status' })).json(); expect(status.connection).toBeNull(); expect(status.migration.phase).toBe('VERIFIED');
    await incoming('ordinary before confirmation'); expect(state.runtime).toHaveBeenCalledOnce(); state.runtime.mockClear();
    expect((await post({ storeId: 'a', action: 'complete-migration', revision: migration.revision })).status).toBe(200);
    const row = (await readChannelConnection('a'))!; expect(row.enabled).toBe(true); expect(row.verifiedAt).not.toBeNull(); expect(connectionToken(row)).toBe('synthetic-page-token');
    expect(await count('StoreChannelAuthorization')).toBe(0); expect(await count('MessengerManagedPage')).toBe(1);
    await incoming('ordinary after confirmation'); expect(state.runtime).toHaveBeenCalledOnce();
    expect(calls('/subscribed_apps').every(([, init]) => init?.method !== 'POST')).toBe(true);
  });
  it('allows one migration test delivery under concurrent events and absorbs replays without invoking AI', async () => {
    const { code } = await prepareMigration(); await Promise.all([incoming(code), incoming(code)]); await incoming(code);
    expect(calls('/messages')).toHaveLength(1); expect(state.runtime).not.toHaveBeenCalled();
  });
  it.each(['cancel', 'expire', 'release-off', 'revocation'])('keeps legacy routing unchanged after pending proof %s', async kind => {
    const { code, migration } = await prepareMigration();
    if (kind === 'cancel') expect((await post({ storeId: 'a', action: 'cancel-migration' })).status).toBe(200);
    if (kind === 'expire') await db.query(`UPDATE "StoreChannelAuthorization" SET "expiresAt"=NOW()-INTERVAL '1 second'`);
    if (kind === 'release-off') vi.stubEnv('MESSENGER_ONBOARDING_RELEASE', 'off');
    if (kind === 'revocation') expect((await deauthorize(lifecycleRequest())).status).toBe(200);
    await incoming(code); expect(calls('/messages')).toHaveLength(0); expect(state.runtime).not.toHaveBeenCalled();
    expect((await post({ storeId: 'a', action: 'complete-migration', revision: migration.revision })).status).not.toBe(200);
    expect(await count('StoreChannelConnection')).toBe(0); expect(await count('MessengerManagedPage')).toBe(0);
    await incoming('ordinary after aborted preparation'); expect(state.runtime).toHaveBeenCalledOnce();
  });
  it.each(['rejected', 'network-unknown'])('does not retry a %s test or allow migration; ordinary replies continue', async kind => {
    const { code, migration } = await prepareMigration();
    if (kind === 'rejected') meta.mockResolvedValueOnce(Response.json({ error: {} }, { status: 400 })); else meta.mockRejectedValueOnce(Error('synthetic network loss'));
    await incoming(code); await incoming(code); expect(calls('/messages')).toHaveLength(1);
    expect((await post({ storeId: 'a', action: 'complete-migration', revision: migration.revision })).status).toBe(400);
    expect(await count('StoreChannelConnection')).toBe(0); await incoming('ordinary after failed test'); expect(state.runtime).toHaveBeenCalledOnce();
  });
  it('rejects a wrong Page, different-store environment binding and duplicate legacy binding without touching routing', async () => {
    await authorize(); configureLegacyPage();
    expect((await post({ storeId: 'a', action: 'prepare-migration', pageId: 'other-page' })).status).toBe(400);
    vi.stubEnv('MESSENGER_PAGE_ID_ALPHA', ''); vi.stubEnv('MESSENGER_PAGE_ID_BETA', 'page-a'); vi.stubEnv('MESSENGER_PAGE_ACCESS_TOKEN_BETA', 'other-legacy-token');
    expect((await post({ storeId: 'a', action: 'prepare-migration', pageId: 'page-a' })).status).toBe(400);
    vi.stubEnv('MESSENGER_PAGE_ID_ALPHA', 'page-a');
    expect((await post({ storeId: 'a', action: 'prepare-migration', pageId: 'page-a' })).status).toBe(400);
    expect(await count('StoreChannelConnection')).toBe(0); expect(await count('MessengerManagedPage')).toBe(0); expect(calls('/subscribed_apps')).toHaveLength(0);
  });
  it('requires current store permissions, actor, entitlement and release scope for migration operations', async () => {
    const { migration } = await prepareMigration(); const selection = state.cookie;
    state.writable = false; expect((await post({ storeId: 'a', action: 'prepare-migration', pageId: 'page-a' })).status).toBe(400);
    state.writable = true; state.entitled = false; expect((await post({ storeId: 'a', action: 'complete-migration', revision: migration.revision })).status).toBe(400);
    state.entitled = true; state.actor = 'owner-b'; expect((await post({ storeId: 'a', action: 'status' })).status).toBe(200);
    expect((await (await post({ storeId: 'a', action: 'status' })).json()).migration).toBeNull();
    expect((await post({ storeId: 'a', action: 'cancel-migration' })).status).toBe(200);
    expect(await count('StoreChannelAuthorization')).toBe(1); state.cookie = selection; state.actor = 'owner-a'; vi.stubEnv('MESSENGER_ONBOARDING_RELEASE', 'off');
    expect((await post({ storeId: 'a', action: 'prepare-migration', pageId: 'page-a' })).status).toBe(503);
    expect((await post({ storeId: 'a', action: 'cancel-migration' })).status).toBe(200); expect(await count('StoreChannelAuthorization')).toBe(0);
  });
  it('fails closed on missing legacy subscriptions and never tries to repair them', async () => {
    await authorize(); configureLegacyPage(); meta.mockResolvedValueOnce(Response.json({ id: 'page-a' })).mockResolvedValueOnce(Response.json({ data: [{ id: 'synthetic-app', subscribed_fields: ['messages'] }] }));
    expect((await post({ storeId: 'a', action: 'prepare-migration', pageId: 'page-a' })).status).toBe(400);
    expect(await count('StoreChannelConnection')).toBe(0); expect(await count('MessengerManagedPage')).toBe(0);
    expect(calls('/subscribed_apps').every(([, init]) => init?.method !== 'POST')).toBe(true);
  });
  it('rechecks provider identity and unchanged subscription fields before committing migration', async () => {
    const { code, migration } = await prepareMigration(); await incoming(code);
    meta.mockResolvedValueOnce(Response.json({ id: 'wrong-page' }));
    expect((await post({ storeId: 'a', action: 'complete-migration', revision: migration.revision })).status).toBe(400);
    meta.mockResolvedValueOnce(Response.json({ id: 'page-a' })).mockResolvedValueOnce(Response.json({ data: [{ id: 'synthetic-app', subscribed_fields: ['messages', 'messaging_postbacks'] }] }));
    expect((await post({ storeId: 'a', action: 'complete-migration', revision: migration.revision })).status).toBe(400);
    expect(await count('StoreChannelConnection')).toBe(0); expect(await count('MessengerManagedPage')).toBe(0);
  });
  it('allows only one concurrent migration commit and preserves an enabled route', async () => {
    const { code, migration } = await prepareMigration(); const selection = state.cookie; await incoming(code);
    const { completeLegacyMessengerMigration } = await import('@/server/services/messenger-legacy-migration');
    const results = await Promise.allSettled([completeLegacyMessengerMigration(selection, 'a', 'owner-a', migration.revision), completeLegacyMessengerMigration(selection, 'a', 'owner-a', migration.revision)]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect((await readChannelConnection('a'))?.enabled).toBe(true); expect(await count('MessengerManagedPage')).toBe(1);
  });
  it('rolls back proof consumption and routing when the connection insert conflicts', async () => {
    const { code, migration } = await prepareMigration(); await incoming(code);
    const original = meta.getMockImplementation()! as (url: string | URL, init?: RequestInit) => Promise<Response>;
    let inserted = false;
    meta.mockImplementation(async (url: string | URL, init?: RequestInit) => {
      if (!inserted && new URL(String(url)).pathname.endsWith('/subscribed_apps')) {
        inserted = true; await db.query(`INSERT INTO "StoreChannelConnection" ("storeId",provider,"accountId","accountName",credential,revision) VALUES ('a','MESSENGER','page-other','other','{}','other-revision')`);
      }
      return original(url, init);
    });
    expect((await post({ storeId: 'a', action: 'complete-migration', revision: migration.revision })).status).toBe(400);
    expect(await count('StoreChannelAuthorization')).toBe(1); expect(await count('MessengerManagedPage')).toBe(0);
    expect((await readChannelConnection('a'))?.accountId).toBe('page-other');
  });
  it('revocation during final provider check cannot commit the expired grant or create a routing barrier', async () => {
    const { code, migration } = await prepareMigration(); await incoming(code);
    const original = meta.getMockImplementation()! as (url: string | URL, init?: RequestInit) => Promise<Response>;
    meta.mockImplementation(async (url: string | URL, init?: RequestInit) => {
      if (new URL(String(url)).pathname.endsWith('/subscribed_apps')) await deauthorize(lifecycleRequest());
      return original(url, init);
    });
    expect((await post({ storeId: 'a', action: 'complete-migration', revision: migration.revision })).status).toBe(400);
    expect(await count('StoreChannelAuthorization')).toBe(0); expect(await count('StoreChannelConnection')).toBe(0); expect(await count('MessengerManagedPage')).toBe(0);
  });
  it('cancels an in-flight proof without marking it verified or changing the legacy route', async () => {
    const { code, migration } = await prepareMigration();
    let release!: (response: Response) => void; let start!: () => void; const started = new Promise<void>(r => { start = r; });
    meta.mockImplementationOnce(() => { start(); return new Promise<Response>(r => { release = r; }); });
    const event = incoming(code); await started; expect((await post({ storeId: 'a', action: 'cancel-migration' })).status).toBe(200);
    release(Response.json({ message_id: 'already-in-transport' })); await event;
    expect((await post({ storeId: 'a', action: 'complete-migration', revision: migration.revision })).status).toBe(400);
    expect(await count('StoreChannelConnection')).toBe(0); expect(await count('MessengerManagedPage')).toBe(0);
    await incoming('ordinary after cancellation'); expect(state.runtime).toHaveBeenCalledOnce();
  });
  it('finishes an ordinary legacy reply already in flight across atomic migration', async () => {
    const { code, migration } = await prepareMigration(); await incoming(code);
    let resume!: () => void; let start!: () => void; const started = new Promise<void>(r => { start = r; });
    state.runtime.mockImplementationOnce(async () => { start(); await new Promise<void>(r => { resume = r; }); return { handled: true, messages: [{ type: 'text', text: 'ordinary legacy reply' }] }; });
    const ordinary = incoming('normal customer question'); await started;
    expect((await post({ storeId: 'a', action: 'complete-migration', revision: migration.revision })).status).toBe(200);
    resume(); await ordinary;
    expect(calls('/messages')).toHaveLength(2); expect((await readChannelConnection('a'))?.enabled).toBe(true);
    expect(calls('/messages')[1][1]?.headers.authorization).toBe('Bearer synthetic-legacy-token');
  });
  it('blocks old environment credentials after revocation of a completed migration', async () => {
    const { code, migration } = await prepareMigration(); await incoming(code);
    expect((await post({ storeId: 'a', action: 'complete-migration', revision: migration.revision })).status).toBe(200);
    await deauthorize(lifecycleRequest());
    await incoming('ordinary after real grant revocation'); expect(state.runtime).not.toHaveBeenCalled();
    const sends = calls('/messages').length;
    expect(await sendMessengerMessages({ pageId: 'page-a', pageAccessToken: 'synthetic-legacy-token', recipientId: 'synthetic-sender', messages: [{ text: 'must not revive' }] })).toMatchObject({ success: false });
    expect(calls('/messages')).toHaveLength(sends); expect((await readChannelConnection('a'))?.credential.revoked).toBe(true);
  });
  it('does not consume an existing managed Page tombstone as a migration bypass', async () => {
    await authorize(); configureLegacyPage(); await db.query(`INSERT INTO "MessengerManagedPage" ("accountId") VALUES ('page-a')`);
    expect((await post({ storeId: 'a', action: 'prepare-migration', pageId: 'page-a' })).status).toBe(400);
    expect(await count('StoreChannelConnection')).toBe(0); expect(calls('/subscribed_apps')).toHaveLength(0);
  });
  it('rechecks HQ entitlement at the transport boundary without affecting ordinary legacy routing', async () => {
    const { code } = await prepareMigration(); state.entitled = false;
    await incoming(code); expect(calls('/messages')).toHaveLength(0);
    expect(await count('StoreChannelConnection')).toBe(0); expect(await count('MessengerManagedPage')).toBe(0);
    await incoming('ordinary while onboarding entitlement is locked'); expect(state.runtime).toHaveBeenCalledOnce();
  });
  it('requires a claimed live proof at the transport boundary, even for a valid legacy Page', async () => {
    await prepareMigration(); const before = calls('/messages').length;
    expect(await sendMessengerMessages({ pageId: 'page-a', pageAccessToken: 'synthetic-page-token', recipientId: 'synthetic-sender', legacyMigrationTest: { id: state.cookie, revision: 'not-claimed' }, messages: [{ text: 'must not send' }] })).toMatchObject({ success: false });
    expect(calls('/messages')).toHaveLength(before);
  });
  it('migrates with disabled defaults, same-store FK, unique page binding and public API denial', async () => {
    const row = await connect(); expect(row.enabled).toBe(false); expect(row.verifiedAt).toBeNull();
    expect(connectionToken(row)).toBe('synthetic-page-token'); expect(JSON.stringify(row.credential)).not.toContain('synthetic-page-token');
    await expect(db.query(`INSERT INTO "StoreChannelConnection" ("storeId",provider,"accountId","accountName",credential,revision) VALUES ('b','MESSENGER','page-a','duplicate','{}','other')`)).rejects.toThrow();
    await expect(db.query(`INSERT INTO "StoreChannelAuthorization" VALUES ('bad','missing-store','actor',NOW(),NULL)`)).rejects.toThrow();
    for (const role of ['anon', 'authenticated']) expect((await db.query(`SELECT has_table_privilege($1,'"StoreChannelConnection"','SELECT') ok`, [role])).rows).toEqual([{ ok: false }]);
    expect((await db.query(`SELECT relrowsecurity FROM pg_class WHERE relname IN ('StoreChannelConnection','StoreChannelAuthorization')`)).rows).toEqual([{ relrowsecurity: true }, { relrowsecurity: true }]);
  });
  it.each(['HIDDEN', 'LOCKED'])('rejects %s entitlement before any database write or external call', async () => {
    state.entitled = false; expect((await post({ storeId: 'a', action: 'authorize' })).status).toBe(400); expect(await count('StoreChannelAuthorization')).toBe(0); expect(meta).not.toHaveBeenCalled();
  });
  it('rejects wrong origin, read-only roles and switched stores without side effects', async () => {
    expect((await post({ storeId: 'a', action: 'authorize' }, 'https://attacker.invalid')).status).toBe(403);
    state.writable = false; expect((await post({ storeId: 'a', action: 'authorize' })).status).toBe(400);
    state.writable = true; state.store = 'b'; expect((await post({ storeId: 'a', action: 'authorize' })).status).toBe(400);
    expect(await count('StoreChannelAuthorization')).toBe(0); expect(meta).not.toHaveBeenCalled();
  });
  it('fails closed with missing configuration before issuing OAuth state', async () => {
    vi.stubEnv('MESSENGER_APP_SECRET', ''); expect((await post({ storeId: 'a', action: 'authorize' })).status).toBe(503); expect(await count('StoreChannelAuthorization')).toBe(0);
  });
  it.each(['', 'off', 'unknown'])('keeps release %s closed before issuing OAuth state', async release => {
    vi.stubEnv('MESSENGER_ONBOARDING_RELEASE', release);
    expect((await post({ storeId: 'a', action: 'authorize' })).status).toBe(503);
    expect(await count('StoreChannelAuthorization')).toBe(0); expect(meta).not.toHaveBeenCalled();
  });
  it.each(['MESSENGER_ONBOARDING_REVIEW_STORE_IDS', 'MESSENGER_ONBOARDING_REVIEW_USER_IDS'])('requires an exact review scope in %s', async key => {
    vi.stubEnv(key, key.endsWith('STORE_IDS') ? 'aa' : 'owner-aa');
    expect((await post({ storeId: 'a', action: 'authorize' })).status).toBe(503);
    expect(await count('StoreChannelAuthorization')).toBe(0); expect(meta).not.toHaveBeenCalled();
  });
  it('requires explicit public mode to open beyond the review scope', async () => {
    vi.stubEnv('MESSENGER_ONBOARDING_REVIEW_STORE_IDS', ''); vi.stubEnv('MESSENGER_ONBOARDING_REVIEW_USER_IDS', '');
    expect((await post({ storeId: 'a', action: 'authorize' })).status).toBe(503);
    vi.stubEnv('MESSENGER_ONBOARDING_RELEASE', 'public');
    expect((await post({ storeId: 'a', action: 'authorize' })).status).toBe(200);
  });
  it('cannot use public release mode to bypass the Preview external block', async () => {
    vi.stubEnv('MESSENGER_ONBOARDING_RELEASE', 'public'); vi.stubEnv('VERCEL_ENV', 'preview');
    expect((await post({ storeId: 'a', action: 'authorize' })).status).toBe(503);
    expect(await count('StoreChannelAuthorization')).toBe(0); expect(meta).not.toHaveBeenCalled();
  });
  it('rechecks release scope before exchanging an existing OAuth state', async () => {
    const id = await begin(); vi.stubEnv('MESSENGER_ONBOARDING_RELEASE', 'off');
    expect((await redirect(id)).headers.get('location')).toContain('messenger=failed');
    expect(meta).not.toHaveBeenCalled(); expect(await count('StoreChannelConnection')).toBe(0);
    expect((await db.query('SELECT payload FROM "StoreChannelAuthorization"')).rows).toEqual([{ payload: null }]);
  });
  it('blocks direct selection when release closes, without consuming it or calling Meta', async () => {
    const selection = await authorize(); meta.mockClear(); vi.stubEnv('MESSENGER_ONBOARDING_RELEASE', 'off');
    await expect(connectMessengerPage(selection, 'a', 'owner-a', 'page-a')).rejects.toThrow('MESSENGER_ONBOARDING_UNAVAILABLE');
    expect(await count('StoreChannelAuthorization')).toBe(1); expect(await count('MessengerManagedPage')).toBe(0); expect(meta).not.toHaveBeenCalled();
  });
  it('keeps disable, status and signed revocation available while new operations are closed', async () => {
    const row = await connect(); vi.stubEnv('MESSENGER_ONBOARDING_RELEASE', 'off'); meta.mockClear();
    for (const action of ['authorize', 'connect', 'test', 'enable']) expect((await post({ storeId: 'a', action, pageId: 'page-a', revision: row.revision })).status).toBe(503);
    expect((await post({ storeId: 'a', action: 'status' })).status).toBe(200);
    expect((await post({ storeId: 'a', action: 'disable', revision: row.revision })).status).toBe(200);
    expect((await deauthorize(lifecycleRequest())).status).toBe(200);
    expect((await readChannelConnection('a'))?.credential.revoked).toBe(true); expect(meta).not.toHaveBeenCalled();
  });
  it('protects a live legacy Page without consuming selection, changing subscriptions or stopping replies', async () => {
    const selection = await authorize(); meta.mockClear();
    vi.stubEnv('MESSENGER_PAGE_ID_ALPHA', 'page-a'); vi.stubEnv('MESSENGER_PAGE_ACCESS_TOKEN_ALPHA', 'synthetic-legacy-token');
    const response = await post({ storeId: 'a', action: 'connect', pageId: 'page-a' });
    expect(response.status).toBe(409); expect(await response.json()).toEqual({ error: '此粉專已有 Messenger 服務，請先驗證新授權，現有服務仍維持運作', code: 'LEGACY_MESSENGER_MIGRATION_REQUIRED' });
    expect(state.cookie).toBe(selection); expect(await count('StoreChannelAuthorization')).toBe(1);
    expect(await count('StoreChannelConnection')).toBe(0); expect(await count('MessengerManagedPage')).toBe(0); expect(meta).not.toHaveBeenCalled();
    await incoming('ordinary question'); expect(state.runtime).toHaveBeenCalledOnce();
  });
  it('leaves all five existing current-App subscription fields untouched when requirements are met', async () => {
    const selection = await authorize();
    const fields = ['message_deliveries', 'messages', 'messaging_optins', 'messaging_postbacks', 'messaging_referrals'];
    meta.mockResolvedValueOnce(Response.json({ data: [{ id: 'synthetic-app', subscribed_fields: fields }] }));
    await connectMessengerPage(selection, 'a', 'owner-a', 'page-a');
    expect(calls('/subscribed_apps')).toHaveLength(1); expect(calls('/subscribed_apps')[0][1]?.method).not.toBe('POST');
    expect(channelStatus(await readChannelConnection('a'))?.accountId).toBe('page-a');
  });
  it('adds required fields to this App while preserving its other fields and excluding other Apps', async () => {
    const selection = await authorize();
    meta.mockResolvedValueOnce(Response.json({ data: [{ id: 'other-app', subscribed_fields: ['feed', 'messages', 'messaging_postbacks'] }, { id: 'synthetic-app', subscribed_fields: ['message_deliveries', 'messaging_referrals'] }] }));
    await connectMessengerPage(selection, 'a', 'owner-a', 'page-a');
    const request = calls('/subscribed_apps').find(([, init]) => init?.method === 'POST')!;
    expect((request[1]?.body as URLSearchParams).get('subscribed_fields')).toBe('message_deliveries,messaging_referrals,messages,messaging_postbacks');
  });
  it.each([{ data: [{ id: 'synthetic-app' }] }, { data: [{ id: 'synthetic-app', subscribed_fields: ['invalid,field'] }] }, { data: [], paging: { next: 'https://attacker.invalid' } }, { success: true }, { data: [{ id: 'synthetic-app', subscribed_fields: [] }, { id: 'synthetic-app', subscribed_fields: [] }] }])('fails closed on unreadable or incomplete subscriptions: %j', async result => {
    const selection = await authorize(); meta.mockResolvedValueOnce(Response.json(result));
    await expect(connectMessengerPage(selection, 'a', 'owner-a', 'page-a')).rejects.toThrow();
    expect(calls('/subscribed_apps')).toHaveLength(1); expect(calls('/subscribed_apps')[0][1]?.method).not.toBe('POST');
    expect(channelStatus(await readChannelConnection('a'))).toBeNull();
  });
  it('rejects submitted login credentials and cross-origin callbacks without state or Meta calls', async () => {
    expect((await post({ storeId: 'a', action: 'authorize', email: 'synthetic@example.invalid', password: 'synthetic-password' })).status).toBe(400);
    vi.stubEnv('MESSENGER_OAUTH_REDIRECT_URI', 'https://other.invalid/api/store-channels/messenger/callback');
    expect((await post({ storeId: 'a', action: 'authorize' })).status).toBe(400);
    expect((await redirect('unused-state')).status).toBe(503);
    expect(await count('StoreChannelAuthorization')).toBe(0);
    expect(meta).not.toHaveBeenCalled();
  });
  it('completes OAuth, scopes return to the store, consumes state and never returns page tokens', async () => {
    const stateId = await begin(); expect(stateId).toMatch(/^[a-f0-9]{64}$/);
    expect((await redirect(stateId)).status).toBe(303); expect(state.cookie).not.toBe(stateId);
    const response = await post({ storeId: 'a', action: 'pages' }); expect(await response.json()).toEqual({ pages: [{ id: 'page-a', name: '測試粉專' }] });
    const text = JSON.stringify((await db.query('SELECT payload FROM "StoreChannelAuthorization"')).rows); expect(text).not.toContain('synthetic-page-token'); expect(text).not.toContain('synthetic-user-token');
    expect((await redirect(stateId)).headers.get('location')).toContain('messenger=failed'); expect(calls('/oauth/access_token')).toHaveLength(1);
  });
  it.each(['cookie', 'actor', 'store', 'expiry', 'cancel'])('rejects callback %s mismatch without exchanging credentials', async kind => {
    const id = await begin();
    if (kind === 'cookie') state.cookie = 'other';
    if (kind === 'actor') state.actor = 'other-owner';
    if (kind === 'store') state.store = 'b';
    if (kind === 'expiry') await db.query(`UPDATE "StoreChannelAuthorization" SET "expiresAt"=NOW()-INTERVAL '1 second'`);
    const response = await redirect(id, kind === 'cancel' ? 'error=access_denied' : undefined);
    expect(response.headers.get('location')).toContain('messenger=failed'); expect(meta).not.toHaveBeenCalled();
  });
  it('does not repeat a failed token exchange with the consumed state', async () => {
    const id = await begin(); meta.mockResolvedValueOnce(Response.json({ error: { message: 'private-provider-error' } }, { status: 400 }));
    expect((await redirect(id)).headers.get('location')).toContain('messenger=failed');
    expect((await redirect(id)).headers.get('location')).toContain('messenger=failed'); expect(meta).toHaveBeenCalledOnce();
  });
  it('bounds malformed or repeated provider pagination without fetching provider-supplied URLs', async () => {
    const id = await begin(); meta.mockResolvedValueOnce(Response.json({ access_token: 'synthetic-user-token' }));
    meta.mockImplementation(async (url: string | URL) => new URL(String(url)).pathname.endsWith('/me') ? Response.json({ id: '1234567890123' }) : Response.json({ data: [], paging: { next: 'https://attacker.invalid/?access_token=secret', cursors: { after: 'repeated' } } }));
    expect((await redirect(id)).headers.get('location')).toContain('messenger=failed'); expect(meta).toHaveBeenCalledTimes(4); expect(await count('StoreChannelAuthorization')).toBe(0);
  });
  it('cannot select a page absent from the authorized list or another store authorization', async () => {
    await authorize(); expect((await post({ storeId: 'a', action: 'connect', pageId: 'page-unmanaged' })).status).toBe(400);
    state.store = 'b'; expect((await post({ storeId: 'b', action: 'connect', pageId: 'page-a' })).status).toBe(400); expect(calls('/subscribed_apps')).toHaveLength(0);
  });
  it('consumes page selection before subscription, including concurrent and replay requests', async () => {
    const selection = await authorize(); const results = await Promise.allSettled([connectMessengerPage(selection, 'a', 'owner-a', 'page-a'), connectMessengerPage(selection, 'a', 'owner-a', 'page-a')]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1); expect(calls('/subscribed_apps')).toHaveLength(2); expect(await count('StoreChannelConnection')).toBe(1);
    await expect(connectMessengerPage(selection, 'a', 'owner-a', 'page-a')).rejects.toThrow(); expect(calls('/subscribed_apps')).toHaveLength(2);
  });
  it('keeps connection disabled and consumes selection on Meta subscription rejection', async () => {
    const selection = await authorize(); meta.mockResolvedValueOnce(Response.json({ error: {} }, { status: 403 }));
    await expect(connectMessengerPage(selection, 'a', 'owner-a', 'page-a')).rejects.toThrow();
    expect(channelStatus(await readChannelConnection('a'))).toBeNull(); expect((await readChannelConnection('a'))!.credential.pending).toBe(true);
    expect(JSON.stringify((await readChannelConnection('a'))!.credential)).not.toContain('ciphertext'); expect(await count('StoreChannelAuthorization')).toBe(0);
  });
  it('requires a signed real test delivery before enable; ordinary messages never invoke AI', async () => {
    const row = await connect(); expect((await post({ storeId: 'a', action: 'enable', revision: row.revision })).status).toBe(422);
    const result = await post({ storeId: 'a', action: 'test', revision: row.revision }); const { code } = await result.json();
    expect(JSON.stringify(await readChannelConnection('a'))).not.toContain(code);
    expect((await incoming(code, false)).status).toBe(401); expect(calls('/messages')).toHaveLength(0);
    await incoming('ordinary question'); expect(state.runtime).not.toHaveBeenCalled();
    await incoming(code); expect(calls('/messages')).toHaveLength(1); expect((await readChannelConnection('a'))?.verifiedAt).not.toBeNull();
    expect((await post({ storeId: 'a', action: 'enable', revision: row.revision })).status).toBe(200);
    expect((await readChannelConnection('a'))?.enabled).toBe(true); expect(state.runtime).not.toHaveBeenCalled();
  });
  it('claims test delivery atomically for duplicate signed webhook events', async () => {
    const row = await connect(); const code = await beginMessengerTest('a', row.revision);
    await Promise.all([incoming(code), incoming(code)]); expect(calls('/messages')).toHaveLength(1); expect((await readChannelConnection('a'))?.verifiedAt).not.toBeNull();
  });
  it('does not verify rejected sends and allows retry of the same unexpired code', async () => {
    const row = await connect(); const code = await beginMessengerTest('a', row.revision);
    meta.mockResolvedValueOnce(Response.json({ error: {} }, { status: 400 })); await incoming(code);
    expect((await readChannelConnection('a'))?.verifiedAt).toBeNull(); await incoming(code); expect((await readChannelConnection('a'))?.verifiedAt).not.toBeNull();
  });
  it('ignores expired codes, rejects stale revisions and fences in-flight verification after disable', async () => {
    const row = await connect(); const code = await beginMessengerTest('a', row.revision);
    await db.query(`UPDATE "StoreChannelConnection" SET "testExpiresAt"=NOW()-INTERVAL '1 second'`); await incoming(code); expect(calls('/messages')).toHaveLength(0);
    expect((await post({ storeId: 'a', action: 'disable', revision: row.revision })).status).toBe(200);
    expect((await post({ storeId: 'a', action: 'test', revision: row.revision })).status).toBe(400); expect((await post({ storeId: 'a', action: 'enable', revision: row.revision })).status).toBe(409);
  });
  it('routes legacy environment pages only when no new connection exists; disabled binding wins', async () => {
    vi.stubEnv('MESSENGER_PAGE_ID_ALPHA', 'page-a'); vi.stubEnv('MESSENGER_PAGE_ACCESS_TOKEN_ALPHA', 'synthetic-legacy-token');
    await incoming('ordinary question'); expect(state.runtime).toHaveBeenCalledOnce(); state.runtime.mockClear();
    vi.stubEnv('MESSENGER_PAGE_ID_ALPHA', ''); await connect();
    vi.stubEnv('MESSENGER_PAGE_ID_ALPHA', 'page-a'); await incoming('ordinary question'); expect(state.runtime).not.toHaveBeenCalled();
    await db.exec('TRUNCATE "StoreChannelConnection"'); await incoming('ordinary question'); expect(state.runtime).not.toHaveBeenCalled();
  });
  it('requires a positive Meta subscription acknowledgement, even for HTTP 200', async () => {
    const selection = await authorize(); meta.mockResolvedValueOnce(Response.json({ data: [] })).mockResolvedValueOnce(Response.json({ success: false }));
    await expect(connectMessengerPage(selection, 'a', 'owner-a', 'page-a')).rejects.toThrow(); expect(channelStatus(await readChannelConnection('a'))).toBeNull();
  });
  it('checks the returned page identity before enabling a verified connection', async () => {
    const row = await connect(); const code = await beginMessengerTest('a', row.revision); await incoming(code);
    meta.mockResolvedValueOnce(Response.json({ id: 'different-page' }));
    expect((await post({ storeId: 'a', action: 'enable', revision: row.revision })).status).toBe(422); expect((await readChannelConnection('a'))?.enabled).toBe(false);
  });
  it('revokes an outstanding test code when disabled', async () => {
    const row = await connect(); const code = await beginMessengerTest('a', row.revision);
    await post({ storeId: 'a', action: 'disable', revision: row.revision }); await incoming(code);
    expect(calls('/messages')).toHaveLength(0); expect((await readChannelConnection('a'))?.verifiedAt).toBeNull();
  });
  it('does not verify an in-flight delivery after a concurrent disable', async () => {
    const row = await connect(); const code = await beginMessengerTest('a', row.revision);
    let release!: (response: Response) => void; let started!: () => void;
    const sending = new Promise<void>(resolve => { started = resolve; });
    meta.mockImplementationOnce(() => { started(); return new Promise<Response>(resolve => { release = resolve; }); });
    const delivery = incoming(code); await sending;
    await post({ storeId: 'a', action: 'disable', revision: row.revision }); release(Response.json({ message_id: 'accepted-before-disable' })); await delivery;
    const current = await readChannelConnection('a'); expect(current?.enabled).toBe(false); expect(current?.verifiedAt).toBeNull();
  });
  it('invalidates an older code when a new test starts and prevents token transplantation', async () => {
    const row = await connect(); const oldCode = await beginMessengerTest('a', row.revision); const newCode = await beginMessengerTest('a', row.revision);
    await incoming(oldCode); expect(calls('/messages')).toHaveLength(0); await incoming(newCode); expect(calls('/messages')).toHaveLength(1);
    expect(() => connectionToken({ ...row, storeId: 'b' })).toThrow(); expect(() => connectionToken({ ...row, accountId: 'other-page' })).toThrow();
  });
  it('cannot authorize or replace a currently enabled connection', async () => {
    const row = await connect(); const code = await beginMessengerTest('a', row.revision); await incoming(code);
    await post({ storeId: 'a', action: 'enable', revision: row.revision });
    const selection = await authorize(); const prior = calls('/subscribed_apps').length;
    await expect(connectMessengerPage(selection, 'a', 'owner-a', 'page-a')).rejects.toThrow(); expect(calls('/subscribed_apps')).toHaveLength(prior);
  });
  it('cannot enable a stale verification while a replacement test starts', async () => {
    const row = await connect(); const code = await beginMessengerTest('a', row.revision); await incoming(code);
    let release!: (response: Response) => void; let started!: () => void;
    const checking = new Promise<void>(resolve => { started = resolve; });
    meta.mockImplementationOnce(() => { started(); return new Promise<Response>(resolve => { release = resolve; }); });
    const enable = post({ storeId: 'a', action: 'enable', revision: row.revision }); await checking;
    await beginMessengerTest('a', row.revision); release(Response.json({ id: 'page-a' }));
    expect((await enable).status).toBe(409); expect((await readChannelConnection('a'))?.enabled).toBe(false);
  });
  it('drops a pending runtime reply after a concurrent channel disable', async () => {
    const row = await connect(); const code = await beginMessengerTest('a', row.revision); await incoming(code);
    await post({ storeId: 'a', action: 'enable', revision: row.revision }); const enabled = (await readChannelConnection('a'))!;
    let finish!: () => void; let started!: () => void;
    const handling = new Promise<void>(resolve => { started = resolve; });
    state.runtime.mockImplementationOnce(() => { started(); return new Promise(resolve => { finish = () => resolve({ handled: true, messages: [{ type: 'text', text: 'synthetic reply' }] }); }); });
    const event = incoming('ordinary question'); await handling;
    await post({ storeId: 'a', action: 'disable', revision: enabled.revision }); finish(); await event;
    expect(calls('/messages')).toHaveLength(1); // only the earlier test reply
  });
  it('does not disclose encrypted credentials in status or audit responses', async () => {
    await connect(); const response = await post({ storeId: 'a', action: 'status' }); const data = await response.json();
    expect(data.connection).toEqual({ accountId: 'page-a', accountName: '測試粉專', enabled: false, verified: false, revision: expect.any(String) });
    expect(JSON.stringify(state.audit.mock.calls)).not.toContain('synthetic-page-token');
  });
  it('revokes only the signed subject across stores, erases credentials and blocks legacy-token sends', async () => {
    const row = await connect();
    await db.query(`UPDATE "StoreChannelConnection" SET enabled=true,"verifiedAt"=NOW()`);
    await db.query(`INSERT INTO "StoreChannelConnection" ("storeId",provider,"accountId","accountName",credential,revision,enabled) VALUES ('b','MESSENGER','page-b','other owner',$1::jsonb,'other',true)`, [JSON.stringify({ ...sealChannelValue({ storeId: 'b', accountId: 'page-b', token: 'other-owner-token' }), subjectKey: messengerAuthorizationSubject('987654321'), grantedAt: Date.now() })]);
    const pending = await authorize();
    const response = await deauthorize(lifecycleRequest()); expect(response.status).toBe(200);
    const revoked = (await readChannelConnection('a'))!;
    expect(revoked.enabled).toBe(false); expect(revoked.testHash).toBeNull(); expect(revoked.verifiedAt).toBeNull(); expect(revoked.revision).not.toBe(row.revision);
    expect(JSON.stringify(revoked.credential)).not.toContain('ciphertext'); expect(revoked.accountName).toBe('已撤銷授權');
    expect(() => connectionToken(revoked)).toThrow(); expect((await readChannelConnection('b'))!.enabled).toBe(true);
    expect(connectionToken((await readChannelConnection('b'))!)).toBe('other-owner-token');
    expect(await count('StoreChannelAuthorization')).toBe(0);
    await expect(connectMessengerPage(pending, 'a', 'owner-a', 'page-a')).rejects.toThrow();
    expect((await post({ storeId: 'a', action: 'status' })).status).toBe(200);
    expect(await (await post({ storeId: 'a', action: 'status' })).json()).toEqual({ connection: null, migration: null });
    const before = calls('/messages').length;
    expect(await sendMessengerMessages({ pageId: 'page-a', pageAccessToken: 'legacy-token', recipientId: 'test', messages: [{ text: 'must not send' }] })).toMatchObject({ success: false });
    expect(await sendMessengerUtilityTemplate({ pageId: 'page-a', pageAccessToken: 'legacy-token', recipientId: 'test', template: { name: 'test', language: 'zh_TW', parameters: [] } })).toEqual({ success: false, failureCode: 'FAILED_AUTHORIZATION_INACTIVE' });
    await incoming('ordinary message'); expect(state.runtime).not.toHaveBeenCalled(); expect(calls('/messages')).toHaveLength(before);
    expect((await post({ storeId: 'a', action: 'test', revision: revoked.revision })).status).toBe(400);
  });
  it('never revives a revoked legacy Page after the store reconnects to a different Page', async () => {
    await connect(); expect((await deauthorize(lifecycleRequest())).status).toBe(200);
    vi.stubEnv('MESSENGER_PAGE_ID_ALPHA', 'page-a'); vi.stubEnv('MESSENGER_PAGE_ACCESS_TOKEN_ALPHA', 'legacy-token');
    // Another manager grants a different Page; old Page routing must stay blocked.
    const original = meta.getMockImplementation()! as (url: string | URL, init?: RequestInit) => Promise<Response>;
    meta.mockImplementation(async (url: string | URL, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith('/me')) return Response.json({ id: '987654321' });
      if (path.endsWith('/me/accounts')) return Response.json({ data: [{ id: 'page-new', name: '新粉專', access_token: 'new-token', tasks: ['MESSAGING'] }] });
      return original(url, init);
    });
    await authorize(); expect((await post({ storeId: 'a', action: 'connect', pageId: 'page-new' })).status).toBe(200);
    expect((await readChannelConnection('a'))!.accountId).toBe('page-new');
    expect(connectionToken((await readChannelConnection('a'))!)).toBe('new-token');
    expect(await count('MessengerManagedPage')).toBe(2);
    const before = calls('/messages').length;
    await incoming('ordinary question'); expect(state.runtime).not.toHaveBeenCalled();
    expect(await sendMessengerMessages({ pageId: 'page-a', pageAccessToken: 'legacy-token', recipientId: 'test', messages: [{ text: 'must not send' }] })).toMatchObject({ success: false });
    expect(await sendMessengerUtilityTemplate({ pageId: 'page-a', pageAccessToken: 'legacy-token', recipientId: 'test', template: { name: 'test', language: 'zh_TW', parameters: [] } })).toEqual({ success: false, failureCode: 'FAILED_AUTHORIZATION_INACTIVE' });
    expect(calls('/messages')).toHaveLength(before);
  });
  it('does not revoke a newly granted connection when an older signed callback is replayed', async () => {
    await connect(); const revision = (await readChannelConnection('a'))!.revision;
    const past = Math.floor(Date.now() / 1000) - 30;
    expect((await deauthorize(lifecycleRequest(false, past))).status).toBe(200);
    expect((await deauthorize(lifecycleRequest(false, past))).status).toBe(200);
    expect((await readChannelConnection('a'))!.revision).toBe(revision);
    expect(connectionToken((await readChannelConnection('a'))!)).toBe('synthetic-page-token');
  });
  it('permits fresh official reauthorization after a prior revocation', async () => {
    expect((await deauthorize(lifecycleRequest(false, Math.floor(Date.now() / 1000) - 30))).status).toBe(200);
    await connect(); expect(connectionToken((await readChannelConnection('a'))!)).toBe('synthetic-page-token');
  });
  it('prevents OAuth from restoring a selection when revocation arrives during the exchange', async () => {
    const id = await begin(); const original = meta.getMockImplementation()! as (url: string | URL, init?: RequestInit) => Promise<Response>;
    meta.mockImplementation(async (url: string | URL, init?: RequestInit) => {
      if (new URL(String(url)).pathname.endsWith('/me/accounts')) expect((await deauthorize(lifecycleRequest())).status).toBe(200);
      return original(url, init);
    });
    expect((await redirect(id)).headers.get('location')).toContain('messenger=failed');
    expect(await count('StoreChannelAuthorization')).toBe(0); expect(await count('StoreChannelConnection')).toBe(0);
  });
  it('prevents connection persistence when revocation arrives during subscription', async () => {
    const selection = await authorize(); const original = meta.getMockImplementation()! as (url: string | URL, init?: RequestInit) => Promise<Response>;
    meta.mockImplementation(async (url: string | URL, init?: RequestInit) => {
      if (new URL(String(url)).pathname.endsWith('/subscribed_apps') && init?.method === 'POST') {
        const pending = (await readChannelConnection('a'))!;
        expect(pending.credential.pending).toBe(true); expect(() => connectionToken(pending)).toThrow();
        expect(await sendMessengerMessages({ pageId: 'page-a', pageAccessToken: 'legacy-token', recipientId: 'test', messages: [{ text: 'must not send' }] })).toMatchObject({ success: false });
        vi.stubEnv('MESSENGER_PAGE_ID_ALPHA', 'page-a'); vi.stubEnv('MESSENGER_PAGE_ACCESS_TOKEN_ALPHA', 'legacy-token');
        await incoming('ordinary message'); expect(state.runtime).not.toHaveBeenCalled();
        expect((await deauthorize(lifecycleRequest())).status).toBe(200);
      }
      return original(url, init);
    });
    await expect(connectMessengerPage(selection, 'a', 'owner-a', 'page-a')).rejects.toThrow();
    const revoked = (await readChannelConnection('a'))!;
    expect(revoked.credential.revoked).toBe(true); expect(channelStatus(revoked)).toBeNull();
    expect(await count('StoreChannelAuthorization')).toBe(0); expect(calls('/messages')).toHaveLength(0);
  });
  it('returns a stable deletion receipt only after committed cleanup, with a private human-readable status', async () => {
    await connect(); const issued = Math.floor(Date.now() / 1000);
    const response = await deleteMetaData(lifecycleRequest(true, issued)); expect(response.status).toBe(200);
    const body = await response.json(); expect(body.confirmation_code).toMatch(/^[a-f0-9]{64}$/);
    expect(new URL(body.url).origin).toBe('https://www.steamfoot.com'); expect(JSON.stringify(body)).not.toContain('1234567890123');
    const again = await deleteMetaData(lifecycleRequest(true, issued)); expect(await again.json()).toEqual(body); expect(await count('MetaDataDeletionReceipt')).toBe(1);
    const status = await deletionStatus(new Request(body.url)); expect(status.status).toBe(200); expect(status.headers.get('cache-control')).toBe('no-store');
    expect(await status.text()).toContain('已完成');
    expect((await deletionStatus(new Request('https://www.steamfoot.com/status?code=' + 'a'.repeat(64)))).status).toBe(404);
    expect((await deletionStatus(new Request(body.url + '&code=other'))).status).toBe(404);
  });
  it('rolls back revocation and never acknowledges deletion when receipt persistence fails', async () => {
    await connect(); const before = (await readChannelConnection('a'))!;
    await db.exec(`CREATE FUNCTION reject_meta_receipt_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic write failure'; END $$; CREATE TRIGGER reject_meta_receipt_test BEFORE INSERT ON "MetaDataDeletionReceipt" FOR EACH ROW EXECUTE FUNCTION reject_meta_receipt_test();`);
    try {
      expect((await deleteMetaData(lifecycleRequest(true))).status).toBe(503);
      expect(await count('MetaDataDeletionReceipt')).toBe(0);
      expect((await readChannelConnection('a'))!.revision).toBe(before.revision);
      expect(connectionToken((await readChannelConnection('a'))!)).toBe('synthetic-page-token');
    } finally { await db.exec('DROP TRIGGER reject_meta_receipt_test ON "MetaDataDeletionReceipt"; DROP FUNCTION reject_meta_receipt_test();'); }
  });
  it('rejects unsigned or wrong-app callbacks without modifying grants or returning deletion receipts', async () => {
    await connect(); const revision = (await readChannelConnection('a'))!.revision;
    expect((await deauthorize(lifecycleRequest(false, undefined, undefined, 'other-app-secret'))).status).toBe(401);
    expect((await deleteMetaData(new Request('https://www.steamfoot.com/callback', { method: 'POST', body: 'user_id=1234567890123' }))).status).toBe(401);
    expect((await readChannelConnection('a'))!.revision).toBe(revision); expect(await count('MetaDataDeletionReceipt')).toBe(0);
    vi.stubEnv('MESSENGER_APP_SECRET', ''); expect((await deauthorize(lifecycleRequest())).status).toBe(503);
  });
  it('stops subsequent messages in a batch when revocation arrives during the first transport', async () => {
    await connect(); await db.query('UPDATE "StoreChannelConnection" SET enabled=true');
    const original = meta.getMockImplementation()! as (url: string | URL, init?: RequestInit) => Promise<Response>;
    meta.mockImplementation(async (url: string | URL, init?: RequestInit) => {
      if (new URL(String(url)).pathname.endsWith('/messages')) expect((await deauthorize(lifecycleRequest())).status).toBe(200);
      return original(url, init);
    });
    const result = await sendMessengerMessages({ pageId: 'page-a', pageAccessToken: 'synthetic-page-token', recipientId: 'test', messages: [{ text: 'already in transport' }, { text: 'must not send' }] });
    expect(result.success).toBe(false); expect(calls('/messages')).toHaveLength(1);
  });
});

it('keeps public replies separate from verified transport and rejects stale changes', async () => {
  const row = await connect();
  await db.query('UPDATE "StoreChannelConnection" SET enabled=true,"verifiedAt"=NOW()');
  const params = { storeId: 'a', action: 'ai-on', revision: row.revision };
  expect((await post(params)).status).toBe(403);
  vi.stubEnv('MESSENGER_ONBOARDING_RELEASE', 'public');
  vi.stubEnv('MESSENGER_AI_RELEASE', 'public');
  const subscriptions = (fields: string[]) => Response.json({ data: [{ id: 'synthetic-app', subscribed_fields: fields }] });
  meta.mockResolvedValueOnce(subscriptions(['messages', 'messaging_postbacks']));
  expect((await post(params)).status).toBe(422);
  meta.mockResolvedValueOnce(subscriptions(['messages', 'messaging_postbacks', 'message_echoes']));
  expect((await post(params)).status).toBe(200);
  const active = (await readChannelConnection('a'))!;
  expect(channelStatus(active)?.aiEnabled).toBe(true);
  expect((await post(params)).status).toBe(409);
  expect((await post({ ...params, action: 'ai-off', revision: active.revision })).status).toBe(200);
  expect(channelStatus(await readChannelConnection('a'))).toMatchObject({ enabled: true, verified: true });
  expect(channelStatus(await readChannelConnection('a'))?.aiEnabled).toBeFalsy();
});
