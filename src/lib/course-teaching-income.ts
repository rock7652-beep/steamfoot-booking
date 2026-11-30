export const UNASSIGNED_TEACHING_INCOME = "unassigned";
export const MULTI_ITEM_TEACHING_INCOME = "multiple";

export type TeachingIncomeItem = { id: string; name: string };
type TeachingIncomeReceipt = { teachingItemId?: string; netAmount: number; refund: boolean };

export function courseTeachingIncomeItem(
  subjectIds: readonly string[],
  templateIds: readonly string[],
  subjectByTemplate: ReadonlyMap<string, string | null>,
  knownSubjects: ReadonlySet<string>,
) {
  const candidates = subjectIds.length ? subjectIds : templateIds.map(id => subjectByTemplate.get(id));
  if (!candidates.length || candidates.some(id => !id || !knownSubjects.has(id))) return UNASSIGNED_TEACHING_INCOME;
  return new Set(candidates).size > 1 ? MULTI_ITEM_TEACHING_INCOME : `subject:${candidates[0]}`;
}

export function summarizeCourseTeachingIncome(rows: readonly TeachingIncomeReceipt[], items: readonly TeachingIncomeItem[]) {
  const labels = new Map([
    ...items.map(({id,name}) => [id,name] as const),
    [UNASSIGNED_TEACHING_INCOME, "未歸類"],
    [MULTI_ITEM_TEACHING_INCOME, "跨教學項目方案"],
  ]);
  const groups = new Map<string, {id:string; name:string; received:number; refunds:number; net:number}>();
  for (const row of rows) {
    const id = row.teachingItemId && labels.has(row.teachingItemId) ? row.teachingItemId : UNASSIGNED_TEACHING_INCOME;
    const group = groups.get(id) ?? {id,name:labels.get(id)!,received:0,refunds:0,net:0};
    if (row.refund) group.refunds -= row.netAmount;
    else group.received += row.netAmount;
    group.net += row.netAmount;
    groups.set(id, group);
  }
  return [...groups.values()].sort((a,b) => b.net-a.net || a.name.localeCompare(b.name, "zh-Hant"));
}
