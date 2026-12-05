import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ course: vi.fn(), txCount: vi.fn(), incomplete: vi.fn(), beautyPurchase: vi.fn(), beautyAppointment: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/server/queries/course-manager-todos", () => ({ getCourseManagerTodoCounts: m.course }));
vi.mock("@/lib/db", () => ({ prisma: { transaction: { count: m.txCount } } }));
vi.mock("@/lib/beauty-db", () => ({ beautyPrisma: { beautyPurchase: { count: m.beautyPurchase }, beautyAppointment: { count: m.beautyAppointment } } }));
vi.mock("@/server/services/daily-action-digest", () => ({ pendingPaymentWhere: (storeId: string) => ({ storeId, pending: true }), countYesterdayIncompleteServices: m.incomplete }));
import { dailyDigestEventKey, dailyTodoCounts, dailyTodoLines, dailyTodoTotal } from "@/server/services/daily-todo";

beforeEach(() => vi.resetAllMocks());
const now = new Date("2026-12-05T01:00:00Z"); // 09:00 Taiwan

it("reads each module's own to-dos", async () => {
  m.txCount.mockResolvedValue(2); m.incomplete.mockResolvedValue(3);
  expect(await dailyTodoCounts("steamfoot", "s", now)).toEqual({ pendingPayment: 2, incompleteService: 3 });
  expect(m.txCount).toHaveBeenCalledWith({ where: { storeId: "s", pending: true } });
  m.course.mockResolvedValue({ pendingPaymentCount: 1, incompleteServiceCount: 4 });
  expect(await dailyTodoCounts("course", "c", now)).toEqual({ pendingPayment: 1, incompleteService: 4 });
  m.beautyPurchase.mockResolvedValue(5); m.beautyAppointment.mockResolvedValue(0);
  expect(await dailyTodoCounts("beauty", "b", now)).toEqual({ pendingPayment: 5, incompleteService: 0 });
  // Yesterday in Taiwan time: 12/4 00:00–23:59:59.999 (+08:00).
  expect(m.beautyAppointment).toHaveBeenCalledWith({ where: { storeId: "b", status: "RESERVED",
    endsAt: { gte: new Date("2026-12-03T16:00:00.000Z"), lte: new Date("2026-12-04T15:59:59.999Z") } } });
});

it("美業 can count inside its own store-locked transaction", async () => {
  const tx = { beautyPurchase: { count: vi.fn(async () => 1) }, beautyAppointment: { count: vi.fn(async () => 2) } };
  expect(await dailyTodoCounts("beauty", "b", now, tx)).toEqual({ pendingPayment: 1, incompleteService: 2 });
  expect(m.beautyPurchase).not.toHaveBeenCalled();
});

it("words the counts the same way for every module and leaves zeros out", () => {
  expect(dailyTodoLines("steamfoot", { pendingPayment: 1, incompleteService: 2, waitingSupport: 3 }))
    .toEqual(["💰 待確認付款：1 筆", "🔔 昨日未完成服務：2 筆", "🙋 尚未接手客服：3 位"]);
  expect(dailyTodoLines("course", { pendingPayment: 0, incompleteService: 2 })).toEqual(["🔔 昨日待處理出席：2 人次"]);
  expect(dailyTodoLines("beauty", { pendingPayment: 4, incompleteService: 0 })).toEqual(["💰 待確認付款：4 筆"]);
  expect(dailyTodoTotal({ pendingPayment: 4, incompleteService: 1, waitingSupport: 2 })).toBe(7);
});

it("keeps each module's event key (美業's reminder center lists only beauty-digest keys)", () => {
  expect(dailyDigestEventKey("steamfoot", "s", "2026-12-05")).toBe("daily-action-digest:s:2026-12-05");
  expect(dailyDigestEventKey("course", "c", "2026-12-05")).toBe("daily-action-digest:c:2026-12-05");
  expect(dailyDigestEventKey("beauty", "b", "2026-12-05")).toBe("beauty-digest:b:2026-12-05");
});
