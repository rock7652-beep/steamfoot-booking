import { BRAND_REVIEW_PAGE, brandReviewAI } from '@/lib/messenger-brand-review';
import { prepareLegacyMessengerMigration, completeLegacyMessengerMigration, readLegacyMessengerMigration, cancelLegacyMessengerMigration } from '@/server/services/messenger-legacy-migration';
import { cookies } from 'next/headers';
import { randomBytes, randomUUID } from 'node:crypto';
import { prisma } from '@/lib/db';
import { authorizeChannelStore, beginMessengerTest, CHANNEL_COOKIE, channelStatus, connectMessengerPage, listAuthorizedPages, messengerGraph, messengerOnboardingReady, readChannelConnection, connectionToken } from '@/server/services/store-channel-onboarding';
import { recordOperationAudit } from '@/server/services/operation-audit';
import { publicMessengerAvailable, messengerEntitled } from '@/server/services/messenger-public';
import { z } from 'zod';
import { messengerOAuthRedirect } from '@/lib/messenger-oauth-redirect';

export const dynamic = 'force-dynamic';
// This endpoint accepts channel operations only, never Facebook login credentials.
const inputSchema = z.object({
  storeId: z.string().min(1).max(200),
  action: z.enum(['ai-on', 'ai-off', 'authorize', 'pages', 'connect', 'test', 'enable', 'disable', 'status', 'prepare-migration', 'complete-migration', 'cancel-migration']),
  pageId: z.string().min(1).max(200).optional(),
  revision: z.string().min(1).max(200).optional(),
}).strict();
function respond(data: unknown, status = 200) { return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } }); }

export async function POST(request: Request) {
  try {
    if (request.headers.get('origin') !== new URL(request.url).origin) return respond({ error: '來源不符' }, 403);
    const parsed = inputSchema.safeParse(await request.json());
    if (!parsed.success) return respond({ error: '請使用粉專授權操作，勿傳送 Facebook 帳號或密碼' }, 400);
    const input = parsed.data;
    const user = await authorizeChannelStore(input.storeId);
    const storeId = input.storeId;
    if (['authorize', 'connect', 'test', 'enable', 'prepare-migration', 'complete-migration'].includes(input.action) && !messengerOnboardingReady(storeId, user.id)) return respond({ error: 'Messenger 自助連接尚未開放' }, 503);
    const jar = await cookies();
    if (input.action === 'authorize') {
      const redirectUri = messengerOAuthRedirect(request.url, process.env.MESSENGER_OAUTH_REDIRECT_URI);
      const id = randomBytes(32).toString('hex');
      await prisma.$executeRaw`DELETE FROM "StoreChannelAuthorization" WHERE "userId"=${user.id} AND ("storeId"=${storeId} OR "expiresAt"<NOW())`;
      await prisma.$executeRaw`INSERT INTO "StoreChannelAuthorization" ("id","storeId","userId","expiresAt") VALUES (${id},${storeId},${user.id},NOW()+INTERVAL '10 minutes')`;
      jar.set(CHANNEL_COOKIE, id, { httpOnly: true, secure: new URL(request.url).protocol === 'https:', sameSite: 'lax', path: '/', maxAge: 600 });
      const url = new URL(`https://www.facebook.com/${process.env.MESSENGER_GRAPH_API_VERSION || 'v23.0'}/dialog/oauth`);
      url.search = new URLSearchParams({ client_id: process.env.MESSENGER_APP_ID!, redirect_uri: redirectUri, config_id: process.env.MESSENGER_LOGIN_CONFIG_ID!, response_type: 'code', state: id }).toString();
      return respond({ url: url.toString() });
    }
    const id = jar.get(CHANNEL_COOKIE)?.value || '';
    if (input.action === 'status') {
      // A browser may return after the flow cookie has expired. Reclaim only
      // this authenticated actor/store's expired encrypted selections.
      await prisma.$executeRaw`DELETE FROM "StoreChannelAuthorization" WHERE "storeId"=${storeId} AND "userId"=${user.id} AND "expiresAt"<=NOW()`;
    }
    if (input.action === 'pages') {
      const pages = await listAuthorizedPages(id, storeId, user.id);
      return respond({ pages: pages.map(page => ({ id: page.id, name: page.name })) });
    }
    if (input.action === 'prepare-migration') {
      if (input.pageId === BRAND_REVIEW_PAGE) return respond({ error: '審查粉專不支援移轉' }, 403);
      if (!input.pageId) return respond({ error: '請選擇目前服務中的粉專' }, 400);
      return respond(await prepareLegacyMessengerMigration(id, storeId, user.id, input.pageId));
    }
    if (input.action === 'complete-migration') {
      if (!input.revision) return respond({ error: '請重新讀取驗證狀態' }, 400);
      await completeLegacyMessengerMigration(id, storeId, user.id, input.revision);
      jar.delete(CHANNEL_COOKIE);
    } else if (input.action === 'cancel-migration') {
      await cancelLegacyMessengerMigration(id, storeId, user.id, input.revision);
      jar.delete(CHANNEL_COOKIE);
    } else if (input.action === 'connect') {
      if (typeof input.pageId !== 'string') return respond({ error: '請選擇粉專' }, 400);
      await connectMessengerPage(id, storeId, user.id, input.pageId);
      jar.delete(CHANNEL_COOKIE);
    } else if (input.action === 'test') {
      if (!input.revision) return respond({ error: '請重新讀取粉專連接狀態' }, 400);
      const code = await beginMessengerTest(storeId, input.revision);
      return respond({ code, connection: channelStatus(await readChannelConnection(storeId)) });
    } else if (input.action === 'ai-on' || input.action === 'ai-off') {
      const active = input.action === 'ai-on';
      const row = await readChannelConnection(storeId);
      if (!row || !row.enabled || !row.verifiedAt || !channelStatus(row) || row.revision !== input.revision)
        return respond({ error: '連線已變更，請重新整理。' }, 409);
      if (active) {
        const allowed = row.accountId === BRAND_REVIEW_PAGE
          ? brandReviewAI(storeId, row.accountId)?.user === user.id && await messengerEntitled(prisma, storeId)
          : publicMessengerAvailable();
        if (!allowed || !messengerOnboardingReady(storeId, user.id))
          return respond({ error: '暫未開放對外回覆。' }, 403);
        const { readMessengerSubscriptions } = await import('@/server/services/store-channel-onboarding');
        const fields = await readMessengerSubscriptions(row.accountId, connectionToken(row));
        if (!['messages', 'messaging_postbacks', 'message_echoes'].every(field => fields.includes(field)))
          return respond({ error: '粉專收訊或真人接手權限不足，請聯絡總部。' }, 422);
      }
      const count = await prisma.$executeRaw`UPDATE "StoreChannelConnection"
        SET "credential"=jsonb_set("credential",'{aiEnabled}',to_jsonb(${active}::boolean)), "revision"=${randomUUID()}
        WHERE "storeId"=${storeId} AND "provider"='MESSENGER' AND "revision"=${row.revision}
          AND "enabled" AND "verifiedAt" IS NOT NULL`;
      if (count !== 1) return respond({ error: '設定已更新，請重新整理。' }, 409);
    } else if (input.action === 'enable' || input.action === 'disable') {
      const row = await readChannelConnection(storeId);
      if (!row || row.revision !== input.revision) return respond({ error: '連線已變更，請重新讀取' }, 409);
      const enabled = input.action === 'enable';
      if (enabled) {
        if (!row.verifiedAt) return respond({ error: '請先完成 Messenger 收發測試' }, 422);
        const page = await messengerGraph<{ id: string }>(`${encodeURIComponent(row.accountId)}?fields=id`, connectionToken(row));
        if (page.id !== row.accountId) return respond({ error: '粉專憑證不符，請重新授權' }, 422);
      }
      const count = await prisma.$executeRaw`UPDATE "StoreChannelConnection" SET "credential"="credential"-'aiEnabled',"enabled"=${enabled},"revision"=${randomUUID()},"testHash"=NULL,"testExpiresAt"=NULL WHERE "storeId"=${storeId} AND "provider"='MESSENGER' AND "revision"=${row.revision} AND (NOT ${enabled} OR "verifiedAt" IS NOT NULL)`;
      if (count !== 1) return respond({ error: '連線已變更，請重新讀取' }, 409);
    } else if (input.action !== 'status') return respond({ error: '不支援的操作' }, 400);
    if (input.action !== 'status') await recordOperationAudit({ actorUserId: user.id, actorRoleSnapshot: user.role, storeId, module: 'SHARED', targetType: 'StoreChannelConnection', targetId: storeId, action: 'CHANNEL_CONNECTION_UPDATED', summary: `Messenger ${input.action}` });
    return respond({ connection: channelStatus(await readChannelConnection(storeId)), migration: await readLegacyMessengerMigration(jar.get(CHANNEL_COOKIE)?.value || '', storeId, user.id) });
  } catch (error) {
    if (error instanceof Error && error.message === 'LEGACY_MESSENGER_MIGRATION_REQUIRED') return respond({ error: '此粉專已有 Messenger 服務，請先驗證新授權，現有服務仍維持運作', code: 'LEGACY_MESSENGER_MIGRATION_REQUIRED' }, 409);
    return respond({ error: '無法完成操作，請確認門市權限及 Meta 授權後重試' }, 400);
  }
}
