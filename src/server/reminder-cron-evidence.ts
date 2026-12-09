import { toLocalDateStr } from "../lib/date-utils";

export const REMINDER_STUCK_THRESHOLD_MS = 5 * 60 * 1000;

export function isReminderRunStuck(startedAt: Date, now: Date): boolean {
  return now.getTime() - startedAt.getTime() > REMINDER_STUCK_THRESHOLD_MS;
}

export function courseStoreFailuresOf(summary: unknown): number {
  if (!summary || typeof summary !== "object") return 0;
  const course = (summary as { courseReminders?: unknown }).courseReminders;
  if (!course || typeof course !== "object") return 0;
  const failed = (course as { failedStores?: unknown }).failedStores;
  return typeof failed === "number" && failed > 0 ? failed : 0;
}

export function diagnoseReminderRun(status: string, startedAt: Date, failedCourseStores: number, now = new Date()) {
  const businessDateTW = toLocalDateStr(startedAt);
  switch (status) {
    case "PARTIAL":
      if (failedCourseStores > 0) {
        return {
          businessDateTW,
          finding: "COURSE_STORE_FAILED",
          recommendedAction: "核對同一營業日的備援批次與 Vercel 錯誤紀錄。若備援仍失敗，依錯誤證據修正課程門市批次的失敗點。",
        };
      }
      return {
        businessDateTW,
        finding: "OTHER_PARTIAL",
        recommendedAction: "本批次未記錄課程門市整批失敗。查看該次子任務紀錄，再決定是否需要修正。",
      };
    case "FAILED":
      return {
        businessDateTW,
        finding: "RUN_FAILED_CAUSE_UNKNOWN",
        recommendedAction: "依開始時間核對 Vercel 錯誤與備援批次紀錄，找出失敗階段後再提出修正。",
      };
    case "STARTED":
      if (isReminderRunStuck(startedAt, now)) {
        return {
          businessDateTW,
          finding: "STARTED_STUCK",
          recommendedAction: "已超過五分鐘且無完成紀錄。核對同一營業日的後續批次與 Vercel 執行紀錄。",
        };
      }
      return {
        businessDateTW,
        finding: "RUN_UNFINISHED",
        recommendedAction: "批次尚未超過卡住門檻。稍後核對完成紀錄。",
      };
    case "OK":
    case "OK_EMPTY":
      return { businessDateTW, finding: "RUN_COMPLETED", recommendedAction: "這筆批次已完成，無需修復。" };
    default:
      throw new Error("Unsupported CronRunLog status");
  }
}
