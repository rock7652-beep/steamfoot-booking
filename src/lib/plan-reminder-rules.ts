import { z } from "zod";

/**
 * Reminder Management Framework — 方案提醒「全店預設＋個別例外」共用規則。
 *
 * 只描述設定，不決定發送：各模組發送引擎仍讀原本的方案欄位
 * （課程 CoursePointPlan.lowBalance*／到期 MessageTemplate；美業 BeautyPlan）。
 * 本檔計算「沿用預設」與「個別設定」並把生效值寫回同一組欄位，
 * 因此不需資料表 migration，也不改變引擎判定。前端預覽、摘要與後端儲存共用同一函式。
 */
export type PlanReminderModule = "course" | "beauty";
export type QuotaUnit = "SESSION" | "POINT" | "VISIT";
export const QUOTA_UNITS = ["SESSION", "POINT", "VISIT"] as const;
export const QUOTA_UNIT_LABEL: Record<QuotaUnit, string> = { SESSION: "堂", POINT: "點", VISIT: "次" };
export const quotaUnitOf = (module: PlanReminderModule, unit: string): QuotaUnit =>
  module === "beauty" ? "VISIT" : unit === "POINT" ? "POINT" : "SESSION";

export type BalanceRule = { enabled: boolean; threshold: number | null };
export type ExpiryRule = { enabled: boolean; days: number[] };
export type PlanRule = { balance: BalanceRule; expiry: ExpiryRule };
export type ReminderField = "balance" | "expiry";
export const REMINDER_FIELDS = ["balance", "expiry"] as const;
export type FieldMode = "default" | "custom";

export type StoreDefaults = {
  balance: { enabled: boolean; thresholds: Partial<Record<QuotaUnit, number>> };
  expiry: ExpiryRule;
};
export type PlanReminderConfig = {
  defaults: StoreDefaults;
  /** 明確選擇「個別設定」的方案；值與預設不同的方案也視為個別設定。 */
  custom: Record<ReminderField, string[]>;
  /** 美業：剩餘提醒開啟或門檻提高的時間，只納入之後有異動的額度，避免一次大量補發。 */
  balanceSince: Record<string, string>;
};
export type PlanReminderPlan = { id: string; name: string; unit: QuotaUnit; isActive: boolean; rule: PlanRule; revision?: number };

export type BalanceChange = { mode: "default" } | { mode: "custom"; value: BalanceRule };
export type ExpiryChange = { mode: "default" } | { mode: "custom"; value: ExpiryRule };
export type PlanChange = { balance?: BalanceChange; expiry?: ExpiryChange };
export type PlanReminderChanges = { defaults?: StoreDefaults; plans: Record<string, PlanChange> };

export const MAX_EXPIRY_DAYS = 6;
export const thresholdMax = (module: PlanReminderModule) => (module === "beauty" ? 10000 : 1000000);
export const planReminderConfigId = (storeId: string) => `plan-reminder-defaults:${storeId}`;

/** 與既有行為一致：課程未設定時到期 14、7 天開啟；美業預設關閉。剩餘提醒皆預設關閉。 */
export function systemDefaults(module: PlanReminderModule): StoreDefaults {
  return { balance: { enabled: false, thresholds: {} }, expiry: { enabled: module === "course", days: [14, 7] } };
}
export function emptyConfig(module: PlanReminderModule): PlanReminderConfig {
  return { defaults: systemDefaults(module), custom: { balance: [], expiry: [] }, balanceSince: {} };
}

export const normalizeDays = (days: number[]) => [...new Set(days)].sort((a, b) => b - a);
const daysSchema = z.array(z.number().int().min(1).max(365)).min(1).max(MAX_EXPIRY_DAYS);
const thresholdSchema = z.number().int().min(0).max(1000000);
export const storeDefaultsSchema = z.object({
  balance: z.object({ enabled: z.boolean(), thresholds: z.object({ SESSION: thresholdSchema.optional(), POINT: thresholdSchema.optional(), VISIT: thresholdSchema.optional() }) }),
  expiry: z.object({ enabled: z.boolean(), days: daysSchema }),
});
const configSchema = z.object({
  v: z.literal(1),
  defaults: storeDefaultsSchema,
  custom: z.object({ balance: z.array(z.string()).max(20000), expiry: z.array(z.string()).max(20000) }),
  balanceSince: z.record(z.string(), z.string()).default({}),
});
export const planChangeSchema = z.object({
  balance: z.union([
    z.object({ mode: z.literal("default") }),
    z.object({ mode: z.literal("custom"), value: z.object({ enabled: z.boolean(), threshold: thresholdSchema.nullable() }) }),
  ]).optional(),
  expiry: z.union([
    z.object({ mode: z.literal("default") }),
    z.object({ mode: z.literal("custom"), value: z.object({ enabled: z.boolean(), days: z.array(z.number().int().min(1).max(365)).max(MAX_EXPIRY_DAYS) }) }),
  ]).optional(),
});
export const planReminderBatchSchema = z.object({
  expectedStoreId: z.string().min(1),
  expectedConfigRevision: z.string().nullable(),
  defaults: storeDefaultsSchema.optional(),
  plans: z.record(z.string().min(1), planChangeSchema).refine(value => Object.keys(value).length <= 5000, "一次最多 5000 個方案"),
  /** 美業：使用者明確修改的方案須符合開啟時的版本。 */
  revisions: z.record(z.string(), z.number().int().nonnegative()).optional(),
  /** 課程：使用者明確修改的方案，開啟時看到的提醒規則；與目前不符即視為並發修改。 */
  baseline: z.record(z.string(), z.object({
    balance: z.object({ enabled: z.boolean(), threshold: z.number().int().nullable() }),
    expiry: z.object({ enabled: z.boolean(), days: z.array(z.number().int()) }),
  })).optional(),
});

/** 無設定列＝沿用系統預設；內容損毀時保守沿用系統預設並標示，儲存會以修訂檢查覆寫。 */
export function parsePlanReminderConfig(body: string | null | undefined, module: PlanReminderModule): { config: PlanReminderConfig; invalid: boolean } {
  if (body == null) return { config: emptyConfig(module), invalid: false };
  try {
    const parsed = configSchema.parse(JSON.parse(body));
    return { config: { defaults: { ...parsed.defaults, expiry: { ...parsed.defaults.expiry, days: normalizeDays(parsed.defaults.expiry.days) } }, custom: parsed.custom, balanceSince: parsed.balanceSince }, invalid: false };
  } catch {
    return { config: emptyConfig(module), invalid: true };
  }
}
export function serializePlanReminderConfig(config: PlanReminderConfig) {
  return JSON.stringify({ v: 1, defaults: config.defaults, custom: { balance: [...config.custom.balance].sort(), expiry: [...config.custom.expiry].sort() }, balanceSince: config.balanceSince });
}

export const sameBalance = (a: BalanceRule, b: BalanceRule) => a.enabled === b.enabled && (!a.enabled || a.threshold === b.threshold);
export const sameExpiry = (a: ExpiryRule, b: ExpiryRule) => a.enabled === b.enabled && (!a.enabled || a.days.join(",") === b.days.join(","));
const sameStoredBalance = (a: BalanceRule, b: BalanceRule) => a.enabled === b.enabled && a.threshold === b.threshold;
const sameStoredExpiry = (a: ExpiryRule, b: ExpiryRule) => a.enabled === b.enabled && a.days.join(",") === b.days.join(",");
export const sameDefaults = (a: StoreDefaults, b: StoreDefaults) =>
  a.balance.enabled === b.balance.enabled && QUOTA_UNITS.every(u => a.balance.thresholds[u] === b.balance.thresholds[u]) &&
  a.expiry.enabled === b.expiry.enabled && a.expiry.days.join(",") === b.expiry.days.join(",");

/** 預設套用到某方案時的實際欄位值；關閉時保留原門檻／天數，再開啟可恢復。 */
export function materializeBalance(defaults: StoreDefaults, unit: QuotaUnit, current: BalanceRule): BalanceRule {
  const threshold = defaults.balance.thresholds[unit];
  return defaults.balance.enabled && threshold !== undefined ? { enabled: true, threshold } : { enabled: false, threshold: current.threshold };
}
export function materializeExpiry(defaults: StoreDefaults, current: ExpiryRule): ExpiryRule {
  return defaults.expiry.enabled ? { enabled: true, days: [...defaults.expiry.days] } : { enabled: false, days: current.days.length ? current.days : [...defaults.expiry.days] };
}

export function fieldModes(config: PlanReminderConfig, plan: PlanReminderPlan, sets = customSets(config)): Record<ReminderField, FieldMode> {
  return {
    balance: sets.balance.has(plan.id) || !sameBalance(plan.rule.balance, materializeBalance(config.defaults, plan.unit, plan.rule.balance)) ? "custom" : "default",
    expiry: sets.expiry.has(plan.id) || !sameExpiry(plan.rule.expiry, materializeExpiry(config.defaults, plan.rule.expiry)) ? "custom" : "default",
  };
}
const customSets = (config: PlanReminderConfig) => ({ balance: new Set(config.custom.balance), expiry: new Set(config.custom.expiry) });

export type PlanState = { plan: PlanReminderPlan; rule: PlanRule; modes: Record<ReminderField, FieldMode>; previousModes: Record<ReminderField, FieldMode>; explicit: boolean; changed: boolean; valueChanged: boolean };
export type PlanReminderComputation = {
  config: PlanReminderConfig;
  states: PlanState[];
  byId: Map<string, PlanState>;
  writes: PlanState[];
  errors: { planId?: string; field?: ReminderField | "defaults"; message: string }[];
  defaultsChanged: Record<ReminderField, boolean>;
  configChanged: boolean;
  summary: { affected: number; followDefault: number; toCustom: number; toDefault: number; customEdited: number };
};

/** 前端（即時預覽、摘要、未儲存判斷）與後端（權威儲存）共用。plans 必須是目前已儲存的值。 */
export function computePlanReminderSave(input: { module: PlanReminderModule; plans: PlanReminderPlan[]; config: PlanReminderConfig; changes: PlanReminderChanges; now?: Date }): PlanReminderComputation {
  const { module, plans, config, changes } = input;
  const nextDefaults = changes.defaults ? { ...changes.defaults, expiry: { ...changes.defaults.expiry, days: normalizeDays(changes.defaults.expiry.days) } } : config.defaults;
  const oldSets = customSets(config);
  const nextSets = customSets(config);
  const since = { ...config.balanceSince };
  const errors: PlanReminderComputation["errors"] = [];
  const max = thresholdMax(module);
  const defaultsChanged = {
    balance: config.defaults.balance.enabled !== nextDefaults.balance.enabled || QUOTA_UNITS.some(u => config.defaults.balance.thresholds[u] !== nextDefaults.balance.thresholds[u]),
    expiry: config.defaults.expiry.enabled !== nextDefaults.expiry.enabled || config.defaults.expiry.days.join(",") !== nextDefaults.expiry.days.join(","),
  };
  if (nextDefaults.balance.enabled) {
    const missing = [...new Set(plans.map(p => p.unit))].filter(u => nextDefaults.balance.thresholds[u] === undefined);
    if (missing.length) errors.push({ field: "defaults", message: `全店預設已開啟剩餘提醒，請填寫${missing.map(u => QUOTA_UNIT_LABEL[u]).join("、")}的門檻。` });
    if (QUOTA_UNITS.some(u => { const t = nextDefaults.balance.thresholds[u]; return t !== undefined && (!Number.isInteger(t) || t < 0 || t > max); })) errors.push({ field: "defaults", message: `剩餘門檻請填 0–${max} 的整數。` });
  }
  if (nextDefaults.expiry.days.length < 1 || nextDefaults.expiry.days.length > MAX_EXPIRY_DAYS) errors.push({ field: "defaults", message: `全店預設到期天數需 1–${MAX_EXPIRY_DAYS} 個。` });

  const states: PlanState[] = plans.map(plan => {
    const previousModes = fieldModes(config, plan, oldSets);
    const change = changes.plans[plan.id];
    const modes = { ...previousModes };
    let balance = plan.rule.balance, expiry = plan.rule.expiry;
    if (change?.balance?.mode === "default" || (!change?.balance && previousModes.balance === "default")) {
      modes.balance = "default"; balance = materializeBalance(nextDefaults, plan.unit, plan.rule.balance);
    } else if (change?.balance?.mode === "custom") {
      modes.balance = "custom"; balance = { enabled: change.balance.value.enabled, threshold: change.balance.value.threshold };
      if (balance.enabled && (balance.threshold === null || !Number.isInteger(balance.threshold) || balance.threshold < 0 || balance.threshold > max))
        errors.push({ planId: plan.id, field: "balance", message: `「${plan.name}」請填寫 0–${max} 的剩餘門檻。` });
    }
    if (change?.expiry?.mode === "default" || (!change?.expiry && previousModes.expiry === "default")) {
      modes.expiry = "default"; expiry = materializeExpiry(nextDefaults, plan.rule.expiry);
    } else if (change?.expiry?.mode === "custom") {
      modes.expiry = "custom";
      const days = normalizeDays(change.expiry.value.days);
      expiry = { enabled: change.expiry.value.enabled, days: days.length ? days : plan.rule.expiry.days.length ? plan.rule.expiry.days : nextDefaults.expiry.days };
      if (expiry.enabled && !days.length) errors.push({ planId: plan.id, field: "expiry", message: `「${plan.name}」請至少保留一個到期提醒天數。` });
    }
    for (const field of REMINDER_FIELDS) { if (modes[field] === "custom") nextSets[field].add(plan.id); else nextSets[field].delete(plan.id); }
    const valueChanged = !sameStoredBalance(balance, plan.rule.balance) || !sameStoredExpiry(expiry, plan.rule.expiry);
    const changed = valueChanged || modes.balance !== previousModes.balance || modes.expiry !== previousModes.expiry;
    if (module === "beauty" && balance.enabled && (!plan.rule.balance.enabled || (balance.threshold ?? 0) > (plan.rule.balance.threshold ?? 0)) && input.now) since[plan.id] = input.now.toISOString();
    return { plan, rule: { balance, expiry }, modes, previousModes, explicit: !!change && changed, changed, valueChanged };
  });
  const next: PlanReminderConfig = { defaults: nextDefaults, custom: { balance: [...nextSets.balance], expiry: [...nextSets.expiry] }, balanceSince: since };
  const changedStates = states.filter(s => s.changed);
  return {
    config: next, states, byId: new Map(states.map(s => [s.plan.id, s])), writes: states.filter(s => s.valueChanged), errors, defaultsChanged,
    configChanged: serializePlanReminderConfig(next) !== serializePlanReminderConfig(config),
    summary: {
      affected: changedStates.length,
      followDefault: changedStates.filter(s => !s.explicit).length,
      toCustom: changedStates.filter(s => s.explicit && REMINDER_FIELDS.some(f => s.previousModes[f] === "default" && s.modes[f] === "custom")).length,
      toDefault: changedStates.filter(s => s.explicit && REMINDER_FIELDS.some(f => s.previousModes[f] === "custom" && s.modes[f] === "default")).length,
      customEdited: changedStates.filter(s => s.explicit && REMINDER_FIELDS.every(f => s.previousModes[f] === s.modes[f])).length,
    },
  };
}

export function balanceText(rule: BalanceRule, unit: QuotaUnit) {
  return rule.enabled && rule.threshold !== null ? `剩 ${rule.threshold} ${QUOTA_UNIT_LABEL[unit]}／用完提醒` : "關閉";
}
export function expiryText(rule: ExpiryRule) {
  return rule.enabled ? `${rule.days.join("、")} 天前` : "關閉";
}
export function defaultsBalanceText(defaults: StoreDefaults, units: QuotaUnit[]) {
  if (!defaults.balance.enabled) return "關閉";
  const parts = units.map(u => defaults.balance.thresholds[u] !== undefined ? `剩 ${defaults.balance.thresholds[u]} ${QUOTA_UNIT_LABEL[u]}` : `${QUOTA_UNIT_LABEL[u]}未設定`);
  return parts.length ? parts.join("／") : "開啟";
}
