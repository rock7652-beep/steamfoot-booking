// Isolated acceptance on a disposable PostgreSQL with the full schema (prisma db push):
// the store AI creates and reschedules bookings through the existing customer actions.
// Run: STORE_AI_WORK_PG_TESTS=1 DATABASE_URL=... npx vitest run src/__tests__/store-ai-booking.pg.test.ts
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
// LINE runs in a Route Handler, where updateTag() is not allowed (Server Actions only).
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined,
  updateTag: () => { throw Error("updateTag can only be called from within a Server Action"); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));

const enabled = process.env.STORE_AI_WORK_PG_TESTS === "1";
const { prisma } = await import("@/lib/db");
const { runStoreAiTrial } = await import("@/server/services/store-ai-trial");
const { getCurrentUser } = await import("@/lib/session");
const { defaultAiButlerSettings, aiButlerCapabilitiesColumn } = await import("@/lib/ai-butler-settings");
const { addTaiwanDuration, toLocalDateStr, parseTaiwanDateToDbDate } = await import("@/lib/date-utils");

const STORE = "ai-booking-store";
const env = { BRAND_AI_ENABLED: "1", OPENAI_API_KEY: "synthetic" };
const DAY = addTaiwanDuration(toLocalDateStr(), 3, "DAY");
const LATER = addTaiwanDuration(toLocalDateStr(), 4, "DAY");

const toolTurn = (name: string, args: Record<string, unknown>, finalText: string) => vi.fn<typeof fetch>()
  .mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 20 },
    output: [{ type: "function_call", name, arguments: JSON.stringify(args), call_id: "c1" }] }))
  .mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 2500, output_tokens: 60 },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({
      action: "answer", answer: finalText, sourceIds: ["tool-booking-change"], simulatedAction: "none" }) }] }] }));
const toolResult = (transport: ReturnType<typeof vi.fn>) => JSON.parse(
  JSON.parse(String(transport.mock.calls[1][1]?.body)).input.find((i: { type?: string }) => i.type === "function_call_output").output);
const offeredTools = (transport: ReturnType<typeof vi.fn>) =>
  (JSON.parse(String(transport.mock.calls[0][1]?.body)).tools ?? []).map((t: { name: string }) => t.name);

async function seed(caps: { create_booking: boolean; reschedule_booking: boolean } = { create_booking: true, reschedule_booking: true }) {
  await prisma.$executeRawUnsafe(`TRUNCATE "Store" CASCADE`);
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

beforeAll(async () => { if (enabled) await prisma.$connect(); });
afterAll(async () => { if (enabled) await prisma.$disconnect(); });
beforeEach(() => { vi.clearAllMocks(); });

it.skipIf(!enabled)("creates a two-person booking only after the customer confirms the previewed details, once", async () => {
  await seed();
  const session = { turn: 0 };
  const preview = toolTurn("book_appointment", { date: DAY, time: "15:00", people: 2, confirm: true }, "可以，兩位使用方案各 1 堂，確認幫您預約嗎？");
  await turn(session, preview, `${DAY} 下午三點兩位`);
  expect(offeredTools(preview)).toEqual(expect.arrayContaining(["book_appointment", "reschedule_booking"]));
  expect(toolResult(preview)).toMatchObject({ executed: false, needsCustomerConfirmation: true, people: 2 }); // same-turn confirm is only a preview
  expect(await prisma.booking.count()).toBe(0);

  const confirm = toolTurn("book_appointment", { date: DAY, time: "15:00", people: 2, confirm: true }, "已為您預約，兩位，到時見！");
  const answer = await turn(session, confirm, "好，麻煩了");
  expect(toolResult(confirm)).toMatchObject({ executed: true, people: 2, planSessionsUsed: 2 });
  expect(answer.outcome).toBe("ANSWER"); // the done claim is backed by the executed tool
  const rows = await prisma.booking.findMany();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ customerId: "cust-a", storeId: STORE, people: 2, slotTime: "15:00", bookingStatus: "PENDING", bookingType: "PACKAGE_SESSION" });
  expect(rows[0].bookingDate.toISOString().slice(0, 10)).toBe(DAY);
  // Plan sessions are reserved for the booking by the existing wallet logic.
  expect(await prisma.walletSession.count({ where: { walletId: "wallet-a", status: "RESERVED", bookingId: rows[0].id } })).toBe(2);
  // Existing audit trail: the verified customer's own login is the actor.
  expect(await prisma.auditLog.findFirst({ where: { targetId: rows[0].id, action: "CREATE" } })).toMatchObject({ actorUserId: "cust-a-u" });

  // Repeating the confirmation never creates a second booking.
  const again = toolTurn("book_appointment", { date: DAY, time: "15:00", people: 2, confirm: true }, "這筆預約已建立。");
  await turn(session, again, "確認");
  expect(toolResult(again)).toMatchObject({ executed: false });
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

it.skipIf(!enabled)("reschedules the customer's own booking with the existing reschedule rules", async () => {
  await seed();
  await prisma.booking.create({ data: { id: "bk-1", customerId: "cust-a", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(DAY),
    slotTime: "15:00", revenueStaffId: "staff-1", bookingType: "PACKAGE_SESSION", customerPlanWalletId: "wallet-a" } });
  const session = { turn: 0 };
  const preview = toolTurn("reschedule_booking", { bookingId: "bk-1", date: LATER, time: "11:00", confirm: false }, `可改到 ${LATER} 11:00，確認嗎？`);
  await turn(session, preview, "可以改到隔天早上十一點嗎");
  expect(toolResult(preview)).toMatchObject({ executed: false, needsCustomerConfirmation: true, to: { date: LATER, time: "11:00" } });
  const confirm = toolTurn("reschedule_booking", { bookingId: "bk-1", date: LATER, time: "11:00", confirm: true }, "已為您改期。");
  await turn(session, confirm, "好");
  expect(toolResult(confirm)).toMatchObject({ executed: true });
  const row = await prisma.booking.findUnique({ where: { id: "bk-1" } });
  expect(row!.bookingDate.toISOString().slice(0, 10)).toBe(LATER);
  expect(row).toMatchObject({ slotTime: "11:00", customerRescheduleCount: 1 });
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
