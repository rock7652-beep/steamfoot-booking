"use server";

import { z } from "zod";
import { prisma } from "@/lib/db";
import { AppError, handleActionError } from "@/lib/errors";
import { requireWritablePermission } from "@/lib/permissions";
import { resolveWriteStoreId } from "@/lib/store";
import { requireStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { aiButlerCapabilitiesColumn, defaultAiButlerSettings, parseAiButlerSettings, type AiButlerSettings } from "@/lib/ai-butler-settings";
import { recordOperationAudit } from "@/server/services/operation-audit";
import { listAiButlerKnowledgeReviewUrls, readAiButlerSettings, type AiButlerSettingsSnapshot } from "@/server/services/ai-butler-settings";
import type { ActionResult } from "@/types";
import { aiButlerKnowledgeHints } from "@/server/services/ai-butler-knowledge-conflicts";

const SECTIONS = ["enabled", "profile", "serviceHours", "capabilities", "knowledge", "humanHandoff"] as const;
const input = z.object({ storeId: z.string().min(1), section: z.enum(SECTIONS), value: z.unknown() });
const SECTION_LABEL: Record<(typeof SECTIONS)[number], string> = {
  enabled: "AI 數位管家開關", profile: "服務方式", serviceHours: "服務時間", capabilities: "工作權限", knowledge: "門市知識", humanHandoff: "真人接手",
};
const VALIDATION_MESSAGE: Record<string, string> = {
  TEXT_TOO_LONG: "內容超過字數上限", INVALID_TEXT: "內容格式不正確", INVALID_HOURS_MODE: "請選擇服務時間",
  CUSTOM_WINDOWS_REQUIRED: "自訂時段至少需要一段", INVALID_WINDOW: "時段格式不正確，開始與結束不可相同",
  INVALID_WEEKDAY: "星期不正確", TOO_MANY_WINDOWS: "自訂時段最多 21 段", INVALID_IDLE_MINUTES: "閒置分鐘需為 5～1440 的整數",
};

/**
 * Saves one section and returns the settings read back after commit, so the
 * page updates only this section (Framework §18). Requires the store's
 * `ai_butler` eligibility to be ENABLED and the store-settings permission.
 */
export async function saveAiButlerSection(raw: unknown): Promise<ActionResult<AiButlerSettingsSnapshot & { knowledgeHints?: string[] }>> {
  try {
    const user = await requireWritablePermission("business_hours.manage");
    const storeId = await resolveWriteStoreId(user);
    const data = input.parse(raw);
    if (data.storeId !== storeId) throw new AppError("CONFLICT", "門市已切換，請重新整理後再設定");
    await requireStoreFeature(storeId, FEATURES.AI_BUTLER);

    await prisma.$transaction(async (tx) => {
      const defaults = defaultAiButlerSettings();
      await tx.$executeRaw`INSERT INTO "StoreAiButlerSetting"("storeId", "serviceHours", "capabilities", "knowledge")
        VALUES (${storeId}, ${JSON.stringify(defaults.serviceHours)}::jsonb, ${JSON.stringify(aiButlerCapabilitiesColumn(defaults))}::jsonb, '{}'::jsonb)
        ON CONFLICT ("storeId") DO NOTHING`;
      await tx.$queryRaw`SELECT "storeId" FROM "StoreAiButlerSetting" WHERE "storeId" = ${storeId} FOR UPDATE`;
      const current = (await readAiButlerSettings(storeId, tx as typeof prisma)).settings;
      let next: AiButlerSettings;
      try {
        const v = (data.value ?? {}) as Record<string, unknown>;
        const patch: Partial<AiButlerSettings> | Record<string, unknown> =
          data.section === "enabled" ? { enabled: v.enabled === true }
          : data.section === "profile" ? { assistantName: v.assistantName, styleNote: v.styleNote }
          : data.section === "serviceHours" ? { serviceHours: v.serviceHours }
          : data.section === "capabilities" ? { capabilities: v.capabilities, lateCancelPolicy: v.lateCancelPolicy ?? current.lateCancelPolicy }
          : data.section === "humanHandoff" ? { humanHandoff: v.humanHandoff }
          : { knowledge: v.knowledge };
        next = parseAiButlerSettings({ ...current, ...patch });
      } catch (error) {
        throw new AppError("VALIDATION", VALIDATION_MESSAGE[(error as Error).message] ?? "設定內容不正確");
      }
      await tx.storeAiButlerSetting.update({
        where: { storeId },
        data: {
          enabled: next.enabled, assistantName: next.assistantName, styleNote: next.styleNote,
          serviceHours: next.serviceHours, capabilities: aiButlerCapabilitiesColumn(next), knowledge: next.knowledge,
          updatedByUserId: user.id,
        },
      });
      await recordOperationAudit({
        actorUserId: user.id, actorRoleSnapshot: user.role, storeId, module: "SHARED",
        targetType: "StoreAiButlerSetting", targetId: storeId,
        action: data.section === "enabled" ? (next.enabled ? "AI_BUTLER_ENABLED" : "AI_BUTLER_DISABLED") : "AI_BUTLER_SETTINGS_UPDATED",
        summary: `更新 ${SECTION_LABEL[data.section]}`,
        before: JSON.parse(JSON.stringify(current)), after: JSON.parse(JSON.stringify(next)),
      }, tx);
    });
    const saved = await readAiButlerSettings(storeId);
    // M5 K5: a saved note that clearly contradicts a back-office price gets a short hint (saved as is; nothing blocked).
    if (data.section === "knowledge") return { success: true, data: { ...saved, knowledgeHints: await aiButlerKnowledgeHints(storeId, saved.settings.knowledge) } };
    return { success: true, data: saved };
  } catch (error) {
    return handleActionError(error);
  }
}


export async function readKnowledgeReviewSources(requestStoreId: string): Promise<ActionResult<string[]>> {
  try {
    const user = await requireWritablePermission("business_hours.manage");
    const storeId = await resolveWriteStoreId(user);
    if (requestStoreId !== storeId) throw new AppError("CONFLICT", "門市已切換，請重新整理後再查看");
    await requireStoreFeature(storeId, FEATURES.AI_BUTLER);
    return { success: true, data: await listAiButlerKnowledgeReviewUrls(storeId) };
  } catch (error) {
    return handleActionError(error);
  }
}
