// Isolated acceptance on a disposable PostgreSQL with the full schema (prisma db push).
// Run: STORE_AI_WORK_PG_TESTS=1 DATABASE_URL=... npx vitest run src/__tests__/store-ai-work.pg.test.ts
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined }));

const enabled = process.env.STORE_AI_WORK_PG_TESTS === "1";
const { prisma } = await import("@/lib/db");
const { runStoreAiTrial } = await import("@/server/services/store-ai-trial");
const { defaultAiButlerSettings, aiButlerCapabilitiesColumn } = await import("@/lib/ai-butler-settings");
const { addTaiwanDuration, toLocalDateStr, parseTaiwanDateToDbDate } = await import("@/lib/date-utils");

const STORE = "ai-work-store";
const env = { BRAND_AI_ENABLED: "1", OPENAI_API_KEY: "synthetic" };
type Notice = { type: string; needsManager: boolean; outcome: string; eventKey: string };
const notices: Notice[] = [];
const notify = vi.fn(async (event: Notice) => { notices.push(event); return { status: "sent" as const, sentCount: 1, failedCount: 0 }; });

// Scripted model: first a tool call, then a final answer citing the tool.
const toolTurn = (name: string, args: Record<string, unknown>, finalText: string) => vi.fn<typeof fetch>()
  .mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 20 },
    output: [{ type: "function_call", name, arguments: JSON.stringify(args), call_id: "c1" }] }))
  .mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 2500, output_tokens: 60 },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({
      action: "answer", answer: finalText, sourceIds: ["tool-booking-change"], simulatedAction: "none" }) }] }] }));

async function seed(policy: "DEDUCT_WITH_MAKEUP" | "NOTIFY_MANAGER", cancelAllowed = true) {
  await prisma.$executeRawUnsafe(`TRUNCATE "Store" CASCADE`);
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
  await prisma.store.create({ data: { id: STORE, slug: STORE, name: "AI 店務驗收店", industryModule: "STEAMFOOT", plan: "GROWTH" } });
  await prisma.user.create({ data: { id: "owner-u", email: "owner@example.invalid", name: "店長", role: "OWNER" } });
  await prisma.staff.create({ data: { id: "staff-1", userId: "owner-u", storeId: STORE, displayName: "店長", isOwner: true } });
  for (const id of ["cust-a", "cust-b"])
    await prisma.user.create({ data: { id: `${id}-u`, email: `${id}@example.invalid`, name: id, role: "CUSTOMER" } });
  await prisma.customer.create({ data: { id: "cust-a", storeId: STORE, name: "王小明", phone: "0900000001", userId: "cust-a-u", lineUserId: "U-a", lineLinkStatus: "LINKED" } });
  await prisma.customer.create({ data: { id: "cust-b", storeId: STORE, name: "李小華", phone: "0900000002", userId: "cust-b-u" } });
  await prisma.servicePlan.create({ data: { id: "plan-10", storeId: STORE, name: "10堂", category: "PACKAGE", price: 5990, sessionCount: 10 } });
  await prisma.customerPlanWallet.create({ data: { id: "wallet-a", customerId: "cust-a", storeId: STORE, planId: "plan-10",
    purchasedPrice: 5990, totalSessions: 10, remainingSessions: 5, startDate: parseTaiwanDateToDbDate(toLocalDateStr()) } });
  const settings = { ...defaultAiButlerSettings(), enabled: true, lateCancelPolicy: policy,
    capabilities: { ...defaultAiButlerSettings().capabilities, cancel_booking: cancelAllowed, no_show_makeup: policy !== "NOTIFY_MANAGER" } };
  await prisma.storeAiButlerSetting.create({ data: { storeId: STORE, enabled: true, serviceHours: settings.serviceHours,
    capabilities: aiButlerCapabilitiesColumn(settings), knowledge: {} } });
}

// A booking `hours` from now (Taipei), rounded to the hour.
async function booking(id: string, hours: number, extra: Record<string, unknown> = {}) {
  const at = new Date(Date.now() + hours * 3_600_000 + 8 * 3_600_000);
  const date = at.toISOString().slice(0, 10), time = `${String(at.getUTCHours()).padStart(2, "0")}:00`;
  await prisma.booking.create({ data: { id, customerId: "cust-a", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(date), slotTime: time,
    revenueStaffId: "staff-1", customerPlanWalletId: "wallet-a", ...extra } });
}

const customer = { customerId: "cust-a", userId: "cust-a-u", name: "王小明" };
const turn = (session: { turn: number }, transport: typeof fetch, message: string) => runStoreAiTrial({
  storeId: STORE, actorUserId: "cust-a-u", message, recent: [], env, transport,
  customer: { customer, session, storeSlug: STORE, notify: notify as never } });
const result = (transport: ReturnType<typeof vi.fn>) => JSON.parse(
  JSON.parse(String(transport.mock.calls[1][1]?.body)).input.find((i: { type?: string }) => i.type === "function_call_output").output);

beforeAll(async () => { if (enabled) await prisma.$connect(); });
afterAll(async () => { if (enabled) await prisma.$disconnect(); });
beforeEach(() => { notices.length = 0; notify.mockClear(); });

it.skipIf(!enabled)("within the self-cancel window: preview, then cancel only after the customer confirms in a later message", async () => {
  await seed("NOTIFY_MANAGER");
  await booking("bk-early", 72);
  const session = { turn: 0 };
  const preview = toolTurn("report_cannot_attend", { bookingId: "bk-early", confirm: true }, "可以為您取消，不會扣堂，要幫您取消嗎？");
  await turn(session, preview, "我那天不能去了");
  expect(result(preview)).toMatchObject({ executed: false, needsCustomerConfirmation: true, action: "CANCEL" }); // confirm in the same turn is not enough
  expect((await prisma.booking.findUnique({ where: { id: "bk-early" } }))!.bookingStatus).toBe("PENDING");

  const confirm = toolTurn("report_cannot_attend", { bookingId: "bk-early", confirm: true }, "已為您取消預約，不扣堂。");
  const answer = await turn(session, confirm, "對，幫我取消");
  expect(result(confirm)).toMatchObject({ executed: true, action: "CANCEL" });
  expect(answer.outcome).toBe("ANSWER"); // "已為您取消" is allowed because the tool executed
  const row = await prisma.booking.findUnique({ where: { id: "bk-early" } });
  expect(row!.bookingStatus).toBe("CANCELLED");
  expect((await prisma.customerPlanWallet.findUnique({ where: { id: "wallet-a" } }))!.remainingSessions).toBe(5);
  expect(await prisma.auditLog.count({ where: { targetId: "bk-early", action: "AUTO_AI_CANCEL", source: "SYSTEM", actorUserId: "cust-a-u" } })).toBe(1);
  expect(notices).toMatchObject([{ type: "AI_BUTLER_BOOKING_CHANGE", needsManager: false }]);
});

it.skipIf(!enabled)("late cancellation with the deduct+makeup policy: deducts once, grants 7-day credits once, notifies the manager", async () => {
  await seed("DEDUCT_WITH_MAKEUP");
  await booking("bk-late", 3);
  const session = { turn: 0 };
  await turn(session, toolTurn("report_cannot_attend", { bookingId: "bk-late", confirm: false }, "會記為未到並扣堂，發 7 天補課券，確認嗎？"), "我今天臨時不能去");
  const confirm = toolTurn("report_cannot_attend", { bookingId: "bk-late", confirm: true }, "已為您處理：扣堂並發放 7 天補課券。");
  await turn(session, confirm, "確認");
  expect(result(confirm)).toMatchObject({ executed: true, action: "NO_SHOW_MAKEUP" });
  const row = await prisma.booking.findUnique({ where: { id: "bk-late" } });
  expect(row).toMatchObject({ bookingStatus: "NO_SHOW", noShowPolicy: "DEDUCTED", noShowMakeupGranted: true });
  expect((await prisma.customerPlanWallet.findUnique({ where: { id: "wallet-a" } }))!.remainingSessions).toBe(4);
  const credits = await prisma.makeupCredit.findMany({ where: { originalBookingId: "bk-late" } });
  expect(credits).toHaveLength(1);
  const days = (credits[0].expiredAt!.getTime() - Date.now()) / 86_400_000;
  expect(days).toBeGreaterThan(6.9); expect(days).toBeLessThan(7.1);
  expect(await prisma.transaction.count({ where: { bookingId: "bk-late", transactionType: "SESSION_DEDUCTION" } })).toBe(1);
  expect(await prisma.auditLog.count({ where: { targetId: "bk-late", action: "AUTO_AI_NO_SHOW" } })).toBe(1);
  expect(notices).toMatchObject([{ needsManager: false, eventKey: "ai-booking:bk-late:NO_SHOW_MAKEUP" }]);

  // A repeated message cannot deduct or grant again.
  const again = toolTurn("report_cannot_attend", { bookingId: "bk-late", confirm: true }, "這筆預約已處理完成。");
  await turn(session, again, "確認");
  expect(result(again)).toMatchObject({ executed: false, error: "ALREADY_PROCESSED" });
  expect((await prisma.customerPlanWallet.findUnique({ where: { id: "wallet-a" } }))!.remainingSessions).toBe(4);
  expect(await prisma.makeupCredit.count({ where: { originalBookingId: "bk-late" } })).toBe(1);
});

it.skipIf(!enabled)("a missed makeup booking never creates another makeup credit", async () => {
  await seed("DEDUCT_WITH_MAKEUP");
  await booking("bk-makeup", 2, { isMakeup: true, customerPlanWalletId: null });
  const session = { turn: 0 };
  await turn(session, toolTurn("report_cannot_attend", { bookingId: "bk-makeup", confirm: false }, "確認嗎？"), "今天不能去");
  const confirm = toolTurn("report_cannot_attend", { bookingId: "bk-makeup", confirm: true }, "已為您處理。");
  await turn(session, confirm, "確認");
  expect(result(confirm)).toMatchObject({ executed: true, makeupBooking: true, note: "補課預約未到不會再發放補課券" });
  expect(await prisma.makeupCredit.count({ where: { originalBookingId: "bk-makeup" } })).toBe(0);
});

it.skipIf(!enabled)("default policy (other stores): nothing changes, the manager is asked to decide", async () => {
  await seed("NOTIFY_MANAGER");
  await booking("bk-manager", 3);
  const session = { turn: 0 };
  await turn(session, toolTurn("report_cannot_attend", { bookingId: "bk-manager", confirm: false }, "會請店長協助處理，可以嗎？"), "今天不能去");
  const confirm = toolTurn("report_cannot_attend", { bookingId: "bk-manager", confirm: true }, "已通知店長，店長會協助處理。");
  const answer = await turn(session, confirm, "好");
  expect(result(confirm)).toMatchObject({ executed: false, action: "NOTIFY_MANAGER" });
  expect(answer.outcome).toBe("ANSWER"); // telling the customer the manager was notified is true, not a store-change claim
  expect((await prisma.booking.findUnique({ where: { id: "bk-manager" } }))!.bookingStatus).toBe("PENDING");
  expect((await prisma.customerPlanWallet.findUnique({ where: { id: "wallet-a" } }))!.remainingSessions).toBe(5);
  expect(notices).toMatchObject([{ needsManager: true, eventKey: "ai-booking:bk-manager:NOTIFY_MANAGER" }]);
});

it.skipIf(!enabled)("never touches another customer's booking", async () => {
  await seed("DEDUCT_WITH_MAKEUP");
  await prisma.booking.create({ data: { id: "bk-other", customerId: "cust-b", storeId: STORE,
    bookingDate: parseTaiwanDateToDbDate(addTaiwanDuration(toLocalDateStr(), 1, "DAY")), slotTime: "14:00" } });
  const session = { turn: 1, pending: { bookingId: "bk-other", action: "NO_SHOW_MAKEUP" as const, turn: 0, at: Date.now() } };
  const attempt = toolTurn("report_cannot_attend", { bookingId: "bk-other", confirm: true }, "無法處理。");
  await turn(session, attempt, "確認");
  expect(result(attempt)).toMatchObject({ executed: false, error: "BOOKING_NOT_FOUND" });
  expect((await prisma.booking.findUnique({ where: { id: "bk-other" } }))!.bookingStatus).toBe("PENDING");
});

it.skipIf(!enabled)("asks again when the booking changed between preview and confirmation (Codex P2)", async () => {
  await seed("NOTIFY_MANAGER");
  await booking("bk-moved", 72, { slotTime: "17:00" });
  const session = { turn: 0 };
  await turn(session, toolTurn("report_cannot_attend", { bookingId: "bk-moved", confirm: false }, "要幫您取消嗎？"), "那天不能去");
  // Staff reschedule it (still more than 12 hours away, so the action stays CANCEL).
  await prisma.booking.update({ where: { id: "bk-moved" }, data: { slotTime: "18:00" } });
  const confirm = toolTurn("report_cannot_attend", { bookingId: "bk-moved", confirm: true }, "預約時間有變動，請再確認一次。");
  await turn(session, confirm, "確認");
  expect(result(confirm)).toMatchObject({ executed: false, needsCustomerConfirmation: true, time: "18:00" });
  expect((await prisma.booking.findUnique({ where: { id: "bk-moved" } }))!.bookingStatus).toBe("PENDING");
});

it.skipIf(!enabled)("lists only wallets valid on the Taiwan business date (Codex P2)", async () => {
  await seed("NOTIFY_MANAGER");
  await prisma.customerPlanWallet.create({ data: { id: "wallet-expired", customerId: "cust-a", storeId: STORE, planId: "plan-10", purchasedPrice: 5990,
    totalSessions: 10, remainingSessions: 3, startDate: parseTaiwanDateToDbDate("2026-01-01"), expiryDate: parseTaiwanDateToDbDate("2026-02-01"), status: "ACTIVE" } });
  const lookup = toolTurn("get_my_entitlements", {}, "您目前有 10堂 方案剩 5 堂。");
  await turn({ turn: 0 }, lookup, "我還剩幾堂");
  expect(result(lookup).plans).toEqual([expect.objectContaining({ remainingSessions: 5, expiryDate: "無期限" })]);
});

it.skipIf(!enabled)("retries only the manager notification after completed store work (Codex P2)", async () => {
  await seed("DEDUCT_WITH_MAKEUP");
  await booking("bk-retry", 3);
  const session = { turn: 0 };
  await turn(session, toolTurn("report_cannot_attend", { bookingId: "bk-retry", confirm: false }, "確認嗎？"), "今天不能去");
  notify.mockImplementationOnce(async () => { throw new Error("LINE down"); }); // the completion notice fails
  await turn(session, toolTurn("report_cannot_attend", { bookingId: "bk-retry", confirm: true }, "已為您處理。"), "確認");
  expect((await prisma.customerPlanWallet.findUnique({ where: { id: "wallet-a" } }))!.remainingSessions).toBe(4);
  notify.mockClear(); notices.length = 0;
  const again = toolTurn("report_cannot_attend", { bookingId: "bk-retry", confirm: true }, "這筆已處理完成。");
  await turn(session, again, "有處理好嗎");
  expect(result(again)).toMatchObject({ executed: false, error: "ALREADY_PROCESSED" });
  expect(notices).toMatchObject([{ eventKey: "ai-booking:bk-retry:NO_SHOW_MAKEUP", needsManager: false }]);
  expect((await prisma.customerPlanWallet.findUnique({ where: { id: "wallet-a" } }))!.remainingSessions).toBe(4);
  expect(await prisma.makeupCredit.count({ where: { originalBookingId: "bk-retry" } })).toBe(1);
});
