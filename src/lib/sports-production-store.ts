import "server-only";
import { cache } from "react";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { sportsProductionEnabled } from "../../scripts/sports-production-scope.mjs";
import { AppError } from "@/lib/errors";

// Request-local only: a newly opened store must not wait for another deployment
// or a process-wide cache to expire. Module permissions remain authoritative.
const readSportsStore = cache(async (storeId: string) => {
  const rows = await prisma.$queryRaw<Array<{ enabled: boolean; activationRequired?: boolean }>>`
    SELECT EXISTS (
      SELECT 1 FROM "Store" s
      WHERE s.id = ${storeId} AND s."industryModule"::text = 'COURSE'
        AND EXISTS (SELECT 1 FROM "StoreFeatureEntitlement" e
          WHERE e."storeId" = s.id AND e."featureKey" = 'business.fitness' AND e.status::text = 'ENABLED')
        AND NOT EXISTS (SELECT 1 FROM "StoreFeatureEntitlement" e
          WHERE e."storeId" = s.id AND e."featureKey" = 'business.music' AND e.status::text = 'ENABLED')
    ) AS enabled,
    EXISTS (
      SELECT 1 FROM "Store" s
      WHERE s.id = ${storeId} AND s."industryModule"::text = 'COURSE'
        AND NOT EXISTS (SELECT 1 FROM "StoreFeatureEntitlement" e
          WHERE e."storeId" = s.id AND e."featureKey" IN ('business.fitness', 'business.music') AND e.status::text = 'ENABLED')
    ) AS "activationRequired"
  `;
  if (rows[0]?.activationRequired) throw new AppError("FORBIDDEN", "請先開通運動或音樂模組，才能使用課程功能。");
  return rows[0]?.enabled === true;
});

/** Either module activates a COURSE store; with neither, course features are blocked (gate above). */
export const COURSE_MODULE_FEATURE_KEYS = ["business.fitness", "business.music"] as const;

/** The same rule as a store filter: a COURSE store the module gate rejects. */
export const COURSE_ACTIVATION_REQUIRED = {
  industryModule: "COURSE",
  featureEntitlements: { none: { featureKey: { in: [...COURSE_MODULE_FEATURE_KEYS] }, status: "ENABLED" } },
} satisfies Prisma.StoreWhereInput;

/**
 * Non-throwing, batched form of the activation rule enforced by `readSportsStore`, for background jobs: of the given
 * stores, the COURSE stores with neither module enabled. Course work (reminders) is skipped for them, never failed.
 */
export async function courseStoresRequiringActivation(storeIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(storeIds)];
  if (ids.length === 0) return new Set();
  const rows = await prisma.store.findMany({
    where: { id: { in: ids }, ...COURSE_ACTIVATION_REQUIRED },
    select: { id: true },
  });
  return new Set(rows.map((row) => row.id));
}

export async function sportsProductionStore(storeId?: string): Promise<boolean> {
  if (process.env.VERCEL_ENV !== "production" || !storeId) return false;
  if (!await readSportsStore(storeId)) return false;
  return sportsProductionEnabled(storeId);
}
