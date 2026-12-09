"use server";
import { LEGACY_MUSIC_PLAN_IDS, musicPlanWhere } from "@/server/services/music-plan-scope";
import { musicDataScope } from "@/server/services/music-data-scope";
import { prisma } from "@/lib/db";
import { coursePrisma } from "@/lib/course-db";
import { courseManager } from "@/server/services/course-access";
import { lockCourseStore } from "@/server/services/course-store-lock";
import { requireWritablePermission } from "@/lib/permissions";
import { requireStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { courseExpiryPlanId, courseExpiryPlanPrefix } from "@/lib/course-expiry-reminder";
import { courseExpiryPlanSchema, coursePlanReminderSchema, parseCourseExpiryPlan } from "@/lib/course-plan-reminders";
import { computePlanReminderSave, planReminderBatchSchema, quotaUnitOf, type PlanReminderPlan } from "@/lib/plan-reminder-rules";
import { readPlanReminderConfig, writePlanReminderConfig } from "@/server/services/plan-reminder-config";
import { AppError, handleActionError } from "@/lib/errors";
import { revalidatePath } from "next/cache";
export async function getCoursePlanReminderSettings() {
  const { storeId } = await courseManager("business_hours.manage");
  await requireStoreFeature(storeId, FEATURES.LINE_REMINDER);
  const [plans, overrides] = await Promise.all([
    coursePrisma.coursePointPlan.findMany({ where: { storeId, ...musicPlanWhere(storeId) }, select: { id: true, name: true, unit: true, isActive: true, lowBalanceEnabled: true, lowBalanceThreshold: true }, orderBy: [{isActive:"desc"},{name:"asc"}] }),
    prisma.messageTemplate.findMany({ where: {storeId, id: {startsWith: courseExpiryPlanPrefix(storeId)}}, select: {id:true,body:true} }),
  ]);
  const rules = new Map(overrides.map(row => [row.id, row.body]));
  return plans.map(plan => ({ ...plan, expiry: parseCourseExpiryPlan(rules.get(courseExpiryPlanId(storeId, plan.id))) }));
}
export async function saveCoursePlanReminderSetting(input: unknown) {
  try {
    await requireWritablePermission("business_hours.manage");
    const { storeId } = await courseManager("business_hours.manage");
    await requireStoreFeature(storeId, FEATURES.LINE_REMINDER);
    const data = coursePlanReminderSchema.parse(input);
    await prisma.$transaction(async tx => {
      await lockCourseStore(tx, storeId);
      const count = await tx.$executeRaw`UPDATE "CoursePointPlan" SET "lowBalanceEnabled"=${data.enabled},"lowBalanceThreshold"=${data.threshold} WHERE id=${data.planId} AND "storeId"=${storeId}`;
      if (!count) throw new AppError("NOT_FOUND", "找不到本店方案");
      const id = courseExpiryPlanId(storeId, data.planId), body = JSON.stringify(data.expiry);
      await tx.messageTemplate.upsert({ where: {id}, create: {id,storeId,name:"課程方案個別到期提醒設定",channel:"LINE",body}, update:{body} });
    });
    revalidatePath("/dashboard/courses/reminders"); revalidatePath("/dashboard/courses");
    return {success:true as const};
  } catch (error) { return handleActionError(error); }
}

/**
 * Plan IDs managed here. Reads through the given client only: inside the save transaction it must be `tx`,
 * because the transaction already holds the pool's connection (connection_limit=1 in production).
 */
async function coursePlanScope(db: { $queryRaw: typeof prisma.$queryRaw }, storeId: string) {
  const scope = musicDataScope(storeId);
  const rows = await db.$queryRaw<{ id: string }[]>`SELECT p.id FROM "CoursePointPlan" p
    WHERE p."storeId"=${storeId}
      AND (p.unit::text='SESSION' OR NOT EXISTS (SELECT 1 FROM "StoreFeatureEntitlement" e WHERE e."storeId"=${storeId} AND e."featureKey"='business.music' AND e.status::text='ENABLED'))
      AND (${scope}::text IS NULL OR (p.id = ANY(${LEGACY_MUSIC_PLAN_IDS}::text[])) = (${scope}::text = 'legacy'))`;
  return rows.map(row => row.id);
}
type CourseRuleRow = { id: string; name: string; unit: string; isActive: boolean; lowBalanceEnabled: boolean; lowBalanceThreshold: number | null; expiryBody: string | null };
async function readCourseRulePlans(db: { $queryRaw: typeof prisma.$queryRaw }, storeId: string, ids: string[]): Promise<PlanReminderPlan[]> {
  if (!ids.length) return [];
  const prefix = courseExpiryPlanPrefix(storeId);
  const rows = await db.$queryRaw<CourseRuleRow[]>`SELECT p.id,p.name,p.unit::text AS unit,p."isActive",p."lowBalanceEnabled",p."lowBalanceThreshold",t.body AS "expiryBody"
    FROM "CoursePointPlan" p LEFT JOIN "MessageTemplate" t ON t.id=${prefix}||p.id AND t."storeId"=p."storeId"
    WHERE p."storeId"=${storeId} AND p.id=ANY(${ids}) ORDER BY p."isActive" DESC,p.name ASC`;
  return rows.map(row => ({ id: row.id, name: row.name, unit: quotaUnitOf("course", row.unit), isActive: row.isActive, rule: { balance: { enabled: row.lowBalanceEnabled, threshold: row.lowBalanceThreshold }, expiry: parseCourseExpiryPlan(row.expiryBody) } }));
}
/** Reminder Management workspace: effective plan values plus the store default and per-plan exceptions. */
export async function getCoursePlanReminderWorkspace() {
  const { storeId } = await courseManager("business_hours.manage");
  await requireStoreFeature(storeId, FEATURES.LINE_REMINDER);
  const ids = await coursePlanScope(prisma, storeId);
  const [plans, stored] = await Promise.all([readCourseRulePlans(prisma, storeId, ids), readPlanReminderConfig(prisma, storeId, "course")]);
  return { storeId, plans, config: { ...stored.config, balanceSince: {} }, configRevision: stored.revision, configInvalid: stored.invalid };
}
export type CoursePlanReminderWorkspace = Awaited<ReturnType<typeof getCoursePlanReminderWorkspace>>;

/**
 * One atomic save for the store default, batch changes and individual exceptions.
 * Writes only the reminder columns/rows the engines already read; balances, expiry dates,
 * deductions and billing are never touched, and nothing is sent here.
 */
export async function saveCoursePlanReminderBatch(input: unknown) {
  try {
    await requireWritablePermission("business_hours.manage");
    const { storeId } = await courseManager("business_hours.manage");
    await requireStoreFeature(storeId, FEATURES.LINE_REMINDER);
    const data = planReminderBatchSchema.parse(input);
    if (data.expectedStoreId !== storeId) throw new AppError("CONFLICT", "目前門市已切換，修改已保留。請重新開啟。");
    const result = await prisma.$transaction(async tx => {
      await lockCourseStore(tx, storeId);
      // Scope is read under the store lock so a plan created or removed meanwhile is handled consistently.
      const ids = await coursePlanScope(tx, storeId);
      const scope = new Set(ids);
      if (Object.keys(data.plans).some(id => !scope.has(id))) throw new AppError("NOT_FOUND", "找不到本店方案，請重新開啟後再儲存。");
      const stored = await readPlanReminderConfig(tx, storeId, "course", true);
      if (stored.revision !== data.expectedConfigRevision) throw new AppError("CONFLICT", "全店預設已被其他人更新，修改已保留。請重新開啟後再儲存。");
      const plans = await readCourseRulePlans(tx, storeId, ids);
      const current = new Map(plans.map(plan => [plan.id, plan.rule]));
      for (const [id, seen] of Object.entries(data.baseline ?? {})) {
        const now = current.get(id);
        if (now && (now.balance.enabled !== seen.balance.enabled || now.balance.threshold !== seen.balance.threshold || now.expiry.enabled !== seen.expiry.enabled || now.expiry.days.join() !== seen.expiry.days.join()))
          throw new AppError("CONFLICT", "部分方案提醒已被其他人更新，修改已保留。請重新開啟後再儲存。");
      }
      const computed = computePlanReminderSave({ module: "course", plans, config: stored.config, changes: { defaults: data.defaults, plans: data.plans } });
      if (computed.errors.length) throw new AppError("VALIDATION", computed.errors[0].message);
      const balanceGroups = new Map<string, string[]>(), expiryRows: { id: string; body: string }[] = [];
      for (const state of computed.writes) {
        const plan = state.plan;
        if (state.rule.balance.enabled !== plan.rule.balance.enabled || state.rule.balance.threshold !== plan.rule.balance.threshold) {
          const key = JSON.stringify(state.rule.balance);
          balanceGroups.set(key, [...(balanceGroups.get(key) ?? []), plan.id]);
        }
        if (state.rule.expiry.enabled !== plan.rule.expiry.enabled || state.rule.expiry.days.join() !== plan.rule.expiry.days.join())
          expiryRows.push({ id: courseExpiryPlanId(storeId, plan.id), body: JSON.stringify(courseExpiryPlanSchema.parse(state.rule.expiry)) });
      }
      for (const [key, planIds] of balanceGroups) {
        const value = JSON.parse(key) as { enabled: boolean; threshold: number | null };
        const count = await tx.$executeRaw`UPDATE "CoursePointPlan" SET "lowBalanceEnabled"=${value.enabled},"lowBalanceThreshold"=${value.threshold} WHERE "storeId"=${storeId} AND id=ANY(${planIds})`;
        if (count !== planIds.length) throw new AppError("CONFLICT", "部分方案已變更，修改已保留。請重新開啟後再儲存。");
      }
      if (expiryRows.length) await tx.$executeRaw`INSERT INTO "MessageTemplate"(id,"storeId",name,channel,body,"isDefault","createdAt","updatedAt")
        SELECT x.id,${storeId},'課程方案個別到期提醒設定','LINE'::"ReminderChannel",x.body,false,now(),now() FROM unnest(${expiryRows.map(r => r.id)}::text[],${expiryRows.map(r => r.body)}::text[]) AS x(id,body)
        ON CONFLICT (id) DO UPDATE SET body=EXCLUDED.body,"updatedAt"=now() WHERE "MessageTemplate"."storeId"=EXCLUDED."storeId"`;
      if (computed.configChanged || stored.invalid) await writePlanReminderConfig(tx, storeId, computed.config, stored.revision);
      return computed.summary;
    }, { timeout: 30000 });
    revalidatePath("/dashboard/courses/reminders"); revalidatePath("/dashboard/courses");
    // The save is committed; a failed re-read must not be reported as a failed save.
    const workspace = await getCoursePlanReminderWorkspace().catch(() => null);
    return { success: true as const, summary: result, workspace };
  } catch (error) { return handleActionError(error); }
}
