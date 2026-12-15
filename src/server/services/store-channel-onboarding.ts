import 'server-only';
import { BRAND_REVIEW_PAGE, brandReviewScope } from '@/lib/messenger-brand-review';
import type { MessengerAuthorizationReader } from '@/lib/messenger-delivery-authorization';
import { z } from 'zod';
import { sealChannelValue, openChannelValue, connectionToken, type ChannelConnection, type Envelope } from '@/lib/store-channel-credentials';
export { sealChannelValue, connectionToken, type ChannelConnection } from '@/lib/store-channel-credentials';
import { randomBytes, randomUUID } from 'node:crypto';
import { prisma } from '@/lib/db';
import { hashDigitalButlerSensitiveValue } from '@/lib/digital-butler-crypto';
import { requireWritablePermission } from '@/lib/permissions';
import { resolveWriteStoreId } from '@/lib/store';
import { requireStoreFeature } from '@/lib/feature-gate';
import { FEATURES } from '@/lib/feature-flags';
import { isPreviewExternalIntegrationBlocked } from '@/lib/runtime-env';
import { sendMessengerMessages } from '@/lib/messenger';
import { assertMessengerGrant, isMessengerGrantActive, messengerGrant } from '@/server/services/messenger-authorization-lifecycle';

type Page = { id: string; name: string; access_token: string; tasks: string[] };
export const CHANNEL_RETURN_PATH = '/hq/dashboard/settings/ai-butler';
export const CHANNEL_COOKIE = 'messenger-authorization';

export async function authorizeChannelStore(expectedStoreId: string) {
  const user = await requireWritablePermission('business_hours.manage');
  const storeId = await resolveWriteStoreId(user);
  if (storeId !== expectedStoreId) throw Error('門市已切換，請重新開啟設定');
  await requireStoreFeature(storeId, FEATURES.AI_BUTLER);
  if (process.env.MESSENGER_ONBOARDING_RELEASE === 'public') {
    await requireStoreFeature(storeId, FEATURES.MESSENGER_AI);
  }
  return user;
}
export function messengerOnboardingReady(storeId: string, userId: string) {
  const release = process.env.MESSENGER_ONBOARDING_RELEASE;
  const includes = (key: string, value: string) => Boolean(value) && (process.env[key] ?? '').split(',').map(id => id.trim()).includes(value);
  const allowed = release === 'public' || (release === 'review'
    && includes('MESSENGER_ONBOARDING_REVIEW_STORE_IDS', storeId)
    && includes('MESSENGER_ONBOARDING_REVIEW_USER_IDS', userId));
  return allowed && Boolean(process.env.MESSENGER_APP_ID && process.env.MESSENGER_APP_SECRET && process.env.MESSENGER_LOGIN_CONFIG_ID && process.env.MESSENGER_OAUTH_REDIRECT_URI && process.env.DIGITAL_BUTLER_ENCRYPTION_KEY) && !isPreviewExternalIntegrationBlocked();
}
export async function messengerGraph<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  if (isPreviewExternalIntegrationBlocked()) throw Error('此環境尚未開放外部連線測試');
  const version = process.env.MESSENGER_GRAPH_API_VERSION?.trim() || 'v23.0';
  const response = await fetch(`https://graph.facebook.com/${version}/${path}`, {
    ...init, headers: { authorization: `Bearer ${token}`, ...init?.headers }, cache: 'no-store', signal: AbortSignal.timeout(10000),
  });
  const data = await response.json();
  if (!response.ok || data.error) throw Error('Meta 授權或連線失敗，請重新授權後再試');
  return data as T;
}
export async function readChannelConnection(storeId: string, reader: MessengerAuthorizationReader = prisma) {
  const rows = await reader.$queryRaw<ChannelConnection[]>`SELECT * FROM "StoreChannelConnection" WHERE "storeId"=${storeId} AND "provider"='MESSENGER'`;
  return rows[0] ?? null;
}
export function channelStatus(row: ChannelConnection | null) {
  return row && !row.credential.revoked && !row.credential.pending ? { ...(row.credential.aiEnabled === true && row.enabled ? { aiEnabled: true } : {}), accountId: row.accountId, accountName: row.accountName, enabled: row.enabled, verified: Boolean(row.verifiedAt), revision: row.revision } : null;
}
async function authorizedSelection(id: string, storeId: string, userId: string) {
  const rows = await prisma.$queryRaw<Array<{ payload: Envelope | null }>>`SELECT "payload" FROM "StoreChannelAuthorization" WHERE "id"=${id} AND "storeId"=${storeId} AND "userId"=${userId} AND "expiresAt">NOW()`;
  const payload = rows[0]?.payload;
  if (!payload) return null;
  const grant = messengerGrant(payload);
  if (!(await isMessengerGrantActive(grant))) throw Error('粉專授權已撤銷，請重新授權');
  return { pages: openChannelValue<Page[]>(payload), grant };
}
export async function listAuthorizedPages(id: string, storeId: string, userId: string): Promise<Page[]> {
  return (await authorizedSelection(id, storeId, userId))?.pages ?? [];
}
export async function connectMessengerPage(id: string, storeId: string, userId: string, pageId: string) {
  if (!messengerOnboardingReady(storeId, userId)) throw Error('MESSENGER_ONBOARDING_UNAVAILABLE');
  if (pageId === BRAND_REVIEW_PAGE || (process.env.MESSENGER_BRAND_REVIEW_PSID &&
      process.env.MESSENGER_ONBOARDING_RELEASE === 'review')) {
    const scope = brandReviewScope();
    if (pageId !== BRAND_REVIEW_PAGE || !scope || scope.store !== storeId || scope.user !== userId) throw Error('MESSENGER_ONBOARDING_UNAVAILABLE');
  }
  const selection = await authorizedSelection(id, storeId, userId);
  const page = selection?.pages.find(page => page.id === pageId && (page.tasks.includes('MESSAGING') || page.tasks.includes('MANAGE')));
  if (!page || !selection) throw Error('粉專授權已失效，請重新授權');
  // A live environment binding needs a separately reviewed migration. Never
  // install a disabled routing barrier over an existing production service.
  const legacy = Object.keys(process.env).some(key => key.startsWith('MESSENGER_PAGE_ID_')
    && process.env[key]?.trim() === page.id
    && Boolean(process.env[key.replace('MESSENGER_PAGE_ID_', 'MESSENGER_PAGE_ACCESS_TOKEN_')]?.trim()));
  if (legacy) {
    const managed = await prisma.$queryRaw<Array<{ accountId: string }>>`SELECT "accountId" FROM "MessengerManagedPage" WHERE "accountId"=${page.id}`;
    if (!managed.length) throw Error('LEGACY_MESSENGER_MIGRATION_REQUIRED');
  }
  const existing = await readChannelConnection(storeId);
  if (existing?.enabled) throw Error('請先停用目前 Messenger 再重新連接');
  // Consume selection before any external side effect; replay must not call Meta.
  const claimed = await prisma.$executeRaw`DELETE FROM "StoreChannelAuthorization" WHERE "id"=${id} AND "userId"=${userId} AND "storeId"=${storeId} AND "expiresAt">NOW()`;
  if (claimed !== 1) throw Error('授權已使用，請重新授權');
  // Reserve only a disabled routing barrier, never a token, before the external side effect.
  // Revocation during subscription can then tombstone the Page and prevent legacy fallback.
  const reservedRevision = randomUUID();
  const pending = { pending: true, ...selection.grant };
  await prisma.$transaction(async tx => {
    await assertMessengerGrant(tx, selection.grant);
    await tx.$executeRaw`INSERT INTO "MessengerManagedPage" ("accountId") VALUES (${page.id}) ON CONFLICT DO NOTHING`;
    const saved = await tx.$executeRaw`INSERT INTO "StoreChannelConnection" ("storeId","provider","accountId","accountName","credential","revision") VALUES (${storeId},'MESSENGER',${page.id},'連接尚未完成',${JSON.stringify(pending)}::jsonb,${reservedRevision}) ON CONFLICT ("storeId","provider") DO UPDATE SET "accountId"=EXCLUDED."accountId","accountName"=EXCLUDED."accountName","credential"=EXCLUDED."credential","verifiedAt"=NULL,"testHash"=NULL,"testExpiresAt"=NULL,"revision"=EXCLUDED."revision" WHERE NOT "StoreChannelConnection"."enabled" AND "StoreChannelConnection"."revision"=${existing?.revision ?? null}`;
    if (saved !== 1) throw Error('連接狀態已更新，請重新授權');
  });
  await ensureMessengerSubscriptions(page.id, page.access_token);
  const credential = { ...sealChannelValue({ storeId, accountId: page.id, token: page.access_token }), ...selection.grant };
  await prisma.$transaction(async tx => {
    await assertMessengerGrant(tx, selection.grant);
    const saved = await tx.$executeRaw`UPDATE "StoreChannelConnection" SET "accountName"=${page.name},"credential"=${JSON.stringify(credential)}::jsonb,"revision"=${randomUUID()} WHERE "storeId"=${storeId} AND "provider"='MESSENGER' AND "revision"=${reservedRevision} AND NOT "enabled" AND "credential"->>'pending'='true'`;
    if (saved !== 1) throw Error("請先停用目前 Messenger 再重新連接");
  });
}
/** Preserve this App's existing fields; never overwrite another App's subscription. */
export async function readMessengerSubscriptions(pageId: string, token: string) {
  const schema = z.object({
    data: z.array(z.object({ id: z.string().min(1), subscribed_fields: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,99}$/)).max(200).optional() })).max(100),
    paging: z.object({ next: z.string().optional() }).optional(),
  });
  const result = schema.parse(await messengerGraph<unknown>(`${encodeURIComponent(pageId)}/subscribed_apps?fields=id,subscribed_fields&limit=100`, token));
  // Do not guess absence if the current App might be on an unread page.
  if (result.paging?.next) throw Error('無法確認完整粉專訂閱，請稍後重試');
  const apps = result.data.filter(app => app.id === process.env.MESSENGER_APP_ID);
  if (apps.length > 1 || (apps.length === 1 && !apps[0].subscribed_fields)) throw Error('無法確認粉專訂閱內容');
  const existing = apps[0]?.subscribed_fields ?? [];
  return existing;
}
async function ensureMessengerSubscriptions(pageId: string, token: string) {
  const existing = await readMessengerSubscriptions(pageId, token);
  const required = process.env.MESSENGER_ONBOARDING_RELEASE === 'public'
    ? ['messages', 'messaging_postbacks', 'message_echoes', 'messaging_referrals']
    : pageId === BRAND_REVIEW_PAGE ? ['messages', 'messaging_postbacks', 'message_echoes']
    : ['messages', 'messaging_postbacks'];
  if (required.every(field => existing.includes(field))) return;
  const fields = [...new Set([...existing, ...required])];
  const subscription = await messengerGraph<{ success: boolean }>(`${encodeURIComponent(pageId)}/subscribed_apps`, token, { method: 'POST', body: new URLSearchParams({ subscribed_fields: fields.join(',') }) });
  if (subscription.success !== true) throw Error('Meta 未確認粉專訂閱成功，請重新授權');
}
export async function beginMessengerTest(storeId: string, revision: string) {
  const code = `STEAMFOOT-${randomBytes(12).toString('hex')}`;
  const hash = hashDigitalButlerSensitiveValue(code);
  const count = await prisma.$executeRaw`UPDATE "StoreChannelConnection" SET "testHash"=${hash},"testExpiresAt"=NOW()+INTERVAL '10 minutes',"verifiedAt"=NULL WHERE "storeId"=${storeId} AND "provider"='MESSENGER' AND "revision"=${revision} AND NOT "enabled" AND "credential"->>'revoked' IS DISTINCT FROM 'true' AND "credential"->>'pending' IS DISTINCT FROM 'true'`;
  if (count !== 1) throw Error('連線狀態已更新，請重新讀取');
  return code;
}
/** Called only after webhook signature verification. Tests never invoke the AI. */
export async function handleMessengerConnectionTest(row: ChannelConnection, text: string, senderId: string) {
  if (!row.testHash || !row.testExpiresAt || row.testExpiresAt.getTime() < Date.now() || hashDigitalButlerSensitiveValue(text) !== row.testHash) return false;
  const claimed = await prisma.$executeRaw`UPDATE "StoreChannelConnection" SET "testExpiresAt"=NULL WHERE "storeId"=${row.storeId} AND "provider"='MESSENGER' AND "revision"=${row.revision} AND "testHash"=${row.testHash} AND "testExpiresAt">NOW() AND NOT "enabled"`;
  if (claimed !== 1) return true;
  const delivery = await sendMessengerMessages({ pageId: row.accountId, pageAccessToken: connectionToken(row), recipientId: senderId, connectionTestRevision: row.revision, messages: [{ text: 'Messenger 收發測試成功。請回蒸管家後台確認並開啟服務。' }] });
  if (!delivery.success) {
    // Delivery was rejected: permit a retry while the original code is still valid.
    await prisma.$executeRaw`UPDATE "StoreChannelConnection" SET "testExpiresAt"=${row.testExpiresAt} WHERE "storeId"=${row.storeId} AND "provider"='MESSENGER' AND "revision"=${row.revision} AND "testHash"=${row.testHash} AND "testExpiresAt" IS NULL AND NOT "enabled"`;
    throw Error('Messenger 測試回覆未成功');
  }
  await prisma.$executeRaw`UPDATE "StoreChannelConnection" SET "verifiedAt"=NOW(),"testHash"=NULL,"testExpiresAt"=NULL WHERE "storeId"=${row.storeId} AND "provider"='MESSENGER' AND "revision"=${row.revision} AND "testHash"=${row.testHash} AND "testExpiresAt" IS NULL AND NOT "enabled"`;
  return true;
}
