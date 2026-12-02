import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ rows: [] as unknown[], user: { role: "MANAGER", staffId: "st-mgr" }, grants: [] as string[] }));
vi.mock("@/lib/db", () => ({ prisma: { $queryRaw: async () => m.rows, reminderRule: { findMany: async () => [] } } }));
vi.mock("@/lib/permissions", () => ({
  requirePermission: async () => m.user,
  checkPermission: async (_role: string, _staffId: string | null, code: string) => m.grants.includes(code),
}));
vi.mock("@/lib/store", () => ({ getActiveStoreForRead: async () => "s" }));
vi.mock("@/lib/feature-gate", () => ({ hasStoreFeature: async () => true }));
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: vi.fn() }));
vi.mock("@/server/services/ai-butler-settings", () => ({ readAiButlerSettings: vi.fn() }));
vi.mock("@/server/services/day-slot-availability", () => ({ computeDaySlots: vi.fn() }));
import { listNotificationCenterLogs } from "@/server/queries/notification-center";

// AI 數位店長 E (Codex P1): the notification log shows a stored daily report only within the viewer's own permissions.
const digest = ["☀️ 今日待辦", "", "💰 待確認付款：1 筆", "", "共 1 件待處理", "", "📊 AI 數位店長日報",
  "昨日（12/1）：營收 NT$12,300｜服務 15 人次", "今日（12/2）：待到店預約 8 筆（11 人）｜可預約時段 6 個", "顧客需求：待處理 3 筆", "", "前往後台：https://x"].join("\n");
const row = (type: string, body: string) => ({ id: `manager:${type}`, audience: "manager", recipient: "店主", type, status: "SENT", body });

describe("notification log and the daily store manager report", () => {
  beforeEach(() => { m.rows = [row("DAILY_ACTION_DIGEST", digest), row("PAYMENT_CONFIRMED", "營收 NT$500 的付款")]; });

  it("a viewer without revenue permission sees the to-do digest only; other notifications are unchanged", async () => {
    m.user = { role: "MANAGER", staffId: "st-mgr" };
    m.grants = ["business_hours.manage", "transaction.read", "booking.read"];
    const { rows } = await listNotificationCenterLogs({});
    expect(rows[0].body).toBe(["☀️ 今日待辦", "", "💰 待確認付款：1 筆", "", "共 1 件待處理", "", "前往後台：https://x"].join("\n"));
    expect(rows[1].body).toBe("營收 NT$500 的付款");
  });

  it("an owner with the same permissions as the recipient sees the stored report", async () => {
    m.user = { role: "OWNER", staffId: "st-owner" };
    m.grants = ["business_hours.manage", "transaction.read", "booking.read"];
    expect((await listNotificationCenterLogs({})).rows[0].body).toBe(digest);
  });
});
