import 'server-only';
import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { requireStoreFeature } from '@/lib/feature-gate';
import { FEATURES } from '@/lib/feature-flags';
import { prisma } from '@/lib/db';
import { getMessengerPageConfig } from '@/lib/messenger-config';
import { hashDigitalButlerSensitiveValue } from '@/lib/digital-butler-crypto';
import { openChannelValue, sealChannelValue, type Envelope } from '@/lib/store-channel-credentials';
import { sendMessengerMessages } from '@/lib/messenger';
import { assertMessengerGrant, isMessengerGrantActive, messengerGrant } from './messenger-authorization-lifecycle';
import { messengerGraph, messengerOnboardingReady, readMessengerSubscriptions } from './store-channel-onboarding';

const migrationSchema = z.object({
  accountId: z.string().min(1).max(200), revision: z.string().uuid(),
  testHash: z.string().regex(/^[a-f0-9]{64}$/), subscriptionsHash: z.string().regex(/^[a-f0-9]{64}$/),
  phase: z.enum(['READY', 'SENDING', 'VERIFIED', 'FAILED']),
});
type Migration = z.infer<typeof migrationSchema>;
type Payload = Envelope & { legacyMigration?: Migration };
type Flow = { id: string; storeId: string; userId: string; payload: Payload; expiresAt: Date };
type Page = { id: string; name: string; access_token: string; tasks: string[] };
const unavailable = () => Error('現有連線驗證已失效，原服務保持原狀，請重新授權');
const subscriptionsHash = (fields: string[]) => hashDigitalButlerSensitiveValue(JSON.stringify([...new Set(fields)].sort()));

async function readFlow(id: string, storeId: string, userId: string) {
  if (!id) return null;
  const rows = await prisma.$queryRaw<Flow[]>`SELECT * FROM "StoreChannelAuthorization" WHERE "id"=${id} AND "storeId"=${storeId} AND "userId"=${userId} AND "expiresAt">NOW() AND "payload" IS NOT NULL`;
  return rows[0] ?? null;
}
function selectedPage(flow: Flow, pageId: string) {
  const page = openChannelValue<Page[]>(flow.payload).find(p => p.id === pageId && p.access_token && p.tasks?.some(t => t === 'MESSAGING' || t === 'MANAGE'));
  if (!page) throw unavailable();
  return page;
}
/** A pending proof never creates a connection or managed-Page routing barrier. */
async function assertLegacyBinding(storeId: string, pageId: string) {
  const stores = await prisma.store.findMany({ where: { isDemo: false, operatingStatus: { in: ['ACTIVE', 'TRIAL'] } }, select: { id: true, slug: true } });
  const matches = stores.filter(store => { const c = getMessengerPageConfig(store.slug); return c.pageId === pageId && c.accessToken; });
  if (matches.length !== 1 || matches[0].id !== storeId) throw unavailable();
  const used = await prisma.$queryRaw<Array<{ accountId: string }>>`SELECT "accountId" FROM "MessengerManagedPage" WHERE "accountId"=${pageId} UNION ALL SELECT "accountId" FROM "StoreChannelConnection" WHERE "provider"='MESSENGER' AND ("accountId"=${pageId} OR "storeId"=${storeId})`;
  if (used.length) throw unavailable();
}
async function confirmProvider(page: Page) {
  const identity = await messengerGraph<{ id: string }>(`${encodeURIComponent(page.id)}?fields=id`, page.access_token);
  if (identity.id !== page.id) throw unavailable();
  const fields = await readMessengerSubscriptions(page.id, page.access_token);
  if (!['messages', 'messaging_postbacks'].every(field => fields.includes(field))) throw unavailable();
  return subscriptionsHash(fields); // GET only: a legacy migration never changes subscriptions.
}

export async function prepareLegacyMessengerMigration(id: string, storeId: string, userId: string, pageId: string) {
  if (!messengerOnboardingReady(storeId, userId)) throw unavailable();
  const flow = await readFlow(id, storeId, userId);
  if (!flow || flow.payload.legacyMigration) throw unavailable();
  const grant = messengerGrant(flow.payload);
  if (!(await isMessengerGrantActive(grant))) throw unavailable();
  const page = selectedPage(flow, pageId);
  await assertLegacyBinding(storeId, page.id);
  const digest = await confirmProvider(page);
  const code = `STEAMFOOT-MIGRATE-${randomBytes(12).toString('hex')}`;
  const migration: Migration = { accountId: page.id, revision: randomUUID(), testHash: hashDigitalButlerSensitiveValue(code), subscriptionsHash: digest, phase: 'READY' };
  // Keep only this selected Page, encrypted. Never extend the original OAuth selection expiry.
  const payload = { ...sealChannelValue([page]), ...grant, legacyMigration: migration };
  await prisma.$transaction(async tx => {
    await assertMessengerGrant(tx, grant);
    const count = await tx.$executeRaw`UPDATE "StoreChannelAuthorization" SET "payload"=${JSON.stringify(payload)}::jsonb WHERE "id"=${id} AND "storeId"=${storeId} AND "userId"=${userId} AND "expiresAt">NOW() AND "payload"->'legacyMigration' IS NULL`;
    if (count !== 1) throw unavailable();
  });
  return { code, migration: { accountId: page.id, accountName: page.name, revision: migration.revision, phase: migration.phase, expiresAt: flow.expiresAt.toISOString() } };
}
export async function readLegacyMessengerMigration(id: string, storeId: string, userId: string) {
  const flow = await readFlow(id, storeId, userId);
  if (!flow?.payload.legacyMigration || !(await isMessengerGrantActive(messengerGrant(flow.payload)))) return null;
  const migration = migrationSchema.parse(flow.payload.legacyMigration);
  const page = selectedPage(flow, migration.accountId);
  return { accountId: page.id, accountName: page.name, revision: migration.revision, phase: migration.phase, expiresAt: flow.expiresAt.toISOString() };
}

/** Called again at the HTTP boundary, after the normal Preview block. */
export async function canDeliverLegacyMessengerTest(pageId: string, proof: { id: string; revision: string }) {
  const rows = await prisma.$queryRaw<Flow[]>`SELECT * FROM "StoreChannelAuthorization" WHERE "id"=${proof.id} AND "expiresAt">NOW() AND "payload"->'legacyMigration'->>'revision'=${proof.revision} AND "payload"->'legacyMigration'->>'accountId'=${pageId} AND "payload"->'legacyMigration'->>'phase'='SENDING'`;
  const flow = rows[0];
  if (!flow || !messengerOnboardingReady(flow.storeId, flow.userId) || !(await isMessengerGrantActive(messengerGrant(flow.payload)))) return false;
  await requireStoreFeature(flow.storeId, FEATURES.AI_BUTLER);
  await assertLegacyBinding(flow.storeId, pageId);
  return true;
}
/** Exact machine test protocol only; ordinary messages take the existing route unchanged. */
export async function handleLegacyMessengerTest(storeId: string, pageId: string, text: string, senderId: string) {
  if (!/^STEAMFOOT-MIGRATE-[a-f0-9]{24}$/.test(text)) return false;
  const hash = hashDigitalButlerSensitiveValue(text);
  const rows = await prisma.$queryRaw<Flow[]>`SELECT * FROM "StoreChannelAuthorization" WHERE "storeId"=${storeId} AND "expiresAt">NOW() AND "payload"->'legacyMigration'->>'accountId'=${pageId} AND "payload"->'legacyMigration'->>'testHash'=${hash} LIMIT 2`;
  const flow = rows.length === 1 ? rows[0] : null;
  // Even an expired/replayed test code must never be sent to the conversational AI.
  if (!flow || !messengerOnboardingReady(storeId, flow.userId)) return true;
  const migration = migrationSchema.parse(flow.payload.legacyMigration);
  if (migration.phase !== 'READY' || !(await isMessengerGrantActive(messengerGrant(flow.payload)))) return true;
  await assertLegacyBinding(storeId, pageId);
  const page = selectedPage(flow, pageId);
  const claimed = await prisma.$executeRaw`UPDATE "StoreChannelAuthorization" SET "payload"=jsonb_set("payload",'{legacyMigration,phase}','"SENDING"'::jsonb) WHERE "id"=${flow.id} AND "expiresAt">NOW() AND "payload"->'legacyMigration'->>'revision'=${migration.revision} AND "payload"->'legacyMigration'->>'phase'='READY'`;
  if (claimed !== 1) return true;
  // At most one transport attempt per proof. Ambiguous network failures are not retried.
  const delivery = await sendMessengerMessages({ pageId, pageAccessToken: page.access_token, recipientId: senderId, legacyMigrationTest: { id: flow.id, revision: migration.revision }, messages: [{ text: 'Messenger 新授權收發驗證成功，原服務仍持續運作。請回蒸管家確認是否套用新授權。' }] });
  const phase = delivery.success ? 'VERIFIED' : 'FAILED';
  await prisma.$executeRaw`UPDATE "StoreChannelAuthorization" SET "payload"=jsonb_set("payload",'{legacyMigration,phase}',${JSON.stringify(phase)}::jsonb) WHERE "id"=${flow.id} AND "expiresAt">NOW() AND "payload"->'legacyMigration'->>'revision'=${migration.revision} AND "payload"->'legacyMigration'->>'phase'='SENDING'`;
  return true;
}

export async function completeLegacyMessengerMigration(id: string, storeId: string, userId: string, revision: string) {
  if (!messengerOnboardingReady(storeId, userId)) throw unavailable();
  const flow = await readFlow(id, storeId, userId);
  if (!flow) throw unavailable();
  const migration = migrationSchema.parse(flow.payload.legacyMigration);
  if (migration.phase !== 'VERIFIED' || migration.revision !== revision) throw unavailable();
  const grant = messengerGrant(flow.payload);
  if (!(await isMessengerGrantActive(grant))) throw unavailable();
  const page = selectedPage(flow, migration.accountId);
  await assertLegacyBinding(storeId, page.id);
  if (await confirmProvider(page) !== migration.subscriptionsHash) throw unavailable();
  const credential = { ...sealChannelValue({ storeId, accountId: page.id, token: page.access_token }), ...grant };
  await prisma.$transaction(async tx => {
    await assertMessengerGrant(tx, grant);
    const consumed = await tx.$executeRaw`DELETE FROM "StoreChannelAuthorization" WHERE "id"=${id} AND "storeId"=${storeId} AND "userId"=${userId} AND "expiresAt">NOW() AND "payload"->'legacyMigration'->>'revision'=${revision} AND "payload"->'legacyMigration'->>'phase'='VERIFIED'`;
    if (consumed !== 1) throw unavailable();
    const claimed = await tx.$executeRaw`INSERT INTO "MessengerManagedPage" ("accountId") VALUES (${page.id}) ON CONFLICT DO NOTHING`;
    if (claimed !== 1) throw unavailable();
    const saved = await tx.$executeRaw`INSERT INTO "StoreChannelConnection" ("storeId","provider","accountId","accountName","credential","revision","enabled","verifiedAt") VALUES (${storeId},'MESSENGER',${page.id},${page.name},${JSON.stringify(credential)}::jsonb,${randomUUID()},true,NOW()) ON CONFLICT DO NOTHING`;
    if (saved !== 1) throw unavailable();
  });
}
export async function cancelLegacyMessengerMigration(id: string, storeId: string, userId: string, revision?: string) {
  // Cancellation stays available even with release OFF, just like disable/revocation.
  if (id) {
    await prisma.$executeRaw`DELETE FROM "StoreChannelAuthorization" WHERE "id"=${id} AND "storeId"=${storeId} AND "userId"=${userId} AND "payload"->'legacyMigration' IS NOT NULL`;
    return;
  }
  // The flow cookie expires at the original deadline. A still-open UI may
  // cancel only its exact expired proof using the authenticated store/actor.
  if (!z.string().uuid().safeParse(revision).success) throw unavailable();
  const removed = await prisma.$executeRaw`DELETE FROM "StoreChannelAuthorization" WHERE "storeId"=${storeId} AND "userId"=${userId} AND "expiresAt"<=NOW() AND "payload"->'legacyMigration'->>'revision'=${revision}`;
  if (removed !== 1) throw unavailable();
}
