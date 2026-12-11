import { expect, it } from 'vitest';
import { messengerOAuthRedirect } from '@/lib/messenger-oauth-redirect';
const callback = 'https://www.steamfoot.com/api/store-channels/messenger/callback';
it('retains the exact same-origin HTTPS callback for the store session', () => {
  expect(messengerOAuthRedirect('https://www.steamfoot.com/api/store-channels/messenger', callback)).toBe(callback);
});
it.each([
  undefined, 'http://www.steamfoot.com/api/store-channels/messenger/callback',
  'https://other.invalid/api/store-channels/messenger/callback',
  callback + '?forward=other', callback + '#fragment',
  'https://name:password@www.steamfoot.com/api/store-channels/messenger/callback',
  'https://www.steamfoot.com/other-callback',
])('rejects unsafe callback configuration before OAuth starts', configured => {
  expect(() => messengerOAuthRedirect('https://www.steamfoot.com/api/store-channels/messenger', configured)).toThrow();
});
it('cannot borrow a production callback from an isolated preview session', () => {
  expect(() => messengerOAuthRedirect('https://preview.vercel.app/api/store-channels/messenger', callback)).toThrow();
});
