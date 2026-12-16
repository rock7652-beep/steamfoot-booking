import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  careAutomationFinalStretch,
  careAutomationTimePlan,
  CARE_AUTO_STATUS_LABELS,
  CARE_AUTOMATION_AUTO_KINDS,
  CARE_AUTOMATION_DAILY_STORE_CAP,
  CARE_AUTOMATION_OBSERVATION_DAILY_CAP,
  careAutomationDailyCap,
  careAutomationStoreBlocked,
  careAutoStatus,
  careAutoOutcomeCounts,
  careAutoWriterOf,
  CARE_AUTOMATION_PLAN_REMINDER_DAYS,
  checkAiCareMessage,
  CARE_AUTOMATION_DEFAULT_BODIES,
  CARE_AUTOMATION_SELECTABLE_MODES,
  careAutomationBody,
  careAutomationEpisodeKey,
  careAutomationSkipReason,
  readCareAutomationMode,
  renderCareAutomationBody,
  stoppedCareKinds,
  validateCareAutomationBody,
  withinCareAutomationHours,
  type CareAutomationFacts,
} from "@/lib/care-automation";

const ok: CareAutomationFacts = {
  production: true, systemPaused: false, featureEnabled: true, mode: "AUTO", requiredMode: "AUTO", stillEligible: true,
  stoppedKind: false, hasLine: true, futureBooking: false, followUpDeferred: false, humanHandling: false,
  episodeHandled: false, recentCare: false, recentNotice: false, sentToday: 0, dailyCap: CARE_AUTOMATION_DAILY_STORE_CAP, quotaAllowed: true,
  now: new Date("2026-12-10T04:00:00Z"), // 12:00 台灣
};

describe("E6 care automation rules", () => {
  it("leaves time to finish a delivery: no new customer under 20s, no AI writing under 35s", () => {
    expect(careAutomationTimePlan(40_000)).toEqual({ start: true, ai: true });
    expect(careAutomationTimePlan(25_000)).toEqual({ start: true, ai: false });
    expect(careAutomationTimePlan(10_000)).toEqual({ start: false, ai: false });
  });

  it("allows a send only when every guard passes", () => {
    expect(careAutomationSkipReason(ok)).toBeNull();
    const cases: [Partial<CareAutomationFacts>, string][] = [
      [{ production: false }, "預覽或測試環境不發送"],
      [{ systemPaused: true }, "系統暫停 LINE 發送中"],
      [{ featureEnabled: false }, "未開通 LINE 通知或顧客經營"],
      [{ mode: "OFF" }, "店家未開啟此類關懷"],
      [{ mode: "CONFIRM" }, "店家未開啟此類關懷"], // 舊的人工確認設定視為關閉
      [{ episodeHandled: true }, "這次事件已處理過"],
      [{ stillEligible: false }, "顧客狀態已變更，不再符合"],
      [{ futureBooking: true }, "顧客已有預約"],
      [{ followUpDeferred: true }, "已安排之後再追蹤"],
      [{ stoppedKind: true }, "顧客已停收此類訊息"],
      [{ hasLine: false }, "未綁定本店 LINE"],
      [{ humanHandling: true }, "真人客服處理中"],
      [{ recentCare: true }, "30 天內已關懷過"],
      [{ recentNotice: true }, "近 7 天已有其他自動通知"],
      [{ sentToday: CARE_AUTOMATION_DAILY_STORE_CAP }, `今日已達每店上限 ${CARE_AUTOMATION_DAILY_STORE_CAP} 則`],
      [{ sentToday: 5, dailyCap: CARE_AUTOMATION_OBSERVATION_DAILY_CAP }, "今日已達每店上限 5 則"],
      [{ now: new Date("2026-12-10T12:00:00Z") }, "非發送時段（10:00～20:00）"],
      [{ quotaAllowed: false }, "本月通知額度已用完"],
    ];
    for (const [patch, reason] of cases) expect(careAutomationSkipReason({ ...ok, ...patch })).toBe(reason);
    // 門市層級的原因才會提早結束這家店的本輪處理；顧客層級的原因只略過這位顧客。
    expect(careAutomationStoreBlocked(ok)).toBe(false);
    for (const patch of [{ production: false }, { mode: "OFF" as const }, { sentToday: 10 }, { quotaAllowed: false }, { now: new Date("2026-12-10T12:00:00Z") }]) expect(careAutomationStoreBlocked({ ...ok, ...patch })).toBe(true);
    for (const patch of [{ stoppedKind: true }, { recentCare: true }, { humanHandling: true }, { futureBooking: true }]) expect(careAutomationStoreBlocked({ ...ok, ...patch })).toBe(false);
  });

  it("uses a lower daily cap during the 14-day observation and opens only 回店關懷 for now", () => {
    expect(careAutomationDailyCap(true)).toBe(5);
    expect(careAutomationDailyCap(false)).toBe(10);
    expect(CARE_AUTOMATION_AUTO_KINDS).toEqual(["inactive"]);
  });

  it("checks only the shape of an AI-written message", () => {
    expect(checkAiCareMessage("小雅您好～好久不見，想來放鬆時直接回覆這則訊息喔。")).toBeNull();
    expect(checkAiCareMessage("   ")).toBe("EMPTY");
    expect(checkAiCareMessage(42)).toBe("NOT_TEXT");
    expect(checkAiCareMessage("字".repeat(151))).toBe("TOO_LONG");
    expect(checkAiCareMessage("詳情 https://example.com")).toBe("LINK_OR_VARIABLE");
    expect(checkAiCareMessage("{{customerName}} 您好")).toBe("LINK_OR_VARIABLE");
  });

  it("derives the status the manager sees, with only needs-you asking for action", () => {
    const base = { openRequest: false, bookedAfter: false, repliedAfter: false };
    expect(careAutoStatus({ ...base, openRequest: true, bookedAfter: true })).toBe("needs_you");
    expect(careAutoStatus({ ...base, bookedAfter: true, repliedAfter: true })).toBe("booked");
    expect(careAutoStatus({ ...base, repliedAfter: true })).toBe("replied");
    expect(careAutoStatus(base)).toBe("sent"); // 沒有回覆紀錄不代表沒回，不說「未回覆」
    expect(Object.values(CARE_AUTO_STATUS_LABELS)).not.toContain("未回覆");
    expect(CARE_AUTO_STATUS_LABELS.needs_you).toBe("需要你處理");
  });

  it("ranks visit and refusal in the status, but counts every outcome independently (#1729)", () => {
    const base = { openRequest: false, bookedAfter: false, repliedAfter: false };
    expect(careAutoStatus({ ...base, bookedAfter: true, visitedAfter: true })).toBe("visited");
    expect(careAutoStatus({ ...base, stoppedAfter: true, repliedAfter: true })).toBe("stopped");
    const all = { openRequest: true, bookedAfter: true, repliedAfter: true, visitedAfter: true, repurchasedAfter: true, stoppedAfter: false, writer: "ai" as const };
    const counts = careAutoOutcomeCounts([all, { ...base, writer: "template" as const }, { ...base, writer: "unknown" as const }], { skipped: 8, failed: 0 });
    // 同一位顧客可同時算在回覆、預約、回店、續購與需要處理；每項內只算一次。
    expect(counts).toEqual({ sent: 3, ai: 1, template: 1, unknownWriter: 1, replied: 1, booked: 1, visited: 1, repurchased: 1, stopped: 0, skipped: 8, failed: 0, needsYou: 1 });
  });

  it("tells a template fallback from an AI-written message by the stored text only", () => {
    const tpl = renderCareAutomationBody(CARE_AUTOMATION_DEFAULT_BODIES.inactive, "小雅", "暖暖");
    expect(careAutoWriterOf("inactive", "AUTO", tpl)).toBe("template");
    expect(careAutoWriterOf("inactive", "AUTO", "小雅您好～天氣轉涼了，最近還好嗎？")).toBe("ai");
    expect(careAutoWriterOf("inactive", "CONFIRM", "店家自訂內容")).toBe("template");
    expect(careAutoWriterOf("inactive", "AUTO", null)).toBe("unknown");
  });

  it("does not repeat care for an active-package regular who just got a plan reminder", () => {
    const ok = { production: true, systemPaused: false, featureEnabled: true, mode: "AUTO" as const, requiredMode: "AUTO" as const, stillEligible: true, stoppedKind: false, hasLine: true,
      futureBooking: false, followUpDeferred: false, humanHandling: false, episodeHandled: false, recentCare: false, recentNotice: false, sentToday: 0, dailyCap: 5, quotaAllowed: true, now: new Date("2026-12-10T04:00:00Z") };
    expect(careAutomationSkipReason(ok)).toBeNull();
    expect(careAutomationSkipReason({ ...ok, planReminderRecent: true })).toBe(`近 ${CARE_AUTOMATION_PLAN_REMINDER_DAYS} 天已收到方案提醒`);
    expect(careAutomationStoreBlocked({ ...ok, planReminderRecent: true })).toBe(false);
  });

  it("sends only between 10:00 and 20:00 Taipei time", () => {
    expect(withinCareAutomationHours(new Date("2026-12-10T01:59:00Z"))).toBe(false); // 09:59
    expect(withinCareAutomationHours(new Date("2026-12-10T02:00:00Z"))).toBe(true);  // 10:00
    expect(withinCareAutomationHours(new Date("2026-12-10T11:59:00Z"))).toBe(true);  // 19:59
    expect(withinCareAutomationHours(new Date("2026-12-10T12:00:00Z"))).toBe(false); // 20:00
  });

  it("treats only the last 30 minutes of the send window as the final stretch", () => {
    expect(careAutomationFinalStretch(new Date("2026-12-10T11:29:00Z"))).toBe(false); // 19:29
    expect(careAutomationFinalStretch(new Date("2026-12-10T11:30:00Z"))).toBe(true);  // 19:30
    expect(careAutomationFinalStretch(new Date("2026-12-10T04:00:00Z"))).toBe(false); // 12:00
  });

  it("keeps templates to two variables, a length limit, and a default", () => {
    expect(validateCareAutomationBody(CARE_AUTOMATION_DEFAULT_BODIES.inactive)).toBeNull();
    expect(validateCareAutomationBody("  ")).toBe("請輸入訊息內容。");
    expect(validateCareAutomationBody("{{price}} 優惠")).toContain("只能使用");
    expect(validateCareAutomationBody("字".repeat(301))).toContain("最多 300 字");
    expect(careAutomationBody("cancelled", null)).toBe(CARE_AUTOMATION_DEFAULT_BODIES.cancelled);
    expect(renderCareAutomationBody("{{customerName}}／{{storeName}}", " ", "暖暖")).toBe("您／暖暖");
  });

  it("identifies each event once and reads unknown values safely", () => {
    expect(careAutomationEpisodeKey("cancelled", { bookingDate: "2026-12-01", slotTime: "10:00" })).toBe("cancelled:2026-12-01:10:00");
    expect(careAutomationEpisodeKey("inactive", { lastVisitDate: "2026-11-20" })).toBe("inactive:2026-11-20");
    expect(careAutomationEpisodeKey("inactive", {})).toBeNull();
    expect(readCareAutomationMode("WHATEVER")).toBe("OFF");
    expect(stoppedCareKinds(["inactive", "x", "cancelled"])).toEqual(["inactive", "cancelled"]);
    expect(CARE_AUTOMATION_SELECTABLE_MODES).toEqual(["OFF", "AUTO"]); // 只有開／關
  });
});

describe("E6 migration and wiring contract", () => {
  const migration = readFileSync("prisma/migrations/20261210090000_care_automation/migration.sql", "utf8");
  it("only adds columns and tables, with server-only RLS", () => {
    const statements = migration.replace(/ON (DELETE|UPDATE) CASCADE/g, "");
    expect(statements).not.toMatch(/\b(DROP|DELETE|UPDATE|TRUNCATE|GRANT|CREATE\s+POLICY)\b/i);
    for (const table of ["CareAutomationSetting", "CareAutomationLog"]) {
      expect(migration).toContain(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;`);
      expect(migration).toContain(`REVOKE ALL ON TABLE "${table}" FROM PUBLIC;`);
    }
    expect(migration).toContain('ADD COLUMN "careConsentAt" TIMESTAMP(3)'); // 預設 null = 未同意
    expect(migration).toContain('CREATE UNIQUE INDEX "CareAutomationLog_storeId_kind_customerId_episodeKey_key"');
  });
  it("adds no schedule: runs after trial care on its existing cron, and does not touch booking reminders", () => {
    const vercel = readFileSync("vercel.json", "utf8");
    expect(vercel).not.toContain("care-automation");
    const route = readFileSync("src/app/api/cron/trial-care/route.ts", "utf8");
    expect(route.indexOf("runTrialCare()")).toBeLessThan(route.indexOf("runCareAutomation"));
    expect(route).toContain("CRON_SECRET");
    const service = readFileSync("src/server/services/care-automation.ts", "utf8");
    expect(service).not.toContain("reminderRule");
    expect(service).not.toMatch(/api\.openai\.com/); // 只經由 care-automation-writer 呼叫模型
  });
  it("checks permissions and the HQ grant on the server; the only store setting is the switch", () => {
    const actions = readFileSync("src/server/actions/care-automation.ts", "utf8");
    expect(actions).toContain('requireWritablePermission("business_hours.manage")');
    expect(actions).toContain("FEATURES.LINE_REMINDER");
    expect(actions.match(/export async function/g)).toHaveLength(1);
    expect(actions).not.toMatch(/body|sendCare|dismiss/);
    const consent = readFileSync("src/server/actions/care-consent.ts", "utf8");
    expect(consent).toContain('user.role !== "CUSTOMER"'); // 只有顧客本人可同意
  });
  it("routes the stop button before trial care in the LINE webhook", () => {
    const webhook = readFileSync("src/app/api/line/webhook/route.ts", "utf8");
    expect(webhook.indexOf('startsWith("care-auto:")')).toBeGreaterThan(0);
    expect(webhook.indexOf('startsWith("care-auto:")')).toBeLessThan(webhook.indexOf('startsWith("trial-care:")'));
  });
});
