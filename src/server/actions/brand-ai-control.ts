"use server";

import { prisma } from "@/lib/db";
import { AppError, handleActionError } from "@/lib/errors";
import { requireAdminSession } from "@/lib/session";
import {
  brandAiDeploymentStatus,
  brandAiServiceState,
  readBrandAiHqSwitch,
  type BrandAiServiceState,
} from "@/server/services/brand-ai-control";
import type { ActionResult } from "@/types";

export type BrandAiSwitchResult = { enabled: boolean; state: BrandAiServiceState; updatedAt: string };

/**
 * HQ-only (real HQ view, never store view). The returned state is read back
 * from the database after the write, so the UI only shows a confirmed result.
 * Enabling is refused while the deployment-level stop is active.
 */
export async function setBrandAiEnabledAction(enabled: boolean): Promise<ActionResult<BrandAiSwitchResult>> {
  try {
    const user = await requireAdminSession();
    if (typeof enabled !== "boolean") throw new AppError("VALIDATION", "開關值不正確");
    const deployment = brandAiDeploymentStatus();
    if (enabled && !deployment.deploymentEnabled)
      throw new AppError("FORBIDDEN", "部署層已停用品牌智能 AI，需先由部署設定恢復，總部無法從這裡重新啟用");

    const row = await prisma.$transaction(async (tx) => {
      const before = await tx.brandAiControl.findUnique({ where: { id: "brand" } });
      const previous = before?.enabled ?? true;
      const saved = await tx.brandAiControl.upsert({
        where: { id: "brand" },
        create: { id: "brand", enabled, updatedByUserId: user.id },
        update: { enabled, updatedByUserId: user.id },
      });
      if (previous !== enabled)
        await tx.auditLog.create({
          data: {
            actorUserId: user.id,
            actorRoleSnapshot: user.role,
            module: "brand_ai",
            targetType: "BrandAiControl",
            targetId: "brand",
            action: enabled ? "BRAND_AI_ENABLED" : "BRAND_AI_DISABLED",
            summary: enabled ? "總部啟用品牌智能 AI" : "總部停用品牌智能 AI",
            beforeJson: { enabled: previous },
            afterJson: { enabled },
          },
        });
      return saved;
    });
    const confirmed = await readBrandAiHqSwitch();
    return {
      success: true,
      data: {
        enabled: confirmed === "enabled",
        state: brandAiServiceState(deployment, confirmed),
        updatedAt: row.updatedAt.toISOString(),
      },
    };
  } catch (error) {
    return handleActionError(error);
  }
}
