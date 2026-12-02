import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/base-url", () => ({ deriveBaseUrl: () => "https://www.steamfoot.com" }));
vi.mock("@/lib/line", () => ({ pushMessage: vi.fn() }));
vi.mock("@/lib/feature-gate", () => ({ hasStoreFeature: vi.fn() }));
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: vi.fn() }));
vi.mock("@/server/services/ai-butler-settings", () => ({ readAiButlerSettings: vi.fn() }));
vi.mock("@/server/services/day-slot-availability", () => ({ computeDaySlots: vi.fn() }));
import { attentionItems, formatStoreManagerReport, type StoreManagerReport } from "@/server/services/store-manager-report";
import { completedStoreWork } from "@/server/services/store-ai-tool-facts";
import { buildStoreManagerNotificationMessage } from "@/server/services/store-manager-line-notifications";

// AI 數位店長 1.0 (AI Native Framework E): read-only daily report in the existing daily action digest.
const base: StoreManagerReport = {
  yesterday: { date: "2026-12-01", revenue: 12300, visits: 15 },
  today: { date: "2026-12-02", bookings: 8, people: 11, openSlots: 6, nextOpenSlots: ["14:00", "15:00", "16:00"] },
  requests: { open: 3, stale: 1 },
  expiringPlans: { count: 2, earliest: "2026-12-05" },
  ai: { turns: 25, answered: 23, undelivered: 0, images: 3, completed: { booking_cancelled: 1, request_relayed: 2, human_handoff: 1 } },
  attention: [],
};

describe("store manager report", () => {
  it("every line quotes a number from the report", () => {
    const lines = formatStoreManagerReport({ ...base, attention: attentionItems(base) });
    expect(lines).toEqual([
      "📊 AI 數位店長日報",
      "昨日（12/1）：營收 NT$12,300｜服務 15 人次",
      "今日（12/2）：待到店預約 8 筆（11 人）｜可預約時段 6 個（14:00、15:00、16:00 等）",
      "顧客需求：待處理 3 筆（超過 24 小時 1 筆）",
      "方案到期：7 天內 2 位（最早 12/5）",
      "AI 數位管家昨日：處理 25 輪（完整回答並送達 23 輪，含圖片 3 張）；完成 取消預約 1、轉達顧客需求 2、轉接真人 1",
      "",
      "值得注意：",
      "・1 筆顧客需求超過 24 小時尚未處理",
      "・2 位會員的方案 7 天內到期（最早 12/5），可提醒使用或續約",
      "・昨天有 2 輪 AI 對話未能完整回答，顧客收到的是部分結果或轉介說明",
    ]);
  });

  it("availability that could not be read is shown as unavailable, never as zero (Codex P2)", () => {
    const unknown = { ...base, today: { ...base.today, bookings: 0, openSlots: null, nextOpenSlots: [] } };
    expect(formatStoreManagerReport(unknown)[2]).toBe("今日（12/2）：待到店預約 0 筆（11 人）｜可預約時段暫時無法取得");
    expect(attentionItems(unknown).some((item) => item.includes("可預約時段"))).toBe(false);
  });

  it("a reply LINE did not deliver is not counted as answered (Codex P2)", () => {
    const failed = { ...base, ai: { ...base.ai, answered: 22, undelivered: 1 } };
    expect(formatStoreManagerReport(failed)[5]).toContain("完整回答並送達 22 輪，未送達 1 則");
    expect(attentionItems(failed)).toEqual(expect.arrayContaining(["昨天有 1 則 AI 回覆未能送達顧客", "昨天有 2 輪 AI 對話未能完整回答，顧客收到的是部分結果或轉介說明"]));
  });

  it("attention items appear only when their own number says so", () => {
    const quiet = { ...base, requests: { open: 0, stale: 0 }, expiringPlans: { count: 0, earliest: null }, ai: { ...base.ai, answered: 25 } };
    expect(attentionItems(quiet)).toEqual([]);
    expect(attentionItems({ ...quiet, today: { ...quiet.today, bookings: 0 } })).toEqual(["今天目前沒有待到店預約，仍有 6 個可預約時段"]);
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

  it("the digest carries the report; with no to-dos it still says so plainly", () => {
    const [message] = buildStoreManagerNotificationMessage({ type: "DAILY_ACTION_DIGEST", eventKey: "k", storeId: "s", storeSlug: "s",
      pendingPaymentCount: 0, incompleteServiceCount: 0, waitingSupportCount: 0, managerReport: formatStoreManagerReport(base) }) as { text: string }[];
    expect(message.text).toContain("目前沒有待辦事項");
    expect(message.text).not.toContain("共 0 件待處理");
    expect(message.text).toContain("📊 AI 數位店長日報");
    const [plain] = buildStoreManagerNotificationMessage({ type: "DAILY_ACTION_DIGEST", eventKey: "k", storeId: "s", storeSlug: "s",
      pendingPaymentCount: 1, incompleteServiceCount: 0, waitingSupportCount: 0 }) as { text: string }[];
    expect(plain.text).toContain("共 1 件待處理");
    expect(plain.text).not.toContain("AI 數位店長");
  });
});
