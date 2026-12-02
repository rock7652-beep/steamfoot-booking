import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/base-url", () => ({ deriveBaseUrl: () => "https://www.steamfoot.com" }));
vi.mock("@/lib/line", () => ({ pushMessage: vi.fn() }));
vi.mock("@/lib/feature-gate", () => ({ hasStoreFeature: vi.fn() }));
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: vi.fn() }));
vi.mock("@/server/services/ai-butler-settings", () => ({ readAiButlerSettings: vi.fn() }));
vi.mock("@/server/services/day-slot-availability", () => ({ computeDaySlots: vi.fn() }));
import { attentionItems, formatStoreManagerReport, recipientReportView, redactStoreManagerReport, type ReportView, type StoreManagerReport } from "@/server/services/store-manager-report";
import { hasStoreFeature } from "@/lib/feature-gate";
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

  it("the report is its own notification; the to-do digest never carries it", () => {
    const report = { type: "STORE_MANAGER_REPORT" as const, eventKey: "k", storeId: "s", storeSlug: "s", report: base };
    const [message] = buildStoreManagerNotificationMessage(report, formatStoreManagerReport(base)) as { text: string }[];
    expect(message.text).toMatch(/^📊 AI 數位店長日報/);
    expect(message.text).toContain("前往後台：");
    // Nothing visible to this recipient: nothing is sent.
    expect(buildStoreManagerNotificationMessage(report)).toEqual([]);
    const [digest] = buildStoreManagerNotificationMessage({ type: "DAILY_ACTION_DIGEST", eventKey: "k", storeId: "s", storeSlug: "s",
      pendingPaymentCount: 1, incompleteServiceCount: 0, waitingSupportCount: 0 }) as { text: string }[];
    expect(digest.text).toContain("共 1 件待處理");
    expect(digest.text).not.toMatch(/AI 數位店長|營收|NT\$/);
  });
});

describe("store manager report under each recipient's own permissions", () => {
  const none: ReportView = { revenue: false, bookings: false, plans: false, ai: false };
  const text = (view: ReportView) => formatStoreManagerReport(base, view).join("\n");

  it("revenue only for those allowed to see it, with no locked placeholder", () => {
    expect(text({ revenue: true, bookings: true, plans: true, ai: true })).toContain("營收 NT$12,300");
    const staff = text({ revenue: false, bookings: true, plans: true, ai: true });
    expect(staff).not.toMatch(/營收|NT\$|🔒|無權|權限/);
    expect(staff).toContain("昨日（12/1）：服務 15 人次");
  });

  it("each section and its attention items follow their own permission", () => {
    const revenueOnly = text({ ...none, revenue: true });
    expect(revenueOnly).toBe("📊 AI 數位店長日報\n昨日（12/1）：營收 NT$12,300");
    const plansOnly = formatStoreManagerReport(base, { ...none, plans: true });
    expect(plansOnly).toEqual(["📊 AI 數位店長日報", "方案到期：7 天內 2 位（最早 12/5）", "", "值得注意：", "・2 位會員的方案 7 天內到期（最早 12/5），可提醒使用或續約"]);
    const noBookings = text({ revenue: true, bookings: false, plans: true, ai: true });
    expect(noBookings).not.toMatch(/待到店預約|顧客需求：|超過 24 小時|服務 15 人次|可預約時段/);
    expect(text({ revenue: true, bookings: true, plans: true, ai: false })).not.toMatch(/AI 數位管家昨日|AI 對話|AI 回覆/);
    expect(formatStoreManagerReport(base, none)).toEqual([]);
  });

  const database = (row: { id: string; user: { role: string } } | null) => {
    const findFirst = vi.fn(async () => row);
    return { db: { staff: { findFirst } } as never, findFirst };
  };
  const grants = (codes: string[]) => vi.fn(async (_role: string, _staffId: string | null, code: string) => codes.includes(code)) as never;
  const staff = (role: string) => ({ id: "st1", user: { role } });

  it("the recipient's confirmed back-office account and its existing permissions decide the view", async () => {
    vi.mocked(hasStoreFeature).mockResolvedValue(true);
    const owner = database(staff("OWNER"));
    expect(await recipientReportView("s", { staffId: "st1", legacyStaffId: null }, owner.db,
      grants(["transaction.read", "booking.read", "wallet.read", "business_hours.manage"]))).toEqual({ revenue: true, bookings: true, plans: true, ai: true });
    expect(owner.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "st1", storeId: "s", status: "ACTIVE", user: { status: "ACTIVE" } } }));
    // A legacy recipient migrated from a staff record keeps that staff member's permissions.
    const legacy = database(staff("OWNER"));
    await recipientReportView("s", { staffId: null, legacyStaffId: "st-old" }, legacy.db, grants([]));
    expect(legacy.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "st-old", storeId: "s", status: "ACTIVE", user: { status: "ACTIVE" } } }));
    // A manager with transaction.read is still not shown revenue (the dashboard shows revenue to owners only).
    expect(await recipientReportView("s", { staffId: "st1", legacyStaffId: null }, database(staff("MANAGER")).db,
      grants(["transaction.read", "booking.read"]))).toEqual({ revenue: false, bookings: true, plans: false, ai: false });
    // Without the store's transaction or plan feature those sections stay hidden even for the owner.
    vi.mocked(hasStoreFeature).mockResolvedValue(false);
    expect(await recipientReportView("s", { staffId: "st1", legacyStaffId: null }, owner.db,
      grants(["transaction.read", "wallet.read"]))).toMatchObject({ revenue: false, plans: false });
  });

  it("no confirmed account, or one that is not an active staff member of this store, gets no report", async () => {
    const lookup = database(null);
    expect(await recipientReportView("s", { staffId: null, legacyStaffId: null }, lookup.db, grants(["booking.read"]))).toBeNull();
    expect(lookup.findFirst).not.toHaveBeenCalled();
    expect(await recipientReportView("s", { staffId: "st-other-store", legacyStaffId: null }, lookup.db, grants(["booking.read"]))).toBeNull();
  });

  it("an HQ administrator confirmed as themselves sees the report with the owner permissions", async () => {
    vi.mocked(hasStoreFeature).mockResolvedValue(true);
    const findFirst = vi.fn(async () => ({ name: "System Admin" }));
    const never = vi.fn(async () => false) as never;
    expect(await recipientReportView("s", { staffId: "hq:admin-u", legacyStaffId: null }, { user: { findFirst }, staff: { findFirst: vi.fn() } } as never, never))
      .toEqual({ revenue: true, bookings: true, plans: true, ai: true });
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "admin-u", role: "ADMIN", status: "ACTIVE" } }));
    // No longer an active administrator: no report.
    expect(await recipientReportView("s", { staffId: "hq:admin-u", legacyStaffId: null },
      { user: { findFirst: vi.fn(async () => null) }, staff: { findFirst: vi.fn() } } as never, never)).toBeNull();
  });

  it("a permission that cannot be read counts as not granted", async () => {
    vi.mocked(hasStoreFeature).mockRejectedValue(new Error("db"));
    const failing = vi.fn(async (_r: string, _s: string | null, code: string) => { if (code === "booking.read") throw new Error("db"); return true; }) as never;
    expect(await recipientReportView("s", { staffId: "st1", legacyStaffId: null }, database(staff("OWNER")).db, failing))
      .toEqual({ revenue: false, bookings: false, plans: false, ai: true });
  });

  it("a stored report shows to another viewer only within the viewer's own permissions (Codex P1)", () => {
    const event = { type: "STORE_MANAGER_REPORT" as const, eventKey: "k", storeId: "s", storeSlug: "s", report: base };
    const all: ReportView = { revenue: true, bookings: true, plans: true, ai: true };
    const ownerCopy = buildStoreManagerNotificationMessage(event, formatStoreManagerReport(base, all))[0].text;
    expect(redactStoreManagerReport(ownerCopy, all)).toBe(ownerCopy);
    const manager = redactStoreManagerReport(ownerCopy, { ...all, revenue: false });
    expect(manager).not.toMatch(/AI 數位店長|營收|NT\$|待到店預約|🔒/);
    // A copy rendered for a manager (no revenue) is shown to another viewer holding the same sections.
    const managerCopy = buildStoreManagerNotificationMessage(event, formatStoreManagerReport(base, { ...none, bookings: true }))[0].text;
    expect(redactStoreManagerReport(managerCopy, { ...none, bookings: true })).toBe(managerCopy);
    expect(redactStoreManagerReport(managerCopy, { ...none, ai: true })).not.toContain("待到店預約");
    expect(redactStoreManagerReport("☀️ 今日待辦\n\n目前沒有待辦事項", none)).toBe("☀️ 今日待辦\n\n目前沒有待辦事項");
  });
});
