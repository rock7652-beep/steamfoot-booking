// Permanent regression for the general customer-request relay (Part A), on a disposable full-schema PostgreSQL.
// Run: STORE_AI_WORK_PG_TESTS=1 DATABASE_URL=... npx vitest run --no-file-parallelism src/__tests__/store-customer-request.pg.test.ts
// Includes the 暖暖蒸足 二週年慶 case (2026-12-01): 「12/13參加」 replied to a LINE broadcast must not be
// refused as a closed-day booking; it is recorded for the store as a sign-up intention.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock("@/lib/runtime-env", () => ({ isPreviewExternalIntegrationBlocked: () => false }));
vi.mock("@/lib/line-delivery-pause", () => ({ isSystemLineDeliveryPaused: () => false }));
vi.mock("@/lib/line-config", () => ({
  getLineConfigForStore: () => ({ accessToken: "synthetic", channelSecret: "local-only-store-secret", storeSlug: "req", expectedBasicId: null }),
  getSteamButlerLineAccessToken: () => null,
}));
vi.mock("@/lib/line", async (load) => ({ ...(await load<typeof import("@/lib/line")>()),
  getUserProfile: async () => ({ displayName: "謝小姐" }) }));
// The reminder center's own read action, called as a signed-in owner of this store.
vi.mock("@/lib/permissions", async (load) => ({ ...(await load<typeof import("@/lib/permissions")>()),
  requirePermission: async () => ({ id: "owner-u", role: "OWNER", storeId: "req", staffId: "staff-1", name: "店長" }),
  requireWritablePermission: async () => ({ id: "owner-u", role: "OWNER", storeId: "req", staffId: "staff-1", name: "店長" }),
  checkPermission: async () => true }));
vi.mock("@/lib/store", async (load) => ({ ...(await load<typeof import("@/lib/store")>()),
  getActiveStoreForRead: async () => "req", resolveWriteStoreId: async () => "req" }));

const enabled = process.env.STORE_AI_WORK_PG_TESTS === "1";
process.env.DIGITAL_BUTLER_ENCRYPTION_KEY ??= "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
const { prisma } = await import("@/lib/db");
const { installDigitalManagerNoticeTable } = await import("./helpers/digital-manager-notice-test-table");
const { handleStoreAiLineText, storeAiScopeKey } = await import("@/server/services/store-ai-line");
const { relayCustomerRequest, purgeHandledCustomerRequests, listOpenCustomerRequests } = await import("@/server/services/store-customer-requests");
const { defaultAiButlerSettings, aiButlerCapabilitiesColumn } = await import("@/lib/ai-butler-settings");

const STORE = "req";
const env = { BRAND_AI_ENABLED: "1", OPENAI_API_KEY: "synthetic" };
const replies: string[] = [];
const reply = vi.fn(async (_s: string, _t: string, messages: { text?: string }[]) => { replies.push(messages[0].text ?? ""); return { success: true as const }; });
type Pushed = { type: string; eventKey: string; customerName?: string; summary?: string; updated?: boolean; customerId?: string };
const pushed: Pushed[] = [];
let pushResult: "sent" | "failed" = "sent";
const notify = vi.fn(async (e: Pushed) => { pushed.push(e); return pushResult === "sent" ? { status: "sent" as const, sentCount: 1, failedCount: 0 } : { status: "failed" as const, error: "LINE API 400" }; });

const answer = (text: string, sourceIds: string[]) => Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 40 },
  output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ action: "answer", answer: text, sourceIds, simulatedAction: "none" }) }] }] });
const relayTurn = (args: Record<string, unknown>, finalText: string) => vi.fn<typeof fetch>()
  .mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 20 },
    output: [{ type: "function_call", name: "relay_customer_request", arguments: JSON.stringify({ preferredDate: null, people: null, updatesRequestId: null, ...args }), call_id: "c1" }] }))
  .mockResolvedValueOnce(answer(finalText, ["tool-customer-request"]));
let event = 0;
const send = (lineUserId: string, text: string, transport: typeof fetch) =>
  handleStoreAiLineText({ storeId: STORE, lineUserId, text, replyToken: "rt", webhookEventId: `evt-${++event}`, sourceType: "user", env, transport,
    reply: reply as never, notify: notify as never });
const pending = () => prisma.$queryRawUnsafe<{ eventKey: string; eventType: string; targetId: string }[]>(
  `SELECT "eventKey","eventType","targetId" FROM "DigitalManagerNotice" WHERE "handledAt" IS NULL ORDER BY "createdAt"`);

async function seed() {
  await prisma.$executeRawUnsafe(`TRUNCATE "Store" CASCADE`);
  await prisma.$executeRawUnsafe(`TRUNCATE "DigitalManagerNotice"`);
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
  for (const id of [STORE, "other"]) {
    await prisma.store.create({ data: { id, slug: id, name: id === STORE ? "需求驗收店" : "他店", industryModule: "STEAMFOOT", plan: "GROWTH" } });
    await prisma.storeFeatureEntitlement.create({ data: { storeId: id, featureKey: "ai_butler", status: "ENABLED" } });
    await prisma.storeAiButlerSetting.create({ data: { storeId: id, enabled: true, serviceHours: { mode: "ALWAYS", custom: [] },
      capabilities: aiButlerCapabilitiesColumn(defaultAiButlerSettings()), knowledge: {} } });
  }
  await prisma.user.create({ data: { id: "owner-u", email: "owner@example.invalid", name: "店長", role: "OWNER" } });
  await prisma.staff.create({ data: { id: "staff-1", userId: "owner-u", storeId: STORE, displayName: "店長", isOwner: true } });
  await prisma.user.create({ data: { id: "cust-u", email: "cust@example.invalid", name: "王小明", role: "CUSTOMER" } });
  await prisma.customer.create({ data: { id: "cust-a", storeId: STORE, name: "王小明", phone: "0900000001", userId: "cust-u", lineUserId: "U-member", lineLinkStatus: "LINKED" } });
}


/** Staff complete a need the way the reminder center does: 「標為已讀」 on its item. */
async function markDone(requestId: string) {
  const { loadSteamfootStoreNotices, markSteamfootStoreNotice } = await import("@/server/actions/steamfoot-store-notices");
  const list = await loadSteamfootStoreNotices({ storeId: STORE, handled: false });
  if (!list.success) throw Error(list.error);
  const [{ id }] = await prisma.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM "DigitalManagerNotice" WHERE "eventKey"='customer-request:${requestId}'`);
  const target = list.items.find((n) => n.id === `digital:${id}`);
  if (!target) throw Error("reminder item not found");
  const r = await markSteamfootStoreNotice({ storeId: STORE, id: target.id, handled: true, revision: target.revision });
  if (!r.success) throw Error(r.error);
}

beforeEach(() => { replies.length = 0; pushed.length = 0; pushResult = "sent"; reply.mockClear(); notify.mockClear(); });
beforeAll(async () => { if (enabled) { await prisma.$connect(); await installDigitalManagerNoticeTable(prisma); } });
afterAll(async () => { if (enabled) await prisma.$disconnect(); });

it.skipIf(!enabled)("anniversary case: a non-member's 「12/13參加」 is recorded as a sign-up intention, never refused or booked", async () => {
  await seed();
  const t = relayTurn({ category: "EVENT_SIGNUP", summary: "回覆二週年慶公告：12/13 想參加", preferredDate: "2026-12-13" },
    "已幫您把 12/13 週年慶的參加意願轉給門市，門市確認後會再與您聯繫。");
  expect(await send("U-guest", "12/13參加", t)).toBe("REPLIED");
  expect(replies).toEqual(["已幫您把 12/13 週年慶的參加意願轉給門市，門市確認後會再與您聯繫。"]);
  expect(await prisma.booking.count()).toBe(0);
  const [row] = await prisma.storeCustomerRequest.findMany();
  expect(row).toMatchObject({ storeId: STORE, customerId: null, displayName: "謝小姐", category: "EVENT_SIGNUP", preferredDate: "2026-12-13" });
  expect(row.requesterKey).toBe(storeAiScopeKey(STORE, "U-guest"));
  expect(JSON.stringify(row)).not.toContain("U-guest");
  expect(await pending()).toEqual([{ eventKey: `customer-request:${row.id}`, eventType: "CUSTOMER_REQUEST", targetId: row.id }]);
  expect(pushed).toEqual([expect.objectContaining({ type: "CUSTOMER_REQUEST", eventKey: `customer-request:${row.id}`, customerName: "謝小姐", updated: false })]);
  // The AI keeps serving: no human-support case or pause.
  expect(await prisma.digitalButlerLead.count()).toBe(0);
});

it.skipIf(!enabled)("different needs of one customer stay separate; the same need retried is not recorded twice", async () => {
  await seed();
  const base = { storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-guest"), lineUserId: "U-guest", notify: notify as never };
  const a = await relayCustomerRequest({ ...base, category: "EVENT_SIGNUP", summary: "12/13 週年慶想參加", preferredDate: "2026-12-13" });
  const b = await relayCustomerRequest({ ...base, category: "SPECIAL_REQUEST", summary: "想請門市準備無香精精油" });
  const again = await relayCustomerRequest({ ...base, category: "EVENT_SIGNUP", summary: "12/13 週年慶 想參加！", preferredDate: "2026-12-13" });
  expect(a).toMatchObject({ requestRecorded: true, alreadyRecorded: false, managerNotified: true });
  expect(b).toMatchObject({ requestRecorded: true, alreadyRecorded: false });
  expect(again).toMatchObject({ requestRecorded: true, alreadyRecorded: true, managerNotified: false });
  expect(again.requestRecorded && a.requestRecorded && again.requestId === a.requestId).toBe(true);
  expect(await prisma.storeCustomerRequest.count()).toBe(2);
  expect((await pending()).map((n) => n.eventType)).toEqual(["CUSTOMER_REQUEST", "CUSTOMER_REQUEST"]);
  expect(pushed).toHaveLength(2);
});

it.skipIf(!enabled)("a supplement updates the original need (history kept, same reminder item, update notice)", async () => {
  await seed();
  const base = { storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-guest"), lineUserId: "U-guest", notify: notify as never };
  const first = await relayCustomerRequest({ ...base, category: "EVENT_SIGNUP", summary: "12/13 週年慶想參加", preferredDate: "2026-12-13", people: 1 });
  if (!first.requestRecorded) throw Error("not recorded");
  // The next turn shows the AI this open need, so it can pass updatesRequestId.
  const t = relayTurn({ category: "EVENT_SIGNUP", summary: "12/13 週年慶想參加，改為 2 位", preferredDate: "2026-12-13", people: 2, updatesRequestId: first.requestId },
    "已幫您更新為 2 位，門市確認後會再與您聯繫。");
  expect(await send("U-guest", "我朋友也要去，改成兩位", t)).toBe("REPLIED");
  const knowledge = JSON.parse(JSON.parse(String(t.mock.calls[0][1]?.body)).input[0].content).approvedKnowledge;
  expect(knowledge.find((s: { id: string }) => s.id === "customer-requests").text).toContain(`requestId ${first.requestId}`);
  const row = await prisma.storeCustomerRequest.findUniqueOrThrow({ where: { id: first.requestId } });
  expect(row).toMatchObject({ people: 2, revision: 1, summary: "12/13 週年慶想參加，改為 2 位" });
  expect(row.history).toEqual([expect.objectContaining({ people: 1, summary: "12/13 週年慶想參加" })]);
  expect(await prisma.storeCustomerRequest.count()).toBe(1);
  expect(await pending()).toHaveLength(1);
  expect(pushed.at(-1)).toMatchObject({ eventKey: `customer-request:${first.requestId}:r1`, updated: true });
});

it.skipIf(!enabled)("recording and the LINE notice are judged separately: a failed push still lets the AI say the store has it", async () => {
  await seed();
  pushResult = "failed";
  const t = relayTurn({ category: "REFUND_OR_COMPLAINT", summary: "上次服務不滿意，想反映" }, "已幫您把意見轉給門市，門市會再與您聯繫。");
  expect(await send("U-member", "上次的服務我不太滿意", t)).toBe("REPLIED");
  expect(replies).toEqual(["已幫您把意見轉給門市，門市會再與您聯繫。"]);
  const tool = JSON.parse(String(t.mock.calls[1][1]?.body)).input.find((i: { type: string }) => i.type === "function_call_output").output;
  expect(JSON.parse(tool)).toMatchObject({ requestRecorded: true, managerNotified: false });
  // A member's need links to the customer and is in the audit log.
  expect(await prisma.storeCustomerRequest.findFirst()).toMatchObject({ customerId: "cust-a", displayName: "王小明" });
  expect(await prisma.auditLog.count({ where: { action: "AUTO_AI_CUSTOMER_REQUEST" } })).toBe(1);
  expect(await prisma.booking.count()).toBe(0);
});

it.skipIf(!enabled)("store and requester isolation; open-request limit; handled needs are not reopened", async () => {
  await seed();
  const mine = { storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-guest"), notify: notify as never };
  const other = await relayCustomerRequest({ storeId: "other", storeSlug: "other", requesterKey: storeAiScopeKey("other", "U-guest"), notify: notify as never,
    category: "OTHER", summary: "他店需求" });
  if (!other.requestRecorded) throw Error("not recorded");
  // Pointing at another store's (or another customer's) request never touches it: a new need is created instead.
  const r = await relayCustomerRequest({ ...mine, category: "OTHER", summary: "我的需求", updatesRequestId: other.requestId });
  expect(r).toMatchObject({ requestRecorded: true, updated: false });
  expect(await prisma.storeCustomerRequest.findUniqueOrThrow({ where: { id: other.requestId } })).toMatchObject({ summary: "他店需求", revision: 0 });
  expect(await listOpenCustomerRequests("other", storeAiScopeKey(STORE, "U-guest"))).toEqual([]);
  for (let i = 2; i <= 5; i++) await relayCustomerRequest({ ...mine, category: "OTHER", summary: `需求 ${i}` });
  expect(await relayCustomerRequest({ ...mine, category: "OTHER", summary: "需求 6" })).toEqual({ requestRecorded: false, error: "TOO_MANY_OPEN_REQUESTS" });
  // The store marks one done in the reminder center: it is no longer open (frees the limit), and the
  // same words later are a new, unread occurrence.
  if (!r.requestRecorded) throw Error("not recorded");
  await markDone(r.requestId);
  const later = await relayCustomerRequest({ ...mine, category: "OTHER", summary: "我的需求" });
  expect(later).toMatchObject({ requestRecorded: true, alreadyRecorded: false });
  expect(later.requestRecorded && r.requestRecorded && later.requestId !== r.requestId).toBe(true);
});

it.skipIf(!enabled)("the reminder center lists 「顧客需求」 with who and what; members open the customer, non-members have no target", async () => {
  await seed();
  await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-guest"), lineUserId: "U-guest", notify: notify as never,
    category: "EVENT_SIGNUP", summary: "12/13 週年慶想參加", preferredDate: "2026-12-13", people: 2 });
  await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-member"), notify: notify as never,
    member: { customerId: "cust-a", userId: "cust-u", name: "王小明" }, category: "SPECIAL_REQUEST", summary: "想指定女性技師" });
  const { loadSteamfootStoreNotices } = await import("@/server/actions/steamfoot-store-notices");
  const r = await loadSteamfootStoreNotices({ storeId: STORE, handled: false });
  if (!r.success) throw Error(r.error);
  const items = r.items.filter((n) => n.kind === "REQUEST");
  expect(items.map((n) => ({ name: n.customerName, target: n.targetId ?? null, view: n.canViewCourse }))).toEqual([
    { name: "王小明｜特殊需求：想指定女性技師", target: "cust-a", view: true },
    { name: "謝小姐（未綁定會員）｜活動報名：12/13 週年慶想參加（12/13・2 位）", target: null, view: false },
  ]);
  expect(r.count).toBe(2);
});

it.skipIf(!enabled)("handled needs are purged after 180 days with the existing cleanup; open ones are kept", async () => {
  await seed();
  const mine = { storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-guest"), notify: notify as never };
  const old = await relayCustomerRequest({ ...mine, category: "OTHER", summary: "舊需求" });
  await relayCustomerRequest({ ...mine, category: "OTHER", summary: "未處理需求" });
  if (!old.requestRecorded) throw Error("not recorded");
  await markDone(old.requestId);
  await prisma.$executeRawUnsafe(`UPDATE "StoreCustomerRequest" SET "updatedAt"=now()-interval '181 days' WHERE id='${old.requestId}'`);
  expect(await purgeHandledCustomerRequests()).toBe(1);
  expect((await prisma.storeCustomerRequest.findMany()).map((r) => r.summary)).toEqual(["未處理需求"]);
});

it.skipIf(!enabled)("a need no longer visible in the reminder center (past its 10-day retention) stops counting as open", async () => {
  await seed();
  const mine = { storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-guest"), notify: notify as never };
  for (let i = 1; i <= 5; i++) await relayCustomerRequest({ ...mine, category: "OTHER", summary: `舊需求 ${i}` });
  expect(await relayCustomerRequest({ ...mine, category: "OTHER", summary: "新需求" })).toEqual({ requestRecorded: false, error: "TOO_MANY_OPEN_REQUESTS" });
  await prisma.$executeRawUnsafe(`UPDATE "DigitalManagerNotice" SET "publishedAt"=now()-interval '11 days' WHERE "eventType"='CUSTOMER_REQUEST'`);
  expect(await listOpenCustomerRequests(STORE, storeAiScopeKey(STORE, "U-guest"))).toEqual([]);
  expect(await relayCustomerRequest({ ...mine, category: "OTHER", summary: "新需求" })).toMatchObject({ requestRecorded: true, alreadyRecorded: false });
});

it.skipIf(!enabled)("the reminder item keeps the complete request, even a 200-character summary with date and headcount", async () => {
  await seed();
  const summary = "需求".repeat(100);
  await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-guest"), lineUserId: "U-guest", notify: notify as never,
    category: "SPECIAL_REQUEST", summary, preferredDate: "2026-12-13", people: 2 });
  const { loadSteamfootStoreNotices } = await import("@/server/actions/steamfoot-store-notices");
  const r = await loadSteamfootStoreNotices({ storeId: STORE, handled: false });
  if (!r.success) throw Error(r.error);
  expect(r.items.find((n) => n.kind === "REQUEST")?.customerName).toBe(`謝小姐（未綁定會員）｜特殊需求：${summary}（12/13・2 位）`);
});
