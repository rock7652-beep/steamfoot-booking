import { authorizedStore, reply } from "@/server/services/shared-query-auth";
import { prisma } from "@/lib/db";
import { addTaiwanDuration, isAnalysisDate, toLocalDateStr } from "@/lib/date-utils";
import { hasStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { isStoreBookableStatus } from "@/lib/store-operating-status";
import { loadDayBusinessHoursContext } from "@/lib/business-hours-resolver";
import { readAiButlerSettings } from "@/server/services/ai-butler-settings";
import { readStoreAiModule, storeAiModuleServing } from "@/server/services/store-ai-module";
import { computeDaySlots } from "@/server/services/day-slot-availability";
import { readOpenCourseDay, STORE_AI_COURSE_SCHEDULE_DAYS } from "@/server/services/store-ai-course-tools";
import { STORE_AI_AVAILABILITY_DAYS } from "@/server/services/store-ai-tools";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!process.env.STEAMFOOT_QUERY_GRANTS) return reply(404, { error: "NOT_ENABLED" });
  try {
    const storeId = authorizedStore(request, process.env.STEAMFOOT_QUERY_GRANTS);
    if (!storeId) return reply(401, { error: "UNAUTHORIZED" });
    const params = new URL(request.url).searchParams;
    const date = params.get("date") ?? "";
    const today = toLocalDateStr();
    const days = Math.min(STORE_AI_AVAILABILITY_DAYS, STORE_AI_COURSE_SCHEDULE_DAYS);
    if (params.size !== 1 || !isAnalysisDate(date) || date < today || date > addTaiwanDuration(today, days, "DAY")) {
      return reply(400, { error: "INVALID_QUERY" });
    }

    const denied = () => reply(403, { error: "NOT_AVAILABLE" });
    const store = await prisma.store.findUnique({ where: { id: storeId }, select: { operatingStatus: true } });
    if (!store || !isStoreBookableStatus(store.operatingStatus)) return denied();
    if (!await hasStoreFeature(storeId, FEATURES.AI_BUTLER) ||
        !await hasStoreFeature(storeId, FEATURES.BASIC_BOOKING)) return denied();
    const moduleId = await readStoreAiModule(storeId);
    if (!moduleId || !await storeAiModuleServing(storeId, moduleId)) return denied();
    const { settings } = await readAiButlerSettings(storeId);
    if (!settings.enabled || !settings.capabilities.availability) return denied();

    const ctx = await loadDayBusinessHoursContext(storeId, date);
    const rule = moduleId === "steamfoot" ? ctx.rule : ctx.baseRule;
    const hours = {
      status: rule.source === "none" ? "unspecified" : rule.status,
      periods: rule.periods.map(({ openTime, closeTime }) => ({ openTime, closeTime })),
      extraStarts: moduleId === "steamfoot" && !rule.closed
        ? ctx.slotOverrides.filter(o => o.type === "enabled").map(o => o.startTime) : [],
    };
    const day = { date, timeZone: "Asia/Taipei", module: moduleId, hours };
    if (moduleId === "beauty") return reply(200, { ...day, availability: "MEMBER_REQUIRED" });
    if (moduleId === "course") {
      const { classes } = await readOpenCourseDay(storeId, date);
      return reply(200, { ...day, classes: classes.map(c => ({
        name: c.name, teacher: c.coach, room: c.room, start: c.time, end: c.endTime,
        stopped: "stopped" in c && c.stopped, seatsLeft: "seatsLeft" in c ? c.seatsLeft : 0, selfBookable: c.selfBookable,
      })) });
    }
    const { slots } = await computeDaySlots(storeId, date, { customer: true, allowPast: false });
    return reply(200, { ...day, slots: slots.filter(s => s.available > 0)
      .map(s => ({ start: s.startTime, seatsLeft: s.available })) });
  } catch {
    return reply(503, { error: "QUERY_UNAVAILABLE" });
  }
}
