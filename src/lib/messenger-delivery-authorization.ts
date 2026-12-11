import 'server-only';
import { prisma } from '@/lib/db';

/** Recheck at every transport boundary, including legacy-token utility reminders. */
export async function canDeliverMessengerPage(pageId: string, testRevision?: string) {
  try {
    const rows = await prisma.$queryRaw<Array<{ enabled: boolean; revoked: string | null; pending: string | null; revision: string; testHash: string | null }>>`SELECT "enabled","credential"->>'revoked' AS "revoked","credential"->>'pending' AS "pending","revision","testHash" FROM "StoreChannelConnection" WHERE "provider"='MESSENGER' AND "accountId"=${pageId}`;
    const row = rows[0];
    if (!row) return true; // Existing environment-only channels keep their original policy.
    if (row.revoked === 'true' || row.pending === 'true') return false;
    return row.enabled || Boolean(testRevision && row.revision === testRevision && row.testHash);
  } catch { return false; }
}
