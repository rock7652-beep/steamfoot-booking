/**
 * E5 關懷成果追蹤：純計算（不讀資料庫），營運分析與數位店長日報共用，第一版用於蒸足，保留其他模組共用。
 *
 * 口徑（每位顧客只算一次，避免重複歸因）：
 * - 關懷來源：自動通知（已送達）、人工關懷（顧客經營「關懷」紀錄）、AI 服務承接（AI 數位管家記錄並對到顧客的需求）。
 * - 首次關懷時間：顧客的關懷依時間排序；距離上一段觀察起點滿 30 天的關懷才開始新的一段，期間內的其他關懷併入同一段、
 *   不另外歸因。每段的來源是它的第一則關懷。期間內每位顧客只取第一段（起點落在所選期間）。
 * - 觀察期 30 天；未滿 30 天的列為「觀察中」，不列入成果分母。
 * - 成果只看觀察起點之後才建立的預約（關懷前已有的預約不算關懷的成果）：
 *   自行預約（顧客本人，含 AI 代顧客建立）、店長代約、實際回店（之後建立且已完成，含同行到店）、
 *   確認收款的續購（方案購買、交易成功且收款已確認）。
 * - 自然回流對照：同期間、同條件但自動通知沒送達的顧客（未綁定或收不到 LINE 等，與顧客意願無關），期間內沒有任何已送達關懷。
 *   只有兩組人數都足夠、且關懷前活躍度相近時才並列，僅供參考，不代表因果，也不代表 AI 創造營收。
 */
export const CARE_OUTCOME_DAYS = 30;
/** 樣本少於這個人數只顯示人數，不顯示比例。 */
export const CARE_OUTCOME_MIN_SAMPLE = 20;
/** 對照組與關懷組的關懷前 60 天平均到店次數，相差在這個比例內才算條件相近。 */
export const CARE_OUTCOME_COMPARABLE_GAP = 0.25;
export const CARE_OUTCOME_PRIOR_DAYS = 60;

export type CareSource = "auto" | "manual" | "ai";
export const CARE_SOURCES: CareSource[] = ["auto", "manual", "ai"];
export const CARE_SOURCE_LABELS: Record<CareSource, string> = { auto: "自動通知", manual: "人工關懷", ai: "AI 服務承接" };
/** 同一時間點的多則關懷：人工 > AI > 自動（人的行動最直接）。 */
const SOURCE_ORDER: Record<CareSource, number> = { manual: 0, ai: 1, auto: 2 };

export type CareTouch = { customerId: string; at: Date; source: CareSource };
/** date：台灣營業日 YYYY-MM-DD。completed：本人預約已完成。 */
export type CareBooking = { customerId: string; createdAt: Date; date: string; cancelled: boolean; completed: boolean; selfBooked: boolean };
/** 同行顧客已完成的到店（群組預約的個別參與者）。 */
export type CareCompanionVisit = { customerId: string; bookingCreatedAt: Date; date: string };
export type CarePurchase = { customerId: string; at: Date };
/** 沒送達的自動通知（對照組來源）。 */
export type CareUnreached = { customerId: string; at: Date };

export type CareOutcomeCounts = { customers: number; selfBooked: number; staffBooked: number; rebooked: number; visited: number; repurchased: number };
export type CareOutcomeSummary = {
  /** 起點落在期間內的顧客（已滿觀察期＋觀察中）。 */
  total: number;
  observing: number;
  bySource: Record<CareSource, CareOutcomeCounts>;
  all: CareOutcomeCounts;
  comparison: { counts: CareOutcomeCounts; carePriorVisits: number | null; comparisonPriorVisits: number | null;
    /** shown：可並列；small：樣本不足；different：關懷前活躍度差異太大。 */
    status: "shown" | "small" | "different" } | null;
};

const DAY = 86_400_000;
const empty = (): CareOutcomeCounts => ({ customers: 0, selfBooked: 0, staffBooked: 0, rebooked: 0, visited: 0, repurchased: 0 });

/** 每位顧客的觀察起點（依上方口徑分段）。 */
export function careEpisodeStarts<T extends { customerId: string; at: Date }>(touches: T[], order: (t: T) => number = () => 0) {
  const byCustomer = new Map<string, T[]>();
  for (const t of touches) byCustomer.set(t.customerId, [...(byCustomer.get(t.customerId) ?? []), t]);
  const starts = new Map<string, T[]>();
  for (const [customerId, list] of byCustomer) {
    list.sort((a, b) => a.at.getTime() - b.at.getTime() || order(a) - order(b));
    const out: T[] = [];
    for (const t of list) if (!out.length || t.at.getTime() - out[out.length - 1].at.getTime() >= CARE_OUTCOME_DAYS * DAY) out.push(t);
    starts.set(customerId, out);
  }
  return starts;
}

type Facts = { bookings: CareBooking[]; companions: CareCompanionVisit[]; purchases: CarePurchase[] };
type Indexed = { bookings: Map<string, CareBooking[]>; companions: Map<string, CareCompanionVisit[]>; purchases: Map<string, CarePurchase[]> };
function index(facts: Facts): Indexed {
  const group = <T extends { customerId: string }>(rows: T[]) => {
    const map = new Map<string, T[]>();
    for (const row of rows) map.set(row.customerId, [...(map.get(row.customerId) ?? []), row]);
    return map;
  };
  return { bookings: group(facts.bookings), companions: group(facts.companions), purchases: group(facts.purchases) };
}

/** 一位顧客從起點起 30 天內的成果（只看起點之後建立的預約）。 */
function outcome(customerId: string, start: Date, facts: Indexed, dateOf: (d: Date) => string) {
  const end = new Date(start.getTime() + CARE_OUTCOME_DAYS * DAY);
  const endDate = dateOf(end);
  const after = (d: Date) => d.getTime() > start.getTime() && d.getTime() <= end.getTime();
  const own = (facts.bookings.get(customerId) ?? []).filter((b) => !b.cancelled && after(b.createdAt));
  const selfBooked = own.some((b) => b.selfBooked);
  const staffBooked = own.some((b) => !b.selfBooked);
  const visited = own.some((b) => b.completed && b.date <= endDate)
    || (facts.companions.get(customerId) ?? []).some((v) => after(v.bookingCreatedAt) && v.date <= endDate);
  const repurchased = (facts.purchases.get(customerId) ?? []).some((p) => after(p.at));
  return { selfBooked, staffBooked, rebooked: selfBooked || staffBooked, visited, repurchased };
}

function add(counts: CareOutcomeCounts, o: ReturnType<typeof outcome>) {
  counts.customers++;
  if (o.selfBooked) counts.selfBooked++;
  if (o.staffBooked) counts.staffBooked++;
  if (o.rebooked) counts.rebooked++;
  if (o.visited) counts.visited++;
  if (o.repurchased) counts.repurchased++;
}

/** 起點前 60 天本人與同行的完成到店次數（判斷對照組條件是否相近）。 */
function priorVisits(customerId: string, start: Date, facts: Indexed, dateOf: (d: Date) => string) {
  const to = dateOf(start), from = dateOf(new Date(start.getTime() - CARE_OUTCOME_PRIOR_DAYS * DAY));
  const inRange = (date: string) => date >= from && date < to;
  return (facts.bookings.get(customerId) ?? []).filter((b) => b.completed && inRange(b.date)).length
    + (facts.companions.get(customerId) ?? []).filter((v) => inRange(v.date)).length;
}

export function summarizeCareOutcomes(input: Facts & {
  touches: CareTouch[]; unreached: CareUnreached[];
  /** 所選期間（台灣營業日，含頭尾）。 */
  range: { startDate: string; endDate: string };
  now: Date;
  /** 台灣營業日。 */
  dateOf: (d: Date) => string;
}): CareOutcomeSummary {
  const facts = index(input);
  const inRange = (d: Date) => { const date = input.dateOf(d); return date >= input.range.startDate && date <= input.range.endDate; };
  const matured = (d: Date) => d.getTime() + CARE_OUTCOME_DAYS * DAY <= input.now.getTime();
  const bySource = Object.fromEntries(CARE_SOURCES.map((s) => [s, empty()])) as Record<CareSource, CareOutcomeCounts>;
  const all = empty();
  let total = 0, observing = 0;
  const carePrior: number[] = [];
  for (const [customerId, starts] of careEpisodeStarts(input.touches, (t) => SOURCE_ORDER[t.source])) {
    const first = starts.find((t) => inRange(t.at));
    if (!first) continue;
    total++;
    if (!matured(first.at)) { observing++; continue; }
    const o = outcome(customerId, first.at, facts, input.dateOf);
    add(bySource[first.source], o);
    add(all, o);
    carePrior.push(priorVisits(customerId, first.at, facts, input.dateOf));
  }

  // 對照組：沒送達、且前後 30 天內沒有任何已送達關懷的顧客。
  const touchesBy = new Map<string, number[]>();
  for (const t of input.touches) touchesBy.set(t.customerId, [...(touchesBy.get(t.customerId) ?? []), t.at.getTime()]);
  const counts = empty();
  const comparisonPrior: number[] = [];
  for (const [customerId, starts] of careEpisodeStarts(input.unreached)) {
    const first = starts.find((t) => inRange(t.at) && matured(t.at));
    if (!first) continue;
    const at = first.at.getTime();
    if ((touchesBy.get(customerId) ?? []).some((t) => Math.abs(t - at) < CARE_OUTCOME_DAYS * DAY)) continue;
    add(counts, outcome(customerId, first.at, facts, input.dateOf));
    comparisonPrior.push(priorVisits(customerId, first.at, facts, input.dateOf));
  }
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const carePriorVisits = avg(carePrior), comparisonPriorVisits = avg(comparisonPrior);
  const comparison = counts.customers === 0 ? null : {
    counts, carePriorVisits, comparisonPriorVisits,
    status: all.customers < CARE_OUTCOME_MIN_SAMPLE || counts.customers < CARE_OUTCOME_MIN_SAMPLE ? "small" as const
      : comparable(carePriorVisits, comparisonPriorVisits) ? "shown" as const : "different" as const,
  };
  return { total, observing, bySource, all, comparison };
}

function comparable(a: number | null, b: number | null) {
  if (a === null || b === null) return false;
  const high = Math.max(a, b);
  return high === 0 || Math.abs(a - b) / high <= CARE_OUTCOME_COMPARABLE_GAP;
}

/** 人數；樣本足夠時附比例。 */
export function careOutcomeValue(count: number, base: number) {
  return base >= CARE_OUTCOME_MIN_SAMPLE ? `${count} 位（${Math.round((count / base) * 100)}%）` : `${count} 位`;
}

/**
 * 自動通知沒送達的原因（日報引導用）：只有「未綁定」「需重新綁定」可由顧客綁定 LINE 改善；
 * 封鎖與停收是顧客的選擇，不打擾；其他（額度、系統暫停、設定、身分衝突、暫時無法驗證）交由維運處理，不增加店長待辦。
 */
export type CareDeliveryIssue = "unbound" | "rebind" | "other";
export function careDeliveryIssue(reason: string | null | undefined): CareDeliveryIssue {
  const detail = reason ?? "";
  if (/NO_CENTRAL_(USER|LINE)/.test(detail) || detail.includes("未綁定本店 LINE")) return "unbound";
  if (/CENTRAL_LINE_NOT_MESSAGING_REACHABLE|REPEATED_LINE_400_REBIND_REQUIRED|LINE API 400/.test(detail)
    || detail.includes("本店 LINE 綁定尚未確認")) return "rebind";
  return "other";
}
