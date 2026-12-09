import "server-only";
import { AppError } from "@/lib/errors";
import {
  emptyConfig, materializeBalance, materializeExpiry, parsePlanReminderConfig, planReminderConfigId, sameBalance, sameExpiry,
  serializePlanReminderConfig, systemDefaults, type PlanReminderConfig, type PlanReminderModule, type QuotaUnit,
} from "@/lib/plan-reminder-rules";

/** Any Prisma client or transaction on the main database (MessageTemplate lives there for every module). */
type RawClient = {
  $queryRaw: <T = unknown>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T>;
  $executeRaw: (query: TemplateStringsArray, ...values: unknown[]) => Promise<number>;
};
const CONFIG_NAME = "方案提醒全店預設";

const PLACEHOLDER_AT = "1970-01-01 00:00:00";

export async function readPlanReminderConfig(db: RawClient, storeId: string, module: PlanReminderModule, lock = false) {
  const id = planReminderConfigId(storeId);
  const rows = lock
    ? await db.$queryRaw<{ body: string; updatedAt: Date; placeholder: boolean }[]>`SELECT body,"updatedAt",("updatedAt"=${PLACEHOLDER_AT}::timestamp) AS placeholder FROM "MessageTemplate" WHERE id=${id} AND "storeId"=${storeId} FOR UPDATE`
    : await db.$queryRaw<{ body: string; updatedAt: Date; placeholder: boolean }[]>`SELECT body,"updatedAt",("updatedAt"=${PLACEHOLDER_AT}::timestamp) AS placeholder FROM "MessageTemplate" WHERE id=${id} AND "storeId"=${storeId}`;
  const row = rows[0];
  // A placeholder row (see ensurePlanReminderConfigRow) is "no saved default": same config and a null revision.
  if (!row || row.placeholder) return { config: emptyConfig(module), invalid: false, revision: null };
  const { config, invalid } = parsePlanReminderConfig(row.body, module);
  return { config, invalid, revision: row.updatedAt.toISOString() };
}

/**
 * Beauty transactions hold `SELECT … FROM "Store" FOR UPDATE` on their own connection. Inserting the config row
 * from the main connection would need a key-share lock on that Store row (MessageTemplate.storeId FK) and wait
 * for the transaction that is waiting for it. Create the row before such a transaction opens; afterwards only
 * UPDATEs of non-key columns happen, which take no lock on Store.
 */
export async function ensurePlanReminderConfigRow(main: RawClient, storeId: string) {
  await main.$executeRaw`INSERT INTO "MessageTemplate"(id,"storeId",name,channel,body,"isDefault","createdAt","updatedAt") VALUES (${planReminderConfigId(storeId)},${storeId},${CONFIG_NAME},'LINE'::"ReminderChannel",'{}',false,now(),${PLACEHOLDER_AT}::timestamp) ON CONFLICT (id) DO NOTHING`;
}

/**
 * Optimistic revision check: a concurrent default change returns CONFLICT instead of silently overwriting.
 * `insert: false` (beauty, inside a Store-locked transaction) never INSERTs; the row must already exist.
 */
export async function writePlanReminderConfig(db: RawClient, storeId: string, config: PlanReminderConfig, expectedRevision: string | null, options: { insert?: boolean } = {}) {
  const id = planReminderConfigId(storeId), body = serializePlanReminderConfig(config);
  let count: number;
  if (expectedRevision === null) {
    count = await db.$executeRaw`UPDATE "MessageTemplate" SET body=${body},"updatedAt"=clock_timestamp() WHERE id=${id} AND "storeId"=${storeId} AND "updatedAt"=${PLACEHOLDER_AT}::timestamp`;
    if (count === 0 && options.insert !== false)
      count = await db.$executeRaw`INSERT INTO "MessageTemplate"(id,"storeId",name,channel,body,"isDefault","createdAt","updatedAt") VALUES (${id},${storeId},${CONFIG_NAME},'LINE'::"ReminderChannel",${body},false,now(),clock_timestamp()) ON CONFLICT (id) DO NOTHING`;
  } else {
    count = await db.$executeRaw`UPDATE "MessageTemplate" SET body=${body},"updatedAt"=GREATEST(clock_timestamp(),"updatedAt"+interval '1 millisecond') WHERE id=${id} AND "storeId"=${storeId} AND "updatedAt"=(${new Date(expectedRevision).toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
  }
  if (count !== 1) throw new AppError("CONFLICT", "全店預設已被其他人更新，修改已保留。請重新開啟後再儲存。");
}

/**
 * New plans follow the store default. Only fields still holding the system default are filled,
 * so explicit values from a plan form are kept. Stores without a saved default are unchanged.
 */
export async function newPlanReminderValues(db: RawClient, storeId: string, module: PlanReminderModule, unit: QuotaUnit, current: { balance: { enabled: boolean; threshold: number | null }; expiry: { enabled: boolean; days: number[] } }) {
  const { config, revision, invalid } = await readPlanReminderConfig(db, storeId, module);
  if (revision === null || invalid) return null;
  const system = systemDefaults(module);
  const balance = sameBalance(current.balance, materializeBalance(system, unit, current.balance)) ? materializeBalance(config.defaults, unit, current.balance) : current.balance;
  const expiry = sameExpiry(current.expiry, materializeExpiry(system, current.expiry)) ? materializeExpiry(config.defaults, current.expiry) : current.expiry;
  return { balance, expiry };
}

/** Course/music/sports create path (course client on the main database). */
export async function applyCourseNewPlanReminderDefaults(tx: RawClient, storeId: string, plan: { id: string; unit: string; lowBalanceEnabled: boolean; lowBalanceThreshold: number | null }) {
  const current = { balance: { enabled: plan.lowBalanceEnabled, threshold: plan.lowBalanceThreshold }, expiry: { enabled: true, days: [14, 7] } };
  const next = await newPlanReminderValues(tx, storeId, "course", plan.unit === "POINT" ? "POINT" : "SESSION", current);
  if (!next) return null;
  if (next.balance.enabled !== current.balance.enabled || next.balance.threshold !== current.balance.threshold)
    await tx.$executeRaw`UPDATE "CoursePointPlan" SET "lowBalanceEnabled"=${next.balance.enabled},"lowBalanceThreshold"=${next.balance.threshold} WHERE id=${plan.id} AND "storeId"=${storeId}`;
  if (next.expiry.enabled !== current.expiry.enabled || next.expiry.days.join() !== current.expiry.days.join()) {
    const id = `course-expiry-plan:${storeId}:${plan.id}`, body = JSON.stringify({ enabled: next.expiry.enabled, days: next.expiry.days });
    await tx.$executeRaw`INSERT INTO "MessageTemplate"(id,"storeId",name,channel,body,"isDefault","createdAt","updatedAt") VALUES (${id},${storeId},'課程方案個別到期提醒設定','LINE'::"ReminderChannel",${body},false,now(),now()) ON CONFLICT (id) DO UPDATE SET body=EXCLUDED.body,"updatedAt"=now() WHERE "MessageTemplate"."storeId"=EXCLUDED."storeId"`;
  }
  return next;
}

/** Beauty create paths: config is read from the main database, the plan is written in the beauty transaction. */
export async function applyBeautyNewPlanReminderDefaults(main: RawClient, tx: RawClient, storeId: string, plan: { id: string; lowBalanceEnabled: boolean; lowBalanceThreshold: number | null; expiryReminder: unknown }, options: { balanceExplicit?: boolean } = {}) {
  const parsed = plan.expiryReminder as { enabled?: unknown; days?: unknown } | null;
  const expiry = { enabled: parsed?.enabled === true, days: Array.isArray(parsed?.days) ? (parsed.days as number[]) : [14, 7] };
  const current = { balance: { enabled: plan.lowBalanceEnabled, threshold: plan.lowBalanceThreshold }, expiry };
  const found = await newPlanReminderValues(main, storeId, "beauty", "VISIT", current);
  // A plan form that submitted the low-balance fields (even "off") keeps them; only untouched fields follow the default.
  const next = found && options.balanceExplicit ? { ...found, balance: current.balance } : found;
  if (!next || (next.balance.enabled === current.balance.enabled && next.balance.threshold === current.balance.threshold && next.expiry.enabled === expiry.enabled && next.expiry.days.join() === expiry.days.join())) return null;
  const json = JSON.stringify({ enabled: next.expiry.enabled, days: next.expiry.days });
  await tx.$executeRaw`UPDATE "BeautyPlan" SET "lowBalanceEnabled"=${next.balance.enabled},"lowBalanceThreshold"=${next.balance.threshold},"expiryReminder"=${json}::jsonb WHERE id=${plan.id} AND "storeId"=${storeId}`;
  await recordBeautyBalanceSince(main, storeId, plan.id, current.balance, next.balance);
  return next;
}

/**
 * Beauty only: any path that turns a low-balance rule on or raises it records a start time, so the
 * 5-minute worker reminds only balances that change afterwards (no backlog send on a settings save).
 * Runs inside the caller's beauty transaction; a failure aborts that transaction.
 */
export async function recordBeautyBalanceSince(main: RawClient, storeId: string, planId: string, before: { enabled: boolean; threshold: number | null }, after: { enabled: boolean; threshold: number | null }) {
  if (!after.enabled || (before.enabled && (after.threshold ?? 0) <= (before.threshold ?? 0))) return;
  for (let attempt = 0; ; attempt++) {
    const stored = await readPlanReminderConfig(main, storeId, "beauty");
    try {
      await writePlanReminderConfig(main, storeId, { ...stored.config, balanceSince: { ...stored.config.balanceSince, [planId]: new Date().toISOString() } }, stored.revision, { insert: false });
      return;
    } catch (error) { if (attempt >= 2) throw error; }
  }
}
