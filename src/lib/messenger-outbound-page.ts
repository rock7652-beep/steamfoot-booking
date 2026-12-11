import 'server-only';
import { prisma } from '@/lib/db';
import { getMessengerPageConfig } from '@/lib/messenger-config';
import { connectionToken, type ChannelConnection } from '@/lib/store-channel-credentials';
import type { MessengerDeliveryExpectation } from '@/lib/messenger-delivery-authorization';

/** Resolve the store's authoritative credential; never fall back from a managed Page. */
export async function resolveMessengerOutboundPage(storeId: string, slug: string): Promise<
  | { ready: true; pageId: string; accessToken: string; authorization: MessengerDeliveryExpectation }
  | { ready: false; code: 'FAILED_CONFIGURATION' | 'FAILED_AUTHORIZATION_INACTIVE' }
> {
  const rows = await prisma.$queryRaw<Array<ChannelConnection & { ownerStoreId: string; ownerSlug: string; demo: boolean; operatingStatus: string }>>`
    SELECT c.*, s."id" AS "ownerStoreId", s."slug" AS "ownerSlug", s."isDemo" AS demo, s."operatingStatus"
    FROM "Store" s LEFT JOIN "StoreChannelConnection" c ON c."storeId"=s."id" AND c."provider"='MESSENGER'
    WHERE s."id"=${storeId}`;
  const row = rows[0];
  if (!row || row.ownerStoreId !== storeId || row.ownerSlug !== slug || row.demo || !['ACTIVE', 'TRIAL'].includes(row.operatingStatus)) return { ready: false, code: 'FAILED_CONFIGURATION' };
  if (row.provider) {
    if (!row.enabled || !row.verifiedAt || !row.credential || row.credential.revoked || row.credential.pending) return { ready: false, code: 'FAILED_AUTHORIZATION_INACTIVE' };
    try {
      return { ready: true, pageId: row.accountId, accessToken: connectionToken(row), authorization: { storeId, revision: row.revision } };
    } catch { return { ready: false, code: 'FAILED_AUTHORIZATION_INACTIVE' }; }
  }
  const legacy = getMessengerPageConfig(slug);
  if (!legacy.pageId || !legacy.accessToken) return { ready: false, code: 'FAILED_CONFIGURATION' };
  const managed = await prisma.$queryRaw<Array<{ accountId: string }>>`
    SELECT "accountId" FROM "MessengerManagedPage" WHERE "accountId"=${legacy.pageId}
    UNION SELECT "accountId" FROM "StoreChannelConnection" WHERE "provider"='MESSENGER' AND "accountId"=${legacy.pageId}`;
  if (managed.length) return { ready: false, code: 'FAILED_AUTHORIZATION_INACTIVE' };
  return { ready: true, pageId: legacy.pageId, accessToken: legacy.accessToken, authorization: 'legacy' };
}
