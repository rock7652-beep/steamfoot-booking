import { addTaiwanDuration, toLocalDateStr } from "../lib/date-utils";
import { readTrialCareRules, trialCareDueAt } from "../lib/trial-care";

/**
 * 自主維運：功能「已開啟卻沒作用」的唯讀檢查（E3，併入 ops:diagnose-reminder）。第一項為蒸足體驗後關懷。
 * 只把真正缺少紀錄的情形當異常：尚未到發送時間、依規則略過（含顧客停收、已購買、已預約、錯過時段不補發）都不是異常。
 * 純函式，不讀資料庫；資料由唯讀查詢提供。
 */
export const TRIAL_CARE_DUE_GRACE_MS = 30 * 60_000; // 排程每 5 分鐘一次，到點 30 分鐘後仍沒有紀錄才算缺少
export const TRIAL_CARE_RECENT_MARKER_DAYS = 7;

/** featureEntitlement: the store's line_reminder override, if any. Only an override in effect at `now` counts (an expired or
 * not-yet-started one falls back to the plan, as the scheduler's hasStoreFeature does). */
export type TrialCareSettingRow = { storeId: string; enabled: boolean; activatedAt: Date | null; rules: unknown;
  featureEntitlement: { status: string; startsAt: Date | null; expiresAt: Date | null } | null };
/** 首次體驗完成的預約（bookingDate 為營業日）；markerAt 為完成時寫入的體驗關懷標記。 */
export type TrialCareCompletionRow = { storeId: string; customerId: string; bookingDate: string; markerAt: Date | null; customerActive: boolean };
export type TrialCareLogRow = { storeId: string; customerId: string; stage: number; status: string; reason: string | null; createdAt: Date };

export type TrialCareStoreFinding = {
  storeId: string;
  finding: "NOT_ENABLED" | "FEATURE_GATED" | "RULES_UNREADABLE" | "NO_ELIGIBLE_EVENTS" | "OK" | "MARKER_MISSING" | "LOG_MISSING" | "SEND_FAILED" | "SENDING_STUCK";
  recommendedAction: string;
  evidence: {
    completions: number; markerMissing: number; markerMissingRecent: number; markerMissingDates: [string, string] | null;
    due: number; notYetDue: number; sent: number; skipped: Record<string, number>; failed: number; sendingStuck: number;
    logMissing: number; ineligible: number;
  };
};

const ACTIONS: Record<TrialCareStoreFinding["finding"], string> = {
  NOT_ENABLED: "門市未開啟體驗後關懷，屬門市決定，不需處理。",
  FEATURE_GATED: "提醒功能未開放給這家門市，排程依規則不處理，不需處理。",
  RULES_UNREADABLE: "體驗後關懷的設定內容無法讀取，排程也無法使用；請門市重新儲存設定後再檢查。",
  NO_ELIGIBLE_EVENTS: "期間內沒有已到發送時間的首次體驗完成，還無法判斷成效；持續觀察即可。",
  OK: "到期的體驗都有發送或依規則略過的紀錄，功能正常運作。",
  MARKER_MISSING: "近期完成的首次體驗沒有寫入關懷標記，排程不會把他們列為候選。核對完成服務的程式路徑與部署版本；不回填、不補發。",
  LOG_MISSING: "已到發送時間但沒有任何發送或略過紀錄。核對體驗關懷排程的執行紀錄與錯誤；不補發。",
  SEND_FAILED: "有發送失敗紀錄（不自動重送）。核對門市 LINE 連線與錯誤原因。",
  SENDING_STUCK: "有停在發送中的紀錄，結果不明（為避免重複不補發）。核對當時的排程與 LINE 紀錄。",
};

export function diagnoseTrialCareEffectiveness(input: {
  settings: TrialCareSettingRow[]; completions: TrialCareCompletionRow[]; logs: TrialCareLogRow[]; now: Date;
}): TrialCareStoreFinding[] {
  const { now } = input;
  // Business dates follow the Taiwan calendar, as the scheduler does (toLocalDateStr).
  const recentFrom = addTaiwanDuration(toLocalDateStr(now), -TRIAL_CARE_RECENT_MARKER_DAYS, "DAY");
  return input.settings.map((setting) => {
    const evidence: TrialCareStoreFinding["evidence"] = { completions: 0, markerMissing: 0, markerMissingRecent: 0, markerMissingDates: null,
      due: 0, notYetDue: 0, sent: 0, skipped: {}, failed: 0, sendingStuck: 0, logMissing: 0, ineligible: 0 };
    const result = (finding: TrialCareStoreFinding["finding"]): TrialCareStoreFinding => ({ storeId: setting.storeId, finding, recommendedAction: ACTIONS[finding], evidence });
    if (!setting.enabled || !setting.activatedAt) return result("NOT_ENABLED");
    const override = setting.featureEntitlement;
    const overrideActive = override && (!override.startsAt || override.startsAt <= now) && (!override.expiresAt || override.expiresAt > now);
    if (overrideActive && override.status !== "ENABLED") return result("FEATURE_GATED");
    const activatedDay = toLocalDateStr(setting.activatedAt);
    const rows = input.completions.filter((c) => c.storeId === setting.storeId && c.bookingDate >= activatedDay);
    evidence.completions = rows.length;
    // A merged or suspended customer is not a candidate (the scheduler's eligibility), so not a missing marker either.
    const missing = rows.filter((c) => !c.markerAt && c.customerActive).map((c) => c.bookingDate).sort();
    evidence.markerMissing = missing.length;
    evidence.markerMissingRecent = missing.filter((d) => d >= recentFrom).length;
    evidence.markerMissingDates = missing.length ? [missing[0], missing[missing.length - 1]] : null;
    // 與排程相同：每位顧客以最早一筆（標記時間在開啟之後）的完成為準。
    const first = new Map<string, TrialCareCompletionRow>();
    for (const c of [...rows].sort((a, b) => (a.markerAt?.getTime() ?? 0) - (b.markerAt?.getTime() ?? 0)))
      if (c.markerAt && c.markerAt >= setting.activatedAt && !first.has(c.customerId)) first.set(c.customerId, c);
    let rules: ReturnType<typeof readTrialCareRules>;
    try { rules = readTrialCareRules(setting.rules); } catch { return result("RULES_UNREADABLE"); }
    const logs = new Map(input.logs.filter((l) => l.storeId === setting.storeId).map((l) => [`${l.customerId}:${l.stage}`, l]));
    for (const c of first.values()) for (const [stage, rule] of rules.entries()) {
      const log = logs.get(`${c.customerId}:${stage}`);
      const dueAt = trialCareDueAt(c.markerAt!, rule);
      if (!log && dueAt.getTime() + TRIAL_CARE_DUE_GRACE_MS > now.getTime()) { evidence.notYetDue++; continue; }
      evidence.due++;
      if (!log) { if (c.customerActive) evidence.logMissing++; else evidence.ineligible++; continue; }
      if (log.status === "SENT") evidence.sent++;
      else if (log.status === "SKIPPED") { const reason = log.reason ?? "未記錄原因"; evidence.skipped[reason] = (evidence.skipped[reason] ?? 0) + 1; }
      else if (log.status === "FAILED") evidence.failed++;
      else if (log.status === "SENDING" && now.getTime() - log.createdAt.getTime() > TRIAL_CARE_DUE_GRACE_MS) evidence.sendingStuck++;
    }
    if (evidence.markerMissingRecent > 0) return result("MARKER_MISSING");
    if (evidence.logMissing > 0) return result("LOG_MISSING");
    if (evidence.sendingStuck > 0) return result("SENDING_STUCK");
    if (evidence.failed > 0) return result("SEND_FAILED");
    if (evidence.due === 0) return result("NO_ELIGIBLE_EVENTS");
    return result("OK");
  });
}
