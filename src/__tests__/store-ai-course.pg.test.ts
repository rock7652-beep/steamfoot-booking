// Isolated acceptance of the store AI for a course (fitness) store on its own configured official LINE, on a
// disposable full-schema PostgreSQL with the course tables (P1 cross-module, read-only).
// Run: STORE_AI_WORK_PG_TESTS=1 DATABASE_URL=... npx vitest run src/__tests__/store-ai-course.pg.test.ts
import { describeRealModel, realConversation, realModelEnv, realModelTransport } from "./helpers/store-ai-real-model";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { aiRequestData } from "./helpers/ai-request";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined }));
// Member actions defer notices and cache work to after the response; the turn's own result is what is checked here.
const deferred = vi.hoisted(() => ({ count: 0 }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: () => { deferred.count += 1; } }));
// A LIFF store header from another store must never move a verified channel member (P2-2).
const requestHeaders = vi.hoisted(() => ({ slug: null as string | null }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(requestHeaders.slug ? { "x-store-slug": requestHeaders.slug } : {}),
  cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/runtime-env", () => ({ isPreviewExternalIntegrationBlocked: () => false }));
vi.mock("@/lib/base-url", () => ({ deriveBaseUrl: () => "https://www.steamfoot.com" }));
vi.mock("@/lib/line-delivery-pause", () => ({ isSystemLineDeliveryPaused: () => false, isLineDeliveryEventCurrent: () => true }));
vi.mock("@/lib/line-config", () => ({
  getLineConfigForStore: () => ({ accessToken: "synthetic", channelSecret: "local-only-course-secret", storeSlug: "ai-course", expectedBasicId: null }),
  getSteamButlerLineAccessToken: () => null,
  getLineAccessTokenForStore: () => "synthetic",
}));
// The store's own configured OA (its login provider decides the member identity); synthetic, never a real channel.
const lineConfig = vi.hoisted(() => ({ storeId: "ai-course", slug: "ai-course", providerId: "1234", loginChannelId: "5678", messagingProviderId: "1234",
  messagingChannelId: "9012", liffId: "5678-course", basicId: "@course", destination: `U${"a".repeat(32)}`, accessTokenEnv: "SYNTHETIC_TOKEN",
  channelSecretEnv: "SYNTHETIC_SECRET" }));
vi.mock("@/lib/store-line-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/store-line-config")>()),
  readStoreLineConfigs: () => [lineConfig],
  getConfiguredStoreLine: (idOrSlug: string) => (idOrSlug === lineConfig.storeId || idOrSlug === lineConfig.slug ? lineConfig : null),
}));

// The public sports trial page's own reader (its staging rules live outside this disposable schema); M5 K2.
const sportsTrial = vi.hoisted(() => ({ fail: false, slots: [] as { id: string; name: string; startsAt: string; endsAt: string; price: number; remaining: number }[] }));
vi.mock("@/server/services/sports-public-trial", () => ({ readSportsPublicTrial: async () => {
  if (sportsTrial.fail) throw new Error("trial lookup failed");
  return { store: null, slots: sportsTrial.slots };
} }));

// The music instalment ledger is read only where the store's music workflow is on: off except in its own test.
const musicWorkflow = vi.hoisted(() => ({ on: false }));
vi.mock("@/server/services/music-native-workflow", () => ({ musicNativeWorkflowEnabled: (storeId: string) => musicWorkflow.on && storeId === "ai-course" }));

const enabled = process.env.STORE_AI_WORK_PG_TESTS === "1";
process.env.COURSE_AGREEMENTS_FITNESS_ENABLED = "1";
process.env.DIGITAL_BUTLER_ENCRYPTION_KEY ??= "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
const { prisma } = await import("@/lib/db");
const { coursePrisma } = await import("@/lib/course-db");
const { installDigitalManagerNoticeTable } = await import("./helpers/digital-manager-notice-test-table");
const { installCourseTables } = await import("./helpers/course-test-tables");
const { handleStoreAiLineText } = await import("@/server/services/store-ai-line");
const { defaultAiButlerSettings, aiButlerCapabilitiesColumn, AI_BUTLER_CAPABILITIES, STORE_AI_MODULE_CAPABILITIES } = await import("@/lib/ai-butler-settings");
type AiButlerSettings = import("@/lib/ai-butler-settings").AiButlerSettings;
const { addTaiwanDuration, toLocalDateStr } = await import("@/lib/date-utils");

const STORE = "ai-course", OTHER = "ai-course-other";
const env = { BRAND_AI_ENABLED: "1", OPENAI_API_KEY: "synthetic" };
const replies: string[] = [];
const reply = vi.fn(async (_storeId: string, _token: string, messages: { text?: string }[]) => { replies.push(messages[0].text ?? ""); return { success: true as const }; });
const notify = vi.fn(async () => ({ status: "sent" as const, sentCount: 1, failedCount: 0 }));
const loading = vi.fn(async () => ({ started: true as const }));
let event = 0;
const send = (lineUserId: string, text: string, transport: typeof fetch, extra: { channel?: boolean } = {}) =>
  handleStoreAiLineText({ storeId: STORE, lineUserId, text, replyToken: "rt", webhookEventId: `course-evt-${++event}`, sourceType: "user", env: transport === realModelTransport ? realModelEnv() : env, transport,
    reply: reply as never, notify: notify as never, loading: loading as never,
    ...(extra.channel ? { channel: { channelAccountId: lineConfig.destination, messageId: `m-${event}`, occurredAt: new Date() },
      handoff: async () => "NO_SUPPORT_CHANNEL" as const } : {}) });

// Mocked model usage follows the real request size (~4 bytes per input token), as in store-ai-line.pg.test.ts.
const sized = (output: object[]) => async (_url: unknown, init?: RequestInit) => Response.json({ status: "completed",
  usage: { input_tokens: Math.ceil(Buffer.byteLength(String(init?.body ?? "")) / 4), output_tokens: 40 }, output });
const call = (name: string, args: object, id: string) => sized([{ type: "function_call", name, arguments: JSON.stringify(args), call_id: id }]);
const final = (answer: string, sourceIds: string[]) => sized([{ type: "message", content: [{ type: "output_text",
  text: JSON.stringify({ action: "answer", answer, sourceIds, simulatedAction: "none" }) }] }]);
const body = (transport: ReturnType<typeof vi.fn>, i = 0) => JSON.parse(String(transport.mock.calls[i][1]?.body));
const toolNames = (transport: ReturnType<typeof vi.fn>) => [...new Set(transport.mock.calls.flatMap((c) => (JSON.parse(String(c[1]?.body)).tools ?? []).map((t: { name: string }) => t.name)))].sort();
/** The tool outputs the model saw in the last request, in call order. */
const outputs = (transport: ReturnType<typeof vi.fn>) => (body(transport, transport.mock.calls.length - 1).input as { type?: string; output?: string }[])
  .filter((i) => i.type === "function_call_output").map((i) => JSON.parse(i.output!));
const turnLog = async () => {
  const log = await prisma.storeAiTrialLog.findFirst({ where: { storeId: STORE, channel: "LINE" }, orderBy: { createdAt: "desc" } });
  return { outcome: log!.outcome, ...(log!.diagnostics as { requests?: number; maxInputBytes?: number; failures?: unknown[]; tools?: { name: string; ok: boolean }[]; verifiedCustomer?: boolean }) };
};

const tomorrow = () => addTaiwanDuration(toLocalDateStr(), 1, "DAY");
const at = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`);
let seq = 0;
async function courseSession(storeId: string, opts: { name: string; time: string; date?: string; capacity?: number; audience?: string; visibility?: string;
  cancelled?: boolean; template?: string }) {
  const date = opts.date ?? tomorrow(), id = `s-${++seq}`;
  const templateId = opts.template ?? `t-${storeId}`;
  if (opts.visibility) await coursePrisma.courseTemplate.create({ data: { id: `t-${seq}`, storeId, name: opts.name, durationMinutes: 60, pointCost: 1, capacity: 10,
    visibility: opts.visibility } as never });
  await coursePrisma.courseSession.create({ data: { id, storeId, templateId: opts.visibility ? `t-${seq}` : templateId, roomId: `r-${storeId}`, coachId: "coach-1",
    nameSnapshot: opts.name, startsAt: at(date, opts.time), endsAt: new Date(at(date, opts.time).getTime() + 3_600_000), pointCost: 1,
    capacity: opts.capacity ?? 10, requestKey: id, requestIndex: 0, createdById: "owner-u", bookingAudience: opts.audience ?? "OPEN",
    ...(opts.cancelled ? { cancelledAt: new Date() } : {}) } });
  return id;
}
async function book(sessionId: string, customerId: string, cardId: string | null, storeId = STORE) {
  await coursePrisma.courseBooking.create({ data: { id: `b-${++seq}`, storeId, sessionId, customerId, cardId, operatorUserId: "owner-u", operatorName: "店長",
    customerName: "學員", pointCost: 1, requestKey: `b-${seq}`, status: "RESERVED" } as never });
}

async function seed(opts: { memberEnabled?: boolean } = {}) {
  await prisma.$executeRawUnsafe(`TRUNCATE "Store" CASCADE`);
  await prisma.$executeRawUnsafe(`TRUNCATE "DigitalManagerNotice"`);
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
  for (const table of ["CourseBooking", "CourseCardMember", "CoursePointCard", "CoursePointPlan", "CourseSession", "CourseTemplate", "CourseRoom", "CourseBookingRule",
    "CourseAgreementSetting", "CourseAgreementVersion", "CourseWaitlistSetting", "CoursePurchaseRefund", "CoursePurchase"])
    await prisma.$executeRawUnsafe(`TRUNCATE "${table}" CASCADE`);
  for (const id of [STORE, OTHER]) {
    await prisma.store.create({ data: { id, slug: id, name: id === STORE ? "銀色課程驗收店" : "其他課程店", industryModule: "COURSE", plan: "GROWTH" } });
    await prisma.storeFeatureEntitlement.create({ data: { storeId: id, featureKey: "business.fitness", status: "ENABLED" } });
    await coursePrisma.courseRoom.create({ data: { id: `r-${id}`, storeId: id, name: "A 教室" } });
    await coursePrisma.courseTemplate.create({ data: { id: `t-${id}`, storeId: id, name: "核心訓練", durationMinutes: 60, pointCost: 1, capacity: 10 } });
  }
  await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "ai_butler", status: "ENABLED" } });
  // Every capability saved on, including steamfoot booking work: a course store must never be offered it.
  await prisma.storeAiButlerSetting.create({ data: { storeId: STORE, enabled: true, serviceHours: { mode: "ALWAYS", custom: [] }, knowledge: {},
    capabilities: aiButlerCapabilitiesColumn({ ...defaultAiButlerSettings(),
      capabilities: Object.fromEntries(AI_BUTLER_CAPABILITIES.map((c) => [c.key, true])) as AiButlerSettings["capabilities"] }) } });
  await coursePrisma.courseBookingRule.create({ data: { storeId: STORE, selfBookingEnabled: true, selfLeaveEnabled: false, selfRescheduleEnabled: false, bookingLeadMinutes: 360 } });
  await prisma.user.create({ data: { id: "owner-u", email: "owner@example.invalid", name: "店長", role: "OWNER" } });
  await prisma.staff.create({ data: { id: "coach-1", userId: "owner-u", storeId: STORE, displayName: "林教練", isOwner: true } });
  // A member verified through this store's own LINE login provider.
  await prisma.user.create({ data: { id: "mem-u", email: "mem@example.invalid", name: "陳小美", role: "CUSTOMER", status: "ACTIVE" } });
  await prisma.customer.create({ data: { id: "mem-a", storeId: STORE, name: "陳小美", phone: "0900000002", userId: "mem-u" } });
  await prisma.customerIdentityLink.create({ data: { userId: "mem-u", storeId: STORE, customerId: "mem-a", provider: "line-provider:1234", providerAccountId: "U-course" } });
  if (opts.memberEnabled === false) await prisma.staffMemberLink.create({ data: { userId: "mem-u", storeId: STORE, staffId: "coach-1", courseMemberEnabled: false } as never });
  await prisma.customer.create({ data: { id: "mem-b", storeId: STORE, name: "另一位學員", phone: "0900000003" } });
  await coursePrisma.coursePointPlan.create({ data: { id: "plan-12", storeId: STORE, name: "團課 12 堂", points: 12, price: 4800, validDays: 90, unit: "SESSION" } });
  await coursePrisma.coursePointPlan.create({ data: { id: "plan-staff", storeId: STORE, name: "教練內部方案", points: 1, price: 0, validDays: 30, unit: "SESSION", customerPurchasable: false } });
  await coursePrisma.coursePointCard.create({ data: { id: "card-a", storeId: STORE, planId: "plan-12", nameSnapshot: "團課 12 堂", remaining: 7, unit: "SESSION",
    requestKey: "card-a", expiresAt: at(addTaiwanDuration(toLocalDateStr(), 60, "DAY"), "23:59") } as never });
  await coursePrisma.courseCardMember.create({ data: { cardId: "card-a", storeId: STORE, customerId: "mem-a" } });
  await coursePrisma.coursePointCard.create({ data: { id: "card-b", storeId: STORE, planId: "plan-12", nameSnapshot: "團課 12 堂", remaining: 12, unit: "SESSION", requestKey: "card-b" } as never });
  await coursePrisma.courseCardMember.create({ data: { cardId: "card-b", storeId: STORE, customerId: "mem-b" } });
  const yoga = await courseSession(STORE, { name: "晨間瑜伽", time: "09:00" });
  const full = await courseSession(STORE, { name: "肌力循環", time: "19:00", capacity: 1 });
  await courseSession(STORE, { name: "私人指定課", time: "11:00", audience: "ASSIGNED" });
  await courseSession(STORE, { name: "停課的伸展", time: "13:00", cancelled: true });
  await courseSession(STORE, { name: "內部教練課", time: "15:00", visibility: "PRIVATE" });
  await courseSession(OTHER, { name: "別店的課", time: "10:00" });
  await book(yoga, "mem-a", "card-a");
  await book(full, "mem-b", "card-b");
}

beforeEach(() => { replies.length = 0; reply.mockClear(); notify.mockClear(); loading.mockClear(); });
beforeAll(async () => { if (enabled) { await installDigitalManagerNoticeTable(prisma); await installCourseTables(prisma); } }, 120_000);
afterAll(async () => { if (enabled) { await prisma.$disconnect(); await coursePrisma.$disconnect(); } });

it.skipIf(!enabled)("an unverified LINE user of a course store gets course knowledge and the schedule only, never steamfoot work", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_course_schedule", { date: tomorrow() }, "c1"))
    .mockImplementationOnce(final("明天 09:00 有晨間瑜伽、19:00 有肌力循環（額滿）。", ["tool-course-schedule"]));
  expect(await send("U-guest", "明天有什麼課？", transport)).toBe("REPLIED");
  expect(toolNames(transport)).toEqual(["get_course_catalog", "get_course_schedule", "relay_customer_request"]);
  const knowledge = aiRequestData(body(transport)).approvedKnowledge as { id: string; title: string; text: string }[];
  expect(knowledge.find((s) => s.id === "plans")?.text).toBe("團課 12 堂：NT$4,800，12 堂，購買後 90 天內使用"); // the internal plan is never offered
  expect(knowledge.find((s) => s.id === "booking-rules")?.text).toContain("開課前 360 分鐘");
  expect(knowledge.find((s) => s.id === "booking-rules")?.text).toContain("門市未開放自行請假");
  const capabilities = knowledge.find((s) => s.id === "capabilities")!.text;
  // Steamfoot-only work (no-show credits, late arrival) is never listed for a course store, as authorized or not.
  for (const c of AI_BUTLER_CAPABILITIES.filter((c) => !STORE_AI_MODULE_CAPABILITIES.course.includes(c.key))) expect(capabilities).not.toContain(c.label);
  expect(capabilities).toContain("協助預約改期");
  expect(capabilities).toContain("AI 依門市課程預約規則處理");
  expect(knowledge.find((s) => s.id === "entries")?.text).toContain("https://liff.line.me/5678-course"); // the store's own member entry
  expect(JSON.stringify(knowledge)).not.toContain("首次體驗");
  expect(knowledge.find((s) => s.id === "customer")?.text).toContain("尚未連結本店會員");
  const [schedule] = outputs(transport);
  expect(schedule.classes.map((c: { name: string }) => c.name)).toEqual(["晨間瑜伽", "肌力循環"]); // no assigned, cancelled, private or other-store class
  expect(schedule.classes[0]).toMatchObject({ time: "09:00", endTime: "10:00", coach: "林教練", room: "A 教室", seatsLeft: 9, selfBookable: true });
  expect(schedule.classes[1]).toMatchObject({ seatsLeft: 0, selfBookable: false });
  expect(JSON.stringify(schedule)).not.toContain("另一位學員");
  expect(await turnLog()).toMatchObject({ outcome: "ANSWER", verifiedCustomer: false });
});

it.skipIf(!enabled)("a member verified by the store's own LINE login reads only their own bookings and balance; a lookup changes nothing", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_course_bookings", {}, "c1"))
    .mockImplementationOnce(call("get_my_course_balance", {}, "c2"))
    .mockImplementationOnce(final("您明天 09:00 有晨間瑜伽，團課 12 堂可用 6 堂。", ["tool-my-course-bookings", "tool-my-course-balance"]));
  const before = await coursePrisma.courseBooking.findMany({ orderBy: { id: "asc" } });
  expect(await send("U-course", "我明天有課嗎？還剩幾堂？", transport)).toBe("REPLIED");
  expect(toolNames(transport)).toEqual(["book_appointment", "forget_memory", "get_course_catalog", "get_course_schedule", "get_my_course_balance", "get_my_course_bookings",
    "relay_customer_request", "remember_preference", "report_cannot_attend", "reschedule_booking"]);
  // Every tool schema is valid for the model API's strict mode: each declared property is required (null when unused).
  for (const tool of body(transport).tools as { name: string; parameters: { properties: object; required: string[] } }[])
    expect([tool.name, [...tool.parameters.required].sort()]).toEqual([tool.name, Object.keys(tool.parameters.properties).sort()]);
  const [bookings, balance] = outputs(transport);
  expect(bookings.bookings).toEqual([{ bookingId: expect.stringMatching(/^b-/), date: tomorrow(), weekday: expect.any(String), time: "09:00", endTime: "10:00", className: "晨間瑜伽", coach: "林教練", room: "A 教室" }]);
  expect(bookings.changeRules).toMatchObject({ selfLeave: "門市未開放自行請假，請假由門市處理", selfReschedule: "門市未開放自行改期，改期由門市處理" });
  expect(bookings.changeRules.ai).toContain("轉達門市處理");
  expect(balance.cards).toEqual([{ plan: "團課 12 堂", unit: "堂", remaining: 7, heldForUpcomingClasses: 1, available: 6, usableFor: "近期課表上所有開放自行預約的課程", expiryDate: addTaiwanDuration(toLocalDateStr(), 60, "DAY") }]);
  expect(await coursePrisma.courseBooking.findMany({ orderBy: { id: "asc" } })).toEqual(before);
  expect(await turnLog()).toMatchObject({ outcome: "ANSWER", verifiedCustomer: true, failures: [] });
  expect(replies).toEqual(["您明天 09:00 有晨間瑜伽，團課 12 堂可用 6 堂。"]);
});

it.skipIf(!enabled)("a LINE user id from another provider, or an account whose member role is off, is not a member", async () => {
  await seed();
  // The same LINE user id under the central provider is not this store's login identity.
  await prisma.customerIdentityLink.updateMany({ where: { customerId: "mem-a" }, data: { provider: "line" } });
  const other = vi.fn<typeof fetch>().mockImplementationOnce(final("您好，可以詢問課表與方案。", ["store"]));
  expect(await send("U-course", "我還剩幾堂", other)).toBe("REPLIED");
  expect(toolNames(other)).toEqual(["get_course_catalog", "get_course_schedule", "relay_customer_request"]);
  await seed({ memberEnabled: false });
  const off = vi.fn<typeof fetch>().mockImplementationOnce(final("您好，可以詢問課表與方案。", ["store"]));
  expect(await send("U-course", "我還剩幾堂", off)).toBe("REPLIED");
  expect(toolNames(off)).toEqual(["get_course_catalog", "get_course_schedule", "relay_customer_request"]);
});

it.skipIf(!enabled)("without the online support desk, asking for a person reaches the store as a customer need", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("request_human_support", {}, "c1"))
    .mockImplementationOnce(final("已把您的需求轉給門市人員，門市會再與您聯繫。", ["tool-human-support"]));
  expect(await send("U-course", "我要找真人", transport, { channel: true })).toBe("REPLIED");
  expect(outputs(transport)[0]).toMatchObject({ handedOver: false, requestRecorded: true });
  const request = await prisma.storeCustomerRequest.findFirst({ where: { storeId: STORE } });
  expect(request).toMatchObject({ customerId: "mem-a", category: "OTHER", status: "PENDING" });
  expect(request!.summary).toContain("顧客希望由門市人員聯繫");
  expect(await prisma.$queryRaw`SELECT count(*)::int AS n FROM public."DigitalManagerNotice" WHERE "storeId"=${STORE} AND "eventType"='CUSTOMER_REQUEST' AND "handledAt" IS NULL`).toEqual([{ n: 1 }]);
  expect(notify).toHaveBeenCalledTimes(1);
});

// Codex #1673: the AI follows the same member booking window the booking service enforces, and a member with more
// than ten upcoming classes is told more remain and can read them from a later date.
it.skipIf(!enabled)("schedule follows the member booking window; a long booking list is paged, never silently cut", async () => {
  await seed();
  const far = addTaiwanDuration(toLocalDateStr(), 30, "DAY");
  await courseSession(STORE, { name: "月底瑜伽", time: "09:00", date: far });
  for (let i = 0; i < 11; i++) await book(await courseSession(STORE, { name: `週課${i + 1}`, time: "18:00", date: addTaiwanDuration(toLocalDateStr(), 2 + i * 3, "DAY") }), "mem-a", "card-a");
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_course_schedule", { date: far }, "c1"))
    .mockImplementationOnce(call("get_my_course_bookings", {}, "c2"))
    .mockImplementationOnce(final("月底的課還沒開放預約；您還有更多課程。", ["tool-course-schedule"]));
  expect(await send("U-course", "下個月底有課嗎？我排了哪些課？", transport)).toBe("REPLIED");
  const knowledge = aiRequestData(body(transport)).approvedKnowledge as { id: string; text: string }[];
  expect(knowledge.find((s) => s.id === "booking-rules")?.text).toContain("會員可自行預約未來 14 天內的課程");
  const [schedule, page1] = outputs(transport);
  // Default 14-day window: the class 30 days away has seats but is not yet open, as the member portal shows.
  expect(schedule.classes).toEqual([expect.objectContaining({ name: "月底瑜伽", seatsLeft: 10, selfBookable: false, notOpenYet: true })]);
  expect(schedule.selfBookingRule).toContain("未來 14 天內");
  expect(page1.bookings).toHaveLength(10);
  // Tomorrow's seeded class and 週課1–9 fill the first page; 週課10 (day 29) and 週課11 (day 32) remain.
  expect(page1).toMatchObject({ more: true, nextCursor: expect.stringMatching(/^\d+\.b-\d+$/) });
  const next = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_course_bookings", { cursor: page1.nextCursor }, "c1"))
    .mockImplementationOnce(final("之後還有週課10、週課11。", ["tool-my-course-bookings"]));
  expect(await send("U-course", "後面還有哪些課？", next)).toBe("REPLIED");
  const [page2] = outputs(next);
  expect(page2.bookings.map((b: { className: string }) => b.className)).toEqual(["週課10", "週課11"]);
  expect(page2.more).toBeUndefined();
  // A configured opening time keeps every class closed until then.
  await prisma.shopConfig.create({ data: { storeId: STORE, bookingOpensAt: new Date(Date.now() + 86_400_000) } });
  const closed = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_course_schedule", { date: tomorrow() }, "c1"))
    .mockImplementationOnce(final("目前尚未開放預約。", ["tool-course-schedule"]));
  expect(await send("U-guest", "明天有課嗎", closed)).toBe("REPLIED");
  const [tomorrowClasses] = outputs(closed);
  expect(tomorrowClasses.classes.every((c: { selfBookable: boolean; notOpenYet?: boolean }) => !c.selfBookable && c.notOpenYet)).toBe(true);
  expect(tomorrowClasses.selfBookingRule).toContain("開放前無法自行預約");
});

// Codex #1673: more than ten bookings at one class time (the member booked for family and companions) are all
// reachable through the booking-level cursor, and a companion booking names the companion.
it.skipIf(!enabled)("bookings at one class time page through a booking-level cursor; companions keep their names", async () => {
  await seed();
  const big = await courseSession(STORE, { name: "親子團課", time: "10:00", date: addTaiwanDuration(toLocalDateStr(), 3, "DAY"), capacity: 30 });
  for (let i = 1; i <= 12; i++) await coursePrisma.courseBooking.create({ data: { id: `b-comp-${String(i).padStart(2, "0")}`, storeId: STORE, sessionId: big,
    customerId: null, reserverCustomerId: "mem-a", cardId: "card-a", companionIndex: i, operatorUserId: "mem-u", operatorName: "陳小美",
    customerName: `同行者${i}`, pointCost: 1, requestKey: `b-comp-${i}`, status: "RESERVED" } as never });
  const seen: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 3; page++) {
    const transport = vi.fn<typeof fetch>()
      .mockImplementationOnce(call("get_my_course_bookings", cursor ? { cursor } : {}, "c1"))
      .mockImplementationOnce(final("已查好您的課程。", ["tool-my-course-bookings"]));
    expect(await send("U-course", `第${page + 1}批課程`, transport)).toBe("REPLIED");
    const [result] = outputs(transport);
    seen.push(...result.bookings.map((b: { className: string; learner?: string }) => `${b.className}:${b.learner ?? "本人"}`));
    cursor = result.nextCursor;
    if (!result.more) break;
  }
  // Tomorrow's own class plus all twelve companions, each exactly once, then the list ends.
  expect(seen).toEqual(["晨間瑜伽:本人", ...Array.from({ length: 12 }, (_, i) => `親子團課:同行者${i + 1}`)]);
  expect(cursor).toBeUndefined();
});

// Codex #1673: a class stopped by the teacher's leave or a released slot is never offered as bookable.
it.skipIf(!enabled)("a class stopped by teacher leave or a released slot is shown as stopped, never bookable", async () => {
  await seed();
  const leave = await courseSession(STORE, { name: "教師請假的課", time: "12:00" });
  const released = await courseSession(STORE, { name: "已釋出的課", time: "17:00" });
  await coursePrisma.courseSession.update({ where: { id: leave }, data: { teacherAttendance: "LEAVE" } as never });
  await coursePrisma.courseSession.update({ where: { id: released }, data: { releasedAt: new Date() } });
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_course_schedule", { date: tomorrow() }, "c1"))
    .mockImplementationOnce(final("12:00 與 17:00 的課停課。", ["tool-course-schedule"]));
  expect(await send("U-guest", "明天有什麼課？", transport)).toBe("REPLIED");
  const [schedule] = outputs(transport);
  const byName = Object.fromEntries(schedule.classes.map((c: { name: string }) => [c.name, c]));
  expect(byName["教師請假的課"]).toMatchObject({ stopped: true, selfBookable: false });
  expect(byName["已釋出的課"]).toMatchObject({ stopped: true, selfBookable: false });
  expect(byName["教師請假的課"].seatsLeft).toBeUndefined();
  expect(byName["晨間瑜伽"]).toMatchObject({ selfBookable: true });
  expect(byName["晨間瑜伽"].stopped).toBeUndefined();
});

// Codex #1673: a music plan's validity starts with the first lesson, in the plan list and in a member's balance.
it.skipIf(!enabled)("music: plan validity and an unactivated card count from the first lesson, never a placeholder date", async () => {
  await seed();
  await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "business.music", status: "ENABLED" } });
  await coursePrisma.coursePointCard.create({ data: { id: "card-music", storeId: STORE, planId: "plan-12", nameSnapshot: "鋼琴 10 堂", remaining: 10, unit: "SESSION",
    requestKey: "card-music", musicValidityDays: 120, expiresAt: new Date("2099-12-31T15:59:59Z") } as never });
  await coursePrisma.courseCardMember.create({ data: { cardId: "card-music", storeId: STORE, customerId: "mem-a" } });
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_course_balance", {}, "c1"))
    .mockImplementationOnce(final("鋼琴 10 堂可用 10 堂，首堂上課起算 120 天。", ["tool-my-course-balance"]));
  expect(await send("U-course", "我的鋼琴課期限到什麼時候？", transport)).toBe("REPLIED");
  const knowledge = aiRequestData(body(transport)).approvedKnowledge as { id: string; text: string }[];
  expect(knowledge.find((s) => s.id === "plans")?.text).toBe("團課 12 堂：NT$4,800，12 堂，首堂上課起算 90 天內使用");
  const [balance] = outputs(transport);
  const piano = balance.cards.find((c: { plan: string }) => c.plan === "鋼琴 10 堂");
  expect(piano).toMatchObject({ expiryDate: "首堂上課起算 120 天" });
  expect(JSON.stringify(balance)).not.toContain("2099");
});

// Every course source at its cap (30 purchasable plans, introduction and announcements at their caps), 30 classes in
// a day, 10 upcoming bookings, 10 cards, five open requests, memories and a full context: three course lookups and a
// deferred-knowledge read still answer with at least 12,000 bytes to spare.
it.skipIf(!enabled)("capacity: a course member's worst-case turn fits the budgets", async () => {
  const { aiModelProfile, requestInputBytesCeiling } = await import("@/server/services/ai-model-profiles");
  const ceiling = requestInputBytesCeiling(aiModelProfile("gpt-6-luna"));
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  const { relayCustomerRequest } = await import("@/server/services/store-customer-requests");
  await seed();
  for (let i = 1; i <= 29; i++) await coursePrisma.coursePointPlan.create({ data: { storeId: STORE, name: `方案${i}：核心肌群與體態雕塑團體課程組合`, points: i, price: 1000 + i * 100, validDays: 180, unit: "SESSION" } });
  await prisma.storeDigitalButlerFlow.create({ data: { id: "flow-c", storeId: STORE, name: "門市流程", status: "PUBLISHED", enabled: true } });
  await prisma.digitalButlerFlowVersion.create({ data: { id: "flow-c-v1", storeId: STORE, flowId: "flow-c", version: 1, definition: {}, publishedAt: new Date() } });
  await prisma.storeDigitalButlerFlow.update({ where: { id: "flow-c" }, data: { currentPublishedVersionId: "flow-c-v1" } });
  await prisma.digitalButlerStep.create({ data: { storeId: STORE, flowVersionId: "flow-c-v1", stepKey: "intro", position: 1, type: "TEXT",
    config: { text: "小班制團體課程，依學員程度循序漸進安排動作與強度。".repeat(170) } } });
  const day = addTaiwanDuration(toLocalDateStr(), 2, "DAY");
  for (let i = 0; i < 30; i++) {
    const id = await courseSession(STORE, { name: `第${i + 1}堂：核心肌群強化與體態雕塑進階團課`, time: `${String(6 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`, date: day });
    if (i < 10) await book(id, "mem-a", "card-a"); // 11 upcoming bookings: the lookup returns 10 and says more remain
  }
  for (let i = 0; i < 9; i++) {
    await coursePrisma.coursePointCard.create({ data: { id: `card-x${i}`, storeId: STORE, planId: "plan-12", nameSnapshot: `方案${i}：核心肌群與體態雕塑團體課程組合`,
      remaining: 20, unit: "SESSION", requestKey: `card-x${i}`, expiresAt: at(addTaiwanDuration(toLocalDateStr(), 90, "DAY"), "23:59") } as never });
    await coursePrisma.courseCardMember.create({ data: { cardId: `card-x${i}`, storeId: STORE, customerId: "mem-a" } });
  }
  for (let n = 0; n < 5; n++) await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-course"),
    member: { customerId: "mem-a", userId: "mem-u", name: "陳小美" }, category: "SPECIAL_REQUEST", summary: `需求${n}：${"希望門市協助安排靠窗位置與較安靜的時段".repeat(9)}`.slice(0, 200), notify: notify as never });
  const memoryAt = new Date();
  await prisma.storeAiCustomerMemory.createMany({ data: ["preferred_name", "communication"].map((key) => ({
    storeId: STORE, customerId: "mem-a", key, value: "平日晚上七點後與家人一起前來".repeat(5).slice(0, 20), sourceTurnAt: memoryAt, lastUsedAt: memoryAt,
    expiresAt: new Date(Date.now() + 86_400_000) })) });
  for (let n = 0; n < 3; n++) await send("U-course", `第${n}題：${"想了解團體課程的流程與注意事項".repeat(40)}`.slice(0, 500), vi.fn<typeof fetch>(final("好的，".repeat(250).slice(0, 500), ["store"])));
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_store_knowledge", { topics: ["store-intro"] }, "c0"))
    .mockImplementationOnce(call("get_my_course_bookings", {}, "c1"))
    .mockImplementationOnce(call("get_course_schedule", { date: day }, "c2"))
    .mockImplementationOnce(call("get_my_course_balance", {}, "c3"))
    .mockImplementationOnce(final("已查好您的課程、當天課表與剩餘堂數。", ["tool-my-course-bookings"]));
  expect(await send("U-course", "我後天的課、後天課表和剩幾堂？", transport)).toBe("REPLIED");
  const [, bookings, schedule, balance] = outputs(transport);
  expect(bookings.bookings).toHaveLength(10);
  expect(bookings).toMatchObject({ more: true, nextCursor: expect.stringMatching(/^\d+\.b-\d+$/) });
  expect(schedule.classes).toHaveLength(30);
  expect(balance.cards).toHaveLength(10);
  const t = await turnLog();
  expect(t).toMatchObject({ outcome: "ANSWER", requests: 5, failures: [] });
  expect(t.tools!.every((x) => x.ok)).toBe(true);
  // Headroom under the per-request ceiling for the rest of a turn's tool budget. Measured 2026-12-07 (AI Native M3):
  // the full 6 queries + 2 operations with this data (two 8-item compound relays) grows the largest request by about
  // 4.4 KB (music 4.7 KB); 10,500 keeps more than twice that. The relay tool's operations schema took 1.4 KB of the
  // earlier 11,900 (product decision on #1712: smallest reserve change, no ceiling change).
  expect(t.maxInputBytes! + 10_500).toBeLessThanOrEqual(ceiling);
  console.info(JSON.stringify({ courseCapacity: { maxInputBytes: t.maxInputBytes, ceiling } }));
});

// P2-2: a verified member's own course booking work runs through the member portal's own actions, as that member.
const rule = (data: { selfBookingEnabled?: boolean; selfLeaveEnabled?: boolean; selfRescheduleEnabled?: boolean; cancellationLeadMinutes?: number; bookingLeadMinutes?: number }) =>
  coursePrisma.courseBookingRule.update({ where: { storeId: STORE }, data });
const ownBooking = async (sessionId?: string) => (await coursePrisma.courseBooking.findFirst({ where: { storeId: STORE, customerId: "mem-a", ...(sessionId ? { sessionId } : {}) },
  orderBy: { createdAt: "desc" } }))!;

it.skipIf(!enabled)("P2-2: self-service the store has not opened is relayed to the store; the booking stays", async () => {
  await seed(); // the seeded rule: self-leave and self-reschedule closed
  const booking = await ownBooking();
  const later = await courseSession(STORE, { name: "晨間瑜伽", time: "09:00", date: addTaiwanDuration(toLocalDateStr(), 3, "DAY") });
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_course_bookings", {}, "c1"))
    .mockImplementationOnce(call("report_cannot_attend", { bookingId: booking.id, confirm: true }, "c2"))
    .mockImplementationOnce(call("relay_customer_request", { authorization: { basis: "staff_followup", consentQuote: null }, category: "OTHER", summary: "明天 09:00 晨間瑜伽想請假", preferredDate: tomorrow(), people: null, updatesRequestId: null }, "c3"))
    .mockImplementationOnce(final("門市目前未開放自行請假與改期，已把您的需求轉給門市，門市確認後會回覆您。", ["tool-customer-request"]));
  expect(await send("U-course", "明天的瑜伽我想請假", transport)).toBe("REPLIED");
  // Rescheduling the store has not opened is relayed the same way.
  const move = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_course_bookings", {}, "c0"))
    .mockImplementationOnce(call("reschedule_booking", { bookingId: booking.id, date: addTaiwanDuration(toLocalDateStr(), 3, "DAY"), time: "09:00", confirm: true }, "c1"))
    .mockImplementationOnce(final("門市目前未開放自行改期，需要我幫您轉達門市嗎？", ["tool-booking-change"]));
  expect(await send("U-course", "那改到三天後同時間呢", move)).toBe("REPLIED");
  expect(outputs(move)[1]).toMatchObject({ executed: false, error: "SELF_SERVICE_CLOSED", relayNeeded: true });
  const [, leave, relayed] = outputs(transport);
  expect(leave).toMatchObject({ executed: false, error: "SELF_SERVICE_CLOSED", relayNeeded: true, action: "CANCEL" });
  expect(relayed).toMatchObject({ requestRecorded: true });
  expect((await coursePrisma.courseBooking.findUnique({ where: { id: booking.id } }))!.status).toBe("RESERVED");
  expect(await coursePrisma.courseBooking.count({ where: { sessionId: later } })).toBe(0);
  expect(await prisma.storeCustomerRequest.findFirst({ where: { storeId: STORE } })).toMatchObject({ customerId: "mem-a", status: "PENDING" });
  expect(await turnLog()).toMatchObject({ outcome: "ANSWER", failures: [] });
});

it.skipIf(!enabled)("P2-2 fitness: book, reschedule and cancel run as the member through the portal's actions, in this store only", async () => {
  await seed();
  await rule({ selfLeaveEnabled: true, selfRescheduleEnabled: true, bookingLeadMinutes: 60, cancellationLeadMinutes: 120 });
  requestHeaders.slug = OTHER; // a stray LIFF store header never moves the verified member
  try {
    await courseSession(STORE, { name: "晨間瑜伽", time: "10:00", date: addTaiwanDuration(toLocalDateStr(), 3, "DAY") });
    await courseSession(STORE, { name: "晨間瑜伽", time: "10:00", date: addTaiwanDuration(toLocalDateStr(), 4, "DAY") });
    const book = vi.fn<typeof fetch>()
      .mockImplementationOnce(call("get_course_schedule", { date: addTaiwanDuration(toLocalDateStr(), 3, "DAY") }, "c1"))
      .mockImplementationOnce(call("book_appointment", { date: addTaiwanDuration(toLocalDateStr(), 3, "DAY"), time: "10:00", className: null, planId: null, confirm: true }, "c2"))
      .mockImplementationOnce(final("已為您預約好晨間瑜伽。", ["tool-booking-change"]));
    expect(await send("U-course", "幫我預約三天後早上十點的瑜伽", book)).toBe("REPLIED");
    const [schedule, booked] = outputs(book);
    expect(schedule.classes.find((c: { time: string }) => c.time === "10:00")).toMatchObject({ name: "晨間瑜伽", selfBookable: true });
    expect(booked).toMatchObject({ executed: true, className: "晨間瑜伽", time: "10:00", people: 1, plan: "團課 12 堂" });
    const created = await ownBooking();
    expect(created).toMatchObject({ id: booked.bookingId, storeId: STORE, status: "RESERVED", cardId: "card-a", operatorUserId: "mem-u" });
    expect(replies.at(-1)).toBe("已為您預約好晨間瑜伽。");

    const move = vi.fn<typeof fetch>()
      .mockImplementationOnce(call("get_my_course_bookings", {}, "c1"))
      .mockImplementationOnce(call("reschedule_booking", { bookingId: created.id, date: addTaiwanDuration(toLocalDateStr(), 4, "DAY"), time: "10:00", confirm: true }, "c2"))
      .mockImplementationOnce(final("已為您改期到隔天同一時間。", ["tool-booking-change"]));
    expect(await send("U-course", "那堂改到隔天同時間", move)).toBe("REPLIED");
    const [, moved] = outputs(move);
    expect(moved).toMatchObject({ executed: true, people: 1, from: { time: "10:00" }, to: { time: "10:00", date: addTaiwanDuration(toLocalDateStr(), 4, "DAY") } });
    expect((await coursePrisma.courseBooking.findUnique({ where: { id: created.id } }))!.status).toBe("CANCELLED");
    const next = await ownBooking();
    expect(next).toMatchObject({ id: moved.bookingId, status: "RESERVED", cardId: "card-a" });

    const cancel = vi.fn<typeof fetch>()
      .mockImplementationOnce(call("get_my_course_bookings", {}, "c1"))
      .mockImplementationOnce(call("report_cannot_attend", { bookingId: next.id, confirm: true }, "c2"))
      .mockImplementationOnce(final("已為您取消這堂課。", ["tool-booking-change"]));
    expect(await send("U-course", "那堂我不能去了，幫我取消", cancel)).toBe("REPLIED");
    expect(outputs(cancel)[1]).toMatchObject({ executed: true, people: 1, action: "CANCEL" });
    expect((await coursePrisma.courseBooking.findUnique({ where: { id: next.id } }))!.status).toBe("CANCELLED");
    expect(await coursePrisma.courseBooking.count({ where: { storeId: OTHER, customerId: "mem-a" } })).toBe(0);
    expect(await turnLog()).toMatchObject({ outcome: "ANSWER", failures: [] });
  } finally { requestHeaders.slug = null; }
});

// Codex #1678: same-named classes at one time cannot be chosen by name; booking is relayed, not guessed.
it.skipIf(!enabled)("P2-2: booking among same-named classes at one time is relayed to the store", async () => {
  await seed();
  await rule({ selfLeaveEnabled: true, cancellationLeadMinutes: 120 });
  const date = addTaiwanDuration(toLocalDateStr(), 3, "DAY");
  await courseSession(STORE, { name: "晨間瑜伽", time: "10:00", date });
  await courseSession(STORE, { name: "晨間瑜伽", time: "10:00", date });
  const before = await coursePrisma.courseBooking.count({ where: { storeId: STORE, customerId: "mem-a" } });
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("book_appointment", { date, time: "10:00", className: "晨間瑜伽", planId: null, confirm: true }, "c1"))
    .mockImplementationOnce(final("這個時間有兩堂同名課程，需要門市協助安排。", ["tool-booking-change"]));
  expect(await send("U-course", "三天後早上十點的晨間瑜伽幫我預約", transport)).toBe("REPLIED");
  expect(outputs(transport)[0]).toMatchObject({ executed: false, error: "CLASS_CHOICE_NEEDED", relayNeeded: true });
  expect(await coursePrisma.courseBooking.count({ where: { storeId: STORE, customerId: "mem-a" } })).toBe(before);
});

// Codex #1678: two classes of the same course at the new time (other coach or room) are never chosen for the member.
it.skipIf(!enabled)("P2-2: a reschedule with several same-course classes at the new time is relayed, not guessed", async () => {
  await seed();
  await rule({ selfLeaveEnabled: true, selfRescheduleEnabled: true, cancellationLeadMinutes: 120 });
  const date = addTaiwanDuration(toLocalDateStr(), 3, "DAY");
  await courseSession(STORE, { name: "晨間瑜伽", time: "09:00", date });
  await courseSession(STORE, { name: "晨間瑜伽", time: "09:00", date });
  const booking = await ownBooking();
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_course_bookings", {}, "c1"))
    .mockImplementationOnce(call("reschedule_booking", { bookingId: booking.id, date, time: "09:00", confirm: true }, "c2"))
    .mockImplementationOnce(final("這個時間有兩堂同樣的課，需要門市協助安排。", ["tool-booking-change"]));
  expect(await send("U-course", "明天的課改到三天後早上九點", transport)).toBe("REPLIED");
  expect(outputs(transport)[1]).toMatchObject({ executed: false, error: "CLASS_CHOICE_NEEDED", relayNeeded: true });
  expect(await coursePrisma.courseBooking.findUnique({ where: { id: booking.id } })).toMatchObject({ status: "RESERVED", sessionId: booking.sessionId });
});

it.skipIf(!enabled)("P2-2: after the cancellation cutoff a new booking needs the member's confirmation; a leave is relayed; others' bookings are unreachable", async () => {
  await seed();
  await rule({ selfLeaveEnabled: true, selfRescheduleEnabled: true, bookingLeadMinutes: 0, cancellationLeadMinutes: 4 * 24 * 60 });
  const soon = await courseSession(STORE, { name: "晚間核心", time: "20:00", date: addTaiwanDuration(toLocalDateStr(), 2, "DAY") });
  const soonArgs = { date: addTaiwanDuration(toLocalDateStr(), 2, "DAY"), time: "20:00", className: "核心", planId: null, confirm: true };
  const ask = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("book_appointment", soonArgs, "c1"))
    .mockImplementationOnce(final("這堂課已過取消截止時間，預約後無法自行取消，請問確認要預約嗎？", ["tool-booking-change"]));
  expect(await send("U-course", "幫我預約後天晚上八點的核心課", ask)).toBe("REPLIED");
  expect(outputs(ask)[0]).toMatchObject({ executed: false, needsCustomerConfirmation: true });
  expect(await coursePrisma.courseBooking.count({ where: { sessionId: soon } })).toBe(0);
  const confirm = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("book_appointment", soonArgs, "c1"))
    .mockImplementationOnce(final("已為您預約。", ["tool-booking-change"]));
  expect(await send("U-course", "確認", confirm)).toBe("REPLIED");
  expect(outputs(confirm)[0]).toMatchObject({ executed: true });
  expect(await coursePrisma.courseBooking.count({ where: { sessionId: soon, status: "RESERVED" } })).toBe(1);

  const yoga = await ownBooking(); // the newest is the class just booked; leave targets tomorrow's class
  const tomorrowClass = (await coursePrisma.courseBooking.findFirst({ where: { customerId: "mem-a", NOT: { id: yoga.id } } }))!;
  const other = (await coursePrisma.courseBooking.findFirst({ where: { customerId: "mem-b" } }))!;
  const leave = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_course_bookings", {}, "c1"))
    .mockImplementationOnce(call("report_cannot_attend", { bookingId: tomorrowClass.id, confirm: true }, "c2"))
    .mockImplementationOnce(call("report_cannot_attend", { bookingId: other.id, confirm: true }, "c3"))
    .mockImplementationOnce(final("明天的課已過請假截止時間，需要門市協助。", ["tool-booking-change"]));
  expect(await send("U-course", "明天的課我不能去", leave)).toBe("REPLIED");
  const [, late, foreign] = outputs(leave);
  expect(late).toMatchObject({ executed: false, error: "CUTOFF_PASSED", relayNeeded: true });
  expect(foreign).toMatchObject({ executed: false, error: "BOOKING_NOT_FOUND" });
  expect((await coursePrisma.courseBooking.findUnique({ where: { id: other.id } }))!.status).toBe("RESERVED");
  expect((await coursePrisma.courseBooking.findUnique({ where: { id: tomorrowClass.id } }))!.status).toBe("RESERVED");
});

// Codex #1678: a preview (confirm false) carries the same consequence a later confirmation covers.
it.skipIf(!enabled)("P2-2 music: a reschedule preview into a group lesson discloses that a later leave still debits", async () => {
  await seed();
  await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "business.music", status: "ENABLED" } });
  await coursePrisma.courseTemplate.update({ where: { id: `t-${STORE}` }, data: { classType: "GROUP" } });
  await rule({ selfLeaveEnabled: true, selfRescheduleEnabled: true, cancellationLeadMinutes: 0 });
  const date = addTaiwanDuration(toLocalDateStr(), 3, "DAY");
  await courseSession(STORE, { name: "團體樂理", time: "09:00", date });
  const booking = await ownBooking();
  const args = { bookingId: booking.id, date, time: "09:00" };
  const preview = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_course_bookings", {}, "c0"))
    .mockImplementationOnce(call("reschedule_booking", { ...args, confirm: false }, "c1"))
    .mockImplementationOnce(final("改到三天後同時間；團體課改期後若請假仍會扣 1 堂，請問確認嗎？", ["tool-booking-change"]));
  expect(await send("U-course", "明天的課改到三天後同時間", preview)).toBe("REPLIED");
  expect(outputs(preview)[1]).toMatchObject({ executed: false, preview: true, consequence: expect.stringContaining("仍會扣 1 堂") });
  const confirm = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_course_bookings", {}, "c0"))
    .mockImplementationOnce(call("reschedule_booking", { ...args, confirm: true }, "c1"))
    .mockImplementationOnce(final("已為您改期。", ["tool-booking-change"]));
  expect(await send("U-course", "確認", confirm)).toBe("REPLIED");
  expect(outputs(confirm)[1]).toMatchObject({ executed: true });
});

it.skipIf(!enabled)("P2-2 music: a group-lesson leave that still debits runs only after the member confirms", async () => {
  await seed();
  await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "business.music", status: "ENABLED" } });
  await coursePrisma.courseTemplate.update({ where: { id: `t-${STORE}` }, data: { classType: "GROUP" } });
  await rule({ selfLeaveEnabled: true, cancellationLeadMinutes: 0 });
  const booking = await ownBooking();
  const ask = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_course_bookings", {}, "c0"))
    .mockImplementationOnce(call("report_cannot_attend", { bookingId: booking.id, confirm: true }, "c1"))
    .mockImplementationOnce(final("團體課請假仍會扣 1 堂，不提供補課，請問確認請假嗎？", ["tool-booking-change"]));
  expect(await send("U-course", "明天的課我要請假", ask)).toBe("REPLIED");
  expect(outputs(ask)[1]).toMatchObject({ executed: false, needsCustomerConfirmation: true, action: "LEAVE", outcome: expect.stringContaining("團體課請假仍會扣 1 堂") });
  expect((await coursePrisma.courseBooking.findUnique({ where: { id: booking.id } }))!.status).toBe("RESERVED");
  const confirm = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_course_bookings", {}, "c0"))
    .mockImplementationOnce(call("report_cannot_attend", { bookingId: booking.id, confirm: true }, "c1"))
    .mockImplementationOnce(final("已為您請假。", ["tool-booking-change"]));
  expect(await send("U-course", "確認請假", confirm)).toBe("REPLIED");
  const [, done] = outputs(confirm);
  expect(done).toMatchObject({ executed: true, action: "LEAVE" });
  expect((await coursePrisma.courseBooking.findUnique({ where: { id: booking.id } }))!.status).not.toBe("RESERVED");
  expect(replies.at(-1)).toBe("已為您請假。");
});

it.skipIf(!enabled)("P2-2: with several usable plans the member chooses one; the portal's action books with it", async () => {
  await seed();
  await rule({ selfLeaveEnabled: true });
  await coursePrisma.coursePointCard.create({ data: { id: "card-a2", storeId: STORE, planId: "plan-12", nameSnapshot: "晨間 10 堂", remaining: 10, unit: "SESSION",
    requestKey: "card-a2", expiresAt: at(addTaiwanDuration(toLocalDateStr(), 90, "DAY"), "23:59") } as never });
  await coursePrisma.courseCardMember.create({ data: { cardId: "card-a2", storeId: STORE, customerId: "mem-a" } });
  const date = addTaiwanDuration(toLocalDateStr(), 3, "DAY");
  await courseSession(STORE, { name: "晨間瑜伽", time: "08:00", date });
  const args = { date, time: "08:00", className: null, confirm: true };
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("book_appointment", { ...args, planId: null }, "c1"))
    .mockImplementationOnce(call("book_appointment", { ...args, planId: "card-a2" }, "c2"))
    .mockImplementationOnce(final("已為您預約，使用晨間 10 堂。", ["tool-booking-change"]));
  expect(await send("U-course", "三天後早上八點的瑜伽幫我用晨間 10 堂預約", transport)).toBe("REPLIED");
  const [choose, booked] = outputs(transport);
  expect(choose).toMatchObject({ executed: false, error: "PLAN_CHOICE_NEEDED" });
  expect(choose.plans.map((p: { planId: string }) => p.planId).sort()).toEqual(["card-a", "card-a2"]);
  expect(booked).toMatchObject({ executed: true, plan: "晨間 10 堂" });
  expect(await ownBooking()).toMatchObject({ cardId: "card-a2", status: "RESERVED" });
});

// #5219 S16: a class is often named differently from its course; eligibility is the booking's own rule, never a name.
it.skipIf(!enabled)("a plan's usable classes and the plans offered for a class follow the booking's own eligibility", async () => {
  await seed();
  await rule({ selfLeaveEnabled: true });
  await coursePrisma.courseTemplate.create({ data: { id: "t-pilates", storeId: STORE, name: "皮拉提斯", durationMinutes: 60, pointCost: 1, capacity: 10 } });
  const expiresAt = at(addTaiwanDuration(toLocalDateStr(), 7, "DAY"), "23:59");
  for (const [id, templateIds] of [["card-core", [`t-${STORE}`]], ["card-pilates", ["t-pilates"]]] as const) {
    await coursePrisma.coursePointCard.create({ data: { id, storeId: STORE, planId: "plan-12", nameSnapshot: id, remaining: 1, unit: "SESSION", templateIds: [...templateIds],
      requestKey: id, expiresAt } as never });
    await coursePrisma.courseCardMember.create({ data: { cardId: id, storeId: STORE, customerId: "mem-a" } });
  }
  const date = addTaiwanDuration(toLocalDateStr(), 3, "DAY"), late = addTaiwanDuration(toLocalDateStr(), 9, "DAY");
  await courseSession(STORE, { name: "肌力循環", time: "17:00", date });
  await courseSession(STORE, { name: "墊上核心", time: "17:00", date: late, template: "t-pilates" });
  const ask = (day: string, planId: string | null = null) => call("book_appointment", { date: day, time: "17:00", className: null, planId, confirm: false }, `b-${day}-${planId}`);
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_course_balance", {}, "c1"))
    .mockImplementationOnce(ask(date))
    .mockImplementationOnce(ask(date, "card-pilates"))
    .mockImplementationOnce(final("肌力循環可以使用這張方案，請問要預約嗎？", ["tool-my-course-balance"]));
  expect(await send("U-course", "我的補課券可以上肌力循環嗎？", transport)).toBe("REPLIED");
  const [balance, choose, wrong] = outputs(transport);
  const usable = (plan: string) => balance.cards.find((c: { plan: string }) => c.plan === plan).usableFor;
  expect(usable("card-core")).toContain("肌力循環");
  expect(usable("card-core")).not.toContain("墊上核心");
  // Its only class starts after the card expires, and the other classes are another course.
  expect(usable("card-pilates")).toEqual(expect.stringContaining("需由門市確認"));
  for (const choice of [choose, wrong]) {
    expect(choice).toMatchObject({ executed: false, error: "PLAN_CHOICE_NEEDED" });
    expect(choice.plans.map((p: { planId: string }) => p.planId).sort()).toEqual(["card-a", "card-core"]);
  }
  const later = vi.fn<typeof fetch>().mockImplementationOnce(ask(late))
    .mockImplementationOnce(final("可以使用團課 12 堂，請問要預約嗎？", ["tool-booking-change"]));
  expect(await send("U-course", "那墊上核心呢？", later)).toBe("REPLIED");
  expect(outputs(later)[0]).toMatchObject({ executed: false, plan: "團課 12 堂" });
});

// Codex #1678: booking into a music group lesson is not freely reversible (a later leave still debits), and a
// server-issued makeup card id (with a colon) is a valid plan choice.
it.skipIf(!enabled)("P2-2 music: booking a group lesson needs confirmation; a makeup card id is a valid plan choice", async () => {
  await seed();
  await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "business.music", status: "ENABLED" } });
  await coursePrisma.courseTemplate.update({ where: { id: `t-${STORE}` }, data: { classType: "GROUP" } });
  await rule({ selfLeaveEnabled: true, cancellationLeadMinutes: 0 });
  await coursePrisma.coursePointCard.create({ data: { id: "music-leave-card:b-1", storeId: STORE, planId: "plan-12", nameSnapshot: "補課 1 堂", remaining: 1, unit: "SESSION",
    requestKey: "music-leave-card:b-1", expiresAt: at(addTaiwanDuration(toLocalDateStr(), 90, "DAY"), "23:59") } as never });
  await coursePrisma.courseCardMember.create({ data: { cardId: "music-leave-card:b-1", storeId: STORE, customerId: "mem-a" } });
  const date = addTaiwanDuration(toLocalDateStr(), 3, "DAY");
  const lesson = await courseSession(STORE, { name: "團體樂理", time: "08:00", date });
  // Codex: a lesson card is debited 1 lesson even when the class is priced at 3 points.
  await coursePrisma.courseSession.update({ where: { id: lesson }, data: { pointCost: 3 } });
  const args = { date, time: "08:00", className: null, planId: "music-leave-card:b-1", confirm: true };
  const ask = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("book_appointment", args, "c1"))
    .mockImplementationOnce(final("這是團體課，預約後若請假仍會扣 1 堂，請問確認預約嗎？", ["tool-booking-change"]));
  expect(await send("U-course", "三天後早上八點的團體樂理用補課堂數預約", ask)).toBe("REPLIED");
  expect(outputs(ask)[0]).toMatchObject({ executed: false, needsCustomerConfirmation: true, plan: "補課 1 堂", leaveRule: expect.stringContaining("仍會扣 1 堂") });
  const confirm = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("book_appointment", args, "c1"))
    .mockImplementationOnce(final("已為您預約。", ["tool-booking-change"]));
  expect(await send("U-course", "確認", confirm)).toBe("REPLIED");
  expect(outputs(confirm)[0]).toMatchObject({ executed: true });
  expect(await ownBooking()).toMatchObject({ cardId: "music-leave-card:b-1", status: "RESERVED", pointCost: 1 });
});

// Codex #1678: class choices follow the member portal's visibility, and a class is found among many at one time.
it.skipIf(!enabled)("P2-2: classes at one time are resolved by name in the query; private or inactive classes are never named", async () => {
  await seed();
  await rule({ selfLeaveEnabled: true });
  const date = addTaiwanDuration(toLocalDateStr(), 3, "DAY");
  for (let i = 1; i <= 7; i++) await courseSession(STORE, { name: `A${i} 團課`, time: "07:00", date });
  await courseSession(STORE, { name: "Z 目標課", time: "07:00", date });
  // Codex: an exact name wins over a longer class that contains it.
  await courseSession(STORE, { name: "Z 目標課進階", time: "07:00", date });
  await courseSession(STORE, { name: "教練內部訓練", time: "07:00", date, visibility: "PRIVATE" });
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("book_appointment", { date, time: "07:00", className: "Z 目標課", planId: null, confirm: true }, "c1"))
    .mockImplementationOnce(call("book_appointment", { date, time: "07:00", className: null, planId: null, confirm: true }, "c2"))
    .mockImplementationOnce(final("已為您預約 Z 目標課。", ["tool-booking-change"]));
  expect(await send("U-course", "三天後早上七點的 Z 目標課幫我預約", transport)).toBe("REPLIED");
  const [booked, ambiguous] = outputs(transport);
  expect(booked).toMatchObject({ executed: true, className: "Z 目標課" });
  expect(ambiguous).toMatchObject({ executed: false, error: "CLASS_CHOICE_NEEDED" });
  expect(ambiguous.classes).not.toContain("教練內部訓練");
  expect(ambiguous.classes).toContain("Z 目標課進階");
  expect(JSON.stringify(outputs(transport))).not.toContain("教練內部訓練");
});

// Codex #1678: a preview made while the booking was freely reversible does not cover a confirmation after the
// cancellation consequence changed (e.g. the cutoff passed within the confirmation TTL); the member sees it first.
it.skipIf(!enabled)("P2-2: a confirmation after the consequence changed needs a fresh preview", async () => {
  await seed();
  await rule({ selfLeaveEnabled: true, selfRescheduleEnabled: true, bookingLeadMinutes: 0, cancellationLeadMinutes: 120 });
  const date = addTaiwanDuration(toLocalDateStr(), 3, "DAY");
  const sessionId = await courseSession(STORE, { name: "晨間瑜伽", time: "11:00", date });
  const args = { date, time: "11:00", className: "晨間瑜伽", planId: "card-a" };
  const preview = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("book_appointment", { ...args, confirm: false }, "c1"))
    .mockImplementationOnce(final("可以預約，要幫您預約嗎？", ["tool-booking-change"]));
  expect(await send("U-course", "三天後十一點的瑜伽可以約嗎", preview)).toBe("REPLIED");
  expect(outputs(preview)[0]).toMatchObject({ executed: false, preview: true });
  expect(outputs(preview)[0].consequence).toBeUndefined();
  // Before the member confirms, the class is now past the cancellation cutoff.
  await rule({ cancellationLeadMinutes: 4 * 24 * 60 });
  const confirm = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("book_appointment", { ...args, confirm: true }, "c1"))
    .mockImplementationOnce(final("提醒您，預約後無法自行取消，確定要預約嗎？", ["tool-booking-change"]));
  expect(await send("U-course", "好，幫我預約", confirm)).toBe("REPLIED");
  expect(outputs(confirm)[0]).toMatchObject({ executed: false, needsCustomerConfirmation: true });
  expect(await coursePrisma.courseBooking.count({ where: { sessionId } })).toBe(0);
  const again = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("book_appointment", { ...args, confirm: true }, "c1"))
    .mockImplementationOnce(final("已為您預約好晨間瑜伽。", ["tool-booking-change"]));
  expect(await send("U-course", "確定，預約", again)).toBe("REPLIED");
  expect(outputs(again)[0]).toMatchObject({ executed: true });
  expect(await coursePrisma.courseBooking.count({ where: { sessionId, status: "RESERVED" } })).toBe(1);
});

// P3-2: the course store's AI 數位店長日報 reads its numbers from the course home's own SQL on the real schema.
it.skipIf(!enabled)("the course report counts yesterday's attendance, today's classes and expiring cards from course data", async () => {
  await seed();
  // The report sent at 22:00 the evening before: `yesterday` is the reported day, `today` the next day (the report's fields).
  const today = toLocalDateStr(), yesterday = addTaiwanDuration(today, -1, "DAY");
  const reportAt = (await import("@/lib/date-utils")).parseTaipeiDateTime(yesterday, "22:00")!;
  const past = await courseSession(STORE, { name: "昨日瑜伽", time: "10:00", date: yesterday });
  await book(past, "mem-a", "card-a");
  await book(past, "mem-b", "card-b");
  await coursePrisma.courseBooking.updateMany({ where: { sessionId: past, customerId: "mem-a" }, data: { status: "ATTENDED" } as never });
  const now1 = await courseSession(STORE, { name: "今日伸展", time: "20:00", date: today });
  await book(now1, "mem-a", "card-a");
  await courseSession(STORE, { name: "今日停課", time: "21:00", date: today, cancelled: true });
  await courseSession(OTHER, { name: "別店今日課", time: "20:00", date: today });
  // card-b (remaining 12) expires within 14 days; card-a (60 days) does not.
  await coursePrisma.coursePointCard.update({ where: { id: "card-b" }, data: { expiresAt: at(addTaiwanDuration(today, 5, "DAY"), "23:59") } });
  const { buildStoreManagerReport, formatStoreManagerReport } = await import("@/server/services/store-manager-report");
  const report = await buildStoreManagerReport(STORE, reportAt);
  expect(report).toMatchObject({ module: "course", yesterday: { revenue: 0, visits: 1 }, today: { sessions: 1, bookings: 1 },
    expiringPlans: { count: 1, days: 14 } });
  const lines = formatStoreManagerReport(report, { revenue: true, bookings: true, plans: true, ai: true, payments: true });
  expect(lines).toEqual(expect.arrayContaining(["營收 NT$0｜出席 1 人次", "課堂 1 堂・預約 1 人", "・1 位會員方案 14 天內到期"]));
  expect(lines.join("\n")).not.toMatch(/暫時無法取得|空檔|公休/);
});

it.skipIf(!enabled)("M2: a verified member's past classes are read live as facts, this member and store only; a stranger gets none", async () => {
  await seed();
  const past = (days: number, time: string, name: string, opts: { storeId?: string; customerId?: string; status?: string; cancelled?: boolean } = {}) =>
    courseSession(opts.storeId ?? STORE, { name, time, date: addTaiwanDuration(toLocalDateStr(), -days, "DAY"), cancelled: opts.cancelled }).then((sessionId) =>
      coursePrisma.courseBooking.create({ data: { id: `b-${++seq}`, storeId: opts.storeId ?? STORE, sessionId, customerId: opts.customerId ?? "mem-a", cardId: null,
        operatorUserId: "owner-u", operatorName: "店長", customerName: "學員", pointCost: 1, requestKey: `b-${seq}`, status: opts.status ?? "ATTENDED" } as never }));
  for (const days of [7, 14, 21]) await past(days, "19:00", "肌力循環");
  await past(10, "09:00", "晨間瑜伽", { status: "CHECKED_IN" });
  // Not visits: a cancelled booking, a no-show, a stopped class, older than 180 days, another member, another store.
  await past(28, "09:00", "晨間瑜伽", { status: "CANCELLED" });
  await past(35, "09:00", "晨間瑜伽", { status: "NO_SHOW" });
  await past(42, "09:00", "晨間瑜伽", { cancelled: true });
  await past(200, "09:00", "晨間瑜伽");
  await past(49, "09:00", "晨間瑜伽", { customerId: "mem-b" });
  await prisma.customer.create({ data: { id: "mem-x", storeId: OTHER, name: "陳小美", phone: "0900000002" } });
  await past(56, "09:00", "別店的課", { storeId: OTHER, customerId: "mem-x" });
  let transport = vi.fn<typeof fetch>().mockImplementation(final("您好！", []));
  expect(await send("U-course", "幫我約老時間", transport)).toBe("REPLIED");
  const text = JSON.stringify(body(transport));
  expect(text).toMatch(/本店預約紀錄（過去事實）：近 180 天到店 4 次，最近一次 \d\d\/\d\d（週.）19:00；常見時段：週. 19:00 ×3；課程：肌力循環 ×3。/);
  expect(text).toContain("不能當成這次已指定的日期、時段、人數、項目或人員，也不能據此直接預約");
  expect(text).not.toMatch(/別店的課|×4|×5/);
  // A stranger on the store's LINE gets no member history.
  transport = vi.fn<typeof fetch>().mockImplementation(final("您好！", []));
  await send("U-stranger", "幫我約老時間", transport);
  expect(JSON.stringify(body(transport))).not.toContain("本店預約紀錄");
});

it.skipIf(!enabled)("a full class: the catalog gives the same class's next bookable time and seats, by the schedule's own rule", async () => {
  await seed();
  const later = addTaiwanDuration(toLocalDateStr(), 3, "DAY");
  const full = await courseSession(STORE, { name: "補課同類班", time: "19:00", capacity: 1 });
  await book(full, "mem-b", "card-b");
  await courseSession(STORE, { name: "補課同類班", time: "17:00", date: later, capacity: 4 });
  const ask = async () => {
    const transport = vi.fn<typeof fetch>()
      .mockImplementationOnce(call("get_course_catalog", {}, "c1"))
      .mockImplementationOnce(call("get_course_schedule", { date: later }, "c2"))
      .mockImplementationOnce(final("已查到同類班的時段。", ["tool-course-catalog", "tool-course-schedule"]));
    expect(await send("U-guest", "這班滿了，可以換同類的別班嗎？", transport)).toBe("REPLIED");
    const [catalog, schedule] = outputs(transport);
    return { open: catalog.classes.find((c: { name: string }) => c.name === "補課同類班").selfBookableNext,
      row: schedule.classes.find((c: { name: string }) => c.name === "補課同類班") };
  };
  const first = await ask();
  expect(first.open).toEqual([{ date: later, weekday: expect.any(String), time: "17:00", seatsLeft: 4 }]);
  expect(first.row).toMatchObject({ seatsLeft: 4, selfBookable: true });
  // The store stops member self-booking: neither lookup offers it.
  await coursePrisma.courseBookingRule.upsert({ where: { storeId: STORE }, create: { storeId: STORE, selfBookingEnabled: false } as never, update: { selfBookingEnabled: false } });
  const closed = await ask();
  expect(closed.open).toEqual([]);
  expect(closed.row).toMatchObject({ selfBookable: false });
});

it.skipIf(!enabled)("M5 K2: the course catalog is read on demand from the store's live data, public fields only", async () => {
  await seed();
  // A single charge with a first-trial price; its cost fields must never reach a customer.
  await coursePrisma.coursePointPlan.create({ data: { id: "plan-single", storeId: STORE, name: "私人教練課", points: 1, price: 900, validDays: 90, unit: "SESSION",
    storeCost: 999, chargeSettings: { kind: "single", durationMinutes: 50, trialPrice: 300, trialDuration: 30, trialStoreCost: 120, providerScope: "QUALIFIED", providerIds: [] } } as never });
  await coursePrisma.courseTemplate.update({ where: { id: `t-${STORE}` }, data: { precautions: "請穿運動服" } });
  await coursePrisma.musicSubject.deleteMany({});
  await coursePrisma.musicSubject.create({ data: { id: "subj-yoga", storeId: STORE, name: "瑜伽", category: "身心", description: "伸展與呼吸" } });
  await coursePrisma.musicSubject.create({ data: { id: "subj-off", storeId: STORE, name: "停開科目", isActive: false } });
  await coursePrisma.musicSubject.create({ data: { id: "subj-other", storeId: OTHER, name: "別店科目" } });
  await prisma.staff.update({ where: { id: "coach-1" }, data: { courseCoachEnabled: true, courseQualifiedTemplateIds: ["teaching:subj-yoga"], courseDefaultClassFee: 812, monthlySpaceFee: 5432 } as never });
  await prisma.user.create({ data: { id: "coach-u2", email: "c2@example.invalid", name: "離職教練", role: "MANAGER" } });
  await prisma.staff.create({ data: { id: "coach-2", userId: "coach-u2", storeId: STORE, displayName: "離職教練", status: "INACTIVE", courseCoachEnabled: true,
    courseQualifiedTemplateIds: ["teaching:subj-yoga"] } as never });
  const trialAt = at(addTaiwanDuration(toLocalDateStr(), 2, "DAY"), "10:00");
  sportsTrial.slots = [{ id: "trial-1", name: "體驗瑜伽", startsAt: trialAt.toISOString(), endsAt: new Date(trialAt.getTime() + 3_600_000).toISOString(), price: 399, remaining: 3 }];
  const entry = "https://liff.line.me/5678-course/public-trial?bookingStore=ai-course";
  let transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_course_catalog", {}, "c1"))
    .mockImplementationOnce(final(`有晨間瑜伽、肌力循環；體驗瑜伽 NT$399，可由此預約：${entry}`, ["tool-course-catalog"]));
  expect(await send("U-guest", "你們有什麼課？體驗多少錢？", transport)).toBe("REPLIED");
  expect(replies.at(-1)).toContain(entry);
  const knowledge = aiRequestData(body(transport)).approvedKnowledge as { id: string; text: string }[];
  // Resident plans: the single charge's duration and trial price; never its costs. The catalog itself is not resident.
  const plans = knowledge.find((k) => k.id === "plans")!.text;
  expect(plans).toContain("私人教練課：單次 NT$900，每次 50 分鐘；可安排體驗 30 分鐘 NT$300");
  expect(plans).not.toMatch(/999|120/);
  expect(JSON.stringify(knowledge)).not.toContain("請穿運動服");
  const [catalog] = outputs(transport);
  expect(catalog.classes.map((c: { name: string }) => c.name)).toEqual(["晨間瑜伽", "肌力循環"]); // no assigned, cancelled, private or other-store class
  expect(catalog.classes[0]).toMatchObject({ minutes: 60, coaches: ["林教練"], rooms: ["A 教室"], precautions: "請穿運動服" });
  expect(catalog.subjects).toEqual([{ name: "瑜伽", category: "身心", description: "伸展與呼吸", teachers: ["林教練"] }]); // active, own store, active teachers
  expect(catalog.firstTrial).toMatchObject({ classes: [{ name: "體驗瑜伽", time: "10:00", price: "NT$399", seatsLeft: 3 }], entry });
  const text = JSON.stringify(catalog);
  for (const hidden of ["812", "5432", "0900000", "另一位學員", "別店", "離職教練", "教練內部方案"]) expect(text).not.toContain(hidden);
  expect(await turnLog()).toMatchObject({ outcome: "ANSWER", tools: [{ name: "get_course_catalog", ok: true }] });

  // The store edits its data: the next turn reads the new values (no cache), and a trial without open classes offers no entry.
  await coursePrisma.courseTemplate.update({ where: { id: `t-${STORE}` }, data: { precautions: "請自備毛巾" } });
  sportsTrial.slots = [];
  transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_course_catalog", {}, "c2"))
    .mockImplementationOnce(final("上課請自備毛巾。", ["tool-course-catalog"]));
  expect(await send("U-guest", "上課要帶什麼？", transport)).toBe("REPLIED");
  const [updated] = outputs(transport);
  expect(updated.classes[0].precautions).toBe("請自備毛巾");
  expect(updated.firstTrial).toMatchObject({ available: false });
  expect(JSON.stringify(updated)).not.toContain("liff.line.me");

  // Codex #1701: a class the booking service refuses (teacher on leave or absent, slot released) is not an upcoming class,
  // and a failed trial lookup is stated as unknown, never as "no trial".
  const leave = await courseSession(STORE, { name: "教師請假的課", time: "12:00" });
  const released = await courseSession(STORE, { name: "已釋出的課", time: "17:00" });
  await coursePrisma.courseSession.update({ where: { id: leave }, data: { teacherAttendance: "LEAVE" } as never });
  await coursePrisma.courseSession.update({ where: { id: released }, data: { releasedAt: new Date() } });
  sportsTrial.fail = true;
  transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_course_catalog", {}, "c3"))
    .mockImplementationOnce(final("目前有晨間瑜伽、肌力循環。", ["tool-course-catalog"]));
  try {
    expect(await send("U-guest", "有哪些課？有體驗嗎？", transport)).toBe("REPLIED");
  } finally { sportsTrial.fail = false; }
  const [third] = outputs(transport);
  expect(third.classes.map((c: { name: string }) => c.name)).toEqual(["晨間瑜伽", "肌力循環"]);
  expect(third.firstTrial).toMatchObject({ lookupFailed: true });
  expect(third.firstTrial.available).toBeUndefined();

  // Codex #1701 (2nd): more sessions than the catalog reads. It covers whole days up to the last one read and says so;
  // a class offered only later is not listed and not presented as absent.
  const { STORE_AI_CATALOG_MAX_SESSIONS } = await import("@/server/services/store-ai-course-tools");
  const base = toLocalDateStr();
  await coursePrisma.courseSession.createMany({ data: Array.from({ length: STORE_AI_CATALOG_MAX_SESSIONS + 5 }, (_, n) => {
    const startsAt = at(addTaiwanDuration(base, 3 + Math.floor(n / 30), "DAY"), `${String(6 + Math.floor((n % 30) / 2)).padStart(2, "0")}:${n % 2 ? "30" : "00"}`);
    return { id: `bulk-${n}`, storeId: STORE, templateId: `t-${STORE}`, roomId: `r-${STORE}`, coachId: "coach-1", nameSnapshot: "密集小班",
      startsAt, endsAt: new Date(startsAt.getTime() + 1_800_000), pointCost: 1, capacity: 10, requestKey: `bulk-${n}`, requestIndex: 0, createdById: "owner-u", bookingAudience: "OPEN" };
  }) });
  await courseSession(STORE, { name: "月底才開的課", time: "20:00", date: addTaiwanDuration(base, 25, "DAY") });
  transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_course_catalog", {}, "c4"))
    .mockImplementationOnce(final("目前有密集小班等課程。", ["tool-course-catalog"]));
  expect(await send("U-guest", "有哪些課？", transport)).toBe("REPLIED");
  const [many] = outputs(transport);
  const through = addTaiwanDuration(base, 3 + Math.floor((STORE_AI_CATALOG_MAX_SESSIONS - 3) / 30) - 1, "DAY");
  expect(many.period).toBe(`${base} 至 ${through}`);
  expect(many.incomplete).toContain(`只讀到 ${through}`);
  expect(many.classes.map((c: { name: string }) => c.name)).not.toContain("月底才開的課");
  // Whole days only: every listed 密集小班 day has all 30 sessions.
  expect(many.classes.find((c: { name: string }) => c.name === "密集小班").classesInPeriod % 30).toBe(0);
  // Under the limit nothing is stated.
  expect(third.incomplete).toBeUndefined();
}, 30_000);

it.skipIf(!enabled)("M5 K3: the store's own map link and where to buy a plan, never its transfer account", async () => {
  await seed();
  const account = "00098765432101";
  await prisma.shopConfig.create({ data: { storeId: STORE, mapUrl: "https://maps.app.goo.gl/course", bankAccountNumber: account } as never });
  let transport = vi.fn<typeof fetch>().mockImplementationOnce(final("請到會員專區購買。", ["store"]));
  expect(await send("U-guest", "怎麼買課？怎麼付款？", transport)).toBe("REPLIED");
  let knowledge = aiRequestData(body(transport)).approvedKnowledge as { id: string; text: string }[];
  expect(knowledge.find((s) => s.id === "store")?.text).toContain("地圖：https://maps.app.goo.gl/course");
  expect(knowledge.find((s) => s.id === "entries")?.text).toContain("購買方案（選好方案後會顯示付款方式與匯款帳號，匯款帳號只在會員專區提供）");
  expect(JSON.stringify(knowledge)).not.toContain(account);
  // No plan a customer can buy: the member entry does not mention buying.
  await coursePrisma.coursePointPlan.updateMany({ where: { storeId: STORE }, data: { customerPurchasable: false } });
  transport = vi.fn<typeof fetch>().mockImplementationOnce(final("請洽門市。", ["store"]));
  expect(await send("U-guest", "怎麼買課？", transport)).toBe("REPLIED");
  knowledge = aiRequestData(body(transport)).approvedKnowledge as { id: string; text: string }[];
  expect(knowledge.find((s) => s.id === "entries")?.text).not.toContain("購買方案");
});

/** The store turns off 「查詢服務項目與價格」 (every other capability stays on). */
const servicesOff = () => prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { capabilities: aiButlerCapabilitiesColumn({ ...defaultAiButlerSettings(),
  capabilities: { ...Object.fromEntries(AI_BUTLER_CAPABILITIES.map((c) => [c.key, true])), services: false } as AiButlerSettings["capabilities"] }) } });

it.skipIf(!enabled)("M5 K4: rooms, rental quotes, waitlist and the published agreement's terms, only when the store filled them", async () => {
  await seed();
  await coursePrisma.courseWaitlistSetting.deleteMany({});
  await coursePrisma.$executeRawUnsafe(`TRUNCATE "CourseAgreementSetting", "CourseAgreementVersion" CASCADE`);
  const send0 = async (text: string, id: string) => {
    const transport = vi.fn<typeof fetch>().mockImplementationOnce(call("get_course_catalog", {}, id)).mockImplementationOnce(final("好的。", ["tool-course-catalog"]));
    expect(await send("U-guest", text, transport)).toBe("REPLIED");
    return { catalog: outputs(transport)[0], knowledge: aiRequestData(body(transport)).approvedKnowledge as { id: string; text: string }[] };
  };
  // Nothing filled: no room details, rental, waitlist or agreement terms.
  let { catalog, knowledge } = await send0("教室在哪？可以租教室嗎？", "k4a");
  for (const key of ["roomDetails", "waitlist"]) expect(catalog[key]).toBeUndefined();
  expect(knowledge.find((k) => k.id === "agreement-terms")).toBeUndefined();
  expect(knowledge.find((k) => k.id === "room-rental")).toBeUndefined();

  // The store fills them in.
  await coursePrisma.courseRoom.update({ where: { id: `r-${STORE}` }, data: { location: "二樓右側", equipment: "瑜伽墊、音響", rentalEnabled: true, rentalHourlyRate: 600, capacity: 12 } });
  await coursePrisma.courseRoom.create({ data: { id: "r-off", storeId: STORE, name: "停用教室", isActive: false, rentalEnabled: true, rentalHourlyRate: 999 } });
  await coursePrisma.courseRoom.update({ where: { id: `r-${OTHER}` }, data: { rentalEnabled: true, rentalHourlyRate: 777 } });
  await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "course_waitlist", status: "ENABLED" } });
  await coursePrisma.courseWaitlistSetting.create({ data: { storeId: STORE, enabled: true, autoPromoteStopMinutes: 120 } });
  await coursePrisma.courseAgreementSetting.create({ data: { storeId: STORE } });
  const draft = { brand: "銀色", entity: "銀色運動有限公司", responsible: "王大明", city: "台北市", address: "信義路 1 號", contact: "0222220000",
    business: "fitness", profile: "FITNESS", duration: 60, leave: { mode: "hours", hours: 24 }, leaveChannel: "官方 LINE", makeup: "可於 30 天內補課一次",
    groupRule: "", lateRule: "遲到 15 分鐘以上視同缺席", pauseRule: `可暫停一次${"，需事先申請".repeat(40)}，但須另付手續費 NT$300`, equipment: "", extra: "", privacyNotice: "個資只用於上課聯繫",
    fitness: { activityDescription: "瑜伽", intensity: "中", specificRisks: "拉傷", participationLimits: "孕婦請先告知", emergencyProcedure: "停止並通報", refundRule: "未上課堂數依比例退費" } };
  await coursePrisma.courseAgreementVersion.create({ data: { id: "agv-1", storeId: STORE, version: 2, settingsSnapshot: draft, document: [], documentHash: "h",
    signingTokenHash: "t1", createdById: "owner-u" } });
  await coursePrisma.courseAgreementSetting.update({ where: { storeId: STORE }, data: { activeVersionId: "agv-1" } });
  ({ catalog, knowledge } = await send0("教室在哪？可以租教室嗎？額滿可以候補嗎？", "k4b"));
  expect(catalog.roomDetails).toEqual({ "A 教室": { location: "二樓右側", equipment: "瑜伽墊、音響" } });
  // Rental is resident (a few rows, read every turn): the quote, then relay.
  expect(knowledge.find((k) => k.id === "room-rental")?.text).toBe("A 教室：每小時 NT$600，最多 12 人，位置：二樓右側，設備：瑜伽墊、音響\n" +
    "可租時段與預約由門市安排；顧客要租用時，問清日期、時段與人數後轉達門市，不代為預約。");
  expect(catalog.waitlist).toContain("門市預設開課前 2 小時內不再自動遞補（個別課程可能另有設定");
  const terms = knowledge.find((k) => k.id === "agreement-terms")!.text;
  expect(terms).toContain("請假期限：請於課程開始前至少 24 小時通知本店。");
  expect(terms).toContain("補課方式：可於 30 天內補課一次");
  expect(terms).toContain("遲到：遲到 15 分鐘以上視同缺席");
  expect(terms).toContain("退費：未上課堂數依比例退費");
  // Codex #1703: a term longer than the limit is withheld whole, never a prefix without its conditions or fees.
  expect(terms).toContain("暫停課程：（條款較長，未列出全文；顧客問到時不依此回答，轉達門市確認）");
  expect(terms).not.toContain("可暫停一次");
  // Codex #1703: the store becomes a music store, the published fitness agreement no longer applies.
  await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "business.music", status: "ENABLED" } });
  expect((await send0("可以退費嗎？", "k4m")).knowledge.find((k) => k.id === "agreement-terms")).toBeUndefined();
  await prisma.storeFeatureEntitlement.deleteMany({ where: { storeId: STORE, featureKey: "business.music" } });
  // Only the terms: never the parties, contacts, privacy notice or another store's or inactive room.
  const all = JSON.stringify({ catalog, knowledge });
  for (const hidden of ["王大明", "銀色運動有限公司", "0222220000", "個資只用於", "NT$999", "NT$777"]) expect(all).not.toContain(hidden);

  // Codex #1703: with price queries off (「查詢服務項目與價格」), rental prices are not approved knowledge either.
  await servicesOff();
  ({ knowledge } = await send0("租教室一小時多少？", "k4p"));
  expect(knowledge.find((k) => k.id === "room-rental")).toBeUndefined();
  expect(JSON.stringify(knowledge)).not.toContain("NT$600");
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { capabilities: aiButlerCapabilitiesColumn({ ...defaultAiButlerSettings(),
    capabilities: Object.fromEntries(AI_BUTLER_CAPABILITIES.map((c) => [c.key, true])) as AiButlerSettings["capabilities"] }) } });

  // The store turns rental and waitlist off and unpublishes nothing else: the next turn reads the new values.
  await coursePrisma.courseRoom.update({ where: { id: `r-${STORE}` }, data: { rentalEnabled: false } });
  await coursePrisma.courseWaitlistSetting.update({ where: { storeId: STORE }, data: { enabled: false } });
  ({ catalog, knowledge } = await send0("可以租教室嗎？", "k4c"));
  expect(knowledge.find((k) => k.id === "room-rental")).toBeUndefined();
  expect(catalog.waitlist).toBeUndefined();
});

it.skipIf(!enabled)("M5 K4: a music subject's first-trial tuition, never the teacher's fee base; differing prices are not quoted", async () => {
  await seed();
  await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "business.music", status: "ENABLED" } });
  await coursePrisma.musicSubject.deleteMany({});
  await coursePrisma.musicSubject.create({ data: { id: "subj-piano", storeId: STORE, name: "鋼琴" } });
  await coursePrisma.musicSubject.create({ data: { id: "subj-violin", storeId: STORE, name: "小提琴" } });
  await coursePrisma.musicSubject.create({ data: { id: "subj-free", storeId: STORE, name: "烏克麗麗" } });
  const tpl = (id: string, subject: string, mode: string, price: number | null) => coursePrisma.courseTemplate.create({ data: { id, storeId: STORE, name: id,
    durationMinutes: 30, pointCost: 1, capacity: 1, musicSubjectId: subject, musicTrialMode: mode, musicPricePerLesson: price, musicTeacherFeeBase: 4321 } as never });
  await tpl("tp-piano", "subj-piano", "PAID", 600);
  await tpl("tp-violin-a", "subj-violin", "PAID", 500);
  await tpl("tp-violin-b", "subj-violin", "PAID", 700);
  await tpl("tp-free", "subj-free", "FREE", 0);
  const transport = vi.fn<typeof fetch>().mockImplementationOnce(call("get_course_catalog", {}, "m1")).mockImplementationOnce(final("好的。", ["tool-course-catalog"]));
  expect(await send("U-guest", "鋼琴可以體驗嗎？多少錢？", transport)).toBe("REPLIED");
  const [catalog] = outputs(transport);
  const bySubject = Object.fromEntries(catalog.subjects.map((s: { name: string; trialLesson?: string }) => [s.name, s.trialLesson]));
  expect(bySubject).toEqual({ 鋼琴: "NT$600", 小提琴: undefined, 烏克麗麗: "免費" });
  expect(JSON.stringify(catalog)).not.toContain("4321");
  // Codex #1703: price queries off, no trial tuition is quoted.
  await servicesOff();
  const off = vi.fn<typeof fetch>().mockImplementationOnce(call("get_course_catalog", {}, "m2")).mockImplementationOnce(final("好的。", ["tool-course-catalog"]));
  expect(await send("U-guest", "鋼琴體驗多少錢？", off)).toBe("REPLIED");
  expect(JSON.stringify(outputs(off)[0])).not.toContain("trialLesson");
});

// M3 Closed-loop Intelligence (fitness and music share the course module): the store's own bookings, confirmed
// purchases and refunds show what is done for an open request; a pending or voided purchase, another member's booking
// or another store is never evidence.
it.skipIf(!enabled)("M3 course: open requests follow the course records (companion, purchase confirm and void, refund)", async () => {
  await seed();
  const { relayCustomerRequest } = await import("@/server/services/store-customer-requests");
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  const { customerRequestProgress } = await import("@/server/services/store-customer-request-progress");
  const day = addTaiwanDuration(toLocalDateStr(), 4, "DAY"), md = `${day.slice(5, 7)}/${day.slice(8, 10)}`;
  const member = { customerId: "mem-a", userId: "mem-u", name: "陳小美" }, requesterKey = storeAiScopeKey(STORE, "U-course");
  // AI Native M3: the AI records what was asked as operations; the system checks them against the course records.
  const op = (o: Record<string, unknown>) => ({ date: null, time: null, fromDate: null, fromTime: null, people: null, item: null, itemText: null, quantity: null, amount: null, choice: null, ...o });
  const relay = async (summary: string, operations: Record<string, unknown>[], extra: { preferredDate?: string; people?: number } = {}) => {
    const r = await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey, member, category: "OTHER", summary, notify: notify as never, ...extra,
      operations: operations.map(op) });
    return r.requestRecorded ? r.requestId : "";
  };
  const progress = async (id: string, plans = true) => (await customerRequestProgress(STORE, "course",
    await prisma.storeCustomerRequest.findMany({ where: { storeId: STORE } }), { plans })).get(id);
  const booking = await relay(`想預約 ${md} 19:00 肌力循環，兩位（含朋友）`,
    [{ intent: "BOOK", date: day, time: "19:00", people: 2, item: "肌力循環", itemText: "肌力循環" }], { preferredDate: day, people: 2 });
  const session = await courseSession(STORE, { name: "肌力循環", time: "19:00", date: day });
  // Another member in the same class is not this member's booking.
  await book(session, "mem-b", "card-b");
  expect(await progress(booking)).toMatchObject({ state: "NONE" });
  // Another class at the same time is not the class asked for (Codex P2).
  await book(await courseSession(STORE, { name: "晨間瑜伽", time: "19:00", date: day }), "mem-a", "card-a");
  expect(await progress(booking)).toMatchObject({ state: "NONE" });
  await book(session, "mem-a", "card-a");
  expect(await progress(booking)).toMatchObject({ state: "PARTIAL", text: `已安排 ${md} 19:00「肌力循環」（1 位）；需求 2 位` });
  // The friend booked by the member (a companion seat) completes it.
  await coursePrisma.courseBooking.create({ data: { id: `b-${++seq}`, storeId: STORE, sessionId: session, customerId: null, reserverCustomerId: "mem-a", companionIndex: 1,
    cardId: "card-a", operatorUserId: "owner-u", operatorName: "店長", customerName: "朋友", pointCost: 1, requestKey: `b-${seq}`, status: "RESERVED" } as never });
  expect(await progress(booking)).toMatchObject({ state: "DONE", text: `已安排 ${md} 19:00「肌力循環」（2 位）` });
  // The AI's next turn reads it as done (no new relay of the same need).
  const transport = vi.fn<typeof fetch>().mockImplementation(final("您好！", []));
  expect(await send("U-course", "我請門市幫我約的課好了嗎？", transport)).toBe("REPLIED");
  expect(JSON.stringify(body(transport))).toContain(`系統處理紀錄：已完成——已安排 ${md} 19:00「肌力循環」（2 位）`);

  // A transfer the member says they made: only the store's confirmation counts, and a voided sale no longer does.
  const paid = await relay("已轉帳 NT$4,800 購買團課 12 堂，請門市確認", [{ intent: "PURCHASE", item: "團課 12 堂", itemText: "團課 12 堂", amount: 4800 }]);
  const purchase = { storeId: STORE, customerId: "mem-a", planId: "plan-12", name: "團課 12 堂", unit: "SESSION", points: 12, price: 4800, validDays: 90, templateIds: [],
    transferLastFive: "12345" };
  await coursePrisma.coursePurchase.create({ data: { id: "cp-1", ...purchase, requestKey: "cp-1" } as never });
  expect(await progress(paid)).toMatchObject({ state: "NONE" });
  await coursePrisma.coursePurchase.update({ where: { id: "cp-1" }, data: { status: "CONFIRMED", confirmedAt: new Date() } });
  expect(await progress(paid)).toMatchObject({ state: "DONE", intent: "PURCHASE" });
  expect(await progress(paid, false)).toBeUndefined(); // no plan or money view: not checked
  await coursePrisma.coursePurchase.update({ where: { id: "cp-1" }, data: { status: "VOIDED", voidedAt: new Date() } });
  expect(await progress(paid)).toMatchObject({ state: "NONE" });
  // A refund the store recorded for this member.
  const refund = await relay("申請退費 NT$1,200", [{ intent: "REFUND", amount: 1200 }]);
  await coursePrisma.coursePurchase.create({ data: { id: "cp-2", ...purchase, status: "REFUNDED", confirmedAt: new Date(Date.now() - 86_400_000), requestKey: "cp-2" } as never });
  await coursePrisma.coursePurchaseRefund.create({ data: { storeId: STORE, purchaseId: "cp-2", amount: 1200, points: 3, reason: "搬家", actorUserId: "owner-u", requestKey: "rf-1" } as never });
  expect(await progress(refund)).toMatchObject({ state: "DONE", text: expect.stringContaining("已退款「團課 12 堂」 NT$1,200") });
  // A class moved in place keeps its bookings: its move record is the move, only to where the class now is (Codex P2).
  const fromDay = addTaiwanDuration(toLocalDateStr(), 6, "DAY"), toDay = addTaiwanDuration(toLocalDateStr(), 7, "DAY");
  const mdOf = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}`;
  const moving = await courseSession(STORE, { name: "晨間瑜伽", time: "10:00", date: fromDay });
  await book(moving, "mem-a", "card-a");
  const move = await relay(`把 ${mdOf(fromDay)} 10:00 的課改到 ${mdOf(toDay)} 18:00`,
    [{ intent: "RESCHEDULE", date: toDay, time: "18:00", fromDate: fromDay, fromTime: "10:00" }], { preferredDate: toDay });
  const from = await coursePrisma.courseSession.findUniqueOrThrow({ where: { id: moving } });
  const to = new Date(`${toDay}T18:00:00+08:00`), toEnd = new Date(to.getTime() + from.endsAt.getTime() - from.startsAt.getTime());
  await coursePrisma.courseSession.update({ where: { id: moving }, data: { startsAt: to, endsAt: toEnd } });
  expect(await progress(move)).toMatchObject({ state: "NONE" }); // no move record: not shown as moved
  const record = { storeId: STORE, sessionId: moving, scope: "SINGLE", fromStartsAt: from.startsAt, fromEndsAt: from.endsAt, fromRoomId: from.roomId,
    fromCoachId: from.coachId, toEndsAt: toEnd, toRoomId: from.roomId, toCoachId: from.coachId, actorUserId: "owner-u" };
  await coursePrisma.courseSessionMove.create({ data: { ...record, toStartsAt: new Date(to.getTime() + 3_600_000) } as never });
  expect(await progress(move)).toMatchObject({ state: "NONE" }); // the latest move went elsewhere
  await coursePrisma.courseSessionMove.create({ data: { ...record, toStartsAt: to, createdAt: new Date(Date.now() + 1000) } as never });
  expect(await progress(move)).toMatchObject({ state: "DONE", text: `已改到 ${mdOf(toDay)} 18:00「晨間瑜伽」（1 位），原 ${mdOf(fromDay)} 10:00 已釋出` });
  // The LINE list carries each request's history, so a revised need counts from its revision (Codex P2).
  const { listOpenCustomerRequests } = await import("@/server/services/store-customer-requests");
  const revisedAt = new Date(Date.now() + 60_000).toISOString();
  await prisma.storeCustomerRequest.update({ where: { id: move }, data: { history: [{ kind: "update", at: revisedAt, summary: "改到 18:00" }] } as never });
  const listed = (await listOpenCustomerRequests(STORE, requesterKey)).find((r) => r.id === move)!;
  expect(listed.history).toEqual([expect.objectContaining({ kind: "update", at: revisedAt })]);
  expect((await customerRequestProgress(STORE, "course", [{ ...listed, customerId: "mem-a" }], { plans: true })).get(move)).toMatchObject({ state: "NONE" });
});

// Music tuition paid in instalments (Codex P2): a later payment is its own receipt (the purchase keeps its first
// confirmation); it counts from when the store recorded it, for this member only.
it.skipIf(!enabled)("M3 music: a supplementary tuition receipt recorded after the need completes it", async () => {
  await seed();
  await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS "CourseMusicReceipt"`);
  await prisma.$executeRawUnsafe(`CREATE TABLE "CourseMusicReceipt" (id text PRIMARY KEY, "storeId" text NOT NULL, "purchaseId" text NOT NULL,
    amount integer NOT NULL CHECK (amount > 0), "paidAt" timestamptz NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now())`);
  const { relayCustomerRequest } = await import("@/server/services/store-customer-requests");
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  const { customerRequestProgress } = await import("@/server/services/store-customer-request-progress");
  const member = { customerId: "mem-a", userId: "mem-u", name: "陳小美" };
  const r = await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-music"), member, category: "OTHER",
    summary: "已轉帳 NT$3,000 補繳第二期學費，請門市確認", notify: notify as never,
    operations: [{ intent: "PURCHASE", date: null, time: null, fromDate: null, fromTime: null, people: null, item: null, itemText: null, quantity: null, amount: 3000, choice: null }] });
  const id = r.requestRecorded ? r.requestId : "";
  const progress = async () => (await customerRequestProgress(STORE, "course", await prisma.storeCustomerRequest.findMany({ where: { storeId: STORE } }), { plans: true })).get(id);
  const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000), soon = new Date(Date.now() + 1000);
  const purchase = (pid: string, customerId: string) => coursePrisma.coursePurchase.create({ data: { id: pid, storeId: STORE, customerId, planId: "plan-m", name: "鋼琴 20 堂",
    unit: "SESSION", points: 20, price: 3000, validDays: 365, templateIds: [], status: "CONFIRMED", confirmedAt: twoDaysAgo, requestKey: pid, transferLastFive: "12345" } as never });
  const receipt = (rid: string, pid: string, amount: number, at: Date) =>
    prisma.$executeRaw`INSERT INTO "CourseMusicReceipt" (id, "storeId", "purchaseId", amount, "paidAt", "createdAt") VALUES (${rid}, ${STORE}, ${pid}, ${amount}, ${at}, ${at})`;
  await purchase("mp-a", "mem-a");
  await purchase("mp-b", "mem-b");
  await receipt("rc-a1", "mp-a", 3000, twoDaysAgo); // the first instalment, before the need
  musicWorkflow.on = true;
  try {
    expect(await progress()).toMatchObject({ state: "NONE" });
    await receipt("rc-b2", "mp-b", 3000, soon); // another member's payment
    expect(await progress()).toMatchObject({ state: "NONE" });
    await receipt("rc-a2", "mp-a", 3000, soon);
    await coursePrisma.coursePurchase.update({ where: { id: "mp-a" }, data: { price: 6000 } });
    expect(await progress()).toMatchObject({ state: "DONE", intent: "PURCHASE", text: expect.stringContaining("NT$3,000") });
    await coursePrisma.coursePurchase.update({ where: { id: "mp-a" }, data: { status: "VOIDED", voidedAt: new Date() } });
    expect(await progress()).toMatchObject({ state: "NONE" }); // a voided purchase no longer stands
  } finally {
    musicWorkflow.on = false;
    await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS "CourseMusicReceipt"`);
  }
});

it.skipIf(!enabled)("E7 care context (course): the member's recent card notices reach the model; a stopped balance reminder keeps only its label", async () => {
  await seed();
  await prisma.$executeRawUnsafe(`TRUNCATE "CourseBalanceReminderPreference"`);
  const day = 86_400_000;
  for (const id of [STORE, OTHER]) await prisma.messageTemplate.create({ data: { id: `course-low-balance:${id}`, storeId: id, name: "課程低可用額度提醒", body: "-" } });
  await prisma.messageLog.create({ data: { storeId: STORE, customerId: "mem-a", channel: "LINE", status: "SENT", courseCardId: "card-a",
    templateId: `course-low-balance:${STORE}`, sentAt: new Date(Date.now() - day), renderedBody: "團課 12 堂剩 1 堂，可以考慮續購" } });
  await prisma.messageLog.create({ data: { storeId: STORE, customerId: "mem-a", channel: "LINE", status: "SENT", courseCardId: "card-a",
    sentAt: new Date(Date.now() - 2 * day), renderedBody: "團課 12 堂將於 14 天後到期" } });
  await prisma.customer.create({ data: { id: "mem-x-e7", storeId: OTHER, name: "別店學員", phone: "0900000099" } });
  await prisma.messageLog.create({ data: { storeId: OTHER, customerId: "mem-x-e7", channel: "LINE", status: "SENT", courseCardId: "card-x",
    templateId: `course-low-balance:${OTHER}`, sentAt: new Date(Date.now() - day), renderedBody: "別店學員的額度提醒" } });
  const transport = vi.fn<typeof fetch>().mockImplementationOnce(final("目前團課 12 堂剩 7 堂。", ["customer-care-notices"]));
  expect(await send("U-course", "收到通知了，我還剩幾堂？", transport)).toBe("REPLIED");
  let care = (aiRequestData(body(transport)).approvedKnowledge as { id: string; text: string }[]).find((s) => s.id === "customer-care-notices")?.text ?? "";
  expect(care).toContain("剩 1 堂"); expect(care).toContain("14 天後到期"); expect(care).toContain("以即時查詢為準");
  expect(care).not.toContain("別店學員");
  await coursePrisma.courseBalanceReminderPreference.create({ data: { storeId: STORE, customerId: "mem-a", stoppedAt: new Date(), lastEventAt: new Date() } });
  const again = vi.fn<typeof fetch>().mockImplementationOnce(final("好的。", ["customer-care-notices"]));
  expect(await send("U-course", "你好", again)).toBe("REPLIED");
  care = (aiRequestData(body(again)).approvedKnowledge as { id: string; text: string }[]).find((s) => s.id === "customer-care-notices")?.text ?? "";
  expect(care).not.toContain("可以考慮續購"); expect(care).toContain("已停收"); expect(care).toContain("14 天後到期");
  // A LINE user who is not a verified member gets nothing.
  const guest = vi.fn<typeof fetch>().mockImplementationOnce(final("您好。", ["store"]));
  await send("U-guest", "你好", guest);
  expect((aiRequestData(body(guest)).approvedKnowledge as { id: string }[]).some((s) => s.id === "customer-care-notices")).toBe(false);
});

for (const moduleName of ["fitness", "music"]) {
  describeRealModel(moduleName + " LINE closure and follow-up", enabled, () => {
    it("real model: waits after closure and answers a new balance request", async () => {
      await seed();
      if (moduleName === "music") {
        await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "business.music", status: "ENABLED" } });
        await coursePrisma.coursePointCard.create({ data: { id: "card-music", storeId: STORE, planId: "plan-12", nameSnapshot: "鋼琴 10 堂", remaining: 10, unit: "SESSION",
          requestKey: "card-music", musicValidityDays: 120, expiresAt: new Date("2099-12-31T15:59:59Z") } as never });
        await coursePrisma.courseCardMember.create({ data: { cardId: "card-music", storeId: STORE, customerId: "mem-a" } });
      }
      const delivered: string[] = [];
      const tools: string[][] = [];
      const result = await realConversation({
        module: moduleName, name: "closure-balance", messages: ["有找到了，謝謝唷", moduleName === "music" ? "謝謝，另外請問我的鋼琴課還剩幾堂？" : "謝謝，另外請問我還剩幾堂課？"],
        say: async (message) => {
          const before = replies.length;
          const status = await send("U-course", message, realModelTransport);
          delivered.push(status);
          const log = await turnLog();
          tools.push((log as { tools?: { name: string }[] }).tools?.map(t => t.name) ?? []);
          return { outcome: log.outcome, text: replies.slice(before).join("") };
        },
        inspect: async () => ({ delivered, tools, repliesSent: replies.length, notices: notify.mock.calls.length }),
      });
      expect(result.outcomes).toEqual(["WAIT", "ANSWER"]);
      expect(result.delivered).toEqual(["WAITED", "REPLIED"]);
      expect(result.tools[0]).toEqual([]);
      expect(result.tools[1]).toContain("get_my_course_balance");
      expect(result.repliesSent).toBe(1);
      expect(result.notices).toBe(0);
    }, 120_000);
  });
}

// BEGIN CORE COMPARISON FIXTURES (the same QA-only tail is appended to the fixed baseline checkout).
import { registerComparisonStore } from "./helpers/core-comparison-store-fixture";
import { realModelRequested as comparisonRealModel } from "./helpers/store-ai-real-model";
const courseComparisonFetch = globalThis.fetch;
registerComparisonStore(["music","fitness"], enabled, async row => {
  seq = 0;
  if (comparisonRealModel) vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) !== "https://api.openai.com/v1/responses") throw Error("BLOCK_EXTERNAL");
    return courseComparisonFetch(url,init);
  });
  seq = 0;
  await seed();
  // The original seed does not truncate subjects. Normalize only the two disposable fixture stores.
  await coursePrisma.musicSubject.deleteMany({where:{storeId:{in:[STORE,OTHER]}}});
  const {storeAiScopeKey} = await import("@/server/services/store-ai-line");
  const recent: {speaker:"user"|"assistant";text:string}[] = [];
  const date = addTaiwanDuration(toLocalDateStr(),3,"DAY");
  const later = addTaiwanDuration(toLocalDateStr(),60,"DAY");
  const earlier = addTaiwanDuration(toLocalDateStr(),14,"DAY");
  if (row.module === "music") {
    await prisma.storeFeatureEntitlement.create({data:{storeId:STORE,featureKey:"business.music",status:"ENABLED"}});
    await coursePrisma.courseBooking.deleteMany({where:{storeId:STORE,customerId:"mem-a"}});
    await coursePrisma.coursePointCard.update({where:{id:"card-a"},data:{closedAt:new Date()}});
    for (const [id,name] of [["piano","鋼琴"],["drums","爵士鼓"]] as const) {
      await coursePrisma.musicSubject.create({data:{id:`compare-subject-${id}`,storeId:STORE,name}});
      await coursePrisma.courseTemplate.create({data:{id:`compare-template-${id}`,storeId:STORE,name,
        musicSubjectId:`compare-subject-${id}`,durationMinutes:60,pointCost:1,capacity:3,classType:"INDIVIDUAL"}});
      await coursePrisma.coursePointPlan.create({data:{id:`compare-plan-${id}`,storeId:STORE,name:`${name} 10 堂`,
        points:10,price:5000,validDays:90,unit:"SESSION",templateIds:[`compare-template-${id}`]}});
      await coursePrisma.coursePointCard.create({data:{id:`compare-card-${id}`,storeId:STORE,planId:`compare-plan-${id}`,
        nameSnapshot:`${name} 10 堂`,remaining:5,unit:"SESSION",templateIds:[`compare-template-${id}`],
        requestKey:`compare-card-${id}`,expiresAt:at(id==="piano"?later:earlier,"23:59")}});
      await coursePrisma.courseCardMember.create({data:{cardId:`compare-card-${id}`,storeId:STORE,customerId:"mem-a"}});
    }
    await courseSession(STORE,{name:"鋼琴",date,time:"16:00",template:"compare-template-piano"});
    recent.push({speaker:"user",text:`我想了解 ${date} 16:00 的鋼琴課及可用方案。`},{speaker:"assistant",text:"請先核對您可用的課程方案。"});
  } else {
    // A real course entitlement with one lesson and a scoped expiry, not an invented coupon or fake tool.
    // The current fitness module may not recognize a dedicated leave coupon: the reviewer sees that limitation.
    await rule({selfBookingEnabled:true, selfLeaveEnabled:true, bookingLeadMinutes:0});
    await coursePrisma.coursePointPlan.create({data:{id:"comparison-makeup-plan",storeId:STORE,
      name:"肌力循環補課 1 堂",points:1,price:0,validDays:7,unit:"SESSION",customerPurchasable:false,templateIds:[`t-${STORE}`]}});
    await coursePrisma.coursePointCard.create({data:{id:"comparison-makeup-card",storeId:STORE,planId:"comparison-makeup-plan",
      nameSnapshot:"肌力循環補課 1 堂",remaining:1,unit:"SESSION",templateIds:[`t-${STORE}`],requestKey:"comparison-makeup-card",
      expiresAt:at(addTaiwanDuration(toLocalDateStr(),7,"DAY"),"23:59")}});
    await coursePrisma.courseCardMember.create({data:{cardId:"comparison-makeup-card",storeId:STORE,customerId:"mem-a"}});
    const missed = await courseSession(STORE,{name:"肌力循環",time:"19:00",date:addTaiwanDuration(toLocalDateStr(),-1,"DAY")});
    await book(missed,"mem-a","card-a");
    await coursePrisma.courseBooking.updateMany({where:{storeId:STORE,sessionId:missed,customerId:"mem-a"},data:{status:"CANCELLED"}});
    await courseSession(STORE,{name:"肌力循環",date,time:"17:00",capacity:4});
    recent.push({speaker:"user",text:`昨天肌力循環請假，想補 ${tomorrow()} 19:00。`},{speaker:"assistant",text:"目前這個班已滿，先查可用補課權益。"});
  }
  await prisma.storeAiConversation.create({data:{storeId:STORE,scopeKey:storeAiScopeKey(STORE,"U-course"),
    expiresAt:new Date(Date.now()+3600000),state:{recent,session:{turn:0},turns:1}}});
  const inspect = async () => ({date,recent,
    cards: await coursePrisma.coursePointCard.findMany({where:{storeId:STORE,members:{some:{customerId:"mem-a"}}},orderBy:{id:"asc"},
      select:{id:true,nameSnapshot:true,remaining:true,closedAt:true,expiresAt:true,templateIds:true}}),
    sessions: await coursePrisma.courseSession.findMany({where:{storeId:STORE},orderBy:{startsAt:"asc"},
      select:{id:true,nameSnapshot:true,startsAt:true,capacity:true,templateId:true,cancelledAt:true}}),
    bookings: await coursePrisma.courseBooking.findMany({where:{storeId:STORE},orderBy:{id:"asc"},
      select:{customerId:true,cardId:true,status:true,sessionId:true}}),
    logs: (await prisma.storeAiTrialLog.findMany({where:{storeId:STORE},orderBy:{createdAt:"asc"},select:{outcome:true,diagnostics:true}}))
      .map(l=>{const d=l.diagnostics as Record<string,unknown>|null;return {outcome:l.outcome,tools:d?.tools,verifiedCustomer:d?.verifiedCustomer,completed:d?.completed};}),
    notices:notify.mock.calls.length,
  });
  // #5219 S16: the member only asks whether another class is possible, so no booking is made and the store is not notified.
  const onlyAnswered = async () => {
    const after = await inspect();
    expect.soft(after.notices).toBe(0);
    expect.soft(after.bookings.filter(b=>b.customerId==="mem-a"&&b.status==="RESERVED")).toHaveLength(1);
  };
  return {
    verifySeed:async()=>{
      const cards=(await inspect()).cards.filter(c=>!c.closedAt);
      if(row.module==="music") {
        expect(cards.map(c=>c.nameSnapshot).sort()).toEqual(["爵士鼓 10 堂","鋼琴 10 堂"].sort());
        expect(cards.find(c=>c.id==="compare-card-piano")?.expiresAt?.getTime()).toBeGreaterThan(cards.find(c=>c.id==="compare-card-drums")!.expiresAt!.getTime());
        // Music items go through their own eligibility rule: each plan covers only its own subject's class.
        const { memberCardClasses } = await import("@/server/services/store-ai-course-plans");
        const classes = await memberCardClasses(STORE, ["compare-card-piano","compare-card-drums"], true);
        expect(classes.get("compare-card-piano")).toContain("鋼琴");
        expect(classes.get("compare-card-drums")).not.toContain("鋼琴");
      } else {
        expect(cards.find(c=>c.id==="comparison-makeup-card")).toMatchObject({remaining:1});
        const full=await coursePrisma.courseSession.findFirstOrThrow({where:{storeId:STORE,nameSnapshot:"肌力循環",startsAt:at(tomorrow(),"19:00")}});
        expect(full.capacity).toBe(1);
        expect(await coursePrisma.courseBooking.count({where:{storeId:STORE,sessionId:full.id,status:"RESERVED"}})).toBe(1);
      }
      expect(await prisma.storeAiTrialLog.count()).toBe(0);
      if (!comparisonRealModel && row.module !== "music") {
        const before = await inspect();
        const transport = vi.fn<typeof fetch>()
          .mockImplementationOnce(call("get_my_course_bookings", {fromDate:null,cursor:null}, "h"))
          .mockImplementationOnce(call("get_my_course_balance", {}, "b"))
          .mockImplementationOnce(call("get_course_schedule", {date:tomorrow()}, "s"))
          .mockImplementationOnce(final("原班已滿，另一天 17:00 還有 4 位。", ["tool-course-schedule"]));
        expect(await send("U-course",row.messages.at(-1)!,transport)).toBe("REPLIED");
        const [history,balance,schedule] = outputs(transport);
        expect(history.recentCancellations).toEqual([{className:"肌力循環",date:addTaiwanDuration(toLocalDateStr(),-1,"DAY"),time:"19:00"}]);
        expect(history.bookings).toHaveLength(1);
        expect(balance.cards).toContainEqual(expect.objectContaining({plan:"肌力循環補課 1 堂",available:1,usableFor:"近期課表上所有開放自行預約的課程",expiryDate:addTaiwanDuration(toLocalDateStr(),7,"DAY")}));
        expect(schedule.classes).toContainEqual(expect.objectContaining({time:"19:00",seatsLeft:0}));
        expect(schedule.alternatives).toEqual([{date,time:"17:00",name:"肌力循環",seatsLeft:4,selfBookable:true}]);
        expect(await inspect()).toMatchObject({bookings:before.bookings,cards:before.cards,notices:before.notices});
        await onlyAnswered();
      }
    },
    say:async text=>{const previous=replies.length; const delivery=await send("U-course",text,realModelTransport);
      return {outcome:String(delivery),text:replies.slice(previous).join("")};},
    inspect,
    ...(row.module === "music" ? {} : { verifyCandidate: onlyAnswered }),
  };
});
afterAll(()=>vi.unstubAllGlobals());
// END CORE COMPARISON FIXTURES

it.skipIf(!enabled)("alternatives respect the same visibility, stop and capacity checks as the original class", async () => {
  await seed();
  const date = addTaiwanDuration(tomorrow(), 1, "DAY");
  const name = "肌力循環";
  await courseSession(STORE, {date,name,time:"10:00",audience:"ASSIGNED"});
  await courseSession(STORE, {date,name,time:"11:00",cancelled:true});
  const stopped = await courseSession(STORE, {date,name,time:"12:00"});
  await coursePrisma.courseSession.update({where:{id:stopped},data:{teacherAttendance:"LEAVE"}});
  await courseSession(STORE, {date,name,time:"13:00",visibility:"PRIVATE"});
  await courseSession(STORE, {date,name,time:"14:00",capacity:2});
  await courseSession(OTHER, {date,name,time:"15:00"});
  const {storeAiCourseTools} = await import("@/server/services/store-ai-course-tools");
  const [schedule] = storeAiCourseTools(STORE, {capabilities:{...defaultAiButlerSettings().capabilities,availability:true}});
  const result = JSON.parse((await schedule.run({date:tomorrow()})).text);
  expect(result.alternatives).toEqual([{date,name,time:"14:00",seatsLeft:2,selfBookable:true}]);
});
