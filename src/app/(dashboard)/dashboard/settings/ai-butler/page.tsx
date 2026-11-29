import { notFound } from "next/navigation";
import { PageShell } from "@/components/desktop";
import { SettingsReturnLink as Link } from "@/components/settings/settings-navigation";
import { getCurrentUser } from "@/lib/session";
import { checkPermission } from "@/lib/permissions";
import { getActiveStoreForRead } from "@/lib/store";
import { getStoreIndustryModule } from "@/lib/industry-module-server";
import { getStoreFeaturePresentation } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { getLineConfigForStore } from "@/lib/line-config";
import { addTaiwanDuration, getNowTaipeiHHmm, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { loadDayBusinessHoursContext } from "@/lib/business-hours-resolver";
import { readAiButlerSettings } from "@/server/services/ai-butler-settings";
import { readStoreAiTrialToday } from "@/server/services/store-ai-trial";
import { AiButlerWorkspace } from "./ai-butler-workspace";

export default async function AiButlerSettingsPage() {
  const user = await getCurrentUser();
  if (!user || !(await checkPermission(user.role, user.staffId, "business_hours.manage"))) notFound();
  const storeId = await getActiveStoreForRead(user);
  if (!storeId) notFound();
  // 2a covers steamfoot stores; other modules read business hours from their own tables.
  if ((await getStoreIndustryModule(storeId)) !== "steamfoot") notFound();
  const presentation = await getStoreFeaturePresentation(storeId, FEATURES.AI_BUTLER);
  if (presentation === "HIDDEN") notFound();

  const back = (
    <Link href="/dashboard/settings?section=ai" className="inline-flex min-h-11 items-center rounded-lg border border-earth-200 px-3 text-sm font-medium text-earth-600">
      ← 返回設定
    </Link>
  );
  if (presentation === "LOCKED")
    return (
      <PageShell className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-4 sm:px-5">
        <div className="flex items-center justify-between gap-3"><h1 className="admin-page-title">AI 數位管家</h1>{back}</div>
        <p className="rounded-xl border border-earth-200 bg-white p-4 text-sm text-earth-600">本店尚未開通 AI 數位管家。開通由總部管理，未開通不影響現有預約、會員、收款與自動提醒。</p>
      </PageShell>
    );

  const today = toLocalDateStr();
  const yesterday = addTaiwanDuration(today, -1, "DAY");
  const [snapshot, day, trialToday] = await Promise.all([readAiButlerSettings(storeId), loadDayBusinessHoursContext(storeId, today), readStoreAiTrialToday(storeId)]);
  const line = getLineConfigForStore(storeId);

  return (
    <PageShell className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-4 px-4 py-4 sm:px-5">
      <div className="flex items-center justify-between gap-3"><h1 className="admin-page-title">AI 數位管家</h1>{back}</div>
      <AiButlerWorkspace
        storeId={storeId}
        initial={snapshot}
        dutyContext={{
          nowHHmm: getNowTaipeiHHmm(),
          today: { weekday: parseTaiwanDateToDbDate(today).getUTCDay(), periods: day.baseRule.periods },
          yesterday: { weekday: parseTaiwanDateToDbDate(yesterday).getUTCDay() },
        }}
        lineConnected={Boolean(line.accessToken && line.channelSecret)}
        trialToday={trialToday}
      />
    </PageShell>
  );
}
