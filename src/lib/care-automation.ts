/**
 * E6 自主顧客關懷（回店關懷）：各產業共用的純規則。
 *
 * - 只用模板填入白名單事實（稱呼、店名），不呼叫 AI、不含價格、優惠或健康內容。
 * - 模式分「關閉／人工確認／自動關懷」，預設關閉；自動關懷（E6-C）需達試行門檻並由店長明確授權，本階段不開放。
 * - 防護由系統共用規則決定，不提供給店家調整：每人 30 天最多 1 則（跨類型）、近 7 天已有其他自動通知不送、
 *   每店每日上限、台灣時間 10:00～20:00 才送、需顧客明確同意、停收立即生效。
 */
import type { CareReason } from "@/lib/customer-care-lifecycle";

export const CARE_AUTOMATION_KINDS = ["cancelled", "inactive"] as const satisfies readonly CareReason[];
export type CareAutomationKind = (typeof CARE_AUTOMATION_KINDS)[number];
export const isCareAutomationKind = (value: unknown): value is CareAutomationKind =>
  typeof value === "string" && (CARE_AUTOMATION_KINDS as readonly string[]).includes(value);

export const CARE_AUTOMATION_KIND_LABELS: Record<CareAutomationKind, string> = {
  cancelled: "取消後關懷",
  inactive: "回店關懷",
};
/** 每種類型涵蓋的對象（設定卡與說明共用）。 */
export const CARE_AUTOMATION_KIND_SCOPE: Record<CareAutomationKind, string> = {
  cancelled: "預約取消後 7 天仍未再預約（體驗未到店，或會員目前沒有可用方案）",
  inactive: "套票用完或到期後，超過平常到店週期仍未回店的熟客",
};

export const CARE_AUTOMATION_MODES = ["OFF", "CONFIRM", "AUTO"] as const;
export type CareAutomationMode = (typeof CARE_AUTOMATION_MODES)[number];
export const CARE_AUTOMATION_MODE_LABELS: Record<CareAutomationMode, string> = {
  OFF: "關閉",
  CONFIRM: "人工確認",
  AUTO: "自動關懷",
};
/** 本階段可由店家選擇的模式；自動關懷需另經驗收與店長明確授權，不自動切換。 */
export const CARE_AUTOMATION_SELECTABLE_MODES: readonly CareAutomationMode[] = ["OFF", "CONFIRM"];
export const readCareAutomationMode = (value: unknown): CareAutomationMode =>
  (CARE_AUTOMATION_MODES as readonly unknown[]).includes(value) ? (value as CareAutomationMode) : "OFF";

/** 每位顧客兩則 E6 關懷之間至少間隔（跨類型）。 */
export const CARE_AUTOMATION_MIN_GAP_DAYS = 30;
/** 近 N 天已收到其他自動通知（體驗後關懷、方案提醒等）就不送。 */
export const CARE_AUTOMATION_RECENT_NOTICE_DAYS = 7;
/** 每店每日最多送出則數。 */
export const CARE_AUTOMATION_DAILY_STORE_CAP = 10;
/** 台灣時間可發送時段 [start, end)。 */
export const CARE_AUTOMATION_SEND_HOURS = { start: 10, end: 20 } as const;
/** 模板長度上限（LINE 一則訊息可讀範圍）。 */
export const CARE_AUTOMATION_BODY_MAX = 300;
export const CARE_AUTOMATION_VARIABLES = ["{{customerName}}", "{{storeName}}"] as const;

export const CARE_AUTOMATION_DEFAULT_BODIES: Record<CareAutomationKind, string> = {
  cancelled: "{{customerName}} 您好，這裡是{{storeName}}。前陣子的預約取消了，想關心您最近還好嗎？需要時直接回覆這則訊息，我們幫您安排時間。",
  inactive: "{{customerName}} 您好，這裡是{{storeName}}。好一陣子沒見到您了，最近還好嗎？想再來放鬆時，直接回覆這則訊息，我們幫您安排時間。",
};

export function careAutomationBody(kind: CareAutomationKind, body: string | null | undefined): string {
  return body?.trim() ? body : CARE_AUTOMATION_DEFAULT_BODIES[kind];
}

/** 模板檢查：只允許兩個變數、不可空白、不可超過長度。回傳錯誤訊息或 null。 */
export function validateCareAutomationBody(body: string): string | null {
  const text = body.trim();
  if (!text) return "請輸入訊息內容。";
  if (text.length > CARE_AUTOMATION_BODY_MAX) return `訊息內容最多 ${CARE_AUTOMATION_BODY_MAX} 字。`;
  const unknown = (text.match(/\{\{[^}]*\}\}/g) ?? []).filter(v => !(CARE_AUTOMATION_VARIABLES as readonly string[]).includes(v));
  if (unknown.length) return `只能使用 ${CARE_AUTOMATION_VARIABLES.join("、")}。`;
  return null;
}

export function renderCareAutomationBody(body: string, customerName: string, storeName: string): string {
  return body.replaceAll("{{customerName}}", customerName.trim() || "您").replaceAll("{{storeName}}", storeName);
}

/** 事件識別：同一事件只會關懷一次。E1 以原預約日與時段，E4 以最後一次到店日。 */
export function careAutomationEpisodeKey(kind: CareAutomationKind, fact: { bookingDate?: string; slotTime?: string; lastVisitDate?: string }): string | null {
  if (kind === "cancelled") return fact.bookingDate && fact.slotTime ? `cancelled:${fact.bookingDate}:${fact.slotTime}` : null;
  return fact.lastVisitDate ? `inactive:${fact.lastVisitDate}` : null;
}

export function taipeiHour(now: Date): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Taipei", hour: "2-digit", hourCycle: "h23" }).format(now));
}
export function withinCareAutomationHours(now: Date): boolean {
  const hour = taipeiHour(now);
  return hour >= CARE_AUTOMATION_SEND_HOURS.start && hour < CARE_AUTOMATION_SEND_HOURS.end;
}

/** 發送前的事實（每位顧客、每次送出前都重新讀取）。 */
export type CareAutomationFacts = {
  production: boolean;
  systemPaused: boolean;
  featureEnabled: boolean;
  mode: CareAutomationMode;
  /** 本次發送需要的模式（人工確認送出為 CONFIRM）。 */
  requiredMode: CareAutomationMode;
  stillEligible: boolean;
  consented: boolean;
  stoppedKind: boolean;
  hasLine: boolean;
  futureBooking: boolean;
  followUpDeferred: boolean;
  humanHandling: boolean;
  episodeHandled: boolean;
  recentCare: boolean;
  recentNotice: boolean;
  sentToday: number;
  quotaAllowed: boolean;
  now: Date;
};

/**
 * 第一個不可發送的原因；null 表示可送。順序由「不可逆、與顧客意願相關」到「暫時性」排列，
 * 讓店長看到最重要的原因。任何事實讀取失敗時，呼叫端應當作不可送（fail closed）。
 */
export function careAutomationSkipReason(f: CareAutomationFacts): string | null {
  if (!f.production) return "預覽或測試環境不發送";
  if (f.systemPaused) return "系統暫停 LINE 發送中";
  if (!f.featureEnabled) return "未開通 LINE 通知";
  if (f.mode === "OFF" || f.mode !== f.requiredMode) return "店家未開啟此類關懷";
  if (f.episodeHandled) return "這次事件已處理過";
  if (!f.stillEligible) return "顧客狀態已變更，不再符合";
  if (f.futureBooking) return "顧客已有預約";
  if (f.followUpDeferred) return "已安排之後再追蹤";
  if (!f.consented) return "顧客尚未同意接收關懷訊息";
  if (f.stoppedKind) return "顧客已停收此類訊息";
  if (!f.hasLine) return "未綁定本店 LINE";
  if (f.humanHandling) return "真人客服處理中";
  if (f.recentCare) return `${CARE_AUTOMATION_MIN_GAP_DAYS} 天內已關懷過`;
  if (f.recentNotice) return `近 ${CARE_AUTOMATION_RECENT_NOTICE_DAYS} 天已有其他自動通知`;
  if (f.sentToday >= CARE_AUTOMATION_DAILY_STORE_CAP) return `今日已達每店上限 ${CARE_AUTOMATION_DAILY_STORE_CAP} 則`;
  if (!withinCareAutomationHours(f.now)) return `非發送時段（${CARE_AUTOMATION_SEND_HOURS.start}:00～${CARE_AUTOMATION_SEND_HOURS.end}:00）`;
  if (!f.quotaAllowed) return "本月通知額度已用完";
  return null;
}

/** 顧客停收的類型（容錯：未知值忽略）。 */
export function stoppedCareKinds(value: readonly string[] | null | undefined): CareAutomationKind[] {
  return (value ?? []).filter(isCareAutomationKind);
}
