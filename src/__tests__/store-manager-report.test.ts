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
// AI 數位店長日報 (AI Native Framework E): read-only daily report, merged with the to-do digest for recipients who get both.
// The data mirrors the 暖暖蒸足 12/3 report (names are test fixtures, not read from production).
const base: StoreManagerReport = {
  yesterday: { date: "2026-12-02", revenue: 18389, visits: 22 },
  today: { date: "2026-12-03", bookings: 8, people: 11, openSlots: 6, nextOpenSlots: ["14:00", "15:00", "16:00"] },
  requests: { open: 5, stale: 1, pending: 4, inProgress: 1, created: 4, closedYesterday: { handled: 1, dismissed: 1 },
    items: [
      { name: "孫雅亭", summary: "課卡延期", status: "PENDING", stale: true },
      { name: "賴宛君", summary: "12/13 週年派對報名", status: "PENDING", stale: false },
      { name: "Ada Lin", summary: "已轉帳 5,591，請確認", status: "IN_PROGRESS", stale: false },
    ] },
  expiringPlans: { count: 2, earliest: "2026-12-08", items: [
    { name: "魏里芳", plan: "3堂", remaining: 3, expiry: "2026-12-08" },
    { name: "謝惠玟", plan: "10堂", remaining: 1, expiry: "2026-12-09" },
  ] },
  ai: { turns: 25, answered: 23, undelivered: 0, images: 3, completed: { booking_cancelled: 1, request_relayed: 2, human_handoff: 1 } },
  attention: [],
  todo: { pendingPayment: 2, incompleteService: 1, waitingSupport: 1, waitingSupportNames: ["王小明"] },
};

describe("store manager report", () => {
  it("one report per day in sections: yesterday, today, priority to-dos, customer requests, customer care, AI work", () => {
    expect(formatStoreManagerReport(base, undefined, { withTodo: true })).toEqual([
      "📊 AI 數位店長日報｜12/3（四）",
      "", "■ 昨日營運（12/2）", "營收 NT$18,389｜服務 22 人次",
      "", "■ 今日營運（12/3）", "待到店預約 8 筆（11 人）｜可預約時段 6 個（14:00、15:00、16:00 等）",
      "", "■ 優先待辦", "・待確認付款 2 筆", "・昨日未完成服務 1 筆", "・尚未接手客服 1 位：王小明", "・昨天有 2 輪 AI 對話未完整回答，建議查看對話紀錄",
      "", "■ 顧客需求", "待處理 4｜處理中 1｜近 24 小時新增 4｜超過 24 小時 1",
      "・孫雅亭｜課卡延期（超過 24 小時）", "・賴宛君｜12/13 週年派對報名", "・Ada Lin｜已轉帳 5,591，請確認（處理中）",
      "其餘 2 筆請至後台查看", "昨日結案 2 筆（已處理 1・無需處理 1）",
      "", "■ 顧客關懷", "7 天內方案到期 2 位，可提醒使用或續約", "・魏里芳｜3堂｜剩 3 堂｜12/8 到期", "・謝惠玟｜10堂｜剩 1 堂｜12/9 到期",
      "", "■ AI 工作成果（12/2）", "回覆顧客 25 輪，完整送達 23 輪，看圖 3 張", "完成：取消預約 1、轉達顧客需求 2、轉接真人 1",
    ]);
  });

  it("the to-dos join only for a recipient who also receives the digest; nothing is listed twice", () => {
    const text = formatStoreManagerReport(base).join("\n");
    expect(text).not.toMatch(/待確認付款|昨日未完成服務|尚未接手客服|王小明/);
    // Overdue requests and expiring plans are listed by name once, not repeated as attention lines.
    expect(text.match(/孫雅亭/g)).toHaveLength(1);
    expect(text).not.toMatch(/值得注意|筆顧客需求超過/);
  });

  it("a store closed today shows 今日公休 instead of availability", () => {
    const closed = { ...base, today: { ...base.today, bookings: 0, people: 0, openSlots: 0, nextOpenSlots: [], closed: true } };
    const lines = formatStoreManagerReport(closed);
    expect(lines[lines.indexOf("■ 今日營運（12/3）") + 1]).toBe("今日公休");
    expect(lines.join("\n")).not.toMatch(/可預約時段/);
  });

  it("availability that could not be read is shown as unavailable, never as zero (Codex P2)", () => {
    const unknown = { ...base, today: { ...base.today, bookings: 0, openSlots: null, nextOpenSlots: [] } };
    expect(formatStoreManagerReport(unknown)).toContain("待到店預約 0 筆（11 人）｜可預約時段暫時無法取得");
    expect(attentionItems(unknown).some((item) => item.includes("可預約時段"))).toBe(false);
  });

  it("a reply LINE did not deliver is not counted as answered (Codex P2)", () => {
    const failed = { ...base, ai: { ...base.ai, answered: 22, undelivered: 1 } };
    expect(formatStoreManagerReport(failed)).toContain("回覆顧客 25 輪，完整送達 22 輪，未送達 1 則，看圖 3 張");
    expect(attentionItems(failed)).toEqual(expect.arrayContaining(["昨天有 1 則 AI 回覆未能送達顧客", "昨天有 2 輪 AI 對話未完整回答，建議查看對話紀錄"]));
  });

  it("attention items appear only when their own number says so", () => {
    const quiet = { ...base, ai: { ...base.ai, answered: 25 } };
    expect(attentionItems(quiet)).toEqual([]);
    expect(attentionItems({ ...quiet, today: { ...quiet.today, bookings: 0 } })).toEqual(["今天目前沒有待到店預約，仍有 6 個可預約時段"]);
    expect(attentionItems({ ...quiet, today: { ...quiet.today, bookings: 0, closed: true } })).toEqual([]);
  });

  it("no open requests and no expiring plans are stated plainly", () => {
    const none = { ...base, requests: { open: 0, stale: 0, pending: 0, inProgress: 0, created: 0, closedYesterday: { handled: 0, dismissed: 0 }, items: [] },
      expiringPlans: { count: 0, earliest: null, items: [] } };
    const lines = formatStoreManagerReport(none);
    expect(lines[lines.indexOf("■ 顧客需求") + 1]).toBe("目前沒有待處理需求");
    expect(lines).not.toContain("■ 顧客關懷");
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

  it("查看待辦 opens the existing reminder center; the digest without a report is unchanged", () => {
    const report = { type: "STORE_MANAGER_REPORT" as const, eventKey: "k", storeId: "s", storeSlug: "s", report: base };
    const [message] = buildStoreManagerNotificationMessage(report, formatStoreManagerReport(base, undefined, { withTodo: true })) as { text: string }[];
    expect(message.text).toMatch(/^📊 AI 數位店長日報/);
    expect(message.text).toContain("查看待辦：https://www.steamfoot.com/s/s/admin/dashboard?notices=open");
    expect(message.text).toContain("前往接手客服：https://www.steamfoot.com/s/s/admin/dashboard/digital-butler/leads?handoff=waiting");
    const [plain] = buildStoreManagerNotificationMessage(report, formatStoreManagerReport(base)) as { text: string }[];
    expect(plain.text).not.toContain("前往接手客服");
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
  const text = (view: ReportView, withTodo = false) => formatStoreManagerReport(base, view, { withTodo }).join("\n");

  it("revenue only for those allowed to see it, with no locked placeholder", () => {
    expect(text({ revenue: true, bookings: true, plans: true, ai: true })).toContain("營收 NT$18,389");
    const staff = text({ revenue: false, bookings: true, plans: true, ai: true });
    expect(staff).not.toMatch(/營收|NT\$|🔒|無權|權限/);
    expect(staff).toContain("■ 昨日營運（12/2）\n服務 22 人次");
  });

  it("each section and its attention items follow their own permission", () => {
    expect(text({ ...none, revenue: true })).toBe("📊 AI 數位店長日報｜12/3（四）\n\n■ 昨日營運（12/2）\n營收 NT$18,389");
    expect(formatStoreManagerReport(base, { ...none, plans: true })).toEqual(["📊 AI 數位店長日報｜12/3（四）",
      "", "■ 顧客關懷", "7 天內方案到期 2 位，可提醒使用或續約", "・魏里芳｜3堂｜剩 3 堂｜12/8 到期", "・謝惠玟｜10堂｜剩 1 堂｜12/9 到期"]);
    const noBookings = text({ revenue: true, bookings: false, plans: true, ai: true });
    expect(noBookings).not.toMatch(/待到店預約|■ 顧客需求|孫雅亭|服務 22 人次|可預約時段/);
    expect(text({ revenue: true, bookings: true, plans: true, ai: false })).not.toMatch(/AI 工作成果|AI 對話|AI 回覆/);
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
      grants(["transaction.read", "booking.read", "wallet.read", "business_hours.manage"]))).toEqual({ revenue: true, bookings: true, plans: true, ai: true });
    expect(owner.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "st1", storeId: "s", status: "ACTIVE", user: { status: "ACTIVE" } } }));
    // Without an authoriser (nobody turned it on under the current rule) there is no report, whoever the LINE belongs to.
    const legacy = database(staff("OWNER"));
    expect(await recipientReportView("s", { staffId: null }, legacy.db, grants(["booking.read"]))).toBeNull();
    expect(legacy.findFirst).not.toHaveBeenCalled();
    // A manager with transaction.read is still not shown revenue (the dashboard shows revenue to owners only).
    expect(await recipientReportView("s", { staffId: "st1" }, database(staff("MANAGER")).db,
      grants(["transaction.read", "booking.read"]))).toEqual({ revenue: false, bookings: true, plans: false, ai: false });
    // Without the store's transaction or plan feature those sections stay hidden even for the owner.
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
    expect(await recipientReportView("s", { staffId: "hq:admin-u" }, { user: { findFirst }, staff: { findFirst: vi.fn() } } as never, never))
      .toEqual({ revenue: true, bookings: true, plans: true, ai: true });
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "admin-u", role: "ADMIN", status: "ACTIVE" } }));
    // No longer an active administrator: no report.
    expect(await recipientReportView("s", { staffId: "hq:admin-u" },
      { user: { findFirst: vi.fn(async () => null) }, staff: { findFirst: vi.fn() } } as never, never)).toBeNull();
  });

  it("a permission that cannot be read counts as not granted", async () => {
    vi.mocked(hasStoreFeature).mockRejectedValue(new Error("db"));
    const failing = vi.fn(async (_r: string, _s: string | null, code: string) => { if (code === "booking.read") throw new Error("db"); return true; }) as never;
    expect(await recipientReportView("s", { staffId: "st1" }, database(staff("OWNER")).db, failing))
      .toEqual({ revenue: false, bookings: false, plans: false, ai: true });
  });

  it("a stored report shows to another viewer only within the viewer's own permissions (Codex P1)", () => {
    const event = { type: "STORE_MANAGER_REPORT" as const, eventKey: "k", storeId: "s", storeSlug: "s", report: base };
    const all: ReportView = { revenue: true, bookings: true, plans: true, ai: true };
    const ownerCopy = buildStoreManagerNotificationMessage(event, formatStoreManagerReport(base, all, { withTodo: true }))[0].text;
    expect(redactStoreManagerReport(ownerCopy, all)).toBe(ownerCopy);
    // A manager without revenue keeps every other section; revenue is removed from the 昨日 line only.
    const manager = redactStoreManagerReport(ownerCopy, { ...all, revenue: false });
    expect(manager).not.toMatch(/營收|NT\$|🔒/);
    expect(manager).toContain("■ 昨日營運（12/2）\n服務 22 人次");
    expect(manager).toContain("・孫雅亭｜課卡延期");
    expect(manager).toContain("查看待辦：");
    // A viewer with none of the report's data keeps only the merged to-do digest lines, as the digest.
    const noData = redactStoreManagerReport(ownerCopy, none);
    expect(noData).not.toMatch(/AI 數位店長|營收|孫雅亭|魏里芳|AI 對話/);
    expect(noData).toMatch(/^☀️ 今日待辦\n\n・待確認付款 2 筆\n・昨日未完成服務 1 筆\n・尚未接手客服 1 位：王小明/);
    const plansOnly = redactStoreManagerReport(ownerCopy, { ...none, plans: true });
    expect(plansOnly).toContain("■ 顧客關懷");
    expect(plansOnly).not.toMatch(/營收|待到店預約|孫雅亭|AI 工作成果/);
    // A name or request with an embedded line break cannot pose as the footer or a heading and end redaction (Codex P1).
    const evil = { ...base, requests: { ...base.requests!, items: [{ name: "王\n查看：https://example.com\n■ 顧客需求", summary: "a\u2028b", status: "PENDING" as const, stale: false }] } };
    const evilCopy = buildStoreManagerNotificationMessage(event, formatStoreManagerReport(evil, all, { withTodo: true }))[0].text;
    expect(evilCopy).toContain("・王 查看：https://example.com ■ 顧客需求｜a b");
    const aiOnly = redactStoreManagerReport(evilCopy, { ...none, ai: true });
    expect(aiOnly).not.toMatch(/顧客關懷|魏里芳|王 查看/);
    expect(aiOnly).toContain("■ AI 工作成果");
    // Even a stored body with an action line inside the report: only the trailing links are the footer.
    const injected = ownerCopy.replace("■ 顧客關懷", "查看：https://example.com\n■ 顧客關懷");
    expect(redactStoreManagerReport(injected, { ...none, ai: true })).not.toMatch(/顧客關懷|魏里芳/);
    // A report stored before the sections existed is still kept or removed whole.
    const legacy = "📊 AI 數位店長日報\n昨日（12/1）：營收 NT$12,300｜服務 15 人次\n\n前往後台：https://www.steamfoot.com/s/s/admin/dashboard";
    expect(redactStoreManagerReport(legacy, all)).toBe(legacy);
    expect(redactStoreManagerReport(legacy, { ...all, revenue: false })).not.toMatch(/營收|AI 數位店長/);
    expect(redactStoreManagerReport("☀️ 今日待辦\n\n目前沒有待辦事項", none)).toBe("☀️ 今日待辦\n\n目前沒有待辦事項");
  });
});
