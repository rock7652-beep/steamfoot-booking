import assert from 'node:assert/strict';
import pg from 'pg';
import { Blocked, requireThat, fingerprint } from './core.mjs';
import { isIsolatedCourseConnection } from '../../course-preview-scope.mjs';

export function syntheticEmailAllowed(user, identity, env) {
  if (user.email?.endsWith('.invalid')) return true;
  // Exact existing staging seed identity, independently audited in steamfoot-preview.
  // This is a test-side provenance check, never a product authentication exception.
  return identity.synthetic === true && user.id === 'usr-admin-staging-local' && identity.userId === user.id &&
    identity.role === 'ADMIN' && identity.storeId === null && user.email?.endsWith('@staging.local') &&
    env.VERCEL_ENV === 'preview' && [env.DATABASE_URL, env.DIRECT_URL].every(isIsolatedCourseConnection);
}

export async function openDatabase(env) {
  const db = new pg.Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 10000, statement_timeout: 15000, application_name: 'steamfoot-acceptance-readonly' });
  await db.connect();
  await db.query('SET default_transaction_read_only=on');
  return db;
}
export async function snapshot(db, read) {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try { return await read(db); } finally { await db.query('ROLLBACK'); }
}
export async function verifyIdentity(db, i, env) {
  requireThat(i && env[i.login.identifierEnv] && env[i.login.passwordEnv], 'Identity secret binding missing');
  const { rows } = await db.query(`SELECT u.id, u.role, u.status, u.email, u.phone,
    s.id AS "staffId", s."storeId" AS "staffStoreId", s.status AS "staffStatus",
    c.id AS "customerId", c."storeId" AS "customerStoreId"
    FROM "User" u LEFT JOIN "Staff" s ON s."userId"=u.id LEFT JOIN "Customer" c ON c."userId"=u.id WHERE u.id=$1`, [i.userId]);
  const u = rows[0];
  requireThat(rows.length === 1 && u.role === i.role && u.status === 'ACTIVE', 'Synthetic identity absent or inactive');
  // Staff/HQ identifiers must be synthetic addresses; phone accounts are verified against exact ID.
  if (i.login.kind === 'email') requireThat(syntheticEmailAllowed(u, i, env) && u.email === env[i.login.identifierEnv], 'Non-synthetic or mismatched email');
  else requireThat(i.role === 'CUSTOMER' && u.phone === env[i.login.identifierEnv], 'Phone identity mismatch');
  if (i.role === 'OWNER') requireThat(u.staffStoreId === i.storeId && u.staffStatus === 'ACTIVE', 'Owner membership mismatch');
  if (i.role === 'CUSTOMER') requireThat(u.customerId === i.customerId && u.customerStoreId === i.storeId, 'Customer membership mismatch');
  return { userId: u.id, role: u.role, storeId: i.storeId, customerId: i.customerId ?? null };
}

// Native table rows, bounded to explicit synthetic fixture IDs; no copied calculation engine.
// Each result is hashed for reports. Raw financial rows remain in memory only.
export async function receipt(db, mod, f) {
  const query = async (sql, values) => (await db.query(sql, values)).rows;
  const p = [f.storeId, f.cardId];
  return snapshot(db, async () => {
    let lessons, revenue, monthly, teacher;
    if (mod === 'steam') {
      lessons = await query(`SELECT id, "totalSessions", "remainingSessions" FROM "CustomerPlanWallet" WHERE "storeId"=$1 AND id=$2 AND "customerId"=$3`, [...p, f.customerId]);
      requireThat(lessons.length === 1, 'Scoped steam wallet unavailable');
      lessons[0].sessions = await query(`SELECT "sessionNo", status, "bookingId" FROM "WalletSession" WHERE "walletId"=$1 ORDER BY "sessionNo"`, [f.cardId]);
      revenue = await query(`SELECT id, amount::text, status, "paymentStatus", "transactionType" FROM "Transaction" WHERE "storeId"=$1 AND "customerPlanWalletId"=$2 ORDER BY id`, p);
      monthly = await query(`SELECT id, month, status, "netRevenue", "finalReceivable" FROM "StoreSettlement" WHERE "storeId"=$1 AND month=$2 ORDER BY id`, [f.storeId, f.month]);
      // Native report computes obligations; these original source rows must also match the baseline.
      teacher = await query(`SELECT id, amount::text, "revenueStaffId", "serviceStaffId", "transactionType", status FROM "Transaction" WHERE "storeId"=$1 AND "customerPlanWalletId"=$2 ORDER BY id`, p);
    } else if (mod === 'beauty') {
      lessons = await query(`SELECT id, sessions, remaining FROM "BeautyCard" WHERE "storeId"=$1 AND id=$2 AND ("customerId"=$3 OR $3=ANY("memberIds"))`, [...p, f.customerId]);
      requireThat(lessons.length === 1, 'Scoped beauty card unavailable');
      lessons[0].entries = await query(`SELECT id, kind, delta, "appointmentId" FROM "BeautyLedger" WHERE "storeId"=$1 AND "cardId"=$2 ORDER BY id`, p);
      revenue = await query(`SELECT id, kind, amount, "appointmentId" FROM "BeautyPayment" WHERE "storeId"=$1 AND "cardId"=$2 ORDER BY id`, p);
      monthly = await query(`SELECT id, month, fingerprint, lines FROM "BeautySettlement" WHERE "storeId"=$1 AND month=$2 ORDER BY id`, [f.storeId, f.month]);
      teacher = await query(`SELECT id, fee, "technicianId", status, revision FROM "BeautyAppointment" WHERE "storeId"=$1 AND id=ANY($2::text[]) ORDER BY id`, [f.storeId, f.sessionIds ?? []]);
    } else {
      lessons = await query(`SELECT c.id, c.remaining FROM "CoursePointCard" c JOIN "CourseCardMember" m ON m."cardId"=c.id AND m."storeId"=c."storeId" WHERE c."storeId"=$1 AND c.id=$2 AND m."customerId"=$3`, [...p, f.customerId]);
      requireThat(lessons.length === 1, 'Scoped course card unavailable');
      lessons[0].entries = await query(`SELECT id, kind, points, "bookingId" FROM "CoursePointEntry" WHERE "storeId"=$1 AND "cardId"=$2 ORDER BY id`, p);
      revenue = await query(`SELECT id, price, status FROM "CoursePurchase" WHERE "storeId"=$1 AND "cardId"=$2 ORDER BY id`, p);
      monthly = await query(`SELECT id, month, revision, fingerprint, snapshot FROM "CourseMonthlySettlement" WHERE "storeId"=$1 AND month=$2 ORDER BY revision,id`, [f.storeId, f.month]);
      teacher = await query(`SELECT s."sessionId", s."staffId", s.rule, s.revision,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.id,'amount',p.amount,'voidedAt',p."voidedAt") ORDER BY p.id) FROM "CourseFeePayment" p WHERE p."storeId"=s."storeId" AND p."sessionId"=s."sessionId"),'[]'::jsonb) AS payments
        FROM "CourseCompensationSnapshot" s WHERE s."storeId"=$1 AND s."sessionId"=ANY($2::text[]) ORDER BY s."sessionId"`, [f.storeId, f.sessionIds ?? []]);
    }
    return { lessons, revenue, monthly, teacher };
  });
}
export async function lifecycleRows(db, mod, f, ids) {
  requireThat(ids.length >= 3 && new Set(ids).size === ids.length, 'Explicit lifecycle fixture rows required');
  const p = [f.storeId, f.customerId, ids];
  return snapshot(db, async () => {
    if (mod === 'steam') return (await db.query(`SELECT b.id, b."bookingStatus" AS status,b."isMakeup",b."makeupCreditId",
      COALESCE((SELECT jsonb_agg(jsonb_build_object('creditId',l."makeupCreditId",'originalBookingId',c."originalBookingId") ORDER BY l."makeupCreditId") FROM "BookingMakeupCredit" l JOIN "MakeupCredit" c ON c.id=l."makeupCreditId" WHERE l."bookingId"=b.id),'[]'::jsonb) AS sources
      FROM "Booking" b WHERE b."storeId"=$1 AND b."customerId"=$2 AND b.id=ANY($3::text[]) ORDER BY b.id`, p)).rows;
    if (mod === 'beauty') return (await db.query(`SELECT id,status,"cardId",fee FROM "BeautyAppointment" WHERE "storeId"=$1 AND "customerId"=$2 AND id=ANY($3::text[]) ORDER BY id`, p)).rows;
    return (await db.query(`SELECT b.id,b.status,b."cardId",b."makeupForBookingId",c."requestKey" AS "cardRequestKey" FROM "CourseBooking" b LEFT JOIN "CoursePointCard" c ON c.id=b."cardId" AND c."storeId"=b."storeId" WHERE b."storeId"=$1 AND b."customerId"=$2 AND b.id=ANY($3::text[]) ORDER BY b.id`, p)).rows;
  });
}
export function reconcile(domain, actual, expected, nativePayableVerified = false) {
  if (actual == null || expected == null) throw new Blocked('Native domain baseline/adapter missing');
  requireThat(Array.isArray(actual) && actual.length > 0 && Array.isArray(expected) && expected.length > 0, 'Empty evidence cannot prove accounting');
  if (domain === 'revenue') requireThat(actual.some(r => Number(r.amount ?? r.price) > 0), 'Nonzero revenue evidence required');
  // An independently reviewed native-service baseline includes fees/payables, never just zero payments.
  if (domain === 'teacher') requireThat(nativePayableVerified, 'Payment rows alone do not prove native payable/split calculation');
  assert.deepEqual(actual, expected);
  return { hash: fingerprint(actual), rows: actual.length };
}
