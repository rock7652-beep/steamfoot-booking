import 'server-only';
import { encryptDigitalButlerValue, decryptDigitalButlerValue } from '@/lib/digital-butler-crypto';

export type Envelope = { ciphertext: string; iv: string; authTag: string; keyVersion: 'v1'; revoked?: boolean; pending?: boolean; aiEnabled?: boolean };
export type ChannelConnection = {
  storeId: string; provider: string; accountId: string; accountName: string;
  credential: Envelope; enabled: boolean; verifiedAt: Date | null;
  testHash: string | null; testExpiresAt: Date | null; revision: string;
};
export function sealChannelValue(value: unknown): Envelope {
  const sealed = encryptDigitalButlerValue(JSON.stringify(value));
  return { ciphertext: sealed.ciphertext.toString('base64url'), iv: sealed.iv.toString('base64url'), authTag: sealed.authTag.toString('base64url'), keyVersion: sealed.keyVersion };
}
export function openChannelValue<T>(value: Envelope): T {
  return JSON.parse(decryptDigitalButlerValue({ ...value, ciphertext: Buffer.from(value.ciphertext, 'base64url'), iv: Buffer.from(value.iv, 'base64url'), authTag: Buffer.from(value.authTag, 'base64url') })) as T;
}
export function connectionToken(row: ChannelConnection) {
  if (row.credential.revoked || row.credential.pending) throw Error('META_AUTHORIZATION_INACTIVE');
  const value = openChannelValue<{ storeId: string; accountId: string; token: string }>(row.credential);
  if (value.storeId !== row.storeId || value.accountId !== row.accountId) throw Error('通道憑證不符');
  return value.token;
}
