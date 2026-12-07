// Copied only into the controller's disposable exact-source checkout, never product code.
// Real native checkout + booking transactions. Authentication is tested separately in Chromium.
import { beforeAll, afterAll, it, expect, vi } from 'vitest';
// Unused HTTP authorization wrappers and post-response scheduling are boundaries only;
// checkout, booking, money writes and notification enqueue execute their native code.
vi.mock('@/server/services/course-access', () => ({ courseTransaction: vi.fn() }));
vi.mock('@/lib/feature-gate', () => ({ getStoreLimitsByStoreId: vi.fn() }));
vi.mock('next/server', () => ({ after: () => {} }));
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PrismaClient as Main } from '@prisma/client';
import { PrismaClient, type Prisma, type CourseSession } from '../../../generated/course-client';
import { assignCourseWithCheckout } from '@/server/services/course-assignment-checkout';
import { reserveCourseInTransaction, settleCourseBooking, correctCourseAttendance } from '@/server/services/course-booking';
import { lockCourseStore } from '@/server/services/course-store-lock';
import { readCourseMonthlySettlement } from '@/server/services/course-monthly-settlement';
import { confirmCourseMonth } from '@/server/services/confirm-course-month';
import { recordCourseFeePayment } from '@/server/services/course-fee-payment';
import { resolveBookingConcurrencyTestDatabaseUrl } from '@/__tests__/helpers/booking-concurrency-test-db';
/* TARGET_PROJECTION_IMPORT */

const url = resolveBookingConcurrencyTestDatabaseUrl(process.env);
if (!url) throw Error('Owned disposable PostgreSQL required');
const poolUrl = new URL(url); poolUrl.searchParams.set('connection_limit', '1'); poolUrl.searchParams.set('pool_timeout', '2');
const db = new PrismaClient({ datasourceUrl: poolUrl.href }), main = new Main({ datasourceUrl: poolUrl.href });
const storeId = 'qa-native-' + randomUUID(), userId = storeId + '-owner', customerId = storeId + '-member';
const actor = { storeId, userId, name: 'Synthetic Owner', music: true };
const transact = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => db.$transaction(async tx => { await lockCourseStore(tx, storeId); return work(tx); }, { timeout: 15000 });
beforeAll(async () => {
  const ddl = execFileSync('node_modules/.bin/prisma', ['migrate', 'diff', '--from-empty', '--to-schema-datamodel', 'course-prisma/schema.prisma', '--script'], { encoding: 'utf8' });
  // Generated Prisma DDL contains ordinary statements, no PL/pgSQL bodies.
  for (const statement of ddl.split(';').map(value => value.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
  await main.store.create({ data: { id: storeId, name: 'Synthetic Music', slug: storeId, industryModule: 'COURSE' } });
  await main.user.create({ data: { id: userId, name: 'Synthetic Owner', role: 'OWNER' } });
  await main.staff.create({ data: { storeId, userId, displayName: 'Synthetic Owner', isOwner: true } });
  await main.customer.create({ data: { id: customerId, storeId, name: 'Synthetic Member', phone: '0900000000' } });
  await main.storeFeatureEntitlement.create({ data: { storeId, featureKey: 'business.music', status: 'ENABLED' } });
  await main.messageTemplate.create({ data: { id: 'plan-activation-setting:' + storeId, storeId, name: 'Synthetic notification opt-out', body: 'disabled' } });
}, 60000);
afterAll(async () => { vi.useRealTimers(); await Promise.all([db.$disconnect(), main.$disconnect()]); });

it('native paid checkout → leave → makeup → correction preserves 3200 receipt and one debit, with pool=1', async () => {
  let stage = 'CHECKOUT';
  try {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2030-01-10T00:00:00Z'));
  const room = await db.courseRoom.create({ data: { storeId, name: 'Synthetic Room' } });
  const template = await db.courseTemplate.create({ data: { storeId, name: 'Synthetic Music', durationMinutes: 60, pointCost: 1, capacity: 1, classType: 'PRIVATE', musicTermLessons: 4 } });
  const plan = await db.coursePointPlan.create({ data: { storeId, name: 'Synthetic Four', points: 4, price: 3200, validDays: 35, unit: 'SESSION', templateIds: [template.id], musicTerms: 1 } });
  const checkout = { planId: plan.id, customerId, expiresDate: '2031-01-01', requestKey: randomUUID(), expectedListPrice: 3200, expectedStoreCost: 0, revenueStaffId: '', discountKind: 'AMOUNT' as const, discountValue: 0, paymentMethod: 'BANK_TRANSFER' as const, transferLastFour: '0000' };
  const purchase = await transact(tx => assignCourseWithCheckout(tx, actor, checkout));
  expect((await transact(tx => assignCourseWithCheckout(tx, actor, checkout))).id).toBe(purchase.id);
  expect(purchase).toMatchObject({ price: 3200, points: 4, status: 'CONFIRMED' });
  expect(await db.coursePurchase.count({ where: { storeId } })).toBe(1);
  const sessions: CourseSession[] = [];
  stage = 'TEACHER_FIXTURE';
  const teacherUser = await main.user.create({ data: { name: 'Synthetic Teacher', role: 'STAFF' } });
  const teacher = await main.staff.create({ data: { storeId, userId: teacherUser.id, displayName: 'Synthetic Teacher' } });
  for (const date of ['2030-01-11', '2030-01-12', '2030-01-13']) {
    const session = await db.courseSession.create({ data: { storeId, roomId: room.id, templateId: template.id, coachId: teacher.id, nameSnapshot: 'Synthetic Music', startsAt: new Date(date + 'T10:00:00Z'), endsAt: new Date(date + 'T11:00:00Z'), pointCost: 1, capacity: 1, requestKey: randomUUID(), requestIndex: 0, createdById: userId } });
    sessions.push(session);
    // Rate is fixture input, not an inserted payable/payment/monthly result.
    await db.courseCompensationSnapshot.create({ data: { sessionId: session.id, storeId, staffId: teacher.id, rule: { mode: 'SHARE', value: 50 }, revision: 1, durationMinutes: 60, musicPricePerLesson: 800 } });
  }
  stage = 'RESERVE_LEAVE_REBOOK';
  const source = await transact(tx => reserveCourseInTransaction(tx, actor, { sessionId: sessions[0].id, cardId: purchase.cardId, customerId, requestKey: randomUUID() }, 100));
  async function projectionState(expected: string | undefined) {
    void expected;
    /* TARGET_PROJECTION_ASSERT */
  }
  await transact(tx => settleCourseBooking(tx, actor, source.id, 'STUDENT_LEAVE'));
  const input = { sessionId: sessions[1].id, cardId: purchase.cardId, customerId, requestKey: randomUUID(), makeupForBookingId: source.id };
  const child = await transact(tx => reserveCourseInTransaction(tx, actor, input, 100));
  await projectionState('SCHEDULED');
  expect((await transact(tx => reserveCourseInTransaction(tx, actor, input, 100))).id).toBe(child.id);
  await expect(transact(tx => reserveCourseInTransaction(tx, { ...actor, storeId: 'wrong-store' }, { ...input, requestKey: randomUUID() }, 100))).rejects.toThrow();
  await transact(tx => settleCourseBooking(tx, actor, child.id, 'CANCELLED'));
  await projectionState(undefined);
  const replacement = await transact(tx => reserveCourseInTransaction(tx, actor, { ...input, sessionId: sessions[2].id, requestKey: randomUUID() }, 100));
  vi.setSystemTime(new Date('2030-01-13T12:00:00Z'));
  await transact(tx => settleCourseBooking(tx, actor, replacement.id, 'ATTENDED'));
  await transact(tx => settleCourseBooking(tx, actor, replacement.id, 'ATTENDED'));
  await projectionState('COMPLETED');
  expect(await db.coursePointEntry.count({ where: { bookingId: replacement.id, kind: 'DEBIT' } })).toBe(1);
  expect(await db.coursePointCard.findUniqueOrThrow({ where: { id: purchase.cardId! } })).toMatchObject({ remaining: 3 });
  // Independent expectation: one attended lesson, 3200/4 tuition, 50% => 400.
  stage = 'MONTHLY_SPLIT';
  const month = await transact(tx => readCourseMonthlySettlement(tx, storeId, '2030-01'));
  expect(month.lines.filter(row => row.kind === 'FEE')).toMatchObject([{ id: sessions[2].id, amount: 400, paid: 0, issue: null }]);
  stage = 'MONTHLY_CONFIRM';
  await transact(tx => confirmCourseMonth(tx, actor, { month: '2030-01', fingerprint: month.fingerprint, revision: 0, reason: 'Synthetic acceptance' }));
  const payment = { sessionId: sessions[2].id, requestKey: randomUUID(), expectedAmount: 400, method: 'OTHER', note: 'Synthetic acceptance' };
  stage = 'TEACHER_PAYMENT';
  await transact(tx => recordCourseFeePayment(tx, actor, payment));
  await transact(tx => recordCourseFeePayment(tx, actor, payment));
  expect(await db.courseFeePayment.findMany({ where: { storeId }, select: { amount: true } })).toEqual([{ amount: 400 }]);
  expect((await transact(tx => readCourseMonthlySettlement(tx, storeId, '2030-01'))).lines.filter(row => row.kind === 'FEE')).toMatchObject([{ amount: 400, paid: 400 }]);
  const frozen = await db.courseMonthlySettlement.findMany({ where: { storeId }, select: { snapshot: true } });
  expect(frozen).toHaveLength(1);
  stage = 'CORRECTION_INVARIANTS';
  await transact(tx => correctCourseAttendance(tx, actor, replacement.id, 'RESERVED', 'ATTENDED'));
  await projectionState('SCHEDULED');
  stage = 'CORRECTED_BALANCE';
  expect(await db.coursePointCard.findUniqueOrThrow({ where: { id: purchase.cardId! } })).toMatchObject({ remaining: 4 });
  stage = 'RECEIPT_INVARIANTS';
  expect(await db.coursePurchase.findMany({ where: { storeId }, select: { price: true } })).toEqual([{ price: 3200 }]);
  stage = 'FROZEN_INVARIANTS';
  expect(await db.courseMonthlySettlement.findMany({ where: { storeId }, select: { snapshot: true } })).toEqual(frozen);
  stage = 'CASHBOOK_INVARIANTS';
  const cash = await main.cashbookEntry.findMany({ where: { storeId }, select: { amount: true, type: true } });
  expect(cash.filter(row => row.type === 'INCOME').map(row => Number(row.amount))).toEqual([3200]);
  expect(cash.filter(row => row.type === 'EXPENSE').map(row => Number(row.amount))).toEqual([400]);
  stage = 'NOTIFICATION_INVARIANTS';
  const notifications = await main.$queryRaw<Array<{ status: string }>>`SELECT status FROM "PlanActivationNotification" WHERE "storeId"=${storeId}`;
  expect(notifications).toEqual([{ status: 'SKIPPED' }]);
  if (process.env.QA_NATIVE_FLOW_PATH) writeFileSync(process.env.QA_NATIVE_FLOW_PATH, JSON.stringify({ storeId, ownerId: userId, customerId, cardId: purchase.cardId }), { mode: 0o600 });
  } catch { throw Error('QA_NATIVE_STAGE_' + stage); }
}, 60000);
