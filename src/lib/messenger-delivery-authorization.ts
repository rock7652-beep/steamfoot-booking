import 'server-only';

/** Recheck at every transport boundary, including legacy-token utility reminders. */
export async function canDeliverMessengerPage(pageId: string, testRevision?: string, legacyTest?: { id: string; revision: string }) {
  try {
    if (legacyTest) {
      const { canDeliverLegacyMessengerTest } = await import('@/server/services/messenger-legacy-migration');
      return await canDeliverLegacyMessengerTest(pageId, legacyTest);
    }
    const { prisma } = await import('@/lib/db');
    const rows = await prisma.$queryRaw<Array<{ enabled: boolean; revoked: string | null; pending: string | null; revision: string; testHash: string | null }>>`SELECT "enabled","credential"->>'revoked' AS "revoked","credential"->>'pending' AS "pending","revision","testHash" FROM "StoreChannelConnection" WHERE "provider"='MESSENGER' AND "accountId"=${pageId}`;
    const row = rows[0];
    if (!row) {
      const managed = await prisma.$queryRaw<Array<{ accountId: string }>>`SELECT "accountId" FROM "MessengerManagedPage" WHERE "accountId"=${pageId}`;
      return managed.length === 0; // Only Pages never managed by self-service may use legacy policy.
    }
    if (row.revoked === 'true' || row.pending === 'true') return false;
    return row.enabled || Boolean(testRevision && row.revision === testRevision && row.testHash);
  } catch { return false; }
}
