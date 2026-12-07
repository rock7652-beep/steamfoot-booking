import { formatTWDateTime } from '@/lib/date-utils';
import { makeupStatusLabel, type MakeupProgress } from '@/lib/plan-usage-progress';

/** Appended inside the existing selected-lesson detail; original attendance stays visible. */
export function PlanMakeupDetail({ makeup, noShowLabel='未到' }: { makeup?: MakeupProgress; noShowLabel?:string }) {
  if (!makeup?.records.length) return null;
  return <>{makeup.records.map(row => <span key={row.id} className="block">補課 {formatTWDateTime(new Date(row.date))} · {row.status==='NO_SHOW'?noShowLabel:makeupStatusLabel[row.status]}</span>)}</>;
}
