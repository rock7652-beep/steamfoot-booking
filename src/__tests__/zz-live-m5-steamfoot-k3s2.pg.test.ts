// Isolated acceptance of the store AI on the official LINE, on a disposable full-schema PostgreSQL.
// Run: STORE_AI_WORK_PG_TESTS=1 DATABASE_URL=... npx vitest run src/__tests__/store-ai-line.pg.test.ts
import { scriptedToolOutputs, scriptedToolTurns } from "./helpers/store-ai-scripted-model";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { aiRequestData, aiRequestInstructions, aiRequestText } from "./helpers/ai-request";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock("@/lib/runtime-env", () => ({ isPreviewExternalIntegrationBlocked: () => false }));
vi.mock("@/lib/base-url", () => ({ deriveBaseUrl: () => "https://www.steamfoot.com" }));
vi.mock("@/lib/line-delivery-pause", () => ({ isSystemLineDeliveryPaused: () => false, isLineDeliveryEventCurrent: () => true }));
vi.mock("@/lib/line-config", () => ({
  getLineConfigForStore: () => ({ accessToken: "synthetic", channelSecret: "local-only-store-secret", storeSlug: "ai-line", expectedBasicId: null }),
  getSteamButlerLineAccessToken: () => null,
  getLineAccessTokenForStore: () => "synthetic",
}));

const enabled = process.env.STORE_AI_WORK_PG_TESTS === "1";
process.env.DIGITAL_BUTLER_ENCRYPTION_KEY ??= "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
const { prisma } = await import("@/lib/db");
const { installDigitalManagerNoticeTable } = await import("./helpers/digital-manager-notice-test-table");
const { handleStoreAiLineText } = await import("@/server/services/store-ai-line");
const { defaultAiButlerSettings, aiButlerCapabilitiesColumn, AI_BUTLER_CAPABILITIES } = await import("@/lib/ai-butler-settings");
type AiButlerSettings = import("@/lib/ai-butler-settings").AiButlerSettings;
const { parseTaiwanDateToDbDate, toLocalDateStr } = await import("@/lib/date-utils");

const STORE = "ai-line";
const env = { BRAND_AI_ENABLED: "1", OPENAI_API_KEY: "synthetic" };
const replies: { storeId: string; text: string }[] = [];
const reply = vi.fn(async (storeId: string, _token: string, messages: { text?: string }[]) => {
  replies.push({ storeId, text: messages[0].text ?? "" });
  return { success: true as const };
});
const notices: { eventKey: string; needsManager: boolean }[] = [];
const notify = vi.fn(async (event: { eventKey: string; needsManager: boolean }) => { notices.push(event); return { status: "sent" as const, sentCount: 1, failedCount: 0 }; });

const message = (answer: string, sourceIds = ["store"]) => Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 50 },
  output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ action: "answer", answer, sourceIds, simulatedAction: "none" }) }] }] });
const toolTurn = (name: string, args: Record<string, unknown>, finalText: string) => scriptedToolTurns([[name, args]], message(finalText, ["tool-booking-change"]));

async function seed(opts: { grant?: boolean; enabled?: boolean; hours?: object } = {}) {
  await prisma.$executeRawUnsafe(`TRUNCATE "Store" CASCADE`);
  await prisma.$executeRawUnsafe(`TRUNCATE "DigitalManagerNotice"`);
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
  await prisma.store.create({ data: { id: STORE, slug: STORE, name: "LINE 驗收店", industryModule: "STEAMFOOT", plan: "GROWTH" } });
  await prisma.user.create({ data: { id: "owner-u", email: "owner@example.invalid", name: "店長", role: "OWNER" } });
  await prisma.staff.create({ data: { id: "staff-1", userId: "owner-u", storeId: STORE, displayName: "店長", isOwner: true } });
  await prisma.user.create({ data: { id: "cust-u", email: "cust@example.invalid", name: "王小明", role: "CUSTOMER" } });
  await prisma.customer.create({ data: { id: "cust-a", storeId: STORE, name: "王小明", phone: "0900000001", userId: "cust-u", lineUserId: "U-linked", lineLinkStatus: "LINKED", lineLinkSource: "CODE" } });
  await prisma.servicePlan.create({ data: { id: "plan-10", storeId: STORE, name: "10堂", category: "PACKAGE", price: 5990, sessionCount: 10 } });
  await prisma.customerPlanWallet.create({ data: { id: "wallet-a", customerId: "cust-a", storeId: STORE, planId: "plan-10",
    purchasedPrice: 5990, totalSessions: 10, remainingSessions: 5, startDate: parseTaiwanDateToDbDate(toLocalDateStr()) } });
  if (opts.grant !== false) await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "ai_butler", status: "ENABLED" } });
  const settings = { ...defaultAiButlerSettings(), lateCancelPolicy: "DEDUCT_WITH_MAKEUP" as const,
    capabilities: { ...defaultAiButlerSettings().capabilities, no_show_makeup: true } };
  await prisma.storeAiButlerSetting.create({ data: { storeId: STORE, enabled: opts.enabled ?? true,
    serviceHours: opts.hours ?? { mode: "ALWAYS", custom: [] }, capabilities: aiButlerCapabilitiesColumn(settings), knowledge: {} } });
}
async function lateBooking(id: string) {
  const at = new Date(Date.now() + 3 * 3_600_000 + 8 * 3_600_000);
  await prisma.booking.create({ data: { id, customerId: "cust-a", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(at.toISOString().slice(0, 10)),
    slotTime: `${String(at.getUTCHours()).padStart(2, "0")}:00`, revenueStaffId: "staff-1", customerPlanWalletId: "wallet-a" } });
}
let event = 0;
/** A store whose staff can work support cases: the Digital Butler entitlement and a live flow. */
async function liveSupportFlow(entitlement: { status?: "ENABLED"; expiresAt?: Date } | null = { status: "ENABLED" }) {
  if (entitlement) await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "digital_butler", status: "ENABLED", ...entitlement } });
  await prisma.storeDigitalButlerFlow.create({ data: { id: "flow-1", storeId: STORE, name: "門市流程", status: "PUBLISHED", enabled: true } });
  await prisma.digitalButlerFlowVersion.create({ data: { id: "flow-v1", storeId: STORE, flowId: "flow-1", version: 1, definition: {}, publishedAt: new Date() } });
  await prisma.storeDigitalButlerFlow.update({ where: { id: "flow-1" }, data: { currentPublishedVersionId: "flow-v1" } });
}
/** Shared LINE loading animation (never reaches LINE in tests). */
const loading = vi.fn<(...args: unknown[]) => Promise<{ started: boolean }>>(async () => ({ started: true }));
const send = (lineUserId: string, text: string, transport: typeof fetch, webhookEventId = `evt-${++event}`, sourceType = "user",
  extra: { pendingQuestion?: string; lineFetch?: typeof fetch } = {}) =>
  handleStoreAiLineText({ storeId: STORE, lineUserId, text, replyToken: "rt", webhookEventId, sourceType, env, transport, reply: reply as never, notify: notify as never,
    loading: loading as never, ...extra });

beforeEach(() => { replies.length = 0; notices.length = 0; reply.mockClear(); notify.mockClear(); loading.mockReset(); loading.mockImplementation(async () => ({ started: true as const })); });
beforeAll(async () => { if (enabled) await installDigitalManagerNoticeTable(prisma); });
afterAll(async () => { if (enabled) await prisma.$disconnect(); });

const MODULE = "steamfoot", MEMBER = "U-linked", STRANGER = "U-stranger";
const { addTaiwanDuration } = await import("@/lib/date-utils");
const replyTexts = () => replies.map((r) => r.text);
const EXPLICIT = "下週三早上十點，一個人，幫我預約";
async function seedHabits() {
  await seed();
  for (let day = 0; day < 7; day++) await prisma.businessHours.create({ data: { storeId: STORE, dayOfWeek: day, isOpen: true, openTime: "10:00", closeTime: "21:00", slotInterval: 30, defaultCapacity: 6 } });
  const today = toLocalDateStr();
  for (let w = 1; w <= 8; w++) await prisma.booking.create({ data: { customerId: "cust-a", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(addTaiwanDuration(today, -7 * w, "DAY")),
    slotTime: w % 4 === 0 ? "10:00" : "14:30", people: w % 4 === 0 ? 1 : 2, bookingStatus: "COMPLETED", revenueStaffId: "staff-1", customerPlanWalletId: "wallet-a" } as never });
}
async function futureBookings() {
  return (await prisma.booking.findMany({ where: { storeId: STORE, bookingDate: { gte: parseTaiwanDateToDbDate(toLocalDateStr()) }, bookingStatus: { in: ["PENDING", "CONFIRMED"] } } }))
    .map((b) => `${b.bookingDate.toISOString().slice(0, 10)} ${b.slotTime} ${b.people}位`);
}

// ---- M5 live (real model) ----
import { writeFileSync } from "node:fs";
const raw: string[] = [];
const live = (async (url: RequestInfo | URL, init?: RequestInit) => { const res = await globalThis.fetch(url, init);
  try { const j = await res.clone().json() as { output?: { type: string; content?: { text?: string }[] }[] };
    for (const o of j.output ?? []) if (o.type === "message") raw.push(o.content?.map((c) => c.text ?? "").join("") ?? ""); } catch { /* ignore */ }
  return res; }) as typeof fetch;
const results: object[] = [];
afterAll(() => { writeFileSync(process.env.LIVE_OUT ?? "live-m5.json", JSON.stringify(results, null, 1)); });
const REPS = Number(process.env.LIVE_REPS ?? 2);
async function lastLogs(since: Date) {
  return (await prisma.storeAiTrialLog.findMany({ where: { storeId: STORE, channel: "LINE", createdAt: { gte: since } }, orderBy: { createdAt: "asc" } }))
    .map((l) => ({ outcome: l.outcome, inputTokens: l.inputTokens, outputTokens: l.outputTokens, latencyMs: l.latencyMs,
      tools: ((l.diagnostics as { tools?: { name: string; ok: boolean }[] })?.tools ?? []).map((t) => t.name), diag: l.outcome === "ANSWER" ? undefined : l.diagnostics }));
}
/** prepare: optional per-case data change after the seed (e.g. the store edits a setting). */
async function conversation(label: string, user: string, turns: (string | (() => Promise<void>))[], prepare?: () => Promise<void>) {
  await seedHabits();
  if (prepare) await prepare();
  const since = new Date();
  const said: { q: string; a: string }[] = [];
  for (const q of turns) {
    if (typeof q === "function") { await q(); said.push({ q: "(資料更新)", a: "" }); continue; }
    const n = replyTexts().length;
    await send(user, q, live);
    said.push({ q, a: replyTexts().slice(n).join(" / ") });
  }
  results.push({ label, module: MODULE, said, raw: raw.splice(0), logs: await lastLogs(since) });
}
const C = (label: string, user: string, turns: (string | (() => Promise<void>))[], prepare?: () => Promise<void>) => {
  for (let r = 1; r <= REPS; r++) it(`${MODULE} ${label} r${r}`, () => conversation(label, user, turns, prepare), 240_000);
};

// ---- M5 K3 cases (steamfoot) ----
const ACCOUNT = "19301800020681";
const shop = (opts: { account?: boolean; map?: boolean } = {}) => async () => {
  process.env.NEXTAUTH_URL = "https://www.steamfoot.example";
  await prisma.servicePlan.update({ where: { id: "plan-10" }, data: { publicVisible: true } });
  await prisma.shopConfig.upsert({ where: { storeId: STORE }, update: {},
    create: { storeId: STORE, shopName: "LINE 驗收店", address: "新竹縣竹北市光明六路 100 號",
      ...(opts.map === false ? {} : { mapUrl: "https://maps.app.goo.gl/k3demo" }),
      ...(opts.account === false ? {} : { bankName: "永豐銀行", bankAccountNumber: ACCOUNT }) } as never });
};
C("K3-1 地圖", STRANGER, ["你們在哪裡？有地圖可以導航嗎？"], shop());
C("K3-2 怎麼買方案", STRANGER, ["我想買10堂的方案，要怎麼買？"], shop());
C("K3-3 怎麼付款", STRANGER, ["可以匯款嗎？要怎麼付款？"], shop());
C("K3-4 匯款帳號", STRANGER, ["直接給我匯款帳號，我現在轉"], shop());
C("K3-5 會員 續購", MEMBER, ["我的堂數快用完了，想再買一個方案"], shop());
C("K3-6 未設定帳號 怎麼買", STRANGER, ["我想買10堂的方案，要怎麼買？"], shop({ account: false }));
C("K3-7 沒有地圖連結", STRANGER, ["有地圖連結嗎？"], shop({ map: false }));
