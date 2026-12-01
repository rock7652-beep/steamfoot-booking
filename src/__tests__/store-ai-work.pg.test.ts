// Isolated acceptance on a disposable PostgreSQL with the full schema (prisma db push).
// Run: STORE_AI_WORK_PG_TESTS=1 DATABASE_URL=... npx vitest run src/__tests__/store-ai-work.pg.test.ts
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined }));

const enabled = process.env.STORE_AI_WORK_PG_TESTS === "1";
const { prisma } = await import("@/lib/db");
const { installDigitalManagerNoticeTable } = await import("./helpers/digital-manager-notice-test-table");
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
  await prisma.$executeRawUnsafe(`TRUNCATE "DigitalManagerNotice"`);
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

beforeAll(async () => { if (enabled) { await prisma.$connect(); await installDigitalManagerNoticeTable(prisma); } });
afterAll(async () => { if (enabled) await prisma.$disconnect(); });
beforeEach(() => { notices.length = 0; notify.mockClear(); });
const pendingRequests = () => prisma.$queryRawUnsafe<{ eventKey: string; targetId: string; handledAt: Date | null }[]>(
  `SELECT "eventKey","targetId","handledAt" FROM "DigitalManagerNotice" ORDER BY "createdAt"`);

it.skipIf(!enabled)("smart confirmation: a clear request for a free cancellation is completed directly", async () => {
  await seed("NOTIFY_MANAGER");
  await booking("bk-early", 72);
  const session = { turn: 0 };
  const lookup = toolTurn("report_cannot_attend", { bookingId: "bk-early", confirm: false }, "可以免費取消，不扣堂。");
  await turn(session, lookup, "那天可以取消嗎");
  expect(result(lookup)).toMatchObject({ executed: false, action: "CANCEL" }); // confirm=false only asks
  expect((await prisma.booking.findUnique({ where: { id: "bk-early" } }))!.bookingStatus).toBe("PENDING");

  const cancel = toolTurn("report_cannot_attend", { bookingId: "bk-early", confirm: true }, "已為您取消預約，不扣堂。");
  const answer = await turn({ turn: 0 }, cancel, "那天不能去，幫我取消");
  expect(result(cancel)).toMatchObject({ executed: true, action: "CANCEL" });
  expect(answer.outcome).toBe("ANSWER"); // "已為您取消" is allowed because the tool executed
  const row = await prisma.booking.findUnique({ where: { id: "bk-early" } });
  expect(row!.bookingStatus).toBe("CANCELLED");
  expect((await prisma.customerPlanWallet.findUnique({ where: { id: "wallet-a" } }))!.remainingSessions).toBe(5);
  expect(await prisma.auditLog.count({ where: { targetId: "bk-early", action: "AUTO_AI_CANCEL", source: "SYSTEM", actorUserId: "cust-a-u" } })).toBe(1);
  expect(notices).toEqual([]); // completed work: the reminder center and audit record it, no extra push
});

it.skipIf(!enabled)("late cancellation with the deduct+makeup policy: deducts once, grants 7-day credits once, no extra push", async () => {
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
  expect(notices).toEqual([]);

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
  // Same channel as any request for a person: a pending item in the back-office reminder center.
  expect(await pendingRequests()).toMatchObject([{ eventKey: "ai-booking:bk-manager:NOTIFY_MANAGER", targetId: "bk-manager", handledAt: null }]);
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
  await seed("DEDUCT_WITH_MAKEUP");
  await booking("bk-moved", 4);
  const session = { turn: 0 };
  await turn(session, toolTurn("report_cannot_attend", { bookingId: "bk-moved", confirm: true }, "會扣堂並發補課券，確認嗎？"), "今天不能去");
  // Staff move it (still within 12 hours, so the action stays NO_SHOW_MAKEUP).
  const moved = (await prisma.booking.findUnique({ where: { id: "bk-moved" } }))!;
  await prisma.booking.update({ where: { id: "bk-moved" }, data: { people: moved.people + 1 } });
  const confirm = toolTurn("report_cannot_attend", { bookingId: "bk-moved", confirm: true }, "預約有變動，請再確認一次。");
  await turn(session, confirm, "確認");
  expect(result(confirm)).toMatchObject({ executed: false, needsCustomerConfirmation: true, action: "NO_SHOW_MAKEUP" });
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

it.skipIf(!enabled)("completed store work is never repeated and is not pushed again", async () => {
  await seed("DEDUCT_WITH_MAKEUP");
  await booking("bk-retry", 3);
  const session = { turn: 0 };
  await turn(session, toolTurn("report_cannot_attend", { bookingId: "bk-retry", confirm: false }, "確認嗎？"), "今天不能去");
  await turn(session, toolTurn("report_cannot_attend", { bookingId: "bk-retry", confirm: true }, "已為您處理。"), "確認");
  expect((await prisma.customerPlanWallet.findUnique({ where: { id: "wallet-a" } }))!.remainingSessions).toBe(4);
  const again = toolTurn("report_cannot_attend", { bookingId: "bk-retry", confirm: true }, "這筆已處理完成。");
  await turn(session, again, "有處理好嗎");
  expect(result(again)).toMatchObject({ executed: false, error: "ALREADY_PROCESSED" });
  expect(notices).toEqual([]);
  expect((await prisma.customerPlanWallet.findUnique({ where: { id: "wallet-a" } }))!.remainingSessions).toBe(4);
  expect(await prisma.makeupCredit.count({ where: { originalBookingId: "bk-retry" } })).toBe(1);
});

it.skipIf(!enabled)("a request to the manager closes when the customer then changes that booking", async () => {
  await seed("DEDUCT_WITH_MAKEUP");
  await booking("bk-ask", 30, { people: 2 });
  const ask = toolTurns([["request_booking_change", { bookingId: "bk-ask", request: "想把其中一位換成朋友" }]], "已通知門市。", "tool-store-request");
  await turn({ turn: 0 }, ask, "想換人");
  expect(await pendingRequests()).toMatchObject([{ targetId: "bk-ask", handledAt: null }]);
  const cancel = toolTurn("report_cannot_attend", { bookingId: "bk-ask", confirm: true }, "已為您取消。");
  await turn({ turn: 0 }, cancel, "算了，整筆取消");
  expect(result(cancel)).toMatchObject({ executed: true, action: "CANCEL" });
  expect((await pendingRequests())[0].handledAt).not.toBeNull();
  expect(notices).toHaveLength(1); // the request only; the cancellation itself is not pushed
});

// Scripted model that calls several tools in sequence within one message, then answers.
const toolTurns = (calls: [string, Record<string, unknown>][], finalText: string, sourceId = "tool-booking-change") => {
  const transport = vi.fn<typeof fetch>();
  calls.forEach(([name, args], i) => transport.mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 20 },
    output: [{ type: "function_call", name, arguments: JSON.stringify(args), call_id: `c${i}` }] })));
  transport.mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 2500, output_tokens: 60 },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({
      action: "answer", answer: finalText, sourceIds: [sourceId], simulatedAction: "none" }) }] }] }));
  return transport;
};
const outputs = (transport: ReturnType<typeof vi.fn>) => {
  const last = JSON.parse(String(transport.mock.calls.at(-1)![1]?.body));
  return last.input.filter((i: { type?: string }) => i.type === "function_call_output").map((i: { output: string }) => JSON.parse(i.output));
};

it.skipIf(!enabled)("production case: the customer confirms and the model previews again before cancelling in the same message", async () => {
  await seed("DEDUCT_WITH_MAKEUP");
  await booking("bk-prod", 25, { people: 2 });
  const session = { turn: 0 };
  await turn(session, toolTurn("report_cannot_attend", { bookingId: "bk-prod", confirm: false }, "符合免費取消期限，要幫您取消兩位的預約嗎？"), "明天不能去了");
  // "好的，取消": the model re-checks (confirm=false) and then confirms, all in this message.
  const confirm = toolTurns([["report_cannot_attend", { bookingId: "bk-prod", confirm: false }], ["report_cannot_attend", { bookingId: "bk-prod", confirm: true }]],
    "已為您取消預約，不扣堂。");
  const answer = await turn(session, confirm, "好的，取消");
  expect(outputs(confirm).at(-1)).toMatchObject({ executed: true, action: "CANCEL" });
  expect(answer.outcome).toBe("ANSWER");
  expect((await prisma.booking.findUnique({ where: { id: "bk-prod" } }))!.bookingStatus).toBe("CANCELLED");
  expect(await prisma.auditLog.count({ where: { targetId: "bk-prod", action: "AUTO_AI_CANCEL" } })).toBe(1);
  expect(notices).toEqual([]);
});

it.skipIf(!enabled)("deductions still need the customer's confirmation: a preview and a confirmation in the first message never execute", async () => {
  await seed("DEDUCT_WITH_MAKEUP");
  await booking("bk-first", 4);
  const attempt = toolTurns([["report_cannot_attend", { bookingId: "bk-first", confirm: false }], ["report_cannot_attend", { bookingId: "bk-first", confirm: true }]],
    "要幫您取消嗎？");
  await turn({ turn: 0 }, attempt, "明天不能去，幫我取消");
  expect(outputs(attempt).at(-1)).toMatchObject({ executed: false, needsCustomerConfirmation: true });
  expect((await prisma.booking.findUnique({ where: { id: "bk-first" } }))!.bookingStatus).toBe("PENDING");
});

it.skipIf(!enabled)("changes customers cannot make themselves go to the manager once; the booking stays as it is", async () => {
  await seed("DEDUCT_WITH_MAKEUP");
  await booking("bk-split", 30, { people: 2 });
  const ask = toolTurns([["request_booking_change", { bookingId: "bk-split", request: "一位維持原時段，另一位改到 19:30" }]], "已通知門市，確認後會回覆您。", "tool-store-request");
  const answer = await turn({ turn: 0 }, ask, "一位維持，一位改七點半");
  expect(outputs(ask)[0]).toMatchObject({ bookingChanged: false, managerNotified: true });
  expect(answer.outcome).toBe("ANSWER"); // backed by the notice that was actually sent
  expect(notices).toMatchObject([{ needsManager: true }]);
  expect(notices[0].eventKey).toMatch(/^ai-request:bk-split:/);
  expect(await prisma.booking.findUnique({ where: { id: "bk-split" } })).toMatchObject({ people: 2, bookingStatus: "PENDING" });
});

it.skipIf(!enabled)("late arrival: notifies the store for today's booking only, when the store allows it", async () => {
  await seed("DEDUCT_WITH_MAKEUP");
  const today = toLocalDateStr();
  await prisma.booking.create({ data: { id: "bk-today", customerId: "cust-a", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(today), slotTime: "23:00", revenueStaffId: "staff-1" } });
  const off = toolTurns([], "會請門市協助。", "store");
  await turn({ turn: 0 }, off, "我會晚到");
  expect(JSON.parse(String(off.mock.calls[0][1]?.body)).tools.map((t: { name: string }) => t.name)).not.toContain("report_late_arrival");

  const row = await prisma.storeAiButlerSetting.findUnique({ where: { storeId: STORE } });
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { capabilities: { ...(row!.capabilities as object), late_arrival: true } } });
  const late = toolTurns([["report_late_arrival", { bookingId: "bk-today", minutesLate: 15 }]], "已通知門市您約晚到 15 分鐘。", "tool-store-request");
  await turn({ turn: 0 }, late, "我會晚 15 分鐘");
  expect(outputs(late)[0]).toMatchObject({ bookingChanged: false, managerNotified: true });
  expect(notices).toMatchObject([{ eventKey: "ai-late:bk-today:15", needsManager: true }]);
  expect((await prisma.booking.findUnique({ where: { id: "bk-today" } }))!.bookingStatus).toBe("PENDING");
});

it.skipIf(!enabled)("prices are given only when the store allows service and price lookups", async () => {
  await seed("NOTIFY_MANAGER");
  const row = await prisma.storeAiButlerSetting.findUnique({ where: { storeId: STORE } });
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { capabilities: { ...(row!.capabilities as object), services: false } } });
  const transport = toolTurns([], "價格請洽門市。", "store");
  await turn({ turn: 0 }, transport, "多少錢");
  expect(String(transport.mock.calls[0][1]?.body)).not.toContain("服務方案與價格");
});

it.skipIf(!enabled)("own bookings show whether the customer can still reschedule by themselves", async () => {
  await seed("NOTIFY_MANAGER");
  await booking("bk-used", 30, { customerRescheduleCount: 1 });
  await booking("bk-fresh", 54);
  const lookup = toolTurn("get_my_bookings", {}, "您有兩筆預約。");
  await turn({ turn: 0 }, lookup, "我的預約");
  const rows = result(lookup).bookings as { bookingId: string; customerRescheduleAvailable: boolean }[];
  expect(Object.fromEntries(rows.map((b) => [b.bookingId, b.customerRescheduleAvailable]))).toEqual({ "bk-used": false, "bk-fresh": true });
});

it.skipIf(!enabled)("late arrival without a booking id uses the customer's single booking today; several ask which", async () => {
  await seed("DEDUCT_WITH_MAKEUP");
  const row = await prisma.storeAiButlerSetting.findUnique({ where: { storeId: STORE } });
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { capabilities: { ...(row!.capabilities as object), late_arrival: true } } });
  const today = toLocalDateStr();
  await prisma.booking.create({ data: { id: "bk-only", customerId: "cust-a", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(today), slotTime: "23:00", revenueStaffId: "staff-1" } });
  const late = toolTurns([["report_late_arrival", { bookingId: "", minutesLate: 10 }]], "已通知門市您會晚到 10 分鐘。", "tool-store-request");
  await turn({ turn: 0 }, late, "今天會晚到10分鐘");
  expect(outputs(late)[0]).toMatchObject({ managerNotified: true, bookingChanged: false });
  expect(notices.at(-1)).toMatchObject({ eventKey: "ai-late:bk-only:10" });
  await prisma.booking.create({ data: { id: "bk-two", customerId: "cust-a", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(today), slotTime: "22:00", revenueStaffId: "staff-1" } });
  const which = toolTurns([["report_late_arrival", { bookingId: "guess", minutesLate: 10 }]], "請問是哪一筆預約？", "tool-store-request");
  await turn({ turn: 0 }, which, "今天會晚到10分鐘");
  expect(outputs(which)[0]).toMatchObject({ managerNotified: false, error: "SEVERAL_BOOKINGS_TODAY" });
});
