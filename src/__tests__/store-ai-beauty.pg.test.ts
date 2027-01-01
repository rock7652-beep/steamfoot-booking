// Isolated acceptance of the store AI for a 美業 store on its own configured official LINE (P4-1, read-only), on a
// disposable full-schema PostgreSQL with the course (rooms) and 美業 tables. Real 美業 services: catalog, member slots,
// bookings and plans; the model is scripted.
// Run: STORE_AI_WORK_PG_TESTS=1 DATABASE_URL=... npx vitest run src/__tests__/store-ai-beauty.pg.test.ts
import { FEATURES } from "@/lib/feature-flags";
import { describeRealModel, realConversation, realModelEnv, realModelTransport } from "./helpers/store-ai-real-model";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { aiRequestData } from "./helpers/ai-request";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: () => undefined }));
// A store cookie from another store must never move a verified channel member (P4-2).
const cookieStore = vi.hoisted(() => ({ slug: null as string | null }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(),
  cookies: async () => ({ get: (name: string) => (name === "store-slug" && cookieStore.slug ? { value: cookieStore.slug } : undefined) }) }));
vi.mock("@/lib/runtime-env", () => ({ isPreviewExternalIntegrationBlocked: () => false }));
vi.mock("@/lib/base-url", () => ({ deriveBaseUrl: () => "https://www.steamfoot.com" }));
// No LINE notice is sent from these tests (美業 manager booking notices stay blocked).
vi.mock("@/lib/beauty/notification-policy", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/beauty/notification-policy")>()),
  beautyNotificationDeliveryBlocked: () => true }));
vi.mock("@/lib/line-delivery-pause", () => ({ isSystemLineDeliveryPaused: () => false, isLineDeliveryEventCurrent: () => true }));
vi.mock("@/lib/line-config", () => ({
  getLineConfigForStore: () => ({ accessToken: "synthetic", channelSecret: "local-only-beauty-secret", storeSlug: "ai-beauty", expectedBasicId: null }),
  getSteamButlerLineAccessToken: () => null,
  getLineAccessTokenForStore: () => "synthetic",
}));
// The store's own configured OA (its login provider decides the member identity); synthetic, never a real channel.
const lineConfig = vi.hoisted(() => ({ storeId: "ai-beauty", slug: "ai-beauty", providerId: "4321", loginChannelId: "8765", messagingProviderId: "4321",
  messagingChannelId: "2109", liffId: "8765-beauty", basicId: "@beauty", destination: `U${"b".repeat(32)}`, accessTokenEnv: "SYNTHETIC_TOKEN",
  channelSecretEnv: "SYNTHETIC_SECRET" }));
vi.mock("@/lib/store-line-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/store-line-config")>()),
  readStoreLineConfigs: () => [lineConfig],
  getConfiguredStoreLine: (idOrSlug: string) => (idOrSlug === lineConfig.storeId || idOrSlug === lineConfig.slug ? lineConfig : null),
}));

const enabled = process.env.STORE_AI_WORK_PG_TESTS === "1";
process.env.DIGITAL_BUTLER_ENCRYPTION_KEY ??= "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
process.env.BEAUTY_MODULE_ENABLED = "1";
process.env.BEAUTY_AGREEMENTS_ENABLED = "1";
const { prisma } = await import("@/lib/db");
const { beautyPrisma } = await import("@/lib/beauty-db");
const { coursePrisma } = await import("@/lib/course-db");
const { installDigitalManagerNoticeTable } = await import("./helpers/digital-manager-notice-test-table");
const { installCourseTables } = await import("./helpers/course-test-tables");
const { installBeautyTables } = await import("./helpers/beauty-test-tables");
const { handleStoreAiLineText, storeAiLineGate } = await import("@/server/services/store-ai-line");
const { defaultAiButlerSettings, aiButlerCapabilitiesColumn, AI_BUTLER_CAPABILITIES, STORE_AI_MODULE_CAPABILITIES } = await import("@/lib/ai-butler-settings");
type AiButlerSettings = import("@/lib/ai-butler-settings").AiButlerSettings;
const { addTaiwanDuration, toLocalDateStr, parseTaiwanDateToDbDate } = await import("@/lib/date-utils");
const { beautySlotsForActor } = await import("@/server/beauty/availability");

const STORE = "ai-beauty", OTHER = "ai-beauty-other";
const env = { BRAND_AI_ENABLED: "1", OPENAI_API_KEY: "synthetic" };
const replies: string[] = [];
const reply = vi.fn(async (_storeId: string, _token: string, messages: { text?: string }[]) => { replies.push(messages[0].text ?? ""); return { success: true as const }; });
const notify = vi.fn(async () => ({ status: "sent" as const, sentCount: 1, failedCount: 0 }));
const loading = vi.fn(async () => ({ started: true as const }));
let event = 0;
const send = (lineUserId: string, text: string, transport: typeof fetch) =>
  handleStoreAiLineText({ storeId: STORE, lineUserId, text, replyToken: "rt", webhookEventId: `beauty-evt-${++event}`, sourceType: "user", env: transport === realModelTransport ? realModelEnv() : env, transport,
    reply: reply as never, notify: notify as never, loading: loading as never });

const sized = (output: unknown[]) => async (_url: RequestInfo | URL, init?: RequestInit) => Response.json({ status: "completed",
  usage: { input_tokens: Math.ceil(Buffer.byteLength(String(init?.body ?? "")) / 4), output_tokens: 40 }, output });
const call = (name: string, args: object, id: string) => sized([{ type: "function_call", name, arguments: JSON.stringify(args), call_id: id }]);
const final = (answer: string, sourceIds: string[]) => sized([{ type: "message", content: [{ type: "output_text",
  text: JSON.stringify({ action: "answer", answer, sourceIds, simulatedAction: "none" }) }] }]);
const body = (transport: ReturnType<typeof vi.fn>, i = 0) => JSON.parse(String(transport.mock.calls[i][1]?.body));
const toolNames = (transport: ReturnType<typeof vi.fn>) => [...new Set(transport.mock.calls.flatMap((c) => (JSON.parse(String(c[1]?.body)).tools ?? []).map((t: { name: string }) => t.name)))].sort();
const outputs = (transport: ReturnType<typeof vi.fn>) => (body(transport, transport.mock.calls.length - 1).input as { type?: string; output?: string }[])
  .filter((i) => i.type === "function_call_output").map((i) => JSON.parse(i.output!));
const turnLog = async () => {
  const log = await prisma.storeAiTrialLog.findFirst({ where: { storeId: STORE, channel: "LINE" }, orderBy: { createdAt: "desc" } });
  return { outcome: log!.outcome, ...(log!.diagnostics as { failures?: unknown[]; verifiedCustomer?: boolean }) };
};

const tomorrow = () => addTaiwanDuration(toLocalDateStr(), 1, "DAY");
const at = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`);
let seq = 0;
async function appointment(storeId: string, opts: { customerId: string | null; groupCustomer?: string | null; person: string; date: string; time: string;
  status?: string; technicianId?: string; cardId?: string | null }) {
  const id = `ap-${++seq}`, starts = at(opts.date, opts.time), ends = new Date(starts.getTime() + 60 * 60_000);
  await beautyPrisma.beautyGroup.create({ data: { id: `g-${seq}`, storeId, customerId: opts.groupCustomer ?? opts.customerId, contactName: opts.person, phone: "0900000000", startsAt: starts } as never });
  await beautyPrisma.beautyAppointment.create({ data: { id, storeId, groupId: `g-${seq}`, customerId: opts.customerId, personName: opts.person, personPhone: "",
    serviceId: `svc-face-${storeId}`, serviceName: "深層保濕臉部", technicianId: opts.technicianId ?? `tech-amy-${storeId}`, locationId: `room-${storeId}`, preference: "ANY",
    startsAt: starts, endsAt: ends, occupiedEndsAt: ends, duration: 60, buffer: 0, price: 1800, isTrial: false, status: opts.status ?? "RESERVED",
    cardId: opts.cardId ?? null, rate: {}, cancelDeduct: false, noShowDeduct: false } as never });
  return id;
}

async function seed(opts: { memberPortal?: boolean } = {}) {
  await prisma.$executeRawUnsafe(`TRUNCATE "Store" CASCADE`);
  await prisma.$executeRawUnsafe(`TRUNCATE "DigitalManagerNotice"`);
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
  // Every 美業 table (payments, commands and events written by earlier runs included) and the rooms.
  const beautyTables = await prisma.$queryRaw<{ name: string }[]>`SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'Beauty%'`;
  for (const table of [...beautyTables.map((t) => t.name), "CourseRoom", "CourseAgreementSetting", "CourseAgreementVersion"]) await prisma.$executeRawUnsafe(`TRUNCATE "${table}" CASCADE`);
  for (const id of [STORE, OTHER]) {
    await prisma.store.create({ data: { id, slug: id, name: id === STORE ? "晶亮美學驗收店" : "其他美業店", industryModule: "BEAUTY", plan: "GROWTH" } });
    for (let day = 0; day < 7; day++) await prisma.businessHours.create({ data: { storeId: id, dayOfWeek: day, isOpen: true, openTime: "10:00", closeTime: "18:00", slotInterval: 30, defaultCapacity: 2 } });
    await coursePrisma.courseRoom.create({ data: { id: `room-${id}`, storeId: id, name: "A 包廂" } });
    await beautyPrisma.beautyService.create({ data: { id: `svc-face-${id}`, storeId: id, name: "深層保濕臉部", category: "臉部", duration: 60, price: 1800, trialPrice: 990, defaultRate: { mode: "PERCENT", value: 40, base: "PAID" } } as never });
    await beautyPrisma.beautyService.create({ data: { id: `svc-back-${id}`, storeId: id, name: "肩頸舒壓", category: "身體", duration: 60, price: 1500, defaultRate: { mode: "PERCENT", value: 40, base: "PAID" } } as never });
    await beautyPrisma.beautyTechnician.create({ data: { id: `tech-amy-${id}`, storeId: id, name: "Amy", gender: "FEMALE", serviceIds: [`svc-face-${id}`], weekly: { inheritStore: true } } as never });
    await beautyPrisma.beautyTechnician.create({ data: { id: `tech-ben-${id}`, storeId: id, name: "Ben", gender: "MALE", serviceIds: [`svc-back-${id}`], weekly: { inheritStore: true } } as never });
    await beautyPrisma.beautySetting.create({ data: { storeId: id, selfBooking: true, selfCancel: true, selfReschedule: false, cancelLeadMinutes: 1440, bookableDays: 30, leadMinutes: 60 } as never });
  }
  if (opts.memberPortal === false) await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "member_portal", status: "DISABLED" } });
  await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "ai_butler", status: "ENABLED" } });
  await prisma.storeAiButlerSetting.create({ data: { storeId: STORE, enabled: true, serviceHours: { mode: "ALWAYS", custom: [] }, knowledge: {},
    capabilities: aiButlerCapabilitiesColumn({ ...defaultAiButlerSettings(),
      capabilities: Object.fromEntries(AI_BUTLER_CAPABILITIES.map((c) => [c.key, true])) as AiButlerSettings["capabilities"] }) } });
  // A member verified through this store's own LINE login provider, linked to this store as a central member.
  await prisma.user.create({ data: { id: "mem-u", email: "mem@example.invalid", name: "王小晴", role: "CUSTOMER", status: "ACTIVE" } });
  await prisma.customer.create({ data: { id: "mem-a", storeId: STORE, name: "王小晴", phone: "0911000001", userId: "mem-u" } });
  await prisma.customerIdentityLink.create({ data: { userId: "mem-u", storeId: STORE, customerId: "mem-a", provider: "line-provider:4321", providerAccountId: "U-beauty" } });
  await prisma.customer.create({ data: { id: "mem-b", storeId: STORE, name: "另一位顧客", phone: "0911000002" } });
  await prisma.customer.create({ data: { id: "mem-x", storeId: OTHER, name: "別店顧客", phone: "0911000003" } });
  await beautyPrisma.beautyPlan.create({ data: { id: "plan-face", storeId: STORE, name: "臉部 10 次", sessions: 10, price: 15000, validDays: 180 } as never });
  await beautyPrisma.beautyCard.create({ data: { id: "card-a", storeId: STORE, customerId: "mem-a", memberIds: ["mem-a"], planId: "plan-face", name: "臉部 10 次", sessions: 10, remaining: 6,
    listPrice: 15000, paid: 15000, allowShared: false, serviceIds: [`svc-face-${STORE}`], expiresAt: at(addTaiwanDuration(toLocalDateStr(), 90, "DAY"), "23:59") } as never });
  // Closed, expired and another customer's cards are never shown.
  await beautyPrisma.beautyCard.create({ data: { id: "card-old", storeId: STORE, customerId: "mem-a", memberIds: ["mem-a"], planId: "plan-face", name: "舊方案", sessions: 5, remaining: 2,
    listPrice: 5000, paid: 5000, allowShared: false, serviceIds: [], expiresAt: at(addTaiwanDuration(toLocalDateStr(), -1, "DAY"), "23:59") } as never });
  await beautyPrisma.beautyCard.create({ data: { id: "card-b", storeId: STORE, customerId: "mem-b", memberIds: ["mem-b"], planId: "plan-face", name: "他人方案", sessions: 5, remaining: 5,
    listPrice: 5000, paid: 5000, allowShared: false, serviceIds: [], expiresAt: at(addTaiwanDuration(toLocalDateStr(), 90, "DAY"), "23:59") } as never });
  await appointment(STORE, { customerId: "mem-a", person: "王小晴", date: tomorrow(), time: "14:00", cardId: "card-a" });
  await appointment(STORE, { customerId: null, groupCustomer: "mem-a", person: "同行朋友", date: tomorrow(), time: "15:00" });
  await appointment(STORE, { customerId: "mem-a", person: "王小晴", date: tomorrow(), time: "16:00", status: "CANCELLED" });
  await appointment(STORE, { customerId: "mem-b", person: "另一位顧客", date: tomorrow(), time: "11:00" });
  await appointment(OTHER, { customerId: "mem-x", person: "別店顧客", date: tomorrow(), time: "12:00" });
}

beforeEach(() => { replies.length = 0; reply.mockClear(); notify.mockClear(); loading.mockClear(); });
beforeAll(async () => { if (enabled) { await installDigitalManagerNoticeTable(prisma); await installCourseTables(prisma); await installBeautyTables(prisma); } }, 180_000);
afterAll(async () => { if (enabled) { await prisma.$disconnect(); await coursePrisma.$disconnect(); await beautyPrisma.$disconnect(); } });

it.skipIf(!enabled)("an unverified LINE user of a 美業 store gets the store's services, technicians and rules, and no member or steamfoot tools", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>().mockImplementationOnce(final("臉部保濕 60 分鐘 NT$1,800，Amy 可以服務。", ["beauty-services"]));
  expect(await send("U-guest", "臉部保濕多少錢？誰可以做？", transport)).toBe("REPLIED");
  // Only the shared channel tools: no member lookups (need a verified member) and never steamfoot booking work.
  expect(toolNames(transport)).toEqual(["relay_customer_request"]);
  const knowledge = aiRequestData(body(transport)).approvedKnowledge as { id: string; title: string; text: string }[];
  expect(knowledge.find((s) => s.id === "beauty-services")?.text).toBe("深層保濕臉部（臉部）：60 分鐘，NT$1,800；首次體驗 NT$990\n肩頸舒壓（身體）：60 分鐘，NT$1,500");
  // A trial session with its own length says so (the public booking form's duration).
  await beautyPrisma.beautyService.update({ where: { id: `svc-face-${STORE}` }, data: { trialDuration: 45 } });
  const trial = vi.fn<typeof fetch>().mockImplementationOnce(final("首次體驗 45 分鐘。", ["beauty-services"]));
  expect(await send("U-guest", "首次體驗做多久？", trial)).toBe("REPLIED");
  expect(((aiRequestData(body(trial)).approvedKnowledge as { id: string; text: string }[]).find((s) => s.id === "beauty-services")?.text))
    .toContain("深層保濕臉部（臉部）：60 分鐘，NT$1,800；首次體驗 45 分鐘 NT$990");
  expect(knowledge.find((s) => s.id === "beauty-technicians")?.text).toBe("Amy：深層保濕臉部\nBen：肩頸舒壓");
  const rules = knowledge.find((s) => s.id === "booking-rules")!.text;
  expect(rules).toContain("可預約未來 30 天內");
  expect(rules).toContain("開始前 60 分鐘完成預約");
  expect(rules).toContain("會員可自行取消（開始前 1440 分鐘以前）");
  // M5 K1: the deduction rule the 美業 booking page states (retired deductions stay off, as that page shows).
  expect(rules).toContain("取消不扣次；未到不扣次。");
  expect(rules).toContain("門市未開放自行改期");
  const capabilities = knowledge.find((s) => s.id === "capabilities")!.text;
  for (const c of AI_BUTLER_CAPABILITIES.filter((c) => !STORE_AI_MODULE_CAPABILITIES.beauty.includes(c.key))) expect(capabilities).not.toContain(c.label);
  expect(capabilities).toContain("會員本人的美業預約、改期與取消，AI 依門市美業預約設定處理");
  const entries = knowledge.find((s) => s.id === "entries")!.text;
  expect(entries).toContain("https://liff.line.me/8765-beauty/public-trial?bookingStore=ai-beauty");
  expect(entries).toContain("會員專區（驗證 LINE 身分並連結本店會員，之後可預約服務、查詢預約與方案）：https://liff.line.me/8765-beauty");
  expect(knowledge.find((s) => s.id === "customer")?.text).toContain("可預約時間、自己的預約與方案");
  // Another store's catalog and every customer's data stay out.
  expect(JSON.stringify(knowledge)).not.toMatch(/其他美業店|王小晴|另一位顧客|plans/);
  expect(await turnLog()).toMatchObject({ outcome: "ANSWER", verifiedCustomer: false });
});

it.skipIf(!enabled)("a member verified by the store's own LINE login reads only their own bookings and plans, and the portal's own times; nothing changes", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_beauty_bookings", {}, "c1"))
    .mockImplementationOnce(call("get_my_beauty_plans", {}, "c2"))
    .mockImplementationOnce(call("get_beauty_available_times", { date: tomorrow(), serviceName: "深層保濕臉部", technicianName: "Amy" }, "c3"))
    .mockImplementationOnce(final("您明天 14:00 有臉部保養，臉部 10 次可用 5 次。", ["tool-my-beauty-bookings", "tool-my-beauty-plans"]));
  const before = await beautyPrisma.beautyAppointment.findMany({ orderBy: { id: "asc" } });
  expect(await send("U-beauty", "我明天的預約？方案還剩幾次？明天 Amy 還有空嗎？", transport)).toBe("REPLIED");
  expect(toolNames(transport)).toEqual(["book_appointment", "forget_memory", "get_beauty_available_times", "get_beauty_reschedule_times", "get_my_beauty_bookings",
    "get_my_beauty_plans", "relay_customer_request", "remember_preference", "report_cannot_attend", "reschedule_booking"]);
  for (const tool of body(transport).tools as { name: string; parameters: { properties: object; required: string[] } }[])
    expect([tool.name, [...tool.parameters.required].sort()]).toEqual([tool.name, Object.keys(tool.parameters.properties).sort()]);
  const [bookings, plans, times] = outputs(transport);
  expect(bookings.bookings).toEqual([
    { bookingId: expect.stringMatching(/^ap-/), date: tomorrow(), weekday: expect.any(String), time: "14:00", endTime: "15:00", service: "深層保濕臉部", technician: "Amy" },
    { bookingId: expect.stringMatching(/^ap-/), date: tomorrow(), weekday: expect.any(String), time: "15:00", endTime: "16:00", service: "深層保濕臉部", technician: "Amy", person: "同行朋友" },
  ]);
  expect(bookings.changeRules).toContain("門市未開放自行改期");
  expect(bookings.ai).toBe("本人的預約、改期、取消可由 AI 依門市規則處理；未開放或已過期限時轉達門市");
  expect(JSON.stringify(bookings)).not.toMatch(/另一位顧客|別店顧客/);
  expect(plans.plans).toEqual([{ plan: "臉部 10 次", remaining: 6, heldForUpcomingBookings: 1, available: 5,
    expiryDate: addTaiwanDuration(toLocalDateStr(), 90, "DAY"), services: ["深層保濕臉部"] }]);
  // The member portal's own calculation (same actor, service and technician): Amy is busy 14:00–16:00 tomorrow.
  const portal = await beautySlotsForActor("member", { requestKey: crypto.randomUUID(), policyRevision: 0, date: tomorrow(), time: "00:00",
    people: [{ serviceId: `svc-face-${STORE}`, serviceRevision: 0, specifiedTechnicianId: `tech-amy-${STORE}`, cardId: null, isTrial: false, addOnIds: [], notes: "" }] },
    { storeId: STORE, userId: "mem-u", customerId: "mem-a" });
  expect(times).toMatchObject({ date: tomorrow(), service: "深層保濕臉部", technician: "Amy", availableTimes: portal.slots });
  expect(times.availableTimes).toContain("10:00");
  expect(times.availableTimes).not.toContain("14:00");
  expect(times.availableTimes).not.toContain("15:00");
  expect(await beautyPrisma.beautyAppointment.findMany({ orderBy: { id: "asc" } })).toEqual(before);
  expect(await turnLog()).toMatchObject({ outcome: "ANSWER", verifiedCustomer: true, failures: [] });
});

it.skipIf(!enabled)("a technician who does not offer the service, or an unknown service, is said so instead of guessing", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_beauty_available_times", { date: tomorrow(), serviceName: "深層保濕臉部", technicianName: "Ben" }, "c1"))
    .mockImplementationOnce(call("get_beauty_available_times", { date: tomorrow(), serviceName: "全身去角質", technicianName: null }, "c2"))
    .mockImplementationOnce(final("Ben 沒有提供臉部保養，可改由 Amy 服務。", ["tool-beauty-times"]));
  expect(await send("U-beauty", "明天想找 Ben 做臉", transport)).toBe("REPLIED");
  const [ben, unknown] = outputs(transport);
  expect(ben).toEqual({ error: "TECHNICIAN_DOES_NOT_OFFER_SERVICE", technicians: ["Amy"] });
  expect(unknown).toEqual({ error: "SERVICE_NOT_FOUND", services: expect.arrayContaining(["深層保濕臉部", "肩頸舒壓"]) });
});

it.skipIf(!enabled)("a service without a single-session price is not quoted, and its times are checked with the member's usable plan", async () => {
  await seed();
  // Charge rules: the face service waits for its single-session charge; only plans can book it (as in the member portal).
  await beautyPrisma.beautyService.update({ where: { id: `svc-face-${STORE}` }, data: { singlePriceConfigured: false } });
  const guest = vi.fn<typeof fetch>().mockImplementationOnce(final("臉部保養單次價格請洽門市。", ["beauty-services"]));
  expect(await send("U-guest", "臉部保濕多少錢？", guest)).toBe("REPLIED");
  const knowledge = aiRequestData(body(guest)).approvedKnowledge as { id: string; text: string }[];
  const services = knowledge.find((s) => s.id === "beauty-services")!.text;
  expect(services).toContain("深層保濕臉部（臉部）：60 分鐘，單次價格尚未公布（可使用適用方案預約，價格請洽門市）；首次體驗 NT$990");
  expect(services).not.toContain("NT$1,800");
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_beauty_available_times", { date: tomorrow(), serviceName: "深層保濕臉部", technicianName: "Amy" }, "c1"))
    .mockImplementationOnce(final("明天 10:00 可以。", ["tool-beauty-times"]));
  expect(await send("U-beauty", "明天 Amy 有空嗎", transport)).toBe("REPLIED");
  const portal = await beautySlotsForActor("member", { requestKey: crypto.randomUUID(), policyRevision: 0, date: tomorrow(), time: "00:00",
    people: [{ serviceId: `svc-face-${STORE}`, serviceRevision: 0, specifiedTechnicianId: `tech-amy-${STORE}`, cardId: "card-a", isTrial: false, addOnIds: [], notes: "" }] },
    { storeId: STORE, userId: "mem-u", customerId: "mem-a" });
  const [times] = outputs(transport);
  expect(portal.slots).toContain("10:00");
  expect(times).toMatchObject({ service: "深層保濕臉部", availableTimes: portal.slots });
  // Without a usable plan the AI says so instead of reporting a full day.
  await beautyPrisma.beautyCard.update({ where: { id: "card-a" }, data: { remaining: 1 } });
  const none = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_beauty_available_times", { date: tomorrow(), serviceName: "深層保濕臉部", technicianName: null }, "c1"))
    .mockImplementationOnce(final("需要方案，請洽門市。", ["tool-beauty-times"]));
  expect(await send("U-beauty", "明天還能做臉嗎", none)).toBe("REPLIED");
  expect(outputs(none)).toEqual([{ date: tomorrow(), service: "深層保濕臉部", availableTimes: [], note: expect.stringContaining("沒有可用方案") }]);
});

it.skipIf(!enabled)("a required 加購 choice is asked for before times are given, and the chosen option is checked like the member portal", async () => {
  await seed();
  await beautyPrisma.beautyService.update({ where: { id: `svc-face-${STORE}` }, data: { addOnGroups: [
    { id: "g-mask", title: "面膜", required: true, multiple: false, options: [{ id: "o-gold", name: "金箔面膜", price: 300, duration: 30, active: true },
      { id: "o-old", name: "停用面膜", price: 100, duration: 0, active: false }] }] } });
  // 加購 off: the booking service ignores the groups, and so does the AI (times as usual, no choice asked).
  const off = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_beauty_available_times", { date: tomorrow(), serviceName: "深層保濕臉部", technicianName: "Amy", addOnNames: null }, "c1"))
    .mockImplementationOnce(final("明天 10:00 可以。", ["tool-beauty-times"]));
  expect(await send("U-beauty", "明天 Amy 有空做臉嗎", off)).toBe("REPLIED");
  expect(outputs(off)[0]).toMatchObject({ service: "深層保濕臉部", availableTimes: expect.arrayContaining(["10:00"]) });
  await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: FEATURES.BEAUTY_SERVICE_ADD_ONS, status: "ENABLED" } });
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_beauty_available_times", { date: tomorrow(), serviceName: "深層保濕臉部", technicianName: "Amy", addOnNames: null }, "c1"))
    .mockImplementationOnce(call("get_beauty_available_times", { date: tomorrow(), serviceName: "深層保濕臉部", technicianName: "Amy", addOnNames: ["停用面膜"] }, "c2"))
    .mockImplementationOnce(call("get_beauty_available_times", { date: tomorrow(), serviceName: "深層保濕臉部", technicianName: "Amy", addOnNames: ["金箔面膜"] }, "c3"))
    .mockImplementationOnce(final("要加金箔面膜嗎？", ["tool-beauty-times"]));
  expect(await send("U-beauty", "明天 Amy 有空做臉嗎", transport)).toBe("REPLIED");
  const [missing, retired, chosen] = outputs(transport);
  const choices = [{ group: "面膜", required: true, pickOne: true, options: [{ name: "金箔面膜", price: "NT$300", extraMinutes: 30 }] }];
  expect(missing).toEqual({ date: tomorrow(), service: "深層保濕臉部", error: "ADD_ON_CHOICE_NEEDED", reason: "請選擇「面膜」", addOnChoices: choices,
    next: expect.stringContaining("不需轉達門市") });
  expect(retired).toEqual({ date: tomorrow(), service: "深層保濕臉部", error: "ADD_ON_NOT_FOUND", addOn: "停用面膜", addOnChoices: choices, next: expect.any(String) });
  // With the choice: the member portal's own calculation for the 90-minute service (Amy busy 11:00–12:00 and 14:00–16:00).
  const portal = await beautySlotsForActor("member", { requestKey: crypto.randomUUID(), policyRevision: 0, date: tomorrow(), time: "00:00",
    people: [{ serviceId: `svc-face-${STORE}`, serviceRevision: 0, specifiedTechnicianId: `tech-amy-${STORE}`, cardId: null, isTrial: false, addOnIds: ["o-gold"], notes: "" }] },
    { storeId: STORE, userId: "mem-u", customerId: "mem-a" });
  expect(chosen).toMatchObject({ service: "深層保濕臉部", addOns: ["金箔面膜"], availableTimes: portal.slots });
  // 90 minutes: 12:00 fits between the 11:00 and 14:00 bookings; 13:00 would run into 14:00.
  expect(portal.slots).toContain("12:00");
  expect(portal.slots).not.toContain("13:00");
});

it.skipIf(!enabled)("a first-trial request reads the member portal's trial times (trial length, trial rules); a service without a trial says so", async () => {
  await seed();
  await beautyPrisma.beautyService.update({ where: { id: `svc-face-${STORE}` }, data: { trialDuration: 120 } });
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_beauty_available_times", { date: tomorrow(), serviceName: "深層保濕臉部", technicianName: "Amy", addOnNames: null, firstTrial: true }, "c1"))
    .mockImplementationOnce(call("get_beauty_available_times", { date: tomorrow(), serviceName: "肩頸舒壓", technicianName: null, addOnNames: null, firstTrial: true }, "c2"))
    .mockImplementationOnce(final("明天可以體驗。", ["tool-beauty-times"]));
  expect(await send("U-beauty", "明天想預約首次體驗", transport)).toBe("REPLIED");
  const [trial, none] = outputs(transport);
  const portal = await beautySlotsForActor("member", { requestKey: crypto.randomUUID(), policyRevision: 0, date: tomorrow(), time: "00:00",
    people: [{ serviceId: `svc-face-${STORE}`, serviceRevision: 0, specifiedTechnicianId: `tech-amy-${STORE}`, cardId: null, isTrial: true, addOnIds: [], notes: "" }] },
    { storeId: STORE, userId: "mem-u", customerId: "mem-a" });
  expect(trial).toMatchObject({ service: "深層保濕臉部", firstTrial: true, availableTimes: portal.slots });
  const regular = await beautySlotsForActor("member", { requestKey: crypto.randomUUID(), policyRevision: 0, date: tomorrow(), time: "00:00",
    people: [{ serviceId: `svc-face-${STORE}`, serviceRevision: 0, specifiedTechnicianId: `tech-amy-${STORE}`, cardId: null, isTrial: false, addOnIds: [], notes: "" }] },
    { storeId: STORE, userId: "mem-u", customerId: "mem-a" });
  // The 120-minute trial no longer fits 10:00 before Amy's 11:00 booking; the 60-minute regular session does.
  expect(regular.slots).toContain("10:00");
  expect(portal.slots).not.toContain("10:00");
  expect(none).toEqual({ error: "TRIAL_NOT_OFFERED", service: "肩頸舒壓" });
});

it.skipIf(!enabled)("plans leave used-up cards out and say when more plans exist than are listed", async () => {
  await seed();
  const card = (id: string, remaining: number, days: number) => beautyPrisma.beautyCard.create({ data: { id, storeId: STORE, customerId: "mem-a", memberIds: ["mem-a"],
    planId: "plan-face", name: id, sessions: 5, remaining, listPrice: 1, paid: 1, allowShared: false, serviceIds: [`svc-face-${STORE}`], expiresAt: at(addTaiwanDuration(toLocalDateStr(), days, "DAY"), "23:59") } as never });
  // Twelve used-up cards expiring first would otherwise fill the list and hide the member's usable 臉部 10 次 card.
  for (let i = 0; i < 12; i++) await card(`used-${i}`, 0, 2 + i);
  const t1 = vi.fn<typeof fetch>().mockImplementationOnce(call("get_my_beauty_plans", {}, "c1")).mockImplementationOnce(final("臉部 10 次可用。", ["tool-my-beauty-plans"]));
  expect(await send("U-beauty", "我的方案", t1)).toBe("REPLIED");
  const [first] = outputs(t1);
  expect(first.plans.map((p: { plan: string }) => p.plan)).toEqual(["臉部 10 次"]);
  expect(first).not.toHaveProperty("morePlans");
  // More usable plans than the list holds: the earliest-expiring are listed and the rest is flagged, never presented as complete.
  for (let i = 0; i < 11; i++) await card(`live-${i}`, 1, 2 + i);
  const t2 = vi.fn<typeof fetch>().mockImplementationOnce(call("get_my_beauty_plans", {}, "c1")).mockImplementationOnce(final("方案很多。", ["tool-my-beauty-plans"]));
  expect(await send("U-beauty", "我的方案", t2)).toBe("REPLIED");
  const [second] = outputs(t2);
  expect(second.plans).toHaveLength(10);
  expect(second).toMatchObject({ morePlans: true, note: expect.stringContaining("會員專區") });
});

it.skipIf(!enabled)("another provider's LINE id, a mismatched membership or a closed member portal gets no member data", async () => {
  await seed();
  await prisma.customerIdentityLink.updateMany({ where: { customerId: "mem-a" }, data: { provider: "line" } });
  const other = vi.fn<typeof fetch>().mockImplementationOnce(final("您好，可以詢問服務與價格。", ["store"]));
  expect(await send("U-beauty", "我還剩幾次", other)).toBe("REPLIED");
  expect(toolNames(other)).toEqual(["relay_customer_request"]);
  // A disabled login account is not the member the portal would act as.
  await seed();
  await prisma.user.update({ where: { id: "mem-u" }, data: { status: "SUSPENDED" } as never });
  const inactive = vi.fn<typeof fetch>().mockImplementationOnce(final("您好，可以詢問服務與價格。", ["store"]));
  expect(await send("U-beauty", "我還剩幾次", inactive)).toBe("REPLIED");
  expect(toolNames(inactive)).toEqual(["relay_customer_request"]);
  // Member portal off: the lookups say the store does not offer it (no data), exactly like the portal.
  await seed({ memberPortal: false });
  const closed = vi.fn<typeof fetch>().mockImplementationOnce(call("get_my_beauty_plans", {}, "c1")).mockImplementationOnce(final("請洽門市。", ["store"]));
  expect(await send("U-beauty", "我還剩幾次", closed)).toBe("REPLIED");
  expect(outputs(closed)).toEqual([{ error: "MEMBER_PORTAL_UNAVAILABLE", note: expect.any(String) }]);
}, 30_000); // three full reseeds

it.skipIf(!enabled)("the AI does not serve a 美業 store while the 美業 module is closed or the store has not turned it on", async () => {
  await seed();
  expect(await storeAiLineGate(STORE, env)).not.toBeNull();
  expect(await storeAiLineGate(OTHER, env)).toBeNull(); // no HQ entitlement, no store setting
  process.env.BEAUTY_MODULE_ENABLED = "0";
  try { expect(await storeAiLineGate(STORE, env)).toBeNull(); } finally { process.env.BEAUTY_MODULE_ENABLED = "1"; }
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { enabled: false } });
  expect(await storeAiLineGate(STORE, env)).toBeNull();
  void parseTaiwanDateToDbDate;
});

// ---------------------------------------------------------------- P4-2: the member's own booking work
const D = (n: number) => addTaiwanDuration(toLocalDateStr(), n, "DAY");
const policy = (data: Record<string, unknown>) => beautyPrisma.beautySetting.update({ where: { storeId: STORE }, data: { ...data, revision: { increment: 1 } } as never });
const mine = () => beautyPrisma.beautyAppointment.findMany({ where: { storeId: STORE, customerId: "mem-a", status: "RESERVED" }, orderBy: { startsAt: "asc" } });

it.skipIf(!enabled)("P4-2: book, reschedule and cancel run as the member through the 美業 portal's own actions, in this store only", async () => {
  await seed();
  await policy({ selfReschedule: true, cancelLeadMinutes: 120 });
  cookieStore.slug = OTHER;
  try {
  const book = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_beauty_available_times", { date: D(3), serviceName: "深層保濕臉部", technicianName: "Amy" }, "c1"))
    .mockImplementationOnce(call("book_appointment", { date: D(3), time: "11:00", serviceName: "深層保濕臉部", technicianName: "Amy", planId: null, confirm: true }, "c2"))
    .mockImplementationOnce(final("已為您預約好臉部保濕。", ["tool-booking-change"]));
  expect(await send("U-beauty", "三天後早上十一點 Amy 幫我做臉部保濕", book)).toBe("REPLIED");
  const [times, booked] = outputs(book);
  expect(times.availableTimes).toContain("11:00");
  // Before the cutoff the member could cancel for free: a clear request runs directly, with the one usable plan.
  expect(booked).toMatchObject({ executed: true, date: D(3), time: "11:00", service: "深層保濕臉部", technician: "Amy", people: 1, plan: "臉部 10 次" });
  const created = await beautyPrisma.beautyAppointment.findUniqueOrThrow({ where: { id: booked.bookingId } });
  expect(created).toMatchObject({ storeId: STORE, customerId: "mem-a", status: "RESERVED", cardId: "card-a", technicianId: `tech-amy-${STORE}`,
    specifiedTechnicianId: `tech-amy-${STORE}`, startsAt: at(D(3), "11:00") });
  expect(replies.at(-1)).toBe("已為您預約好臉部保濕。");

  const move = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_beauty_bookings", {}, "c1"))
    .mockImplementationOnce(call("reschedule_booking", { bookingId: created.id, date: D(4), time: "13:30", confirm: true }, "c2"))
    .mockImplementationOnce(final("已改到隔天下午一點半。", ["tool-booking-change"]));
  expect(await send("U-beauty", "那個改到隔天下午一點半", move)).toBe("REPLIED");
  expect(outputs(move)[1]).toMatchObject({ executed: true, people: 1, from: { date: D(3), time: "11:00" }, to: { date: D(4), time: "13:30" } });
  const moved = await beautyPrisma.beautyAppointment.findUniqueOrThrow({ where: { id: created.id } });
  expect(moved).toMatchObject({ status: "RESERVED", startsAt: at(D(4), "13:30"), technicianId: `tech-amy-${STORE}`, cardId: "card-a", revision: created.revision + 1 });

  const cancel = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_beauty_bookings", {}, "c1"))
    .mockImplementationOnce(call("report_cannot_attend", { bookingId: created.id, confirm: true }, "c2"))
    .mockImplementationOnce(final("已為您取消。", ["tool-booking-change"]));
  expect(await send("U-beauty", "那天我不能去了，幫我取消", cancel)).toBe("REPLIED");
  expect(outputs(cancel)[1]).toMatchObject({ executed: true, people: 1, action: "CANCEL", outcome: "已取消，預約保留的方案次數退回" });
  expect(await beautyPrisma.beautyAppointment.findUniqueOrThrow({ where: { id: created.id } })).toMatchObject({ status: "CANCELLED" });
  // The plan was never deducted, and nothing touched the other store.
  expect(await beautyPrisma.beautyCard.findUniqueOrThrow({ where: { id: "card-a" } })).toMatchObject({ remaining: 6 });
  expect(await beautyPrisma.beautyAppointment.count({ where: { storeId: OTHER, startsAt: { gte: at(D(2), "00:00") } } })).toBe(0);
  expect(await turnLog()).toMatchObject({ outcome: "ANSWER", failures: [] });
  } finally { cookieStore.slug = null; }
});

it.skipIf(!enabled)("P4-2: after the cancellation cutoff a booking needs the member's confirmation in a later message", async () => {
  await seed();
  await policy({ cancelLeadMinutes: 10 * 24 * 60 });
  const args = { date: D(3), time: "10:00", serviceName: "肩頸舒壓", technicianName: null, planId: null, confirm: true };
  const ask = vi.fn<typeof fetch>().mockImplementationOnce(call("book_appointment", args, "c1"))
    .mockImplementationOnce(final("這個時段已過取消期限，預約後無法自行取消，確認要預約嗎？", ["tool-booking-change"]));
  expect(await send("U-beauty", "三天後早上十點做肩頸舒壓", ask)).toBe("REPLIED");
  expect(outputs(ask)[0]).toMatchObject({ executed: false, needsCustomerConfirmation: true, service: "肩頸舒壓", technician: "不指定", price: "NT$1,500" });
  expect(await beautyPrisma.beautyAppointment.count({ where: { storeId: STORE, serviceId: `svc-back-${STORE}` } })).toBe(0);
  const confirm = vi.fn<typeof fetch>().mockImplementationOnce(call("book_appointment", args, "c1")).mockImplementationOnce(final("已為您預約。", ["tool-booking-change"]));
  expect(await send("U-beauty", "確認", confirm)).toBe("REPLIED");
  expect(outputs(confirm)[0]).toMatchObject({ executed: true, payment: "未使用方案，依服務價格於門市付款" });
  expect(await beautyPrisma.beautyAppointment.findFirst({ where: { storeId: STORE, serviceId: `svc-back-${STORE}` } }))
    .toMatchObject({ customerId: "mem-a", status: "RESERVED", cardId: null, technicianId: `tech-ben-${STORE}`, startsAt: at(D(3), "10:00") });
});

it.skipIf(!enabled)("P4-2: closed self-service and passed cutoffs are relayed; others' and other stores' bookings are unreachable", async () => {
  await seed(); // self-reschedule closed; cancel cutoff 1440 minutes
  const own = (await mine())[0];
  const other = await beautyPrisma.beautyAppointment.findFirstOrThrow({ where: { storeId: STORE, customerId: "mem-b" } });
  const elsewhere = await beautyPrisma.beautyAppointment.findFirstOrThrow({ where: { storeId: OTHER } });
  const t = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_beauty_bookings", {}, "c0"))
    .mockImplementationOnce(call("reschedule_booking", { bookingId: own.id, date: D(3), time: "14:00", confirm: true }, "c1"))
    .mockImplementationOnce(final("改期需由門市處理，已轉達。", ["tool-booking-change"]));
  expect(await send("U-beauty", "明天的改到三天後", t)).toBe("REPLIED");
  expect(outputs(t)[1]).toMatchObject({ executed: false, error: "SELF_SERVICE_CLOSED", relayNeeded: true });
  // A booking id the model was never shown (another customer's, another store's) is not the member's.
  for (const id of [other.id, elsewhere.id]) {
    const reach = vi.fn<typeof fetch>().mockImplementationOnce(call("get_my_beauty_bookings", {}, "c0"))
      .mockImplementationOnce(call("report_cannot_attend", { bookingId: id, confirm: true }, "c1")).mockImplementationOnce(final("找不到這筆預約。", ["store"]));
    expect(await send("U-beauty", "那筆取消", reach)).toBe("REPLIED");
    expect(outputs(reach)[1]).toEqual({ executed: false, error: "BOOKING_NOT_FOUND" });
  }
  // Tomorrow's booking is within the 24-hour cancel cutoff only when it is less than a day away: use a long cutoff.
  await policy({ cancelLeadMinutes: 10 * 24 * 60 });
  const late = vi.fn<typeof fetch>().mockImplementationOnce(call("get_my_beauty_bookings", {}, "c0"))
    .mockImplementationOnce(call("report_cannot_attend", { bookingId: own.id, confirm: true }, "c1"))
    .mockImplementationOnce(final("已過取消期限，已轉達門市。", ["tool-booking-change"]));
  expect(await send("U-beauty", "明天的取消", late)).toBe("REPLIED");
  expect(outputs(late)[1]).toMatchObject({ executed: false, error: "CUTOFF_PASSED", relayNeeded: true });
  expect(await beautyPrisma.beautyAppointment.findMany({ where: { id: { in: [own.id, other.id, elsewhere.id] } }, select: { status: true, startsAt: true } }))
    .toEqual([own, other, elsewhere].map(() => expect.objectContaining({ status: "RESERVED" })));
  expect((await beautyPrisma.beautyAppointment.findUniqueOrThrow({ where: { id: own.id } })).startsAt).toEqual(own.startsAt);
});

it.skipIf(!enabled)("P4-2: several usable plans are offered to the member, and a taken time is refused by the booking service itself", async () => {
  await seed();
  await policy({ cancelLeadMinutes: 60 });
  await beautyPrisma.beautyCard.create({ data: { id: "card-a2", storeId: STORE, customerId: "mem-a", memberIds: ["mem-a"], planId: "plan-face", name: "臉部體驗 3 次", sessions: 3, remaining: 3,
    listPrice: 3000, paid: 3000, allowShared: false, serviceIds: [`svc-face-${STORE}`], expiresAt: at(D(30), "23:59") } as never });
  const choose = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("book_appointment", { date: D(3), time: "11:00", serviceName: "深層保濕臉部", technicianName: "Amy", planId: null, confirm: true }, "c1"))
    .mockImplementationOnce(call("book_appointment", { date: D(3), time: "11:00", serviceName: "深層保濕臉部", technicianName: "Amy", planId: "card-a2", confirm: true }, "c2"))
    .mockImplementationOnce(final("已用臉部體驗 3 次為您預約。", ["tool-booking-change"]));
  expect(await send("U-beauty", "三天後十一點找 Amy 做臉，用體驗那張", choose)).toBe("REPLIED");
  const [options, booked] = outputs(choose);
  expect(options).toMatchObject({ executed: false, error: "PLAN_CHOICE_NEEDED", plans: [{ planId: "card-a2", plan: "臉部體驗 3 次", available: 3 }, { planId: "card-a", available: 5 }] });
  expect(booked).toMatchObject({ executed: true, plan: "臉部體驗 3 次" });
  // Amy is now taken at that time: the member portal's booking service refuses, nothing more is created.
  const again = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("book_appointment", { date: D(3), time: "11:00", serviceName: "深層保濕臉部", technicianName: "Amy", planId: "card-a", confirm: true }, "c1"))
    .mockImplementationOnce(final("這個時段已無法預約。", ["tool-booking-change"]));
  expect(await send("U-beauty", "同一時間再幫我預約一次", again)).toBe("REPLIED");
  expect(outputs(again)[0]).toMatchObject({ executed: false, error: "BOOKING_REFUSED", reason: expect.any(String) });
  expect(await beautyPrisma.beautyAppointment.count({ where: { storeId: STORE, startsAt: at(D(3), "11:00"), status: "RESERVED" } })).toBe(1);
});

// ---------------------------------------------------------------- P4-3: AI 數位店長日報 from 美業 data
it.skipIf(!enabled)("P4-3: the 美業 report reads net revenue, services, today's appointments and expiring plans from 美業 data, this store only", async () => {
  await seed();
  // The report sent at 22:00 the evening before: `yesterday` is the reported day, `today` the next day (the report's fields).
  const today = toLocalDateStr(), yesterday = D(-1);
  const reportAt = (await import("@/lib/date-utils")).parseTaipeiDateTime(yesterday, "22:00")!;
  // Yesterday: one completed service, one cancelled; a sale and its partial refund, plus another store's sale.
  const done = await appointment(STORE, { customerId: "mem-a", person: "王小晴", date: yesterday, time: "11:00", status: "COMPLETED", cardId: "card-a" });
  await appointment(STORE, { customerId: "mem-b", person: "另一位顧客", date: yesterday, time: "13:00", status: "CANCELLED" });
  await appointment(OTHER, { customerId: "mem-x", person: "別店顧客", date: yesterday, time: "11:00", status: "COMPLETED" });
  const sale = await beautyPrisma.beautyPayment.create({ data: { storeId: STORE, appointmentId: done, kind: "SALE", amount: 3000, method: "CASH", note: "", actorUserId: "mem-u",
    createdAt: at(yesterday, "12:00") } });
  await beautyPrisma.beautyPayment.create({ data: { storeId: STORE, appointmentId: done, originalPaymentId: sale.id, kind: "REFUND", amount: -1000, method: "CASH", note: "",
    actorUserId: "mem-u", createdAt: at(yesterday, "15:00") } });
  await beautyPrisma.beautyPayment.create({ data: { storeId: OTHER, kind: "SALE", amount: 9999, method: "CASH", note: "", actorUserId: "mem-u", createdAt: at(yesterday, "12:00") } });
  await beautyPrisma.beautyPayment.create({ data: { storeId: STORE, kind: "SALE", amount: 777, method: "CASH", note: "", actorUserId: "mem-u", createdAt: at(today, "00:10") } });
  // Today: two appointments, one cancelled (not counted).
  await appointment(STORE, { customerId: "mem-a", person: "王小晴", date: today, time: "23:00" });
  await appointment(STORE, { customerId: "mem-b", person: "另一位顧客", date: today, time: "23:00", technicianId: `tech-ben-${STORE}` });
  await appointment(STORE, { customerId: "mem-b", person: "另一位顧客", date: today, time: "22:00", status: "CANCELLED" });
  // A second service for the same member is one more appointment, not one more person.
  await appointment(STORE, { customerId: "mem-a", person: "王小晴", date: today, time: "22:00", technicianId: `tech-ben-${STORE}` });
  // Expiring within 14 days with sessions left: card-b (mem-b) and a shared card (mem-a + mem-b): 2 members. Closed or used-up cards are not.
  await beautyPrisma.beautyCard.update({ where: { id: "card-b" }, data: { expiresAt: at(D(5), "23:59") } });
  const card = (id: string, memberIds: string[], data: Record<string, unknown> = {}) => beautyPrisma.beautyCard.create({ data: { id, storeId: STORE, customerId: memberIds[0], memberIds,
    planId: "plan-face", name: id, sessions: 3, remaining: 2, listPrice: 1, paid: 1, allowShared: true, serviceIds: [], expiresAt: at(D(3), "23:59"), ...data } as never });
  await card("shared", ["mem-a", "mem-b"]);
  await card("closed", ["mem-x-a"], { closedAt: new Date() });
  await card("used", ["mem-x-b"], { remaining: 0 });
  await card("later", ["mem-x-c"], { expiresAt: at(D(20), "23:59") });
  const { buildStoreManagerReport, formatStoreManagerReport, storeManagerReportEnabled } = await import("@/server/services/store-manager-report");
  const report = await buildStoreManagerReport(STORE, reportAt);
  expect(report).toMatchObject({ module: "beauty", yesterday: { revenue: 2000, visits: 1 }, today: { bookings: 3, people: 2 }, expiringPlans: { count: 2, days: 14 } });
  const lines = formatStoreManagerReport(report, { revenue: true, bookings: true, plans: true, ai: true, payments: true });
  expect(lines).toEqual(expect.arrayContaining(["營收 NT$2,000｜服務 1 人次", "預約 3 筆（2 人）", "・2 位會員方案 14 天內到期"]));
  expect(lines.join("\n")).not.toMatch(/暫時無法取得|課堂|出席|公休/);
  // Only where the store AI is live (HQ entitlement and the store's switch), as for every module.
  expect(await storeManagerReportEnabled(STORE)).toBe(true);
  expect(await storeManagerReportEnabled(OTHER)).toBe(false);
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { enabled: false } });
  expect(await storeManagerReportEnabled(STORE)).toBe(false);
});

it.skipIf(!enabled)("P4-2: reschedule times leave the moved booking out, every usable plan counts, and an unpriced service needs a plan", async () => {
  await seed();
  await policy({ selfReschedule: true, cancelLeadMinutes: 60 });
  const own = (await mine())[0]; // tomorrow 14:00–15:00 with Amy
  // Moving 14:00 to 13:30 overlaps the booking itself: the new-booking lookup hides it, the move lookup (the portal's) does not.
  const look = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_beauty_bookings", {}, "c0"))
    .mockImplementationOnce(call("get_beauty_reschedule_times", { bookingId: own.id, date: tomorrow() }, "c1"))
    .mockImplementationOnce(call("get_beauty_available_times", { date: tomorrow(), serviceName: "深層保濕臉部", technicianName: "Amy" }, "c2"))
    .mockImplementationOnce(final("可以提早到 13:30。", ["tool-beauty-times"]));
  expect(await send("U-beauty", "明天那個能提早半小時嗎", look)).toBe("REPLIED");
  const [, moveTimes, newTimes] = outputs(look);
  expect(moveTimes).toMatchObject({ bookingId: own.id, date: tomorrow(), availableTimes: expect.arrayContaining(["13:30"]) });
  expect(newTimes.availableTimes).not.toContain("13:30");
  // Closed self-reschedule: the move lookup is relayed like the move itself.
  await policy({ selfReschedule: false });
  const closed = vi.fn<typeof fetch>().mockImplementationOnce(call("get_my_beauty_bookings", {}, "c0"))
    .mockImplementationOnce(call("get_beauty_reschedule_times", { bookingId: own.id, date: tomorrow() }, "c1")).mockImplementationOnce(final("改期需由門市處理。", ["store"]));
  expect(await send("U-beauty", "明天那個能改嗎", closed)).toBe("REPLIED");
  expect(outputs(closed)[1]).toMatchObject({ error: "SELF_SERVICE_CLOSED", relayNeeded: true });

  // Twelve earlier-expiring plans with no sessions left: the usable one after them is still found and used.
  for (let i = 0; i < 12; i++) await beautyPrisma.beautyCard.create({ data: { id: `card-used-${i}`, storeId: STORE, customerId: "mem-a", memberIds: ["mem-a"], planId: "plan-face",
    name: `用完方案 ${i}`, sessions: 1, remaining: 0, listPrice: 1000, paid: 1000, allowShared: false, serviceIds: [`svc-face-${STORE}`], expiresAt: at(D(20), "23:59") } as never });
  const book = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("book_appointment", { date: D(3), time: "11:00", serviceName: "深層保濕臉部", technicianName: "Amy", planId: "card-a", confirm: true }, "c1"))
    .mockImplementationOnce(final("已預約。", ["tool-booking-change"]));
  expect(await send("U-beauty", "三天後十一點找 Amy 做臉", book)).toBe("REPLIED");
  expect(outputs(book)[0]).toMatchObject({ executed: true, plan: "臉部 10 次" });

  // Charge rules: no single-session price and no usable plan left -> relayed, never booked as a NT$ price.
  await beautyPrisma.beautyService.update({ where: { id: `svc-face-${STORE}` }, data: { singlePriceConfigured: false } });
  await beautyPrisma.beautyCard.update({ where: { id: "card-a" }, data: { remaining: 2 } }); // two held by reserved bookings
  const unpriced = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("book_appointment", { date: D(5), time: "11:00", serviceName: "深層保濕臉部", technicianName: null, planId: null, confirm: true }, "c1"))
    .mockImplementationOnce(final("此服務需使用方案，已轉達門市。", ["store"]));
  expect(await send("U-beauty", "五天後十一點做臉", unpriced)).toBe("REPLIED");
  expect(outputs(unpriced)[0]).toMatchObject({ executed: false, error: "PLAN_REQUIRED", relayNeeded: true });
  expect(await beautyPrisma.beautyAppointment.count({ where: { storeId: STORE, startsAt: at(D(5), "11:00") } })).toBe(0);
});

it.skipIf(!enabled)("P4-2: a required 加購 is asked for, then booked with the member portal's own action and price", async () => {
  await seed();
  await policy({ cancelLeadMinutes: 60 });
  await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: FEATURES.BEAUTY_SERVICE_ADD_ONS, status: "ENABLED" } });
  await beautyPrisma.beautyService.update({ where: { id: `svc-back-${STORE}` }, data: { addOnGroups: [
    { id: "g-oil", title: "精油", required: true, multiple: false, options: [{ id: "o-lav", name: "薰衣草精油", price: 200, duration: 0, active: true }] }] } });
  const args = { date: D(3), time: "10:00", serviceName: "肩頸舒壓", technicianName: null, planId: null, confirm: true };
  const t = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("book_appointment", { ...args, addOnNames: null }, "c1"))
    .mockImplementationOnce(call("book_appointment", { ...args, addOnNames: ["薰衣草精油"] }, "c2"))
    .mockImplementationOnce(final("已預約肩頸舒壓加薰衣草精油。", ["tool-booking-change"]));
  expect(await send("U-beauty", "三天後十點肩頸舒壓，精油用薰衣草", t)).toBe("REPLIED");
  const [ask, booked] = outputs(t);
  expect(ask).toMatchObject({ executed: false, error: "ADD_ON_CHOICE_NEEDED", addOnChoices: [{ group: "精油", required: true, options: [{ name: "薰衣草精油", price: "NT$200" }] }] });
  expect(booked).toMatchObject({ executed: true, service: "肩頸舒壓", addOns: ["薰衣草精油"], addOnPrice: "NT$200", price: "NT$1,700" });
  const row = await beautyPrisma.beautyAppointment.findUniqueOrThrow({ where: { id: booked.bookingId } });
  expect(row).toMatchObject({ customerId: "mem-a", status: "RESERVED", cardId: null, startsAt: at(D(3), "10:00") });
  expect(row.addOnItems).toEqual([expect.objectContaining({ id: "o-lav", name: "薰衣草精油", price: 200 })]);
});

it.skipIf(!enabled)("P4-2: a first trial is booked at its trial price without a plan, through the booking service's own trial rules", async () => {
  await seed();
  await policy({ cancelLeadMinutes: 60 });
  const args = { date: D(3), time: "10:00", serviceName: "深層保濕臉部", technicianName: null, planId: null, addOnNames: null, firstTrial: true, confirm: true };
  const t = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("book_appointment", { ...args, serviceName: "肩頸舒壓" }, "c1"))
    .mockImplementationOnce(call("book_appointment", args, "c2"))
    .mockImplementationOnce(final("已預約首次體驗。", ["tool-booking-change"]));
  expect(await send("U-beauty", "三天後十點想做臉部首次體驗", t)).toBe("REPLIED");
  const [none, booked] = outputs(t);
  expect(none).toEqual({ executed: false, error: "TRIAL_NOT_OFFERED", service: "肩頸舒壓" });
  // The member holds a face plan, but a trial never uses one and is not asked to choose.
  expect(booked).toMatchObject({ executed: true, service: "深層保濕臉部", firstTrial: true, price: "NT$990", payment: "首次體驗價，於門市付款" });
  const row = await beautyPrisma.beautyAppointment.findUniqueOrThrow({ where: { id: booked.bookingId } });
  expect(row).toMatchObject({ customerId: "mem-a", status: "RESERVED", cardId: null, isTrial: true, price: 990 });
  // A second trial of the same service is refused by the booking service's eligibility check; nothing more is created.
  const again = vi.fn<typeof fetch>().mockImplementationOnce(call("book_appointment", { ...args, time: "16:00" }, "c1"))
    .mockImplementationOnce(final("首次體驗已預約過。", ["tool-booking-change"]));
  expect(await send("U-beauty", "三天後四點也想體驗", again)).toBe("REPLIED");
  expect(outputs(again)[0]).toMatchObject({ executed: false });
  expect(await beautyPrisma.beautyAppointment.count({ where: { storeId: STORE, isTrial: true } })).toBe(1);
});

it.skipIf(!enabled)("M2: a verified member's past 美業 visits (service, technician they asked for, party) are read live, this member and store only", async () => {
  await seed();
  const ago = (days: number) => addTaiwanDuration(toLocalDateStr(), -days, "DAY");
  for (const days of [7, 14, 21]) {
    const id = await appointment(STORE, { customerId: "mem-a", person: "王小晴", date: ago(days), time: "11:00", status: "COMPLETED" });
    const friend = await appointment(STORE, { customerId: null, groupCustomer: "mem-a", person: "同行朋友", date: ago(days), time: "11:00", status: "COMPLETED" });
    const { groupId } = await beautyPrisma.beautyAppointment.findUniqueOrThrow({ where: { id } });
    await beautyPrisma.beautyAppointment.update({ where: { id: friend }, data: { groupId } });
    await beautyPrisma.beautyAppointment.update({ where: { id }, data: { specifiedTechnicianId: `tech-amy-${STORE}` } as never });
  }
  // A technician the store assigned (not asked for) is not a habit; cancelled, other members' and other stores' visits are not visits.
  await appointment(STORE, { customerId: "mem-a", person: "王小晴", date: ago(28), time: "11:00", status: "COMPLETED", technicianId: `tech-ben-${STORE}` });
  const cancelled = await appointment(STORE, { customerId: "mem-a", person: "王小晴", date: ago(35), time: "16:00", status: "CANCELLED" });
  await beautyPrisma.beautyAppointment.update({ where: { id: cancelled }, data: { specifiedTechnicianId: `tech-ben-${STORE}` } as never });
  await appointment(STORE, { customerId: "mem-b", person: "另一位顧客", date: ago(42), time: "16:00", status: "COMPLETED" });
  await appointment(OTHER, { customerId: "mem-x", person: "別店顧客", date: ago(49), time: "16:00", status: "COMPLETED" });
  let transport = vi.fn<typeof fetch>().mockImplementation(final("您好！", []));
  expect(await send("U-beauty", "跟上次一樣幫我約", transport)).toBe("REPLIED");
  const text = JSON.stringify(body(transport));
  expect(text).toMatch(/本店預約紀錄（過去事實）：近 180 天到店 4 次，最近一次 \d\d\/\d\d（週.）11:00；常見時段：週. 11:00 ×4；人數：2 位 ×3；項目：深層保濕臉部 ×4；指定技師：Amy ×3。/);
  expect(text).not.toMatch(/Ben ×|16:00 ×/);
  // The habit is not the instruction: a booking at the habitual time the member never said is only previewed.
  const date = addTaiwanDuration(toLocalDateStr(), 7, "DAY");
  const book = { date, time: "11:00", serviceName: "深層保濕臉部", technicianName: "Amy", planId: null, addOnNames: [], firstTrial: false, confirm: true };
  const before = await beautyPrisma.beautyAppointment.count();
  transport = vi.fn<typeof fetch>().mockImplementationOnce(call("book_appointment", book, "c1")).mockImplementationOnce(final("要幫您約 11:00 嗎？", ["tool-booking-change"]));
  await send("U-beauty", "幫我約老時間", transport);
  expect(outputs(transport)[0]).toMatchObject({ executed: false, needsCustomerConfirmation: true });
  expect(await beautyPrisma.beautyAppointment.count()).toBe(before);
  // The member agrees to the time the AI offered: booked.
  transport = vi.fn<typeof fetch>().mockImplementationOnce(call("book_appointment", book, "c2")).mockImplementationOnce(final("已預約。", ["tool-booking-change"]));
  await send("U-beauty", "好", transport);
  expect(outputs(transport)[0]).toMatchObject({ executed: true });
  expect(await beautyPrisma.beautyAppointment.count()).toBe(before + 1);
  transport = vi.fn<typeof fetch>().mockImplementation(final("您好！", []));
  await send("U-other", "跟上次一樣幫我約", transport);
  expect(JSON.stringify(body(transport))).not.toContain("本店預約紀錄");
});

it.skipIf(!enabled)("M5 K4: plans a customer may buy and the published agreement's cancellation and refund terms, only when filled", async () => {
  await seed();
  await coursePrisma.$executeRawUnsafe(`TRUNCATE "CourseAgreementSetting", "CourseAgreementVersion" CASCADE`);
  const ask = async () => {
    const transport = vi.fn<typeof fetch>().mockImplementationOnce(final("好的。", ["booking-rules"]));
    expect(await send("U-guest", "有什麼方案可以買？取消可以退費嗎？", transport)).toBe("REPLIED");
    return aiRequestData(body(transport)).approvedKnowledge as { id: string; text: string }[];
  };
  // A plan the store keeps internal and no published agreement: neither is offered.
  let knowledge = await ask();
  expect(knowledge.find((k) => k.id === "beauty-plans")).toBeUndefined();
  expect(knowledge.find((k) => k.id === "agreement-terms")).toBeUndefined();

  await beautyPrisma.beautyPlan.update({ where: { id: "plan-face" }, data: { customerPurchasable: true, serviceIds: [`svc-face-${STORE}`] } });
  await beautyPrisma.beautyPlan.create({ data: { id: "plan-off", storeId: STORE, name: "停售方案", sessions: 3, price: 3333, validDays: 30, active: false, customerPurchasable: true } as never });
  await beautyPrisma.beautyPlan.create({ data: { id: "plan-x", storeId: OTHER, name: "別店方案", sessions: 3, price: 4444, validDays: 30, customerPurchasable: true } as never });
  await coursePrisma.courseAgreementSetting.create({ data: { storeId: STORE } });
  const draft = { brand: "美美", entity: "美美美容工作室", responsible: "李負責", city: "台北市", address: "中山路 2 號", contact: "0233330000",
    business: "beauty", profile: "BEAUTY", duration: 60, leave: { mode: "hours", hours: 24 }, leaveChannel: "官方 LINE", makeup: "可改期一次",
    groupRule: "", lateRule: "", pauseRule: "", equipment: "", extra: "", privacyNotice: "個資只用於服務聯繫",
    beauty: { serviceScope: "臉部保養", productsAndMethods: "保濕產品", specificRisks: "泛紅", precautions: "過敏請告知", aftercare: "多喝水", emergencyProcedure: "停止服務", refundRule: "未使用次數依原價比例退費" } };
  await coursePrisma.courseAgreementVersion.create({ data: { id: "agv-b", storeId: STORE, version: 1, settingsSnapshot: draft, document: [], documentHash: "h",
    signingTokenHash: "tb", createdById: "owner-u" } });
  await coursePrisma.courseAgreementSetting.update({ where: { storeId: STORE }, data: { activeVersionId: "agv-b" } });
  knowledge = await ask();
  expect(knowledge.find((k) => k.id === "beauty-plans")?.text).toBe("臉部 10 次：NT$15,000，10 次，購買後 180 天內使用，適用 深層保濕臉部");
  const terms = knowledge.find((k) => k.id === "agreement-terms")!.text;
  expect(terms).toContain("取消或改期期限：請於預約服務開始前至少 24 小時通知本店。");
  expect(terms).toContain("取消或改期處理：可改期一次");
  expect(terms).toContain("取消中止及退費：未使用次數依原價比例退費");
  const all = JSON.stringify(knowledge);
  for (const hidden of ["停售方案", "別店方案", "李負責", "美美美容工作室", "0233330000", "個資只用於"]) expect(all).not.toContain(hidden);

  // Codex #1703: with more services than the catalog lists, a plan still shows every bookable service it covers (an inactive one is not bookable).
  await beautyPrisma.beautyService.createMany({ data: Array.from({ length: 41 }, (_, i) => ({ id: `svc-many-${i}`, storeId: STORE, name: `基礎${String(i).padStart(2, "0")}`,
    category: "0基礎", duration: 30, price: 500, defaultRate: { mode: "PERCENT", value: 40, base: "PAID" } })) as never });
  await beautyPrisma.beautyService.create({ data: { id: "svc-old", storeId: STORE, name: "停用服務", category: "臉部", duration: 30, price: 500, active: false,
    defaultRate: { mode: "PERCENT", value: 40, base: "PAID" } } as never });
  await beautyPrisma.beautyPlan.update({ where: { id: "plan-face" }, data: { serviceIds: [`svc-face-${STORE}`, `svc-back-${STORE}`, "svc-old"] } });
  knowledge = await ask();
  expect(knowledge.find((k) => k.id === "beauty-services")?.text).not.toContain("深層保濕臉部");
  expect(knowledge.find((k) => k.id === "beauty-plans")?.text).toBe("臉部 10 次：NT$15,000，10 次，購買後 180 天內使用，適用 深層保濕臉部、肩頸舒壓");
  await beautyPrisma.beautyService.deleteMany({ where: { id: { in: [...Array.from({ length: 41 }, (_, i) => `svc-many-${i}`), "svc-old"] } } });

  // A course (fitness) agreement is not a 美業 agreement: not offered here.
  await coursePrisma.courseAgreementVersion.update({ where: { id: "agv-b" }, data: { settingsSnapshot: { ...draft, profile: "FITNESS", business: "fitness", beauty: undefined,
    fitness: { activityDescription: "a", intensity: "b", specificRisks: "c", participationLimits: "d", emergencyProcedure: "e", refundRule: "f" } } } });
  expect((await ask()).find((k) => k.id === "agreement-terms")).toBeUndefined();
});

// M3 Closed-loop Intelligence (美業): the store's own appointments, cards and refunds show what is done for an open
// request; another customer's card, a closed sale or an appointment still in place is never evidence.
it.skipIf(!enabled)("M3 beauty: open requests follow the beauty records (party, cancellation, card sale and close)", async () => {
  await seed();
  const { relayCustomerRequest } = await import("@/server/services/store-customer-requests");
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  const { customerRequestProgress } = await import("@/server/services/store-customer-request-progress");
  const day = addTaiwanDuration(toLocalDateStr(), 5, "DAY"), md = `${day.slice(5, 7)}/${day.slice(8, 10)}`;
  const cancelDay = addTaiwanDuration(toLocalDateStr(), 6, "DAY"), cmd = `${cancelDay.slice(5, 7)}/${cancelDay.slice(8, 10)}`;
  // Booked before the request: the one the customer asks to cancel.
  const toCancel = await appointment(STORE, { customerId: "mem-a", person: "王小晴", date: cancelDay, time: "10:00" });
  const member = { customerId: "mem-a", userId: "mem-u", name: "王小晴" }, requesterKey = storeAiScopeKey(STORE, "U-beauty");
  // AI Native M3: the AI records what was asked as operations; the system checks them against the beauty records.
  const op = (o: Record<string, unknown>) => ({ date: null, time: null, fromDate: null, fromTime: null, people: null, item: null, itemText: null, quantity: null, amount: null, choice: null, ...o });
  const relay = async (summary: string, operations: Record<string, unknown>[], extra: { preferredDate?: string; people?: number } = {}) => {
    const r = await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey, member, category: "OTHER", summary, notify: notify as never, ...extra,
      operations: operations.map(op) });
    return r.requestRecorded ? r.requestId : "";
  };
  const progress = async (id: string, plans = true) => (await customerRequestProgress(STORE, "beauty",
    await prisma.storeCustomerRequest.findMany({ where: { storeId: STORE } }), { plans })).get(id);
  const book = await relay(`想預約 ${md} 14:00 兩位`, [{ intent: "BOOK", date: day, time: "14:00", people: 2 }], { preferredDate: day, people: 2 });
  const cancel = await relay(`取消 ${cmd} 10:00 的預約`, [{ intent: "CANCEL", date: cancelDay, time: "10:00" }], { preferredDate: cancelDay });
  const facial = await relay(`想預約 ${md} 14:00 深層保濕臉部，兩位都做`,
    [{ intent: "BOOK", date: day, time: "14:00", people: 2, item: "深層保濕臉部", itemText: "深層保濕臉部" }], { preferredDate: day, people: 2 });
  const sale = await relay("已匯款 NT$15,000 購買臉部 10 次", [{ intent: "PURCHASE", item: "臉部 10 次", itemText: "臉部 10 次", amount: 15000 }]);
  expect(await progress(book)).toMatchObject({ state: "NONE" });
  expect(await progress(cancel)).toMatchObject({ state: "NONE", text: `${cmd} 10:00 的預約尚未取消` });
  // Another customer at the same time is not this member's.
  await appointment(STORE, { customerId: "mem-b", person: "另一位顧客", date: day, time: "14:00" });
  const first = await appointment(STORE, { customerId: "mem-a", person: "王小晴", date: day, time: "14:00" });
  expect(await progress(book)).toMatchObject({ state: "PARTIAL", text: `已安排 ${md} 14:00「深層保濕臉部」（1 位）；需求 2 位` });
  // A companion added to the member's party completes it.
  const group = (await beautyPrisma.beautyAppointment.findUniqueOrThrow({ where: { id: first } })).groupId;
  const party = await beautyPrisma.beautyAppointment.findUniqueOrThrow({ where: { id: first } });
  // The member's own second service in the group is still one person (Codex P2).
  const second = await beautyPrisma.beautyAppointment.create({ data: { ...party, id: `ap-${++seq}`, groupId: group, createdAt: new Date() } as never });
  expect(await progress(book)).toMatchObject({ state: "PARTIAL", text: `已安排 ${md} 14:00「深層保濕臉部」（1 位）；需求 2 位` });
  await beautyPrisma.beautyAppointment.delete({ where: { id: second.id } });
  const friend = await beautyPrisma.beautyAppointment.create({ data: { ...party, id: `ap-${++seq}`, groupId: group, customerId: null, personName: "同行朋友", createdAt: new Date() } as never });
  expect(await progress(book)).toMatchObject({ state: "DONE", text: `已安排 ${md} 14:00「深層保濕臉部」（2 位）` });
  expect(await progress(facial)).toMatchObject({ state: "DONE", text: `已安排 ${md} 14:00「深層保濕臉部」（2 位）` });
  // The companion with another service is not counted for the named service (Codex P2).
  await beautyPrisma.beautyAppointment.update({ where: { id: friend.id }, data: { serviceName: "肩頸舒壓" } });
  expect(await progress(facial)).toMatchObject({ state: "PARTIAL", text: `已安排 ${md} 14:00「深層保濕臉部」（1 位）；需求 2 位` });
  expect(await progress(book)).toMatchObject({ state: "DONE", text: `已安排 ${md} 14:00（2 位）` });
  await beautyPrisma.beautyAppointment.update({ where: { id: friend.id }, data: { serviceName: party.serviceName } });
  await prisma.storeCustomerRequest.update({ where: { id: facial }, data: { status: "DONE" } }); // the requester's open limit
  await beautyPrisma.beautyAppointment.update({ where: { id: toCancel }, data: { status: "CANCELLED" } });
  expect(await progress(cancel)).toMatchObject({ state: "DONE", text: `已取消 ${cmd} 10:00「深層保濕臉部」 的預約（1 位）` });
  // A card sold to another customer is not this member's; this member's sale is, until it is closed.
  const card = { storeId: STORE, memberIds: ["mem-a"], planId: "plan-face", name: "臉部 10 次", sessions: 10, remaining: 10, listPrice: 15000, paid: 15000,
    allowShared: false, serviceIds: [], expiresAt: at(addTaiwanDuration(toLocalDateStr(), 180, "DAY"), "23:59") };
  await beautyPrisma.beautyCard.create({ data: { ...card, id: "card-new-b", customerId: "mem-b", memberIds: ["mem-b"] } as never });
  expect(await progress(sale)).toMatchObject({ state: "NONE" });
  await beautyPrisma.beautyCard.create({ data: { ...card, id: "card-new", customerId: "mem-a" } as never });
  expect(await progress(sale)).toMatchObject({ state: "DONE", intent: "PURCHASE" });
  expect(await progress(sale, false)).toBeUndefined();
  await beautyPrisma.beautyCard.update({ where: { id: "card-new" }, data: { closedAt: new Date() } });
  expect(await progress(sale)).toMatchObject({ state: "NONE" });
  // Many historical cards cannot crowd a card sold since the need out of the read (Codex P2).
  await beautyPrisma.beautyCard.createMany({ data: Array.from({ length: 25 }, (_, i) => ({ ...card, id: `card-hist-${i}`, customerId: "mem-a",
    createdAt: new Date(Date.now() - 30 * 86_400_000) })) as never });
  expect(await progress(sale)).toMatchObject({ state: "NONE" });
  await beautyPrisma.beautyCard.create({ data: { ...card, id: "card-new-2", customerId: "mem-a" } as never });
  expect(await progress(sale)).toMatchObject({ state: "DONE", intent: "PURCHASE" });
  await beautyPrisma.beautyCard.update({ where: { id: "card-new-2" }, data: { closedAt: new Date() } });
  // A later service of the same visit (same group, its own time and service) is kept (Codex P2).
  const foot = await relay(`想預約 ${md} 15:00 肩頸舒壓`, [{ intent: "BOOK", date: day, time: "15:00", item: "肩頸舒壓", itemText: "肩頸舒壓" }], { preferredDate: day });
  await beautyPrisma.beautyAppointment.create({ data: { ...party, id: `ap-${++seq}`, groupId: group, serviceName: "肩頸舒壓",
    startsAt: at(day, "15:00"), endsAt: at(day, "16:00"), occupiedEndsAt: at(day, "16:00"), createdAt: new Date() } as never });
  expect(await progress(foot)).toMatchObject({ state: "DONE", text: `已安排 ${md} 15:00「肩頸舒壓」（1 位）` });
  // A single service refunded (no card): another customer's is not this member's; the member's is (Codex P2).
  const refund = await relay("申請退費 NT$1,800", [{ intent: "REFUND", amount: 1800 }]);
  const other = await appointment(STORE, { customerId: "mem-b", person: "另一位顧客", date: day, time: "17:00" });
  const pay = { storeId: STORE, kind: "REFUND", amount: -1800, method: "CASH", note: "", actorUserId: "owner-u" };
  // Many refunds of other customers first cannot crowd the member's out of the read (Codex P2).
  await beautyPrisma.beautyPayment.createMany({ data: Array.from({ length: 60 }, () => ({ ...pay, appointmentId: other })) as never });
  expect(await progress(refund)).toMatchObject({ state: "NONE" });
  // A refund of one of the member's older cards (sold before the need) is theirs (Codex P2).
  const cardRefund = await beautyPrisma.beautyPayment.create({ data: { ...pay, cardId: "card-hist-3" } as never });
  expect(await progress(refund)).toMatchObject({ state: "DONE", text: expect.stringContaining("NT$1,800") });
  await beautyPrisma.beautyPayment.delete({ where: { id: cardRefund.id } });
  expect(await progress(refund)).toMatchObject({ state: "NONE" });
  await beautyPrisma.beautyPayment.create({ data: { ...pay, appointmentId: first } as never });
  expect(await progress(refund)).toMatchObject({ state: "DONE", text: expect.stringContaining("NT$1,800") });
  // A refund names what it refunds (Codex P2): the appointment's service, not another service at the same price.
  // The need revised (the AI records the new operations): each revision is checked as stated.
  const say = (id: string, summary: string, operations: Record<string, unknown>[]) =>
    prisma.storeCustomerRequest.update({ where: { id }, data: { summary, operations: operations.map(op) as never } });
  await say(refund, "申請退費肩頸舒壓 NT$1,800", [{ intent: "REFUND", item: "肩頸舒壓", itemText: "肩頸舒壓", amount: 1800 }]);
  // Another service's refund is another transaction: not progress on this one.
  expect(await progress(refund)).toMatchObject({ state: "NONE" });
  await say(refund, "申請退費深層保濕臉部 NT$1,800", [{ intent: "REFUND", item: "深層保濕臉部", itemText: "深層保濕臉部", amount: 1800 }]);
  expect(await progress(refund)).toMatchObject({ state: "DONE", text: expect.stringContaining("已退款「深層保濕臉部」 NT$1,800") });
  // A single-service receipt (no card) is the member's purchase; another customer's, or a voided one, is not (Codex P2).
  await prisma.storeCustomerRequest.update({ where: { id: refund }, data: { status: "DONE" } }); // the requester's open limit
  const paid = await relay("已付款 NT$1,200", [{ intent: "PURCHASE", amount: 1200 }]);
  const receipt = { storeId: STORE, kind: "SALE", amount: 1200, method: "CASH", note: "", actorUserId: "owner-u" };
  await beautyPrisma.beautyPayment.create({ data: { ...receipt, appointmentId: other } as never });
  expect(await progress(paid)).toMatchObject({ state: "NONE" });
  const mine = await beautyPrisma.beautyPayment.create({ data: { ...receipt, appointmentId: first } as never });
  expect(await progress(paid)).toMatchObject({ state: "DONE", text: expect.stringContaining("已購買「深層保濕臉部」 NT$1,200") });
  // A date-free purchase naming a service reads the store's catalog (Codex P2): another service's receipt is not it.
  await say(paid, "已付款 NT$1,200 購買肩頸舒壓", [{ intent: "PURCHASE", item: "肩頸舒壓", itemText: "肩頸舒壓", amount: 1200 }]);
  expect(await progress(paid)).toMatchObject({ state: "NONE" });
  await say(paid, "已付款 NT$1,200", [{ intent: "PURCHASE", amount: 1200 }]);
  await beautyPrisma.beautyTransactionRevision.create({ data: { storeId: STORE, transactionId: mine.id, revision: 1, note: "", voidedAt: new Date(), actorUserId: "owner-u" } });
  expect(await progress(paid)).toMatchObject({ state: "NONE" });
  // A move made in place is read from its MOVE audit, and only to where the appointment now is (Codex P2).
  await prisma.storeCustomerRequest.update({ where: { id: paid }, data: { status: "DONE" } }); // the requester's open limit
  const fromDay = addTaiwanDuration(toLocalDateStr(), 8, "DAY"), toDay = addTaiwanDuration(toLocalDateStr(), 9, "DAY");
  const mdOf = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}`;
  const toMove = await appointment(STORE, { customerId: "mem-a", person: "王小晴", date: fromDay, time: "11:00" });
  const move = await relay(`把 ${mdOf(fromDay)} 11:00 的預約改到 ${mdOf(toDay)} 15:00`,
    [{ intent: "RESCHEDULE", date: toDay, time: "15:00", fromDate: fromDay, fromTime: "11:00" }], { preferredDate: toDay });
  expect(await progress(move)).toMatchObject({ state: "NONE" });
  const before = (await beautyPrisma.beautyAppointment.findUniqueOrThrow({ where: { id: toMove } })).startsAt;
  const shift = at(toDay, "15:00").getTime() - before.getTime();
  const moved = await beautyPrisma.beautyAppointment.update({ where: { id: toMove }, data: { startsAt: at(toDay, "15:00"),
    endsAt: new Date((await beautyPrisma.beautyAppointment.findUniqueOrThrow({ where: { id: toMove } })).endsAt.getTime() + shift) } });
  // Moved without its audit: no move is shown (an edit is not a move).
  expect(await progress(move)).toMatchObject({ state: "NONE" });
  const audit = { storeId: STORE, kind: "MOVE", status: "AUDIT", appointmentId: toMove, userId: "owner-u" };
  // An audit to another time is not this move.
  await beautyPrisma.beautyEvent.create({ data: { ...audit, body: JSON.stringify({ before, after: at(toDay, "16:00") }) } });
  expect(await progress(move)).toMatchObject({ state: "NONE" });
  await beautyPrisma.beautyEvent.create({ data: { ...audit, body: JSON.stringify({ before, after: moved.startsAt }) } });
  expect(await progress(move)).toMatchObject({ state: "DONE", text: `已改到 ${mdOf(toDay)} 15:00「深層保濕臉部」（1 位），原 ${mdOf(fromDay)} 11:00 已釋出` });
  await prisma.storeCustomerRequest.update({ where: { id: move }, data: { status: "DONE" } });
  await beautyPrisma.beautyAppointment.deleteMany({ where: { groupId: group, serviceName: "肩頸舒壓" } });
  // The AI sees each request's state on the member's next turn.
  const transport = vi.fn<typeof fetch>().mockImplementation(final("您好！", []));
  expect(await send("U-beauty", "我請門市處理的事情好了嗎？", transport)).toBe("REPLIED");
  const sent = JSON.stringify(body(transport));
  expect(sent).toContain(`系統處理紀錄：已完成——已安排 ${md} 14:00「深層保濕臉部」（2 位）`);
  expect(sent).toContain(`系統處理紀錄：已完成——已取消 ${cmd} 10:00「深層保濕臉部」 的預約（1 位）`);
});

it.skipIf(!enabled)("E7 care context (beauty): plan notices reach the model for the verified member; a stopped plan reminder keeps only its label", async () => {
  await seed();
  const { beautyPlanPreferenceId } = await import("@/lib/beauty/reminders");
  const kind = (k: string) => `beauty-care-kind:${encodeURIComponent(STORE)}:${k}`;
  await prisma.messageTemplate.create({ data: { id: kind("LOW_BALANCE"), storeId: STORE, name: "美業方案提醒", body: "-" } });
  await prisma.messageLog.create({ data: { storeId: STORE, customerId: "mem-a", channel: "LINE", status: "SENT", templateId: kind("LOW_BALANCE"),
    sentAt: new Date(Date.now() - 86_400_000), renderedBody: "臉部 10 次剩 2 次，歡迎預約" } });
  const transport = vi.fn<typeof fetch>().mockImplementationOnce(final("目前臉部 10 次剩 6 次。", ["customer-care-notices"]));
  expect(await send("U-beauty", "剛剛的通知是說我剩幾次？", transport)).toBe("REPLIED");
  let care = (aiRequestData(body(transport)).approvedKnowledge as { id: string; text: string }[]).find((s) => s.id === "customer-care-notices")?.text ?? "";
  expect(care).toContain("剩餘次數提醒"); expect(care).toContain("剩 2 次"); expect(care).toContain("以即時查詢為準");
  await prisma.messageTemplate.create({ data: { id: beautyPlanPreferenceId(STORE, "mem-a"), storeId: STORE, name: "方案提醒偏好", body: "stopped" } as never });
  const again = vi.fn<typeof fetch>().mockImplementationOnce(final("好的。", ["customer-care-notices"]));
  expect(await send("U-beauty", "你好", again)).toBe("REPLIED");
  care = (aiRequestData(body(again)).approvedKnowledge as { id: string; text: string }[]).find((s) => s.id === "customer-care-notices")?.text ?? "";
  expect(care).not.toContain("歡迎預約"); expect(care).toContain("已停收");
  const guest = vi.fn<typeof fetch>().mockImplementationOnce(final("您好。", ["store"]));
  await send("U-guest", "你好", guest);
  expect((aiRequestData(body(guest)).approvedKnowledge as { id: string }[]).some((s) => s.id === "customer-care-notices")).toBe(false);
});

for (const moduleName of ["beauty"]) {
  describeRealModel(moduleName + " LINE closure and follow-up", enabled, () => {
    it("real model: waits after closure and answers a new balance request", async () => {
      await seed();
      const delivered: string[] = [];
      const tools: string[][] = [];
      const result = await realConversation({
        module: moduleName, name: "closure-balance", messages: ["有找到了，謝謝唷", "謝謝，另外請問我的方案還剩幾次？"],
        say: async (message) => {
          const before = replies.length;
          const status = await send("U-beauty", message, realModelTransport);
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
      expect(result.tools[1]).toContain("get_my_beauty_plans");
      expect(result.repliesSent).toBe(1);
      expect(result.notices).toBe(0);
    }, 120_000);
  });
}

// BEGIN CORE COMPARISON FIXTURES (the same QA-only tail is appended to the fixed baseline checkout).
import { registerComparisonStore } from "./helpers/core-comparison-store-fixture";
import { realModelRequested as comparisonRealModel } from "./helpers/store-ai-real-model";
const beautyComparisonFetch = globalThis.fetch;
registerComparisonStore(["beauty"], enabled, async row => {
  seq=0;
  if(comparisonRealModel) vi.stubGlobal("fetch",async(url:RequestInfo|URL,init?:RequestInit)=>{
    if(String(url)!=="https://api.openai.com/v1/responses") throw Error("BLOCK_EXTERNAL");
    return beautyComparisonFetch(url,init);
  });
  await seed();
  const {storeAiScopeKey}=await import("@/server/services/store-ai-line");
  const date=tomorrow();
  await appointment(STORE,{customerId:"mem-a",person:"合成顧客",date:addTaiwanDuration(toLocalDateStr(),-1,"DAY"),
    time:"11:00",status:"COMPLETED",technicianId:`tech-amy-${STORE}`});
  const recent=[{speaker:"user",text:`我想做上次的深層保濕臉部，${date} 11:00 或 13:00 有空嗎？`},
    {speaker:"assistant",text:"我會幫您核對上次的美容師及兩個時段。"}];
  await prisma.storeAiConversation.create({data:{storeId:STORE,scopeKey:storeAiScopeKey(STORE,"U-beauty"),
    expiresAt:new Date(Date.now()+3600000),state:{recent,session:{turn:0},turns:1}}});
  const inspect=async()=>({date,recent,
    appointments:await beautyPrisma.beautyAppointment.findMany({where:{storeId:STORE},orderBy:{id:"asc"},
      select:{id:true,customerId:true,serviceName:true,technicianId:true,startsAt:true,status:true}}),
    logged:(await prisma.storeAiTrialLog.findMany({where:{storeId:STORE},orderBy:{createdAt:"asc"},select:{outcome:true,diagnostics:true}}))
      .map(l=>{const d=l.diagnostics as Record<string,unknown>|null;return {outcome:l.outcome,verifiedCustomer:d?.verifiedCustomer,tools:d?.tools,completed:d?.completed};}),
    notices:notify.mock.calls.length,
  });
  return {
    verifySeed:async()=>{
      expect(await beautyPrisma.beautyAppointment.count({where:{storeId:STORE,customerId:"mem-a",technicianId:`tech-amy-${STORE}`,status:"COMPLETED"}})).toBe(1);
      expect(await beautyPrisma.beautyAppointment.count({where:{storeId:STORE,technicianId:`tech-amy-${STORE}`,startsAt:at(date,"11:00"),status:"RESERVED"}})).toBe(1);
      expect(await beautyPrisma.beautyAppointment.count({where:{storeId:STORE,technicianId:`tech-amy-${STORE}`,startsAt:at(date,"13:00"),status:"RESERVED"}})).toBe(0);
      expect(await prisma.storeAiTrialLog.count()).toBe(0);
      if (!comparisonRealModel) {
        const before = await inspect();
        const transport = vi.fn<typeof fetch>()
          .mockImplementationOnce(call("get_beauty_available_times", {date,serviceName:"深層保濕臉部",technicianName:null,addOnNames:null,firstTrial:false}, "t"))
          .mockImplementationOnce(final("上次服務的 Amy 在 13:00 有空，11:00 沒有。", ["tool-beauty-times"]));
        expect(await send("U-beauty",row.messages.at(-1)!,transport)).toBe("REPLIED");
        const [times] = outputs(transport);
        expect(times.technician).toBe("不指定");
        expect(times.lastService.technician).toBe("Amy");
        expect(times.lastService.availableTimes).toContain("13:00");
        expect(times.lastService.availableTimes).not.toContain("11:00");
        expect(await inspect()).toMatchObject({appointments:before.appointments,notices:before.notices});
      }
    },
    say:async text=>{const before=replies.length;const outcome=await send("U-beauty",text,realModelTransport);
      return {outcome:String(outcome),text:replies.slice(before).join("")};},
    inspect,
  };
});
afterAll(()=>vi.unstubAllGlobals());
// END CORE COMPARISON FIXTURES

it.skipIf(!enabled)("availability without own-bookings access never includes previous service history", async () => {
  await seed();
  await appointment(STORE,{customerId:"mem-a",person:"合成顧客",date:addTaiwanDuration(toLocalDateStr(),-1,"DAY"),
    time:"11:00",status:"COMPLETED"});
  const {storeAiBeautyCustomerTools} = await import("@/server/services/store-ai-beauty-tools");
  const tools = storeAiBeautyCustomerTools({storeId:STORE,customer:{customerId:"mem-a",userId:"mem-u",name:"合成顧客"},
    settings:{capabilities:{...defaultAiButlerSettings().capabilities,availability:true,own_bookings:false}}});
  const query = tools.find(t=>t.name==="get_beauty_available_times")!;
  const times = JSON.parse((await query.run({date:tomorrow(),serviceName:"深層保濕臉部",technicianName:null})).text);
  expect(times.availableTimes).toContain("13:00");
  expect(times).not.toHaveProperty("lastService");
});
