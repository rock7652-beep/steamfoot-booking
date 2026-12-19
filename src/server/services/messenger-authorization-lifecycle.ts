import 'server-only';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/db';
import { hashDigitalButlerSensitiveValue } from '@/lib/digital-butler-crypto';
export type MessengerGrant = { subjectKey: string; grantedAt: number };
type Tx = Pick<Prisma.TransactionClient, '$executeRaw' | '$queryRaw'>;

export function messengerAuthorizationSubject(userId: string) {
  const appId = process.env.MESSENGER_APP_ID;
  if (!appId || !/^\d{1,100}$/.test(userId)) throw Error('INVALID_META_SUBJECT');
  return hashDigitalButlerSensitiveValue(JSON.stringify(['messenger-authorization-v1', appId, userId]));
}
export function messengerGrant(value: unknown): MessengerGrant {
  const grant = value as MessengerGrant | null;
  if (!grant || typeof grant.subjectKey !== 'string' || !/^[a-f0-9]{64}$/.test(grant.subjectKey) || !Number.isSafeInteger(grant.grantedAt) || grant.grantedAt <= 0) throw Error('INVALID_META_GRANT');
  return { subjectKey: grant.subjectKey, grantedAt: grant.grantedAt };
}
/** Same subject-row lock is used for grant persistence and revocation. Never use the outer client here. */
export async function assertMessengerGrant(tx: Tx, grant: MessengerGrant) {
  await tx.$executeRaw`INSERT INTO "MetaAuthorizationRevocation" ("subjectKey") VALUES (${grant.subjectKey}) ON CONFLICT DO NOTHING`;
  const rows = await tx.$queryRaw<Array<{ revokedBefore: bigint }>>`SELECT "revokedBefore" FROM "MetaAuthorizationRevocation" WHERE "subjectKey"=${grant.subjectKey} FOR UPDATE`;
  if (!rows[0] || grant.grantedAt <= Number(rows[0].revokedBefore)) throw Error('META_AUTHORIZATION_REVOKED');
}
export async function isMessengerGrantActive(grant: MessengerGrant) {
  const rows = await prisma.$queryRaw<Array<{ revokedBefore: bigint }>>`SELECT "revokedBefore" FROM "MetaAuthorizationRevocation" WHERE "subjectKey"=${grant.subjectKey}`;
  return !rows[0] || grant.grantedAt > Number(rows[0].revokedBefore);
}
export function metaDeletionReceiptId(signedRequest: string) {
  return hashDigitalButlerSensitiveValue(JSON.stringify(['meta-deletion-receipt-v1', process.env.MESSENGER_APP_ID, signedRequest]));
}

/** Erase the requester's Login grant data, not unrelated stores or Page-scoped customer identities. */
export async function revokeMessengerAuthorization(subjectKey: string, revokedBefore: number, receiptId?: string) {
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`INSERT INTO "MetaAuthorizationRevocation" ("subjectKey","revokedBefore") VALUES (${subjectKey},${BigInt(revokedBefore)}) ON CONFLICT ("subjectKey") DO UPDATE SET "revokedBefore"=GREATEST("MetaAuthorizationRevocation"."revokedBefore",EXCLUDED."revokedBefore")`;
    await tx.$executeRaw`DELETE FROM "StoreChannelAuthorization" WHERE "payload"->>'subjectKey'=${subjectKey} AND ("payload"->>'grantedAt')::bigint<=${BigInt(revokedBefore)}`;
    // Keep a minimal Page routing tombstone so an old environment token cannot become a fallback.
    await tx.$executeRaw`UPDATE "StoreChannelConnection" SET "enabled"=false,"verifiedAt"=NULL,"testHash"=NULL,"testExpiresAt"=NULL,"accountName"='已撤銷授權',"credential"=jsonb_build_object('revoked',true,'subjectKey',${subjectKey}::text,'grantedAt',("credential"->>'grantedAt')::bigint),"revision"=${randomUUID()} WHERE "provider"='MESSENGER' AND "credential"->>'subjectKey'=${subjectKey} AND ("credential"->>'grantedAt')::bigint<=${BigInt(revokedBefore)}`;
    if (receiptId) await tx.$executeRaw`INSERT INTO "MetaDataDeletionReceipt" ("id") VALUES (${receiptId}) ON CONFLICT DO NOTHING`;
  });
}
