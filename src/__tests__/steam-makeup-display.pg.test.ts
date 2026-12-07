// Disposable loopback PostgreSQL only. Projection runs in a READ ONLY
// transaction with one connection. Financial fixtures are deliberately nonzero.
import { beforeAll, afterAll, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { steamProgressBookingSelect } from '@/lib/steam-makeup-progress';
import { walletPlanProgress } from '@/lib/wallet-plan-progress';
const connection = process.env.STEAM_MAKEUP_DISPLAY_PG_URL;
const schema = `steam_makeup_display_${Date.now()}`;
let db: PrismaClient, admin: PrismaClient;
beforeAll(async () => {
  if (!connection) return;
  const url = new URL(connection);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname !== '/postgres') throw Error('Disposable loopback PostgreSQL only');
  admin = new PrismaClient({ datasourceUrl: connection });
  await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  url.searchParams.set('schema', schema); url.searchParams.set('connection_limit', '1');
  db = new PrismaClient({ datasourceUrl: url.toString() });
  const ddl = execFileSync('node_modules/.bin/prisma', ['migrate', 'diff', '--from-empty', '--to-schema-datamodel', 'prisma/schema.prisma', '--script'], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  for (const statement of ddl.split(';').map(s => s.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
  await db.store.create({ data: { id: 'store', name: 'Synthetic Store', slug: schema } });
  await db.user.create({ data: { id: 'user', email: `${schema}@example.invalid`, name: 'Synthetic Staff', role: 'OWNER' } });
  await db.staff.create({ data: { id: 'staff', userId: 'user', storeId: 'store', displayName: 'Synthetic Staff' } });
  await db.customer.create({ data: { id: 'customer', storeId: 'store', name: 'Synthetic Member', phone: '0900000000' } });
  await db.servicePlan.create({ data: { id: 'plan', storeId: 'store', name: 'Synthetic Plan', category: 'PACKAGE', price: 22000, sessionCount: 22 } });
  await db.customerPlanWallet.create({ data: { id: 'wallet', storeId: 'store', customerId: 'customer', planId: 'plan', purchasedPrice: 22000, totalSessions: 22, remainingSessions: 18, startDate: new Date('2026-07-01') } });
  await db.booking.create({ data: { id: 'source', storeId: 'store', customerId: 'customer', bookingDate: new Date('2026-07-07'), slotTime: '16:00', people: 4, bookingStatus: 'NO_SHOW', noShowPolicy: 'DEDUCTED', noShowMakeupGranted: true, customerPlanWalletId: 'wallet' } });
  await db.walletSession.createMany({ data: Array.from({ length: 22 }, (_, i) => ({ id: `slot-${String(i + 1).padStart(2, '0')}`, walletId: 'wallet', sessionNo: i + 1, status: i < 4 ? 'COMPLETED' as const : 'AVAILABLE' as const, bookingId: i < 4 ? 'source' : null, completedAt: i < 4 ? new Date('2026-07-07T04:00Z') : null })) });
  await db.makeupCredit.createMany({ data: Array.from({ length: 4 }, (_, i) => ({ id: `credit-${i}`, storeId: 'store', customerId: 'customer', originalBookingId: 'source' })) });
  await db.transaction.createMany({ data: [
    { id: 'purchase', storeId: 'store', customerId: 'customer', revenueStaffId: 'staff', transactionType: 'PACKAGE_PURCHASE', amount: 22000, netAmount: 22000, customerPlanWalletId: 'wallet' },
    { id: 'debit', storeId: 'store', customerId: 'customer', revenueStaffId: 'staff', transactionType: 'SESSION_DEDUCTION', amount: 0, quantity: 4, bookingId: 'source', customerPlanWalletId: 'wallet' },
  ] });
  await db.storeSettlement.create({ data: { storeId: 'store', month: '2026-07', grossRevenue: 22000, netRevenue: 22000, revenueShareAmount: 2200, finalReceivable: 2200, transactionCount: 1 } });
  await db.staffMonthlyAdjustment.create({ data: { id: 'adjustment', storeId: 'store', staffId: 'staff', month: '2026-07', date: '2026-07-07', direction: 'ADD', amount: 400, reason: 'Synthetic monthly fee fixture' } });
  await db.staffAdjustmentMonth.create({ data: { storeId: 'store', month: '2026-07', locked: true } });
}, 60000);
afterAll(async () => { await db?.$disconnect(); if (admin) { await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await admin.$disconnect(); } });

it.skipIf(!connection)('single-connection readonly reader preserves original ledger, revenue, month and staff records across 4-person changes', async () => {
  const snapshot = async () => ({ wallets: await db.customerPlanWallet.findMany(), sessions: await db.walletSession.findMany({ orderBy: { id: 'asc' } }), transactions: await db.transaction.findMany({ orderBy: { id: 'asc' } }), monthly: await db.storeSettlement.findMany(), staff: await db.staffMonthlyAdjustment.findMany(), locks: await db.staffAdjustmentMonth.findMany() });
  const before = await snapshot();
  const check = async (expected: (string | undefined)[], noShow = 0) => {
    const result = await db.$transaction(async tx => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      const wallet = await tx.customerPlanWallet.findUniqueOrThrow({ where: { id: 'wallet' }, include: { sessions: { orderBy: { id: 'desc' }, include: { booking: { select: steamProgressBookingSelect } } } } });
      return walletPlanProgress(wallet);
    });
    expect(result.available).toBe(true); if (!result.available) throw Error('grid');
    expect(result.total).toBe(22); expect(result.completed).toHaveLength(4);
    expect(result.completed.sort((a, b) => a.id.localeCompare(b.id)).map(row => row.makeup?.state)).toEqual(expected);
    const completed = expected.filter(x => x === 'COMPLETED').length, scheduled = expected.filter(x => x === 'SCHEDULED').length;
    expect(result.completed.every(row => JSON.stringify(row.makeup?.group) === JSON.stringify({total:4,scheduled,completed,noShow,unarranged:4-completed-scheduled-noShow}))).toBe(true);
    expect(result.completed.every(row => row.date === '2026-07-07T00:00:00.000Z')).toBe(true);
    expect(await snapshot()).toEqual(before);
  };
  await check([undefined, undefined, undefined, undefined]);
  for (let i = 0; i < 4; i++) {
    await db.booking.create({ data: { id: `child-${i}`, storeId: 'store', customerId: 'customer', bookingDate: new Date('2026-07-14'), slotTime: '11:00', people: 1, bookingStatus: 'PENDING', isMakeup: true, makeupCreditId: `credit-${i}` } });
    await db.bookingMakeupCredit.create({ data: { bookingId: `child-${i}`, makeupCreditId: `credit-${i}`, storeId: 'store', customerId: 'customer' } });
    await db.makeupCredit.update({ where: { id: `credit-${i}` }, data: { isUsed: true } });
    await check([...Array(i + 1).fill('SCHEDULED'), ...Array(3 - i).fill(undefined)]);
  }
  await db.booking.update({ where: { id: 'child-3' }, data: { bookingStatus: 'COMPLETED' } });
  await check(['COMPLETED', 'SCHEDULED', 'SCHEDULED', 'SCHEDULED']);
  // Native cancellation removes both links and releases the credit. The old
  // cancelled booking remains; a rebooking creates a fresh linked booking.
  await db.bookingMakeupCredit.delete({ where: { makeupCreditId: 'credit-1' } });
  await db.booking.update({ where: { id: 'child-1' }, data: { bookingStatus: 'CANCELLED', makeupCreditId: null } });
  await db.makeupCredit.update({ where: { id: 'credit-1' }, data: { isUsed: false } });
  await check(['COMPLETED', 'SCHEDULED', 'SCHEDULED', undefined]);
  await db.booking.create({ data: { id: 'rebook', storeId: 'store', customerId: 'customer', bookingDate: new Date('2026-07-15'), slotTime: '11:00', people: 1, bookingStatus: 'CONFIRMED', isMakeup: true, makeupCreditId: 'credit-1' } });
  await db.bookingMakeupCredit.create({ data: { bookingId: 'rebook', makeupCreditId: 'credit-1', storeId: 'store', customerId: 'customer' } });
  await db.makeupCredit.update({ where: { id: 'credit-1' }, data: { isUsed: true } });
  await check(['COMPLETED', 'SCHEDULED', 'SCHEDULED', 'SCHEDULED']);
  await db.booking.updateMany({ where: { isMakeup: true, bookingStatus: { in: ['PENDING', 'CONFIRMED'] } }, data: { bookingStatus: 'COMPLETED' } });
  await check(['COMPLETED', 'COMPLETED', 'COMPLETED', 'COMPLETED']);
  await db.booking.update({ where: { id: 'rebook' }, data: { bookingStatus: 'NO_SHOW' } });
  expect((await db.makeupCredit.findUniqueOrThrow({where:{id:'credit-1'}})).isUsed).toBe(true);
  await check(['COMPLETED', 'COMPLETED', 'COMPLETED', undefined], 1);
});
