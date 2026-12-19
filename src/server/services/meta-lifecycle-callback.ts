import 'server-only';
import { readMetaSignedForm, verifyMetaSignedRequest } from '@/lib/meta-signed-request';
import { messengerOAuthRedirect } from '@/lib/messenger-oauth-redirect';
import { messengerAuthorizationSubject, metaDeletionReceiptId, revokeMessengerAuthorization } from '@/server/services/messenger-authorization-lifecycle';

const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };
export async function handleMetaLifecycleCallback(request: Request, deletion: boolean) {
  const secret = process.env.MESSENGER_APP_SECRET;
  let origin: string;
  try {
    if (!secret || !process.env.MESSENGER_APP_ID) throw Error('MISSING_CONFIG');
    origin = new URL(messengerOAuthRedirect(request.url, process.env.MESSENGER_OAUTH_REDIRECT_URI)).origin;
  } catch { return new Response('Meta configuration unavailable', { status: 503, headers }); }
  let signed: string;
  let verified: ReturnType<typeof verifyMetaSignedRequest>;
  try {
    signed = await readMetaSignedForm(request);
    verified = verifyMetaSignedRequest(signed, secret);
  } catch { return new Response('Invalid signed request', { status: 401, headers }); }
  try {
    const subjectKey = messengerAuthorizationSubject(verified.userId);
    const receipt = deletion ? metaDeletionReceiptId(signed) : undefined;
    await revokeMessengerAuthorization(subjectKey, verified.revokedBefore, receipt);
    if (!receipt) return Response.json({ success: true }, { headers });
    const status = new URL('/api/store-channels/messenger/data-deletion/status', origin);
    status.searchParams.set('code', receipt);
    return Response.json({ url: status.toString(), confirmation_code: receipt }, { headers });
  } catch {
    // Database/encryption failures are retryable, never acknowledge uncompleted deletion.
    return new Response('Meta request could not be completed', { status: 503, headers });
  }
}
