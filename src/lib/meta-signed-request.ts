import { createHmac, timingSafeEqual } from 'node:crypto';

/** Meta lifecycle callbacks are signed form requests, independent of browser sessions. */
export function verifyMetaSignedRequest(value: string, secret: string, now = Date.now()) {
  const parts = value.split('.');
  if (!secret || parts.length !== 2 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) throw Error('INVALID_SIGNED_REQUEST');
  const [encodedSignature, encodedPayload] = parts;
  const signature = Buffer.from(encodedSignature, 'base64url');
  if (signature.toString('base64url') !== encodedSignature) throw Error('INVALID_SIGNED_REQUEST');
  const expected = createHmac('sha256', secret).update(encodedPayload).digest();
  if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) throw Error('INVALID_SIGNED_REQUEST');
  const decoded = Buffer.from(encodedPayload, 'base64url');
  if (decoded.toString('base64url') !== encodedPayload) throw Error('INVALID_SIGNED_REQUEST');
  const data = JSON.parse(decoded.toString('utf8'));
  if (!data || data.algorithm !== 'HMAC-SHA256' || typeof data.user_id !== 'string' || !/^\d{1,100}$/.test(data.user_id) ||
      !Number.isSafeInteger(data.issued_at) || data.issued_at <= 0 || data.issued_at * 1000 > now + 300000 ||
      (data.expires !== undefined && (!Number.isSafeInteger(data.expires) || data.expires < 0 || (data.expires > 0 && data.expires * 1000 < now)))) {
    throw Error('INVALID_SIGNED_REQUEST');
  }
  return { userId: data.user_id as string, revokedBefore: (data.issued_at + 1) * 1000 };
}

export async function readMetaSignedForm(request: Request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/x-www-form-urlencoded')) throw Error('INVALID_SIGNED_REQUEST');
  const reader = request.body?.getReader();
  if (!reader) throw Error('INVALID_SIGNED_REQUEST');
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > 16384) { await reader.cancel(); throw Error('INVALID_SIGNED_REQUEST'); }
      chunks.push(next.value);
    }
  } finally { reader.releaseLock(); }
  const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
  const values = form.getAll('signed_request');
  if (values.length !== 1 || !values[0]) throw Error('INVALID_SIGNED_REQUEST');
  return values[0];
}
