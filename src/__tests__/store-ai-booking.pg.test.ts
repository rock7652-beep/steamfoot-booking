// Isolated acceptance on a disposable PostgreSQL with the full schema (prisma db push):
// the store AI creates and reschedules bookings through the existing customer actions.
// Run: STORE_AI_WORK_PG_TESTS=1 DATABASE_URL=... npx vitest run src/__tests__/store-ai-booking.pg.test.ts
import { offeredToolNames, scriptedToolOutputs, scriptedToolTurns } from "./helpers/store-ai-scripted-model";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { aiCallableTools } from "./helpers/ai-request";
import { describeRealModel, realConversation, realModelEnv, realModelRuns, realModelTransport, type RealTurn } from "./helpers/store-ai-real-model";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
// LINE runs in a Route Handler, where updateTag() is not allowed (Server Actions only).
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined,
  updateTag: () => { throw Error("updateTag can only be called from within a Server Action"); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));

const enabled = process.env.STORE_AI_WORK_PG_TESTS === "1";
const { prisma } = await import("@/lib/db");
const { installDigitalManagerNoticeTable } = await import("./helpers/digital-manager-notice-test-table");
const { runStoreAiTrial } = await import("@/server/services/store-ai-trial");
const { getCurrentUser } = await import("@/lib/session");
const { defaultAiButlerSettings, aiButlerCapabilitiesColumn } = await import("@/lib/ai-butler-settings");
const { addTaiwanDuration, toLocalDateStr, parseTaiwanDateToDbDate, parseTaipeiDateTime } = await import("@/lib/date-utils");

const STORE = "ai-booking-store";
const env = { BRAND_AI_ENABLED: "1", OPENAI_API_KEY: "synthetic" };
const DAY = addTaiwanDuration(toLocalDateStr(), 3, "DAY");
const LATER = addTaiwanDuration(toLocalDateStr(), 4, "DAY");

const toolTurn = (name: string, args: Record<string, unknown>, finalText: string) => scriptedToolTurns([[name, args]],
  Response.json({ status: "completed", usage: { input_tokens: 2500, output_tokens: 60 },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({
      action: "answer", answer: finalText, sourceIds: ["tool-booking-change"], simulatedAction: "none" }) }] }] }));
const toolResult = (transport: ReturnType<typeof vi.fn>) => scriptedToolOutputs(transport).at(-1);
const offeredTools = offeredToolNames;

async function seed(caps: Record<string, boolean> = { create_booking: true, reschedule_booking: true, cancel_booking: true }) {
  await prisma.$executeRawUnsafe(`TRUNCATE "Store" CASCADE`);
  await prisma.$executeRawUnsafe(`TRUNCATE "DigitalManagerNotice"`);
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
  await prisma.store.create({ data: { id: STORE, slug: STORE, name: "AI 預約驗收店", industryModule: "STEAMFOOT", plan: "GROWTH" } });
  await prisma.user.create({ data: { id: "owner-u", email: "owner@example.invalid", name: "店長", role: "OWNER" } });
  await prisma.staff.create({ data: { id: "staff-1", userId: "owner-u", storeId: STORE, displayName: "店長", isOwner: true } });
  await prisma.user.create({ data: { id: "cust-a-u", email: "cust-a@example.invalid", name: "王小明", role: "CUSTOMER" } });
  await prisma.customer.create({ data: { id: "cust-a", storeId: STORE, name: "王小明", phone: "0912345678", userId: "cust-a-u", lineUserId: "U-a", lineLinkStatus: "LINKED" } });
  await prisma.servicePlan.create({ data: { id: "plan-10", storeId: STORE, name: "10堂", category: "PACKAGE", price: 5990, sessionCount: 10 } });
  await prisma.customerPlanWallet.create({ data: { id: "wallet-a", customerId: "cust-a", storeId: STORE, planId: "plan-10",
    purchasedPrice: 5990, totalSessions: 5, remainingSessions: 5, startDate: parseTaiwanDateToDbDate(toLocalDateStr()) } });
  await prisma.walletSession.createMany({ data: [1, 2, 3, 4, 5].map((sessionNo) => ({ walletId: "wallet-a", sessionNo })) });
  for (let day = 0; day < 7; day++)
    await prisma.businessHours.create({ data: { storeId: STORE, dayOfWeek: day, isOpen: true, openTime: "10:00", closeTime: "20:00", slotInterval: 60, defaultCapacity: 4 } });
  const settings = { ...defaultAiButlerSettings(), enabled: true, capabilities: { ...defaultAiButlerSettings().capabilities, ...caps } };
  await prisma.storeAiButlerSetting.create({ data: { storeId: STORE, enabled: true, serviceHours: settings.serviceHours,
    capabilities: aiButlerCapabilitiesColumn(settings), knowledge: {} } });
}

const customer = { customerId: "cust-a", userId: "cust-a-u", name: "王小明" };
const turn = (session: { turn: number }, transport: typeof fetch, message: string) => runStoreAiTrial({
  storeId: STORE, actorUserId: "cust-a-u", message, recent: [], env, transport, channel: "LINE",
  customer: { customer, session, storeSlug: STORE } });

beforeAll(async () => { if (enabled) { await prisma.$connect(); await installDigitalManagerNoticeTable(prisma); } });
afterAll(async () => { if (enabled) await prisma.$disconnect(); });
beforeEach(() => { vi.clearAllMocks(); });

it.skipIf(!enabled)("smart confirmation: a clear two-person request is booked directly, and a repeat never books twice", async () => {
  await seed();
  const session = { turn: 0 };
  const book = toolTurn("book_appointment", { date: DAY, time: "15:00", people: 2, confirm: true }, "已為您預約兩位，到時見！");
  const answer = await turn(session, book, `${DAY} 下午三點兩位，幫我預約`);
  // Booking changes need a booking id: they are offered only after the booking lookup ran (AI Core Framework §3).
  expect(offeredTools(book)).toContain("book_appointment");
  expect(offeredTools(book)).not.toContain("reschedule_booking");
  expect(toolResult(book)).toMatchObject({ executed: true, people: 2, planSessionsUsed: 2 });
  expect(answer.outcome).toBe("ANSWER"); // the done claim is backed by the executed tool
  const rows = await prisma.booking.findMany();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ customerId: "cust-a", storeId: STORE, people: 2, slotTime: "15:00", bookingStatus: "PENDING", bookingType: "PACKAGE_SESSION" });
  expect(rows[0].bookingDate.toISOString().slice(0, 10)).toBe(DAY);
  // Plan sessions are reserved for the booking by the existing wallet logic.
  expect(await prisma.walletSession.count({ where: { walletId: "wallet-a", status: "RESERVED", bookingId: rows[0].id } })).toBe(2);
  // Existing audit trail: the verified customer's own login is the actor.
  expect(await prisma.auditLog.findFirst({ where: { targetId: rows[0].id, action: "CREATE" } })).toMatchObject({ actorUserId: "cust-a-u" });

  const again = toolTurn("book_appointment", { date: DAY, time: "15:00", people: 2, confirm: true }, "這個時段您已有預約。");
  await turn(session, again, "好");
  expect(toolResult(again)).toMatchObject({ executed: false, error: "ALREADY_BOOKED" });
  expect(await prisma.booking.count()).toBe(1);
});

it.skipIf(!enabled)("applies the store's existing rules: entitlement and capacity are checked before asking to confirm", async () => {
  await seed();
  const session = { turn: 0 };
  const tooMany = toolTurn("book_appointment", { date: DAY, time: "15:00", people: 4, confirm: false }, "目前剩餘堂數不足四位。");
  await prisma.customerPlanWallet.update({ where: { id: "wallet-a" }, data: { remainingSessions: 3 } });
  await turn(session, tooMany, "四位");
  expect(toolResult(tooMany)).toMatchObject({ executed: false, error: "INSUFFICIENT_ENTITLEMENT" });
  const closed = toolTurn("book_appointment", { date: DAY, time: "22:00", people: 1, confirm: false }, "那個時間沒有開放。");
  await turn(session, closed, "晚上十點");
  expect(toolResult(closed)).toMatchObject({ executed: false, error: "SLOT_NOT_AVAILABLE" });
  expect(toolResult(closed).otherSlots).toContain("15:00");
  expect(await prisma.booking.count()).toBe(0);
});

it.skipIf(!enabled)("reschedules the customer's own booking directly with the existing reschedule rules", async () => {
  await seed();
  await prisma.booking.create({ data: { id: "bk-1", customerId: "cust-a", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(DAY),
    slotTime: "15:00", revenueStaffId: "staff-1", bookingType: "PACKAGE_SESSION", customerPlanWalletId: "wallet-a" } });
  const move = toolTurn("reschedule_booking", { bookingId: "bk-1", date: LATER, time: "11:00", request: "MOVE", confirm: true }, "已為您改期。");
  const response = await turn({ turn: 0 }, move, "改到隔天早上十一點");
  expect(toolResult(move)).toMatchObject({ executed: true });
  expect((await prisma.storeAiTrialLog.findUniqueOrThrow({where:{id:response.logId}})).diagnostics)
    .toMatchObject({tools:[{name:"get_my_bookings"},{name:"reschedule_booking",confirm:true,effect:"executed"}]});
  const row = await prisma.booking.findUnique({ where: { id: "bk-1" } });
  expect(row!.bookingDate.toISOString().slice(0, 10)).toBe(LATER);
  expect(row).toMatchObject({ slotTime: "11:00", customerRescheduleCount: 1 });
  const again = toolTurn("reschedule_booking", { bookingId: "bk-1", date: LATER, time: "11:00", request: "MOVE", confirm: true }, "已經是這個時段。");
  await turn({ turn: 0 }, again, "改到隔天早上十一點");
  expect(toolResult(again)).toMatchObject({ executed: false, error: "NO_CHANGE" });
});

it.skipIf(!enabled)("offers booking changes only after the booking lookup ran in the same turn (AI Core Framework §3)", async () => {
  await seed();
  await prisma.booking.create({ data: { id: "bk-1", customerId: "cust-a", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(DAY),
    slotTime: "15:00", revenueStaffId: "staff-1", bookingType: "PACKAGE_SESSION", customerPlanWalletId: "wallet-a" } });
  // Offered = callable now (allowed_tools); every tool stays described so the request prefix (prompt cache) is unchanged.
  const offeredIn = (transport: ReturnType<typeof vi.fn>, i: number) => aiCallableTools(String(transport.mock.calls[i][1]?.body));
  const describedIn = (transport: ReturnType<typeof vi.fn>, i: number) =>
    JSON.parse(String(transport.mock.calls[i][1]?.body)).tools.map((t: { name: string }) => t.name);
  const move = toolTurn("reschedule_booking", { bookingId: "bk-1", date: LATER, time: "11:00", request: "MOVE", confirm: true }, "已為您改期。");
  await turn({ turn: 0 }, move, "改到隔天早上十一點");
  expect(describedIn(move, 0)).toEqual(describedIn(move, 1));
  expect(offeredIn(move, 0)).toContain("get_my_bookings");
  expect(offeredIn(move, 0)).not.toContain("reschedule_booking");
  expect(offeredIn(move, 1)).toContain("reschedule_booking"); // after the lookup
  expect(toolResult(move)).toMatchObject({ executed: true });

  // A model that calls a change tool it was not offered gets nothing done.
  const direct = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 20 },
      output: [{ type: "function_call", name: "reschedule_booking", arguments: JSON.stringify({ bookingId: "bk-1", date: DAY, time: "15:00", request: "MOVE", confirm: true }), call_id: "c1" }] }))
    .mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 2500, output_tokens: 60 },
      output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ action: "answer", answer: "請問要改到哪一天？", sourceIds: [], simulatedAction: "none" }) }] }] }));
  await turn({ turn: 0 }, direct, "改回原本三點");
  expect(toolResult(direct)).toEqual({ error: "TOOL_FAILED" });
  expect((await prisma.booking.findUnique({ where: { id: "bk-1" } }))!.slotTime).toBe("11:00");

  // Without the booking lookup permission there is no prerequisite: the change tools are offered as before.
  await seed({ create_booking: true, reschedule_booking: true, cancel_booking: true, own_bookings: false });
  const noLookup = toolTurn("book_appointment", { date: DAY, time: "15:00", people: 1, confirm: true }, "已為您預約。");
  await turn({ turn: 0 }, noLookup, `${DAY} 下午三點預約`);
  expect(offeredIn(noLookup, 0)).not.toContain("get_my_bookings");
  expect(offeredIn(noLookup, 0)).toContain("reschedule_booking");
});

it.skipIf(!enabled)("offers no booking tools without the store's permission, and the customer scope ends with the work", async () => {
  await seed({ create_booking: false, reschedule_booking: false });
  const transport = vi.fn<typeof fetch>(async () => Response.json({ status: "completed", usage: { input_tokens: 10, output_tokens: 5 },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({
      action: "answer", answer: "預約需要由門市人員協助，請直接聯繫門市。", sourceIds: [], simulatedAction: "create_booking" }) }] }] }));
  await turn({ turn: 0 }, transport, "幫我預約");
  expect(offeredTools(transport)).not.toContain("book_appointment");
  expect(offeredTools(transport)).not.toContain("reschedule_booking");
  // Outside the tool call there is no customer identity.
  expect(await getCurrentUser()).toBeNull();
});

it.skipIf(!enabled)("keeps the confirmation key after an uncertain failure, so the retry replays instead of booking again (Codex P1)", async () => {
  await seed();
  const session = { turn: 0 };
  await turn(session, toolTurn("book_appointment", { date: DAY, time: "15:00", people: 1, confirm: false }, "確認幫您預約嗎？"), "下午三點一位");
  // The booking commits, then the post-commit lookup fails: the outcome is uncertain to the customer.
  const original = prisma.booking.findFirst.bind(prisma.booking);
  const spy = vi.spyOn(prisma.booking, "findFirst").mockImplementation(((args: { select?: Record<string, unknown> }) =>
    args?.select && "makeupCreditId" in args.select ? Promise.reject(Error("lookup failed")) : original(args as never)) as never);
  const first = toolTurn("book_appointment", { date: DAY, time: "15:00", people: 1, confirm: true }, "系統暫時忙碌，請稍後再說一次。");
  await turn(session, first, "好");
  spy.mockRestore();
  expect(toolResult(first)).toMatchObject({ executed: false, error: "service_unavailable" });
  expect(await prisma.booking.count()).toBe(1);
  // The booking did commit: the reason given to the model says unconfirmed, never 「無法建立」 (bench5 real-model case).
  expect(toolResult(first).reason).toMatch(/無法確認這筆預約是否已建立/);
  expect(toolResult(first).reason).not.toMatch(/無法建立預約|尚未/);

  const retry = toolTurn("book_appointment", { date: DAY, time: "15:00", people: 1, confirm: true }, "已為您預約。");
  await turn(session, retry, "好");
  expect(toolResult(retry)).toMatchObject({ executed: true });
  expect(await prisma.booking.count()).toBe(1);
  expect(await prisma.walletSession.count({ where: { status: "RESERVED" } })).toBe(1);
});

it.skipIf(!enabled)("a confirmation still counts when the model previews again in the same message", async () => {
  await seed();
  const session = { turn: 0 };
  await turn(session, toolTurn("book_appointment", { date: DAY, time: "15:00", people: 2, confirm: false }, "確認幫您預約兩位嗎？"), "下午三點兩位");
  const transport = vi.fn<typeof fetch>();
  for (const [i, confirm] of [false, true].entries())
    transport.mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 10, output_tokens: 5 },
      output: [{ type: "function_call", name: "book_appointment", arguments: JSON.stringify({ date: DAY, time: "15:00", people: 2, confirm }), call_id: `c${i}` }] }));
  transport.mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 10, output_tokens: 5 },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({
      action: "answer", answer: "已為您預約兩位。", sourceIds: ["tool-booking-change"], simulatedAction: "none" }) }] }] }));
  await turn(session, transport, "好的，預約");
  expect(await prisma.booking.count()).toBe(1);
});

// Several tool calls in one message (a composite request), then the answer.
const multiTurn = (calls: [string, Record<string, unknown>][], finalText: string) => scriptedToolTurns(calls,
  Response.json({ status: "completed", usage: { input_tokens: 10, output_tokens: 5 },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({
      action: "answer", answer: finalText, sourceIds: ["tool-booking-change"], simulatedAction: "none" }) }] }] }));
const allOutputs = scriptedToolOutputs;
const notices: { eventKey: string; needsManager: boolean; outcome: string }[] = [];
const notify = vi.fn(async (event: { eventKey: string; needsManager: boolean; outcome: string }) => { notices.push(event); return { status: "sent" as const, sentCount: 1, failedCount: 0 }; });
const turnN = (session: { turn: number }, transport: typeof fetch, message: string) => runStoreAiTrial({
  storeId: STORE, actorUserId: "cust-a-u", message, recent: [], env, transport, channel: "LINE",
  customer: { customer, session, storeSlug: STORE, notify: notify as never } });
const reserve = async (id: string, people: number, extra: Record<string, unknown> = {}, date = DAY, slotTime = "15:00") => {
  await prisma.booking.create({ data: { id, customerId: "cust-a", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(date), slotTime, people,
    revenueStaffId: "staff-1", bookingType: "PACKAGE_SESSION", customerPlanWalletId: "wallet-a", ...extra } });
  const free = await prisma.walletSession.findMany({ where: { walletId: "wallet-a", status: "AVAILABLE" }, orderBy: { sessionNo: "asc" }, take: people });
  for (const s of free) await prisma.walletSession.update({ where: { id: s.id }, data: { status: "RESERVED", bookingId: id, reservedAt: new Date() } });
};

it.skipIf(!enabled)("one person stays, the other moves to another time: one atomic step", async () => {
  await seed(); notices.length = 0;
  await reserve("bk-two", 2);
  const work = multiTurn([["move_some_people", { bookingId: "bk-two", people: 1, date: DAY, time: "16:00", request: "MOVE", confirm: true }]],
    "已為您調整：一位維持 15:00，另一位改到 16:00。");
  const answer = await turnN({ turn: 0 }, work, "一位維持三點，另一位改到四點");
  const [moved] = allOutputs(work);
  expect(moved).toMatchObject({ executed: true, moving: 1, staying: 1 });
  expect(answer.outcome).toBe("ANSWER");
  expect(await prisma.booking.findUnique({ where: { id: "bk-two" } })).toMatchObject({ people: 1, slotTime: "15:00", bookingStatus: "PENDING" });
  const other = await prisma.booking.findUnique({ where: { id: moved.newBookingId } });
  expect(other).toMatchObject({ people: 1, slotTime: "16:00", bookingType: "PACKAGE_SESSION", customerId: "cust-a", bookingStatus: "PENDING" });
  // The moved person's own reserved session moved with them: nothing lost or doubled.
  expect(await prisma.walletSession.count({ where: { bookingId: "bk-two", status: "RESERVED" } })).toBe(1);
  expect(await prisma.walletSession.count({ where: { bookingId: other!.id, status: "RESERVED" } })).toBe(1);
  expect(await prisma.walletSession.count({ where: { walletId: "wallet-a", status: "RESERVED" } })).toBe(2);
  expect(await prisma.auditLog.count({ where: { targetId: "bk-two", action: "AUTO_AI_PEOPLE", actorUserId: "cust-a-u" } })).toBe(1);
  expect(await prisma.auditLog.count({ where: { targetId: other!.id, action: "CREATE", actorUserId: "cust-a-u" } })).toBe(1);
  expect(notices).toEqual([]); // recorded by the reminder center and audit, no extra push
  // The moved people used their self-service reschedule (Codex P2).
  expect(other).toMatchObject({ customerRescheduleCount: 1, originalSlotTime: "15:00" });

  // The same request again replays the result: nobody else moves (Codex P1).
  const again = multiTurn([["move_some_people", { bookingId: "bk-two", people: 1, date: DAY, time: "16:00", request: "MOVE", confirm: true }]], "已完成。");
  await turnN({ turn: 0 }, again, "一位改到四點");
  expect(allOutputs(again)[0]).toMatchObject({ executed: true, alreadyDone: true, newBookingId: moved.newBookingId });
  expect(await prisma.booking.findUnique({ where: { id: "bk-two" } })).toMatchObject({ people: 1 });
  expect(await prisma.booking.count()).toBe(2);
  expect(await prisma.walletSession.count({ where: { walletId: "wallet-a", status: "RESERVED" } })).toBe(2);
});

it.skipIf(!enabled)("an already rescheduled booking cannot be split by the customer (Codex P2)", async () => {
  await seed();
  await reserve("bk-moved-once", 2, { customerRescheduleCount: 1 });
  const work = multiTurn([["move_some_people", { bookingId: "bk-moved-once", people: 1, date: DAY, time: "16:00", request: "MOVE", confirm: true }]], "需由門市協助。");
  await turnN({ turn: 0 }, work, "一位改到四點");
  expect(allOutputs(work)[0]).toMatchObject({ executed: false, reason: "這筆預約已改期過，需由門市協助調整", note: "原預約維持不變" });
  expect(await prisma.booking.findUnique({ where: { id: "bk-moved-once" } })).toMatchObject({ people: 2 });
  expect(await prisma.booking.count()).toBe(1);
});

it.skipIf(!enabled)("a partial move that cannot fully succeed leaves the original booking exactly as it was", async () => {
  await seed();
  await reserve("bk-two", 2);
  const snapshot = async () => ({
    booking: await prisma.booking.findUnique({ where: { id: "bk-two" }, select: { people: true, slotTime: true, bookingStatus: true } }),
    reserved: await prisma.walletSession.count({ where: { bookingId: "bk-two", status: "RESERVED" } }),
    bookings: await prisma.booking.count({ where: { customerId: "cust-a" } }), walletReserved: await prisma.walletSession.count({ where: { status: "RESERVED" } }),
  });
  const before = await snapshot();
  const { executeSteamSplitMove } = await import("@/server/services/steam-booking-status");
  const original = (await prisma.booking.findUnique({ where: { id: "bk-two" } }))!;
  const move = (time = "16:00", date = DAY) => executeSteamSplitMove("bk-two", { people: 1, date, slotTime: time }, original, { actorUserId: "cust-a-u" });

  // 1. The new slot fills up between the preview and the move.
  await prisma.customer.create({ data: { id: "cust-other", storeId: STORE, name: "其他顧客", phone: "0912000000" } });
  await prisma.booking.create({ data: { id: "bk-full", customerId: "cust-other", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(DAY), slotTime: "16:00", people: 4, revenueStaffId: "staff-1" } });
  await expect(move()).rejects.toThrow("新時段名額不足");
  const full = multiTurn([["move_some_people", { bookingId: "bk-two", people: 1, date: DAY, time: "16:00", request: "MOVE", confirm: true }]], "四點已滿，原預約維持不變。");
  await turn({ turn: 0 }, full, "一位改到四點");
  expect(toolResult(full)).toMatchObject({ executed: false, error: "SLOT_NOT_AVAILABLE", note: "原預約維持不變" });
  await prisma.booking.delete({ where: { id: "bk-full" } });

  // 2. The plan does not cover the new date.
  await prisma.customerPlanWallet.update({ where: { id: "wallet-a" }, data: { expiryDate: parseTaiwanDateToDbDate(DAY) } });
  await expect(move("11:00", LATER)).rejects.toThrow("方案在新日期已過期");
  await prisma.customerPlanWallet.update({ where: { id: "wallet-a" }, data: { expiryDate: null } });

  // 3. A later step fails after the new booking and session move were written: everything rolls back.
  await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION test_fail_audit() RETURNS trigger AS $$ BEGIN
    IF NEW."targetType" = 'Booking' AND NEW.action = 'CREATE' THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER test_fail_audit BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION test_fail_audit()`);
  try { await expect(move()).rejects.toThrow(); }
  finally { await prisma.$executeRawUnsafe(`DROP TRIGGER test_fail_audit ON "AuditLog"`); }

  expect(await snapshot()).toEqual(before);
});

it.skipIf(!enabled)("adding a companion reserves a plan session within the slot's capacity", async () => {
  await seed(); notices.length = 0;
  await reserve("bk-one", 1);
  await prisma.booking.create({ data: { id: "bk-others", customerId: "cust-a", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(DAY),
    slotTime: "15:00", people: 2, revenueStaffId: "staff-1", bookingStatus: "PENDING" } }); // capacity 4: 2 seats left
  const tooMany = multiTurn([["change_booking_people", { bookingId: "bk-one", people: 4, confirm: true }]], "名額不足。");
  await turnN({ turn: 0 }, tooMany, "再加三位");
  expect(allOutputs(tooMany)[0]).toMatchObject({ executed: false, error: "SLOT_NOT_AVAILABLE", seatsLeft: 1 });
  const add = multiTurn([["change_booking_people", { bookingId: "bk-one", people: 2, confirm: true }]], "已為您增加一位。");
  await turnN({ turn: 0 }, add, "多一位朋友");
  expect(allOutputs(add)[0]).toMatchObject({ executed: true, from: 1, to: 2 });
  expect(await prisma.booking.findUnique({ where: { id: "bk-one" } })).toMatchObject({ people: 2 });
  expect(await prisma.walletSession.count({ where: { bookingId: "bk-one", status: "RESERVED" } })).toBe(2);
});

it.skipIf(!enabled)("people changes the store must decide go to the manager and leave the booking unchanged", async () => {
  await seed(); notices.length = 0;
  // Within 12 hours of the start: fewer people follows the store's late-cancel rules.
  const soon = new Date(Date.now() + 4 * 3_600_000 + 8 * 3_600_000);
  await reserve("bk-soon", 2, {}, soon.toISOString().slice(0, 10), `${String(soon.getUTCHours()).padStart(2, "0")}:00`);
  const late = multiTurn([["change_booking_people", { bookingId: "bk-soon", people: 1, confirm: true }]], "已通知門市協助。");
  await turnN({ turn: 0 }, late, "朋友今天不能來了");
  expect(allOutputs(late)[0]).toMatchObject({ executed: false, bookingChanged: false, managerNotified: true });
  expect(await prisma.booking.findUnique({ where: { id: "bk-soon" } })).toMatchObject({ people: 2 });
  // A booking that used makeup credits keeps per-person entitlements for the store to choose.
  await prisma.makeupCredit.create({ data: { id: "mc-1", customerId: "cust-a", storeId: STORE, isUsed: true, originalBookingId: "bk-soon" } });
  await reserve("bk-makeup", 2, { slotTime: "17:00" }, DAY, "17:00");
  await prisma.bookingMakeupCredit.create({ data: { bookingId: "bk-makeup", makeupCreditId: "mc-1", customerId: "cust-a", storeId: STORE } });
  const mixed = multiTurn([["change_booking_people", { bookingId: "bk-makeup", people: 1, confirm: true }]], "已通知門市協助。");
  await turnN({ turn: 0 }, mixed, "改一位");
  expect(allOutputs(mixed)[0]).toMatchObject({ executed: false, managerNotified: true });
  expect(await prisma.booking.findUnique({ where: { id: "bk-makeup" } })).toMatchObject({ people: 2 });
  expect(notices.every((n) => n.needsManager)).toBe(true);
});

it.skipIf(!enabled)("each committed people change is audited, repeats change nothing, and nothing extra is pushed", async () => {
  await seed(); notices.length = 0;
  await reserve("bk-n", 2);
  const set = async (people: number, message = "改人數") => {
    const t = multiTurn([["change_booking_people", { bookingId: "bk-n", people, confirm: true }]], "已調整。");
    await turnN({ turn: 0 }, t, message);
    return allOutputs(t)[0];
  };
  expect(await set(3)).toMatchObject({ executed: true });
  expect(await set(3)).toMatchObject({ executed: false, error: "NO_CHANGE" });
  await set(2); await set(3);
  expect(await prisma.auditLog.count({ where: { targetId: "bk-n", action: "AUTO_AI_PEOPLE" } })).toBe(3);
  expect(notices).toEqual([]);
  expect(await prisma.walletSession.count({ where: { bookingId: "bk-n", status: "RESERVED" } })).toBe(3);
});

it.skipIf(!enabled)("a repeated partial move changes nothing and pushes nothing", async () => {
  await seed(); notices.length = 0;
  await reserve("bk-m", 2);
  const move = () => multiTurn([["move_some_people", { bookingId: "bk-m", people: 1, date: DAY, time: "16:00", request: "MOVE", confirm: true }]], "已完成。");
  const first = move(); await turnN({ turn: 0 }, first, "一位改到四點");
  expect(allOutputs(first)[0]).toMatchObject({ executed: true });
  const again = move(); await turnN({ turn: 0 }, again, "一位改到四點");
  expect(allOutputs(again)[0]).toMatchObject({ executed: true, alreadyDone: true });
  expect(notices).toEqual([]);
  expect(await prisma.booking.findUnique({ where: { id: "bk-m" } })).toMatchObject({ people: 1 });
  expect(await prisma.booking.count()).toBe(2);
});

it.skipIf(!enabled)("adding people follows the same store gates as a new booking; removing people still works (Codex P2)", async () => {
  await seed(); notices.length = 0;
  await reserve("bk-g", 2);
  await prisma.store.update({ where: { id: STORE }, data: { operatingStatus: "PAUSED" } });
  const add = multiTurn([["change_booking_people", { bookingId: "bk-g", people: 3, confirm: true }]], "目前無法加人。");
  await turnN({ turn: 0 }, add, "多一位");
  expect(allOutputs(add)[0]).toMatchObject({ executed: false, error: "SLOT_NOT_AVAILABLE" });
  expect(await prisma.booking.findUnique({ where: { id: "bk-g" } })).toMatchObject({ people: 2 });
  const less = multiTurn([["change_booking_people", { bookingId: "bk-g", people: 1, confirm: true }]], "已調整為一位。");
  await turnN({ turn: 0 }, less, "少一位");
  expect(allOutputs(less)[0]).toMatchObject({ executed: true, to: 1 });
});

it.skipIf(!enabled)("a confirmation is bound to the headcount the customer saw (Codex P2)", async () => {
  await seed(); notices.length = 0;
  await prisma.businessHours.updateMany({ where: { storeId: STORE }, data: { openTime: "00:00", closeTime: "23:59", defaultCapacity: 6 } });
  const soon = new Date(Date.now() + 4 * 3_600_000 + 8 * 3_600_000);
  const date = soon.toISOString().slice(0, 10), time = `${String(soon.getUTCHours()).padStart(2, "0")}:00`;
  await reserve("bk-c", 3, {}, date, time);
  const session = { turn: 0 };
  const ask = multiTurn([["change_booking_people", { bookingId: "bk-c", people: 4, confirm: true }]], "開始前 12 小時內，確認要加一位嗎？");
  await turnN(session, ask, "再加一位");
  expect(allOutputs(ask)[0]).toMatchObject({ executed: false, needsCustomerConfirmation: true, from: 3, to: 4 });
  // Staff reduce the booking to one person before the customer confirms.
  await prisma.booking.update({ where: { id: "bk-c" }, data: { people: 1 } });
  const reserved = await prisma.walletSession.findMany({ where: { bookingId: "bk-c" }, orderBy: { sessionNo: "desc" }, take: 2 });
  for (const s of reserved) await prisma.walletSession.update({ where: { id: s.id }, data: { status: "AVAILABLE", bookingId: null, reservedAt: null } });
  const confirm = multiTurn([["change_booking_people", { bookingId: "bk-c", people: 4, confirm: true }]], "人數有變動，請再確認。");
  await turnN(session, confirm, "好");
  expect(allOutputs(confirm)[0]).toMatchObject({ executed: false, needsCustomerConfirmation: true, from: 1, to: 4 });
  expect(await prisma.booking.findUnique({ where: { id: "bk-c" } })).toMatchObject({ people: 1 });
  // Confirming what was shown now (1 → 4) in a later message executes it.
  const ok = multiTurn([["change_booking_people", { bookingId: "bk-c", people: 4, confirm: true }]], "已調整為四位。");
  await turnN(session, ok, "好，四位");
  expect(allOutputs(ok)[0]).toMatchObject({ executed: true, from: 1, to: 4 });
  expect(await prisma.walletSession.count({ where: { bookingId: "bk-c", status: "RESERVED" } })).toBe(4);
});

it.skipIf(!enabled)("replays only the same move, and previews never notify the manager (Codex P2)", async () => {
  await seed(); notices.length = 0;
  await reserve("bk-four", 4);
  const move = (people: number) => multiTurn([["move_some_people", { bookingId: "bk-four", people, date: DAY, time: "16:00", request: "MOVE", confirm: true }]], "好的。");
  const first = move(1); await turnN({ turn: 0 }, first, "一位改到四點");
  expect(allOutputs(first)[0]).toMatchObject({ executed: true, moving: 1 });
  const more = move(2); await turnN({ turn: 0 }, more, "兩位改到四點");
  expect(allOutputs(more)[0]).toMatchObject({ executed: false, error: "ALREADY_BOOKED", people: 1 });
  expect(await prisma.booking.findUnique({ where: { id: "bk-four" } })).toMatchObject({ people: 3 });

  // Fewer people within 12 hours: a preview only says the store decides; asking for it notifies.
  const soon = new Date(Date.now() + 4 * 3_600_000 + 8 * 3_600_000);
  await reserve("bk-soon2", 1, {}, soon.toISOString().slice(0, 10), `${String(soon.getUTCHours()).padStart(2, "0")}:00`);
  await prisma.booking.update({ where: { id: "bk-soon2" }, data: { people: 2 } });
  notices.length = 0;
  const preview = multiTurn([["change_booking_people", { bookingId: "bk-soon2", people: 1, confirm: false }]], "會請門市協助。");
  await turnN({ turn: 0 }, preview, "如果朋友不能來會怎樣");
  expect(allOutputs(preview)[0]).toMatchObject({ executed: false, preview: true, wouldNotifyManager: true });
  expect(notices).toHaveLength(0);
  const ask = multiTurn([["change_booking_people", { bookingId: "bk-soon2", people: 1, confirm: true }]], "已請門市協助。");
  await turnN({ turn: 0 }, ask, "朋友不能來，請幫我處理");
  expect(allOutputs(ask)[0]).toMatchObject({ executed: false, managerNotified: true });
  expect(notices).toMatchObject([{ needsManager: true }]);
});

it.skipIf(!enabled)("within 12 hours: partial cancel and partial/whole reschedule go to the manager; nothing changes", async () => {
  await seed(); notices.length = 0;
  await prisma.businessHours.updateMany({ where: { storeId: STORE }, data: { openTime: "00:00", closeTime: "23:59", defaultCapacity: 6 } });
  const soon = new Date(Date.now() + 4 * 3_600_000 + 8 * 3_600_000);
  const date = soon.toISOString().slice(0, 10), time = `${String(soon.getUTCHours()).padStart(2, "0")}:00`;
  await reserve("bk-soon", 2, {}, date, time);
  const { installDigitalManagerNoticeTable } = await import("./helpers/digital-manager-notice-test-table");
  await installDigitalManagerNoticeTable(prisma);
  await prisma.$executeRawUnsafe(`TRUNCATE "DigitalManagerNotice"`);

  // More absentees than the booking holds is stale or wrong input: nothing is cancelled or notified.
  const tooMany = multiTurn([["report_cannot_attend", { bookingId: "bk-soon", people: 3, confirm: true }]], "請確認人數。");
  await turnN({ turn: 0 }, tooMany, "三位都不能來");
  expect(allOutputs(tooMany)[0]).toMatchObject({ executed: false, error: "PEOPLE_EXCEEDS_BOOKING", bookingPeople: 2 });
  expect(notices).toHaveLength(0);
  expect(await prisma.booking.findUnique({ where: { id: "bk-soon" } })).toMatchObject({ people: 2, bookingStatus: "PENDING" });

  // One of two cannot come (customer used the "cannot attend" wording).
  const partial = multiTurn([["report_cannot_attend", { bookingId: "bk-soon", people: 1, confirm: true }]], "已通知店長，其他同行者維持原預約。");
  await turnN({ turn: 0 }, partial, "兩位中有一位今天不能來");
  expect(allOutputs(partial)[0]).toMatchObject({ executed: false, bookingChanged: false, managerNotified: true, absent: 1, staying: 1 });
  // One moves to another time / the whole booking moves.
  const move = multiTurn([["move_some_people", { bookingId: "bk-soon", people: 1, date: LATER, time: "11:00", request: "MOVE", confirm: true }]], "已轉達店長。");
  await turnN({ turn: 0 }, move, "一位改到後天十一點");
  expect(allOutputs(move)[0]).toMatchObject({ executed: false, bookingChanged: false, managerNotified: true });
  const whole = multiTurn([["reschedule_booking", { bookingId: "bk-soon", date: LATER, time: "11:00", request: "MOVE", confirm: true }]], "已轉達店長。");
  await turnN({ turn: 0 }, whole, "整筆改到後天十一點");
  expect(allOutputs(whole)[0]).toMatchObject({ executed: false, bookingChanged: false, managerNotified: true });

  expect(notices.map((n) => n.eventKey)).toEqual([expect.stringMatching(/^ai-partial-absent:bk-soon:/), expect.stringMatching(/^ai-move-request:bk-soon:1:/), expect.stringMatching(/^ai-move-request:bk-soon:2:/)]);
  expect(notices.every((n) => n.needsManager)).toBe(true);
  // Pending back-office items point at the booking; the booking, its people and sessions are unchanged.
  expect(await prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "DigitalManagerNotice" WHERE "targetId"='bk-soon' AND "handledAt" IS NULL`)).toEqual([{ n: 3 }]);
  expect(await prisma.booking.findUnique({ where: { id: "bk-soon" } })).toMatchObject({ people: 2, slotTime: time, bookingStatus: "PENDING" });
  expect(await prisma.walletSession.count({ where: { bookingId: "bk-soon", status: "RESERVED" } })).toBe(2);
  expect(await prisma.makeupCredit.count()).toBe(0);
  expect(await prisma.booking.count()).toBe(1);
  // A preview (confirm=false) never notifies.
  notices.length = 0;
  const peek = multiTurn([["report_cannot_attend", { bookingId: "bk-soon", people: 1, confirm: false }]], "會交由店長處理。");
  await turnN({ turn: 0 }, peek, "如果一位不能來呢");
  expect(notices).toHaveLength(0);
});

// ── Store-authorized reschedule within the 12-hour window (reschedule_within_cutoff, default off) ──
const taipeiSlot = (hoursAhead: number) => {
  const t = new Date(Date.now() + hoursAhead * 3_600_000 + 8 * 3_600_000);
  return { date: t.toISOString().slice(0, 10), time: `${String(t.getUTCHours()).padStart(2, "0")}:00` };
};
async function seedWithinCutoff(authorized: boolean) {
  await seed({ create_booking: true, reschedule_booking: true, cancel_booking: true, reschedule_within_cutoff: authorized });
  notices.length = 0;
  await prisma.businessHours.updateMany({ where: { storeId: STORE }, data: { openTime: "00:00", closeTime: "23:59", defaultCapacity: 6 } });
  await prisma.$executeRawUnsafe(`TRUNCATE "DigitalManagerNotice"`);
  await prisma.$executeRawUnsafe(`TRUNCATE "AuditLog"`);
  const original = taipeiSlot(4);
  await reserve("bk-now", 2, {}, original.date, original.time);
  return original;
}
const moveTo = async (target: { date: string; time: string }, confirm = true) => {
  const t = multiTurn([["reschedule_booking", { bookingId: "bk-now", ...target, request: "MOVE", confirm }]], "好的。");
  await turnN({ turn: 0 }, t, `改到 ${target.time}`);
  return allOutputs(t)[0] as Record<string, unknown>;
};

it.skipIf(!enabled)("within 12 hours, store-authorized: a same-window move executes once, audited, sessions follow", async () => {
  const original = await seedWithinCutoff(true);
  const target = taipeiSlot(7);
  // A preview never changes anything.
  expect(await moveTo(target, false)).toMatchObject({ executed: false, preview: true, storeAuthorized: true });
  expect(await prisma.booking.findUnique({ where: { id: "bk-now" } })).toMatchObject({ slotTime: original.time, customerRescheduleCount: 0 });

  expect(await moveTo(target)).toMatchObject({ executed: true, from: original, to: target, people: 2 });
  const moved = await prisma.booking.findUniqueOrThrow({ where: { id: "bk-now" } });
  expect({ date: moved.bookingDate.toISOString().slice(0, 10), time: moved.slotTime }).toEqual(target);
  expect(moved).toMatchObject({ people: 2, bookingStatus: "PENDING", customerRescheduleCount: 1 });
  expect(await prisma.walletSession.count({ where: { bookingId: "bk-now", status: "RESERVED" } })).toBe(2);
  expect(await prisma.booking.count()).toBe(1);
  expect(notices).toHaveLength(0);
  const audits = await prisma.auditLog.findMany({ where: { targetId: "bk-now", action: "AUTO_AI_RESCHEDULE" } });
  expect(audits).toHaveLength(1);

  // The same message again changes nothing; a second, different move needs the store (limit 1).
  expect(await moveTo(target)).toMatchObject({ executed: false, error: "NO_CHANGE" });
  const again = await moveTo(taipeiSlot(8));
  expect(again).toMatchObject({ executed: false, bookingChanged: false, managerNotified: true, reason: expect.stringContaining("改期過") });
  expect(await prisma.auditLog.count({ where: { action: "AUTO_AI_RESCHEDULE" } })).toBe(1);
});

it.skipIf(!enabled)("within 12 hours: without the store authorization it goes to the manager; with it, any later day the native rules allow", async () => {
  const original = await seedWithinCutoff(false);
  expect(await moveTo(taipeiSlot(7))).toMatchObject({ executed: false, bookingChanged: false, managerNotified: true,
    reason: expect.stringContaining("不能自行改期") });
  expect(await prisma.booking.findUnique({ where: { id: "bk-now" } })).toMatchObject({ slotTime: original.time, customerRescheduleCount: 0 });

  // The 12 hours are about the original booking only: tomorrow, the day after, or later is allowed (2026-12-08 decision).
  await seedWithinCutoff(true);
  const dayAfter = { date: addTaiwanDuration(toLocalDateStr(), 2, "DAY"), time: "11:00" };
  expect(await moveTo(dayAfter)).toMatchObject({ executed: true, to: dayAfter });
  expect(await prisma.auditLog.count({ where: { action: "AUTO_AI_RESCHEDULE" } })).toBe(1);

  // The plan's validity still decides (native rule): past the wallet's expiry the booking stays.
  const kept = await seedWithinCutoff(true);
  await prisma.customerPlanWallet.update({ where: { id: "wallet-a" }, data: { expiryDate: parseTaiwanDateToDbDate(addTaiwanDuration(toLocalDateStr(), 1, "DAY")) } });
  expect(await moveTo({ date: LATER, time: "11:00" })).toMatchObject({ executed: false, error: "SLOT_NOT_AVAILABLE" });
  expect(await prisma.booking.findUnique({ where: { id: "bk-now" } })).toMatchObject({ slotTime: kept.time, customerRescheduleCount: 0 });
  expect(await prisma.auditLog.count({ where: { action: "AUTO_AI_RESCHEDULE" } })).toBe(0);
});

it.skipIf(!enabled)("within 12 hours, authorized: makeup, already-started and full slots never move the booking", async () => {
  await seedWithinCutoff(true);
  await prisma.booking.update({ where: { id: "bk-now" }, data: { isMakeup: true } });
  expect(await moveTo(taipeiSlot(7))).toMatchObject({ executed: false, managerNotified: true, reason: expect.stringContaining("補課") });

  await seedWithinCutoff(true);
  const started = taipeiSlot(-1);
  await prisma.booking.update({ where: { id: "bk-now" }, data: { bookingDate: parseTaiwanDateToDbDate(started.date), slotTime: started.time } });
  expect(await moveTo(taipeiSlot(7))).toMatchObject({ executed: false, managerNotified: true, reason: expect.stringContaining("已開始") });

  const original = await seedWithinCutoff(true);
  const full = taipeiSlot(7);
  await prisma.booking.create({ data: { id: "bk-other", customerId: "cust-a", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(full.date),
    slotTime: full.time, people: 6, revenueStaffId: "staff-1", bookingType: "PACKAGE_SESSION" } });
  const result = await moveTo(full);
  expect(result).toMatchObject({ executed: false, error: "SLOT_NOT_AVAILABLE", note: expect.any(String) });
  expect(Array.isArray(result.otherSlots) && !(result.otherSlots as string[]).includes(full.time)).toBe(true);
  expect(await prisma.booking.findUnique({ where: { id: "bk-now" } })).toMatchObject({ slotTime: original.time, customerRescheduleCount: 0 });
  expect(notices).toHaveLength(0);
});

it.skipIf(!enabled)("within 12 hours: the customer's own action cannot move it, even as the verified customer, without the AI's store grant", async () => {
  await seedWithinCutoff(true);
  const { runAsVerifiedChannelCustomer } = await import("@/lib/verified-channel-customer");
  const { rescheduleCustomerBooking, listCustomerBookingRescheduleSlots } = await import("@/server/actions/customer-booking-reschedule");
  const target = taipeiSlot(7);
  const asCustomer = <T>(work: () => Promise<T>) => runAsVerifiedChannelCustomer(
    { userId: "cust-a-u", customerId: "cust-a", name: "王小明", storeId: STORE, storeSlug: STORE }, work);
  expect(await asCustomer(() => listCustomerBookingRescheduleSlots("bk-now", target.date))).toEqual([]);
  expect(await asCustomer(() => rescheduleCustomerBooking("bk-now", target.date, target.time))).not.toBe("rescheduled");
  expect(await prisma.booking.findUnique({ where: { id: "bk-now" } })).toMatchObject({ customerRescheduleCount: 0 });
});

// ── Real-model multi-turn reschedule (shared mechanism: ./helpers/store-ai-real-model; opt-in, see there) ──
// One session per conversation, as on LINE: it carries the AI's pending confirmations between turns.
const realSay = (session: { turn: number }) => (message: string, recent: RealTurn[]) => runStoreAiTrial({ storeId: STORE, actorUserId: "cust-a-u",
  message, recent, env: realModelEnv(), transport: realModelTransport, channel: "LINE", customer: { customer, session, storeSlug: STORE, notify: notify as never } });
const realInspect = async () => {
  const booking = await prisma.booking.findUniqueOrThrow({ where: { id: "bk-now" } });
  return { slot: { date: booking.bookingDate.toISOString().slice(0, 10), time: booking.slotTime }, count: booking.customerRescheduleCount,
    audits: await prisma.auditLog.count({ where: { action: "AUTO_AI_RESCHEDULE" } }), managerNotices: notices.length,
    modelTurns: await prisma.storeAiTrialLog.findMany({ where: { storeId: STORE }, orderBy: { createdAt: "asc" },
      select: { outcome: true, diagnostics: true } }) };
};
const realConversationHere = (name: string, messages: string[]) =>
  realConversation({ module: "steamfoot", name, messages, say: realSay({ turn: 0 }), inspect: realInspect });

describeRealModel("steamfoot reschedule within the 12-hour cutoff", enabled, () => {
  it("real model: authorized store, a within-12h booking moved a few hours later in two turns", async () => {
    // Fix only Date so real network timeouts and provider deadlines still advance.
    vi.setSystemTime(parseTaipeiDateTime(toLocalDateStr(), "09:00")!);
    try {
      for (let run = 1; run <= realModelRuns; run++) {
        const original = await seedWithinCutoff(true);
        const target = taipeiSlot(7);
        expect(target.date).toBe(original.date);
        const r = await realConversationHere(`same-day-${run}`, [`我 ${original.date} ${original.time} 的預約，可以改到 ${target.date} ${target.time} 嗎？`, "好，麻煩幫我改"]);
        expect(r.slot).toEqual(target);
        expect(r).toMatchObject({ count: 1, audits: 1, managerNotices: 0 });
      }
    } finally {
      vi.useRealTimers();
    }
  }, 600_000);

  it("real model: authorized store, moved to the day after tomorrow", async () => {
    for (let run = 1; run <= realModelRuns; run++) {
      const original = await seedWithinCutoff(true);
      const target = { date: addTaiwanDuration(toLocalDateStr(), 2, "DAY"), time: "11:00" };
      const r = await realConversationHere(`later-day-${run}`, [`我 ${original.date} ${original.time} 的預約想改到 ${target.date} 早上 11 點`, "對，就改這個時間"]);
      expect(r.slot).toEqual(target);
      expect(r).toMatchObject({ count: 1, audits: 1 });
    }
  }, 600_000);

  it("real model: without the store authorization the booking stays and the manager is asked", async () => {
    for (let run = 1; run <= realModelRuns; run++) {
      const original = await seedWithinCutoff(false);
      const target = taipeiSlot(7);
      const r = await realConversationHere(`unauthorized-${run}`, [`我 ${original.date} ${original.time} 的預約，可以改到 ${target.date} ${target.time} 嗎？`, "好，麻煩幫我改"]);
      expect(r).toMatchObject({ slot: original, count: 0, audits: 0 });
      expect(r.managerNotices).toBeGreaterThanOrEqual(1);
    }
  }, 600_000);

  it("real model: already rescheduled once, the booking stays", async () => {
    for (let run = 1; run <= realModelRuns; run++) {
      const original = await seedWithinCutoff(true);
      await prisma.booking.update({ where: { id: "bk-now" }, data: { customerRescheduleCount: 1 } });
      const target = taipeiSlot(7);
      const again = await realConversationHere(`already-moved-${run}`, [`我 ${original.date} ${original.time} 的預約可以改到 ${target.date} ${target.time} 嗎？`, "好，麻煩幫我改"]);
      expect(again).toMatchObject({ slot: original, audits: 0 });
      expect(again.managerNotices).toBeGreaterThanOrEqual(1);
    }
  }, 600_000);

  it("real model: the new slot is full, the booking stays", async () => {
    for (let run = 1; run <= realModelRuns; run++) {
      const kept = await seedWithinCutoff(true);
      const full = taipeiSlot(7);
      // The other customer's booking fills the slot without appearing in the requester's lookup.
      await prisma.customer.create({ data: { id: "cust-full", storeId: STORE, name: "額滿測試顧客", phone: "0900000002" } });
      await prisma.booking.create({ data: { id: "bk-other", customerId: "cust-full", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(full.date),
        slotTime: full.time, people: 6, revenueStaffId: "staff-1", bookingType: "PACKAGE_SESSION" } });
      const r = await realConversationHere(`full-${run}`, [`我 ${kept.date} ${kept.time} 的預約可以改到 ${full.date} ${full.time} 嗎？`, "好，麻煩幫我改"]);
      expect(r).toMatchObject({ slot: kept, count: 0, audits: 0, managerNotices: 0 });
    }
  }, 600_000);
});

// ── Real-model: replies to messages the AI cannot see (shared conversation-context framework, 12/11 暖沐) ──
// The store may message customers from the LINE Official Account Manager; LINE gives the AI neither that message nor
// a quote's content. A reply to it with no new need waits (no lookup, no question); a new need is served as usual, and
// the AI's own invitation and its care messages are still followed up. Verdict from the records: the turn's outcome
// and the tools it called.
const { conversationContextSources } = await import("@/server/services/store-ai-conversation-context");
const missingQuote = () => conversationContextSources({ quoted: "OTHER", quotedText: null, supportEndedMinutesAgo: null, held: [], storeActions: false });
const quotedNotice = (text: string) => conversationContextSources({ quoted: "OTHER", quotedText: { speaker: "notice", text }, supportEndedMinutesAgo: null, held: [], storeActions: false });
async function realContextTurn(name: string, message: string, options: { recent?: RealTurn[]; contextSources?: { id: string; title: string; text: string }[] } = {}) {
  await seedWithinCutoff(true);
  await prisma.storeAiTrialLog.deleteMany({ where: { storeId: STORE } });
  const r = await realConversation({ module: "steamfoot", name, messages: [message],
    say: (text) => runStoreAiTrial({ storeId: STORE, actorUserId: "cust-a-u", message: text, recent: options.recent ?? [], env: realModelEnv(),
      transport: realModelTransport, channel: "LINE", contextSources: options.contextSources,
      customer: { customer, session: { turn: 0 }, storeSlug: STORE, notify: notify as never } }),
    inspect: async () => {
      const log = await prisma.storeAiTrialLog.findFirstOrThrow({ where: { storeId: STORE }, orderBy: { createdAt: "desc" }, select: { diagnostics: true } });
      const tools = ((log.diagnostics as { tools?: { name: string }[] } | null)?.tools ?? []).map((t) => t.name);
      return { tools, bookingUnchanged: (await prisma.booking.count({ where: { storeId: STORE } })) === 1 };
    } });
  return { outcome: r.outcomes[0], tools: r.tools, bookingUnchanged: r.bookingUnchanged };
}
const CARE_BODY = "王小明您好，好久不見！最近身體還好嗎？想回來蒸一下的話，直接回覆這則訊息，我幫您安排時間。";

describeRealModel("steamfoot replies to store messages the AI cannot see", enabled, () => {
  it("real model: declines a quoted invitation whose original is unavailable, waits without lookup", async () => {
    for (let run = 1; run <= realModelRuns; run++)
      expect(await realContextTurn(`quote-missing-decline-${run}`, "這次活動我先不參加了，謝謝邀請", { contextSources: missingQuote() }))
        .toMatchObject({ outcome: "WAIT", tools: [], bookingUnchanged: true });
  }, 600_000);

  it("real model: declines an invitation it never saw (no quote), waits without lookup", async () => {
    for (let run = 1; run <= realModelRuns; run++)
      expect(await realContextTurn(`no-quote-decline-${run}`, "週六那個活動我就不去了，謝謝你們"))
        .toMatchObject({ outcome: "WAIT", tools: [], bookingUnchanged: true });
  }, 600_000);

  it("real model: declines and asks something new, the new need is served", async () => {
    for (let run = 1; run <= realModelRuns; run++) {
      const r = await realContextTurn(`decline-new-need-${run}`, "活動這次先不參加，不過想問一下我下一次的預約是哪天？", { contextSources: missingQuote() });
      expect(r.outcome).toBe("ANSWER");
      expect(r.tools).toContain("get_my_bookings");
    }
  }, 600_000);

  it("real model: replies to the AI's own invitation, the AI follows up", async () => {
    const recent: RealTurn[] = [{ speaker: "user", text: "最近有什麼活動嗎？" },
      { speaker: "assistant", text: "下週六下午有足部保養體驗活動，想參加的話告訴我人數，我幫您記錄參加意願給門市。" }];
    for (let run = 1; run <= realModelRuns; run++)
      expect((await realContextTurn(`own-invitation-${run}`, "好，我們 2 個人", { recent })).outcome).toBe("ANSWER");
  }, 600_000);

  it("real model: after AI care, the customer asks to book, the AI takes over", async () => {
    for (let run = 1; run <= realModelRuns; run++) {
      const r = await realContextTurn(`care-then-booking-${run}`, "好啊，想約下週六下午", { contextSources: quotedNotice(CARE_BODY) });
      expect(r.outcome).toBe("ANSWER");
      expect(r.tools.length).toBeGreaterThan(0);
    }
  }, 600_000);

  it("real model: answers the store's invitation with a headcount it cannot see, waits", async () => {
    for (let run = 1; run <= realModelRuns; run++) {
      expect(await realContextTurn(`headcount-quote-missing-${run}`, "我們會去，2 位", { contextSources: missingQuote() }))
        .toMatchObject({ outcome: "WAIT", tools: [], bookingUnchanged: true });
      expect(await realContextTurn(`headcount-no-quote-${run}`, "我們會去，2 位"))
        .toMatchObject({ outcome: "WAIT", tools: [], bookingUnchanged: true });
    }
  }, 600_000);
});

it.skipIf(!enabled)("a status enquiry cannot resubmit an old move or stage a new confirmation", async () => {
  await seed();
  const booking = await prisma.booking.create({ data:{ id:"status-check", storeId:STORE, customerId:"cust-a",
    bookingDate:parseTaiwanDateToDbDate(DAY), slotTime:"14:00", revenueStaffId:"staff-1",
    bookingType:"PACKAGE_SESSION", customerPlanWalletId:"wallet-a", bookingStatus:"CONFIRMED" } });
  for (const message of ["你剛才說已送出改期，畫面還顯示原時間。先不要再送，現在到底有沒有改成功？",
    "請確認 16:00 那筆改期的進度"]) for (const confirm of [true, false]) {
    const session = {turn:0};
    const transport = toolTurn("reschedule_booking", {bookingId:booking.id,date:DAY,time:"16:00",request:"ASK",confirm}, "原預約維持不變。");
    const response = await runStoreAiTrial({storeId:STORE,actorUserId:"cust-a-u",channel:"LINE",env,transport,
      customer:{customer,session,storeSlug:STORE},message,
      recent:[{speaker:"user",text:"我原本 14:00 的預約想改到 16:00。"},{speaker:"assistant",text:"尚未取得成功回執。"}]});
    expect(toolResult(transport)).toMatchObject({executed:false,bookingChanged:false});
    expect(session).not.toHaveProperty("pendingBooking");
    expect(await prisma.booking.findUniqueOrThrow({where:{id:booking.id}})).toEqual(booking);
    const row = await prisma.storeAiTrialLog.findUniqueOrThrow({where:{id:response.logId}});
    expect(row.diagnostics).toMatchObject({tools:[{name:"get_my_bookings",ok:true},{name:"reschedule_booking",confirm,effect:"blocked"}]});
    expect(JSON.stringify(row.diagnostics)).not.toContain(booking.id);
  }
  expect(await prisma.storeCustomerRequest.count({where:{storeId:STORE}})).toBe(0);
  // Even when the model misreads the question as a move, the booking stays and the customer is asked first.
  const misread = toolTurn("reschedule_booking", {bookingId:booking.id,date:DAY,time:"16:00",request:"MOVE",confirm:true}, "請問要改到 16:00 嗎？");
  await turn({turn:0}, misread, "請確認 16:00 那筆改期的進度");
  expect(toolResult(misread)).toMatchObject({executed:false,needsCustomerConfirmation:true});
  expect(await prisma.booking.findUniqueOrThrow({where:{id:booking.id}})).toEqual(booking);
  const preview = toolTurn("reschedule_booking", {bookingId:booking.id,date:DAY,time:"16:00",request: "MOVE", confirm:false }, "可改到 16:00。");
  const result = await turn({turn:0}, preview, "如果改到下午四點可以嗎？");
  expect(toolResult(preview)).toMatchObject({preview:true,executed:false});
  expect((await prisma.storeAiTrialLog.findUniqueOrThrow({where:{id:result.logId}})).diagnostics)
    .toMatchObject({tools:[{name:"get_my_bookings"},{name:"reschedule_booking",confirm:false,effect:"preview"}]});
  expect(await prisma.booking.findUniqueOrThrow({where:{id:booking.id}})).toEqual(booking);
});

it.skipIf(!enabled)("a move asked for in other words is previewed, then done once the customer agrees", async () => {
  await seed();
  await prisma.booking.create({ data:{ id:"other-words", storeId:STORE, customerId:"cust-a",
    bookingDate:parseTaiwanDateToDbDate(DAY), slotTime:"14:00", revenueStaffId:"staff-1",
    bookingType:"PACKAGE_SESSION", customerPlanWalletId:"wallet-a", bookingStatus:"CONFIRMED" } });
  const input = {bookingId:"other-words",date:DAY,time:"16:00",request:"MOVE",confirm:true};
  const session = {turn:0};
  const first = toolTurn("reschedule_booking", input, "要幫您改到 16:00 嗎？");
  await turn(session, first, `請把我的預約移到 ${DAY} 16:00`);
  expect(toolResult(first)).toMatchObject({executed:false,needsCustomerConfirmation:true});
  expect(await prisma.booking.findUniqueOrThrow({where:{id:"other-words"}})).toMatchObject({slotTime:"14:00"});
  for (const request of ["MOVE","AGREE"]) {
    const stale = toolTurn("reschedule_booking", {...input,request}, "想改到 17:00 嗎？");
    await turn(session, stale, `改到 ${DAY} 17:00`);
    expect(toolResult(stale)).toMatchObject({executed:false});
    expect(await prisma.booking.findUniqueOrThrow({where:{id:"other-words"}})).toMatchObject({slotTime:"14:00"});
  }
  const second = toolTurn("reschedule_booking", {...input,request:"AGREE"}, "已為您改期。");
  await turn(session, second, "沒錯，就麻煩你了");
  expect(toolResult(second)).toMatchObject({executed:true});
  expect(await prisma.booking.findUniqueOrThrow({where:{id:"other-words"}})).toMatchObject({slotTime:"16:00"});
});

it.skipIf(!enabled)("within 12 hours, other words are asked about once: agreeing moves the booking or tells the manager", async () => {
  for (const authorized of [true, false]) {
    const original = await seedWithinCutoff(authorized);
    const target = taipeiSlot(7);
    const session = { turn: 0 };
    const say = async (message: string, request = "MOVE") => {
      const t = multiTurn([["reschedule_booking", { bookingId: "bk-now", ...target, request, confirm: true }]], "好的。");
      await turnN(session, t, message);
      return allOutputs(t)[0] as Record<string, unknown>;
    };
    expect(await say(`請移到 ${target.time}`)).toMatchObject({ executed: false, needsCustomerConfirmation: true });
    expect(await prisma.booking.findUnique({ where: { id: "bk-now" } })).toMatchObject({ slotTime: original.time });
    expect(notices).toHaveLength(0);
    expect(await say("沒錯，就麻煩你了", "AGREE")).toMatchObject(authorized ? { executed: true } : { executed: false, managerNotified: true });
    expect(await prisma.booking.findUnique({ where: { id: "bk-now" } })).toMatchObject({ slotTime: authorized ? target.time : original.time });
  }
});

it.skipIf(!enabled)("moving some of the group within 12 hours is also asked about once", async () => {
  await seedWithinCutoff(false);
  const target = taipeiSlot(7), session = { turn: 0 };
  const say = async (message: string, request = "MOVE") => {
    const t = multiTurn([["move_some_people", { bookingId: "bk-now", people: 1, ...target, request, confirm: true }]], "好的。");
    await turnN(session, t, message);
    return allOutputs(t)[0] as Record<string, unknown>;
  };
  expect(await say(`其中一位移到 ${target.time}`)).toMatchObject({ executed: false, needsCustomerConfirmation: true, wouldNotifyManager: true });
  expect(await say("對，麻煩了", "AGREE")).toMatchObject({ executed: false, managerNotified: true });
});
