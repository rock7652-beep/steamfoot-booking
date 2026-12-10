import type { InactiveCustomerRow } from "@/server/queries/customer-care";

/**
 * 好久不見的原因文字（E4）：讓店長一眼看懂為什麼要關心。
 * 有效方案沿用既有寫法；用完／到期未續附上平常到店週期。只描述事實，不判定為流失。
 */
export function inactiveCareText(
  r: Pick<InactiveCustomerRow, "planState" | "daysSinceLastVisit" | "validPackageSessions" | "usualGapDays" | "cycleStable">,
  lastVisitLabel: string,
): { reason: string; meta: string; noPlan: boolean } {
  if (r.planState === "active") {
    return { reason: `已 ${r.daysSinceLastVisit} 天未到店,仍有 ${r.validPackageSessions} 堂`, meta: `最後到店 ${lastVisitLabel}`, noPlan: false };
  }
  const plan = r.planState === "expired" ? "方案已到期" : "套票已用完";
  const cycle = r.cycleStable && r.usualGapDays != null ? `平常約 ${r.usualGapDays} 天來一次` : "到店間隔不固定";
  return { reason: `已 ${r.daysSinceLastVisit} 天未到店,${plan}未續`, meta: `${cycle}｜最後到店 ${lastVisitLabel}`, noPlan: true };
}
