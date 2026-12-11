/** OAuth cookies and the initiating store session must stay on the same HTTPS origin. */
export function messengerOAuthRedirect(requestUrl: string, configured: string | undefined): string {
  if (!configured) throw Error('MESSENGER_OAUTH_REDIRECT_UNAVAILABLE');
  const target = new URL(configured);
  const request = new URL(requestUrl);
  if (target.protocol !== 'https:' || target.origin !== request.origin || target.username || target.password ||
      target.pathname !== '/api/store-channels/messenger/callback' || target.search || target.hash) {
    throw Error('MESSENGER_OAUTH_REDIRECT_UNAVAILABLE');
  }
  return target.toString();
}
