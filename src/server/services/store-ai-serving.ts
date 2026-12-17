import "server-only";
import { messengerTestAllowed } from "./messenger-private-test";
import { prisma } from "@/lib/db";
import { hasStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { isPreviewExternalIntegrationBlocked } from "@/lib/runtime-env";
import { readStoreAiModule, storeAiModuleServing } from "./store-ai-module";
import { loadDayBusinessHoursContext } from "@/lib/business-hours-resolver";
import { addTaiwanDuration, getNowTaipeiHHmm, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { isAiButlerOnDuty } from "@/lib/ai-butler-settings";
import type { BrandAiEnv } from "./brand-ai-provider";
import { readAiButlerSettings } from "./ai-butler-settings";

/** Every gate is server-side and re-read per message; any "no" leaves the existing LINE behaviour unchanged. */
export async function storeAiServingGate(storeId: string, env: BrandAiEnv, database = prisma) {
  if (env.BRAND_AI_ENABLED !== "1" || !env.OPENAI_API_KEY?.trim()) return null;
  if (isPreviewExternalIntegrationBlocked()) return null;
  if (!(await hasStoreFeature(storeId, FEATURES.AI_BUTLER))) return null;
  const aiModuleOfStore = await readStoreAiModule(storeId);
  if (!aiModuleOfStore || !(await storeAiModuleServing(storeId, aiModuleOfStore))) return null;
  const { settings, updatedAt } = await readAiButlerSettings(storeId, database);
  if (!settings.enabled && !messengerTestAllowed(storeId, updatedAt)) return null;
  const today = toLocalDateStr();
  const day = await loadDayBusinessHoursContext(storeId, today);
  const onDuty = isAiButlerOnDuty({
    settings: { ...settings, enabled: true }, nowHHmm: getNowTaipeiHHmm(),
    today: { weekday: parseTaiwanDateToDbDate(today).getUTCDay(), periods: day.baseRule.periods },
    yesterday: { weekday: parseTaiwanDateToDbDate(addTaiwanDuration(today, -1, "DAY")).getUTCDay() },
  });
  return onDuty ? settings : null;
}

/** Existing customer-channel ceiling; retain the deployed legacy env key. Cost/hourly policy is shared by all channels. */
export function storeAiChannelDailyLimit(env: BrandAiEnv) {
  const value = env.STORE_AI_LINE_DAILY_LIMIT;
  return value && /^[1-9]\d{0,4}$/.test(value) ? Number(value) : 300;
}
