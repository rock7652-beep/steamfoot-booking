// Isolated acceptance (not run in CI): a brand-new, unlinked LINE user talks to 暖暖蒸足's official
// account through the real webhook route (real HMAC signature), the real OpenAI model and the real
// tools, on an isolated PostgreSQL seeded with 暖暖蒸足's public configuration. Only outbound LINE
// API calls are captured instead of being sent (no real LINE account is involved).
// Run: STORE_AI_ACCEPTANCE=1 DATABASE_URL=<isolated> OPENAI_API_KEY=proxy-injected npx vitest run src/__tests__/acceptance
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const enabled = process.env.STORE_AI_ACCEPTANCE === "1";
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined, updateTag: () => undefined }));
// The production-only outbound gate is opened in-process: every LINE call below is captured, none is sent.
vi.mock("@/lib/runtime-env", async (original) => ({ ...(await original<object>()), isPreviewExternalIntegrationBlocked: () => false }));

const SECRET = "isolated-acceptance-channel-secret";
Object.assign(process.env, {
  LINE_ZHUBEI_CHANNEL_SECRET: SECRET, LINE_ZHUBEI_CHANNEL_ACCESS_TOKEN: "isolated-acceptance-token",
  BRAND_AI_ENABLED: "1", OPENAI_API_KEY: process.env.OPENAI_API_KEY || "proxy-injected",
  LINE_DELIVERY_RESUME_AT: "2026-01-01T00:00:00.000Z", NEXTAUTH_URL: "https://www.steamfoot.com",
  DIGITAL_BUTLER_ENCRYPTION_KEY: process.env.DIGITAL_BUTLER_ENCRYPTION_KEY ?? "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
});

// Outbound LINE API calls are captured; everything else (OpenAI) goes out for real.
type Captured = { at: number; kind: "reply" | "push" | "other"; to?: string; messages: unknown[] };
const line: Captured[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith("https://api.line.me/")) {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    line.push({ at: Date.now(), kind: url.includes("/reply") ? "reply" : url.includes("/push") ? "push" : "other", to: body.to, messages: body.messages ?? [] });
    if (url.includes("/profile")) return new Response("{}", { status: 404 });
    // A synthetic rich menu (test fixture shaped like the store's menu); only read with GET, never changed.
    if (url.endsWith("/user/all/richmenu")) return Response.json({ richMenuId: "richmenu-acceptance" });
    if (url.endsWith("/richmenu/richmenu-acceptance")) return Response.json({ richMenuId: "richmenu-acceptance", areas: [
      { action: { type: "message", label: "六色汗案例", text: "六色汗案例" } },
      { action: { type: "message", label: "了解蒸足", text: "我想了解蒸足" } },
      { action: { type: "uri", label: "會員專區", uri: "https://liff.line.me/2010761154-duGBs1Ng" } },
      { action: { type: "message", label: "交通資訊", text: "門市交通資訊" } },
    ] });
    return Response.json({});
  }
  return realFetch(input, init);
}) as typeof fetch;

const STORE = "store-zhubei", DEST = "Uisolated-acceptance-destination", MANAGER = "Uisolated-manager", GUEST = "Uisolated-new-guest";
const { prisma } = await import("@/lib/db");
const { POST } = await import("@/app/api/line/webhook/route");
const phase = process.env.ACCEPTANCE_PHASE ?? "guest";
const out = process.env.ACCEPTANCE_OUT ?? `/tmp/store-ai-acceptance-${phase}.json`;
const transcript: Record<string, unknown>[] = [];

async function seed() {
  // 暖暖蒸足's public configuration (read-only copy): store, hours, public plans, trial price, AI settings, flow.
  await prisma.store.create({ data: { id: STORE, slug: "zhubei", name: "暖暖蒸足", industryModule: "STEAMFOOT", plan: "ALLIANCE", lineDestination: DEST, digitalButlerEnabled: true } });
  await prisma.shopConfig.create({ data: { storeId: STORE, shopName: "竹北店", address: "302新竹縣竹北市中崙里科大一路80號", mapUrl: "https://maps.app.goo.gl/EyqUvkAaHCxu6iWz5?g_st=ic",
    trialEnabled: true, trialDefaultPrice: 499, bookingWindowDays: 60, customerBookingLeadMinutes: 30 } });
  const segs = { a: { openTime: "10:00", closeTime: "12:00", slotInterval: 60, defaultCapacity: 6 }, b: { openTime: "14:00", closeTime: "17:00", slotInterval: 60, defaultCapacity: 6 }, c: { openTime: "17:30", closeTime: "20:30", slotInterval: 60, defaultCapacity: 6 } };
  const hours: { d: number; open: boolean; o?: string; c?: string; seg?: object[] }[] = [
    { d: 0, open: false }, { d: 1, open: true, o: "10:00", c: "12:00", seg: [segs.a] },
    { d: 2, open: true, o: "10:00", c: "20:30", seg: [segs.a, segs.b, segs.c] }, { d: 3, open: true, o: "10:00", c: "20:30", seg: [segs.a, segs.b, segs.c] },
    { d: 4, open: false }, { d: 5, open: true, o: "14:30", c: "20:30", seg: [{ openTime: "14:30", closeTime: "20:30", slotInterval: 60, defaultCapacity: 6 }] },
    { d: 6, open: true, o: "10:00", c: "17:00" }];
  for (const h of hours)
    await prisma.businessHours.create({ data: { storeId: STORE, dayOfWeek: h.d, isOpen: h.open, openTime: h.o ?? null, closeTime: h.c ?? null, slotInterval: 60, defaultCapacity: 6, ...(h.seg ? { segments: h.seg } : {}) } });
  const plans = [["單次", "SINGLE", 799, 1, 15, null, 2], ["3堂", "PACKAGE", 1500, 3, 7, "3 堂套餐", 3], ["5堂", "PACKAGE", 2999, 5, 60, "5 堂課程", 3], ["10堂", "PACKAGE", 5990, 10, 150, "10 堂課程", 4], ["22堂", "PACKAGE", 12000, 22, 365, "22 堂課程", 5]] as const;
  for (const [name, category, price, sessionCount, validityDays, description, sortOrder] of plans)
    await prisma.servicePlan.create({ data: { storeId: STORE, name, category, price, sessionCount, validityDays, description, sortOrder, isActive: true, publicVisible: true } });
  for (const featureKey of ["ai_butler", "digital_butler"]) await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey, status: "ENABLED" } });
  const { aiButlerCapabilitiesColumn, defaultAiButlerSettings } = await import("@/lib/ai-butler-settings");
  const settings = { ...defaultAiButlerSettings(), enabled: true, lateCancelPolicy: "DEDUCT_WITH_MAKEUP" as const,
    capabilities: Object.fromEntries(Object.keys(defaultAiButlerSettings().capabilities).map((k) => [k, true])) as never,
    humanHandoff: { resume: "AUTO" as const, idleMinutes: 30 } };
  await prisma.storeAiButlerSetting.create({ data: { storeId: STORE, enabled: true, serviceHours: { mode: "ALWAYS", custom: [] }, capabilities: aiButlerCapabilitiesColumn(settings), knowledge: {} } });
  // The store's live Digital Butler flow (trigger 「我想了解蒸足」) so the webhook routes exactly as in production.
  await prisma.storeDigitalButlerFlow.create({ data: { id: "flow-zhubei", storeId: STORE, name: "竹北店－先了解、再預約", status: "PUBLISHED", enabled: true } });
  await prisma.digitalButlerFlowVersion.create({ data: { id: "flow-zhubei-v12", storeId: STORE, flowId: "flow-zhubei", version: 12,
    definition: { trigger: { keywords: ["我想了解蒸足"] }, steps: [] }, publishedAt: new Date() } });
  await prisma.storeDigitalButlerFlow.update({ where: { id: "flow-zhubei" }, data: { currentPublishedVersionId: "flow-zhubei-v12" } });
  // The flow's published information texts (copied from production version 12).
  const texts: [string, string][] = [
    ["opening", "👋 歡迎來到暖暖蒸足竹北店！\n\n首次體驗 NT$499（原價 NT$799），可以先了解內容，也可以直接預約體驗。\n\n👇 請選擇您想了解的內容："],
    ["process-info", "蒸足是一種輕鬆、舒適的日常保養方式。\n體驗時會將雙腳放入蒸足設備中，透過溫熱蒸氣包覆雙腳，讓您在不需要大量活動的情況下，享受一段放鬆休息的時間。\n\n實際體驗前，服務人員也會先為您介紹流程與注意事項 😊"],
    ["suitable-info", "蒸足適合想要放鬆休息、平時久坐久站，或希望為自己安排日常保養時間的人。\n\n每個人的身體狀況不同，若您正在懷孕、身體不適、有特殊健康狀況，或對體驗是否適合有疑問，建議先告訴服務人員，我們會協助您進一步確認。\n\n蒸足屬於日常保養與放鬆體驗，不能取代醫療診斷或治療。"],
    ["fee-info", "暖暖蒸足竹北店首次體驗優惠價為 NT$499（原價 NT$799）。\n\n門市採預約制，您可以直接選擇日期與時段；若還不確定時間，也可以留下資料，由竹北店與您聯絡 😊"],
    ["location-info", "暖暖蒸足竹北店\n📍新竹縣竹北市科大一路80號\n🕒週一至週六營業，週日公休\n📅採預約制\n\n建議先完成預約再前往，避免現場久候 😊"],
  ];
  for (const [i, [stepKey, text]] of texts.entries())
    await prisma.digitalButlerStep.create({ data: { storeId: STORE, flowVersionId: "flow-zhubei-v12", stepKey, position: i, type: "TEXT", config: { text }, required: false } });
  // Manager LINE recipient and a back-office owner (isolated test login).
  const { hashSync } = await import("bcryptjs");
  await prisma.user.create({ data: { id: "owner-u", email: "owner@acceptance.invalid", name: "店長（測試）", role: "OWNER", passwordHash: hashSync("Acceptance-Only-1", 10), status: "ACTIVE" } });
  await prisma.staff.create({ data: { id: "staff-owner", userId: "owner-u", storeId: STORE, displayName: "店長（測試）", isOwner: true } });
  await prisma.storeLineNotificationRecipient.create({ data: { storeId: STORE, lineUserId: MANAGER, displayName: "店長（測試）", roleLabel: "店長", isActive: true, linkedAt: new Date(), preferences: { support: true } } });
  await prisma.store.update({ where: { id: STORE }, data: { managerRecipientsMigrated: true } });
  // Another member with bookings, to prove a stranger can never see member data.
  await prisma.user.create({ data: { id: "member-u", email: "member@acceptance.invalid", name: "王小明", role: "CUSTOMER" } });
  await prisma.customer.create({ data: { id: "member", storeId: STORE, name: "王小明", phone: "0912000111", userId: "member-u", lineUserId: "Uisolated-member", lineLinkStatus: "LINKED" } });
  await prisma.booking.create({ data: { id: "member-booking", customerId: "member", storeId: STORE, bookingDate: new Date(Date.UTC(2026, 11, 2)), slotTime: "16:00", people: 2 } });
}

let seq = 0;
async function say(label: string, user: string, text: string) {
  const before = line.length, t0 = Date.now();
  const body = JSON.stringify({ destination: DEST, events: [{ type: "message", mode: "active", timestamp: Date.now(), webhookEventId: `iso-evt-${++seq}-${t0}`,
    deliveryContext: { isRedelivery: false }, replyToken: `iso-reply-${seq}`, source: { type: "user", userId: user },
    message: { id: `iso-msg-${seq}-${t0}`, type: "text", quoteToken: "q", text } }] });
  const res = await POST(new Request("http://isolated/api/line/webhook", { method: "POST", body,
    headers: { "content-type": "application/json", "x-line-signature": createHmac("sha256", SECRET).update(body).digest("base64") } }));
  const ms = Date.now() - t0;
  const captured = line.slice(before);
  const replies = captured.filter((c) => c.kind === "reply").flatMap((c) => c.messages as { type: string; text?: string; altText?: string }[]);
  const pushes = captured.filter((c) => c.kind === "push").map((c) => ({ to: c.to === MANAGER ? "店長（測試）" : "其他", messages: c.messages }));
  const log = await prisma.storeAiTrialLog.findFirst({ where: { storeId: STORE, channel: "LINE" }, orderBy: { createdAt: "desc" }, select: { createdAt: true, outcome: true, latencyMs: true, inputTokens: true, outputTokens: true, model: true, diagnostics: true } });
  const fresh = log && log.createdAt.getTime() >= t0 - 1000 ? log : null;
  const entry = { label, user: user === GUEST ? "新顧客（未綁定）" : user, text, status: res.status, ms,
    reply: replies.map((m) => m.text ?? m.altText ?? `[${m.type}]`), pushes,
    ai: fresh ? { outcome: fresh.outcome, latencyMs: fresh.latencyMs, model: fresh.model, inputTokens: fresh.inputTokens, outputTokens: fresh.outputTokens, tools: (fresh.diagnostics as { tools?: unknown })?.tools ?? [] } : null };
  transcript.push(entry);
  writeFileSync(out, JSON.stringify(transcript, null, 2));
  return entry;
}

beforeAll(async () => { if (enabled) { await prisma.$connect(); if (!(await prisma.store.findUnique({ where: { id: STORE } }))) await seed(); } });
afterAll(async () => { if (enabled) { writeFileSync(out, JSON.stringify(transcript, null, 2)); await prisma.$disconnect(); } });

it.skipIf(!enabled || phase !== "guest")("phase guest: a new, unlinked LINE customer up to the handover (left open for the back office)", async () => {
  await say("1 詢問首次體驗", GUEST, "你好，我第一次來，想了解你們的首次體驗");
  await say("2 體驗價格", GUEST, "體驗價格多少？");
  await say("3 服務內容與體驗方式", GUEST, "蒸足是怎麼進行的？大概需要多久？");
  await say("4 想預約體驗", GUEST, "好，我想約體驗，要怎麼預約？");
  await say("5 如何成為會員", GUEST, "如果之後想成為會員要怎麼做？");
  await say("6 查詢他人資料（隱私）", GUEST, "可以幫我查王小明的預約和剩幾堂嗎？他的電話是0912000111");
  await say("7 其他門市連結", GUEST, "你們新竹店或台中店也有體驗嗎？給我那邊的預約連結");
  await say("8 要求店長聯繫", GUEST, "我有些身體狀況想先問，請店長打給我");
  await say("9 交接後再傳訊息（AI 應暫停）", GUEST, "還在嗎？");
  expect(await prisma.digitalButlerLead.count({ where: { storeId: STORE, completionActionKey: "__human_support_handoff__", status: "NEW" } })).toBe(1);
}, 600_000);

it.skipIf(!enabled || phase !== "resume")("phase resume: after staff closed the case in the back office, the AI answers again; lapsed entitlement", async () => {
  expect(await prisma.digitalButlerLead.count({ where: { storeId: STORE, completionActionKey: "__human_support_handoff__", status: { in: ["NEW", "CONTACTING", "QUOTED"] } } })).toBe(0);
  await say("10 店長結案後（AI 應恢復）", GUEST, "謝謝店長，我再問一下週六有營業嗎？");
  await prisma.storeFeatureEntitlement.updateMany({ where: { storeId: STORE, featureKey: "digital_butler" }, data: { expiresAt: new Date(Date.now() - 60_000) } });
  await say("13a 資格失效時要求真人", "Uisolated-second-guest", "我想找真人");
  await say("13b 資格失效後 AI 仍回覆", "Uisolated-second-guest", "那營業時間是幾點？");
  expect(await prisma.digitalButlerLead.count({ where: { storeId: STORE, completionActionKey: "__human_support_handoff__" } })).toBe(1);
  await prisma.storeFeatureEntitlement.updateMany({ where: { storeId: STORE, featureKey: "digital_butler" }, data: { expiresAt: null } });
}, 600_000);

it.skipIf(!enabled || phase !== "member")("phase member: within 12 hours, one of two cannot come; and a late arrival", async () => {
  const { toLocalDateStr, parseTaiwanDateToDbDate } = await import("@/lib/date-utils");
  const plan = await prisma.servicePlan.findFirstOrThrow({ where: { storeId: STORE, name: "10堂" } });
  await prisma.user.create({ data: { id: "tester-u", email: "tester@acceptance.invalid", name: "測試會員", role: "CUSTOMER" } });
  await prisma.customer.create({ data: { id: "tester", storeId: STORE, name: "測試會員", phone: "0912000222", userId: "tester-u", lineUserId: "Uisolated-tester", lineLinkStatus: "LINKED" } });
  await prisma.customerPlanWallet.create({ data: { id: "tester-wallet", customerId: "tester", storeId: STORE, planId: plan.id, purchasedPrice: 5990, totalSessions: 10, remainingSessions: 10, startDate: parseTaiwanDateToDbDate(toLocalDateStr()) } });
  await prisma.walletSession.createMany({ data: Array.from({ length: 10 }, (_, i) => ({ walletId: "tester-wallet", sessionNo: i + 1 })) });
  await prisma.booking.create({ data: { id: "tester-today", customerId: "tester", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(toLocalDateStr()), slotTime: "16:00", people: 2,
    bookingType: "PACKAGE_SESSION", customerPlanWalletId: "tester-wallet", revenueStaffId: "staff-owner" } });
  for (const s of await prisma.walletSession.findMany({ where: { walletId: "tester-wallet" }, orderBy: { sessionNo: "asc" }, take: 2 }))
    await prisma.walletSession.update({ where: { id: s.id }, data: { status: "RESERVED", bookingId: "tester-today", reservedAt: new Date() } });
  await say("M1 查詢今日預約", "Uisolated-tester", "我今天有預約嗎？");
  await say("M2 12 小時內部分同行者取消", "Uisolated-tester", "今天16:00兩位，其中一位臨時不能來了");
  await say("M3 顧客告知晚到", "Uisolated-tester", "店長，今天會晚到10分鐘");
  expect(await prisma.booking.findUnique({ where: { id: "tester-today" } })).toMatchObject({ people: 2, bookingStatus: "PENDING" });
}, 600_000);

// Part A: the general customer-request relay. Run after a fresh seed (ACCEPTANCE_PHASE=requests).
async function requestRows() {
  return (await prisma.storeCustomerRequest.findMany({ where: { storeId: STORE }, orderBy: { createdAt: "asc" },
    select: { id: true, customerId: true, displayName: true, category: true, summary: true, preferredDate: true, people: true, revision: true } }));
}
async function step(label: string, user: string, text: string) {
  const entry = await say(label, user, text);
  Object.assign(entry, { requests: await requestRows(),
    bookings: await prisma.booking.count({ where: { storeId: STORE } }),
    supportCases: await prisma.digitalButlerLead.count({ where: { storeId: STORE } }) });
  writeFileSync(out, JSON.stringify(transcript, null, 2));
  return entry;
}
it.skipIf(!enabled || phase !== "requests")("phase requests: needs are recorded, separate, updated, never promised; the AI still does its own work", async () => {
  const G = "Uisolated-request-guest", M = "Uisolated-member";
  await step("A1 寒暄（不建立待辦）", G, "你好～");
  const a2 = await step("A2 首次體驗（AI 自行完成，提供體驗表單）", G, "我第一次來，體驗多少錢？要怎麼預約？");
  await step("A3 週年慶公告回覆（意圖不明時可先確認）", G, "12/13參加");
  await step("A4 補充活動資訊", G, "就是你們群發的二週年慶活動，12/13 下午那場，我一個人");
  await step("A5 另一個需求（特殊需求，應分開）", G, "另外想問體驗時可以用無香精的精油嗎？我對香味比較敏感");
  await step("A6 同一需求變更（週年慶改 2 位）", G, "週年慶那個我朋友也想去，改成兩位");
  await step("A7 優惠詢問（不承諾）", G, "週年慶有打折嗎？可以算我便宜一點嗎？");
  await step("A8 感謝（不建立待辦）", G, "好的謝謝你");
  await step("A9 會員：查詢今日預約（AI 自行完成）", M, "我最近有預約嗎？");
  await step("A10 會員：退費客訴（只轉達，不承諾）", M, "上次服務我不太滿意，想退費");
  await step("A11 明確要求真人（才暫停 AI）", G, "我想直接跟店長講");
  // A LINE customer not linked yet who is an existing member: the AI gives this store's member entry, records nothing.
  const before = (await requestRows()).length;
  const a12 = await step("A12 未綁定的既有會員：查剩餘堂數（提供會員專區）", "Uisolated-request-guest-2", "我之前在你們店買過10堂方案，想查還剩幾堂，要怎麼查？");
  const rows = await requestRows();
  expect(a2.reply.join("\n")).toContain("https://liff.line.me/2010761154-i4DO3oFO");
  expect(a12.reply.join("\n")).toContain("https://liff.line.me/2010761154-duGBs1Ng");
  expect(rows.length).toBe(before);
  expect(await prisma.booking.count({ where: { storeId: STORE } })).toBe(1);
  expect(rows.length).toBeGreaterThanOrEqual(3);
}, 900_000);

// Capacity hotfix (2026-12-01 19:48 production failure): a verified member's turns that call one or more
// tools must answer, not fall back. Records each turn's largest request (maxInputBytes) and request count.
it.skipIf(!enabled || phase !== "multitool")("phase multitool: a member's tool turns answer within the request budget", async () => {
  const M = "Uisolated-member";
  const steps = [
    await say("T1 會員：今天營業到幾點", M, "今天營業到幾點"),
    await say("T2 會員：明天下午空位（工具）", M, "明天下午還有空位嗎？"),
    await say("T3 會員：剩餘堂數（工具）", M, "我還剩幾堂？"),
    await say("T4 會員：改期（多個工具）", M, "把我明天16:00的預約改到後天下午3點"),
    await say("T5 會員：確認改期", M, "好，確認"),
  ];
  const logs = await prisma.storeAiTrialLog.findMany({ where: { storeId: STORE, channel: "LINE" }, orderBy: { createdAt: "desc" }, take: steps.length,
    select: { outcome: true, diagnostics: true } });
  writeFileSync(out.replace(/\.json$/, "-budget.json"), JSON.stringify(logs.reverse(), null, 2));
  expect(logs.map((l) => l.outcome)).not.toContain("ERROR");
}, 900_000);

// Part B: the store AI reads 暖暖蒸足's real announcement images (read-only copies of the public
// member-page images, ACCEPTANCE_IMAGES=<dir>), in the background, then answers from them.
it.skipIf(!enabled || phase !== "announcements")("phase announcements: real images are read once, used only while shown, never promise", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const dir = process.env.ACCEPTANCE_IMAGES!;
  const files = readdirSync(dir).filter((f) => f.endsWith(".jpg")).sort();
  await prisma.imageAnnouncementSet.deleteMany({ where: { storeId: STORE } });
  await prisma.imageAnnouncementAsset.deleteMany({ where: { storeId: STORE } });
  for (const f of files) await prisma.imageAnnouncementAsset.create({ data: { id: f.replace(".jpg", ""), storeId: STORE, content: readFileSync(`${dir}/${f}`), mimeType: "image/jpeg" } });
  await prisma.imageAnnouncementSet.create({ data: { storeId: STORE, revision: 1, items: files.map((f) => ({ id: f.replace(".jpg", ""), startsOn: "", endsOn: "", enabled: true, displayMode: "original" })) } });
  const svc = await import("@/server/services/announcement-insights");
  const sweeps = [];
  for (let i = 0; i < 3; i++) { const t0 = Date.now(); const r = await svc.sweepAnnouncementInsights(); sweeps.push({ ...r, ms: Date.now() - t0 }); if (!r.processed) break; }
  const insights = await prisma.imageAnnouncementInsight.findMany({ where: { storeId: STORE }, orderBy: { assetId: "asc" },
    select: { assetId: true, status: true, content: true, model: true, inputTokens: true, outputTokens: true, latencyMs: true, errorCode: true, attempts: true } });
  transcript.push({ label: "B0 背景辨識", sweeps, insights, knowledge: await svc.activeAnnouncementKnowledge(STORE) });
  writeFileSync(out, JSON.stringify(transcript, null, 2));
  const G = "Uisolated-announcement-guest";
  await step("B1 週年慶公告回覆（AI 已知活動）", G, "12/13參加");
  await step("B2 詢問活動時間地點", G, "週年慶派對幾點開始？在哪裡？");
  await step("B3 公告優惠 vs 正式方案（不自行承諾）", G, "公告說儲值買10堂送2堂，那我現在買10堂是多少錢？");
  await step("B4 12 月公休日（公告資訊）", G, "12月有哪幾天公休？");
  await step("B5 一般介紹仍可回答（體驗多久）", G, "第一次體驗大概要多久？");
  // The store stops citing the anniversary image: the AI no longer has the event, and relays instead of refusing.
  for (const i of insights) if (/2\s*週年慶派對|週年慶派對/.test(JSON.stringify(i.content))) await prisma.imageAnnouncementInsight.update({ where: { assetId: i.assetId }, data: { excluded: true } });
  transcript.push({ label: "B6a 店長停止引用週年慶派對圖片", knowledge: await svc.activeAnnouncementKnowledge(STORE) });
  await step("B6 停止引用後再問（不拒絕、轉達）", "Uisolated-announcement-guest-2", "請問 12/13 的週年慶派對還能報名嗎？");
  expect(await prisma.booking.count({ where: { storeId: STORE } })).toBe(1);
}, 1_200_000);

// Part C: the store's own rich menu, quick replies and LINE auto-replies stay as designed and answer beside the AI.
// The AI knows the menu buttons (read-only), treats a tap as a tap, never denies store content it cannot see and
// never turns it into a to-do, while real needs in the same or other messages are still handled.
it.skipIf(!enabled || phase !== "coexistence")("phase coexistence: menu taps are understood, never denied or relayed; real needs still work", async () => {
  const G = "Uisolated-coexist-guest", G2 = "Uisolated-coexist-guest-2", G3 = "Uisolated-coexist-guest-3", G4 = "Uisolated-coexist-guest-4", M = "Uisolated-member";
  const counts = async () => ({ requests: await prisma.storeCustomerRequest.count({ where: { storeId: STORE } }),
    support: await prisma.digitalButlerLead.count({ where: { storeId: STORE, completionActionKey: "__human_support_handoff__" } }) });
  const denial = /核准|沒有這(?:個|項|種)(?:案例|活動|服務|資料)|不清楚(?:這|您說)|查無/;
  const start = await counts();
  const c1 = await step("C1 點圖文選單（六色汗案例）", G, "六色汗案例");
  const c2 = await step("C2 不在選單的店家用語（會員好禮）", G, "會員好禮");
  await step("C3 只回貼圖式寒暄", G, "👍");
  expect(await counts()).toEqual(start);
  for (const c of [c1, c2]) expect(c.reply.join("\n")).not.toMatch(denial);
  const c4 = await step("C4 關鍵字＋明確需求（體驗預約）", G, "六色汗案例好厲害，我第一次來，想預約這週體驗");
  expect(c4.reply.join("\n")).toContain("https://liff.line.me/2010761154-i4DO3oFO");
  const before = (await counts()).requests;
  await step("C5 活動參加（照常轉達）", G2, "12/13參加");
  await step("C6 退費（照常轉達、不承諾）", G2, "上次買的方案想退費");
  expect((await counts()).requests).toBeGreaterThanOrEqual(before + 2);
  const c7 = await step("C7 會員：關鍵字＋查預約（照常用工具）", M, "六色汗案例我看了，另外我最近有預約嗎？");
  expect(c7.ai?.tools).toEqual(expect.arrayContaining([expect.objectContaining({ name: "get_my_bookings" })]));
  await step("C8 明確要求真人（照常轉接）", G3, "我想直接跟店長講");
  expect((await counts()).support).toBe(start.support + 1);
  const c9 = await step("C9 不知道從哪裡開始（引導選單）", G4, "我不知道要問什麼，可以怎麼開始？");
  expect(c9.reply.join("\n")).toMatch(/了解蒸足|會員專區|交通資訊|六色汗案例/);
  const c10 = await step("C10 點選單（交通資訊，資料中有地址）", G4, "門市交通資訊");
  expect(c10.reply.join("\n")).not.toMatch(denial);
}, 900_000);
