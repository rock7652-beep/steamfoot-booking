import "server-only";
import { prisma } from "@/lib/db";
import { defaultAiButlerSettings, parseAiButlerSettings, type AiButlerSettings } from "@/lib/ai-butler-settings";

import { isPublicKnowledgeReviewUrl } from "./store-ai-public-lookup";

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

/** Recent public references are review material. The approved settings remain the only note input. */
export async function listAiButlerKnowledgeReviewUrls(storeId: string, database: typeof prisma = prisma) {
  const [rows, { settings }] = await Promise.all([database.$queryRaw<{ urls: unknown }[]>`
    SELECT diagnostics->'publicKnowledgeReviewUrls' AS urls
    FROM public."StoreAiTrialLog"
    WHERE "storeId" = ${storeId} AND channel IN ('LINE', 'MSGR')
      AND "createdAt" >= NOW() - INTERVAL '14 days'
      AND jsonb_typeof(diagnostics->'publicKnowledgeReviewUrls') = 'array'
    ORDER BY "createdAt" DESC, id DESC
    LIMIT 20`, readAiButlerSettings(storeId, database)]);
  const approvedUrls = new Set(Object.values(settings.knowledge).flatMap(note => note.match(/https:\/\/[^\s<>"，。；]+/gu) ?? []));
  return [...new Set(rows.flatMap(({ urls }) => Array.isArray(urls) ? urls.filter(isPublicKnowledgeReviewUrl) : []))]
    .filter(url => !approvedUrls.has(url));
}
