import { formatTWDateTime } from '@/lib/date-utils';
import { makeupStatusLabel, type MakeupProgress } from '@/lib/plan-usage-progress';

/** Appended inside the existing selected-lesson detail; original attendance stays visible. */
export function PlanMakeupDetail({ makeup, noShowLabel='未到' }: { makeup?: MakeupProgress; noShowLabel?:string }) {
  if (!makeup || !makeup.records.length && !makeup.group) return null;
  return <>{makeup.group && <span className="block">同筆預約共 {makeup.group.total} 堂 · 已排補 {makeup.group.scheduled} 堂 · 已補課 {makeup.group.completed} 堂 · 補課未到 {makeup.group.noShow} 堂 · 未安排 {makeup.group.unarranged} 堂</span>}{makeup.group && makeup.records.length > 0 && <span className="block">同筆預約補課紀錄：</span>}{makeup.records.map(row => <span key={row.id} className="block">補課 {formatTWDateTime(new Date(row.date))} · {row.status==='NO_SHOW'?noShowLabel:makeupStatusLabel[row.status]}</span>)}</>;
}
