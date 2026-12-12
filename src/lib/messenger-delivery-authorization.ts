import 'server-only';
import type { Prisma } from '@prisma/client';
export type MessengerAuthorizationReader = Pick<Prisma.TransactionClient, '$queryRaw'>;
export type MessengerDeliveryExpectation = 'legacy' | { storeId: string; revision: string };

/** Recheck at every transport boundary, including legacy-token utility reminders. */
export async function canDeliverMessengerPage(pageId: string, testRevision?: string, legacyTest?: { id: string; revision: string }, reader?: MessengerAuthorizationReader, expected?: MessengerDeliveryExpectation) {
  try {
    if (legacyTest) {
      if (reader) return false; // Migration proofs never run inside a conversation transaction.
      const { canDeliverLegacyMessengerTest } = await import('@/server/services/messenger-legacy-migration');
      return await canDeliverLegacyMessengerTest(pageId, legacyTest);
    }
    const prisma = reader ?? (await import('@/lib/db')).prisma;
    const rows = await prisma.$queryRaw<Array<{ storeId: string; enabled: boolean; revoked: string | null; pending: string | null; revision: string; testHash: string | null }>>`SELECT "storeId","enabled","credential"->>'revoked' AS "revoked","credential"->>'pending' AS "pending","revision","testHash" FROM "StoreChannelConnection" WHERE "provider"='MESSENGER' AND "accountId"=${pageId}`;
    const row = rows[0];
    if (expected && (expected === 'legacy' ? Boolean(row) : !row || row.storeId !== expected.storeId || row.revision !== expected.revision)) return false;
    if (!row) {
      const managed = await prisma.$queryRaw<Array<{ accountId: string }>>`SELECT "accountId" FROM "MessengerManagedPage" WHERE "accountId"=${pageId}`;
      return managed.length === 0; // Only Pages never managed by self-service may use legacy policy.
    }
    if (row.revoked === 'true' || row.pending === 'true') return false;
    return row.enabled || Boolean(testRevision && row.revision === testRevision && row.testHash);
  } catch { return false; }
}
