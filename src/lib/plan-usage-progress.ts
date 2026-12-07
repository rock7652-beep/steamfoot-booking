export type MakeupRecord = { id: string; date: string; status: 'SCHEDULED' | 'COMPLETED' | 'CANCELLED' | 'LEAVE' | 'NO_SHOW' | 'PARTIAL' };
export type MakeupProgress = {
  state?: 'SCHEDULED' | 'COMPLETED'; records: MakeupRecord[];
  /** Shared original-booking totals, not credit-to-session/person assignments. */
  group?: { total: number; scheduled: number; completed: number; noShow: number; unarranged: number };
};
export const makeupStatusLabel: Record<MakeupRecord['status'], string> = { SCHEDULED: '已排補', COMPLETED: '已補課', CANCELLED: '已取消', LEAVE: '請假', NO_SHOW: '未到', PARTIAL: '部分出席' };
export type PlanUsageDate = { id: string; date: string; customerName?: string; courseName?: string; usageKind?: 'NO_SHOW' | 'LEAVE'; makeup?: MakeupProgress };
export type PlanUsageProgress = { available: false; reason: string } | { available: true; total: number; completed: PlanUsageDate[]; voided: PlanUsageDate[] };
export const unavailablePlanProgress = (): PlanUsageProgress => ({ available: false, reason: '使用日期與方案餘額待核對，請查看完整紀錄。' });

/** Presentation validation only. Never infer missing dates from the current date. */
export function checkedPlanProgress(total: number, remaining: number, completed: PlanUsageDate[], voided: PlanUsageDate[]): PlanUsageProgress {
  if (!Number.isSafeInteger(total) || total < 1 || total > 2000 || !Number.isSafeInteger(remaining) || remaining < 0 || remaining > total || completed.length + voided.length !== total - remaining || [...completed, ...voided].some(row => !Number.isFinite(Date.parse(row.date)))) return unavailablePlanProgress();
  return { available: true, total, completed, voided };
}
