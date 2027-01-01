import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/base-url", () => ({ deriveBaseUrl: () => "https://www.steamfoot.com" }));
vi.mock("@/lib/line", () => ({ pushMessage: vi.fn() }));
vi.mock("@/lib/feature-gate", () => ({ hasStoreFeature: vi.fn() }));
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: vi.fn() }));
vi.mock("@/server/services/ai-butler-settings", () => ({ readAiButlerSettings: vi.fn() }));
vi.mock("@/server/services/day-slot-availability", () => ({ computeDaySlots: vi.fn() }));
import { attentionItems, formatStoreManagerReport, reportProgress, unresolvedNeedOf, recipientReportView, redactStoreManagerReport,
  type ReportView, type StoreManagerReport } from "@/server/services/store-manager-report";

import { hasStoreFeature } from "@/lib/feature-gate";
import { completedStoreWork } from "@/server/services/store-ai-tool-facts";
import { buildStoreManagerNotificationMessage } from "@/server/services/store-manager-line-notifications";
import { buildManagerNotificationCard, lineTextWithin } from "@/lib/manager-notification-card";
import { maskSensitiveIdentifiers } from "@/lib/digital-butler-sensitive-json";

// AI 數位店長日報 (AI Native Framework E), 減法版: the manager reads what happened yesterday, what today looks like,
// who to contact and what to do next. The data mirrors the 暖暖蒸足 12/4 report (names are fixtures, not production data).
const at = (iso: string) => new Date(iso).toISOString();
const base: StoreManagerReport = {
  yesterday: { date: "2026-12-03", revenue: 18389, visits: 22, day: "open" },
  today: { date: "2026-12-04", bookings: 8, people: 11, openSlots: 4, seats: 9, nextOpenSlots: ["10:00", "11:00", "14:00", "16:00"] },
  requests: { open: 3, stale: 1, pending: 3, inProgress: 0, created: 2, closedYesterday: { handled: 2, dismissed: 1 },
    items: [
      { name: "孫雅亭", summary: "詢問方案是否可以延期", status: "PENDING", stale: false, category: "OTHER", since: at("2026-12-04T08:00:00+08:00") },
      { name: "Ada Lin", summary: "回報已轉帳 NT$5,591，請門市確認款項", status: "PENDING", stale: true, category: "OTHER", customerId: "c-ada",
        since: at("2026-12-02T20:00:00+08:00") },
      { name: "賴宛君", summary: "希望參加 12/13 週年派對，2 位", status: "PENDING", stale: false, category: "EVENT_SIGNUP", preferredDate: "2026-12-13",
        since: at("2026-12-03T21:00:00+08:00") },
    ] },
  expiringPlans: { count: 2, items: [
    { name: "魏里芳", plan: "3堂", total: 3, remaining: 3, booked: 0, expiry: "2026-12-08", businessDays: 4 },
    { name: "謝惠玫", plan: "10堂", total: 10, remaining: 1, booked: 0, expiry: "2026-12-09", businessDays: 5 },
  ] },
  ai: { turns: 25, answered: 23, undelivered: 0, images: 3, completed: { booking_cancelled: 1, request_relayed: 2, human_handoff: 1 },
    unresolved: { count: 0, names: [] } },
  attention: [],
  todo: { pendingPayment: 1, incompleteService: 0, waitingSupport: 0, waitingSupportNames: [],
    payments: [{ name: "Ada Lin", customerId: "c-ada", amount: 5591, method: "TRANSFER", since: at("2026-12-02T19:50:00+08:00") }] },
  generatedAt: "2026-12-03 22:00",
};
const all: ReportView = { revenue: true, bookings: true, plans: true, ai: true, payments: true };

describe("store manager report: what to do, whom to contact", () => {
  it("one report a day, core sections first, every to-do with its customer and next step", () => {
    expect(formatStoreManagerReport(base, all, { withTodo: true })).toEqual([
      "📊 AI 數位店長日報｜12/3（四）",
      "", "■ 今日營運（12/3 截至 22:00）", "營收 NT$18,389｜服務 22 人次",
      "", "■ AI 今日工作成果（12/3）", "完整回覆 23 輪｜轉達顧客需求 2 筆｜轉接真人 1 位", "完成：取消預約 1",
      "", "■ 今日顧客關懷成果",
      "・魏里芳｜3 堂方案｜未使用 3 堂・皆未安排｜12/8 到期", "→ 聯繫顧客安排未安排的 3 堂",
      "・謝惠玫｜10 堂方案｜未使用 1 堂・皆未安排｜12/9 到期", "→ 關懷使用狀況及續約意願",
      "", "■ 尚未完成・需店長處理", "顧客需求：待處理 3｜近 24 小時新增 2｜超過 24 小時 1｜今日結案 3",
      // Overdue first; the transfer the customer reported is the pending payment of the same member: one item, payment check as the step.
      "・Ada Lin｜回報已轉帳 NT$5,591，請門市確認款項（超過 24 小時）", "→ 核對 NT$5,591 入帳並確認收款，再回覆顧客",
      "・賴宛君｜希望參加 12/13 週年派對，2 位", "→ 確認 12/13 活動名額及報名方式，並回覆顧客",
      "・孫雅亭｜詢問方案是否可以延期", "→ 確認上述需求並回覆顧客",
      "", "■ 明日營運及預約（12/4）", "預約 8 筆（11 人）", "可預約 4 個時段・剩 9 位：10:00、11:00、14:00、16:00",
      "", "資料統計：截至 12/3 22:00",
    ]);
  });

  it("精簡版 (no linked account): counts and status only, no revenue, names, amounts or request contents", () => {
    const summary: ReportView = { revenue: false, bookings: true, plans: false, ai: true, payments: false, care: true, names: false };
    const r: StoreManagerReport = { ...base, todo: { ...base.todo!, pendingPayment: 3, incompleteService: 2, waitingSupport: 1,
      waitingSupportNames: ["吳佳穎"], support: [{ name: "吳佳穎", since: null }],
      services: [{ name: "林小美", slotTime: "15:00", people: 1 }] } };
    const text = formatStoreManagerReport(r, summary, { withTodo: true }).join("\n");
    for (const hidden of ["孫雅亭", "Ada Lin", "賴宛君", "吳佳穎", "林小美", "魏里芳", "謝惠玫", "NT$", "營收", "延期", "週年派對"])
      expect(text).not.toContain(hidden);
    const todo = text.slice(text.indexOf("■ 尚未完成・需店長處理"), text.indexOf("■ 明日營運及預約"));
    expect(todo).toContain("・顧客需求 3 筆（超過 24 小時）");
    expect(todo).toContain("・真人客服 1 位");
    expect(todo).toContain("・待確認付款 3 筆");
    expect(todo).toContain("・未完成服務 2 筆");
    expect(todo).toContain("→ 按「查看待辦」至後台查看並處理");
    expect(text).toContain("■ 今日營運（12/3 截至 22:00）\n服務 22 人次");
    expect(text).toContain("預約 8 筆（11 人）");
    expect(text).toContain("完整回覆 23 輪");
  });

  it("a request about the customer's body or health is listed without its words", () => {
    const r: StoreManagerReport = { ...base, requests: { ...base.requests, open: 1, items: [{ name: "陳靜怡", summary: "上次療程後腳踝疼痛，希望改用較低溫度",
      status: "IN_PROGRESS", stale: false, category: "OTHER", since: at("2026-12-03T10:00:00+08:00") }] } };
    const text = formatStoreManagerReport(r).join("\n");
    expect(text).toContain("・陳靜怡｜身體狀況相關需求（內容請至後台查看）（處理中）\n→ 至後台查看需求內容後回覆顧客");
    expect(text).not.toMatch(/腳踝|疼痛/);
  });
  it("a request summary is never cut short", () => {
    const long = "想詢問 12/20 晚上能否包場給公司同事 8 位使用，並希望提供發票與統一編號，若可行請先保留時段並告知訂金方式";
    const text = formatStoreManagerReport({ ...base, requests: { ...base.requests, items: [{ ...base.requests.items![0], summary: long }] } }).join("\n");
    expect(text).toContain(long);
  });

  it("no to-dos: one plain line; no plans or AI results: those sections are left out", () => {
    const quiet: StoreManagerReport = { ...base, requests: { open: 0, stale: 0, pending: 0, inProgress: 0, created: 0, closedYesterday: { handled: 0, dismissed: 0 }, items: [] },
      expiringPlans: { count: 0, items: [] }, ai: { turns: 0, answered: 0, undelivered: 0, images: 0, completed: {}, unresolved: { count: 0, names: [] } },
      todo: { pendingPayment: 0, incompleteService: 0, waitingSupport: 0, waitingSupportNames: [] } };
    const lines = formatStoreManagerReport(quiet, all, { withTodo: true });
    expect(lines.slice(lines.indexOf("■ 尚未完成・需店長處理"), lines.indexOf("■ 尚未完成・需店長處理") + 2)).toEqual(["■ 尚未完成・需店長處理", "目前無待處理事項"]);
    expect(lines).not.toContain("■ 今日顧客關懷成果");
    expect(lines.some((l) => l.startsWith("■ AI 今日工作成果"))).toBe(false);
    // No 查看待辦 button without anything to do; no greeting or summary filler.
    const [message] = buildStoreManagerNotificationMessage({ type: "STORE_MANAGER_REPORT", eventKey: "k", storeId: "s", storeSlug: "s", report: quiet }, lines) as { text: string }[];
    expect(message.text).not.toContain("查看待辦");
    expect(message.text).not.toMatch(/早安|加油|辛苦|總結/);
  });

  it("a long list shows the most urgent five whole and says what the rest are", () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ name: `顧客${i + 1}`, summary: `需求 ${i + 1}`, status: "PENDING" as const, stale: false,
      category: "OTHER", since: at(`2026-12-03T1${i}:00:00+08:00`) }));
    const r: StoreManagerReport = { ...base, requests: { ...base.requests, open: 9, stale: 0, items: many.slice(0, 6) }, todo: undefined };
    const lines = formatStoreManagerReport(r, all);
    expect(lines.filter((l) => l.startsWith("・"))).toHaveLength(5 + 2); // five to-dos and two customer-care members
    expect(lines).toContain("其餘 4 項（顧客需求 4）請按「查看待辦」");
    // Longest waiting first.
    expect(lines.find((l) => l.startsWith("・顧客"))).toBe("・顧客1｜需求 1");
  });

  it("to-dos are merged only when they are the same need, never because they share a customer", () => {
    const pay = { name: "Ada Lin", customerId: "c-ada", amount: 5591, method: "TRANSFER", since: at("2026-12-02T19:50:00+08:00") };
    const req = (summary: string, category = "OTHER") => ({ name: "Ada Lin", summary, status: "PENDING" as const, stale: false, category,
      customerId: "c-ada", since: at("2026-12-04T08:00:00+08:00") });
    const r: StoreManagerReport = { ...base,
      requests: { ...base.requests, open: 3, stale: 0, items: [req("回報已轉帳 NT$5,591，請門市確認款項"), req("希望參加 12/13 週年派對", "EVENT_SIGNUP"), req("詢問方案是否可以延期")] },
      todo: { ...base.todo!, pendingPayment: 1, payments: [pay] } };
    const section = formatStoreManagerReport(r, all, { withTodo: true }).join("\n");
    // The transfer report and its payment are one event: listed once, with the payment check as its step.
    expect(section).toContain("・Ada Lin｜回報已轉帳 NT$5,591，請門市確認款項\n→ 核對 NT$5,591 入帳並確認收款，再回覆顧客");
    expect(section).not.toContain("・Ada Lin｜待確認付款");
    // The same customer's other needs stay their own items, with their own steps.
    expect(section).toContain("・Ada Lin｜希望參加 12/13 週年派對\n→ 確認活動名額及報名方式，並回覆顧客");
    expect(section).toContain("・Ada Lin｜詢問方案是否可以延期\n→ 確認上述需求並回覆顧客");
    // A request that is not about the payment never hides it.
    const other = formatStoreManagerReport({ ...r, requests: { ...r.requests, open: 1, items: [req("詢問方案是否可以延期")] } }, all, { withTodo: true }).join("\n");
    expect(other).toContain("・Ada Lin｜詢問方案是否可以延期\n→ 確認上述需求並回覆顧客");
    expect(other).toContain("・Ada Lin｜待確認付款 NT$5,591（轉帳）（超過 24 小時）\n→ 核對入帳款項後確認收款");
  });

  it("the digest's to-dos are listed by customer, most urgent first", () => {
    const r: StoreManagerReport = { ...base, requests: { ...base.requests, open: 1, stale: 0, created: 0, items: [base.requests.items![0]] },
      todo: { pendingPayment: 2, incompleteService: 1, waitingSupport: 1, waitingSupportNames: ["王小明"],
        support: [{ name: "王小明", since: at("2026-12-04T08:30:00+08:00") }],
        payments: [{ name: "林美華", customerId: "c-1", amount: 3990, method: "TRANSFER", since: at("2026-12-04T07:00:00+08:00") },
          { name: "陳志豪", customerId: null, amount: 1200, method: "UNPAID", since: at("2026-12-04T08:00:00+08:00") }],
        services: [{ name: "張雅婷", slotTime: "19:00", people: 2 }] } };
    const todo = formatStoreManagerReport(r, all, { withTodo: true });
    const section = todo.slice(todo.indexOf("■ 尚未完成・需店長處理") + 1, todo.indexOf("■ 明日營運及預約（12/4）") - 1);
    expect(section).toEqual([
      "顧客需求：待處理 1｜今日結案 3",
      "・王小明｜想找真人客服", "→ 接手 LINE 對話並回覆顧客",
      "・林美華｜待確認付款 NT$3,990（轉帳）", "→ 核對入帳款項後確認收款",
      "・陳志豪｜待確認付款 NT$1,200", "→ 確認收款並更新付款狀態",
      "・孫雅亭｜詢問方案是否可以延期", "→ 確認上述需求並回覆顧客",
      "・張雅婷｜今日 19:00 預約尚未完成（2 人）", "→ 確認是否到店，更新為完成或未到",
    ]);
    // Without transaction.read the payments stay the digest's count; without the digest preference they are not added.
    const noTx = formatStoreManagerReport(r, { ...all, payments: false }, { withTodo: true }).join("\n");
    expect(noTx).toContain("・待確認付款 2 筆\n→ 核對入帳款項後確認收款");
    expect(noTx).not.toMatch(/林美華|NT\$3,990/);
    const reportOnly = formatStoreManagerReport(r, all).join("\n");
    expect(reportOnly).not.toMatch(/王小明|林美華|張雅婷|待確認付款/);

  });

  it("each unanswered AI conversation is its own to-do: who, what they were after, and the next step", () => {
    const r: StoreManagerReport = { ...base, ai: { ...base.ai!, unresolved: { count: 3, names: ["吳佳穎", "林小美"], items: [
      { name: "吳佳穎", need: "booking", since: at("2026-12-03T20:00:00+08:00") },
      { name: "林小美", need: "plan", since: at("2026-12-03T21:00:00+08:00") },
      { name: null, need: "unknown", since: at("2026-12-03T22:00:00+08:00") }] } } };
    const text = formatStoreManagerReport(r).join("\n");
    expect(text).toContain("・吳佳穎｜詢問或預約時段，AI 未完整回答\n→ 查看 LINE 對話，確認想約的日期時段後協助安排");
    expect(text).toContain("・林小美｜查詢方案或剩餘堂數，AI 未完整回答\n→ 查看 LINE 對話，確認顧客的方案問題並回覆");
    expect(text).toContain("・未建檔 LINE 顧客｜需求未能辨識，AI 未完整回答\n→ 查看 LINE 對話，確認顧客需要什麼並回覆");
    expect(text.split("\n\n").find((s) => s.startsWith("■ AI 今日工作成果"))).not.toMatch(/未完整回答/);
  });
  it("what an unanswered customer was after comes from the tools their last turn used", () => {
    expect(unresolvedNeedOf([{ name: "get_available_slots", ok: true }], null)).toBe("booking");
    expect(unresolvedNeedOf([{ name: "get_my_bookings", ok: true }, { name: "get_available_slots", ok: true }], null)).toBe("change");
    expect(unresolvedNeedOf([{ name: "get_my_entitlements", ok: false }], null)).toBe("plan");
    expect(unresolvedNeedOf([{ name: "request_human_support", ok: false }], null)).toBe("support");
    expect(unresolvedNeedOf(null, true)).toBe("image");
    expect(unresolvedNeedOf("x", false)).toBe("unknown");
  });
  it("a customer already waiting for human support is not listed again as an unanswered conversation", () => {
    const r: StoreManagerReport = { ...base, ai: { ...base.ai!, unresolved: { count: 1, names: ["吳佳穎"], items: [{ name: "吳佳穎", need: "support" }] } },
      todo: { ...base.todo!, waitingSupport: 1, waitingSupportNames: ["吳佳穎"], support: [{ name: "吳佳穎", since: null }] } };
    const text = formatStoreManagerReport(r, all, { withTodo: true }).join("\n");
    expect(text.match(/吳佳穎/g)).toHaveLength(1);
    expect(text).toContain("・吳佳穎｜想找真人客服");
  });

  it("a report stored before needs were kept still names who to look at", () => {
    const r: StoreManagerReport = { ...base, ai: { ...base.ai!, unresolved: { count: 3, names: ["吳佳穎"] } } };
    const text = formatStoreManagerReport(r).join("\n");
    expect(text).toContain("・吳佳穎 等 3 位｜AI 未完整回答，未留下需求紀錄\n→ 查看 LINE 對話，確認顧客需要什麼並回覆");
    const unnamed = formatStoreManagerReport({ ...base, ai: { ...base.ai!, unresolved: { count: 2, names: [] } } }).join("\n");
    expect(unnamed).toContain("・2 位顧客｜AI 未完整回答");
    // Human hand-offs are in 優先待辦 only; the AI section reports results, not the work left for people.
    expect(text.split("\n\n").find((s) => s.startsWith("■ AI 今日工作成果"))).not.toMatch(/未完整回答/);
  });
});

describe("M5 K5 知識缺口 in the AI section", () => {
  const k5: StoreManagerReport = { ...base, ai: { ...base.ai!, knowledge: { reasoning: 3, toolErrors: 2, gaps: [
    { kind: "knowledge", topic: "課卡延期", customers: 3 }, { kind: "found", topic: "停車", customers: 2, source: "交通與停車" },
    { kind: "permission", topic: "改期", customers: 2 }] } } };
  it("each kind says what happened and the existing place to act", () => {
    const text = formatStoreManagerReport(k5).join("\n");
    expect(text).toContain("・知識不足｜「課卡延期」近 7 天 3 位顧客問到，AI 沒有資料");
    expect(text).toContain("在 AI 數位管家設定的「門市知識」補充；已有設定頁的資料請改原設定頁");
    expect(text).toContain("・後台已有｜「停車」近 7 天 2 位顧客問到，「交通與停車」已有相關資料，AI 未答完整");
    expect(text).toContain("・權限限制｜「改期」近 7 天 2 位顧客想請 AI 協助，AI 工作權限未開放");
    expect(text).toContain("・推理錯誤｜今日 3 輪回覆未通過金額、連結或操作核對，已改送保守回覆");
    expect(text).toContain("・工具異常｜今日 2 輪查詢或處理暫時失敗");
  });
  it("a business inquiry (an OTHER request marked 商機洽談) goes to the person in charge", () => {
    const r: StoreManagerReport = { ...base, requests: { ...base.requests, open: 1, stale: 0, items: [{ name: "林先生", summary: "商機洽談：想加盟，台中有 20 坪店面",
      status: "PENDING", stale: false, category: "OTHER", customerId: "c-lin", since: at("2026-12-04T08:00:00+08:00") }] } };
    expect(formatStoreManagerReport(r, all, { withTodo: true }).join("\n")).toContain("・林先生｜商機洽談：想加盟，台中有 20 坪店面\n→ 由負責人聯繫對方，了解合作需求");
  });
  it("nothing worth attention: no lines at all", () => {
    expect(formatStoreManagerReport(base).join("\n")).not.toMatch(/知識不足|推理錯誤|工具異常|權限限制|後台已有/);
  });
  it("only a viewer of the AI settings sees them (stored report redacted the same way)", () => {
    const noAi = { ...all, ai: false };
    expect(formatStoreManagerReport(k5, noAi).join("\n")).not.toContain("知識不足");
    const stored = formatStoreManagerReport(k5).join("\n");
    expect(redactStoreManagerReport(stored, noAi)).not.toMatch(/知識不足|工具異常/);
    expect(redactStoreManagerReport(stored, all)).toContain("知識不足");
    // A report stored before the 22:00 switch keeps its own headings: its 今日營運 is the bookings section.
    const legacy = ["📊 AI 數位店長日報｜12/4（五）", "", "■ 昨日營運（12/3）", "營收 NT$18,389", "", "■ 今日營運（12/4）", "預約 8 筆（11 人）",
      "", "■ AI 工作成果（12/3）", "完整回覆 5 輪"].join("\n");
    const noRevenue = redactStoreManagerReport(legacy, { ...all, revenue: false });
    expect(noRevenue).not.toContain("NT$18,389");
    expect(noRevenue).toContain("預約 8 筆");
    expect(redactStoreManagerReport(legacy, { ...all, bookings: false })).not.toContain("預約 8 筆");
    expect(redactStoreManagerReport(legacy, noAi)).not.toContain("完整回覆");
    // Codex P2: an old report without an operations section is still read by its own headings (AI results stay).
    const none: ReportView = { revenue: false, bookings: false, plans: false, ai: false, payments: false };
    const aiOnlyLegacy = ["📊 AI 數位店長日報｜12/4（五）", "", "■ AI 工作成果（12/3）", "完整回覆 5 輪", "", "■ 優先待辦", "・待確認付款 2 筆"].join("\n");
    expect(redactStoreManagerReport(aiOnlyLegacy, { ...none, ai: true })).toContain("■ AI 工作成果（12/3）\n完整回覆 5 輪");
    expect(redactStoreManagerReport(aiOnlyLegacy, { ...none, ai: true })).toContain("・待確認付款 2 筆");
    // The 22:00 report's own headings: 今日營運 with 截至 is the numbers, 明日營運及預約 the bookings.
    const current = formatStoreManagerReport(base).join("\n");
    const bookingsOnly = redactStoreManagerReport(current, { ...none, bookings: true });
    expect(bookingsOnly).toContain("■ 今日營運（12/3 截至 22:00）\n服務 22 人次");
    expect(bookingsOnly).toContain("■ 明日營運及預約（12/4）");
    expect(bookingsOnly).not.toMatch(/NT\$18,389|■ AI 今日工作成果/);
  });
});

describe("yesterday: the store's own business days, never a guess", () => {
  const y = (yesterday: StoreManagerReport["yesterday"], view: ReportView = all) => {
    const lines = formatStoreManagerReport({ ...base, yesterday }, view);
    const from = lines.indexOf("■ 今日營運（12/3 截至 22:00）");
    return lines.slice(from + 1, lines.indexOf("", from));
  };
  it("a day off without any activity is 公休日・未營業, not NT$0", () => {
    expect(y({ date: "2026-12-03", revenue: 0, visits: 0, day: "closed" })).toEqual(["公休日・未營業"]);
    expect(y({ date: "2026-12-03", revenue: 0, visits: 0, day: "training" })).toEqual(["進修日・未營業"]);
  });
  it("a day off with income or service keeps the real numbers", () => {
    expect(y({ date: "2026-12-03", revenue: 2400, visits: 0, day: "closed" })).toEqual(["公休日（仍有營運紀錄）", "營收 NT$2,400｜服務 0 人次"]);
    expect(y({ date: "2026-12-03", revenue: -500, visits: 0, day: "closed" })).toEqual(["公休日（仍有營運紀錄）", "營收 -NT$500｜服務 0 人次"]);
  });
  it("an open day with no customers shows real zeros; a special business day is labelled", () => {
    expect(y({ date: "2026-12-03", revenue: 0, visits: 0, day: "open" })).toEqual(["營收 NT$0｜服務 0 人次"]);
    expect(y({ date: "2026-12-03", revenue: 3000, visits: 2, day: "special" })).toEqual(["特殊營業日", "營收 NT$3,000｜服務 2 人次"]);
  });
  it("an unconfirmed rule is never labelled; an unreadable number is never zero", () => {
    expect(y({ date: "2026-12-03", revenue: 0, visits: 0, day: "unknown" })).toEqual(["營收 NT$0｜服務 0 人次"]);
    expect(y({ date: "2026-12-03", revenue: null, visits: 3, day: "open" })).toEqual(["營收暫時無法取得｜服務 3 人次"]);
    // A day off whose revenue could not be read is not called 未營業.
    expect(y({ date: "2026-12-03", revenue: null, visits: 0, day: "closed" })).toEqual(["公休日", "營收暫時無法取得｜服務 0 人次"]);
  });
  it("a viewer without revenue judges activity by what they may see", () => {
    expect(y({ date: "2026-12-03", revenue: 2400, visits: 0, day: "closed" }, { ...all, revenue: false })).toEqual(["公休日・未營業"]);
  });
});

describe("today: bookings, open slots and places from the booking engine", () => {
  const t = (today: Partial<StoreManagerReport["today"]>) => {
    const lines = formatStoreManagerReport({ ...base, today: { ...base.today, ...today } });
    const from = lines.indexOf("■ 明日營運及預約（12/4）");
    return lines.slice(from + 1, lines.indexOf("", from));
  };
  it("slots and remaining places are told apart; a long list of times is shortened", () => {
    expect(t({ openSlots: 10, seats: 23, nextOpenSlots: ["10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00", "19:00"] }))
      .toEqual(["預約 8 筆（11 人）", "可預約 10 個時段・剩 23 位：10:00、11:00、12:00、13:00、14:00、15:00、16:00、17:00 等"]);
    expect(t({ openSlots: 0, seats: 0, nextOpenSlots: [] })).toEqual(["預約 8 筆（11 人）", "明日已無可預約時段"]);
  });
  it("availability that could not be read is unavailable, never zero", () => {
    expect(t({ openSlots: null, seats: null, nextOpenSlots: [] })).toEqual(["預約 8 筆（11 人）", "可預約時段暫時無法取得"]);
    expect(t({ bookings: null, people: null })[0]).toBe("預約暫時無法取得");
  });
  it("a day off today says so, and asks to check bookings that are still on it", () => {
    expect(t({ closed: true, bookings: 0, people: 0 })).toEqual(["明日公休"]);
    expect(t({ closed: true, bookings: 2, people: 3 })).toEqual(["明日公休", "仍有預約 2 筆（3 人）", "→ 確認是否照常服務，或聯繫顧客改期"]);
  });
  it("a day off tomorrow still points to the next business day's bookings", () => {
    expect(t({ closed: true, bookings: 0, people: 0, next: { date: "2026-12-07", bookings: 5, people: 6 } }))
      .toEqual(["明日公休", "下一個營業日 12/7（一）：預約 5 筆（6 人）"]);
    expect(t({ closed: true, bookings: 0, people: 0, next: null })).toEqual(["明日公休"]);
  });
  it("sent at 22:00, the report is about today so far, never a full day's close", () => {
    const lines = formatStoreManagerReport(base);
    expect(lines[0]).toBe("📊 AI 數位店長日報｜12/3（四）");
    expect(lines).toContain("■ 今日營運（12/3 截至 22:00）");
    expect(lines.at(-1)).toBe("資料統計：截至 12/3 22:00");
    expect(lines.join("\n")).not.toMatch(/昨日營運|AI 工作成果/);
  });
});

describe("customer care and AI results", () => {
  it("sessions already booked are not chased again", () => {
    const r: StoreManagerReport = { ...base, expiringPlans: { count: 1, items: [{ name: "魏里芳", plan: "5堂", total: 5, remaining: 3, booked: 2, expiry: "2026-12-08", businessDays: 4 }] } };
    expect(formatStoreManagerReport(r).join("\n")).toContain("・魏里芳｜5 堂方案｜未使用 3 堂（已預約 2・未安排 1）｜12/8 到期\n→ 聯繫顧客安排未安排的 1 堂");
  });
  it("a booked session is neither used nor still to arrange: unused, booked and not yet booked are told apart", () => {
    const r: StoreManagerReport = { ...base, expiringPlans: { count: 1, items: [{ name: "謝惠玫", plan: "10堂", total: 10, remaining: 1, booked: 0, expiry: "2026-12-09", businessDays: 5 },
      { name: "孫雅亭", plan: "10堂", total: 10, remaining: 2, booked: 1, expiry: "2026-12-10", businessDays: 6 }] } };
    const text = formatStoreManagerReport(r).join("\n");
    expect(text).toContain("・謝惠玫｜10 堂方案｜未使用 1 堂・皆未安排｜12/9 到期\n→ 關懷使用狀況及續約意願");
    expect(text).toContain("・孫雅亭｜10 堂方案｜未使用 2 堂（已預約 1・未安排 1）｜12/10 到期\n→ 聯繫顧客安排未安排的 1 堂");
    expect(text).not.toMatch(/已使用|剩餘/);
  });
  it("an unreadable section says so instead of disappearing", () => {
    const text = formatStoreManagerReport({ ...base, expiringPlans: { count: null }, ai: null }).join("\n");
    expect(text).toContain("■ 今日顧客關懷成果\n方案到期資料暫時無法取得");
    expect(text).toContain("■ AI 今日工作成果（12/3）\nAI 工作紀錄暫時無法取得");
  });
  it("replies LINE did not deliver are flagged; images are not reported", () => {
    const failed = { ...base, ai: { ...base.ai!, answered: 22, undelivered: 1 } };
    const text = formatStoreManagerReport(failed).join("\n");
    expect(text).toContain("完整回覆 22 輪");
    expect(text).toContain("・今日有 1 則 AI 回覆未能送達顧客");
    expect(text).not.toMatch(/看圖|圖片/);
    expect(attentionItems(failed)).toEqual(["今日有 1 則 AI 回覆未能送達顧客"]);
  });
  it("AI work is counted only from each tool's own success result", () => {
    const call = (name: string, result: Record<string, unknown>) => ({ name, text: JSON.stringify(result) });
    expect(completedStoreWork([
      call("book_appointment", { executed: true }), call("book_appointment", { executed: false, needsCustomerConfirmation: true }),
      call("report_cannot_attend", { executed: true, action: "CANCEL" }), call("report_cannot_attend", { executed: true, action: "NO_SHOW_MAKEUP" }),
      call("report_cannot_attend", { executed: false, managerNotified: true }),
      call("relay_customer_request", { requestRecorded: true, alreadyRecorded: false, updated: false, managerNotified: true }),
      call("relay_customer_request", { requestRecorded: true, alreadyRecorded: true, updated: false, managerNotified: true }),
      call("relay_customer_request", { requestRecorded: true, alreadyRecorded: false, updated: true }),
      call("request_human_support", { handedOver: true, alreadyWaiting: false }), call("request_human_support", { handedOver: true, alreadyWaiting: true }),
      call("move_some_people", { executed: true, alreadyDone: true }), call("get_my_bookings", { bookings: [] }),
    ])).toEqual({ booking_created: 1, booking_cancelled: 1, no_show_recorded: 1, manager_notified: 1, request_relayed: 1, human_handoff: 1 });
  });
});

describe("LINE message and card", () => {
  it("one 查看待辦 button when something is waiting; the digest without a report is unchanged", () => {
    const event = { type: "STORE_MANAGER_REPORT" as const, eventKey: "k", storeId: "s", storeSlug: "s", report: base };
    const [message] = buildStoreManagerNotificationMessage(event, formatStoreManagerReport(base, all, { withTodo: true })) as { text: string }[];
    expect(message.text).toMatch(/^📊 AI 數位店長日報/);
    expect(message.text.match(/https:\/\//g)).toHaveLength(1);
    expect(message.text).toContain("查看待辦：https://www.steamfoot.com/s/s/admin/dashboard?notices=open");
    expect(buildStoreManagerNotificationMessage(event)).toEqual([]);
    const [digest] = buildStoreManagerNotificationMessage({ type: "DAILY_ACTION_DIGEST", eventKey: "k", storeId: "s", storeSlug: "s",
      pendingPaymentCount: 1, incompleteServiceCount: 0, waitingSupportCount: 0 }) as { text: string }[];
    expect(digest.text).toContain("共 1 件待處理");
    expect(digest.text).not.toMatch(/AI 數位店長|營收|NT\$/);
  });
  it("the shared card keeps its colours; a next step sits under its item and the time stamp is a footnote", () => {
    const [message] = buildStoreManagerNotificationMessage({ type: "STORE_MANAGER_REPORT", eventKey: "k", storeId: "s", storeSlug: "s", report: base },
      formatStoreManagerReport(base, all, { withTodo: true })) as { text: string }[];
    const card = buildManagerNotificationCard(message.text, "暖暖蒸足", "s");
    const body = (card.contents.body as { contents: Array<Record<string, unknown>> }).contents;
    const step = body.find((c) => String(c.text).startsWith("→ "))!;
    expect(step).toMatchObject({ margin: "xs", wrap: true, size: "sm" });
    expect(body.at(-1)).toMatchObject({ text: "資料統計：截至 12/3 22:00", size: "xs" });
    expect(card.contents.header).toMatchObject({ backgroundColor: "#153F33" });
    expect(JSON.stringify(card.contents.footer)).toContain("查看待辦");
  });
  it("the largest report stays within LINE's Flex limits (bubble 30 KB, altText 400 UTF-16 units, URI 1000)", () => {
    // Every list at its cap, every free text at its stored maximum (request summaries 200), names with emoji.
    const long = "長".repeat(199) + "😀";
    const full: StoreManagerReport = { ...base,
      requests: { ...base.requests, open: 40, stale: 20, pending: 40, created: 10,
        items: Array.from({ length: 12 }, (_, i) => ({ name: `顧客😀${i}`.padEnd(30, "名"), summary: long, status: "PENDING" as const, stale: i % 2 === 0, category: "OTHER",
          customerId: `c-${i}`, since: at("2026-12-01T08:00:00+08:00") })) },
      expiringPlans: { count: 30, items: Array.from({ length: 6 }, (_, i) => ({ name: `會員${i}`.padEnd(30, "名"), plan: "方".repeat(40), total: 99, remaining: 50, booked: 9, expiry: "2026-12-09" })) },
      ai: { ...base.ai!, unresolved: { count: 50, names: [], items: Array.from({ length: 50 }, (_, i) => ({ name: `L${i}`.padEnd(30, "名"), need: "booking" as const })) } },
      todo: { pendingPayment: 30, incompleteService: 30, waitingSupport: 5, waitingSupportNames: [], support: Array.from({ length: 5 }, (_, i) => ({ name: `S${i}`.padEnd(40, "名"), since: null })),
        payments: Array.from({ length: 6 }, (_, i) => ({ name: `P${i}`.padEnd(30, "名"), customerId: null, amount: 999999, method: "TRANSFER", since: at("2026-12-01T08:00:00+08:00") })),
        services: Array.from({ length: 6 }, (_, i) => ({ name: `B${i}`.padEnd(30, "名"), slotTime: "19:00", people: 9 })) } };
    const [message] = buildStoreManagerNotificationMessage({ type: "STORE_MANAGER_REPORT", eventKey: "k", storeId: "s", storeSlug: "a".repeat(100), report: full },
      formatStoreManagerReport(full, all, { withTodo: true })) as { text: string }[];
    const card = buildManagerNotificationCard(message.text, "店".repeat(60), "a".repeat(100));
    expect(new TextEncoder().encode(JSON.stringify(card.contents)).length).toBeLessThan(30 * 1024);
    expect(card.altText.length).toBeLessThanOrEqual(400); // String length is UTF-16 code units, as LINE counts.
    expect(lineTextWithin("😀".repeat(300), 400)).toBe("😀".repeat(200)); // never splits an emoji
    const buttons = (card.contents.footer as { contents: Array<{ action: { label: string; uri: string } }> }).contents;
    expect(buttons.map((b) => b.action.label)).toEqual(["查看待辦"]);
    expect(buttons[0].action.uri.length).toBeLessThanOrEqual(1000);
    expect(buttons[0].action.uri).toMatch(/^https:\/\/[^/]+\/s\/a{100}\/admin\/dashboard\?notices=open$/);
  });
});

describe("each recipient's own permissions", () => {
  const none: ReportView = { revenue: false, bookings: false, plans: false, ai: false, payments: false };
  const text = (view: ReportView, withTodo = false) => formatStoreManagerReport(base, view, { withTodo }).join("\n");

  it("revenue only for those allowed to see it, with no locked placeholder", () => {
    expect(text(all)).toContain("營收 NT$18,389");
    const staff = text({ ...all, revenue: false });
    expect(staff).not.toMatch(/營收|🔒|無權|權限/);
    expect(staff).toContain("■ 今日營運（12/3 截至 22:00）\n服務 22 人次");
  });

  it("each section follows its own permission", () => {
    expect(formatStoreManagerReport(base, { ...none, revenue: true })).toEqual(["📊 AI 數位店長日報｜12/3（四）", "", "■ 今日營運（12/3 截至 22:00）", "營收 NT$18,389",
      "", "資料統計：截至 12/3 22:00"]);
    const plans = formatStoreManagerReport(base, { ...none, plans: true });
    expect(plans).toContain("■ 今日顧客關懷成果");
    expect(plans.join("\n")).not.toMatch(/營收|預約|孫雅亭|AI 工作/);
    expect(text({ ...all, bookings: false })).not.toMatch(/■ 明日營運及預約|孫雅亭|服務 22 人次|可預約/);
    expect(text({ ...all, ai: false })).not.toMatch(/AI 今日成果|完整回覆/);
    expect(formatStoreManagerReport(base, none)).toEqual([]);
    // The to-do lines alone are not a report: the recipient keeps the plain to-do digest instead.
    expect(formatStoreManagerReport(base, none, { withTodo: true })).toEqual([]);
  });

  const database = (row: { id: string; user: { role: string } } | null) => {
    const findFirst = vi.fn(async () => row);
    return { db: { staff: { findFirst } } as never, findFirst };
  };
  const grants = (codes: string[]) => vi.fn(async (_role: string, _staffId: string | null, code: string) => codes.includes(code)) as never;
  const staff = (role: string) => ({ id: "st1", user: { role } });

  it("the person who turned the report on and their current permissions decide the view", async () => {
    vi.mocked(hasStoreFeature).mockResolvedValue(true);
    const owner = database(staff("OWNER"));
    expect(await recipientReportView("s", { staffId: "st1" }, owner.db,
      grants(["transaction.read", "booking.read", "wallet.read", "business_hours.manage"]))).toEqual({ ...all, care: false });
    expect(owner.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "st1", storeId: "s", status: "ACTIVE", user: { status: "ACTIVE" } } }));
    const legacy = database(staff("OWNER"));
    expect(await recipientReportView("s", { staffId: null }, legacy.db, grants(["booking.read"]))).toBeNull();
    expect(legacy.findFirst).not.toHaveBeenCalled();
    // A manager with transaction.read sees who paid what, but not revenue (the dashboard shows revenue to owners only).
    expect(await recipientReportView("s", { staffId: "st1" }, database(staff("MANAGER")).db,
      grants(["transaction.read", "booking.read"]))).toEqual({ revenue: false, bookings: true, plans: false, ai: false, payments: true, care: false });
    vi.mocked(hasStoreFeature).mockResolvedValue(false);
    expect(await recipientReportView("s", { staffId: "st1" }, owner.db,
      grants(["transaction.read", "wallet.read"]))).toMatchObject({ revenue: false, plans: false });
  });

  it("no authoriser, or one that is not an active staff member of this store, gets no report", async () => {
    const lookup = database(null);
    expect(await recipientReportView("s", { staffId: null }, lookup.db, grants(["booking.read"]))).toBeNull();
    expect(lookup.findFirst).not.toHaveBeenCalled();
    expect(await recipientReportView("s", { staffId: "st-other-store" }, lookup.db, grants(["booking.read"]))).toBeNull();
  });

  it("an HQ administrator who turned it on sees the report with the owner permissions", async () => {
    vi.mocked(hasStoreFeature).mockResolvedValue(true);
    const findFirst = vi.fn(async () => ({ name: "System Admin" }));
    const never = vi.fn(async () => false) as never;
    expect(await recipientReportView("s", { staffId: "hq:admin-u" }, { user: { findFirst }, staff: { findFirst: vi.fn() } } as never, never)).toEqual({ ...all, care: false });
    expect(await recipientReportView("s", { staffId: "hq:admin-u" },
      { user: { findFirst: vi.fn(async () => null) }, staff: { findFirst: vi.fn() } } as never, never)).toBeNull();
  });

  it("a permission that cannot be read counts as not granted", async () => {
    vi.mocked(hasStoreFeature).mockRejectedValue(new Error("db"));
    const failing = vi.fn(async (_r: string, _s: string | null, code: string) => { if (code === "booking.read") throw new Error("db"); return true; }) as never;
    expect(await recipientReportView("s", { staffId: "st1" }, database(staff("OWNER")).db, failing))
      .toEqual({ revenue: false, bookings: false, plans: false, ai: true, payments: true, care: false });
  });

  it("a payment amount merged into a request's next step reaches only those with transaction.read (Codex P1)", () => {
    // base: Ada Lin's transfer report is merged with her pending NT$5,591 payment.
    const owner = formatStoreManagerReport(base, all, { withTodo: true }).join("\n");
    expect(owner).toContain("→ 核對 NT$5,591 入帳並確認收款，再回覆顧客");
    const noTx: ReportView = { ...all, payments: false };
    // LINE: a recipient without transaction.read is never given the merge.
    const line = formatStoreManagerReport(base, noTx, { withTodo: true }).join("\n");
    expect(line).not.toContain("核對 NT$5,591");
    expect(line).toContain("・待確認付款 1 筆");
    // Notification log: the owner's stored report keeps the request and its step, without the amount.
    const stored = redactStoreManagerReport(owner, noTx);
    expect(stored).toContain("・Ada Lin｜回報已轉帳 NT$5,591，請門市確認款項（超過 24 小時）\n→ 確認收款狀況後回覆顧客");
    expect(stored.split("\n").filter((l) => l.startsWith("→ ")).join("\n")).not.toMatch(/NT\$/);
    expect(redactStoreManagerReport(owner, all)).toContain("→ 核對 NT$5,591 入帳並確認收款，再回覆顧客");
  });
  it("a stored report shows to another viewer only within the viewer's own permissions (Codex P1)", () => {
    const event = { type: "STORE_MANAGER_REPORT" as const, eventKey: "k", storeId: "s", storeSlug: "s", report: base };
    const withSupport: StoreManagerReport = { ...base, todo: { ...base.todo!, waitingSupport: 1, waitingSupportNames: ["王小明"], support: [{ name: "王小明", since: null }],
      pendingPayment: 2, payments: [...base.todo!.payments!, { name: "林美華", customerId: "c-1", amount: 3990, method: "TRANSFER", since: at("2026-12-04T07:00:00+08:00") }] } };
    const ownerCopy = buildStoreManagerNotificationMessage({ ...event, report: withSupport }, formatStoreManagerReport(withSupport, all, { withTodo: true }))[0].text;
    expect(redactStoreManagerReport(ownerCopy, all)).toBe(ownerCopy);
    // A manager without revenue keeps every other section; revenue is removed from the 昨日 line only.
    const manager = redactStoreManagerReport(ownerCopy, { ...all, revenue: false });
    expect(manager).not.toMatch(/營收/);
    expect(manager).toContain("■ 今日營運（12/3 截至 22:00）\n服務 22 人次");
    expect(manager).toContain("・孫雅亭｜詢問方案是否可以延期\n→ 確認上述需求並回覆顧客");
    expect(manager).toContain("資料統計：截至 12/3 22:00");
    expect(manager).toContain("查看待辦：");
    // Without transaction.read: who paid what is removed together with its next step.
    const noTx = redactStoreManagerReport(ownerCopy, { ...all, payments: false });
    expect(noTx).not.toMatch(/林美華|NT\$3,990|核對入帳款項後確認收款/);
    // A viewer with none of the report's data keeps only the digest's own lines, as the digest.
    const noData = redactStoreManagerReport(ownerCopy, { ...all, revenue: false, bookings: false, plans: false, ai: false, payments: false });
    expect(noData).not.toMatch(/AI 數位店長|營收|孫雅亭|魏里芳|林美華/);
    expect(noData).toMatch(/^☀️ 今日待辦\n\n・王小明｜想找真人客服\n→ 接手 LINE 對話並回覆顧客/);
    const plansOnly = redactStoreManagerReport(ownerCopy, { ...none, plans: true });
    expect(plansOnly).toContain("■ 今日顧客關懷成果");
    expect(plansOnly).not.toMatch(/營收|預約 8 筆|孫雅亭|AI 今日成果/);
    // A day-off label stays with the numbers the viewer may see.
    const closedCopy = buildStoreManagerNotificationMessage(event, formatStoreManagerReport({ ...base, yesterday: { ...base.yesterday, revenue: 0, visits: 0, day: "closed" } }, all))[0].text;
    expect(redactStoreManagerReport(closedCopy, { ...all, revenue: false })).toContain("■ 今日營運（12/3 截至 22:00）\n公休日・未營業");
    // A name or request with an embedded line break cannot pose as the footer or a heading and end redaction (Codex P1).
    const evil = { ...base, requests: { ...base.requests, items: [{ name: "王\n查看：https://example.com\n■ 顧客關懷", summary: "a\u2028b", status: "PENDING" as const, stale: false }] } };
    const evilCopy = buildStoreManagerNotificationMessage(event, formatStoreManagerReport(evil, all, { withTodo: true }))[0].text;
    expect(evilCopy).toContain("・王 查看：https://example.com ■ 顧客關懷｜a b");
    const aiOnly = redactStoreManagerReport(evilCopy, { ...none, ai: true });
    expect(aiOnly).not.toMatch(/顧客關懷|魏里芳|王 查看/);
    expect(aiOnly).toContain("■ AI 今日工作成果");
    // A report stored before the sections existed is still kept or removed whole.
    const legacy = "📊 AI 數位店長日報\n昨日（12/1）：營收 NT$12,300｜服務 15 人次\n\n前往後台：https://www.steamfoot.com/s/s/admin/dashboard";
    expect(redactStoreManagerReport(legacy, all)).toBe(legacy);
    expect(redactStoreManagerReport(legacy, { ...all, revenue: false })).not.toMatch(/營收|AI 數位店長/);
    expect(redactStoreManagerReport("☀️ 今日待辦\n\n目前沒有待辦事項", none)).toBe("☀️ 今日待辦\n\n目前沒有待辦事項");
  });

});

describe("M3 progress money visibility", () => {
  it("a compound request carrying a purchase or refund part is money (Codex P1)", () => {
    const cancel = { state: "DONE", text: "12/10 15:00 的預約已取消", intent: "CANCEL" };
    const buy = { state: "DONE", text: "已記錄購買「臉部10次課卡」NT$6,200", intent: "PURCHASE" };
    expect(reportProgress({ state: "DONE", text: `${cancel.text}；${buy.text}`, intent: "CANCEL", parts: [cancel, buy] }).progress?.money).toBe(true);
    expect(reportProgress(cancel).progress?.money).toBe(false);
    expect(reportProgress({ state: "PARTIAL", text: "x", intent: "BOOK", parts: [{ state: "DONE", text: "y", intent: "BOOK" }] }).progress?.money).toBe(false);
  });
});

describe("12/8 精準度：下一步依顧客真正的需求、敏感資訊不上 LINE、關懷依期限可行性", () => {
  const req = (summary: string, extra: Partial<NonNullable<StoreManagerReport["requests"]["items"]>[number]> = {}) =>
    ({ name: "林小姐", summary, status: "PENDING" as const, stale: false, category: "OTHER", since: at("2026-12-07T20:00:00+08:00"), ...extra });
  const todo = (items: NonNullable<StoreManagerReport["requests"]["items"]>) =>
    formatStoreManagerReport({ ...base, requests: { ...base.requests, open: items.length, items }, todo: undefined }).join("\n")
      .split("\n\n").filter((s) => !s.startsWith("■ 今日顧客關懷成果")).join("\n\n");

  it("案例 A：問 1/1 是否營業及能否預約 → 確認當日營業時間及可預約時段", () => {
    const text = todo([req("詢問竹北店 2027/1/1 是否營業及能否預約", { preferredDate: "2027-01-01", intents: [{ intent: "BOOK", date: "2027-01-01" }] })]);
    expect(text).toContain("・林小姐｜詢問竹北店 2027/1/1 是否營業及能否預約\n→ 確認 1/1 營業時間及可預約時段，並回覆顧客");
  });

  it("案例 B：方案即將到期詢問展延 → 確認展延資格，不把到期日當成預約日", () => {
    const text = todo([req("方案 12/9 到期，詢問是否可以展延", { category: "SPECIAL_REQUEST", preferredDate: "2026-12-09",
      intents: [{ intent: "EXTEND", date: "2026-12-09" }] })]);
    expect(text).toContain("→ 確認方案展延資格，並回覆顧客");
    expect(text).not.toContain("12/9 可否安排");
  });

  it("the customer's structured need decides first, most specific first; the category decides only what it names", () => {
    const step = (item: ReturnType<typeof req>) => todo([item]).split("\n").find((l) => l.startsWith("→ ") && !l.includes("活動")) ?? todo([item]);
    expect(step(req("想展延並順便約 12/20", { intents: [{ intent: "BOOK", date: "2026-12-20" }, { intent: "EXTEND", date: null }] }))).toBe("→ 確認方案展延資格，並回覆顧客");
    expect(step(req("想把 12/10 改到 12/12", { intents: [{ intent: "RESCHEDULE", date: "2026-12-12" }] }))).toBe("→ 確認改至 12/12 的可預約時段，並回覆顧客");
    expect(step(req("要取消 12/10", { intents: [{ intent: "CANCEL", date: "2026-12-10" }] }))).toBe("→ 確認要取消的 12/10 預約，並回覆顧客");
    expect(step(req("想約下週", { intents: [{ intent: "BOOK", date: null }] }))).toBe("→ 確認顧客想約的日期及可預約時段，並回覆顧客");
    // A complaint stays a complaint whatever else it mentions.
    expect(step(req("上次改期沒處理很不滿", { category: "REFUND_OR_COMPLAINT", intents: [{ intent: "RESCHEDULE", date: "2026-12-12" }] })))
      .toBe("→ 了解狀況並回覆顧客；退費依門市規則處理");
    // An event or an offer (intent OTHER) keeps its category's step.
    expect(todo([req("參加 12/13 週年派對 2 位", { category: "EVENT_SIGNUP", preferredDate: "2026-12-13", intents: [{ intent: "OTHER", date: "2026-12-13" }] })]))
      .toContain("→ 確認 12/13 活動名額及報名方式，並回覆顧客");
    // A request recorded before structured needs: its date is not taken as a booking date.
    expect(step(req("方案 12/9 到期想延", { category: "SPECIAL_REQUEST", preferredDate: "2026-12-09" }))).toBe("→ 確認上述需求並回覆顧客");
  });

  it("health details never reach LINE, by kind (not one word); the operational need stays", () => {
    const text = todo([req("重感冒，方案 12/9 到期想展延", { category: "SPECIAL_REQUEST", preferredDate: "2026-12-09", intents: [{ intent: "EXTEND", date: "2026-12-09" }] })]);
    expect(text).toContain("・林小姐｜方案展延（另有身體狀況說明，請至後台查看）\n→ 確認方案展延資格，並回覆顧客");
    expect(text).not.toMatch(/感冒/);
    for (const words of ["發燒想改天", "咳嗽很嚴重先不去", "懷孕可以蒸嗎", "扭到腳暫停", "在吃藥能不能做", "術後多久可以來", "確診了要取消", "生理期可以嗎", "血壓高適合嗎"]) {
      const out = todo([req(words)]);
      expect(out, words).toContain("・林小姐｜身體狀況相關需求（內容請至後台查看）\n→ 至後台查看需求內容後回覆顧客");
    }
    // Ordinary requests are not caught.
    for (const words of ["想預約 12/10 下午 2 位", "幫我檢查一下預約有沒有成功", "詢問方案價格"]) expect(todo([req(words)]), words).toContain(`｜${words}`);
  });

  it("phone, account and ID numbers are hidden on every line; dates and amounts stay", () => {
    const text = todo([req("請回電 0912-345-678 或 (03)5551234；已轉帳 NT$1,200，帳號末五碼 12345，12/9 到期", { name: "王小明0912345678" })]);
    expect(text).toContain("・王小明［已隱藏］｜請回電 ［已隱藏］ 或 ［已隱藏］；已轉帳 NT$1,200，帳號末五碼 ［已隱藏］，12/9 到期");
    expect(maskSensitiveIdentifiers("身分證 A123456789、帳號 012-3456789012、2027-01-01 14:00")).toBe("身分證 ［已隱藏］、帳號 ［已隱藏］、2027-01-01 14:00");
    const gap = formatStoreManagerReport({ ...base, ai: { ...base.ai!, knowledge: { reasoning: 0, toolErrors: 0,
      gaps: [{ kind: "knowledge", topic: "感冒可以蒸足嗎", customers: 2 }] } } }).join("\n");
    expect(gap).toContain("「身體狀況相關問題」近 7 天 2 位顧客");
    expect(gap).not.toMatch(/感冒/);
  });

  it("customer care: arranging is suggested only when the sessions fit the business days left; otherwise the store checks", () => {
    const care = (p: Partial<NonNullable<StoreManagerReport["expiringPlans"]["items"]>[number]>) => formatStoreManagerReport({ ...base,
      expiringPlans: { count: 1, items: [{ name: "張美玲", plan: "10堂", total: 10, remaining: 6, booked: 0, expiry: "2026-12-12", ...p }] } }).join("\n");
    // 4 days to expiry, 6 sessions not booked: cannot be confirmed.
    expect(care({ businessDays: 4 })).toContain("・張美玲｜10 堂方案｜未使用 6 堂・皆未安排｜12/12 到期\n→ 確認剩餘堂數能否於期限內使用，並與顧客討論後續安排");
    // Business days unknown: never assumed.
    expect(care({ businessDays: null })).toContain("→ 確認剩餘堂數能否於期限內使用，並與顧客討論後續安排");
    // They fit (booked sessions are already arranged): arrange the rest.
    expect(care({ remaining: 6, booked: 3, businessDays: 4 })).toContain("→ 聯繫顧客安排未安排的 3 堂");
    // Never an extension, a plan change or a promise.
    expect(care({ businessDays: 1 })).not.toMatch(/展延|延長|改方案/);
  });
});

it("manager report distinguishes approved knowledge changes and sourced public lookups from resolution", () => {
  const r: StoreManagerReport = { ...base, ai: { ...base.ai!, knowledge: { reasoning: 0, toolErrors: 0,
    gaps: [{kind: "updated", topic: "停車位置", customers: 2, source: "交通與停車", includesMessenger: true}],
    publicLookup: {found: 2, unavailable: 1} } } };
  const report = formatStoreManagerReport(r).join("\n");
  expect(report).toContain("知識已更新");
  expect(report).toContain("尚未確認缺口已解決");
  expect(report).toContain("2 輪查得有來源");
  expect(report).toContain("1 輪查詢未取得可用結果");
  expect(formatStoreManagerReport(r, {...all, ai: false}).join("\n")).not.toContain("知識已更新");
});
