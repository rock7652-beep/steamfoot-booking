/**
 * 個人化回流預警（E4）：依顧客實際到店紀錄估算「平常多久來一次」，決定何時列入「好久不見」。
 *
 * 只用規則與統計，不呼叫 AI；輸入為已完成服務的到店日（YYYY-MM-DD），與模組無關，可供各模組共用。
 * 規則見 docs/ai-intelligence-maturity-plan.md 10.12.16（三店回放）：
 *   - 熟客：不重複的到店日 ≥ RETURN_CYCLE_MIN_VISITS。
 *   - 週期：最近一次到店往前 RETURN_CYCLE_LOOKBACK_DAYS 天內、最多 RETURN_CYCLE_MAX_GAPS 個到店間隔的中位數
 *     （中位數不受單次長假影響，比平均更貼近「平常」）。
 *   - 穩定：間隔數 ≥ 2，且變異係數（標準差／平均）≤ RETURN_CYCLE_STABLE_CV。
 *   - 列入門檻：穩定者為「平常間隔 × 2」並限制在 14～30 天；不穩定或資料不足維持 30 天。
 *     「超過」門檻天數才列入，與既有「好久不見」超過 30 天同一口徑。
 * 未回店只代表「該關心」，不判定為已流失。
 */

/** 至少幾個不重複到店日才算熟客（新顧客、只來一兩次的不提早判斷）。 */
export const RETURN_CYCLE_MIN_VISITS = 3;
/** 只看最近一次到店往前幾天內的到店間隔（舊習慣不代表現在）。 */
export const RETURN_CYCLE_LOOKBACK_DAYS = 180;
/** 最多取最近幾個間隔。 */
export const RETURN_CYCLE_MAX_GAPS = 8;
/** 變異係數不超過此值視為週期穩定。 */
export const RETURN_CYCLE_STABLE_CV = 0.75;
/** 個人化門檻下限與上限（天）；上限即既有「好久不見」30 天。 */
export const RETURN_ALERT_MIN_DAYS = 14;
export const RETURN_ALERT_MAX_DAYS = 30;
/** 最近一次到店超過此天數者不再列入（避免把很久以前的顧客一次倒出來）。 */
export const RETURN_OBSERVE_DAYS = 90;

export type ReturnCycle = {
  /** 不重複到店日數 */
  visits: number;
  /** 平常到店間隔（天，中位數）；間隔不足 2 個時為 null */
  usualGapDays: number | null;
  /** 週期是否穩定（決定是否提早） */
  stable: boolean;
  /** 超過此天數未到店即列入 */
  alertAfterDays: number;
};

function dayNumber(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * @param visitDates 已完成服務的到店日（YYYY-MM-DD，可重複、可亂序）；晚於 today 者忽略。
 * @param today      今日（台灣日期 YYYY-MM-DD）
 */
export function returnCycle(visitDates: readonly string[], today: string): ReturnCycle {
  const todayN = dayNumber(today);
  const days = [...new Set(visitDates)].map(dayNumber).filter((n) => n <= todayN).sort((a, b) => a - b);
  const gaps: number[] = [];
  const last = days[days.length - 1];
  for (let i = days.length - 1; i > 0 && gaps.length < RETURN_CYCLE_MAX_GAPS; i--) {
    // 間隔兩端都要在視窗內：視窗外的長期中斷不影響最近的規律。
    if (days[i - 1] <= last - RETURN_CYCLE_LOOKBACK_DAYS) break;
    gaps.push(days[i] - days[i - 1]);
  }
  if (gaps.length < 2) return { visits: days.length, usualGapDays: null, stable: false, alertAfterDays: RETURN_ALERT_MAX_DAYS };
  const usualGapDays = median(gaps);
  const mean = gaps.reduce((s, g) => s + g, 0) / gaps.length;
  const sd = Math.sqrt(gaps.reduce((s, g) => s + (g - mean) ** 2, 0) / gaps.length);
  const stable = days.length >= RETURN_CYCLE_MIN_VISITS && mean > 0 && sd / mean <= RETURN_CYCLE_STABLE_CV;
  const alertAfterDays = stable
    ? Math.min(Math.max(Math.ceil(usualGapDays * 2), RETURN_ALERT_MIN_DAYS), RETURN_ALERT_MAX_DAYS)
    : RETURN_ALERT_MAX_DAYS;
  return { visits: days.length, usualGapDays: Math.round(usualGapDays), stable, alertAfterDays };
}

/** 是否該列入：熟客、最近一次到店在觀察範圍內，且已超過個人門檻。 */
export function isReturnOverdue(cycle: ReturnCycle, daysSinceLastVisit: number): boolean {
  return cycle.visits >= RETURN_CYCLE_MIN_VISITS
    && daysSinceLastVisit > cycle.alertAfterDays
    && daysSinceLastVisit <= RETURN_OBSERVE_DAYS;
}
