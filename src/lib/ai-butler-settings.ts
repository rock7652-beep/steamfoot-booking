/**
 * Store AI butler (門市 AI 數位管家) settings: shape, defaults, validation and the
 * on-duty rule. Pure module (no IO) shared by the server, client and tests.
 *
 * Product boundaries (docs/steamfoot-ai-product-mission.md):
 * - Eligibility is the independent `ai_butler` store feature (HQ three-state);
 *   it never follows a SaaS plan, so SaaS-only stores are unaffected.
 * - These settings record what the store allows. Actual LINE replies and store
 *   actions are delivered in later batches and always re-check server rules.
 * - AI service hours are not bookable hours: being on duty never relaxes any
 *   booking rule.
 */

export const AI_BUTLER_DEFAULT_NAME = "AI 數位管家";
export const AI_BUTLER_STYLE_MAX = 500;
export const AI_BUTLER_NAME_MAX = 20;
export const AI_BUTLER_KNOWLEDGE_MAX = 1000;

export type AiButlerHoursMode = "ALWAYS" | "BUSINESS_HOURS" | "AFTER_HOURS" | "CUSTOM";
export type AiButlerCustomWindow = { weekday: number; start: string; end: string };
export type AiButlerServiceHours = { mode: AiButlerHoursMode; custom: AiButlerCustomWindow[] };

export const AI_BUTLER_HOURS_LABEL: Record<AiButlerHoursMode, string> = {
  ALWAYS: "24 小時服務",
  BUSINESS_HOURS: "依門市營業時間",
  AFTER_HOURS: "非營業時間服務",
  CUSTOM: "自訂星期與時段",
};

/** Capabilities the store may authorise. High-risk work is never listed here: always human. */
/**
 * defaultOn: stores that never saved their work permissions start with lookups and
 * freely reversible booking help (new / reschedule / cancel within the store's rules)
 * on (2026-12-03 user decision). Entitlement-affecting work stays off until the store
 * opts in. Saved rows keep their own values.
 */
export const AI_BUTLER_CAPABILITIES = [
  { key: "services", label: "查詢服務項目與價格", kind: "read", defaultOn: true },
  { key: "availability", label: "查詢可預約時間", kind: "read", defaultOn: true },
  { key: "own_bookings", label: "查詢顧客本人預約", kind: "read", defaultOn: true },
  { key: "own_entitlements", label: "查詢顧客本人有效方案與剩餘權益", kind: "read", defaultOn: true },
  { key: "create_booking", label: "協助新增預約", kind: "write", defaultOn: true },
  { key: "reschedule_booking", label: "協助預約改期", kind: "write", defaultOn: true },
  // 2026-12-08: the store's explicit consent for the AI to move a booking inside the customer self-service cutoff (the
  // customer's own rule stays). Off until the store turns it on; steamfoot only (other modules set their own cutoff).
  { key: "reschedule_within_cutoff", label: "開始前 12 小時內協助改期", kind: "write", defaultOn: false, dependsOn: "reschedule_booking" },
  { key: "cancel_booking", label: "協助取消預約", kind: "write", defaultOn: true },
  { key: "no_show_makeup", label: "依門市規則處理未到與補課券", kind: "write", defaultOn: false },
  { key: "late_arrival", label: "處理顧客晚到", kind: "write", defaultOn: false },
] as const;
export type AiButlerCapability = (typeof AI_BUTLER_CAPABILITIES)[number]["key"];
/**
 * Industry modules the store AI serves (one shared AI core; each module brings its own data and tools). A module
 * offers only the capabilities it has tools for: the rest are never offered, listed or shown for that module, and
 * the store's saved choices for them are kept unchanged. Cross-module P1 (2026-12-03): course stores get lookups; P2-2 adds
 * their members' own booking work (the course booking rules decide; no AI-only setting).
 */
export type StoreAiModule = "steamfoot" | "course" | "beauty";
export const STORE_AI_MODULE_CAPABILITIES: Record<StoreAiModule, readonly AiButlerCapability[]> = {
  steamfoot: AI_BUTLER_CAPABILITIES.map((c) => c.key),
  // P2-2 (2026-12-03): course members' own booking, reschedule and leave, through the member portal's actions.
  course: ["services", "availability", "own_bookings", "own_entitlements", "create_booking", "reschedule_booking", "cancel_booking"],
  // P4-1/P4-2 (2026-12-05): 美業 lookups and the member's own booking, reschedule and cancel, through the member portal's actions.
  beauty: ["services", "availability", "own_bookings", "own_entitlements", "create_booking", "reschedule_booking", "cancel_booking"],
};
/** The store AI module for an industry module id, or null when the store AI does not serve it yet. */
export function storeAiModuleOf(industryModule: string | null | undefined): StoreAiModule | null {
  return industryModule === "steamfoot" || industryModule === "course" || industryModule === "beauty" ? industryModule : null;
}
/** The settings this module can act on: unsupported capabilities are off for this turn (never saved). */
export function storeAiModuleSettings(settings: AiButlerSettings, module: StoreAiModule): AiButlerSettings {
  const supported = new Set(STORE_AI_MODULE_CAPABILITIES[module]);
  return { ...settings, capabilities: Object.fromEntries(Object.entries(settings.capabilities)
    .map(([key, on]) => [key, on && supported.has(key as AiButlerCapability)])) as AiButlerSettings["capabilities"] };
}
export const AI_BUTLER_ALWAYS_HUMAN = ["退款", "金額調整", "例外發券", "任意修改會員權益"] as const;

/**
 * How the AI handles a customer who cannot come after the store's self-cancel
 * deadline. Each store decides; the default leaves it to the manager. The
 * deduction/makeup rules themselves are the store's existing no-show rules.
 */
export const AI_BUTLER_LATE_CANCEL_POLICIES = [
  { key: "NOTIFY_MANAGER", label: "通知店長決定" },
  { key: "DEDUCT_WITH_MAKEUP", label: "扣堂並發放補課券（依門市補課券效期）" },
  { key: "DEDUCT_ONLY", label: "扣堂，不發放補課券" },
] as const;
export type AiButlerLateCancelPolicy = (typeof AI_BUTLER_LATE_CANCEL_POLICIES)[number]["key"];

/**
 * When the AI resumes for a customer after a human-support handoff. Staff
 * replies made in the LINE Official Account Manager are not visible to the
 * system, so only customer messages and staff actions in the back office count.
 *  - MANUAL: until staff close the support case in the Digital Butler leads.
 *  - AUTO: once staff have picked it up (not NEW) and the customer has been
 *    idle for idleMinutes; a case still waiting for a human never times out.
 */
export type AiButlerHumanHandoff = { resume: "MANUAL" | "AUTO"; idleMinutes: number };
export const AI_BUTLER_HANDOFF_IDLE_PRESETS = [5, 15, 30, 60, 120] as const;
export const AI_BUTLER_HANDOFF_IDLE_MIN = 5;
export const AI_BUTLER_HANDOFF_IDLE_MAX = 1440;

export const AI_BUTLER_KNOWLEDGE_FIELDS = [
  { key: "brand", label: "品牌特色" },
  { key: "transport", label: "交通與停車" },
  { key: "firstVisit", label: "首次到店注意事項" },
  { key: "policy", label: "特殊服務政策" },
  { key: "faq", label: "常見問題" },
] as const;
export type AiButlerKnowledgeKey = (typeof AI_BUTLER_KNOWLEDGE_FIELDS)[number]["key"];

export type AiButlerSettings = {
  enabled: boolean;
  assistantName: string | null;
  styleNote: string | null;
  serviceHours: AiButlerServiceHours;
  capabilities: Record<AiButlerCapability, boolean>;
  /** Stored inside the capabilities JSON column (key late_cancel_policy). */
  lateCancelPolicy: AiButlerLateCancelPolicy;
  /** Stored inside the capabilities JSON column (keys human_handoff_*). */
  humanHandoff: AiButlerHumanHandoff;
  knowledge: Partial<Record<AiButlerKnowledgeKey, string>>;
};

/** Default: off, 24h once turned on, adaptive style, read-only work only. */
export function defaultAiButlerSettings(): AiButlerSettings {
  return {
    enabled: false,
    assistantName: null,
    styleNote: null,
    serviceHours: { mode: "ALWAYS", custom: [] },
    capabilities: Object.fromEntries(AI_BUTLER_CAPABILITIES.map((c) => [c.key, c.defaultOn])) as Record<AiButlerCapability, boolean>,
    lateCancelPolicy: "NOTIFY_MANAGER",
    humanHandoff: { resume: "MANUAL", idleMinutes: 30 },
    knowledge: {},
  };
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const clean = (value: unknown, max: number) => {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new Error("INVALID_TEXT");
  const text = value.normalize("NFC").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  if (text.length > max) throw new Error("TEXT_TOO_LONG");
  return text || null;
};

export function parseAiButlerServiceHours(value: unknown): AiButlerServiceHours {
  const raw = (value ?? {}) as { mode?: unknown; custom?: unknown };
  if (!["ALWAYS", "BUSINESS_HOURS", "AFTER_HOURS", "CUSTOM"].includes(String(raw.mode))) throw new Error("INVALID_HOURS_MODE");
  const mode = raw.mode as AiButlerHoursMode;
  const list = Array.isArray(raw.custom) ? raw.custom : [];
  if (list.length > 21) throw new Error("TOO_MANY_WINDOWS");
  const custom = list.map((item) => {
    const w = item as { weekday?: unknown; start?: unknown; end?: unknown };
    if (!Number.isInteger(w.weekday) || (w.weekday as number) < 0 || (w.weekday as number) > 6) throw new Error("INVALID_WEEKDAY");
    if (typeof w.start !== "string" || typeof w.end !== "string" || !TIME.test(w.start) || !TIME.test(w.end) || w.start === w.end)
      throw new Error("INVALID_WINDOW");
    return { weekday: w.weekday as number, start: w.start, end: w.end };
  });
  if (mode === "CUSTOM" && custom.length === 0) throw new Error("CUSTOM_WINDOWS_REQUIRED");
  return { mode, custom: mode === "CUSTOM" ? custom : [] };
}

/** Accepts stored or submitted settings; unknown keys are dropped, invalid values rejected. */
export function parseAiButlerSettings(value: unknown): AiButlerSettings {
  const raw = (value ?? {}) as Record<string, unknown>;
  const base = defaultAiButlerSettings();
  const capabilities = { ...base.capabilities };
  const caps = (raw.capabilities ?? {}) as Record<string, unknown>;
  for (const { key } of AI_BUTLER_CAPABILITIES) if (typeof caps[key] === "boolean") capabilities[key] = caps[key] as boolean;
  const knowledge: AiButlerSettings["knowledge"] = {};
  const know = (raw.knowledge ?? {}) as Record<string, unknown>;
  for (const { key } of AI_BUTLER_KNOWLEDGE_FIELDS) {
    const text = clean(know[key], AI_BUTLER_KNOWLEDGE_MAX);
    if (text) knowledge[key] = text;
  }
  const policyRaw = raw.lateCancelPolicy ?? caps.late_cancel_policy;
  const lateCancelPolicy = AI_BUTLER_LATE_CANCEL_POLICIES.some((p) => p.key === policyRaw)
    ? (policyRaw as AiButlerLateCancelPolicy) : base.lateCancelPolicy;
  const handoffRaw = (raw.humanHandoff ?? { resume: caps.human_handoff_resume, idleMinutes: caps.human_handoff_idle_minutes }) as Record<string, unknown>;
  const idle = Number(handoffRaw.idleMinutes);
  if (raw.humanHandoff !== undefined && (!Number.isInteger(idle) || idle < AI_BUTLER_HANDOFF_IDLE_MIN || idle > AI_BUTLER_HANDOFF_IDLE_MAX))
    throw new Error("INVALID_IDLE_MINUTES");
  const humanHandoff: AiButlerHumanHandoff = {
    resume: handoffRaw.resume === "AUTO" ? "AUTO" : "MANUAL",
    idleMinutes: Number.isInteger(idle) && idle >= AI_BUTLER_HANDOFF_IDLE_MIN && idle <= AI_BUTLER_HANDOFF_IDLE_MAX ? idle : base.humanHandoff.idleMinutes,
  };
  return {
    enabled: raw.enabled === true,
    assistantName: clean(raw.assistantName, AI_BUTLER_NAME_MAX),
    styleNote: clean(raw.styleNote, AI_BUTLER_STYLE_MAX),
    serviceHours: raw.serviceHours === undefined ? base.serviceHours : parseAiButlerServiceHours(raw.serviceHours),
    capabilities,
    lateCancelPolicy,
    humanHandoff,
    knowledge,
  };
}

/** The JSON stored in the capabilities column. */
export function aiButlerCapabilitiesColumn(settings: Pick<AiButlerSettings, "capabilities" | "lateCancelPolicy"> & Partial<Pick<AiButlerSettings, "humanHandoff">>) {
  const handoff = settings.humanHandoff ?? defaultAiButlerSettings().humanHandoff;
  return { ...settings.capabilities, late_cancel_policy: settings.lateCancelPolicy,
    human_handoff_resume: handoff.resume, human_handoff_idle_minutes: handoff.idleMinutes };
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** [start, end) on one day; end <= start means the window crosses midnight into the next day. */
function inWindow(now: number, start: string, end: string) {
  const s = minutes(start), e = minutes(end);
  return e > s ? now >= s && now < e : now >= s || now < e;
}

/**
 * Whether the AI should answer right now. The store switch is checked first.
 * `today`/`yesterday` carry Taipei weekday and the resolved business periods
 * (from the shared business-hours resolver), so holidays and special days apply.
 */
export function isAiButlerOnDuty(input: {
  settings: Pick<AiButlerSettings, "enabled" | "serviceHours">;
  nowHHmm: string;
  today: { weekday: number; periods: { openTime: string; closeTime: string }[] };
  yesterday: { weekday: number };
}): boolean {
  const { settings, nowHHmm, today, yesterday } = input;
  if (!settings.enabled) return false;
  const now = minutes(nowHHmm);
  const open = today.periods.some((p) => inWindow(now, p.openTime, p.closeTime) && minutes(p.closeTime) > minutes(p.openTime));
  switch (settings.serviceHours.mode) {
    case "ALWAYS":
      return true;
    case "BUSINESS_HOURS":
      return open;
    case "AFTER_HOURS":
      return !open;
    case "CUSTOM":
      return settings.serviceHours.custom.some((w) => {
        const crosses = minutes(w.end) <= minutes(w.start);
        if (w.weekday === today.weekday && (crosses ? now >= minutes(w.start) : inWindow(now, w.start, w.end))) return true;
        // The tail of yesterday's window that crosses midnight.
        return crosses && w.weekday === yesterday.weekday && now < minutes(w.end);
      });
  }
}

export function describeAiButlerHours(hours: AiButlerServiceHours): string {
  if (hours.mode !== "CUSTOM") return AI_BUTLER_HOURS_LABEL[hours.mode];
  const days = ["日", "一", "二", "三", "四", "五", "六"];
  return hours.custom.map((w) => `週${days[w.weekday]} ${w.start}–${minutes(w.end) <= minutes(w.start) ? "隔日 " : ""}${w.end}`).join("、");
}
