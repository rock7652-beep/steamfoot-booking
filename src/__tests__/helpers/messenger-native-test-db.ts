import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { resolveBookingIntegrationTestDatabaseUrl } from './booking-integration-test-db';

/** Native mode is explicit and accepts only the existing owned private test socket. */
export function createMessengerNativeTestDb() {
  const url = resolveBookingIntegrationTestDatabaseUrl(process.env);
  if (!url) throw Error('Messenger native QA requires an explicit disposable test database');
  const parsed = new URL(url);
  if (parsed.searchParams.get('connection_limit') !== '1' || !parsed.searchParams.has('host')) throw Error('Messenger native QA requires connection_limit=1 and the owned socket');
  const client = new PrismaClient({ datasources: { db: { url } } });
  // Fixture setup has its own connection; application service queries use Prisma.
  const fixtures = new Pool({ connectionString: url, max: 1 });
  return { client, db: {
    exec: async (sql: string) => { await fixtures.query(sql); },
    query: async <T>(sql: string, values?: unknown[]) => { const result = await fixtures.query(sql, values); return { rows: result.rows as T[] }; },
    close: () => fixtures.end(),
  } };
}
