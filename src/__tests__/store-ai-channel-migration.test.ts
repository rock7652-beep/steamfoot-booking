import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';

const db = new PGlite();
const migration = 'prisma/migrations/20261212110000_store_ai_usage_channels/migration.sql';
const insert = (id: string, channel: string) => db.query(
  'INSERT INTO "StoreAiTrialLog" (id,"storeId","actorUserId",channel) VALUES ($1,\'store\',\'synthetic\',$2)', [id, channel],
);

beforeAll(async () => {
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE TABLE "Store" (id TEXT PRIMARY KEY); INSERT INTO "Store" VALUES (\'store\');');
  for (const name of ['20261130120000_store_ai_trial_log', '20261130150000_store_ai_line']) {
    await db.exec(readFileSync(`prisma/migrations/${name}/migration.sql`, 'utf8'));
  }
  await insert('existing-line', 'LINE');
});
afterAll(() => db.close());

it('reproduces the deployed CHECK failure, then upgrades without changing existing usage', async () => {
  await expect(insert('before-upgrade', 'MSGR')).rejects.toMatchObject({ code: '23514' });
  await db.exec(readFileSync(migration, 'utf8'));
  expect((await db.query('SELECT id,channel FROM "StoreAiTrialLog"')).rows).toEqual([{ id: 'existing-line', channel: 'LINE' }]);
});

it.each(['TRIAL', 'LINE', 'CARE', 'MSGR'])('accepts the supported %s usage channel after the actual migration', async channel => {
  await insert(`after-${channel}`, channel);
  expect((await db.query('SELECT channel FROM "StoreAiTrialLog" WHERE id=$1', [`after-${channel}`])).rows).toEqual([{ channel }]);
});

it('continues to reject unknown channels and preserve per-event deduplication', async () => {
  await expect(insert('unknown', 'UNKNOWN')).rejects.toMatchObject({ code: '23514' });
  await db.query('UPDATE "StoreAiTrialLog" SET "webhookEventId"=\'synthetic-event\' WHERE id=\'after-MSGR\'');
  await expect(db.query('UPDATE "StoreAiTrialLog" SET "webhookEventId"=\'synthetic-event\' WHERE id=\'after-LINE\'')).rejects.toMatchObject({ code: '23505' });
});

it('preserves the existing attempts and diagnostic constraints', async () => {
  await expect(db.query('UPDATE "StoreAiTrialLog" SET attempts=-1 WHERE id=\'existing-line\'')).rejects.toMatchObject({ code: '23514' });
  await expect(db.query('UPDATE "StoreAiTrialLog" SET diagnostics=\'[]\'::jsonb WHERE id=\'existing-line\'')).rejects.toMatchObject({ code: '23514' });
});

it('keeps usage private behind RLS without granting any client role access', async () => {
  expect((await db.query('SELECT relrowsecurity FROM pg_class WHERE relname=\'StoreAiTrialLog\'')).rows).toEqual([{ relrowsecurity: true }]);
  for (const role of ['anon', 'authenticated', 'service_role']) {
    expect((await db.query('SELECT has_table_privilege($1,\'"StoreAiTrialLog"\',\'SELECT\') AS readable,has_table_privilege($1,\'"StoreAiTrialLog"\',\'INSERT\') AS writable', [role])).rows).toEqual([{ readable: false, writable: false }]);
  }
});
