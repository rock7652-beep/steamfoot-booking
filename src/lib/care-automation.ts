/**
 * E6 自主顧客關懷（回店關懷）：各產業共用的純規則。
 *
 * - E6-AI（2026-12-10 使用者核准）：店家只有一個開關「AI 自動關懷：開／關」。開啟後系統自動挑選對象、
 *   由 AI 依顧客實際狀況撰寫一則問候並發送；未開通 AI 數位管家的門市改用固定模板。顧客回覆後由數位管家承接。
 * - 舊的「人工確認」設定（CONFIRM）一律視為關閉，不發送。
 * - 防護由系統共用規則決定，不提供給店家調整：每人 30 天最多 1 則（跨類型）、近 7 天已有其他自動通知不送、
 *   每店每日上限（開始後 14 天觀察期每日 5 則）、台灣時間 10:00～20:00 才送、需顧客明確同意、停收立即生效。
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
  CONFIRM: "關閉",
  AUTO: "開啟",
};
/** 店家可選的模式：只有開／關。舊的人工確認（CONFIRM）不再提供，也不會發送。 */
export const CARE_AUTOMATION_SELECTABLE_MODES: readonly CareAutomationMode[] = ["OFF", "AUTO"];
/** 目前開放自動關懷的類型：先只有回店關懷（E4）；取消後關懷（E1）於試行觀察後再開。 */
export const CARE_AUTOMATION_AUTO_KINDS: readonly CareAutomationKind[] = ["inactive"];
export const isCareAutomationAutoKind = (kind: CareAutomationKind) => CARE_AUTOMATION_AUTO_KINDS.includes(kind);
export const readCareAutomationMode = (value: unknown): CareAutomationMode =>
  (CARE_AUTOMATION_MODES as readonly unknown[]).includes(value) ? (value as CareAutomationMode) : "OFF";

/** 每位顧客兩則 E6 關懷之間至少間隔（跨類型）。 */
export const CARE_AUTOMATION_MIN_GAP_DAYS = 30;
/** 近 N 天已收到其他自動通知（體驗後關懷、方案提醒等）就不送。 */
export const CARE_AUTOMATION_RECENT_NOTICE_DAYS = 7;
/** 每店每日最多送出則數（觀察期結束後）。 */
export const CARE_AUTOMATION_DAILY_STORE_CAP = 10;
/** 門市第一次自動發送起的觀察期天數；期間每日上限較低。 */
export const CARE_AUTOMATION_OBSERVATION_DAYS = 14;
export const CARE_AUTOMATION_OBSERVATION_DAILY_CAP = 5;
export const careAutomationDailyCap = (observing: boolean) => observing ? CARE_AUTOMATION_OBSERVATION_DAILY_CAP : CARE_AUTOMATION_DAILY_STORE_CAP;
/** AI 撰寫的訊息長度上限（字）。 */
export const CARE_AI_MESSAGE_MAX = 150;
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
  /** 今日上限（觀察期 5、之後 10）。 */
  dailyCap: number;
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
  if (!f.featureEnabled) return "未開通 LINE 通知或顧客經營";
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
  if (f.sentToday >= f.dailyCap) return `今日已達每店上限 ${f.dailyCap} 則`;
  if (!withinCareAutomationHours(f.now)) return `非發送時段（${CARE_AUTOMATION_SEND_HOURS.start}:00～${CARE_AUTOMATION_SEND_HOURS.end}:00）`;
  if (!f.quotaAllowed) return "本月通知額度已用完";
  return null;
}

/** 不可送的原因屬於門市層級（之後的顧客也一樣不能送）時為 true，用來提早結束這家店本輪的處理。 */
export function careAutomationStoreBlocked(f: CareAutomationFacts): boolean {
  return !f.production || f.systemPaused || !f.featureEnabled || f.mode === "OFF" || f.mode !== f.requiredMode
    || f.sentToday >= f.dailyCap || !withinCareAutomationHours(f.now) || !f.quotaAllowed;
}

/** 顧客停收的類型（容錯：未知值忽略）。 */
export function stoppedCareKinds(value: readonly string[] | null | undefined): CareAutomationKind[] {
  return (value ?? []).filter(isCareAutomationKind);
}

/**
 * AI 撰寫訊息的形狀檢查（不解讀語意）：非空白、長度、不含網址或未填的變數。回傳 null 表示可用。
 * 不通過時改用固定模板，不重試。
 */
export function checkAiCareMessage(text: unknown): string | null {
  if (typeof text !== "string") return "NOT_TEXT";
  const value = text.trim();
  if (!value) return "EMPTY";
  if (value.length > CARE_AI_MESSAGE_MAX) return "TOO_LONG";
  if (/https?:|www\.|\{\{|\}\}/i.test(value)) return "LINK_OR_VARIABLE";
  return null;
}

/** 顧客經營顯示的 AI 關懷狀況。只有「需要你處理」要店長動手。 */
export type CareAutoStatus = "needs_you" | "booked" | "replied" | "no_reply" | "sent";
export const CARE_AUTO_STATUS_LABELS: Record<CareAutoStatus, string> = {
  needs_you: "需要你處理",
  booked: "已預約",
  replied: "顧客回覆中",
  no_reply: "未回覆",
  sent: "AI 已關懷",
};
/** 送出後超過幾天沒有回覆或預約算「未回覆」。 */
export const CARE_AUTO_NO_REPLY_DAYS = 3;
/** 顧客經營與日報追蹤送出後幾天內的狀況。 */
export const CARE_AUTO_TRACK_DAYS = 14;

/**
 * 依送出後的紀錄判斷狀況：有待處理的顧客需求 → 需要你處理；送出後有新預約 → 已預約；顧客有回覆 → 回覆中；
 * 超過 3 天沒有回覆（只在能看到回覆紀錄的門市判斷）→ 未回覆；其餘為 AI 已關懷。
 */
export function careAutoStatus(input: { sentAt: Date; now: Date; openRequest: boolean; bookedAfter: boolean; repliedAfter: boolean; replyTracked: boolean }): CareAutoStatus {
  if (input.openRequest) return "needs_you";
  if (input.bookedAfter) return "booked";
  if (input.repliedAfter) return "replied";
  if (input.replyTracked && input.now.getTime() - input.sentAt.getTime() > CARE_AUTO_NO_REPLY_DAYS * 86_400_000) return "no_reply";
  return "sent";
}

/**
 * 排程時間預算（排程上限 60 秒）。deadline 是本輪全部工作須完成的時間。
 * 送出一位（讀取、LINE 確認 8 秒、推播 8 秒、寫入）保留 20 秒；AI 撰寫最多 15 秒，剩餘時間不足時改用模板。
 * 開始處理一位顧客時剩餘時間不足，就不開始，避免送到一半被中止、留下「發送中」紀錄。
 */
export const CARE_DELIVERY_RESERVE_MS = 20_000;
export const CARE_WRITER_RESERVE_MS = 15_000;
export function careAutomationTimePlan(remainingMs: number): { start: boolean; ai: boolean } {
  return { start: remainingMs >= CARE_DELIVERY_RESERVE_MS, ai: remainingMs >= CARE_DELIVERY_RESERVE_MS + CARE_WRITER_RESERVE_MS };
}
