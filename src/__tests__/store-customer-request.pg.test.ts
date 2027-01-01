// Permanent regression for the general customer-request relay (Part A), on a disposable full-schema PostgreSQL.
// Run: STORE_AI_WORK_PG_TESTS=1 DATABASE_URL=... npx vitest run --no-file-parallelism src/__tests__/store-customer-request.pg.test.ts
// Includes the 暖暖蒸足 二週年慶 case (2026-12-01): 「12/13參加」 replied to a LINE broadcast must not be
// refused as a closed-day booking; it is recorded for the store as a sign-up intention.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { aiRequestData } from "./helpers/ai-request";

const denied = vi.hoisted(() => new Set<string>());

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined, updateTag: () => undefined }));
vi.mock("@/lib/runtime-env", () => ({ isPreviewExternalIntegrationBlocked: () => false }));
vi.mock("@/lib/line-delivery-pause", () => ({ isSystemLineDeliveryPaused: () => false }));
vi.mock("@/lib/line-config", () => ({
  getLineConfigForStore: () => ({ accessToken: "synthetic", channelSecret: "local-only-store-secret", storeSlug: "req", expectedBasicId: null }),
  resolveLineStoreSlug: () => null,
  getSteamButlerLineAccessToken: () => null,
}));
vi.mock("@/lib/line", async (load) => ({ ...(await load<typeof import("@/lib/line")>()),
  getUserProfile: async () => ({ displayName: "謝小姐" }) }));
// The reminder center's own read action, called as a signed-in owner of this store.
vi.mock("@/lib/permissions", async (load) => ({ ...(await load<typeof import("@/lib/permissions")>()),
  requirePermission: async () => ({ id: "owner-u", role: "OWNER", storeId: "req", staffId: "staff-1", name: "店長" }),
  requireWritablePermission: async () => ({ id: "owner-u", role: "OWNER", storeId: "req", staffId: "staff-1", name: "店長" }),
  checkPermission: async (_role: unknown, _staff: unknown, code: string) => !denied.has(code) }));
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
// AI Native M3: the model states the need's date and head count in operations (an event sign-up is OTHER).
const relayTurn = ({ preferredDate = null, people = null, ...args }: Record<string, unknown>, finalText: string) => vi.fn<typeof fetch>()
  .mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 20 },
    output: [{ type: "function_call", name: "relay_customer_request", call_id: "c1", arguments: JSON.stringify({ updatesRequestId: null,
      operations: preferredDate || people ? [{ intent: "OTHER", date: preferredDate, time: null, fromDate: null, fromTime: null, people, item: null,
        itemText: null, quantity: null, amount: null, choice: null }] : [], ...args }) }] }))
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
  await prisma.$executeRawUnsafe(`TRUNCATE "SteamfootStoreNotice"`);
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
  await prisma.customer.create({ data: { id: "cust-a", storeId: STORE, name: "王小明", phone: "0900000001", userId: "cust-u", lineUserId: "U-member", lineLinkStatus: "LINKED", lineLinkSource: "CODE" } });
}


/** The reminder item of a request, as the reminder center lists it (latest or history). */
async function reminderItem(requestId: string, handled = false) {
  const { loadSteamfootStoreNotices } = await import("@/server/actions/steamfoot-store-notices");
  const list = await loadSteamfootStoreNotices({ storeId: STORE, handled });
  if (!list.success) throw Error(list.error);
  const [{ id }] = await prisma.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM "DigitalManagerNotice" WHERE "eventKey"='customer-request:${requestId}'`);
  // Open requests are pinned apart from the paged list (and only there); closed ones are listed in history.
  const all = [...(list.requests ?? []), ...list.items];
  expect(list.items.some((n) => n.kind === "REQUEST" && n.requestStatus !== "DONE")).toBe(false);
  return { item: all.find((n) => n.id === `digital:${id}`), count: list.count, requestCount: list.requestCount, noticeId: `digital:${id}` };
}

/** Staff move a request on in the reminder center (開始處理 / 標為完成 / 重新開啟). */
async function setStatus(requestId: string, status: "PENDING" | "IN_PROGRESS" | "DONE", outcome?: "HANDLED" | "DISMISSED") {
  const { setSteamfootCustomerRequestStatus } = await import("@/server/actions/steamfoot-store-notices");
  const { item } = await reminderItem(requestId, false).then(async (r) => (r.item ? r : reminderItem(requestId, true)));
  if (!item || item.requestRevision === undefined) throw Error("reminder item not found");
  const r = await setSteamfootCustomerRequestStatus({ storeId: STORE, id: item.id, status, ...(outcome ? { outcome } : {}), revision: item.requestRevision });
  if (!r.success) throw Error(r.error);
  return r.data;
}
const markDone = (requestId: string) => setStatus(requestId, "DONE");

beforeEach(() => { replies.length = 0; pushed.length = 0; pushResult = "sent"; reply.mockClear(); notify.mockClear(); });
beforeAll(async () => { if (enabled) { await prisma.$connect(); await installDigitalManagerNoticeTable(prisma); } });
afterAll(async () => { if (enabled) await prisma.$disconnect(); });

it.skipIf(!enabled)("anniversary case: a non-member's 「12/13參加」 is recorded as a sign-up intention, never refused or booked", async () => {
  await seed();
  const t = relayTurn({ authorization: { basis: "delegated", consentQuote: null }, category: "EVENT_SIGNUP", summary: "回覆二週年慶公告：12/13 想參加", preferredDate: "2026-12-13" },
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
  const t = relayTurn({ authorization: { basis: "delegated", consentQuote: null }, category: "EVENT_SIGNUP", summary: "12/13 週年慶想參加，改為 2 位", preferredDate: "2026-12-13", people: 2, updatesRequestId: first.requestId },
    "已幫您更新為 2 位，門市確認後會再與您聯繫。");
  expect(await send("U-guest", "我朋友也要去，改成兩位", t)).toBe("REPLIED");
  const knowledge = aiRequestData(JSON.parse(String(t.mock.calls[0][1]?.body))).approvedKnowledge;
  expect(knowledge.find((s: { id: string }) => s.id === "customer-requests")!.text).toContain(`requestId ${first.requestId}`);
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
  const t = relayTurn({ authorization: { basis: "staff_followup", consentQuote: null }, category: "REFUND_OR_COMPLAINT", summary: "上次服務不滿意，想反映" }, "已幫您把意見轉給門市，門市會再與您聯繫。");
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
  expect(r.items.filter((n) => n.kind === "REQUEST")).toEqual([]);
  // Pinned, the most recent first (2026-12-03 user decision).
  expect(r.requests!.map((n) => ({ name: n.customerName, target: n.targetId ?? null, view: n.canViewCourse }))).toEqual([
    { name: "王小明｜特殊需求：想指定女性技師", target: "cust-a", view: true },
    { name: "謝小姐（未綁定會員）｜活動報名：12/13 週年慶想參加（12/13・2 位）", target: null, view: false },
  ]);
  expect(r.requestCount).toBe(2);
  expect(r.count).toBe(2);
});

it.skipIf(!enabled)("handled needs are purged after 180 days with the existing cleanup; open ones are kept", async () => {
  await seed();
  const mine = { storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-guest"), notify: notify as never };
  const old = await relayCustomerRequest({ ...mine, category: "OTHER", summary: "舊需求" });
  await relayCustomerRequest({ ...mine, category: "OTHER", summary: "未處理需求" });
  if (!old.requestRecorded) throw Error("not recorded");
  await markDone(old.requestId);
  // Only completion age counts: an open request untouched for a year, read or not, is never removed.
  await prisma.$executeRawUnsafe(`UPDATE "StoreCustomerRequest" SET "statusChangedAt"=now()-interval '181 days' WHERE id='${old.requestId}'`);
  await prisma.$executeRawUnsafe(`UPDATE "StoreCustomerRequest" SET "updatedAt"=now()-interval '365 days',"createdAt"=now()-interval '365 days' WHERE summary='未處理需求'`);
  await prisma.$executeRawUnsafe(`UPDATE "DigitalManagerNotice" SET "readAt"=now()-interval '300 days'`);
  expect(await purgeHandledCustomerRequests()).toBe(1);
  expect((await prisma.storeCustomerRequest.findMany()).map((r) => r.summary)).toEqual(["未處理需求"]);
});

it.skipIf(!enabled)("reading is not completing: 標為已讀 and 全部標為已讀 leave the request open, in 最新消息 and counted", async () => {
  await seed();
  const mine = { storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-guest"), notify: notify as never };
  const r = await relayCustomerRequest({ ...mine, category: "REFUND_OR_COMPLAINT", summary: "上次的課程想申請退費" });
  if (!r.requestRecorded) throw Error("not recorded");
  const { markSteamfootStoreNotice, markAllSteamfootStoreNotices } = await import("@/server/actions/steamfoot-store-notices");
  const before = await reminderItem(r.requestId);
  expect(before.item).toMatchObject({ requestStatus: "PENDING", handledAt: null });
  const read = await markSteamfootStoreNotice({ storeId: STORE, id: before.item!.id, handled: true, revision: before.item!.revision });
  expect(read.success).toBe(true);
  expect(await markAllSteamfootStoreNotices({ storeId: STORE })).toMatchObject({ success: true });
  const after = await reminderItem(r.requestId);
  expect(after.item).toMatchObject({ requestStatus: "PENDING", handledByName: "店長" });
  expect(after.item?.handledAt).not.toBeNull();
  expect(after.count).toBe(1);
  expect((await reminderItem(r.requestId, true)).item).toBeUndefined();
  expect((await listOpenCustomerRequests(STORE, mine.requesterKey)).map((o) => o.id)).toEqual([r.requestId]);
  expect(await prisma.storeCustomerRequest.findUniqueOrThrow({ where: { id: r.requestId } })).toMatchObject({ status: "PENDING", statusChangedAt: null });
});

it.skipIf(!enabled)("待處理 → 處理中 → 已完成 with 處理歷程 and audit; a customer update keeps the status and history; stale revisions conflict", async () => {
  await seed();
  const mine = { storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-guest"), notify: notify as never };
  const r = await relayCustomerRequest({ ...mine, category: "EVENT_SIGNUP", summary: "12/13 週年慶想參加", preferredDate: "2026-12-13", people: 1 });
  if (!r.requestRecorded) throw Error("not recorded");
  const stale = (await reminderItem(r.requestId)).item!;
  expect(await setStatus(r.requestId, "IN_PROGRESS")).toMatchObject({ requestStatus: "IN_PROGRESS", requestStatusByName: "店長" });
  // A second staff member acting on what they saw before is refused, never silently applied.
  const { setSteamfootCustomerRequestStatus } = await import("@/server/actions/steamfoot-store-notices");
  expect(await setSteamfootCustomerRequestStatus({ storeId: STORE, id: stale.id, status: "DONE", revision: stale.requestRevision! }))
    .toEqual({ success: false, error: "顧客需求已更新，請重新確認" });
  // The customer adds a friend while the store is working on it: same request, still 處理中, back to unread.
  const update = await relayCustomerRequest({ ...mine, category: "EVENT_SIGNUP", summary: "12/13 週年慶想參加，改為 2 位", preferredDate: "2026-12-13", people: 2, updatesRequestId: r.requestId });
  expect(update).toMatchObject({ requestRecorded: true, updated: true });
  const working = (await reminderItem(r.requestId)).item!;
  expect(working).toMatchObject({ requestStatus: "IN_PROGRESS", handledAt: null });
  expect(working.requestHistory?.map((h) => h.text)).toEqual(["顧客更新需求（原為：12/13 週年慶想參加，12/13，1 位）", "店長：待處理 → 處理中"]);
  expect(await setStatus(r.requestId, "DONE")).toMatchObject({ requestStatus: "DONE" });
  // Completed: out of 最新消息 and the count, in history (read), no longer open for the AI.
  expect(await reminderItem(r.requestId)).toMatchObject({ item: undefined, count: 0 });
  const done = (await reminderItem(r.requestId, true)).item!;
  expect(done).toMatchObject({ requestStatus: "DONE", handledByName: "店長" });
  expect(done.requestHistory?.[0].text).toBe("店長：處理中 → 已處理");
  expect(done).toMatchObject({ requestOutcome: "HANDLED", requestRestoreTo: "IN_PROGRESS" });
  expect(await listOpenCustomerRequests(STORE, mine.requesterKey)).toEqual([]);
  // Marking a completed request unread changes reading only: it stays in history and out of the count (Codex P2).
  const { markSteamfootStoreNotice } = await import("@/server/actions/steamfoot-store-notices");
  expect(await markSteamfootStoreNotice({ storeId: STORE, id: done.id, handled: false, revision: done.revision })).toMatchObject({ success: true });
  expect(await reminderItem(r.requestId)).toMatchObject({ item: undefined, count: 0 });
  expect((await reminderItem(r.requestId, true)).item).toMatchObject({ requestStatus: "DONE", handledAt: null });
  // 重新開啟 brings it back.
  expect(await setStatus(r.requestId, "IN_PROGRESS")).toMatchObject({ requestStatus: "IN_PROGRESS" });
  expect((await reminderItem(r.requestId)).item).toMatchObject({ requestStatus: "IN_PROGRESS" });
  const audits = await prisma.auditLog.findMany({ where: { action: "SET_CUSTOMER_REQUEST_STATUS" }, orderBy: { createdAt: "asc" }, select: { summary: true, targetId: true } });
  expect(audits.map((a) => (a.summary ?? "").split("：")[0])).toEqual(["顧客需求待處理→處理中", "顧客需求處理中→已處理", "顧客需求已處理→處理中"]);
  expect(audits.every((a) => a.targetId === r.requestId)).toBe(true);
  // Another store can neither switch to nor address this store's request, even with its exact item id.
  const { item } = await reminderItem(r.requestId);
  expect(await setSteamfootCustomerRequestStatus({ storeId: "other", id: item!.id, status: "DONE", revision: item!.requestRevision! })).toMatchObject({ success: false });
  const { setCustomerRequestStatus } = await import("@/server/services/store-customer-requests");
  expect(await setCustomerRequestStatus({ storeId: "other", noticeId: item!.id.slice(8), status: "DONE", revision: item!.requestRevision!, actor: { id: "owner-u", name: "他店" } }))
    .toEqual({ ok: false, error: "NOT_FOUND" });
  expect(await prisma.storeCustomerRequest.findUniqueOrThrow({ where: { id: r.requestId } })).toMatchObject({ status: "IN_PROGRESS" });
});

it.skipIf(!enabled)("an open request never disappears: past the 10-day notice retention it stays in 最新消息, counted and completable", async () => {
  await seed();
  const mine = { storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-guest"), notify: notify as never };
  for (let i = 1; i <= 5; i++) await relayCustomerRequest({ ...mine, category: "OTHER", summary: `舊需求 ${i}` });
  await prisma.$executeRawUnsafe(`UPDATE "DigitalManagerNotice" SET "publishedAt"=now()-interval '40 days',"createdAt"=now()-interval '40 days',"readAt"=now()-interval '39 days',"readByName"='店長' WHERE "eventType"='CUSTOMER_REQUEST'`);
  // Still five open: the limit holds and every one of them is visible to complete.
  expect(await listOpenCustomerRequests(STORE, mine.requesterKey)).toHaveLength(5);
  expect(await relayCustomerRequest({ ...mine, category: "OTHER", summary: "新需求" })).toEqual({ requestRecorded: false, error: "TOO_MANY_OPEN_REQUESTS" });
  const { loadSteamfootStoreNotices } = await import("@/server/actions/steamfoot-store-notices");
  const latest = await loadSteamfootStoreNotices({ storeId: STORE, handled: false });
  if (!latest.success) throw Error(latest.error);
  // Read and 40 days old: still pinned, never limited by read state or retention.
  expect(latest.items.filter((n) => n.kind === "REQUEST")).toHaveLength(0);
  expect(latest.requests).toHaveLength(5);
  expect(latest.requestCount).toBe(5);
  expect(latest.count).toBe(5);
  const [first] = await prisma.storeCustomerRequest.findMany({ orderBy: { createdAt: "asc" } });
  await markDone(first.id);
  // Completed 40 days after it arrived: shown in history for 10 days from completion, then gone from the panel (the row stays until purge).
  expect((await reminderItem(first.id, true)).item).toMatchObject({ requestStatus: "DONE" });
  await prisma.$executeRawUnsafe(`UPDATE "StoreCustomerRequest" SET "statusChangedAt"=now()-interval '11 days' WHERE id='${first.id}'`);
  expect((await reminderItem(first.id, true)).item).toBeUndefined();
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
  expect(r.requests?.find((n) => n.kind === "REQUEST")?.customerName).toBe(`謝小姐（未綁定會員）｜特殊需求：${summary}（12/13・2 位）`);
});

it.skipIf(!enabled)("a customer update racing a staff completion never overwrites the 處理歷程 or edits a completed request (Codex P2)", async () => {
  await seed();
  const mine = { storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-guest"), notify: notify as never };
  const r = await relayCustomerRequest({ ...mine, category: "EVENT_SIGNUP", summary: "12/13 週年慶想參加", preferredDate: "2026-12-13", people: 1 });
  if (!r.requestRecorded) throw Error("not recorded");
  const { item } = await reminderItem(r.requestId);
  const { setCustomerRequestStatus } = await import("@/server/services/store-customer-requests");
  // Staff complete it while holding the row; the customer's update arrives in the middle of that transaction.
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let lockTaken!: () => void;
  const locked = new Promise<void>((resolve) => { lockTaken = resolve; });
  const staff = prisma.$transaction(async (tx) => {
    await tx.$queryRawUnsafe(`SELECT id FROM "StoreCustomerRequest" WHERE id='${r.requestId}' FOR UPDATE`);
    lockTaken();
    await held;
    await tx.$executeRawUnsafe(`UPDATE "StoreCustomerRequest" SET status='DONE',"statusChangedAt"=now(),"statusByName"='店長',revision=revision+1,
      history=history||'[{"at":"2026-12-01T10:00:00.000Z","kind":"status","from":"PENDING","to":"DONE","by":"店長"}]'::jsonb WHERE id='${r.requestId}'`);
  }, { timeout: 20_000 });
  await locked;
  const customer = relayCustomerRequest({ ...mine, category: "EVENT_SIGNUP", summary: "12/13 週年慶想參加，改為 2 位", preferredDate: "2026-12-13", people: 2, updatesRequestId: r.requestId });
  await new Promise((resolve) => setTimeout(resolve, 300));
  release();
  await staff;
  const result = await customer;
  // The completed request keeps the staff history and its content; the change becomes a new open request.
  const original = await prisma.storeCustomerRequest.findUniqueOrThrow({ where: { id: r.requestId } });
  expect(original).toMatchObject({ status: "DONE", people: 1, summary: "12/13 週年慶想參加" });
  expect(original.history).toEqual([expect.objectContaining({ kind: "status", to: "DONE" })]);
  expect(result).toMatchObject({ requestRecorded: true, updated: false, alreadyRecorded: false });
  expect(result.requestRecorded && result.requestId !== r.requestId).toBe(true);
  expect((await listOpenCustomerRequests(STORE, mine.requesterKey)).map((o) => o.people)).toEqual([2]);
  // The staff path itself also serialises: a stale revision after the change is refused.
  expect(await setCustomerRequestStatus({ storeId: STORE, noticeId: item!.id.slice(8), status: "IN_PROGRESS", revision: item!.requestRevision!, actor: { id: "owner-u", name: "店長" } }))
    .toEqual({ ok: false, error: "CONFLICT" });
});

it.skipIf(!enabled)("closing: 已處理 or 無需處理 without a reason, 復原 restores, the store executed it is only a hint (暖暖蒸足 cases)", async () => {
  await seed();
  // 孫雅亭 asked to extend her plan; the store extended it afterwards (an audit the system recorded).
  await prisma.servicePlan.create({ data: { id: "plan-3", storeId: STORE, name: "3堂", category: "PACKAGE", price: 3000, sessionCount: 3 } });
  await prisma.customer.create({ data: { id: "cust-sun", storeId: STORE, name: "孫雅亭", phone: "0900000002" } });
  await prisma.customerPlanWallet.create({ data: { id: "w-sun", storeId: STORE, customerId: "cust-sun", planId: "plan-3", purchasedPrice: 3000,
    totalSessions: 3, remainingSessions: 2, startDate: new Date("2026-10-01"), expiryDate: new Date("2026-12-31"), status: "ACTIVE" } });
  const relay = (key: string, summary: string, member?: { customerId: string; userId: string | null; name: string }) =>
    relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, key), notify: notify as never,
      category: "OTHER", summary, ...(member ? { member } : { lineUserId: key }) });
  const sun = await relay("U-sun", "課卡延期，想延長使用期限", { customerId: "cust-sun", userId: null, name: "孫雅亭" });
  const huang = await relay("U-huang", "傳了付款截圖", { customerId: "cust-a", userId: "cust-u", name: "黃彥陸" });
  const ada = await relay("U-ada", "已轉帳 5,591，請確認");
  if (!sun.requestRecorded || !huang.requestRecorded || !ada.requestRecorded) throw Error("not recorded");
  // Before the store acts there is no hint (same customer or time alone is never evidence).
  expect((await reminderItem(sun.requestId)).item?.requestEvidence).toBeNull();
  await prisma.auditLog.create({ data: { actorUserId: "owner-u", storeId: STORE, action: "EDIT_EXPIRY", targetType: "CustomerPlanWallet", targetId: "w-sun",
    actorRoleSnapshot: "OWNER", beforeJson: { expiryDate: "2026-12-31" }, afterJson: { expiryDate: "2027-01-31" }, createdAt: new Date(Date.now() + 1_000) } });
  await prisma.customerPlanWallet.update({ where: { id: "w-sun" }, data: { expiryDate: new Date("2027-01-31") } });
  // A viewer without plan read access sees the request, but not the plan and its expiry dates (Codex P1).
  denied.add("wallet.read");
  try {
    const hidden = (await reminderItem(sun.requestId)).item!;
    expect(hidden.customerName).toContain("課卡延期");
    expect(hidden.requestEvidence).toBeNull();
  } finally { denied.clear(); }
  const sunItem = (await reminderItem(sun.requestId)).item!;
  expect(sunItem.requestEvidence).toMatch(/^系統紀錄 .+ 已執行：方案「3堂」使用期限由 2026-12-31 調整為 2027-01-31。如確認已滿足需求，可標為已處理。$/);
  // A hint never closes anything.
  expect(sunItem.requestStatus).toBe("PENDING");
  // A purchase hint shows the sale's amount: only with transaction read access, not wallet read alone (Codex P1).
  // AI Native M3: the AI recorded what was asked as an operation; the system checks it against the sale.
  const buy = await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-sun-buy"), notify: notify as never,
    category: "OTHER", summary: "購買3堂 NT$3,000", member: { customerId: "cust-sun", userId: null, name: "孫雅亭" },
    operations: [{ intent: "PURCHASE", date: null, time: null, fromDate: null, fromTime: null, people: null, item: null, itemText: null, quantity: null, amount: 3000, choice: null }] });
  if (!buy.requestRecorded) throw Error("not recorded");
  await prisma.transaction.create({ data: { storeId: STORE, customerId: "cust-sun", revenueStaffId: "staff-1", transactionType: "PACKAGE_PURCHASE",
    amount: 3000, createdAt: new Date(Date.now() + 1_000) } as never });
  // M3 work closure (2026-12-08): the store's recorded sale fulfils the recorded operation, so the request closes by itself
  // when the reminder center is read (a system check); the amount stays out of its history for viewers without
  // transaction read access.
  denied.add("transaction.read");
  try {
    // Reading the open list closes it (it leaves the pinned open requests); it is then in the closed history.
    expect((await reminderItem(buy.requestId)).item).toBeUndefined();
    const auto = (await reminderItem(buy.requestId, true)).item!;
    expect(auto).toMatchObject({ requestStatus: "DONE", requestOutcome: "HANDLED", requestStatusByName: "系統（依紀錄確認完成）" });
    expect(auto.requestHistory?.[0].text).toBe("系統（依紀錄確認完成）：待處理 → 已處理");
  } finally { denied.clear(); }
  await prisma.transaction.deleteMany({ where: { customerId: "cust-sun" } });
  // Ada Lin says she has paid: nothing the system executed proves it, so no hint and no payment state.
  expect((await reminderItem(ada.requestId)).item?.requestEvidence).toBeNull();
  const before = { tx: await prisma.transaction.count(), wallets: await prisma.customerPlanWallet.findMany(), bookings: await prisma.booking.count() };
  pushed.length = 0;
  // 黃彥陸's screenshot was a test: 無需處理, no reason asked.
  expect(await setStatus(huang.requestId, "DONE", "DISMISSED")).toMatchObject({ requestStatus: "DONE", requestOutcome: "DISMISSED", requestRestoreTo: "PENDING" });
  const dismissed = (await reminderItem(huang.requestId, true)).item!;
  expect(dismissed.requestHistory?.[0].text).toBe("店長：待處理 → 無需處理");
  expect(await setStatus(sun.requestId, "DONE", "HANDLED")).toMatchObject({ requestOutcome: "HANDLED" });
  // Closed: out of the to-do count and the AI's open list; no payment, plan or booking change and no LINE message.
  expect((await reminderItem(huang.requestId)).count).toBe(1);
  expect(await listOpenCustomerRequests(STORE, storeAiScopeKey(STORE, "U-huang"))).toEqual([]);
  expect({ tx: await prisma.transaction.count(), wallets: await prisma.customerPlanWallet.findMany(), bookings: await prisma.booking.count() }).toEqual(before);
  expect(pushed).toEqual([]);
  // The AI sees how it was closed, and that closing is not telling the customer.
  const { listRecentlyDoneCustomerRequests, describeCustomerRequestsWithActions } = await import("@/server/services/store-customer-requests");
  const closed = await listRecentlyDoneCustomerRequests(STORE, storeAiScopeKey(STORE, "U-huang"));
  expect(describeCustomerRequestsWithActions([], closed, () => [])).toContain("門市判斷無需處理，不代表已為顧客完成；結案不代表已通知顧客");
  // 復原 a mistaken closing: back to 待處理 with the history kept, and an audit for each step.
  expect(await setStatus(huang.requestId, "PENDING")).toMatchObject({ requestStatus: "PENDING" });
  const restored = (await reminderItem(huang.requestId)).item!;
  expect(restored.requestHistory?.map((h) => h.text)).toEqual(["店長：復原為待處理", "店長：待處理 → 無需處理"]);
  const audits = await prisma.auditLog.findMany({ where: { action: "SET_CUSTOMER_REQUEST_STATUS", targetId: huang.requestId }, orderBy: { createdAt: "asc" }, select: { summary: true, afterJson: true } });
  expect(audits.map((a) => (a.summary ?? "").split("：")[0])).toEqual(["顧客需求待處理→無需處理", "顧客需求無需處理→待處理"]);
  expect(audits[0].afterJson).toEqual({ status: "DONE", outcome: "DISMISSED" });
  // Two managers: the second, acting on the closed view, is refused rather than closing it twice.
  const stale = (await reminderItem(ada.requestId)).item!;
  expect(await setStatus(ada.requestId, "DONE", "DISMISSED")).toMatchObject({ requestOutcome: "DISMISSED" });
  const { setSteamfootCustomerRequestStatus } = await import("@/server/actions/steamfoot-store-notices");
  expect(await setSteamfootCustomerRequestStatus({ storeId: STORE, id: stale.id, status: "DONE", outcome: "HANDLED", revision: stale.requestRevision! }))
    .toEqual({ success: false, error: "顧客需求已更新，請重新確認" });
  // Ada asks again after it was closed: a new request is recorded (re-accepted), never the closed one updated.
  const again = await relay("U-ada", "已轉帳 5,591，請確認");
  expect(again).toMatchObject({ requestRecorded: true, alreadyRecorded: false });
});

it.skipIf(!enabled)("門市提醒減法: open requests stay pinned above many general notices; closing, a second manager and 復原 keep the panel and the daily report on one state", async () => {
  await seed();
  const asked: string[] = [];
  for (const [user, summary] of [["U-a", "課卡延期"], ["U-b", "已轉帳 5,591，請確認"], ["U-c", "3堂方案想續約"]] as const) {
    const r = await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, user), notify: notify as never, category: "OTHER", summary });
    if (!r.requestRecorded) throw Error("not recorded");
    asked.push(r.requestId);
  }
  // The 正式站 screenshot: dozens of booking notices published after the requests.
  await prisma.$executeRawUnsafe(`INSERT INTO "SteamfootStoreNotice"(id,"storeId","bookingId",kind,"customerName","serviceName","staffName","startsAt","publishedAt","updatedAt")
    SELECT 'general-'||i,'${STORE}','booking-'||i,'BOOKING','預約顧客'||i,'蒸足','店長',now()+interval '1 day',now()-(i||' minutes')::interval,now() FROM generate_series(1,60) i`);
  const { loadSteamfootStoreNotices, setSteamfootCustomerRequestStatus } = await import("@/server/actions/steamfoot-store-notices");
  const { buildStoreManagerReport } = await import("@/server/services/store-manager-report");
  const latest = async () => { const r = await loadSteamfootStoreNotices({ storeId: STORE, handled: false }); if (!r.success) throw Error(r.error); return r; };
  const reportOpen = async () => (await buildStoreManagerReport(STORE, new Date(), prisma)).requests.open;
  let r = await latest();
  expect(r.items).toHaveLength(50);expect(r.more).toBe(true);expect(r.items.every((n) => n.kind === "BOOKING")).toBe(true);
  // The most recent first (2026-12-03 user decision).
  expect(r.requests!.map((n) => n.customerName.split("：")[1])).toEqual(["3堂方案想續約", "已轉帳 5,591，請確認", "課卡延期"]);
  expect(r.requestCount).toBe(3);expect(await reportOpen()).toBe(3);
  // The next page of general notices never repeats a request.
  const page2 = await loadSteamfootStoreNotices({ storeId: STORE, handled: false, offset: 50 });
  expect(page2.success && page2.items.every((n) => n.kind === "BOOKING")).toBe(true);
  // Manager A closes the first (most recent) one; manager B still holds the old revision and cannot close it a second time.
  const first = r.requests![0];
  expect(await setSteamfootCustomerRequestStatus({ storeId: STORE, id: first.id, status: "DONE", outcome: "HANDLED", revision: first.requestRevision! })).toMatchObject({ success: true });
  expect(await setSteamfootCustomerRequestStatus({ storeId: STORE, id: first.id, status: "DONE", outcome: "DISMISSED", revision: first.requestRevision! }))
    .toEqual({ success: false, error: "顧客需求已更新，請重新確認" });
  r = await latest();
  expect(r.requests!.map((n) => n.id)).not.toContain(first.id);expect(r.requestCount).toBe(2);expect(await reportOpen()).toBe(2);
  const history = await loadSteamfootStoreNotices({ storeId: STORE, handled: true });
  const closed = history.success ? history.items.find((n) => n.id === first.id) : undefined;
  expect(closed).toMatchObject({ requestStatus: "DONE", requestOutcome: "HANDLED", requestRestoreTo: "PENDING" });
  expect(closed!.requestHistory![0].text).toBe("店長：待處理 → 已處理");
  // 復原: back to 待處理 and pinned again in its place; the report counts it again.
  expect(await setSteamfootCustomerRequestStatus({ storeId: STORE, id: first.id, status: "PENDING", revision: closed!.requestRevision! })).toMatchObject({ success: true });
  r = await latest();
  expect(r.requests!.map((n) => n.id)[0]).toBe(first.id);expect(r.requestCount).toBe(3);expect(await reportOpen()).toBe(3);
  // Closing touched only the request: no booking, payment or plan row was written.
  expect(await prisma.booking.count({ where: { storeId: STORE } })).toBe(0);
  expect(await prisma.transaction.count({ where: { storeId: STORE } })).toBe(0);
  expect(pushed.filter((p) => p.type !== "CUSTOMER_REQUEST")).toEqual([]);
  expect(asked).toHaveLength(3);
});

it.skipIf(!enabled)("a requester who becomes a verified member keeps the same need, now attached to their customer record", async () => {
  await seed();
  const base = { storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-guest"), lineUserId: "U-guest", notify: notify as never };
  const first = await relayCustomerRequest({ ...base, category: "OTHER", summary: "會員無法登入，想預約 12/4 15:00", preferredDate: "2026-12-04" });
  if (!first.requestRecorded) throw Error("not recorded");
  expect(await prisma.storeCustomerRequest.findUniqueOrThrow({ where: { id: first.requestId } })).toMatchObject({ customerId: null });
  const customer = await prisma.customer.findFirstOrThrow({ where: { storeId: STORE } });
  const updated = await relayCustomerRequest({ ...base, member: { customerId: customer.id, userId: null, name: customer.name },
    category: "OTHER", summary: "已綁定 LINE 通知，仍想預約 12/4 15:00", preferredDate: "2026-12-04", updatesRequestId: first.requestId });
  expect(updated).toMatchObject({ requestRecorded: true, updated: true });
  expect(await prisma.storeCustomerRequest.count()).toBe(1);
  expect(await prisma.storeCustomerRequest.findUniqueOrThrow({ where: { id: first.requestId } })).toMatchObject({ customerId: customer.id, revision: 1 });
});

// 2026-12-05: a member's login confirmation shares the reminder center but is never an AI customer need.
it.skipIf(!enabled)("a login confirmation is its own item: own label and notice, not counted as 顧客需求, invisible to the AI", async () => {
  await seed();
  const customer = await prisma.customer.findFirstOrThrow({ where: { storeId: STORE } });
  const loginKey = storeAiScopeKey(STORE, "login-review-customer");
  const login = await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: loginKey, notify: notify as never,
    member: { customerId: customer.id, userId: null, name: customer.name }, category: "OTHER", memberLoginReview: true, summary: "請當面核對本人與確認碼" });
  if (!login.requestRecorded) throw Error("not recorded");
  expect(await prisma.storeCustomerRequest.findUniqueOrThrow({ where: { id: login.requestId } })).toMatchObject({ category: "MEMBER_LOGIN_REVIEW" });
  expect(pushed.at(-1)).toMatchObject({ type: "CUSTOMER_REQUEST", memberLoginReview: true, categoryLabel: "會員登入待核對" });
  // The AI's view of a customer's needs is keyed by their LINE requester and never includes it.
  expect(await listOpenCustomerRequests(STORE, storeAiScopeKey(STORE, "U-guest"))).toEqual([]);
  const { item } = await reminderItem(login.requestId);
  expect(item?.customerName).toContain("｜會員登入待核對：請當面核對本人與確認碼");
  const { buildStoreManagerReport } = await import("@/server/services/store-manager-report");
  expect((await buildStoreManagerReport(STORE, new Date(), prisma)).requests).toMatchObject({ open: 0, created: 0, items: [] });
});

// Codex #1687 P2: an open login confirmation recorded before it had its own category is reused, not repeated.
it.skipIf(!enabled)("an open login confirmation from before its own category is not recorded or notified again", async () => {
  await seed();
  const customer = await prisma.customer.findFirstOrThrow({ where: { storeId: STORE } });
  const loginKey = storeAiScopeKey(STORE, "login-review-legacy");
  const legacy = await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: loginKey, notify: notify as never,
    member: { customerId: customer.id, userId: null, name: customer.name }, category: "OTHER",
    summary: "會員專區登入待核對：請當面核對本人與顧客手機上的確認碼，在顧客詳情「會員登入待確認」按確認。" });
  if (!legacy.requestRecorded) throw Error("not recorded");
  const sent = pushed.length;
  const again = await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: loginKey, notify: notify as never,
    member: { customerId: customer.id, userId: null, name: customer.name }, category: "OTHER", memberLoginReview: true, summary: "請當面核對本人與確認碼" });
  expect(again).toMatchObject({ requestRecorded: true, requestId: legacy.requestId, alreadyRecorded: true, managerNotified: false });
  expect(await prisma.storeCustomerRequest.count({ where: { requesterKey: loginKey } })).toBe(1);
  expect(pushed.length).toBe(sent);
});

it.skipIf(!enabled)("C: the store's own records close a need only when all of it is done; once, with history, the panel and the report in step", async () => {
  await seed();
  const { addTaiwanDuration, toLocalDateStr, parseTaiwanDateToDbDate } = await import("@/lib/date-utils");
  const { closeFulfilledCustomerRequests } = await import("@/server/services/store-customer-request-autoclose");
  const { loadSteamfootStoreNotices } = await import("@/server/actions/steamfoot-store-notices");
  const { buildStoreManagerReport } = await import("@/server/services/store-manager-report");
  const { updateBooking } = await import("@/server/actions/booking");
  const [d1, d2, d3] = [3, 4, 5].map((n) => addTaiwanDuration(toLocalDateStr(), n, "DAY"));
  for (let day = 0; day < 7; day++)
    await prisma.businessHours.create({ data: { storeId: STORE, dayOfWeek: day, isOpen: true, openTime: "10:00", closeTime: "20:00", slotInterval: 60, defaultCapacity: 4 } });
  await prisma.booking.create({ data: { id: "bk-x", customerId: "cust-a", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(d1), slotTime: "10:00", people: 1,
    revenueStaffId: "staff-1", bookingType: "SINGLE", createdAt: new Date(Date.now() - 3_600_000) } });
  const op = (o: Record<string, unknown>) => ({ intent: "RESCHEDULE", date: null, time: null, fromDate: null, fromTime: null, people: null, item: null,
    itemText: null, quantity: null, amount: null, choice: null, ...o });
  const move = op({ date: d2, time: "15:00", fromDate: d1, fromTime: "10:00" });
  const ask = async (summary: string, operations: unknown[]) => {
    const r = await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-member"), notify: notify as never,
      member: { customerId: "cust-a", userId: "cust-u", name: "王小明" }, category: "OTHER", summary, operations });
    if (!r.requestRecorded) throw Error("not recorded");
    return r.requestId;
  };
  const single = await ask("改期到後天下午三點", [move]);
  const compound = await ask("改期，另外再預約一位", [move, op({ intent: "BOOK", date: d3, time: "11:00", people: 1 })]);
  const other = await ask("想改到晚上六點", [op({ date: d2, time: "18:00", fromDate: d1, fromTime: "10:00" })]);
  const status = async (id: string) => (await prisma.storeCustomerRequest.findUniqueOrThrow({ where: { id } }));
  const reportOpen = async () => (await buildStoreManagerReport(STORE, new Date(), prisma)).requests.open;

  // Nothing done yet (whatever the customer or the AI said): nothing closes.
  expect(await closeFulfilledCustomerRequests({ storeId: STORE, module: "steamfoot" })).toEqual([]);
  expect(await reportOpen()).toBe(3);

  // The store moves the booking in the back office (no AI involved).
  const moved = await updateBooking("bk-x", { bookingDate: d2, slotTime: "15:00" });
  expect(moved).toMatchObject({ success: true });
  const list = await loadSteamfootStoreNotices({ storeId: STORE, handled: false });
  if (!list.success) throw Error(list.error);
  expect(list.requestCount).toBe(2);
  const done = await status(single);
  expect(done).toMatchObject({ status: "DONE", statusById: null, statusByName: "系統（依紀錄確認完成）", revision: 1 });
  expect(done.history).toEqual([expect.objectContaining({ kind: "status", from: "PENDING", to: "DONE", outcome: "HANDLED", evidence: expect.stringContaining("15:00") })]);
  // Part done is not done; a different target is not this move.
  expect(await status(compound)).toMatchObject({ status: "PENDING", revision: 0 });
  expect(await status(other)).toMatchObject({ status: "PENDING", revision: 0 });
  expect(await reportOpen()).toBe(2);
  // Closed once: later passes change nothing.
  expect(await closeFulfilledCustomerRequests({ storeId: STORE, module: "steamfoot" })).toEqual([]);
  expect((await status(single)).revision).toBe(1);

  // The rest of the compound need is booked: the daily report's own pass closes it, and the panel agrees.
  await prisma.booking.create({ data: { id: "bk-y", customerId: "cust-a", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(d3), slotTime: "11:00", people: 1,
    revenueStaffId: "staff-1", bookingType: "SINGLE" } });
  expect(await reportOpen()).toBe(1);
  expect(await status(compound)).toMatchObject({ status: "DONE", statusByName: "系統（依紀錄確認完成）" });
  const after = await loadSteamfootStoreNotices({ storeId: STORE, handled: false });
  if (!after.success) throw Error(after.error);
  expect(after.requestCount).toBe(1);
  // No customer message was sent by closing.
  expect(replies).toHaveLength(0);
  expect(pushed.every((p) => p.type !== "customer")).toBe(true);
});

it.skipIf(!enabled)("login review: stale buttons never relay and one confirmation generation never sends twice", async () => {
  await seed();
  const { loginReviewRequesterKey, loginRequestKey } = await import("@/server/services/liff-login-review-reminder");
  const key = loginRequestKey(STORE, "U-claimant");
  const now = new Date();
  const row = await prisma.storeMemberConnection.create({ data: { storeId: STORE, customerId: "cust-a", identityProvider: "line",
    phone: "0900000001", lineUserId: key, channelKey: "login:123", verificationCode: "ABC123", status: "PENDING",
    expiresAt: new Date(now.getTime() + 24 * 60 * 60_000) } });
  const base = { storeId: STORE, storeSlug: STORE, requesterKey: loginReviewRequesterKey(STORE, "cust-a"),
    member: { customerId: "cust-a", userId: null, name: "合成會員" }, category: "OTHER" as const, memberLoginReview: true as const,
    summary: "會員專區登入待核對", preferredDate: null, people: null, updatesRequestId: null, notify: notify as never };
  const submit = (verificationCode: string, channelKey = "login:123") => relayCustomerRequest({
    ...base, loginReviewEvidence: { requestKey: key, channelKey, verificationCode },
  });
  expect(await submit("OLD123")).toMatchObject({ requestRecorded: false });
  expect(await submit("ABC123", "login:999")).toMatchObject({ requestRecorded: false });
  expect(notify).not.toHaveBeenCalled();
  pushResult = "failed";
  const first = await submit("ABC123");
  expect(first).toMatchObject({ requestRecorded: true, managerNotified: false, alreadyRecorded: false });
  if (!first.requestRecorded) throw Error("missing recorded request");
  await prisma.storeCustomerRequest.update({ where: { id: first.requestId }, data: { status: "DONE" } });
  expect(await submit("ABC123")).toMatchObject({ requestRecorded: true, alreadyRecorded: true, requestId: first.requestId });
  expect(notify).toHaveBeenCalledTimes(1);
  await prisma.storeMemberConnection.update({ where: { id: row.id }, data: { expiresAt: new Date(0) } });
  expect(await submit("ABC123")).toMatchObject({ requestRecorded: false });
  expect(await prisma.storeCustomerRequest.count({ where: { storeId: STORE } })).toBe(1);
  expect(notify).toHaveBeenCalledTimes(1);
});
