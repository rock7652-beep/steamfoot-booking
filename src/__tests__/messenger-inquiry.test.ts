import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { messengerInquiryEvent } from '@/server/services/messenger-inquiry';

const timestamp = 1700000000000;
const base = { sender: { id: '1' }, recipient: { id: '2' }, timestamp };
const referral = { source: 'ADS', ad_id: '90071992547409937' };
const message = { mid: 'mid', text: 'hello' };
const parse = (overrides: Partial<Parameters<typeof messengerInquiryEvent>[0]>, store = 'a') =>
  messengerInquiryEvent({ ...base, ...overrides }, store, '2', 'test-secret');

it('preserves Meta time and exact ad IDs without raw text or customer identity', () => {
  const row = parse({ message: { ...message, referral } });
  expect(row).toMatchObject({ source: 'ADS', adId: referral.ad_id, occurredAt: new Date(timestamp), kind: 'INQUIRY' });
  expect(JSON.stringify(row)).not.toContain('hello');
  expect(parse({ postback: { mid: 'p', payload: 'go', referral } })?.adId).toBe(referral.ad_id);
  expect(parse({ message, referral: { source: 'ADS', ad_id: 90071992547409920 } })?.adId).toBeNull();
  expect(parse({ message })?.source).toBe('UNKNOWN');
  expect(parse({ message, referral: { source: 'SHORTLINK' } })?.source).toBe('SHORTLINK');
  expect(parse({ referral })?.kind).toBe('REFERRAL');
  expect(parse({ message: { mid: 'm', attachments: [{}] } })?.kind).toBe('INQUIRY');
  expect(parse({ message }, 'b')?.contactKey).not.toBe(row?.contactKey);
  expect(parse({ message }, 'b')?.eventKey).not.toBe(row?.eventKey);
});
it('ignores echoes, receipts, wrong recipients, test codes and invalid timestamps', () => {
  expect(parse({})).toBeNull();
  expect(parse({ message: { ...message, is_echo: true }, referral })).toBeNull();
  expect(parse({ message, recipient: { id: '3' } })).toBeNull();
  expect(parse({ message, timestamp: 0 })).toBeNull();
  for (const text of ['STEAMFOOT-' + 'b'.repeat(24), 'SF-PAIR-' + 'a'.repeat(32), 'STEAMFOOT-MIGRATE-' + 'a'.repeat(24)]) {
    expect(parse({ message: { ...message, text } })).toBeNull();
  }
});
it('deduplicates retries and attributes only the first inquiry after a separate referral', async () => {
  const db = new PGlite();
  try {
    await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated; CREATE TABLE \"Store\" (id text PRIMARY KEY); INSERT INTO \"Store\" VALUES ('a'),('b');");
    await db.exec(readFileSync('prisma/migrations/20261213040000_messenger_inquiry_event/migration.sql', 'utf8'));
    const grants = await db.query(`SELECT 1 FROM information_schema.role_table_grants WHERE table_name IN ('MessengerInquiry','MessengerInquiryEvent') AND grantee IN ('anon','authenticated','PUBLIC')`);
    expect(grants.rows).toEqual([]);
    const insert = async (row: NonNullable<ReturnType<typeof parse>>) => {
      await db.query('INSERT INTO "MessengerInquiryEvent" VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',
        [row.eventKey, row.storeId, row.contactKey, row.kind, row.source, row.adId, row.occurredAt]);
    };
    await insert(parse({ message })!);
    await insert(parse({ message })!);
    await insert(parse({ message }, 'b')!);
    await insert(parse({ referral, timestamp: timestamp - 1 })!);
    await insert(parse({ message: { ...message, mid: 'next' }, timestamp: timestamp + 1 })!);
    await insert(parse({ referral, timestamp: timestamp + 2 })!);
    await insert(parse({ message: { ...message, mid: 'late' }, timestamp: timestamp + 86400003 })!);
    await insert(parse({ message: { ...message, mid: 'direct' }, referral, timestamp: timestamp + 86400004 })!);
    const rows = await db.query('SELECT "storeId",source,"adId",evidence FROM "MessengerInquiry" ORDER BY "storeId","inquiredAt"');
    const unknown = { storeId: 'a', source: 'UNKNOWN', adId: null, evidence: 'UNKNOWN' };
    expect(rows.rows).toEqual([{ storeId: 'a', source: 'ADS', adId: referral.ad_id, evidence: 'INFERRED' },
      unknown, unknown, { storeId: 'a', source: 'ADS', adId: referral.ad_id, evidence: 'DIRECT' },
      { ...unknown, storeId: 'b' }]);
  } finally {
    await db.close();
  }
}, 30000);
