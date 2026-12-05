// Isolated acceptance of the store AI for a 美業 store on its own configured official LINE (P4-1, read-only), on a
// disposable full-schema PostgreSQL with the course (rooms) and 美業 tables. Real 美業 services: catalog, member slots,
// bookings and plans; the model is scripted.
// Run: STORE_AI_WORK_PG_TESTS=1 DATABASE_URL=... npx vitest run src/__tests__/store-ai-beauty.pg.test.ts
import { FEATURES } from "@/lib/feature-flags";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { aiRequestData } from "./helpers/ai-request";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: () => undefined }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/runtime-env", () => ({ isPreviewExternalIntegrationBlocked: () => false }));
vi.mock("@/lib/base-url", () => ({ deriveBaseUrl: () => "https://www.steamfoot.com" }));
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
  handleStoreAiLineText({ storeId: STORE, lineUserId, text, replyToken: "rt", webhookEventId: `beauty-evt-${++event}`, sourceType: "user", env, transport,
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
  for (const table of ["BeautyAppointment", "BeautyGroup", "BeautyCard", "BeautyPlan", "BeautyTechnician", "BeautyService", "BeautySetting", "CourseRoom"])
    await prisma.$executeRawUnsafe(`TRUNCATE "${table}" CASCADE`);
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
  expect(rules).toContain("門市未開放自行改期");
  const capabilities = knowledge.find((s) => s.id === "capabilities")!.text;
  for (const c of AI_BUTLER_CAPABILITIES.filter((c) => !STORE_AI_MODULE_CAPABILITIES.beauty.includes(c.key))) expect(capabilities).not.toContain(c.label);
  expect(capabilities).toContain("AI 目前只查詢，不直接處理");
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
  expect(toolNames(transport)).toEqual(["forget_memory", "get_beauty_available_times", "get_my_beauty_bookings", "get_my_beauty_plans", "relay_customer_request", "remember_preference"]);
  for (const tool of body(transport).tools as { name: string; parameters: { properties: object; required: string[] } }[])
    expect([tool.name, [...tool.parameters.required].sort()]).toEqual([tool.name, Object.keys(tool.parameters.properties).sort()]);
  const [bookings, plans, times] = outputs(transport);
  expect(bookings.bookings).toEqual([
    { bookingId: expect.stringMatching(/^ap-/), date: tomorrow(), weekday: expect.any(String), time: "14:00", endTime: "15:00", service: "深層保濕臉部", technician: "Amy" },
    { bookingId: expect.stringMatching(/^ap-/), date: tomorrow(), weekday: expect.any(String), time: "15:00", endTime: "16:00", service: "深層保濕臉部", technician: "Amy", person: "同行朋友" },
  ]);
  expect(bookings.changeRules).toContain("門市未開放自行改期");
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
