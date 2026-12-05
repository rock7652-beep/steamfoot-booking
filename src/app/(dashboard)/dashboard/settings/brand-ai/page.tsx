import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { checkPermission } from "@/lib/permissions";
import { isHqStoreView } from "@/lib/hq-store-view";
import { prisma } from "@/lib/db";
import { addTaiwanDuration, resolveAnalysisRange } from "@/lib/date-utils";
import {
  brandAiDeploymentStatus,
  brandAiServiceState,
  readBrandAiHqSwitch,
} from "@/server/services/brand-ai-control";
import { BRAND_AI_USAGE_MAX_RANGE_DAYS, getBrandAiLiveStatus, getBrandAiUnsent, getBrandAiUsage, getStoreAiDailyBudget, getStoreAiTrialUsage } from "@/server/queries/brand-ai-usage";
import { readBrandAiSwitchAudits } from "@/server/queries/brand-ai-switch-audits";
import { BrandAiOverview } from "./brand-ai-overview";

export default async function BrandAiSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await getCurrentUser();
  // Brand AI is an HQ platform service: real HQ view only (audit.read is ADMIN-only and false in store view).
  if (!user || user.role !== "ADMIN" || await isHqStoreView(user) || !(await checkPermission(user.role, user.staffId, "audit.read")))
    notFound();

  const params = await searchParams;
  const range = resolveAnalysisRange({ ...params, preset: params.preset ?? (params.startDate ? undefined : "today") });
  const tooLong = addTaiwanDuration(range.startDate, BRAND_AI_USAGE_MAX_RANGE_DAYS, "DAY") <= range.endDate;
  const deployment = brandAiDeploymentStatus();
  const [hqSwitch, live, usage, unsent, control, audits, storeTrials, storeBudget] = await Promise.all([
    readBrandAiHqSwitch(),
    getBrandAiLiveStatus(),
    tooLong ? null : getBrandAiUsage(range.startDate, range.endDate),
    tooLong ? null : getBrandAiUnsent(range.startDate, range.endDate),
    prisma.brandAiControl.findUnique({ where: { id: "brand" } }).catch(() => null),
    readBrandAiSwitchAudits().catch(() => []),
    tooLong ? [] : getStoreAiTrialUsage(range.startDate, range.endDate).catch(() => []),
    // Today's spend against the per-store cap does not depend on the chosen range; unreadable is shown as such.
    getStoreAiDailyBudget().catch(() => null),
  ]);
  return (
    <BrandAiOverview
      state={brandAiServiceState(deployment, hqSwitch)}
      hqEnabled={hqSwitch === "enabled"}
      deployment={deployment}
      live={live}
      usage={usage}
      unsent={unsent}
      range={range}
      controlUpdatedAt={control?.updatedAt ?? null}
      audits={audits}
      storeTrials={storeTrials}
      storeBudget={storeBudget}
    />
  );
}
