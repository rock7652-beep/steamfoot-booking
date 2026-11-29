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
import { BRAND_AI_USAGE_MAX_RANGE_DAYS, getBrandAiLiveStatus, getBrandAiUnsent, getBrandAiUsage } from "@/server/queries/brand-ai-usage";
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
  const [hqSwitch, live, usage, unsent, control, audits] = await Promise.all([
    readBrandAiHqSwitch(),
    getBrandAiLiveStatus(),
    tooLong ? null : getBrandAiUsage(range.startDate, range.endDate),
    tooLong ? null : getBrandAiUnsent(range.startDate, range.endDate),
    prisma.brandAiControl.findUnique({ where: { id: "brand" } }).catch(() => null),
    prisma.auditLog.findMany({
      where: { module: "brand_ai", targetType: "BrandAiControl" },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, action: true, createdAt: true, actor: { select: { name: true } } },
    }).catch(() => []),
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
      audits={audits.map((entry) => ({ id: entry.id, enabled: entry.action === "BRAND_AI_ENABLED", actor: entry.actor?.name ?? null, at: entry.createdAt }))}
    />
  );
}
