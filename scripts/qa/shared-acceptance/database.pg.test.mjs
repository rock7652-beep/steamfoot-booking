// Real PostgreSQL + DDL from all three existing Prisma schemas. No mocks or copied financial rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import pg from 'pg';
import { resolveBookingConcurrencyTestDatabaseUrl } from '../../../src/__tests__/helpers/booking-concurrency-test-db.ts';
import { receipt, snapshot, verifyIdentity } from './database.mjs';
import { Blocked, fingerprint } from './core.mjs';

test('native PostgreSQL: exact identity, module receipt scopes, consistent reads and write rejection', async t => {
  const url = process.env.QA_FRAMEWORK_PG_URL;
  assert.ok(![process.env.NODE_ENV, process.env.VERCEL_ENV].includes('production') && resolveBookingConcurrencyTestDatabaseUrl({ BOOKING_CONCURRENCY_TEST_DATABASE_URL: url }), 'Explicit disposable loopback PostgreSQL required');
  const schema = 'qa_framework_' + randomUUID().replaceAll('-', '');
  const db = new pg.Client({ connectionString: url }); await db.connect();
  const scoped = new URL(url); scoped.searchParams.set('schema', schema); scoped.searchParams.set('connection_limit', '1'); scoped.searchParams.set('pool_timeout', '2');
  const require = createRequire(import.meta.url);
  const { PrismaClient } = require('@prisma/client');
  const { PrismaClient: Course } = require('../../../generated/course-client');
  const { PrismaClient: Beauty } = require('../../../generated/beauty-client');
  const main = new PrismaClient({ datasourceUrl: scoped.href });
  const course = new Course({ datasourceUrl: scoped.href });
  const beauty = new Beauty({ datasourceUrl: scoped.href });
  try {
    await db.query(`CREATE SCHEMA "${schema}"`); await db.query(`SET search_path="${schema}"`);
    for (const model of ['prisma/schema.prisma', 'course-prisma/schema.prisma', 'beauty-prisma/schema.prisma']) {
      const ddl = execFileSync('node_modules/.bin/prisma', ['migrate', 'diff', '--from-empty', '--to-schema-datamodel', model, '--script'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url } });
      await db.query(ddl);
    }
    const fixtures = {};
    for (const mod of ['steam', 'sports', 'music', 'beauty']) {
      const sid = 'qa-' + mod, cid = sid + '-customer', uid = sid + '-user', cardId = sid + '-card';
      await main.store.create({ data: { id: sid, name: 'Synthetic QA', slug: sid } });
      await main.user.create({ data: { id: uid, name: 'Synthetic Member', email: uid + '@example.invalid', role: 'CUSTOMER' } });
      await main.customer.create({ data: { id: cid, userId: uid, storeId: sid, name: 'Synthetic Member', phone: '0900000000' } });
      await main.user.create({ data: { id: sid + '-owner', name: 'Synthetic Owner', email: sid + '-owner@example.invalid', role: 'OWNER' } });
      const staff = await main.staff.create({ data: { id: sid + '-staff', userId: sid + '-owner', storeId: sid, displayName: 'Synthetic Owner' } });
      fixtures[mod] = { storeId: sid, customerId: cid, cardId, month: '2026-11', sessionIds: [] };
      if (mod === 'steam') {
        const plan = await main.servicePlan.create({ data: { storeId: sid, name: 'Synthetic 10', category: 'PACKAGE', price: 6000, sessionCount: 10 } });
        await main.customerPlanWallet.create({ data: { id: cardId, storeId: sid, customerId: cid, planId: plan.id, purchasedPrice: 6000, totalSessions: 10, remainingSessions: 7, startDate: new Date('2026-11-01') } });
        await main.walletSession.createMany({ data: Array.from({ length: 10 }, (_, i) => ({ walletId: cardId, sessionNo: i + 1, status: i < 3 ? 'COMPLETED' : 'AVAILABLE' })) });
        await main.transaction.create({ data: { id: 'qa-steam-sale', storeId: sid, customerId: cid, revenueStaffId: staff.id, customerPlanWalletId: cardId, transactionType: 'PACKAGE_PURCHASE', amount: 6000 } });
        await main.storeSettlement.create({ data: { id: 'qa-steam-month', storeId: sid, month: '2026-11', netRevenue: 6000, finalReceivable: 300 } });
      } else if (mod === 'beauty') {
        await beauty.beautyCard.create({ data: { id: cardId, storeId: sid, customerId: cid, memberIds: [cid], planId: 'qa-plan', name: 'Synthetic 10', sessions: 10, remaining: 7, listPrice: 6000, paid: 6000, serviceIds: [], allowShared: false, expiresAt: new Date('2099-01-01') } });
        await beauty.beautyPayment.create({ data: { id: 'qa-beauty-sale', storeId: sid, cardId, kind: 'SALE', amount: 6000, method: 'CASH', note: '', actorUserId: uid } });
        await beauty.beautySettlement.create({ data: { id: 'qa-beauty-month', storeId: sid, month: '2026-11', fingerprint: 'synthetic-baseline', lines: [{ fee: 500, paid: 0 }], actorUserId: uid } });
      } else {
        const plan = await course.coursePointPlan.create({ data: { storeId: sid, name: 'Synthetic 10', points: 10, price: 6000, validDays: 90 } });
        await course.coursePointCard.create({ data: { id: cardId, storeId: sid, planId: plan.id, nameSnapshot: 'Synthetic 10', remaining: 7, requestKey: cardId, expiresAt: new Date('2099-01-01') } });
        await course.courseCardMember.create({ data: { storeId: sid, cardId, customerId: cid } });
        await course.coursePurchase.create({ data: { id: sid + '-sale', storeId: sid, customerId: cid, cardId, planId: plan.id, name: 'Synthetic 10', unit: 'POINT', points: 10, price: 6000, validDays: 90, templateIds: [], status: 'CONFIRMED', transferLastFive: '00000', requestKey: sid + '-sale' } });
        await course.courseMonthlySettlement.create({ data: { id: sid + '-month', storeId: sid, month: '2026-11', revision: 1, fingerprint: 'synthetic-baseline', snapshot: [{ kind: 'FEE', amount: 500, paid: 0 }], actorUserId: uid, reason: 'Synthetic baseline' } });
      }
    }
    await t.test('four module receipts are nonzero, bounded and leave frozen revisions unchanged', async () => {
      for (const mod of Object.keys(fixtures)) {
        const before = await receipt(db, mod, fixtures[mod]);
        assert.equal(before.lessons.length, 1);
        assert.ok(before.revenue.some(r => Number(r.amount ?? r.price) === 6000));
        assert.equal(before.monthly.length, 1);
        assert.equal(fingerprint(await receipt(db, mod, fixtures[mod])), fingerprint(before));
      }
    });
    await t.test('wrong tenant and SQL injection cannot select another fixture', async () => {
      for (const mod of Object.keys(fixtures)) {
        await assert.rejects(receipt(db, mod, { ...fixtures[mod], storeId: 'other-store' }), Blocked);
        await assert.rejects(receipt(db, mod, { ...fixtures[mod], cardId: "' OR true --" }), Blocked);
      }
    });
    await t.test('registry user ID, role, store and member must all match', async () => {
      const i = { userId: 'qa-sports-user', role: 'CUSTOMER', storeId: 'qa-sports', customerId: 'qa-sports-customer', login: { kind: 'email', identifierEnv: 'QA_EMAIL', passwordEnv: 'QA_PASSWORD' } };
      const env = { QA_EMAIL: 'qa-sports-user@example.invalid', QA_PASSWORD: 'not-read-by-db' };
      assert.equal((await verifyIdentity(db, i, env)).storeId, 'qa-sports');
      await assert.rejects(verifyIdentity(db, { ...i, storeId: 'qa-music' }, env), Blocked);
      await assert.rejects(verifyIdentity(db, { ...i, role: 'OWNER' }, env), Blocked);
      await assert.rejects(verifyIdentity(db, i, {}), Blocked);
    });
    await t.test('database enforces read-only even if an adapter attempts a write', async () => {
      await assert.rejects(snapshot(db, async tx => tx.query('UPDATE "CustomerPlanWallet" SET "remainingSessions"=0')), e => e.code === '25006');
      assert.equal((await receipt(db, 'steam', fixtures.steam)).lessons[0].remainingSessions, 7);
    });
    await t.test('repeatable-read sees one consistent snapshot during concurrent changes', async () => {
      await snapshot(db, async tx => {
        const sql = 'SELECT "remainingSessions" FROM "CustomerPlanWallet" WHERE id=$1';
        assert.equal((await tx.query(sql, ['qa-steam-card'])).rows[0].remainingSessions, 7);
        await main.customerPlanWallet.update({ where: { id: 'qa-steam-card' }, data: { remainingSessions: 6 } });
        assert.equal((await tx.query(sql, ['qa-steam-card'])).rows[0].remainingSessions, 7);
      });
      assert.equal((await receipt(db, 'steam', fixtures.steam)).lessons[0].remainingSessions, 6);
    });
  } finally {
    await Promise.allSettled([main.$disconnect(), course.$disconnect(), beauty.$disconnect()]);
    await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await db.end();
  }
});
