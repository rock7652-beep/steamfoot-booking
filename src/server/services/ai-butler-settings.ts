import "server-only";
import { prisma } from "@/lib/db";
import { defaultAiButlerSettings, parseAiButlerSettings, type AiButlerSettings } from "@/lib/ai-butler-settings";

export type AiButlerSettingsSnapshot = { settings: AiButlerSettings; updatedAt: string | null };

/** Stored settings, or the defaults (AI off) when the store never saved any. */
export async function readAiButlerSettings(storeId: string, database = prisma): Promise<AiButlerSettingsSnapshot> {
  const row = await database.storeAiButlerSetting.findUnique({ where: { storeId } });
  if (!row) return { settings: defaultAiButlerSettings(), updatedAt: null };
  return {
    settings: parseAiButlerSettings({
      enabled: row.enabled, assistantName: row.assistantName, styleNote: row.styleNote,
      serviceHours: row.serviceHours, capabilities: row.capabilities, knowledge: row.knowledge,
    }),
    updatedAt: row.updatedAt.toISOString(),
  };
}
