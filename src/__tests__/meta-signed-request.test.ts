import { createHmac } from 'node:crypto';
import { expect, it } from 'vitest';
import { readMetaSignedForm, verifyMetaSignedRequest } from '@/lib/meta-signed-request';
const now = Date.now();
const payload = { user_id: '1234567890', algorithm: 'HMAC-SHA256', issued_at: Math.floor(now / 1000) };
const sign = (data: unknown, secret = 'synthetic-secret') => {
  const body = Buffer.from(JSON.stringify(data)).toString('base64url');
  return createHmac('sha256', secret).update(body).digest('base64url') + '.' + body;
};
it('verifies the signed user and conservatively covers the entire event second', () => {
  expect(verifyMetaSignedRequest(sign(payload), 'synthetic-secret', now)).toEqual({ userId: payload.user_id, revokedBefore: (payload.issued_at + 1) * 1000 });
});
it.each([
  { ...payload, algorithm: 'none' }, { ...payload, user_id: 123 }, { ...payload, user_id: 'other-store' },
  { ...payload, issued_at: payload.issued_at + 1000 }, { ...payload, issued_at: 0 },
  { ...payload, issued_at: 1.5 }, { ...payload, expires: payload.issued_at - 5 },
  { ...payload, expires: '0' },
])('rejects invalid signed metadata', data => {
  expect(() => verifyMetaSignedRequest(sign(data), 'synthetic-secret', now)).toThrow();
});
it('rejects tampering, another app secret, malformed base64 and invalid JSON', () => {
  for (const input of [sign(payload, 'wrong-app'), sign(payload) + 'x', 'a.b.c', '.payload', sign(payload).replace('.', '=.'), 'AA.AA']) {
    expect(() => verifyMetaSignedRequest(input, 'synthetic-secret', now)).toThrow();
  }
});
it('reads exactly one bounded form field and rejects oversized or wrong-format input', async () => {
  const request = (body: string, type = 'application/x-www-form-urlencoded') => new Request('https://example.invalid', { method: 'POST', headers: { 'content-type': type }, body });
  const value = sign(payload);
  expect(await readMetaSignedForm(request(new URLSearchParams({ signed_request: value }).toString()))).toBe(value);
  await expect(readMetaSignedForm(request('signed_request=a&signed_request=b'))).rejects.toThrow();
  await expect(readMetaSignedForm(request('signed_request=' + 'x'.repeat(16384)))).rejects.toThrow();
  await expect(readMetaSignedForm(request('{}', 'application/json'))).rejects.toThrow();
});
