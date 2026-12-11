import { cookies } from 'next/headers';
import { randomBytes } from 'node:crypto';
import { prisma } from '@/lib/db';
import { messengerOAuthRedirect } from '@/lib/messenger-oauth-redirect';
import { assertMessengerGrant, messengerAuthorizationSubject } from '@/server/services/messenger-authorization-lifecycle';
import { authorizeChannelStore, CHANNEL_COOKIE, CHANNEL_RETURN_PATH, messengerOnboardingReady, messengerGraph, sealChannelValue } from '@/server/services/store-channel-onboarding';

export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  let configured: string;
  try { configured = messengerOAuthRedirect(request.url, process.env.MESSENGER_OAUTH_REDIRECT_URI); }
  catch { return new Response('Meta configuration unavailable', { status: 503 }); }
  const redirect = new URL(CHANNEL_RETURN_PATH, configured);
  try {
    const url = new URL(request.url);
    const jar = await cookies();
    const id = url.searchParams.get('state');
    if (!id || jar.get(CHANNEL_COOKIE)?.value !== id || !url.searchParams.get('code') || url.searchParams.has('error')) throw Error('INVALID_CALLBACK');
    const rows = await prisma.$queryRaw<Array<{ storeId: string; userId: string; grantedAt: Date }>>`SELECT "storeId","userId",("expiresAt"-INTERVAL '10 minutes') AS "grantedAt" FROM "StoreChannelAuthorization" WHERE "id"=${id} AND "expiresAt">NOW() AND "payload" IS NULL`;
    const flow = rows[0];
    if (!flow || (await authorizeChannelStore(flow.storeId)).id !== flow.userId) throw Error('INVALID_SCOPE');
    if (!messengerOnboardingReady(flow.storeId, flow.userId)) throw Error('ONBOARDING_UNAVAILABLE');
    const store = await prisma.store.findUniqueOrThrow({ where: { id: flow.storeId }, select: { slug: true } });
    redirect.pathname = `/s/${encodeURIComponent(store.slug)}/admin/dashboard/settings/ai-butler`;
    // Consume OAuth state before the external exchange, including failed exchanges.
    const consumed = await prisma.$executeRaw`DELETE FROM "StoreChannelAuthorization" WHERE "id"=${id} AND "expiresAt">NOW() AND "payload" IS NULL`;
    if (consumed !== 1) throw Error('CALLBACK_REPLAY');
    const token = await messengerGraph<{ access_token: string }>('oauth/access_token', '', { method: 'POST', body: new URLSearchParams({ client_id: process.env.MESSENGER_APP_ID!, client_secret: process.env.MESSENGER_APP_SECRET!, redirect_uri: configured, code: url.searchParams.get('code')! }) });
    const subject = await messengerGraph<{ id: string }>('me?fields=id', token.access_token);
    const grant = { subjectKey: messengerAuthorizationSubject(subject.id), grantedAt: flow.grantedAt.getTime() };
    type Page = { id: string; name: string; access_token: string; tasks: string[] };
    const pages: Page[] = [];
    let after: string | undefined;
    const cursors = new Set<string>();
    let pageCount = 0;
    do {
      const result = await messengerGraph<{ data: Page[]; paging?: { cursors?: { after: string }; next?: string } }>(`me/accounts?fields=id,name,access_token,tasks&limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`, token.access_token);
      pages.push(...result.data.filter(page => page.access_token && page.tasks?.some(task => task === 'MESSAGING' || task === 'MANAGE')));
      if (++pageCount > 10 || pages.length > 1000) throw Error('TOO_MANY_PAGES');
      after = result.paging?.next ? result.paging.cursors?.after : undefined;
      if (result.paging?.next && (!after || cursors.has(after))) throw Error('INVALID_PAGINATION');
      if (after) cursors.add(after);
    } while (after);
    const selectionId = randomBytes(32).toString('hex');
    const sealed = { ...sealChannelValue(pages), ...grant };
    await prisma.$transaction(async tx => {
      await assertMessengerGrant(tx, grant);
      await tx.$executeRaw`INSERT INTO "StoreChannelAuthorization" ("id","storeId","userId","expiresAt","payload") VALUES (${selectionId},${flow.storeId},${flow.userId},NOW()+INTERVAL '10 minutes',${JSON.stringify(sealed)}::jsonb)`;
    });
    jar.set(CHANNEL_COOKIE, selectionId, { httpOnly: true, secure: new URL(configured).protocol === 'https:', sameSite: 'lax', path: '/', maxAge: 600 });
    redirect.searchParams.set('messenger', 'authorized');
  } catch {
    redirect.searchParams.set('messenger', 'failed');
  }
  return Response.redirect(redirect, 303);
}
