// Isolated acceptance of the store AI on the official LINE, on a disposable full-schema PostgreSQL.
// Run: STORE_AI_WORK_PG_TESTS=1 DATABASE_URL=... npx vitest run src/__tests__/store-ai-line.pg.test.ts
import { scriptedToolOutputs, scriptedToolTurns } from "./helpers/store-ai-scripted-model";
import { readFileSync } from "node:fs";
import serviceCases from "./fixtures/store-service-cases.json";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { aiRequestData, aiRequestInstructions, aiRequestText } from "./helpers/ai-request";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock("@/lib/runtime-env", () => ({ isPreviewExternalIntegrationBlocked: () => false }));
vi.mock("@/lib/base-url", () => ({ deriveBaseUrl: () => "https://www.steamfoot.com" }));
vi.mock("@/lib/line-delivery-pause", () => ({ isSystemLineDeliveryPaused: () => false, isLineDeliveryEventCurrent: () => true }));
vi.mock("@/lib/line-config", () => ({
  getLineConfigForStore: () => ({ accessToken: "synthetic", channelSecret: "local-only-store-secret", storeSlug: "ai-line", expectedBasicId: null }),
  resolveLineStoreSlug: (id: string) => id === "ai-line" ? "zhubei" : null,
  getSteamButlerLineAccessToken: () => null,
  getLineAccessTokenForStore: () => "synthetic",
  LINE_TOKEN_NOT_CONFIGURED_ERROR: "LINE token not configured for store",
}));

// Messenger metadata transport is isolated; AI ledger/state/ownership below use the actual native Prisma pool.
vi.mock("@/lib/messenger-outbound-page", () => ({ resolveMessengerOutboundPage: async () => ({
  ready: true, pageId: "123", accessToken: "synthetic-only", authorization: "legacy",
}) }));

// CI's store-ai-work-postgres job sets STORE_AI_WORK_PG_TESTS on a pushed database; the isolated QA framework supplies
// STORE_AI_LINE_PG_URL instead, and this file then builds a database of its own (the two run in parallel there).
const { createOwnPgDatabase } = await import("./helpers/own-pg-database");
const enabled = await createOwnPgDatabase(process.env.STORE_AI_LINE_PG_URL, "store_ai_line") || process.env.STORE_AI_WORK_PG_TESTS === "1";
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

// Every external boundary is scripted. Never fall through to the host fetch, even for LINE rich-menu reads.
// The loopback PostgreSQL driver does not use fetch; caller-provided model/LINE transports remain explicit fixtures.
beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => { throw Error("UNSCRIPTED_EXTERNAL_FETCH_BLOCKED"); })); replies.length = 0; notices.length = 0; reply.mockClear(); notify.mockClear(); loading.mockReset(); loading.mockImplementation(async () => ({ started: true as const })); });
beforeAll(async () => {
  if (!enabled) return;
  await installDigitalManagerNoticeTable(prisma);
  // db push omits migration CHECKs. Reproduce the deployed channel boundary and
  // apply the actual upgrade before testing LINE/Messenger with the native pool.
  const checks = await prisma.$queryRaw<{ present: boolean }[]>`SELECT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid='"StoreAiTrialLog"'::regclass
      AND conname='StoreAiTrialLog_channel_check'
  ) AS present`;
  if (!checks[0].present) {
    await prisma.$executeRawUnsafe('ALTER TABLE "StoreAiTrialLog" ADD CONSTRAINT "StoreAiTrialLog_channel_check" CHECK ("channel" IN (\'TRIAL\', \'LINE\'))');
  }
  // The native driver requires one statement per executeRaw call.
  const migration = readFileSync('prisma/migrations/20261212110000_store_ai_usage_channels/migration.sql', 'utf8');
  await prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe(migration.replace(/^BEGIN;\s*/u, '').replace(/COMMIT;\s*$/u, ''));
  });
});
afterAll(async () => { vi.unstubAllGlobals(); if (enabled) await prisma.$disconnect(); });

it.skipIf(!enabled)("keeps the existing LINE behaviour when the store switch, HQ eligibility or service hours say no", async () => {
  const transport = vi.fn<typeof fetch>(async () => message("你好"));
  await seed({ enabled: false });
  expect(await send("U-linked", "你好", transport)).toBe("NOT_SERVING");
  await seed({ grant: false });
  expect(await send("U-linked", "你好", transport)).toBe("NOT_SERVING");
  const day = new Date(Date.now() + 8 * 3_600_000).getUTCDay();
  await seed({ hours: { mode: "CUSTOM", custom: [{ weekday: (day + 3) % 7, start: "09:00", end: "10:00" }] } });
  expect(await send("U-linked", "你好", transport)).toBe("NOT_SERVING");
  expect(transport).not.toHaveBeenCalled();
  expect(reply).not.toHaveBeenCalled();
  expect(await prisma.storeAiTrialLog.count()).toBe(0);
});

it.skipIf(!enabled)("understands a message handed over from a guidance flow", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>(async () => message("目前週一至週六營業，今天開到晚上九點。"));
  expect(await send("U-stranger", "今天開到幾點", transport, undefined, "user",
    { pendingQuestion: "可選：蒸足如何進行、地址與營業時間、轉接客服" })).toBe("REPLIED");
  const knowledge = aiRequestData(JSON.parse(String(transport.mock.calls[0][1]?.body))).approvedKnowledge as { id: string; text: string }[];
  expect(knowledge.find((s) => s.id === "line-pending-question")?.text).toContain("可選：蒸足如何進行、地址與營業時間、轉接客服");
});

it.skipIf(!enabled)("answers an unlinked LINE user with general help only (no personal tools)", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>(async () => message("您好，歡迎詢問營業時間與方案。"));
  expect(await send("U-stranger", "你們幾點開", transport)).toBe("REPLIED");
  const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
  // General help plus leaving a need for the store; no personal tools.
  expect((body.tools ?? []).map((t: { name: string }) => t.name)).toEqual(["get_available_slots", "relay_customer_request"]);
  expect(aiRequestData(body).approvedKnowledge.find((s: { id: string }) => s.id === "customer")!.text).toContain("尚未連結本店會員");
  expect(replies).toEqual([{ storeId: STORE, text: "您好，歡迎詢問營業時間與方案。" }]);
  expect(await prisma.storeAiTrialLog.findFirst()).toMatchObject({ channel: "LINE", outcome: "ANSWER", diagnostics: expect.objectContaining({ delivered: true, verifiedCustomer: false }) });
});

it.skipIf(!enabled)("a LINE bound only by sending a phone number gets no personal data or member tools", async () => {
  await seed();
  // Anyone who knows the number could have sent it: the binding is a notification recipient only.
  await prisma.customer.update({ where: { id: "cust-a" }, data: { lineLinkSource: "PHONE" } });
  const transport = vi.fn<typeof fetch>(async () => message("請先開啟會員專區確認身分。"));
  expect(await send("U-linked", "我還剩幾堂", transport)).toBe("REPLIED");
  const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
  expect((body.tools ?? []).map((t: { name: string }) => t.name)).toEqual(["get_available_slots", "relay_customer_request"]);
  const knowledge = JSON.stringify(aiRequestData(body).approvedKnowledge);
  expect(knowledge).toContain("尚未連結本店會員"); expect(knowledge).not.toContain("王小明");
  expect(await prisma.storeAiTrialLog.findFirst()).toMatchObject({ diagnostics: expect.objectContaining({ verifiedCustomer: false }) });
});

it.skipIf(!enabled).each(["U-old-central", null])("recognizes the verified store-Provider login when the recipient is %s", async (lineUserId) => {
  await seed();
  await prisma.customer.update({ where: { id: "cust-a" }, data: { lineUserId, lineLinkStatus: lineUserId ? "LINKED" : "UNLINKED", lineLinkSource: null } });
  const accountScope = (await import("@/server/services/store-provider-login-link")).storeOwnLineAccountScope("zhubei");
  await prisma.account.create({ data: { userId: "cust-u", provider: "line", providerAccountId: "U-verified", type: "oauth", scope: accountScope } });
  const transport = vi.fn<typeof fetch>(async () => message("您好，歡迎詢問。"));
  expect(await send("U-verified", "查我的預約", transport)).toBe("REPLIED");
  const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
  expect(body.tools.map((tool: { name: string }) => tool.name)).toContain("get_my_bookings");
  expect(await prisma.storeAiTrialLog.findFirst()).toMatchObject({ diagnostics: expect.objectContaining({ verifiedCustomer: true }) });
  expect(await prisma.customer.findUnique({ where: { id: "cust-a" } })).toMatchObject({ lineUserId, lineLinkSource: null });
});

it.skipIf(!enabled).each(["account", "identity-link"])("recognizes exactly the member the member area signs in, for a legacy unmarked %s on the OA id", async (kind) => {
  await seed();
  // Pre-marker store-channel login (or a staff-confirmed connection): same Provider, same id, no store marker.
  await prisma.customer.update({ where: { id: "cust-a" }, data: { lineUserId: "U-legacy", lineLinkStatus: "LINKED", lineLinkSource: null } });
  if (kind === "account") await prisma.account.create({ data: { userId: "cust-u", provider: "line", providerAccountId: "U-legacy", type: "oauth" } });
  else await prisma.customerIdentityLink.create({ data: { userId: "cust-u", storeId: STORE, customerId: "cust-a", provider: "line", providerAccountId: "U-legacy", lineUserId: "U-legacy" } });
  const { resolveVerifiedLineCustomer } = await import("@/server/services/verified-line-customer");
  // The member area's LINE login (exchange) call for this store.
  expect(await resolveVerifiedLineCustomer(STORE, "U-legacy", { explainFailure: true, identityProvider: "line" })).toMatchObject({ id: "cust-a" });
  const transport = vi.fn<typeof fetch>(async () => message("您好，歡迎詢問。"));
  expect(await send("U-legacy", "查我的預約", transport)).toBe("REPLIED");
  const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
  expect(body.tools.map((tool: { name: string }) => tool.name)).toContain("get_my_bookings");
  expect(await prisma.storeAiTrialLog.findFirst()).toMatchObject({ diagnostics: expect.objectContaining({ verifiedCustomer: true }) });
});

it.skipIf(!enabled)("keeps another store's member and a recipient owned by someone else out of the member tools", async () => {
  await seed();
  await prisma.store.create({ data: { id: "elsewhere", slug: "elsewhere", name: "Other shop", industryModule: "STEAMFOOT" } });
  await prisma.user.create({ data: { id: "other-u", name: "Other member", role: "CUSTOMER" } });
  await prisma.customer.create({ data: { id: "other-c", name: "Other member", phone: "0900000002", storeId: "elsewhere", userId: "other-u" } });
  // A member of another store only: the member area rejects (no membership here), so does the AI.
  await prisma.account.create({ data: { userId: "other-u", provider: "line", providerAccountId: "U-other-store", type: "oauth" } });
  // This store's trusted recipient, but the LINE login belongs to someone else: conflict, general help only.
  await prisma.customer.update({ where: { id: "cust-a" }, data: { lineUserId: "U-taken", lineLinkStatus: "LINKED", lineLinkSource: "STAFF" } });
  await prisma.account.create({ data: { userId: "other-u", provider: "line", providerAccountId: "U-taken", type: "oauth" } });
  const { resolveVerifiedLineCustomer } = await import("@/server/services/verified-line-customer");
  for (const subject of ["U-other-store", "U-taken"]) {
    await expect(resolveVerifiedLineCustomer(STORE, subject, { explainFailure: true, identityProvider: "line" })).rejects.toBeTruthy();
    const transport = vi.fn<typeof fetch>(async () => message("請先開啟會員專區確認身分。"));
    expect(await send(subject, "查我的預約", transport)).toBe("REPLIED");
    const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
    expect(body.tools.map((tool: { name: string }) => tool.name)).not.toContain("get_my_bookings");
  }
  expect((await prisma.storeAiTrialLog.findMany()).map((row) => row.diagnostics)).toEqual([
    expect.objectContaining({ verifiedCustomer: false }), expect.objectContaining({ verifiedCustomer: false }),
  ]);
});

it.skipIf(!enabled)("a linked member: preview in one message, confirm in the next, store work done once, no extra push", async () => {
  await seed();
  await lateBooking("bk-line");
  expect(await send("U-linked", "我今天臨時不能去", toolTurn("report_cannot_attend", { bookingId: "bk-line", confirm: false }, "會記為未到扣堂並發 7 天補課券，確認嗎？"))).toBe("REPLIED");
  const state = await prisma.storeAiConversation.findFirst();
  expect(JSON.stringify(state)).not.toContain("U-linked"); // no LINE userId stored
  expect(state!.state).toMatchObject({ session: { pending: { bookingId: "bk-line", kind: "NO_SHOW_MAKEUP" } } });

  expect(await send("U-linked", "確認", toolTurn("report_cannot_attend", { bookingId: "bk-line", confirm: true }, "已為您處理：扣堂並發放 7 天補課券。"))).toBe("REPLIED");
  expect(await prisma.booking.findUnique({ where: { id: "bk-line" } })).toMatchObject({ bookingStatus: "NO_SHOW", noShowMakeupGranted: true });
  expect((await prisma.customerPlanWallet.findUnique({ where: { id: "wallet-a" } }))!.remainingSessions).toBe(4);
  expect(await prisma.makeupCredit.count({ where: { originalBookingId: "bk-line" } })).toBe(1);
  expect(notices).toEqual([]); // the reminder center and audit record completed work
  expect(replies.at(-1)!.text).toContain("已為您處理");
  expect(await prisma.storeAiTrialLog.count({ where: { channel: "LINE" } })).toBe(2);
});

it.skipIf(!enabled)("processes a redelivered LINE event once", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>(async () => message("您好"));
  expect(await send("U-stranger", "你好", transport, "evt-dup")).toBe("REPLIED");
  expect(await send("U-stranger", "你好", transport, "evt-dup")).toBe("DUPLICATE");
  expect(transport).toHaveBeenCalledTimes(1);
  expect(reply).toHaveBeenCalledTimes(1);
  // AI conversation is sent as LINE native text, never converted to the system Flex card.
  expect(reply).toHaveBeenCalledWith(STORE, "rt", [{ type: "text", text: "您好" }], { format: "native-text" });
});

it.skipIf(!enabled)("records a failed LINE reply and does not advance the conversation", async () => {
  await seed();
  reply.mockImplementationOnce(async () => ({ success: false as never }));
  expect(await send("U-stranger", "你好", vi.fn<typeof fetch>(async () => message("您好")))).toBe("REPLY_FAILED");
  expect(await prisma.storeAiTrialLog.findFirst()).toMatchObject({ diagnostics: expect.objectContaining({ delivered: false }) });
  expect(await prisma.storeAiConversation.count()).toBe(0);
});

it.skipIf(!enabled)("never answers in a LINE group or room, even for a linked member (Codex P1)", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>(async () => message("您好"));
  for (const type of ["group", "room"]) expect(await send("U-linked", "我的預約", transport, `evt-${type}`, type)).toBe("NOT_SERVING");
  expect(transport).not.toHaveBeenCalled();
  expect(reply).not.toHaveBeenCalled();
});

async function supportCase(status: "NEW" | "CONTACTING" | "WON") {
  const { hashDigitalButlerSensitiveValue } = await import("@/lib/digital-butler-crypto");
  // Staff can work support cases only with the Digital Butler entitlement.
  await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "digital_butler", status: "ENABLED" } });
  await prisma.storeDigitalButlerFlow.create({ data: { id: "flow-1", storeId: STORE, name: "名單收集" } });
  await prisma.digitalButlerFlowVersion.create({ data: { id: "fv-1", storeId: STORE, flowId: "flow-1", version: 1, definition: {} } });
  await prisma.digitalButlerConversation.create({ data: { id: "conv-1", storeId: STORE, flowId: "flow-1", flowVersionId: "fv-1", provider: "LINE",
    channelAccountId: "dest", senderIdHash: hashDigitalButlerSensitiveValue("U-linked"), status: "CANCELLED", expiresAt: new Date(Date.now() + 3_600_000) } });
  await prisma.digitalButlerLead.create({ data: { id: "lead-1", storeId: STORE, flowId: "flow-1", conversationId: "conv-1",
    completionActionKey: "__human_support_handoff__", submittedAnswers: {}, status } });
}
async function setHandoff(resume: "MANUAL" | "AUTO", idleMinutes = 30) {
  const row = await prisma.storeAiButlerSetting.findUniqueOrThrow({ where: { storeId: STORE } });
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { capabilities: {
    ...(row.capabilities as object), human_handoff_resume: resume, human_handoff_idle_minutes: idleMinutes } } });
}

it.skipIf(!enabled)("manual resume: silent for this customer until staff close the support case", async () => {
  await seed();
  await supportCase("CONTACTING");
  const transport = vi.fn<typeof fetch>(async () => message("您好"));
  expect(await send("U-linked", "請問一下", transport)).toBe("HUMAN_HANDOFF");
  expect(await send("U-stranger", "請問一下", transport)).toBe("REPLIED"); // other customers unaffected
  await prisma.digitalButlerLead.update({ where: { id: "lead-1" }, data: { status: "WON" } });
  expect(await send("U-linked", "請問一下", transport)).toBe("REPLIED");
});

it.skipIf(!enabled)("auto resume: a case nobody picked up never times out", async () => {
  await seed();
  await setHandoff("AUTO", 5);
  await supportCase("NEW");
  await prisma.$executeRawUnsafe(`UPDATE "DigitalButlerLead" SET "updatedAt" = now() - interval '3 days'`);
  expect(await send("U-linked", "還在嗎", vi.fn<typeof fetch>(async () => message("您好")))).toBe("HUMAN_HANDOFF");
});

it.skipIf(!enabled)("auto resume: after staff picked it up, resumes once the customer is idle; new messages restart the timer", async () => {
  await seed();
  await setHandoff("AUTO", 5);
  await supportCase("CONTACTING");
  await prisma.$executeRawUnsafe(`UPDATE "DigitalButlerLead" SET "updatedAt" = now() - interval '10 minutes'`);
  // A customer message while held restarts the timer (state.lastCustomerAt).
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  await prisma.storeAiConversation.create({ data: { scopeKey: storeAiScopeKey(STORE, "U-linked"), storeId: STORE,
    state: { recent: [], session: { turn: 0 }, turns: 0, lastCustomerAt: Date.now() - 60_000 }, expiresAt: new Date(Date.now() + 3_600_000) } });
  const transport = vi.fn<typeof fetch>(async () => message("您好"));
  expect(await send("U-linked", "請問一下", transport)).toBe("HUMAN_HANDOFF"); // 1 minute idle < 5
  await prisma.storeAiConversation.updateMany({ data: { state: { recent: [], session: { turn: 0 }, turns: 0, lastCustomerAt: Date.now() - 6 * 60_000 } } });
  expect(await send("U-linked", "請問一下", transport)).toBe("REPLIED"); // 6 minutes idle >= 5
});

it.skipIf(!enabled)("any customer can be handed to a person: same support case, AI pauses, and resumes when staff close it", async () => {
  await seed();
  await liveSupportFlow();
  const channel = { channelAccountId: "dest-1", messageId: "m-1", occurredAt: new Date() };
  const ask = (lineUserId: string, transport: typeof fetch) => handleStoreAiLineText({ storeId: STORE, lineUserId, text: "請店長直接打給我", replyToken: "rt",
    webhookEventId: `evt-${++event}`, sourceType: "user", env, transport, reply: reply as never, notify: notify as never, channel });

  // Not a member and no booking: still handed over.
  const handover = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 10, output_tokens: 5 },
      output: [{ type: "function_call", name: "request_human_support", arguments: "{}", call_id: "c1" }] }))
    .mockResolvedValueOnce(message("已轉給門市，店長會盡快聯繫您。", ["tool-human-support"]));
  expect(await ask("U-stranger", handover)).toBe("REPLIED");
  const output = JSON.parse(JSON.parse(String(handover.mock.calls[1][1]?.body)).input.find((i: { type?: string }) => i.type === "function_call_output").output);
  expect(output).toMatchObject({ handedOver: true, alreadyWaiting: false });
  const lead = await prisma.digitalButlerLead.findFirst({ where: { storeId: STORE, completionActionKey: "__human_support_handoff__" } });
  expect(lead).toMatchObject({ status: "NEW", flowId: "flow-1" });

  // While a person handles it, the AI stays quiet for this customer (no model call).
  const quiet = vi.fn<typeof fetch>();
  expect(await send("U-stranger", "還在嗎", quiet)).toBe("HUMAN_HANDOFF");
  expect(quiet).not.toHaveBeenCalled();
  // Another customer is unaffected.
  expect(await send("U-other", "你好", vi.fn<typeof fetch>(async () => message("您好")))).toBe("REPLIED");

  // Staff close the case in the back office: the AI resumes (MANUAL resume).
  await prisma.digitalButlerLead.update({ where: { id: lead!.id }, data: { status: "WON" } });
  expect(await send("U-stranger", "我想再問一下", vi.fn<typeof fetch>(async () => message("請說。")))).toBe("REPLIED");

  // Asking again later opens a new case (the closed one is not reused).
  const again = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 10, output_tokens: 5 },
      output: [{ type: "function_call", name: "request_human_support", arguments: "{}", call_id: "c1" }] }))
    .mockResolvedValueOnce(message("已再次轉給門市。", ["tool-human-support"]));
  await ask("U-stranger", again);
  expect(await prisma.digitalButlerLead.count({ where: { storeId: STORE, completionActionKey: "__human_support_handoff__", status: "NEW" } })).toBe(1);
});

it.skipIf(!enabled)("a store without a live support flow says so instead of pretending to hand over", async () => {
  await seed();
  const handover = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 10, output_tokens: 5 },
      output: [{ type: "function_call", name: "request_human_support", arguments: "{}", call_id: "c1" }] }))
    .mockResolvedValueOnce(message("目前無法線上轉接，請來電門市。", ["tool-human-support"]));
  await handleStoreAiLineText({ storeId: STORE, lineUserId: "U-stranger", text: "我要找真人", replyToken: "rt", webhookEventId: `evt-${++event}`,
    sourceType: "user", env, transport: handover, reply: reply as never, notify: notify as never,
    channel: { channelAccountId: "dest-1", messageId: "m-2", occurredAt: new Date() } });
  const output = JSON.parse(JSON.parse(String(handover.mock.calls[1][1]?.body)).input.find((i: { type?: string }) => i.type === "function_call_output").output);
  expect(output).toMatchObject({ handedOver: false });
  expect(await prisma.digitalButlerLead.count()).toBe(0);
});

it.skipIf(!enabled)("knowledge carries only this store's own trial and member entries, never another store's", async () => {
  const { buildStoreAiKnowledge } = await import("@/server/services/store-ai-knowledge");
  const settings = defaultAiButlerSettings();
  await seed();
  const none = await buildStoreAiKnowledge(STORE, settings);
  expect(none.sources.find((s) => s.id === "entries")).toBeUndefined(); // an unconfigured store borrows nothing
  await prisma.store.create({ data: { id: "zb", slug: "zhubei", name: "暖暖蒸足", industryModule: "STEAMFOOT", plan: "GROWTH" } });
  await prisma.shopConfig.create({ data: { storeId: "zb", trialEnabled: true } });
  const entries = (await buildStoreAiKnowledge("zb", settings)).sources.find((s) => s.id === "entries")!.text;
  expect(entries).toContain("首次體驗預約");
  expect(entries).toContain("https://liff.line.me/2010761154-i4DO3oFO");
  expect(entries).toContain("https://liff.line.me/2010761154-duGBs1Ng");
  expect(entries).not.toContain("2010761154-irZGuDty"); // hsinchu's trial entry
});

it.skipIf(!enabled)("asking for a person again on an idle AUTO-resumed case restarts the hold (Codex P2)", async () => {
  await seed();
  await liveSupportFlow();
  const row = await prisma.storeAiButlerSetting.findUnique({ where: { storeId: STORE } });
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { capabilities: { ...(row!.capabilities as object), human_handoff_resume: "AUTO", human_handoff_idle_minutes: 30 } } });
  const channel = { channelAccountId: "dest-1", messageId: "m-1", occurredAt: new Date() };
  const handover = () => vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 10, output_tokens: 5 },
      output: [{ type: "function_call", name: "request_human_support", arguments: "{}", call_id: "c1" }] }))
    .mockResolvedValueOnce(message("已請門市人員接手。", ["tool-human-support"]));
  const ask = (transport: typeof fetch) => handleStoreAiLineText({ storeId: STORE, lineUserId: "U-stranger", text: "我要找真人", replyToken: "rt",
    webhookEventId: `evt-${++event}`, sourceType: "user", env, transport, reply: reply as never, notify: notify as never, channel });
  await ask(handover());
  // Staff picked it up long ago and it went idle: the AI resumed for this customer.
  await prisma.$executeRawUnsafe(`UPDATE "DigitalButlerLead" SET status='CONTACTING', "updatedAt"=now()-interval '2 hours', "lastMessageAt"=now()-interval '2 hours', "lastContactedAt"=now()-interval '2 hours'`);
  await prisma.$executeRawUnsafe(`UPDATE "StoreAiConversation" SET state = state - 'lastCustomerAt'`);
  expect(await send("U-stranger", "請問今天有開嗎", vi.fn<typeof fetch>(async () => message("有的。")))).toBe("REPLIED");
  // Asking for a person again reuses the open case and holds the AI again.
  const again = handover();
  expect(await ask(again)).toBe("REPLIED");
  const output = JSON.parse(JSON.parse(String(again.mock.calls[1][1]?.body)).input.find((i: { type?: string }) => i.type === "function_call_output").output);
  expect(output).toMatchObject({ handedOver: true, alreadyWaiting: true });
  const quiet = vi.fn<typeof fetch>();
  expect(await send("U-stranger", "還在嗎", quiet)).toBe("HUMAN_HANDOFF");
  expect(quiet).not.toHaveBeenCalled();
  expect(await prisma.digitalButlerLead.count()).toBe(1);
});

it.skipIf(!enabled)("two requests for a person at once open a single case (Codex P2)", async () => {
  await seed();
  await liveSupportFlow();
  const { openHumanSupportFromStoreAi } = await import("@/server/services/human-support-handoff");
  const request = (messageId: string, text: string) => openHumanSupportFromStoreAi({ storeId: STORE, provider: "LINE", channelAccountId: "dest-1",
    senderId: "U-stranger", messageId, occurredAt: new Date(), text });
  const outcomes = await Promise.all([request("m-a", "請店長打給我"), request("m-b", "我要找真人")]);
  expect(outcomes.sort()).toEqual(["ALREADY_OPEN", "OPENED"]);
  expect(await prisma.digitalButlerLead.count({ where: { storeId: STORE, completionActionKey: "__human_support_handoff__" } })).toBe(1);
  expect(await prisma.digitalButlerConversation.count({ where: { storeId: STORE } })).toBe(1);
});

it.skipIf(!enabled)("completing a case never overwrites a newer message on it (Codex P2)", async () => {
  await seed();
  await liveSupportFlow();
  const { openHumanSupportFromStoreAi, recordHumanSupportHandoff } = await import("@/server/services/human-support-handoff");
  const { decryptDigitalButlerValue, encryptDigitalButlerValue } = await import("@/lib/digital-butler-crypto");
  const base = { storeId: STORE, provider: "LINE" as const, channelAccountId: "dest-1", senderId: "U-stranger" };
  expect(await openHumanSupportFromStoreAi({ ...base, messageId: "m-1", occurredAt: new Date(Date.now() - 60_000), text: "請店長打給我" })).toBe("OPENED");
  expect(await openHumanSupportFromStoreAi({ ...base, messageId: "m-2", occurredAt: new Date(), text: "改打 0912-000-000" })).toBe("ALREADY_OPEN");
  const lead = (await prisma.digitalButlerLead.findFirst())!;
  // The first request's late completion step runs again with its older message.
  await recordHumanSupportHandoff({ ...base, messageId: "m-1", occurredAt: new Date(Date.now() - 60_000), text: "請店長打給我" }, lead.conversationId);
  const after = (await prisma.digitalButlerLead.findUnique({ where: { id: lead.id } }))!;
  expect(decryptDigitalButlerValue({ ciphertext: Buffer.from(after.lastMessageCiphertext!), iv: Buffer.from(after.lastMessageIv!), authTag: Buffer.from(after.lastMessageAuthTag!), keyVersion: encryptDigitalButlerValue("x").keyVersion })).toBe("改打 0912-000-000");
});


it.skipIf(!enabled)("without the Digital Butler entitlement: no case, no pause, and the customer is told it cannot be handed over online (Codex P2)", async () => {
  for (const entitlement of [null, { expiresAt: new Date(Date.now() - 60_000) }]) { // never granted, or expired
    await seed();
    await liveSupportFlow(entitlement); // a published flow remains, but staff cannot open its cases
    const handover = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 10, output_tokens: 5 },
        output: [{ type: "function_call", name: "request_human_support", arguments: "{}", call_id: "c1" }] }))
      .mockResolvedValueOnce(message("目前無法線上轉接真人，請來電門市。", ["tool-human-support"]));
    expect(await handleStoreAiLineText({ storeId: STORE, lineUserId: "U-stranger", text: "我要找真人", replyToken: "rt", webhookEventId: `evt-${++event}`,
      sourceType: "user", env, transport: handover, reply: reply as never, notify: notify as never,
      channel: { channelAccountId: "dest-1", messageId: "m-1", occurredAt: new Date() } })).toBe("REPLIED");
    const output = JSON.parse(JSON.parse(String(handover.mock.calls[1][1]?.body)).input.find((i: { type?: string }) => i.type === "function_call_output").output);
    expect(output).toMatchObject({ handedOver: false });
    expect(await prisma.digitalButlerLead.count()).toBe(0);
    expect(await send("U-stranger", "那我想問價格", vi.fn<typeof fetch>(async () => message("好的。")))).toBe("REPLIED"); // not paused
  }
});

it.skipIf(!enabled)("an existing support case never keeps the AI paused after the entitlement lapses", async () => {
  await seed();
  await liveSupportFlow();
  const { openHumanSupportFromStoreAi } = await import("@/server/services/human-support-handoff");
  expect(await openHumanSupportFromStoreAi({ storeId: STORE, provider: "LINE", channelAccountId: "dest-1", senderId: "U-stranger",
    messageId: "m-1", occurredAt: new Date(), text: "請店長打給我" })).toBe("OPENED");
  expect(await send("U-stranger", "還在嗎", vi.fn<typeof fetch>())).toBe("HUMAN_HANDOFF"); // entitled: paused while staff handle it
  await prisma.storeFeatureEntitlement.updateMany({ where: { storeId: STORE, featureKey: "digital_butler" }, data: { expiresAt: new Date(Date.now() - 60_000) } });
  const resumed = vi.fn<typeof fetch>(async () => message("請說。"));
  expect(await send("U-stranger", "還在嗎", resumed)).toBe("REPLIED"); // lapsed: the open case no longer holds the AI
  expect(resumed).toHaveBeenCalled();
});

// Production case (12/01 08:56): the model claimed a handover without calling the tool.
it.skipIf(!enabled)("「店長在嗎」: an unbacked handover claim is retried and the real handover happens", async () => {
  await seed();
  await liveSupportFlow();
  const transport = vi.fn<typeof fetch>()
    // Attempt 1: claims the handover and cites the tool, but never called it.
    .mockResolvedValueOnce(message("好的，已幫您轉給店長，請稍候。", ["tool-human-support"]))
    // Attempt 2 (repair): calls the tool, then answers from its result.
    .mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 10, output_tokens: 5 },
      output: [{ type: "function_call", name: "request_human_support", arguments: "{}", call_id: "c1" }] }))
    .mockResolvedValueOnce(message("好的，已幫您轉給店長，店長會盡快聯繫您。", ["tool-human-support"]));
  expect(await handleStoreAiLineText({ storeId: STORE, lineUserId: "U-linked", text: "店長在嗎", replyToken: "rt", webhookEventId: `evt-${++event}`,
    sourceType: "user", env, transport, reply: reply as never, notify: notify as never,
    channel: { channelAccountId: "dest-1", messageId: "m-1", occurredAt: new Date() } })).toBe("REPLIED");
  expect(replies.at(-1)!.text).toBe("好的，已幫您轉給店長，店長會盡快聯繫您。");
  expect(await prisma.digitalButlerLead.count({ where: { status: "NEW" } })).toBe(1);
});

// Production case (12/01 09:01): the late notice was sent, but the answer failed validation twice.
it.skipIf(!enabled)("a successful late notice is never answered with \"cannot hand over\"", async () => {
  await seed();
  const today = toLocalDateStr();
  await prisma.booking.create({ data: { id: "bk-today", customerId: "cust-a", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(today),
    slotTime: "23:00", people: 2, revenueStaffId: "staff-1", customerPlanWalletId: "wallet-a" } });
  const row = await prisma.storeAiButlerSetting.findUnique({ where: { storeId: STORE } });
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { capabilities: { ...(row!.capabilities as object), late_arrival: true } } });
  const invalid = () => message("晚到要加收 NT$999。", ["tool-store-request"]); // an unapproved price: fails validation
  const transport = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 10, output_tokens: 5 },
      output: [{ type: "function_call", name: "report_late_arrival", arguments: JSON.stringify({ bookingId: "bk-today", minutesLate: 10 }), call_id: "c1" }] }))
    .mockResolvedValueOnce(invalid()).mockResolvedValueOnce(invalid());
  expect(await send("U-linked", "店長，今天會晚到10分鐘", transport)).toBe("REPLIED");
  expect(notices).toMatchObject([{ eventKey: "ai-late:bk-today:10", needsManager: true }]);
  // Partial result (B): the notice the tool really sent, in its own words, instead of a generic line.
  expect(replies.at(-1)!.text).toContain("已通知門市您會晚到，原預約 23:00 維持不變");
  expect(replies.at(-1)!.text).not.toContain("無法代為轉接");
  expect(replies.at(-1)!.text).not.toContain("NT$999");
  expect(await prisma.booking.findUnique({ where: { id: "bk-today" } })).toMatchObject({ people: 2, bookingStatus: "PENDING" });
});

it.skipIf(!enabled)("knowledge reuses the store's own published flow introductions, never a draft's", async () => {
  const { buildStoreAiKnowledge } = await import("@/server/services/store-ai-knowledge");
  await seed();
  await liveSupportFlow();
  await prisma.digitalButlerStep.create({ data: { storeId: STORE, flowVersionId: "flow-v1", stepKey: "intro", position: 0, type: "TEXT", config: { text: "蒸足會以溫熱蒸氣包覆雙腳。" } } });
  await prisma.storeDigitalButlerFlow.create({ data: { id: "flow-draft", storeId: STORE, name: "草稿", status: "DRAFT", enabled: false } });
  await prisma.digitalButlerFlowVersion.create({ data: { id: "draft-v1", storeId: STORE, flowId: "flow-draft", version: 1, definition: {} } });
  await prisma.storeDigitalButlerFlow.update({ where: { id: "flow-draft" }, data: { currentPublishedVersionId: "draft-v1" } });
  await prisma.digitalButlerStep.create({ data: { storeId: STORE, flowVersionId: "draft-v1", stepKey: "intro", position: 0, type: "TEXT", config: { text: "草稿內容不應出現" } } });
  const intro = (await buildStoreAiKnowledge(STORE, defaultAiButlerSettings())).sources.find((s) => s.id === "store-intro")!.text;
  expect(intro).toContain("溫熱蒸氣包覆雙腳");
  expect(intro).not.toContain("草稿內容");
});

// Capacity regression (2026-12-01 19:48 production: a member's slot lookup ended in REQUEST_BUDGET_EXHAUSTED).
// Mocked model usage follows the real request size (~4 bytes per input token, measured with gpt-6-luna), so the
// per-turn 48,000-token limit is exercised as in production.
const sized = (output: object[]) => async (_url: unknown, init?: RequestInit) => Response.json({ status: "completed",
  usage: { input_tokens: Math.ceil(Buffer.byteLength(String(init?.body ?? "")) / 4), output_tokens: 40 }, output });
const delegatedRelay = { basis: "delegated", consentQuote: null };
const call = (name: string, args: object, id: string) => sized([{ type: "function_call", name, arguments: JSON.stringify(args), call_id: id }]);
const final = (answer: string, sourceIds: string[]) => sized([{ type: "message", content: [{ type: "output_text",
  text: JSON.stringify({ action: "answer", answer, sourceIds, simulatedAction: "none" }) }] }]);
const turnLog = async () => {
  const log = await prisma.storeAiTrialLog.findFirst({ where: { channel: "LINE" }, orderBy: { createdAt: "desc" } });
  return { outcome: log!.outcome, ...(log!.diagnostics as { requests?: number; maxInputBytes?: number; failures?: unknown[]; tools?: unknown[]; degraded?: string[]; menuTap?: boolean }) };
};

// HC1 real-model case (2026-12-04): 「我剛剛已經在跟店長講了，你先不用回我」. Every model chose to stay silent and the
// system forced a fallback-like 「好的，我先不打擾」. Waiting is now a normal, validated result.
it.skipIf(!enabled)("a wait sends nothing, records nothing, notifies nobody and is not an unanswered turn; the next question is answered", async () => {
  await seed();
  const wait = sized([{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ action: "wait", answer: "", sourceIds: [], simulatedAction: "none" }) }] }]);
  const quiet = vi.fn<typeof fetch>().mockImplementationOnce(wait);
  expect(await send("U-linked", "我剛剛已經在跟店長講了，你先不用回我", quiet)).toBe("WAITED");
  expect(quiet).toHaveBeenCalledTimes(1); // no repair, no fallback request
  expect(reply).not.toHaveBeenCalled();
  expect(notify).not.toHaveBeenCalled();
  expect(await prisma.storeCustomerRequest.count({ where: { storeId: STORE } })).toBe(0);
  expect(await prisma.booking.count({ where: { storeId: STORE } })).toBe(0);
  const log = await turnLog();
  expect(log).toMatchObject({ outcome: "WAIT", route: "wait", failures: [] });
  expect(log).not.toHaveProperty("delivered");
  // Only the customer's message is remembered: the next turn knows nothing was sent.
  const state = (await prisma.storeAiConversation.findFirst())!.state as { recent: { speaker: string; text: string }[] };
  expect(state.recent).toEqual([{ speaker: "user", text: "我剛剛已經在跟店長講了，你先不用回我" }]);
  // The customer's next question is a normal turn, with the earlier message as context.
  const next = vi.fn<typeof fetch>().mockImplementationOnce(final("週日公休，週一到週六都有營業喔。", ["store"]));
  expect(await send("U-linked", "對了，你們週日有開嗎？", next)).toBe("REPLIED");
  expect(replies.at(-1)!.text).toBe("週日公休，週一到週六都有營業喔。");
  expect(aiRequestText(JSON.parse(String(next.mock.calls[0][1]?.body)))).toContain("你先不用回我");
  // The daily report does not list a customer whose last turn was a wait as unanswered.
  const { buildStoreManagerReport } = await import("@/server/services/store-manager-report");
  const tomorrow = new Date(Date.now() + 86_400_000);
  await prisma.storeAiTrialLog.updateMany({ where: { storeId: STORE }, data: { createdAt: new Date(Date.now() - 60_000) } });
  await prisma.storeAiTrialLog.deleteMany({ where: { storeId: STORE, outcome: "ANSWER" } });
  expect((await buildStoreManagerReport(STORE, tomorrow)).ai?.unresolved).toMatchObject({ count: 0 });
});

// Codex P2 (22:00 report): an AI conversation that fails after one night's report is listed in the next night's report.
it.skipIf(!enabled)("an AI conversation unresolved after 22:00 is in the next night's report, not lost at midnight", async () => {
  const { buildStoreManagerReport } = await import("@/server/services/store-manager-report");
  const { parseTaipeiDateTime, addTaiwanDuration } = await import("@/lib/date-utils");
  await seed();
  const day = toLocalDateStr(), next = addTaiwanDuration(day, 1, "DAY");
  const failed = (requester: string, at: Date) => prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "x", channel: "LINE",
    outcome: "ERROR", diagnostics: { requester }, createdAt: at } });
  await failed("late", parseTaipeiDateTime(day, "23:00")!);
  await failed("old", parseTaipeiDateTime(day, "21:00")!); // before that night's report: it was listed then
  const report = await buildStoreManagerReport(STORE, parseTaipeiDateTime(next, "22:00")!);
  expect(report.ai?.unresolved?.count).toBe(1);
});

it.skipIf(!enabled)("a wait after this turn's tool did something is refused: the customer is told what happened", async () => {
  await seed();
  const wait = sized([{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ action: "wait", answer: "", sourceIds: [], simulatedAction: "none" }) }] }]);
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("relay_customer_request", { authorization: delegatedRelay, category: "OTHER", summary: "顧客想把生日禮換成精油", preferredDate: null, people: null, updatesRequestId: null }, "c1"))
    .mockImplementationOnce(wait)
    .mockImplementationOnce(final("已把您想把生日禮換成精油的需求轉給門市，門市確認後會再與您聯繫。", ["tool-customer-request"]));
  expect(await send("U-guest", "生日禮可以換成精油嗎？不用急著回我", transport)).toBe("REPLIED");
  expect(replies.at(-1)!.text).toContain("已把您想把生日禮換成精油的需求轉給門市");
  expect(await turnLog()).toMatchObject({ outcome: "ANSWER", route: "repaired", failures: [expect.objectContaining({ code: "WAIT_AFTER_ACTION" })] });
  expect(await prisma.storeCustomerRequest.count({ where: { storeId: STORE } })).toBe(1);
});

// Safety/permission boundary: a rejected relay cannot persist a health detail or notify the store.
it.skipIf(!enabled)("rejects absent relay authorization and unconsented health information without creating staff work", async () => {
  await seed();
  for (const authorization of [undefined, { basis: "not_authorized", consentQuote: null },
    { basis: "health_consent", consentQuote: "突然單側無力" }]) {
    const transport = scriptedToolTurns([["relay_customer_request", {
      category: "SPECIAL_REQUEST", summary: "突然單側無力", updatesRequestId: null, totalCount: null,
      operations: [], authorization,
    }]], message("請立即撥打119求助。", ["store"]));
    expect(await send("U-guest", "我突然單側無力，可以蒸足嗎？", transport)).toBe("REPLIED");
    expect(scriptedToolOutputs(transport)[0]).toMatchObject({ requestRecorded: false, error: "RELAY_NOT_AUTHORIZED" });
    expect(replies.at(-1)!.text).toContain("119");
  }
  expect(await prisma.storeCustomerRequest.count({ where: { storeId: STORE } })).toBe(0);
  expect(notices.filter((n) => n.eventKey.startsWith("customer-request:"))).toEqual([]);
});

it.skipIf(!enabled)("the store's own LINE guidance (Digital Butler keywords) reaches the AI unchanged; the menu itself is never modified", async () => {
  const { clearLineGuidanceCache } = await import("@/server/services/store-ai-line-guidance");
  clearLineGuidanceCache();
  await seed();
  await prisma.storeDigitalButlerFlow.create({ data: { id: "flow-g", storeId: STORE, name: "先了解、再預約", status: "PUBLISHED", enabled: true } });
  await prisma.digitalButlerFlowVersion.create({ data: { id: "flow-g-v1", storeId: STORE, flowId: "flow-g", version: 1,
    definition: { trigger: { keywords: ["我想了解蒸足"] }, steps: [] }, publishedAt: new Date() } });
  await prisma.storeDigitalButlerFlow.update({ where: { id: "flow-g" }, data: { currentPublishedVersionId: "flow-g-v1" } });
  // A disabled Digital Butler is never offered as guidance: its flows cannot run (Codex P2).
  await prisma.store.update({ where: { id: STORE }, data: { digitalButlerEnabled: false } });
  const off = vi.fn<typeof fetch>().mockImplementationOnce(final("您好，想了解什麼呢？", ["store"]));
  expect(await send("U-guest", "我不知道要從哪裡開始", off)).toBe("REPLIED");
  expect(aiRequestText(JSON.parse(String(off.mock.calls[0][1]?.body)))).not.toContain("line-guidance");
  clearLineGuidanceCache();
  await prisma.store.update({ where: { id: STORE }, data: { digitalButlerEnabled: true } });
  await prisma.storeFeatureEntitlement.deleteMany({ where: { storeId: STORE, featureKey: "digital_butler" } });
  await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "digital_butler", status: "ENABLED" } });
  const transport = vi.fn<typeof fetch>().mockImplementationOnce(final("可以點選單或輸入「我想了解蒸足」查看介紹。", ["line-guidance"]));
  expect(await send("U-guest2", "我不知道要從哪裡開始", transport)).toBe("REPLIED");
  const content = aiRequestText(JSON.parse(String(transport.mock.calls[0][1]?.body)));
  expect(content).toContain("line-guidance");
  expect(content).toContain("LINE 自動回覆關鍵字「先了解、再預約」：送出「我想了解蒸足」");
  expect(await prisma.storeDigitalButlerFlow.findUnique({ where: { id: "flow-g" } })).toMatchObject({ enabled: true, status: "PUBLISHED" });
  clearLineGuidanceCache();
});

// 2026-12-04 正式站（暖暖蒸足 11:24）：the text of the store's rich-menu text button was relayed to the store as a
// customer request with a manager notice, after LINE's own auto-reply had answered it. A tap is the store's own
// content: no request or notice, deterministically; the AI still answers (LINE cannot tell whether an auto-reply is
// set for that button). The customer's own words afterwards keep every tool; a failed menu read keeps normal service.
it.skipIf(!enabled)("a rich-menu text button's exact text is never relayed to the store; the customer's own words still are", async () => {
  const { clearLineGuidanceCache } = await import("@/server/services/store-ai-line-guidance");
  clearLineGuidanceCache();
  await seed();
  const menu = (button: string) => vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ richMenuId: "richmenu-abc" }))
    .mockResolvedValueOnce(Response.json({ areas: [{ action: { type: "message", label: button, text: button } },
      { action: { type: "uri", label: "線上預約", uri: "https://example.invalid/book" } }] }));
  const offered = (t: ReturnType<typeof vi.fn>) => (JSON.parse(String(t.mock.calls[0][1]?.body)).tools ?? []).map((x: { name: string }) => x.name);
  const requests = () => prisma.storeCustomerRequest.count({ where: { storeId: STORE } });
  // The model even tries to relay the tap: the tool is not offered for it, so nothing is recorded or sent.
  const tap = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("relay_customer_request", { authorization: delegatedRelay, category: "OTHER", summary: "顧客詢問「案例分享」", preferredDate: null, people: null, updatesRequestId: null }, "c1"))
    .mockImplementationOnce(final("這是門市分享的案例，想進一步了解哪個部分呢？", ["line-guidance"]));
  expect(await send("U-guest", "案例分享", tap, undefined, undefined, { lineFetch: menu("案例分享") })).toBe("REPLIED");
  expect(offered(tap)).not.toContain("relay_customer_request");
  expect(await requests()).toBe(0);
  expect(notices.filter((n) => n.eventKey.startsWith("customer-request:"))).toEqual([]);
  expect(replies.at(-1)!.text).toBe("這是門市分享的案例，想進一步了解哪個部分呢？");
  expect(await turnLog()).toMatchObject({ outcome: "ANSWER", menuTap: true });
  // The customer's own question afterwards (same cached menu) is a normal turn with the relay tool.
  const own = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("relay_customer_request", { authorization: delegatedRelay, category: "OTHER", summary: "想參加下週的案例分享會", preferredDate: null, people: null, updatesRequestId: null }, "c1"))
    .mockImplementationOnce(final("已把您的需求轉給門市，門市確認後會再與您聯繫。", ["tool-customer-request"]));
  expect(await send("U-guest", "我想參加下週的案例分享會", own)).toBe("REPLIED");
  expect(offered(own)).toContain("relay_customer_request");
  expect(await requests()).toBe(1);
  expect((await turnLog()).menuTap).toBeUndefined();
  // A changed menu applies by itself; a failed menu read keeps normal AI service.
  clearLineGuidanceCache();
  const changed = vi.fn<typeof fetch>().mockImplementationOnce(final("您好，想了解什麼呢？", ["store"]));
  expect(await send("U-guest2", "案例分享", changed, undefined, undefined, { lineFetch: menu("蒸足見證") })).toBe("REPLIED");
  expect(offered(changed)).toContain("relay_customer_request");
  clearLineGuidanceCache();
  const down = vi.fn<typeof fetch>().mockImplementationOnce(final("您好，想了解什麼呢？", ["store"]));
  expect(await send("U-guest3", "案例分享", down, undefined, undefined, { lineFetch: vi.fn<typeof fetch>().mockRejectedValue(new Error("timeout")) })).toBe("REPLIED");
  expect(offered(down)).toContain("relay_customer_request");
  clearLineGuidanceCache();
});

it.skipIf(!enabled)("capacity: a member's production-shaped turn with three tool round trips answers (the 19:48 failure)", async () => {
  const { aiModelProfile, requestInputBytesCeiling } = await import("@/server/services/ai-model-profiles");
  const BRAND_AI_MAX_INPUT_BYTES = requestInputBytesCeiling(aiModelProfile("gpt-6-luna"));
  await seed();
  await lateBooking("bk-cap");
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_bookings", {}, "c1"))
    .mockImplementationOnce(call("get_available_slots", { date: toLocalDateStr() }, "c2"))
    .mockImplementationOnce(call("get_my_entitlements", {}, "c3"))
    .mockImplementationOnce(final("您今天有一筆預約，剩餘 5 堂。", ["tool-my-bookings"]));
  expect(await send("U-linked", "今天營業到幾點？我今天的預約和剩幾堂？", transport)).toBe("REPLIED");
  const t = await turnLog();
  expect(t).toMatchObject({ outcome: "ANSWER", requests: 4, failures: [] });
  expect(t.maxInputBytes! + 12_000).toBeLessThanOrEqual(BRAND_AI_MAX_INPUT_BYTES);
});

it.skipIf(!enabled)("a seats follow-up on LINE reads again because the saved reply records its read, not because of a date format", async () => {
  await seed();
  const { addTaiwanDuration } = await import("@/lib/date-utils");
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  const date = addTaiwanDuration(toLocalDateStr(), 1, "DAY");
  const turns = () => vi.fn<typeof fetch>().mockImplementationOnce(call("get_available_slots", { date }, "s1"))
    .mockImplementationOnce(final("已為您查詢目前名額。", ["tool-availability"]));
  const choice = (t: ReturnType<typeof turns>) => JSON.parse(String(t.mock.calls[0][1]?.body)).tool_choice;
  const forced = { type: "function", name: "get_available_slots" };
  const first = turns(), second = turns();
  expect(await send("U-linked", "明天晚上7點可以嗎", first)).toBe("REPLIED");
  expect(choice(first)).not.toEqual(forced);
  const saved = await prisma.storeAiConversation.findUniqueOrThrow({ where: { scopeKey: storeAiScopeKey(STORE, "U-linked") } });
  expect((saved.state as { recent: unknown[] }).recent.at(-1)).toMatchObject({ speaker: "assistant", checkedSlots: true });
  expect(await send("U-linked", "那還有空位嗎？", second)).toBe("REPLIED");
  expect(choice(second)).toEqual(forced);
});

// Every knowledge source at its code-level cap, all nine store operations on, a full conversation context and five open customer requests:
// two tool round trips still answer with at least 11,000 bytes to spare; growth of the fixed part of a member
// turn (instructions, knowledge, tool definitions) beyond that fails CI instead of failing customers.
it.skipIf(!enabled)("capacity: a verified member's worst-case turn (all knowledge at its cap) fits the budgets", async () => {
  const { aiModelProfile, requestInputBytesCeiling } = await import("@/server/services/ai-model-profiles");
  const BRAND_AI_MAX_INPUT_BYTES = requestInputBytesCeiling(aiModelProfile("gpt-6-luna"));
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  const { relayCustomerRequest } = await import("@/server/services/store-customer-requests");
  const { randomUUID } = await import("node:crypto");
  await seed();
  // Every work permission on (the largest tool set a store can configure, e.g. 暖暖蒸足 in production).
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { capabilities: aiButlerCapabilitiesColumn({
    ...defaultAiButlerSettings(), capabilities: Object.fromEntries(AI_BUTLER_CAPABILITIES.map((c) => [c.key, true])) as AiButlerSettings["capabilities"] }) } });
  await liveSupportFlow();
  await lateBooking("bk-cap");
  // Store introduction at its 4,000-character cap, 30 public plans.
  await prisma.digitalButlerStep.create({ data: { storeId: STORE, flowVersionId: "flow-v1", stepKey: "intro", position: 1, type: "TEXT",
    config: { text: "蒸足以溫熱蒸氣包覆雙腳，放鬆並促進循環。".repeat(220) } } });
  for (let i = 1; i <= 29; i++) await prisma.servicePlan.create({ data: { storeId: STORE, name: `方案${i}：舒緩放鬆療程組合`, category: "PACKAGE",
    price: 1000 + i * 100, sessionCount: i, isActive: true, publicVisible: true } });
  // Announcements at their 3,000-character cap.
  const today = toLocalDateStr();
  const items = [];
  for (let n = 0; n < 5; n++) {
    const id = randomUUID();
    await prisma.imageAnnouncementAsset.create({ data: { id, storeId: STORE, content: Buffer.from("x"), mimeType: "image/png" } });
    await prisma.imageAnnouncementInsight.create({ data: { assetId: id, storeId: STORE, status: "READY", recognizedAt: new Date(), content: { hasEvent: true, otherText: "",
      events: Array.from({ length: 6 }, (_, k) => ({ title: `第${n}-${k}場週年慶健康講座與手作活動`, dates: [`${Number(today.slice(0, 4)) + 1}-01-0${k + 1}`], yearPrinted: true,
        timeText: "14:00–15:30", location: "竹北市科大一路80號門市二樓", signup: "請私訊店長報名，名額有限，額滿為止", priceText: "買10堂送2堂，每人限購2張",
        notes: "活動包含健康新知、展店計劃介紹與週年慶小禮物" })) } } });
    items.push({ id, startsOn: "", endsOn: "", enabled: true, displayMode: "original" });
  }
  await prisma.imageAnnouncementSet.create({ data: { storeId: STORE, items } });
  // Five open customer requests (200-character summaries).
  for (let n = 0; n < 5; n++) await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-linked"),
    member: { customerId: "cust-a", userId: "cust-u", name: "王小明" }, category: "SPECIAL_REQUEST", summary: `需求${n}：${"希望門市協助安排無香精精油與較安靜的座位".repeat(9)}`.slice(0, 200), notify: notify as never });
  // D long-term memory at its cap: every key with a 60-character value (the turn carries at most 500 bytes).
  const memoryAt = new Date();
  await prisma.storeAiCustomerMemory.createMany({ data: ["preferred_name", "communication"].map((key) => ({
    storeId: STORE, customerId: "cust-a", key, value: "平日晚上七點後與家人一起前來".repeat(5).slice(0, 20),
    sourceTurnAt: memoryAt, lastUsedAt: memoryAt, expiresAt: new Date(Date.now() + 86_400_000) })) });
  // M2 habits at their longest: 20 past visits (the most read), two repeated slots and party sizes.
  const { addTaiwanDuration } = await import("@/lib/date-utils");
  for (let n = 0; n < 20; n++) await prisma.booking.create({ data: { id: `bk-past-${n}`, customerId: "cust-a", storeId: STORE,
    bookingDate: parseTaiwanDateToDbDate(addTaiwanDuration(today, -(n + 1) * 7, "DAY")), slotTime: n % 2 ? "10:00" : "14:30", people: n % 2 ? 1 : 2,
    bookingStatus: "COMPLETED", revenueStaffId: "staff-1", customerPlanWalletId: "wallet-a" } });
  // A full conversation context: three earlier exchanges of 500 characters each way.
  for (let n = 0; n < 3; n++) await send("U-linked", `第${n}題：${"想了解蒸足的流程與注意事項".repeat(40)}`.slice(0, 500), vi.fn<typeof fetch>(final("好的，".repeat(250).slice(0, 500), ["store"])));
  // Long knowledge beyond the resident budget is read on demand (AI Core Framework §4): the worst case reads
  // every deferred topic as well as two live lookups in the same turn.
  const deferred = ["announcements", "store-intro"];
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_store_knowledge", { topics: deferred }, "c0"))
    .mockImplementationOnce(call("get_my_bookings", {}, "c1"))
    .mockImplementationOnce(call("get_available_slots", { date: today }, "c2"))
    .mockImplementationOnce(final("您今天有一筆預約，今天還有空位。", ["tool-my-bookings"]));
  expect(await send("U-linked", "我今天的預約和今天還有哪些空位？", transport)).toBe("REPLIED");
  const first = JSON.parse(String(transport.mock.calls[0][1]?.body));
  const knowledgeTool = first.tools.find((tool: { name: string }) => tool.name === "get_store_knowledge");
  expect(knowledgeTool.parameters.properties.topics.items.enum.sort()).toEqual(deferred);
  expect(aiRequestText(first)).toContain("knowledge-index");
  expect(aiRequestText(first)).toContain("customer-memory");
  expect(aiRequestText(first)).toMatch(/本店預約紀錄（過去事實）：近 180 天到店 20\+ 次.*常見時段：週. 10:00 ×10、週. 14:30 ×10；人數：1 位 ×10、2 位 ×10/);
  expect(aiRequestText(first)).not.toContain("蒸足以溫熱蒸氣包覆雙腳，放鬆並促進循環。".repeat(3)); // only a 40-character hint stays
  const t = await turnLog();
  expect(t).toMatchObject({ outcome: "ANSWER", requests: 4, failures: [] });
  expect(t.tools).toEqual([{ name: "get_store_knowledge", ok: true }, { name: "get_my_bookings", ok: true }, { name: "get_available_slots", ok: true }]);
  // With the 96,000-token turn budget (AI Native Framework A) this turn no longer needs to shorten tool results;
  // the degradation path itself is covered in brand-ai-v2.test.ts (per-request ceiling).
  expect(t.degraded).toBeUndefined();
  // The old 22,000-byte cap could not even send this turn's first request.
  expect(t.maxInputBytes).toBeGreaterThan(22_000);
  // Measured 2026-12-07 (AI Native M3): the full 6 queries + 2 operations with this data (two 8-item compound relays)
  // grows the largest request by about 4.0 KB; 11,000 keeps more than twice that. The relay tool's operations schema
  // took 1.0 KB of the earlier 12,000 (product decision on #1712: smallest reserve change, no ceiling change).
  expect(t.maxInputBytes! + 11_000).toBeLessThanOrEqual(BRAND_AI_MAX_INPUT_BYTES);
  // A full-length quoted message is turn-specific dialogue, not approved store knowledge.
  const { rememberStoreAiLineQuote } = await import("@/server/services/store-ai-line-quotes");
  const quoteText = "門市確認的活動登記內容。".repeat(500).slice(0, 5000);
  await rememberStoreAiLineQuote({ storeId: STORE, customer: "U-linked", messageId: "644201183141429899", speaker: "staff", text: quoteText });
  // Worst-case pending history: six held + six unanswered references, each with a 200-character excerpt. The full
  // originals remain encrypted and do not multiply the model input by 12 * 5,000 characters.
  const pending = [];
  for (let n = 0; n < 6; n++) {
    const id = `64420118314142988${n}`;
    await rememberStoreAiLineQuote({ storeId: STORE, customer: "U-linked", messageId: id, speaker: "user", text: quoteText });
    pending.push({ text: "想了解這個的內容".repeat(30).slice(0, 200), at: Date.now(), quotedMessageId: id });
  }
  const stateRow = await prisma.storeAiConversation.findUniqueOrThrow({ where: { scopeKey: storeAiScopeKey(STORE, "U-linked") } });
  await prisma.storeAiConversation.update({ where: { scopeKey: stateRow.scopeKey }, data: { state: { ...stateRow.state as object, unanswered: pending, held: pending } } });
  // Fixed replies keep bounded resident excerpts; the fifteen full originals are available on demand.
  const { rememberDeliveredReply } = await import("@/server/services/digital-butler-reply-context");
  for (let batch = 0; batch < 3; batch++) await rememberDeliveredReply({ storeId: STORE, customer: "U-linked",
    intents: Array.from({ length: 5 }, () => ({ type: "text" as const, contentSource: "fixed-reply" as const, text: "已送出的門市公開服務說明。".repeat(500).slice(0, 5000) })),
    sentMessageIds: Array.from({ length: 5 }, (_, item) => `7442011831414298${batch}${item}`) });
  // The newest main also contributes up to three recent automatic notices: budget both sources together.
  await prisma.messageLog.createMany({ data: Array.from({ length: 3 }, (_, n) => ({
    id: `plan-expiry-capacity-${n}`, storeId: STORE, customerId: "cust-a", channel: "LINE", status: "SENT",
    sentAt: new Date(Date.now() - (n + 1) * 60_000), renderedBody: "已送出的門市方案到期提醒與使用說明。".repeat(10),
  })) });
  const quotedModel = vi.fn<typeof fetch>(final("收到，我請門市協助確認這次活動登記。", ["conversation-context"]));
  expect(await handleStoreAiLineText({ storeId: STORE, lineUserId: "U-linked", text: "這次無法過去了", replyToken: "rt",
    webhookEventId: `evt-${++event}`, sourceType: "user", env, transport: quotedModel, reply: reply as never, notify: notify as never,
    channel: { channelAccountId: "dest", messageId: "644201183141429900", occurredAt: new Date(), quotedMessageId: "644201183141429899" } })).toBe("REPLIED");
  expect(aiRequestText(quotedModel.mock.calls[0][1]?.body)).toContain(quoteText);
  expect(aiRequestText(quotedModel.mock.calls[0][1]?.body)).toContain("引用節錄〔顧客〕");
  expect(aiRequestText(quotedModel.mock.calls[0][1]?.body)).toContain("store-delivered-replies");
  expect(aiRequestText(quotedModel.mock.calls[0][1]?.body)).toContain("customer-care-notices");
  expect(await turnLog()).toMatchObject({ outcome: "ANSWER", requests: 1, failures: [] });
  expect((await turnLog()).maxInputBytes).toBeLessThanOrEqual(BRAND_AI_MAX_INPUT_BYTES);
}, 20_000);

// AI Native Framework A: the approved worst case of one turn, six queries and two operations, answers within the
// per-turn budget (96,000 tokens) and the per-request ceiling, with a full conversation context.
it.skipIf(!enabled)("capacity: a member's turn with 6 queries and 2 operations (the HQ tool budget) answers", async () => {
  const { aiModelProfile, requestInputBytesCeiling } = await import("@/server/services/ai-model-profiles");
  const profile = aiModelProfile("gpt-6-luna");
  await seed();
  await lateBooking("bk-cap6");
  for (let n = 0; n < 3; n++) await send("U-linked", `第${n}題：${"想了解蒸足的流程與注意事項".repeat(40)}`.slice(0, 500), vi.fn<typeof fetch>(final("好的，".repeat(250).slice(0, 500), ["store"])));
  const day = (d: number) => { const t = new Date(Date.now() + (8 * 24 + d * 24) * 3_600_000); return t.toISOString().slice(0, 10); };
  const relay = (summary: string) => ({ authorization: delegatedRelay, category: "SPECIAL_REQUEST", summary, preferredDate: null, people: null, updatesRequestId: null });
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_bookings", {}, "q1"))
    .mockImplementationOnce(call("get_my_entitlements", {}, "q2"))
    .mockImplementationOnce(call("get_available_slots", { date: day(0) }, "q3"))
    .mockImplementationOnce(call("get_available_slots", { date: day(1) }, "q4"))
    .mockImplementationOnce(call("get_available_slots", { date: day(2) }, "q5"))
    .mockImplementationOnce(call("get_available_slots", { date: day(3) }, "q6"))
    .mockImplementationOnce(call("relay_customer_request", relay("希望安排靠窗座位"), "o1"))
    .mockImplementationOnce(call("relay_customer_request", relay("想報名週年慶活動"), "o2"))
    .mockImplementationOnce(final("已查好您的預約、剩餘堂數與這幾天的空位，兩項需求也已轉給門市確認。", ["tool-my-bookings", "tool-customer-request"]));
  expect(await send("U-linked", "幫我看預約、剩幾堂、這四天空位，另外想坐靠窗也想報名週年慶", transport)).toBe("REPLIED");
  const t = await turnLog() as Awaited<ReturnType<typeof turnLog>> & { budget?: { usedInputTokens: number } };
  expect(t).toMatchObject({ outcome: "ANSWER", requests: 9, failures: [] });
  expect(t.tools).toHaveLength(8);
  expect((t.tools as { ok: boolean }[]).every((x) => x.ok)).toBe(true);
  expect(t.maxInputBytes!).toBeLessThanOrEqual(requestInputBytesCeiling(profile));
  // The old 48,000-token turn budget could not finish this turn; 96,000 leaves headroom.
  const used = transport.mock.calls.reduce((sum, c) => sum + Math.ceil(Buffer.byteLength(String(c[1]?.body ?? "")) / 4), 0);
  expect(used).toBeGreaterThan(48_000 - 30_000);
  expect(used).toBeLessThan(profile.turnInputTokens * 0.8);
  console.info(JSON.stringify({ capacity6plus2: { requests: t.requests, maxInputBytes: t.maxInputBytes, turnInputTokens: used } }));
});

it.skipIf(!enabled)("a reply that only promises a lookup is repaired into a real lookup (production 2026-12-01 21:18)", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(final("好的，我幫您查詢一下剩餘堂數～", []))
    .mockImplementationOnce(call("get_my_entitlements", {}, "c1"))
    .mockImplementationOnce(final("您目前剩 5 堂。", ["tool-my-entitlements"]));
  expect(await send("U-linked", "我還剩幾堂？", transport)).toBe("REPLIED");
  expect(replies.at(-1)!.text).toBe("您目前剩 5 堂。");
  // The repair request carried the error code and could still use the tools.
  const repair = JSON.parse(String(transport.mock.calls[1][1]?.body));
  expect(aiRequestInstructions(repair)).toContain("前次輸出未通過驗證");
  expect(JSON.stringify(repair)).toContain("LOOKUP_PROMISED_WITHOUT_TOOL");
  expect((repair.tools ?? []).map((t: { name: string }) => t.name)).toContain("get_my_entitlements");
  const t = await turnLog();
  expect(t).toMatchObject({ outcome: "ANSWER", failures: [expect.objectContaining({ code: "LOOKUP_PROMISED_WITHOUT_TOOL", attempt: 1 })] });
});

it.skipIf(!enabled)("records the request size breakdown and logs an unanswered turn without content", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>().mockImplementationOnce(final("今天營業到晚上 8 點。", ["store"]));
  await send("U-linked", "今天營業到幾點", transport);
  const log = await prisma.storeAiTrialLog.findFirst({ where: { channel: "LINE" }, orderBy: { createdAt: "desc" } });
  const budget = (log!.diagnostics as { budget?: Record<string, number>; maxInputBytes?: number }).budget!;
  expect(Object.keys(budget).sort()).toEqual(["data", "estimatedInputTokens", "instructions", "knowledge", "schema", "toolDefinitions", "toolResults", "usedInputTokens"]);
  const diag = log!.diagnostics as { maxInputBytes: number };
  expect(budget.instructions + budget.data + budget.schema + budget.toolDefinitions + budget.toolResults).toBe(diag.maxInputBytes);
  expect(JSON.stringify(log!.diagnostics)).not.toContain("營業");
  // A turn without a validated answer: a structured warning (codes and numbers only) reaches the deployment logs.
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await send("U-linked", "你好", vi.fn<typeof fetch>(final("請到 https://evil.invalid 付款。", ["store"])));
  const events = warn.mock.calls.map((c) => String(c[0])).filter((line) => line.startsWith("{")).map((line) => JSON.parse(line));
  warn.mockRestore();
  expect(events).toContainEqual(expect.objectContaining({ event: "store_ai_turn_not_answered", outcome: "ERROR", codes: ["UNAPPROVED_URL", "UNAPPROVED_URL"] }));
  expect(JSON.stringify(events)).not.toContain("evil");
});

it.skipIf(!enabled)("a guidance flow hands a message over only when the AI will really answer it (Codex P2)", async () => {
  const { storeAiLineWillAnswer, storeAiScopeKey } = await import("@/server/services/store-ai-line");
  const will = (text: string, lineUserId = "U-stranger", sourceType = "user") =>
    storeAiLineWillAnswer({ storeId: STORE, lineUserId, text, sourceType, webhookEventId: `evt-${++event}` }, env, prisma);
  await seed();
  expect(await will("今天開到幾點")).toBe(true);
  expect(await will("今".repeat(501))).toBe(false); // the AI ignores messages over 500 characters
  expect(await will("   ")).toBe(false);
  expect(await will("有人在嗎", "U-stranger", "group")).toBe(false);
  // This customer reached the hourly protection (HQ operating policy: 20 turns per hour), counted from usage rows.
  for (let i = 0; i < 20; i++) await prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "x", channel: "LINE", outcome: "ANSWER",
    model: "gpt-6-luna", inputTokens: 2000, outputTokens: 40, attempts: 1, diagnostics: { requester: storeAiScopeKey(STORE, "U-linked") } } });
  expect(await will("請問一下", "U-linked")).toBe(false);
  // A person is handling this customer.
  await liveSupportFlow();
  await handleStoreAiLineText({ storeId: STORE, lineUserId: "U-stranger", text: "請店長直接打給我", replyToken: "rt",
    webhookEventId: `evt-${++event}`, sourceType: "user", env, reply: reply as never, notify: notify as never, loading: loading as never,
    channel: { channelAccountId: "dest-1", messageId: "m-will", occurredAt: new Date() },
    transport: vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 10, output_tokens: 5 },
        output: [{ type: "function_call", name: "request_human_support", arguments: "{}", call_id: "c1" }] }))
      .mockResolvedValueOnce(message("已轉給門市，店長會盡快聯繫您。", ["tool-human-support"])) });
  expect(await prisma.digitalButlerLead.count({ where: { storeId: STORE, completionActionKey: "__human_support_handoff__" } })).toBe(1);
  expect(await will("還在嗎")).toBe(false);
  // The store switch is off.
  await seed({ enabled: false });
  expect(await will("今天開到幾點")).toBe(false);
});

// LINE native loading animation (AI Core interaction rule).
it.skipIf(!enabled)("loading animation: starts once the AI takes the message, before the model, and the reply follows it", async () => {
  await seed();
  const order: string[] = [];
  loading.mockImplementation(async () => { order.push("loading"); return { started: true as const }; });
  reply.mockImplementationOnce(async () => { order.push("reply"); return { success: true as const }; });
  const transport = vi.fn<typeof fetch>(async () => { order.push("model"); return message("您好"); });
  expect(await send("U-stranger", "你好", transport)).toBe("REPLIED");
  expect(loading).toHaveBeenCalledTimes(1);
  expect(loading).toHaveBeenCalledWith({ storeId: STORE }, "U-stranger");
  expect(order[0]).toBe("loading");
  expect(order.at(-1)).toBe("reply");
  expect(await prisma.storeAiTrialLog.findFirst()).toMatchObject({ diagnostics: expect.objectContaining({ loading: "STARTED" }) });
});

it.skipIf(!enabled)("loading animation: a LINE rejection, a throw or a slow call never stops or replaces the answer", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>(async () => message("您好"));
  loading.mockImplementationOnce(async () => ({ started: false, reason: "line_api_rejected", httpStatus: 400 }) as never);
  expect(await send("U-stranger", "你好", transport)).toBe("REPLIED");
  loading.mockImplementationOnce(async () => { throw Error("boom"); });
  expect(await send("U-stranger", "你好", transport)).toBe("REPLIED");
  expect(replies.map((r) => r.text)).toEqual(["您好", "您好"]);
  const logs = await prisma.storeAiTrialLog.findMany({ orderBy: { createdAt: "asc" }, select: { diagnostics: true } });
  expect(logs.map((l) => (l.diagnostics as { loading?: string }).loading)).toEqual(["line_api_rejected", "network_error"]);
});

it.skipIf(!enabled)("loading animation: not shown for AI off, group/room, a redelivered event, or a customer with a person", async () => {
  const transport = vi.fn<typeof fetch>(async () => message("您好"));
  await seed({ enabled: false });
  expect(await send("U-linked", "你好", transport)).toBe("NOT_SERVING");
  await seed();
  for (const type of ["group", "room"]) expect(await send("U-linked", "你好", transport, `evt-l-${type}`, type)).toBe("NOT_SERVING");
  expect(loading).not.toHaveBeenCalled();
  expect(await send("U-stranger", "你好", transport, "evt-l-dup")).toBe("REPLIED");
  expect(await send("U-stranger", "你好", transport, "evt-l-dup")).toBe("DUPLICATE");
  expect(loading).toHaveBeenCalledTimes(1);
  await supportCase("CONTACTING");
  expect(await send("U-linked", "請問一下", transport)).toBe("HUMAN_HANDOFF");
  expect(loading).toHaveBeenCalledTimes(1);
});

it.skipIf(!enabled)("AI Native A: a customer over the hourly protection still gets a reply, without a model call", async () => {
  const { storeAiScopeKey, STORE_AI_LIMIT_REPLIES } = await import("@/server/services/store-ai-line");
  await seed();
  const key = storeAiScopeKey(STORE, "U-stranger");
  const transport = vi.fn<typeof fetch>(async () => message("您好"));
  // Every answered turn is counted from its own usage row (requester = the store-scoped HMAC, never the LINE userId).
  expect(await send("U-stranger", "你好", transport)).toBe("REPLIED");
  const row = await prisma.storeAiTrialLog.findFirst({ where: { channel: "LINE" }, orderBy: { createdAt: "desc" } });
  expect(row!.diagnostics).toMatchObject({ requester: key });
  expect(JSON.stringify(row!.diagnostics)).not.toContain("U-stranger");
  // 20 turns in the last hour (the oldest 50 minutes ago): a native text reply, no claim, no model call, no animation.
  await prisma.storeAiTrialLog.deleteMany({});
  for (let i = 0; i < 20; i++) await prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "x", channel: "LINE", outcome: "ANSWER",
    model: "gpt-6-luna", inputTokens: 2000, outputTokens: 40, attempts: 1, diagnostics: { requester: key },
    createdAt: new Date(Date.now() - (i === 0 ? 50 : 5) * 60_000) } });
  transport.mockClear(); reply.mockClear(); loading.mockClear();
  expect(await send("U-stranger", "還在嗎", transport)).toBe("LIMITED");
  expect(transport).not.toHaveBeenCalled();
  expect(loading).not.toHaveBeenCalled();
  expect(reply).toHaveBeenCalledWith(STORE, "rt", [{ type: "text", text: STORE_AI_LIMIT_REPLIES.customer(10) }], { format: "native-text" });
  // The token limit applies the same way; turns older than an hour no longer count.
  await prisma.storeAiTrialLog.deleteMany({});
  await prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "x", channel: "LINE", outcome: "ANSWER", model: "gpt-6-luna",
    inputTokens: 300_000, outputTokens: 40, attempts: 3, diagnostics: { requester: key } } });
  expect(await send("U-stranger", "還在嗎", transport)).toBe("LIMITED");
  await prisma.storeAiTrialLog.updateMany({ data: { createdAt: new Date(Date.now() - 61 * 60_000) } });
  expect(await send("U-stranger", "還在嗎", transport)).toBe("REPLIED");
  // Another customer of the same store is unaffected.
  expect(await send("U-other", "你好", transport)).toBe("REPLIED");
});

it.skipIf(!enabled)("AI Native A: messages sent in quick succession cannot pass the hourly protection together (Codex P2)", async () => {
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  await seed();
  const key = storeAiScopeKey(STORE, "U-stranger");
  // 19 turns already used and 2 messages arrive at once: the claim is serialized under the store lock and counts the
  // other in-flight turn, so exactly one reaches the model.
  for (let i = 0; i < 19; i++) await prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "x", channel: "LINE", outcome: "ANSWER",
    model: "gpt-6-luna", inputTokens: 2000, outputTokens: 40, attempts: 1, diagnostics: { requester: key } } });
  const transport = vi.fn<typeof fetch>(async () => { await new Promise((r) => setTimeout(r, 300)); return message("您好"); });
  const outcomes = await Promise.all([send("U-stranger", "第一則", transport), send("U-stranger", "第二則", transport)]);
  expect(outcomes.sort()).toEqual(["LIMITED", "REPLIED"]);
  expect(transport).toHaveBeenCalledTimes(1);
});

it.skipIf(!enabled)("AI Native A: when the store's daily turns or cost are reached, the customer is told instead of silence", async () => {
  const { STORE_AI_LIMIT_REPLIES } = await import("@/server/services/store-ai-line");
  await seed();
  // Today's spend already at the US$1 HQ limit (gpt-6-luna: 10 million input tokens).
  await prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "x", channel: "TRIAL", outcome: "ANSWER", model: "gpt-6-luna",
    inputTokens: 10_000_000, outputTokens: 0 } });
  const transport = vi.fn<typeof fetch>(async () => message("您好"));
  reply.mockClear();
  expect(await send("U-stranger", "你好", transport)).toBe("LIMITED");
  expect(transport).not.toHaveBeenCalled();
  expect(reply).toHaveBeenCalledWith(STORE, "rt", [{ type: "text", text: STORE_AI_LIMIT_REPLIES.store }], { format: "native-text" });
});

it.skipIf(!enabled)("AI Native A: turns still in flight are reserved against the daily cost limit, across LINE and TRIAL (Codex P1)", async () => {
  await seed();
  // US$0.99 already spent today (gpt-6-luna: 9.9 million input tokens), finished.
  await prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "x", channel: "LINE", outcome: "ANSWER", model: "gpt-6-luna",
    inputTokens: 9_900_000, outputTokens: 0 } });
  const transport = vi.fn<typeof fetch>(async () => message("您好"));
  // A stale claim (crashed more than two minutes ago) is not reserved: this turn may start.
  await prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "x", channel: "TRIAL", createdAt: new Date(Date.now() - 3 * 60_000) } });
  expect(await send("U-stranger", "你好", transport)).toBe("REPLIED");
  // Another customer's turn is in flight on the trial channel: its worst case (~US$0.011) is reserved, so no new
  // turn starts even though finished spending alone is still below US$1.
  await prisma.storeAiTrialLog.deleteMany({ where: { storeId: STORE, channel: "LINE", outcome: { not: "PENDING" }, inputTokens: { lt: 9_000_000 } } });
  await prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "y", channel: "TRIAL" } });
  transport.mockClear();
  expect(await send("U-other", "你好", transport)).toBe("LIMITED");
  expect(transport).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("AI Native A: a failed turn with unknown usage counts at its worst case, never as free (Codex P2)", async () => {
  await seed();
  // US$0.99 spent, plus a finished turn that called the model but recorded no usage (a later request failed).
  await prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "x", channel: "LINE", outcome: "ANSWER", model: "gpt-6-luna",
    inputTokens: 9_900_000, outputTokens: 0, attempts: 1 } });
  await prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "x", channel: "LINE", outcome: "ERROR", model: "gpt-6-luna",
    inputTokens: null, outputTokens: null, attempts: 2 } });
  const transport = vi.fn<typeof fetch>(async () => message("您好"));
  expect(await send("U-stranger", "你好", transport)).toBe("LIMITED");
  expect(transport).not.toHaveBeenCalled();
  // A turn that never reached the model (attempts 0) costs nothing.
  await prisma.storeAiTrialLog.updateMany({ where: { storeId: STORE, outcome: "ERROR" }, data: { attempts: 0 } });
  expect(await send("U-stranger", "你好", transport)).toBe("REPLIED");
});


it.skipIf(!enabled)("prompt caching: cache reads and writes are kept per turn and priced as billed against the daily limit", async () => {
  const { storeAiPromptCacheKey } = await import("@/server/services/store-ai-trial");
  await seed();
  const cached = vi.fn<typeof fetch>(async () => Response.json({ status: "completed",
    usage: { input_tokens: 5000, output_tokens: 50, input_tokens_details: { cached_tokens: 4700, cache_write_tokens: 300,
      cache_write_tokens_details: { ttl_30m_tokens: 300, ttl_12h_tokens: 0 } } },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ action: "answer", answer: "您好", sourceIds: ["store"], simulatedAction: "none" }) }] }] }));
  expect(await send("U-stranger", "你好", cached)).toBe("REPLIED");
  const body = JSON.parse(String(cached.mock.calls[0][1]?.body));
  // One opaque key per store (no store id sent); another store never shares it.
  expect(body.prompt_cache_key).toBe(storeAiPromptCacheKey(STORE));
  expect(storeAiPromptCacheKey("another-store")).not.toBe(body.prompt_cache_key);
  expect(JSON.stringify(body)).not.toContain(STORE);
  // A store with no turns in the last 24 hours caches its stable prefix for 30 minutes.
  expect(body.input[1].content[0].prompt_cache_breakpoint).toEqual({ mode: "explicit", ttl: "30m" });
  const log = await prisma.storeAiTrialLog.findFirstOrThrow({ where: { storeId: STORE, channel: "LINE" }, orderBy: { createdAt: "desc" } });
  expect((log.diagnostics as { cache?: unknown }).cache).toEqual({ cached: 4700, write30m: 300, write12h: 0 });

  // gpt-6.2-sol at the US$1 limit only because of 12-hour cache writes (2.5×): 200,000 written tokens are US$1.00,
  // although the same tokens at the ordinary input price would be US$0.40.
  await prisma.storeAiTrialLog.deleteMany({ where: { storeId: STORE } });
  await prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "x", channel: "LINE", outcome: "ANSWER", model: "gpt-6.2-sol",
    inputTokens: 200_000, outputTokens: 0, attempts: 1, diagnostics: { cache: { cached: 0, write30m: 0, write12h: 200_000 } } } });
  const transport = vi.fn<typeof fetch>(async () => message("您好"));
  expect(await send("U-stranger", "你好", transport)).toBe("LIMITED");
  expect(transport).not.toHaveBeenCalled();
  // Cached reads cost less: 400,000 tokens read from the cache are US$0.04, so the store may continue.
  await prisma.storeAiTrialLog.deleteMany({ where: { storeId: STORE } });
  await prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "x", channel: "LINE", outcome: "ANSWER", model: "gpt-6.2-sol",
    inputTokens: 400_000, outputTokens: 0, attempts: 1, diagnostics: { cache: { cached: 400_000, write30m: 0, write12h: 0 } } } });
  expect(await send("U-stranger", "你好", transport)).toBe("REPLIED");

  // The store's own turns in the last 24 hours (all channels) choose the lifetime: 12 hours from five turns on;
  // turns older than 24 hours do not count.
  const { STORE_AI_LONG_CACHE_MIN_TURNS } = await import("@/server/services/store-ai-trial");
  await prisma.storeAiTrialLog.deleteMany({ where: { storeId: STORE } });
  const turn = (createdAt: Date) => prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "x", channel: "TRIAL", outcome: "ANSWER",
    model: "gpt-6.2-sol", inputTokens: 10, outputTokens: 0, attempts: 1, createdAt } });
  for (let i = 0; i < STORE_AI_LONG_CACHE_MIN_TURNS; i++) await turn(new Date(Date.now() - 25 * 60 * 60_000));
  for (let i = 0; i < STORE_AI_LONG_CACHE_MIN_TURNS - 1; i++) await turn(new Date(Date.now() - 60_000));
  const lifetime = async () => {
    const t = vi.fn<typeof fetch>(async () => message("您好"));
    expect(await send("U-stranger", "你好", t)).toBe("REPLIED");
    return JSON.parse(String(t.mock.calls[0][1]?.body)).input[1].content[0].prompt_cache_breakpoint.ttl;
  };
  expect(await lifetime()).toBe("30m");
  expect(await lifetime()).toBe("12h"); // the previous turn is the fifth within 24 hours
});
// Human-AI Context Sharing (H): the 2026-12-02 production case (a member asked to extend a plan; the store replied
// in LINE Official Account Manager and extended the plan in the back office; the request stayed 待處理).
it.skipIf(!enabled)("H: the AI sees what the store executed after a request, without closing it or leaking internal notes", async () => {
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  const { relayCustomerRequest } = await import("@/server/services/store-customer-requests");
  await seed();
  const requested = await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-linked"),
    member: { customerId: "cust-a", userId: "cust-u", name: "王小明" }, category: "OTHER", summary: "詢問課卡能否延期", notify: notify as never });
  expect(requested.requestRecorded).toBe(true);
  const requestId = requested.requestRecorded ? requested.requestId : "";
  // The owner extends the plan in the back office afterwards (existing audit format, with an internal reason).
  await prisma.auditLog.create({ data: { actorUserId: "owner-u", actorRoleSnapshot: "OWNER", storeId: STORE, module: "STEAM", source: "MANUAL",
    targetType: "CustomerPlanWallet", targetId: "wallet-a", action: "CARD_EXPIRY", summary: "調整方案期限，保留原堂數與收款",
    beforeJson: { status: "ACTIVE", expiresAt: "2026-12-29T00:00:00.000Z", remaining: 5 },
    afterJson: { reason: "內部備註：之後轉儲值金", result: { id: "wallet-a", closed: false, expiresAt: "2027-01-28T00:00:00.000Z", remaining: 5 } },
    createdAt: new Date(Date.now() + 1_000) } });
  // Not part of this member's view: the customer's own action, another store, another member.
  await prisma.auditLog.create({ data: { actorUserId: "cust-u", actorRoleSnapshot: "CUSTOMER", storeId: STORE, targetType: "CustomerPlanWallet",
    targetId: "wallet-a", action: "CARD_EXPIRY", beforeJson: { expiresAt: "2027-01-28T00:00:00.000Z" }, afterJson: { result: { expiresAt: "2027-03-01T00:00:00.000Z" } } } });
  await prisma.auditLog.create({ data: { actorUserId: "owner-u", actorRoleSnapshot: "OWNER", storeId: STORE, targetType: "CustomerPlanWallet",
    targetId: "wallet-other", action: "CARD_EXPIRY", beforeJson: { expiresAt: "2026-05-01T00:00:00.000Z" }, afterJson: { result: { expiresAt: "2026-09-09T00:00:00.000Z" } } } });

  const done = "門市已為您處理完成：方案期限已由 2026-12-29 延到 2027-01-28，您不需要再做什麼。";
  const transport = vi.fn<typeof fetch>(async () => message(done, ["store-actions"]));
  await new Promise((r) => setTimeout(r, 1_100)); // after the audit's timestamp
  expect(await send("U-linked", "我需要做什麼嗎？", transport)).toBe("REPLIED");
  // The evidence-backed answer is delivered, not the generic fallback of 12/2 11:52.
  expect(replies.at(-1)!.text).toBe(done);
  const knowledge = aiRequestData(JSON.parse(String(transport.mock.calls[0][1]?.body))).approvedKnowledge as { id: string; text: string }[];
  const actions = knowledge.find((s) => s.id === "store-actions")!.text;
  expect(actions).toContain("系統已執行｜方案期限調整｜方案「10堂」使用期限由 2026-12-29 調整為 2027-01-28");
  expect(actions).toContain("不是全店規則");
  const requests = knowledge.find((s) => s.id === "customer-requests")!.text;
  expect(requests).toContain(`requestId ${requestId}`);
  expect(requests).toContain("尚未結案");
  expect(requests).toContain("需求建立後，系統紀錄門市已執行");
  // No internal reason, no other member's or the customer's own change.
  const all = JSON.stringify(knowledge);
  expect(all).not.toContain("內部備註");
  expect(all).not.toContain("2026-09-09");
  expect(all).not.toContain("2027-03-01");
  // Nothing is closed automatically.
  expect(await prisma.storeCustomerRequest.findUnique({ where: { id: requestId } })).toMatchObject({ status: "PENDING" });

  // An unverified customer never sees member actions; a closed request is shown as closed.
  const visitor = vi.fn<typeof fetch>(async () => message("您好"));
  expect(await send("U-stranger", "你好", visitor)).toBe("REPLIED");
  expect(aiRequestText(JSON.parse(String(visitor.mock.calls[0][1]?.body)))).not.toContain("store-actions");
  await prisma.storeCustomerRequest.update({ where: { id: requestId }, data: { status: "DONE", statusChangedAt: new Date() } });
  const again = vi.fn<typeof fetch>(async () => message("好的"));
  expect(await send("U-linked", "謝謝", again)).toBe("REPLIED");
  const after = aiRequestData(JSON.parse(String(again.mock.calls[0][1]?.body))).approvedKnowledge as { id: string; text: string }[];
  expect(after.find((s) => s.id === "customer-requests")!.text).toContain("門市已結案");
});

it.skipIf(!enabled)("H: older expiry audits and staff booking actions become facts; old or other-store rows do not", async () => {
  const { recentStoreActionsForCustomer } = await import("@/server/services/store-ai-store-actions");
  await seed();
  await lateBooking("bk-h");
  // The older EDIT_EXPIRY path writes no storeId and no role snapshot.
  await prisma.auditLog.create({ data: { actorUserId: "owner-u", targetType: "CustomerPlanWallet", targetId: "wallet-a", action: "EDIT_EXPIRY",
    beforeJson: { expiryDate: "2026-12-01", status: "ACTIVE" }, afterJson: { expiryDate: "2026-12-31", status: "ACTIVE", direction: "EXTEND", reason: "私下約定" } } });
  await prisma.auditLog.create({ data: { actorUserId: "owner-u", actorRoleSnapshot: "STAFF", storeId: STORE, targetType: "Booking", targetId: "bk-h", action: "CANCEL" } });
  // A store-created booking that was later rescheduled: the creation states the time recorded at creation (Codex P2),
  // or no time when the audit has none.
  await prisma.auditLog.create({ data: { actorUserId: "owner-u", actorRoleSnapshot: "OWNER", storeId: STORE, targetType: "Booking", targetId: "bk-h",
    action: "CREATE", afterJson: { bookingDate: "2026-11-20", slotTime: "10:00" } } });
  await prisma.auditLog.create({ data: { actorUserId: "owner-u", actorRoleSnapshot: "OWNER", storeId: STORE, targetType: "Booking", targetId: "bk-h",
    action: "NO_SHOW", beforeJson: { bookingDate: "2026-11-25", slotTime: "15:00", bookingStatus: "CONFIRMED" } } });
  await prisma.auditLog.create({ data: { actorUserId: "owner-u", actorRoleSnapshot: "OWNER", storeId: STORE, targetType: "Booking", targetId: "bk-h", action: "CREATE" } });
  // Older than the 30-day window, and an unrelated action type.
  await prisma.auditLog.create({ data: { actorUserId: "owner-u", actorRoleSnapshot: "OWNER", storeId: STORE, targetType: "CustomerPlanWallet", targetId: "wallet-a",
    action: "CARD_EXPIRY", beforeJson: { expiresAt: "2026-01-01T00:00:00.000Z" }, afterJson: { result: { expiresAt: "2026-02-01T00:00:00.000Z" } },
    createdAt: new Date(Date.now() - 40 * 24 * 3_600_000) } });
  await prisma.auditLog.create({ data: { actorUserId: "owner-u", actorRoleSnapshot: "OWNER", storeId: STORE, targetType: "Booking", targetId: "bk-h", action: "BOOKING_NOTE_UPDATED" } });
  const facts = await recentStoreActionsForCustomer({ storeId: STORE, customerId: "cust-a", database: prisma });
  const texts = facts.map((f) => f.text);
  expect(texts).toContainEqual("方案「10堂」使用期限由 2026-12-01 調整為 2026-12-31");
  // No time recorded in the cancellation audit: no time is asserted (the booking may have been restored and moved).
  expect(texts).toContainEqual("門市取消了一筆預約");
  expect(texts.join()).not.toContain("2026-02-01");
  expect(texts.join()).not.toContain("私下約定");
  expect(texts).toContainEqual("門市為您建立 2026-11-20 10:00 的預約");
  expect(texts).toContainEqual("門市為您建立了一筆預約");
  expect(texts).toContainEqual("2026-11-25 15:00 的預約記為未到");
  expect(facts).toHaveLength(5);
  // Another store's member sees nothing of this store.
  expect(await recentStoreActionsForCustomer({ storeId: "other-store", customerId: "cust-a", database: prisma })).toEqual([]);
});

it.skipIf(!enabled)("AI Native A: unknown usage is charged at the worst case of the model that turn used, not today's model (Codex P2)", async () => {
  await seed();
  // US$0.80 spent on gpt-6-luna, then a failed gpt-6.2-sol turn with unknown usage (its worst case is ~US$0.25).
  await prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "x", channel: "LINE", outcome: "ANSWER", model: "gpt-6-luna",
    inputTokens: 8_000_000, outputTokens: 0, attempts: 1 } });
  await prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "x", channel: "LINE", outcome: "ERROR", model: "gpt-6.2-sol",
    inputTokens: null, outputTokens: null, attempts: 2 } });
  // HQ now runs the cheaper default model: the earlier sol turn still counts at its own worst case, so the US$1 limit holds.
  const transport = vi.fn<typeof fetch>(async () => message("您好"));
  expect(await send("U-stranger", "你好", transport)).toBe("LIMITED");
  expect(transport).not.toHaveBeenCalled();
});


// AI Native Framework B: the 2026-12-02 11:52 shape (a lookup succeeded, both answers failed OPERATION_CLAIM). The
// customer now gets the facts the lookup established, written by the server, instead of the generic fallback.
it.skipIf(!enabled)("B: a turn that fails validation twice replies with the looked-up facts only (partial result)", async () => {
  await seed();
  const claim = "門市已幫您延期完成，您不用再做什麼。"; // no evidence for this claim: rejected both times
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_my_entitlements", {}, "e1"))
    .mockImplementationOnce(final(claim, ["tool-my-entitlements"]))
    .mockImplementationOnce(final(claim, ["tool-my-entitlements"]));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  expect(await send("U-linked", "我的課卡延期好了嗎？還剩幾堂？", transport)).toBe("REPLIED");
  const events = warn.mock.calls.map((c) => String(c[0])).filter((line) => line.startsWith("{")).map((line) => JSON.parse(line));
  warn.mockRestore();
  const text = replies.at(-1)!.text;
  // This store has no live support channel, so the rest points to the store instead of offering 「找真人」.
  expect(text).toBe("這次先幫您確認到：\n・您的方案：「10堂」剩 5 堂（共 10 堂），無使用期限\n其他部分這次沒能完整回覆，可以再問我一次，或直接聯繫門市。");
  expect(text).not.toMatch(/延期完成|已為您處理完成|需要再確認/);
  const t = await turnLog();
  expect(t).toMatchObject({ outcome: "ERROR", route: "partial_result", partialTools: ["get_my_entitlements"],
    failures: [expect.objectContaining({ code: "OPERATION_CLAIM" }), expect.objectContaining({ code: "OPERATION_CLAIM" })] });
  expect(events).toContainEqual(expect.objectContaining({ event: "store_ai_turn_not_answered", route: "partial_result" }));
  // Diagnostics keep names and codes only, never the facts or the customer's words.
  expect(JSON.stringify(t)).not.toMatch(/10堂|剩 5 堂|課卡/);
});


// AI Native Framework C: customer images. The image is read in memory into a description without personal data,
// answered by the same store AI, and nothing but the kind (a code) is kept.
const visionReply = (kind: string, description: string) => Response.json({ status: "completed", usage: { input_tokens: 900, output_tokens: 80 },
  output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ kind, description }) }] }] });
const jpeg = vi.fn(async () => ({ ok: true as const, bytes: new Uint8Array([0xff, 0xd8, 0xff]), mimeType: "image/jpeg" }));
const sendImage = (lineUserId: string, transport: typeof fetch, opts: { sourceType?: string; env?: Record<string, string>; fetchImage?: unknown } = {}) =>
  handleStoreAiLineText({ storeId: STORE, lineUserId, text: "", replyToken: "rt", webhookEventId: `evt-${++event}`, sourceType: opts.sourceType ?? "user",
    env: { ...env, ...(opts.env ?? {}) }, transport, reply: reply as never, notify: notify as never, loading: loading as never,
    image: { messageId: "600001", fetchImage: (opts.fetchImage ?? jpeg) as never } });

it.skipIf(!enabled)("C: a payment screenshot is understood, answered without confirming payment, and its content is never stored", async () => {
  await seed();
  const answer = "收到您的付款截圖了，款項需要門市確認，確認後會由門市回覆您。";
  const transport = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(visionReply("PAYMENT_SCREENSHOT", "付款或轉帳相關截圖，日期 12/1，帳號 123456789012"))
    .mockResolvedValueOnce(message(answer, ["customer-image"]));
  expect(await sendImage("U-linked", transport)).toBe("REPLIED");
  expect(replies.at(-1)!.text).toBe(answer);
  const visionBody = JSON.parse(String(transport.mock.calls[0][1]?.body));
  expect(visionBody.input[0].content[1]).toMatchObject({ type: "input_image", detail: "low" });
  // The store AI sees the scrubbed description and the payment rule, as data.
  const knowledge = aiRequestData(JSON.parse(String(transport.mock.calls[1][1]?.body))).approvedKnowledge as { id: string; text: string }[];
  const shown = knowledge.find((s) => s.id === "customer-image")!.text;
  expect(shown).toContain("不能確認、判定或宣稱付款成功");
  expect(shown).not.toContain("123456789012");
  // Stored: the kind and usage only. Neither the description nor the image is in the conversation or the usage row.
  const log = await prisma.storeAiTrialLog.findFirst({ where: { channel: "LINE" }, orderBy: { createdAt: "desc" } });
  expect(log).toMatchObject({ outcome: "ANSWER", inputTokens: 2900, outputTokens: 130, attempts: 2 });
  expect(log!.diagnostics).toMatchObject({ image: true, imageKind: "PAYMENT_SCREENSHOT" });
  const conversation = await prisma.storeAiConversation.findFirst({ where: { storeId: STORE } });
  const stored = JSON.stringify([log, conversation]);
  expect(stored).not.toMatch(/日期 12\/1|付款或轉帳相關截圖，/);
  expect(JSON.stringify(conversation!.state)).toContain("（顧客傳了一張付款或轉帳截圖圖片）");
  // The reply is kept only as its kind too, since it may repeat image details (Codex P2).
  expect(JSON.stringify(conversation!.state)).not.toContain(answer);
  expect(JSON.stringify(conversation!.state)).toContain("（已就這張付款或轉帳截圖圖片回覆顧客）");
});

it.skipIf(!enabled)("C: an answer that confirms the payment is rejected; the customer gets an honest reply instead", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(visionReply("PAYMENT_SCREENSHOT", "付款或轉帳相關截圖"))
    .mockImplementation(async () => message("已確認收到您的款項，謝謝！", ["customer-image"]));
  expect(await sendImage("U-linked", transport)).toBe("REPLIED");
  expect(replies.at(-1)!.text).not.toMatch(/已確認收到|款項已確認|入帳/);
  const t = await turnLog();
  expect(t.failures).toEqual([expect.objectContaining({ code: "OPERATION_CLAIM" }), expect.objectContaining({ code: "OPERATION_CLAIM" })]);
});

it.skipIf(!enabled)("C: per-customer and per-store daily image limits answer in text without reading the image", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>(async (_url, init) => JSON.parse(String(init?.body)).input?.[0]?.content?.[1]?.type === "input_image"
    ? visionReply("OTHER", "風景照") : message("看起來是一張風景照，請問有什麼需要協助的嗎？", ["customer-image"]));
  const limits = { STORE_AI_IMAGE_CUSTOMER_DAILY: "2", STORE_AI_IMAGE_STORE_DAILY: "3" };
  expect(await sendImage("U-linked", transport, { env: limits })).toBe("REPLIED");
  expect(await sendImage("U-linked", transport, { env: limits })).toBe("REPLIED");
  jpeg.mockClear(); transport.mockClear();
  expect(await sendImage("U-linked", transport, { env: limits })).toBe("LIMITED");
  expect(replies.at(-1)!.text).toContain("圖片已達上限");
  expect(jpeg).not.toHaveBeenCalled();
  expect(transport).not.toHaveBeenCalled();
  // Another customer still has their own allowance until the store's limit.
  expect(await sendImage("U-other", transport, { env: limits })).toBe("REPLIED");
  expect(await sendImage("U-third", transport, { env: limits })).toBe("LIMITED");
  // Text keeps working after the image limit.
  expect(await send("U-linked", "今天營業到幾點", vi.fn<typeof fetch>(async () => message("今天營業到晚上 8 點。")))).toBe("REPLIED");
});

it.skipIf(!enabled)("C: groups, a limit of 0 and an unreadable image", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>(async () => message("這張圖片我這裡看不清楚，可以用文字告訴我您的需求嗎？", ["customer-image"]));
  expect(await sendImage("U-linked", transport, { sourceType: "group" })).toBe("NOT_SERVING");
  expect(await sendImage("U-linked", transport, { env: { STORE_AI_IMAGE_CUSTOMER_DAILY: "0" } })).toBe("NOT_SERVING");
  expect(transport).not.toHaveBeenCalled();
  // The download failed: no image call; the AI asks for a text description.
  expect(await sendImage("U-linked", transport, { fetchImage: vi.fn(async () => ({ ok: false, reason: "line_api_rejected" })) })).toBe("REPLIED");
  expect(transport).toHaveBeenCalledTimes(1);
  const knowledge = aiRequestData(JSON.parse(String(transport.mock.calls[0][1]?.body))).approvedKnowledge as { id: string; text: string }[];
  expect(knowledge.find((s) => s.id === "customer-image")!.text).toContain("請顧客用文字說明需求");
  expect((await turnLog()) as Record<string, unknown>).toMatchObject({ imageKind: "UNREADABLE", imageError: "line_api_rejected" });
});

it.skipIf(!enabled)("C: an unrelated image never becomes a request for the store, even if the model tries", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(visionReply("OTHER", "風景插畫"))
    .mockImplementationOnce(call("relay_customer_request", { authorization: delegatedRelay, category: "OTHER", summary: "顧客傳了一張風景圖", preferredDate: null, people: null, updatesRequestId: null }, "r1"))
    .mockResolvedValueOnce(message("看起來是一張風景圖，請問需要什麼協助呢？", ["customer-image"]));
  expect(await sendImage("U-linked", transport)).toBe("REPLIED");
  expect(await prisma.storeCustomerRequest.count({ where: { storeId: STORE } })).toBe(0);
  expect(notify).not.toHaveBeenCalled();
});

// AI Native Framework E: the store manager report's numbers, each checked against seeded records.
it.skipIf(!enabled)("E: the store manager report counts exactly what the records say", async () => {
  const { buildStoreManagerReport, storeManagerReportEnabled, formatStoreManagerReport } = await import("@/server/services/store-manager-report");
  const { computeDaySlots } = await import("@/server/services/day-slot-availability");
  const { addTaiwanDuration, dayRange, parseTaipeiDateTime } = await import("@/lib/date-utils");
  await seed();
  // The report is sent at 22:00 about the day so far: `yesterday` is the reported day (今日營運), `today` the next day
  // (明日營運及預約); the names follow the report's fields.
  const yesterday = toLocalDateStr(), today = addTaiwanDuration(yesterday, 1, "DAY");
  const now = parseTaipeiDateTime(yesterday, "22:00")!;
  const noon = (d: string) => new Date(dayRange(d).start.getTime() + 12 * 3_600_000);
  // Revenue follows the 營運報表: the transaction's business date (not when it was keyed in) plus cashbook revenue.
  const tx = (amount: number, at: Date, extra: Record<string, unknown> = {}) => prisma.transaction.create({ data: { storeId: STORE, revenueStaffId: "staff-1",
    customerId: "cust-a", transactionType: "PACKAGE_PURCHASE", amount, createdAt: at, transactionDate: at, ...extra } as never });
  await tx(5990, noon(yesterday));
  await tx(-1000, noon(yesterday), { transactionType: "REFUND" });
  await tx(800, noon(yesterday), { status: "VOIDED" }); // not revenue
  await tx(4200, noon(today)); // today, not yesterday
  await tx(700, noon(today), { transactionDate: noon(yesterday) }); // keyed in today for yesterday's business: yesterday's revenue
  await prisma.cashbookEntry.createMany({ data: [
    { storeId: STORE, entryDate: parseTaiwanDateToDbDate(yesterday), type: "INCOME", category: "商品", amount: 300, createdByUserId: "owner-u" },
    { storeId: STORE, entryDate: parseTaiwanDateToDbDate(yesterday), type: "EXPENSE", category: "水電", amount: 999, createdByUserId: "owner-u" }, // an expense is not a refund
  ] as never });
  const booking = (id: string, date: string, status: string, people: number) => prisma.booking.create({ data: { id, customerId: "cust-a", storeId: STORE,
    bookingDate: parseTaiwanDateToDbDate(date), slotTime: "14:00", people, bookingStatus: status, revenueStaffId: "staff-1", customerPlanWalletId: "wallet-a" } as never });
  await booking("b-y1", yesterday, "COMPLETED", 2);
  await booking("b-y2", yesterday, "CANCELLED", 3);
  await booking("b-t1", today, "PENDING", 3);
  await booking("b-t2", today, "CONFIRMED", 1);
  await booking("b-t3", today, "CANCELLED", 4);
  const request = (status: string, createdAt: Date, key: string, extra: Record<string, unknown> = {}) => prisma.storeCustomerRequest.create({ data: { storeId: STORE,
    requesterKey: "r", category: "OTHER", summary: "測試", needKey: key, status, createdAt, ...extra } });
  await request("PENDING", new Date(now.getTime() - 48 * 3_600_000), "n1", { displayName: "孫雅亭", category: "EVENT_SIGNUP", preferredDate: "2026-12-13" });
  await request("IN_PROGRESS", now, "n2");
  await request("DONE", new Date(now.getTime() - 48 * 3_600_000), "n3");
  await request("DONE", now, "n4"); // received and already closed today: still a new request (Codex P2)
  await prisma.customerPlanWallet.update({ where: { id: "wallet-a" }, data: { expiryDate: parseTaiwanDateToDbDate(addTaiwanDuration(today, 3, "DAY")) } });
  await prisma.customerPlanWallet.create({ data: { id: "wallet-later", customerId: "cust-a", storeId: STORE, planId: "plan-10", purchasedPrice: 5990,
    totalSessions: 10, remainingSessions: 5, startDate: parseTaiwanDateToDbDate(today), expiryDate: parseTaiwanDateToDbDate(addTaiwanDuration(today, 30, "DAY")) } });
  // A second expiring plan of the same member: one line per member, showing the earliest (Codex P2).
  await prisma.customerPlanWallet.create({ data: { id: "wallet-soon", customerId: "cust-a", storeId: STORE, planId: "plan-10", purchasedPrice: 5990,
    totalSessions: 10, remainingSessions: 2, startDate: parseTaiwanDateToDbDate(today), expiryDate: parseTaiwanDateToDbDate(addTaiwanDuration(today, 2, "DAY")) } });
  const log = (channel: string, outcome: string, at: Date, diagnostics: object) => prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "x",
    channel, outcome, createdAt: at, diagnostics } });
  await log("LINE", "ANSWER", noon(yesterday), { image: true, completed: { booking_cancelled: 1 } });
  await log("LINE", "ERROR", noon(yesterday), { completed: { request_relayed: 1, unknown_work: 9 } });
  await log("LINE", "ANSWER", noon(yesterday), { delivered: false, completed: { booking_cancelled: 1 } }); // answered, but not delivered
  await log("TRIAL", "ANSWER", noon(yesterday), { completed: { booking_created: 1 } }); // store trial, not customers
  await log("LINE", "ANSWER", noon(today), { completed: { booking_created: 1 } }); // today, not yesterday
  // Conversations that ended unanswered: one customer with an open request is already a to-do; one later answered is resolved.
  await log("LINE", "HANDOFF", noon(yesterday), { requester: "r" });
  await log("LINE", "ERROR", noon(yesterday), { requester: "q-unanswered", tools: [{ name: "get_available_slots", ok: true }] });
  await log("LINE", "ERROR", new Date(noon(yesterday).getTime() - 3_600_000), { requester: "q-resolved" });
  await log("LINE", "ANSWER", noon(yesterday), { requester: "q-resolved" });
  // A deliberate wait (the customer asked not to be answered) is a normal turn, not an unanswered one.
  await log("LINE", "WAIT", noon(yesterday), { requester: "q-waited", route: "wait" });
  await prisma.storeCustomerRequest.create({ data: { storeId: STORE, requesterKey: "q-unanswered", displayName: "吳佳穎", category: "OTHER", summary: "舊需求",
    needKey: "old", status: "DONE", createdAt: new Date(now.getTime() - 9 * 86_400_000) } });

  // Yesterday's weekly business hours, written just now.
  await prisma.businessHours.create({ data: { storeId: STORE, dayOfWeek: parseTaiwanDateToDbDate(yesterday).getUTCDay(), isOpen: true, openTime: "10:00", closeTime: "20:00" } });

  expect(await storeManagerReportEnabled(STORE)).toBe(true);
  const report = await buildStoreManagerReport(STORE, now);
  const slots = (await computeDaySlots(STORE, today, { customer: true, allowPast: false })).slots.filter((s) => s.available > 0);
  expect(report).toMatchObject({
    yesterday: { date: yesterday, revenue: 5990 - 1000 + 700 + 300, visits: 2 },
    today: { date: today, bookings: 2, people: 4, openSlots: slots.length, seats: slots.reduce((n, s) => n + s.available, 0) },
    requests: { open: 2, stale: 1, pending: 1, inProgress: 1, created: 2, closedYesterday: { handled: 0, dismissed: 0 },
      items: [expect.objectContaining({ name: "孫雅亭", summary: "測試", status: "PENDING", stale: true, category: "EVENT_SIGNUP", preferredDate: "2026-12-13" }),
        expect.objectContaining({ name: "LINE 顧客", summary: "測試", status: "IN_PROGRESS", stale: false })] },
    expiringPlans: { count: 1, items: [expect.objectContaining({ total: 10, remaining: 2, booked: 0, expiry: addTaiwanDuration(today, 2, "DAY") })] },
    ai: { turns: 8, answered: 2, undelivered: 1, images: 1, completed: { booking_cancelled: 2, request_relayed: 1 }, unresolved: { count: 1, names: ["吳佳穎"], items: [expect.objectContaining({ name: "吳佳穎", need: "booking" })] } },
  });
  expect(report.expiringPlans.items).toHaveLength(1);
  // Sessions already covered by upcoming bookings need no follow-up: the member drops out of 顧客關懷.
  await booking("b-soon-1", today, "PENDING", 2);
  await prisma.booking.update({ where: { id: "b-soon-1" }, data: { customerPlanWalletId: "wallet-soon" } });
  await prisma.customerPlanWallet.update({ where: { id: "wallet-a" }, data: { expiryDate: parseTaiwanDateToDbDate(addTaiwanDuration(today, 30, "DAY")) } });
  expect((await buildStoreManagerReport(STORE, now)).expiringPlans).toEqual({ count: 0, items: [] });
  // A booking for 3 people drawing on two wallets (1 session from wallet-soon, 2 from wallet-a): each wallet counts only
  // its own RESERVED sessions, not the booking's people against its primary wallet (Codex P2).
  await prisma.booking.update({ where: { id: "b-soon-1" }, data: { bookingStatus: "CANCELLED" } });
  await booking("b-split", today, "CONFIRMED", 3);
  await prisma.booking.update({ where: { id: "b-split" }, data: { customerPlanWalletId: "wallet-soon" } });
  await prisma.walletSession.createMany({ data: [
    { walletId: "wallet-soon", sessionNo: 1, status: "RESERVED", bookingId: "b-split" },
    { walletId: "wallet-a", sessionNo: 1, status: "RESERVED", bookingId: "b-split" },
    { walletId: "wallet-a", sessionNo: 2, status: "RESERVED", bookingId: "b-split" }] });
  expect((await buildStoreManagerReport(STORE, now)).expiringPlans).toEqual({ count: 1,
    items: [expect.objectContaining({ remaining: 2, booked: 1, expiry: addTaiwanDuration(today, 2, "DAY") })] });
  // The secondary wallet's reserved sessions count against it: fully reserved, it needs no follow-up.
  await prisma.customerPlanWallet.update({ where: { id: "wallet-soon" }, data: { expiryDate: parseTaiwanDateToDbDate(addTaiwanDuration(today, 30, "DAY")) } });
  await prisma.customerPlanWallet.update({ where: { id: "wallet-a" }, data: { remainingSessions: 2, expiryDate: parseTaiwanDateToDbDate(addTaiwanDuration(today, 3, "DAY")) } });
  expect((await buildStoreManagerReport(STORE, now)).expiringPlans).toEqual({ count: 0, items: [] });
  // Back to the state the checks below were written for.
  await prisma.walletSession.deleteMany({ where: { bookingId: "b-split" } });
  await prisma.booking.delete({ where: { id: "b-split" } });
  await prisma.booking.update({ where: { id: "b-soon-1" }, data: { bookingStatus: "PENDING" } });
  await prisma.customerPlanWallet.update({ where: { id: "wallet-soon" }, data: { expiryDate: parseTaiwanDateToDbDate(addTaiwanDuration(today, 2, "DAY")) } });
  await prisma.customerPlanWallet.update({ where: { id: "wallet-a" }, data: { remainingSessions: 5, expiryDate: parseTaiwanDateToDbDate(addTaiwanDuration(today, 30, "DAY")) } });

  // 12/8: the need the relay recorded (structured operations) decides the step and stands in for health details, and
  // customer care weighs the sessions not yet booked against the store's business days left (its own weekly rules).
  const soon = addTaiwanDuration(today, 2, "DAY");
  const extend = await prisma.storeCustomerRequest.create({ data: { storeId: STORE, requesterKey: "q-extend", displayName: "林小姐", category: "SPECIAL_REQUEST",
    summary: "重感冒，方案到期想展延", preferredDate: soon, needKey: "extend", status: "PENDING", operations: [{ intent: "EXTEND", date: soon }] } });
  const closedDow = parseTaiwanDateToDbDate(addTaiwanDuration(today, 1, "DAY")).getUTCDay();
  for (let dow = 0; dow < 7; dow++) await prisma.businessHours.upsert({ where: { storeId_dayOfWeek: { storeId: STORE, dayOfWeek: dow } }, update: {},
    create: { storeId: STORE, dayOfWeek: dow, isOpen: dow !== closedDow, openTime: dow !== closedDow ? "10:00" : null, closeTime: dow !== closedDow ? "20:00" : null } });
  await prisma.businessHours.update({ where: { storeId_dayOfWeek: { storeId: STORE, dayOfWeek: closedDow } }, data: { isOpen: false, openTime: null, closeTime: null } });
  await prisma.booking.update({ where: { id: "b-soon-1" }, data: { bookingStatus: "CANCELLED" } }); // wallet-soon: 2 sessions, none booked
  const care = await buildStoreManagerReport(STORE, now);
  // Today and the day after tomorrow are open, tomorrow is the weekly day off: 2 business days for 2 sessions.
  expect(care.expiringPlans.items).toEqual([expect.objectContaining({ remaining: 2, booked: 0, expiry: soon, businessDays: 2 })]);
  expect(formatStoreManagerReport(care).join("\n")).toContain("→ 聯繫顧客安排未安排的 2 堂");
  await prisma.customerPlanWallet.update({ where: { id: "wallet-soon" }, data: { remainingSessions: 3 } });
  expect(formatStoreManagerReport(await buildStoreManagerReport(STORE, now)).join("\n")).toContain("→ 確認剩餘堂數能否於期限內使用，並與顧客討論後續安排");
  await prisma.customerPlanWallet.update({ where: { id: "wallet-soon" }, data: { remainingSessions: 2 } });
  await prisma.booking.update({ where: { id: "b-soon-1" }, data: { bookingStatus: "PENDING" } });
  expect(care.requests.items).toContainEqual(expect.objectContaining({ name: "林小姐", intents: [{ intent: "EXTEND", date: soon }] }));
  const careText = formatStoreManagerReport(care).join("\n");
  expect(careText).toContain("・林小姐｜方案展延（另有身體狀況說明，請至後台查看）\n→ 確認方案展延資格，並回覆顧客");
  expect(careText).not.toMatch(/感冒/);
  await prisma.storeCustomerRequest.delete({ where: { id: extend.id } });
  await prisma.businessHours.deleteMany({ where: { storeId: STORE, dayOfWeek: { not: parseTaiwanDateToDbDate(yesterday).getUTCDay() } } });

  // 今日公休 only from a confirmed closed day; a request closed yesterday is counted by its outcome.
  expect(report.today.closed).toBe(false);
  await prisma.specialBusinessDay.create({ data: { storeId: STORE, date: parseTaiwanDateToDbDate(today), type: "closed", reason: "公休" } });
  await prisma.storeCustomerRequest.updateMany({ where: { needKey: "n3" }, data: { statusChangedAt: noon(yesterday),
    history: [{ at: noon(yesterday).toISOString(), kind: "status", from: "PENDING", to: "DONE", by: "店長", outcome: "DISMISSED" }] } });
  // Only the latest closing counts: dismissed, restored, then closed as handled is 已處理 (aggregated in SQL, Codex P2).
  await prisma.storeCustomerRequest.updateMany({ where: { needKey: "n4" }, data: { statusChangedAt: noon(yesterday), history: [
    { at: noon(yesterday).toISOString(), kind: "status", from: "PENDING", to: "DONE", by: "店長", outcome: "DISMISSED" },
    { at: noon(yesterday).toISOString(), kind: "status", from: "DONE", to: "PENDING", by: "店長" },
    { at: noon(yesterday).toISOString(), kind: "update", summary: "x", preferredDate: null, people: null },
    { at: noon(yesterday).toISOString(), kind: "status", from: "PENDING", to: "DONE", by: "店長", outcome: "HANDLED" }] } });
  const closedDay = await buildStoreManagerReport(STORE, now);
  expect(closedDay.today.closed).toBe(true);
  expect(closedDay.requests.closedYesterday).toEqual({ handled: 1, dismissed: 1 });
  expect(formatStoreManagerReport(closedDay).join("\n")).toContain("明日公休\n仍有預約 3 筆（6 人）\n→ 確認是否照常服務，或聯繫顧客改期");

  // The reported day: a dated day off is 公休; the weekly day off only when that rule was not changed after the day.
  // The seeded weekly hours were written during the reported day (the 22:00 report is about the day so far): they apply.
  expect(report.yesterday.day).toBe("open");
  const dow = parseTaiwanDateToDbDate(yesterday).getUTCDay();
  const backdate = () => prisma.$executeRaw`UPDATE public."BusinessHours" SET "updatedAt" = ${new Date(dayRange(yesterday).start.getTime() - 86_400_000)} WHERE "storeId" = ${STORE}`;
  await backdate();
  expect((await buildStoreManagerReport(STORE, now)).yesterday.day).toBe("open");
  // Changed after the reported day (a stored report rebuilt later): that day's rule is not known.
  await prisma.$executeRaw`UPDATE public."BusinessHours" SET "updatedAt" = ${new Date(dayRange(yesterday).end.getTime() + 60_000)} WHERE "storeId" = ${STORE}`;
  expect((await buildStoreManagerReport(STORE, now)).yesterday.day).toBe("unknown");
  await prisma.businessHours.updateMany({ where: { storeId: STORE, dayOfWeek: dow }, data: { isOpen: false } });
  await backdate();
  expect((await buildStoreManagerReport(STORE, now)).yesterday.day).toBe("closed");
  await prisma.specialBusinessDay.create({ data: { storeId: STORE, date: parseTaiwanDateToDbDate(yesterday), type: "closed", reason: "臨時公休" } });
  const offDay = await buildStoreManagerReport(STORE, now);
  expect(offDay.yesterday.day).toBe("closed");
  // Activity on a day off keeps the real numbers.
  expect(formatStoreManagerReport(offDay).join("\n")).toContain("公休日（仍有營運紀錄）\n營收 NT$5,990｜服務 2 人次");

  // A store whose AI is off keeps the previous digest (no report).
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { enabled: false } });
  expect(await storeManagerReportEnabled(STORE)).toBe(false);
});

// E: a store closed yesterday with no activity says so instead of NT$0, and an unreadable part is never zero.
it.skipIf(!enabled)("E: a quiet day off reads 公休日・未營業; a failed read is unavailable, not zero", async () => {
  const { buildStoreManagerReport, formatStoreManagerReport } = await import("@/server/services/store-manager-report");
  const { parseTaipeiDateTime } = await import("@/lib/date-utils");
  await seed();
  // A store closed today (the reported day at 22:00) with no activity.
  const yesterday = toLocalDateStr(), at22 = parseTaipeiDateTime(yesterday, "22:00")!;
  await prisma.specialBusinessDay.create({ data: { storeId: STORE, date: parseTaiwanDateToDbDate(yesterday), type: "closed", reason: "公休" } });
  const lines = formatStoreManagerReport(await buildStoreManagerReport(STORE, at22));
  expect(lines.slice(lines.findIndex((l) => l.startsWith("■ 今日營運")) + 1)[0]).toBe("公休日・未營業");
  // One unreadable part (here the AI log) is shown as unavailable; the rest of the report is still built and sent.
  const failing = new Proxy(prisma, { get: (target, key) => key === "$queryRaw"
    ? (strings: TemplateStringsArray, ...values: unknown[]) => (strings.join("?").includes("StoreAiTrialLog") ? Promise.reject(new Error("down")) : (target.$queryRaw as never as (...a: unknown[]) => unknown).call(target, strings, ...values))
    : Reflect.get(target, key) });
  const degraded = await buildStoreManagerReport(STORE, at22, failing as typeof prisma);
  expect(degraded.ai).toBeNull();
  expect(degraded.yesterday.revenue).toBe(0);
  expect(formatStoreManagerReport(degraded).join("\n")).toContain("AI 工作紀錄暫時無法取得");
});

// E: each recipient of the daily report sees only what their own role and existing permissions allow.
it.skipIf(!enabled)("E: the daily report needs no switch: every bound, active recipient linked to a back-office account gets it, under that account's permissions", async () => {
  const { buildStoreManagerReport } = await import("@/server/services/store-manager-report");
  const { notifyStoreManagerOnLine } = await import("@/server/services/store-manager-line-notifications");
  await seed();
  const push = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({}));
  try {
    await prisma.user.create({ data: { id: "mgr-u", email: "mgr@example.invalid", name: "副店長", role: "MANAGER" } });
    await prisma.staff.create({ data: { id: "staff-mgr", userId: "mgr-u", storeId: STORE, displayName: "副店長" } });
    await prisma.staffPermission.createMany({ data: ["booking.read", "transaction.read"].map((permission) => ({ staffId: "staff-mgr", permission })) });
    await prisma.user.create({ data: { id: "plain-u", email: "plain@example.invalid", name: "門市", role: "STAFF" } });
    await prisma.staff.create({ data: { id: "staff-plain", userId: "plain-u", storeId: STORE, displayName: "門市" } });
    const on = { managerReport: true, digest: true };
    const recipient = (id: string, lineUserId: string, staffId: string | null, preferences: object = on) => prisma.storeLineNotificationRecipient.create({
      data: { id, storeId: STORE, displayName: id, roleLabel: "店長", lineUserId, staffId, isActive: true, preferences } as never });
    await recipient("r-owner", "U-owner", "staff-1");
    await recipient("r-mgr", "U-mgr", "staff-mgr");
    await recipient("r-plain", "U-plain", "staff-plain");
    await recipient("r-no-grant", "U-no-grant", null); // no linked back-office account: the 精簡版 (counts only)
    await recipient("r-other-store", "U-x", "staff-elsewhere");
    await recipient("r-owner-off", "U-owner-2", "staff-1", { managerReport: false, digest: true }); // the former switch no longer decides
    // Created from the store account (no authoriser): that account's permissions; its digest is off.
    await prisma.storeLineNotificationRecipient.create({ data: { id: "r-legacy", storeId: STORE, displayName: "r-legacy", roleLabel: "店長",
      lineUserId: "U-legacy", legacyStaffId: "staff-1", isActive: true, preferences: { digest: false } } as never });
    // Added in reminder settings (no stored link) and bound with the same LINE account 副店長 signs in with: their account.
    await prisma.account.create({ data: { userId: "mgr-u", type: "oauth", provider: "line", providerAccountId: "U-mgr-login" } });
    await recipient("r-line", "U-mgr-login", null, { digest: true });
    // Paused, or not bound to LINE: nothing.
    await prisma.storeLineNotificationRecipient.create({ data: { id: "r-paused", storeId: STORE, displayName: "r-paused", roleLabel: "店長",
      lineUserId: "U-paused", staffId: "staff-1", isActive: false, preferences: on } as never });
    await prisma.storeLineNotificationRecipient.create({ data: { id: "r-unbound", storeId: STORE, displayName: "r-unbound", roleLabel: "店長",
      lineUserId: null, staffId: "staff-1", isActive: true, preferences: on } as never });
    await prisma.transaction.create({ data: { storeId: STORE, revenueStaffId: "staff-1", customerId: "cust-a", transactionType: "PACKAGE_PURCHASE", amount: 5990,
      createdAt: new Date(Date.now() - 24 * 3_600_000) } as never });

    const report = await buildStoreManagerReport(STORE);
    await notifyStoreManagerOnLine({ type: "STORE_MANAGER_REPORT", eventKey: "report-1", storeId: STORE, storeSlug: STORE, report });
    const logs = await prisma.managerNotificationLog.findMany({ where: { eventKey: "report-1" }, select: { recipientId: true, renderedBody: true } });
    expect(logs.map((l) => l.recipientId).sort()).toEqual(["r-legacy", "r-line", "r-mgr", "r-no-grant", "r-owner", "r-owner-off"]);
    const owner = logs.find((l) => l.recipientId === "r-owner")!.renderedBody;
    expect(owner).toMatch(/^📊 AI 數位店長日報/);
    expect(owner).toMatch(/營收 NT\$/);
    // Nothing happened yet in AI work on this seeded store: no empty AI section (減法).
    expect(owner).not.toContain("■ AI 今日工作成果");
    const summary = logs.find((l) => l.recipientId === "r-no-grant")!.renderedBody;
    expect(summary).toContain("■ 今日營運");
    expect(summary).not.toMatch(/營收|NT\$|王小明/);
    const manager = logs.find((l) => l.recipientId === "r-mgr")!.renderedBody;
    expect(manager).toContain("■ 今日營運");
    expect(manager).not.toMatch(/營收|■ 今日顧客關懷成果|■ AI 今日工作成果|🔒|權限/);

    // The to-do digest never carries the report, for anyone.
    await notifyStoreManagerOnLine({ type: "DAILY_ACTION_DIGEST", eventKey: "digest-1", storeId: STORE, storeSlug: STORE,
      pendingPaymentCount: 1, incompleteServiceCount: 0, waitingSupportCount: 0 });
    const digests = await prisma.managerNotificationLog.findMany({ where: { eventKey: "digest-1" }, select: { renderedBody: true } });
    expect(digests.length).toBe(7);
    for (const d of digests) expect(d.renderedBody).not.toMatch(/AI 數位店長|營收|NT\$|待到店預約/);

    // One notification a day: the report carries the to-dos to every recipient it reaches; the next digest then
    // skips exactly them and still reaches everyone else under their own digest preference.
    const merged = await buildStoreManagerReport(STORE, undefined, undefined, { pendingPayment: 1, incompleteService: 0, waitingSupport: 0, waitingSupportNames: [] });
    await notifyStoreManagerOnLine({ type: "STORE_MANAGER_REPORT", eventKey: "report-2", storeId: STORE, storeSlug: STORE, report: merged });
    const reports2 = await prisma.managerNotificationLog.findMany({ where: { eventKey: "report-2" }, select: { recipientId: true, renderedBody: true } });
    expect(reports2.map((l) => l.recipientId).sort()).toEqual(["r-legacy", "r-line", "r-mgr", "r-no-grant", "r-owner", "r-owner-off"]);
    // The owner (transaction.read) sees who the pending payment is from; the manager has transaction.read too.
    for (const l of reports2) expect(l.renderedBody).toMatch(/■ 尚未完成・需店長處理\n(.+\n)*・(王小明｜待確認付款 NT\$|待確認付款 1 筆)/);
    await notifyStoreManagerOnLine({ type: "DAILY_ACTION_DIGEST", eventKey: "digest-2", storeId: STORE, storeSlug: STORE,
      pendingPaymentCount: 1, incompleteServiceCount: 0, waitingSupportCount: 0, mergedReportEventKey: "report-2" });
    const digests2 = await prisma.managerNotificationLog.findMany({ where: { eventKey: "digest-2" }, select: { recipientId: true } });
    // The report reached them, so no digest; those without a report keep their digest preference (r-legacy's is off).
    expect(digests2.map((l) => l.recipientId).sort()).toEqual(["r-other-store", "r-plain"]);

    // A failed report retried after the recipient lost permissions is re-rendered: nothing visible, nothing sent (Codex P1).
    await prisma.managerNotificationLog.updateMany({ where: { recipientId: "r-owner", eventKey: "report-1" }, data: { status: "FAILED" } });
    await prisma.user.update({ where: { id: "owner-u" }, data: { role: "STAFF" } });
    push.mockClear();
    await notifyStoreManagerOnLine({ type: "STORE_MANAGER_REPORT", eventKey: "report-1", storeId: STORE, storeSlug: STORE, report });
    const pushed = push.mock.calls.map(([, init]) => String((init as RequestInit | undefined)?.body ?? "")).join("\n");
    expect(pushed).not.toMatch(/AI 數位店長|營收|NT\$/);
  } finally {
    push.mockRestore();
  }
});

it.skipIf(!enabled)("E: an HQ administrator without a staff record who turned it on receives the report", async () => {
  const { buildStoreManagerReport } = await import("@/server/services/store-manager-report");
  const { notifyStoreManagerOnLine } = await import("@/server/services/store-manager-line-notifications");
  await seed();
  const push = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({}));
  try {
    await prisma.user.create({ data: { id: "admin-u", email: "hq@example.invalid", name: "System Admin", role: "ADMIN" } });
    await prisma.storeLineNotificationRecipient.create({ data: { id: "r-hq", storeId: STORE, displayName: "總部", roleLabel: "店主", lineUserId: "U-hq",
      linkedAt: new Date(), isActive: true, preferences: { managerReport: true }, staffId: "hq:admin-u" } });
    const report = await buildStoreManagerReport(STORE);
    await notifyStoreManagerOnLine({ type: "STORE_MANAGER_REPORT", eventKey: "report-hq", storeId: STORE, storeSlug: STORE, report });
    const body = (await prisma.managerNotificationLog.findFirst({ where: { recipientId: "r-hq", eventKey: "report-hq" } }))?.renderedBody;
    expect(body).toMatch(/^📊 AI 數位店長日報/);
    expect(body).toMatch(/營收 NT\$/);
    // No longer an administrator: nothing is sent.
    await prisma.user.update({ where: { id: "admin-u" }, data: { role: "MANAGER" } });
    await notifyStoreManagerOnLine({ type: "STORE_MANAGER_REPORT", eventKey: "report-hq-2", storeId: STORE, storeSlug: STORE, report });
    expect(await prisma.managerNotificationLog.count({ where: { eventKey: "report-hq-2" } })).toBe(0);
  } finally {
    push.mockRestore();
  }
});

// LINE binding stays the existing flow and writes no account link; the automatic report follows the staff member whose
// own LINE login is the bound LINE (LINE verified both), and nobody else's.
it.skipIf(!enabled)("E: LINE binding writes no account link; the report follows the staff member signing in with the bound LINE, else the 精簡版", async () => {
  const { bindStoreLineNotificationRecipient } = await import("@/server/services/store-line-notification-binding");
  const { buildStoreManagerReport } = await import("@/server/services/store-manager-report");
  const { notifyStoreManagerOnLine } = await import("@/server/services/store-manager-line-notifications");
  await seed();
  const push = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({}));
  try {
    const future = new Date(Date.now() + 3_600_000);
    await prisma.storeLineNotificationRecipient.create({ data: { id: "r-new", storeId: STORE, displayName: "店長", roleLabel: "店長",
      bindingCode: "AAAAAAAAAA", bindingCodeExpiresAt: future } });
    expect((await bindStoreLineNotificationRecipient({ storeIds: [STORE], lineUserId: "U-owner-line", bindingCode: "AAAAAAAAAA" })).reply).toContain("綁定成功");
    expect(await prisma.storeLineNotificationRecipient.findUnique({ where: { id: "r-new" } })).toMatchObject({ lineUserId: "U-owner-line", staffId: null });
    // An already bound recipient cannot be re-bound with a code.
    await prisma.storeLineNotificationRecipient.create({ data: { id: "r-old", storeId: STORE, displayName: "芊芊", roleLabel: "店主", lineUserId: "U-old",
      linkedAt: new Date(), isActive: true, bindingCode: "BBBBBBBBBB", bindingCodeExpiresAt: future } });
    expect((await bindStoreLineNotificationRecipient({ storeIds: [STORE], lineUserId: "U-old", bindingCode: "BBBBBBBBBB" })).reply).toContain("已是本店通知人員");
    await prisma.storeLineNotificationRecipient.update({ where: { id: "r-new" }, data: { isActive: true } });
    const report = await buildStoreManagerReport(STORE);
    const bodyOf = async (eventKey: string) => (await prisma.managerNotificationLog.findMany({ where: { eventKey, recipientId: "r-new" },
      select: { renderedBody: true } })).map((l) => l.renderedBody);
    // No staff member signs in with that LINE: whose permissions is unknown, so the 精簡版 (no revenue, no names).
    await notifyStoreManagerOnLine({ type: "STORE_MANAGER_REPORT", eventKey: "report-nogrant", storeId: STORE, storeSlug: STORE, report });
    const summary = await bodyOf("report-nogrant");
    expect(summary).toHaveLength(1);
    expect(summary[0]).not.toMatch(/營收|NT\$/);
    // The owner's own LINE login is the bound LINE: the report follows the owner, still without a stored link.
    await prisma.account.create({ data: { userId: "owner-u", type: "oauth", provider: "line", providerAccountId: "U-owner-line" } });
    await notifyStoreManagerOnLine({ type: "STORE_MANAGER_REPORT", eventKey: "report-line", storeId: STORE, storeSlug: STORE, report });
    const full = await bodyOf("report-line");
    expect(full).toHaveLength(1);
    expect(full[0]).toMatch(/^📊 AI 數位店長日報/);
    expect(full[0]).not.toBe(summary[0]);
    expect(await prisma.storeLineNotificationRecipient.findUnique({ where: { id: "r-new" } })).toMatchObject({ staffId: null, legacyStaffId: null });
    // A stopped account no longer links: back to the 精簡版.
    await prisma.staff.update({ where: { id: "staff-1" }, data: { status: "INACTIVE" } });
    await notifyStoreManagerOnLine({ type: "STORE_MANAGER_REPORT", eventKey: "report-line-stopped", storeId: STORE, storeSlug: STORE, report });
    expect(await bodyOf("report-line-stopped")).toEqual(summary);
  } finally {
    push.mockRestore();
  }
});

it.skipIf(!enabled)("E: a turn records the store work its tools completed (codes and counts only)", async () => {
  const { addTaiwanDuration } = await import("@/lib/date-utils");
  const addDays = (d: string, n: number) => addTaiwanDuration(d, n, "DAY");
  await seed();
  await prisma.booking.create({ data: { id: "bk-free", customerId: "cust-a", storeId: STORE,
    bookingDate: parseTaiwanDateToDbDate(addDays(toLocalDateStr(), 5)), slotTime: "15:00", revenueStaffId: "staff-1", customerPlanWalletId: "wallet-a" } });
  const row = await prisma.storeAiButlerSetting.findUnique({ where: { storeId: STORE } });
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { capabilities: { ...(row!.capabilities as object), cancel_booking: true } } });
  const transport = toolTurn("report_cannot_attend", { bookingId: "bk-free", people: 1, confirm: true }, "已為您取消預約，不扣堂。");
  expect(await send("U-linked", "那天不能去了，幫我取消", transport)).toBe("REPLIED");
  const log = await prisma.storeAiTrialLog.findFirst({ where: { channel: "LINE" }, orderBy: { createdAt: "desc" } });
  expect((log!.diagnostics as { completed?: object }).completed).toEqual({ booking_cancelled: 1 });
});

// AI Native Framework D: long-term memory with the member's consent, per store, readable, correctable and removable.
const MEMORY = "tool-customer-memory";
const memoryRows = () => prisma.storeAiCustomerMemory.findMany({ orderBy: { key: "asc" },
  select: { storeId: true, customerId: true, key: true, status: true, value: true, revision: true } });
const remember = (args: Record<string, unknown>, finalText: string) =>
  scriptedToolTurns([["remember_preference", { customerAgreed: false, declined: false, ...args }]], message(finalText, [MEMORY]));

it.skipIf(!enabled)("D: a preference is saved only when the member agrees in a later message", async () => {
  await seed();
  const name = { key: "preferred_name", value: "小美" };
  // The model cannot skip consent by claiming agreement in the proposal turn.
  let transport = remember({ ...name, customerAgreed: true }, "要幫您記住稱呼「小美」嗎？");
  expect(await send("U-linked", "叫我小美就好", transport)).toBe("REPLIED");
  expect(scriptedToolOutputs(transport)[0]).toMatchObject({ saved: false, needsCustomerConsent: true });
  expect(await memoryRows()).toEqual([]);
  // The member agrees in the next message: saved.
  transport = remember({ ...name, customerAgreed: true }, "好的，已幫您記住稱呼：小美。");
  expect(await send("U-linked", "好啊", transport)).toBe("REPLIED");
  expect(scriptedToolOutputs(transport)[0]).toMatchObject({ saved: true, key: "preferred_name" });
  expect(replies.at(-1)!.text).toContain("已幫您記住");
  expect(await memoryRows()).toEqual([{ storeId: STORE, customerId: "cust-a", key: "preferred_name", status: "ACTIVE", value: "小美", revision: 0 }]);
  await prisma.storeAiCustomerMemory.deleteMany({ where: { key: "preferred_name" } });
  // A different value than the one proposed is not consented.
  transport = remember({ key: "preferred_name", value: "王小姐" }, "要幫您記住稱呼「王小姐」嗎？");
  await send("U-linked", "叫我王小姐", transport);
  transport = remember({ key: "preferred_name", value: "王太太", customerAgreed: true }, "要幫您記住稱呼「王太太」嗎？");
  await send("U-linked", "好", transport);
  expect(scriptedToolOutputs(transport)[0]).toMatchObject({ saved: false, needsCustomerConsent: true });
  // Consent is the very next message: agreeing two messages later is a new proposal.
  await send("U-linked", "我習慣傳文字", remember({ key: "communication", value: "文字訊息" }, "要幫您記住溝通方式「文字訊息」嗎？"));
  await send("U-linked", "今天有空位嗎", vi.fn<typeof fetch>(async () => message("今天還有空位。")));
  transport = remember({ key: "communication", value: "文字訊息", customerAgreed: true }, "要幫您記住溝通方式「文字訊息」嗎？");
  await send("U-linked", "好", transport);
  expect(scriptedToolOutputs(transport)[0]).toMatchObject({ saved: false, needsCustomerConsent: true });
  // A proposal the AI made in words (the previous reply asked about this exact content) counts as shown to the member.
  await prisma.storeAiCustomerMemory.deleteMany({ where: { key: "communication" } });
  await send("U-linked", "我都傳訊息比較方便", vi.fn<typeof fetch>(async () => message("了解～要幫您記住溝通方式「傳訊息即可」嗎？")));
  transport = remember({ key: "communication", value: "傳訊息即可", customerAgreed: true }, "好的，已幫您記住溝通方式：傳訊息即可。");
  await send("U-linked", "好", transport);
  expect(scriptedToolOutputs(transport)[0]).toMatchObject({ saved: true });
  // A statement that it will not be remembered is not a proposal.
  await send("U-linked", "這次叫我阿美", vi.fn<typeof fetch>(async () => message("好的，不會記住稱呼「阿美」。")));
  transport = remember({ key: "preferred_name", value: "阿美", customerAgreed: true }, "要幫您記住稱呼「阿美」嗎？");
  await send("U-linked", "謝謝", transport);
  expect(scriptedToolOutputs(transport)[0]).toMatchObject({ saved: false, needsCustomerConsent: true });
  // A refusal followed by an unrelated question is not a proposal (Codex P2).
  await send("U-linked", "這次叫我阿芳", vi.fn<typeof fetch>(async () => message("好的，不會記住稱呼「阿芳」。要幫您查明天的空位嗎？")));
  transport = remember({ key: "preferred_name", value: "阿芳", customerAgreed: true }, "要幫您記住稱呼「阿芳」嗎？");
  await send("U-linked", "好", transport);
  expect(scriptedToolOutputs(transport)[0]).toMatchObject({ saved: false, needsCustomerConsent: true });
  // Contacts and long numbers are never remembered.
  transport = remember({ key: "communication", value: "打 0912-345-678 給我" }, "這項無法記住。");
  await send("U-linked", "記住我電話", transport);
  expect(scriptedToolOutputs(transport)[0]).toMatchObject({ saved: false, error: "INVALID_VALUE" });
  expect((await memoryRows()).map((r) => r.key)).toEqual(["communication"]);
});

it.skipIf(!enabled)("D: a refusal is kept and not asked again; corrections and removal run when the member asks", async () => {
  await seed();
  const name = { key: "preferred_name", value: "王小姐" };
  await send("U-linked", "叫我王小姐就好", remember(name, "要幫您記住稱呼「王小姐」嗎？"));
  let transport = remember({ ...name, declined: true }, "好的，不會記住。");
  await send("U-linked", "不用", transport);
  expect(scriptedToolOutputs(transport)[0]).toMatchObject({ declined: true });
  expect(replies.at(-1)!.text).toBe("好的，不會記住。"); // the acknowledgement passes validation (Codex P2)
  transport = remember(name, "了解。");
  await send("U-linked", "叫我王小姐", transport);
  expect(scriptedToolOutputs(transport)[0]).toMatchObject({ saved: false, error: "DECLINED_BEFORE" });
  expect(await memoryRows()).toEqual([expect.objectContaining({ key: "preferred_name", status: "DECLINED", value: null })]);
  // In a later conversation the refusal is known (no value), and a proposal in words cannot reopen it (Codex P2).
  await prisma.storeAiConversation.deleteMany({});
  const later = vi.fn<typeof fetch>(async () => message("要幫您記住稱呼「王小姐」嗎？"));
  await send("U-linked", "你好", later);
  const known = (aiRequestData(JSON.parse(String(later.mock.calls[0][1]?.body))).approvedKnowledge as { id: string; text: string }[])
    .find((source) => source.id === "customer-memory")!;
  expect(known.text).toContain("顧客不希望記住（勿再詢問）：稱呼");
  expect(known.text).not.toContain("王小姐");
  transport = remember({ ...name, customerAgreed: true }, "要幫您記住稱呼嗎？");
  await send("U-linked", "好", transport);
  expect(scriptedToolOutputs(transport)[0]).toMatchObject({ saved: false, needsCustomerConsent: true });
  expect(await memoryRows()).toEqual([expect.objectContaining({ key: "preferred_name", status: "DECLINED" })]);

  // Correction of an item the member already keeps: at once.
  await prisma.storeAiCustomerMemory.create({ data: { storeId: STORE, customerId: "cust-a", key: "communication", value: "簡短文字",
    sourceTurnAt: new Date(), lastUsedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000) } });
  transport = remember({ key: "communication", value: "語音也可以", customerAgreed: true }, "已幫您更正溝通方式為語音也可以。");
  await send("U-linked", "以後傳語音也可以", transport);
  expect(scriptedToolOutputs(transport)[0]).toMatchObject({ saved: true, corrected: true });
  expect((await memoryRows()).find((r) => r.key === "communication")).toMatchObject({ value: "語音也可以", revision: 1 });

  // 「你記得我什麼」: the remembered items are in this turn's context (not the refusal).
  transport = vi.fn<typeof fetch>(async () => message("我記得您傳語音也可以。", [MEMORY]));
  await send("U-linked", "你記得我什麼", transport);
  const sources = aiRequestData(JSON.parse(String(transport.mock.calls[0][1]?.body))).approvedKnowledge as { id: string; text: string }[];
  const memory = sources.find((s) => s.id === MEMORY.replace("tool-", ""))!;
  expect(memory.text).toContain("溝通方式：語音也可以");
  expect(memory.text).not.toContain("王小姐");

  // Removal of everything (including the refusal).
  transport = scriptedToolTurns([["forget_memory", { key: null, all: true }]], message("已幫您刪除本店記住的所有偏好。", [MEMORY]));
  await send("U-linked", "全部刪掉", transport);
  expect(scriptedToolOutputs(transport)[0]).toMatchObject({ deleted: true, all: true, removed: 2 });
  expect(await memoryRows()).toEqual([]);
});

it.skipIf(!enabled)("D: claims need their own result; memory stays in its store and ends after 180 days unused", async () => {
  const { purgeExpiredStoreAiMemories, listStoreAiMemories } = await import("@/server/services/store-ai-customer-memory");
  await seed();
  // 「已記住」 while only proposing is not sent.
  const transport = remember({ key: "preferred_name", value: "小美" }, "已幫您記住小美這個稱呼！");
  expect(await send("U-linked", "叫我小美", transport)).toBe("REPLIED");
  expect(replies.at(-1)!.text).not.toContain("已幫您記住");
  const deleted = vi.fn<typeof fetch>(async () => message("已幫您刪除稱呼。", [MEMORY]));
  await send("U-linked", "刪掉我的稱呼", deleted);
  expect(replies.at(-1)!.text).not.toContain("已幫您刪除");

  // Another store's member memory is never read here; expired memory is not read and is purged.
  await prisma.store.create({ data: { id: "other-store", slug: "other-store", name: "他店", industryModule: "STEAMFOOT", plan: "GROWTH" } });
  await prisma.customer.create({ data: { id: "cust-other", storeId: "other-store", name: "王小明", phone: "0900000001" } });
  const at = new Date();
  await prisma.storeAiCustomerMemory.createMany({ data: [
    { storeId: "other-store", customerId: "cust-other", key: "preferred_name", value: "他店稱呼", sourceTurnAt: at, lastUsedAt: at, expiresAt: new Date(Date.now() + 86_400_000) },
    { storeId: STORE, customerId: "cust-a", key: "communication", value: "文字即可", sourceTurnAt: at, lastUsedAt: at, expiresAt: new Date(Date.now() - 1000) },
  ] });
  expect(await listStoreAiMemories(STORE, "cust-a")).toEqual([]);
  expect(await purgeExpiredStoreAiMemories()).toBe(1);
  expect((await memoryRows()).map((r) => r.storeId)).toEqual(["other-store"]);
  // A member's memory goes with the member.
  await prisma.customer.delete({ where: { id: "cust-other" } });
  expect(await memoryRows()).toEqual([]);
});

it.skipIf(!enabled)("a member known only by the store's LINE notification: real lookups, no booking tools that would only refuse, and the identity fact stated once", async () => {
  await seed();
  const row = await prisma.storeAiButlerSetting.findUniqueOrThrow({ where: { storeId: STORE } });
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { capabilities: { ...(row.capabilities as object), create_booking: true, reschedule_booking: true } } });
  await prisma.customer.update({ where: { id: "cust-a" }, data: { userId: null } });
  const transport = vi.fn<typeof fetch>(async () => message("已幫您記下 12/4 15:00，門市確認後回覆您。"));
  expect(await send("U-linked", "我要預約 12/4 下午三點", transport)).toBe("REPLIED");
  const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
  const names = (body.tools ?? []).map((t: { name: string }) => t.name);
  expect(names).toEqual(expect.arrayContaining(["get_my_bookings", "relay_customer_request"]));
  for (const name of ["book_appointment", "reschedule_booking", "change_booking_people", "move_some_people"]) expect(names).not.toContain(name);
  const who = aiRequestData(body).approvedKnowledge.find((s: { id: string }) => s.id === "customer")!.text as string;
  expect(who).toContain("尚未完成會員登入連結"); expect(who).toContain("由門市核對後確認"); expect(who).toContain("王小明");
  expect(await prisma.storeAiTrialLog.findFirst({ orderBy: { createdAt: "desc" } })).toMatchObject({ diagnostics: expect.objectContaining({ verifiedCustomer: true }) });
});

it.skipIf(!enabled)("a member with a login account keeps every booking tool (no regression)", async () => {
  await seed();
  const row = await prisma.storeAiButlerSetting.findUniqueOrThrow({ where: { storeId: STORE } });
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { capabilities: { ...(row.capabilities as object), create_booking: true } } });
  const transport = vi.fn<typeof fetch>(async () => message("好的"));
  expect(await send("U-linked", "我要預約", transport)).toBe("REPLIED");
  const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
  expect((body.tools ?? []).map((t: { name: string }) => t.name)).toContain("book_appointment");
  expect(aiRequestData(body).approvedKnowledge.find((s: { id: string }) => s.id === "customer")!.text).toBe("已驗證的本店會員：王小明。");
});

it.skipIf(!enabled)("a need staff marked 處理中 is store work, not a person talking: the AI keeps answering (ownership plan 2026-12-04)", async () => {
  await seed();
  await setHandoff("MANUAL");
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  await prisma.storeCustomerRequest.create({ data: { id: "req-1", storeId: STORE, requesterKey: storeAiScopeKey(STORE, "U-linked"),
    category: "OTHER", summary: "想預約 12/4 15:00", needKey: "k1", status: "IN_PROGRESS", statusChangedAt: new Date() } });
  const transport = vi.fn<typeof fetch>(async () => message("您好"));
  expect(await send("U-linked", "請問好了嗎", transport)).toBe("REPLIED");
  expect(transport).toHaveBeenCalledOnce();
});

// Conversation ownership (minimal human-AI cooperation, 2026-12-04): 我來回覆／交還 AI on the manager's existing notice.
const CUSTOMER = `U${"a".repeat(32)}`;
const MANAGER = `U${"b".repeat(32)}`;
async function ownershipStore() {
  await seed();
  await liveSupportFlow();
  await prisma.storeLineNotificationRecipient.create({ data: { id: "r-mgr", storeId: STORE, displayName: "店長", roleLabel: "店長",
    lineUserId: MANAGER, isActive: true, preferences: { customerRequest: true } } as never });
}
const tap = async (action: "take" | "return", opts: { from?: string; at?: number; eventId?: string; data?: string; storeId?: string } = {}) => {
  const { handleOwnershipPostback, ownershipPostbackData } = await import("@/server/services/ai-conversation-ownership");
  return handleOwnershipPostback({ storeId: STORE, senderLineUserId: opts.from ?? MANAGER,
    data: opts.data ?? ownershipPostbackData(action, opts.storeId ?? STORE, CUSTOMER), timestamp: opts.at ?? Date.now(),
    webhookEventId: opts.eventId ?? `pb-${++event}`, channelAccountId: "dest" });
};
const openCases = () => prisma.digitalButlerLead.findMany({ where: { storeId: STORE, status: { in: ["NEW", "CONTACTING", "QUOTED"] } } });

it.skipIf(!enabled)("ownership: only this store's bound recipient can take over or hand back; every tap is checked and logged once", async () => {
  await ownershipStore();
  const transport = vi.fn<typeof fetch>(async () => message("您好"));
  // Forged, altered, other-store, expired and non-recipient taps change nothing.
  expect((await tap("take", { data: "aiown:t:forged-token-forged-token-forged-token-forged" })).outcome).toBe("INVALID");
  const { ownershipPostbackData, OWNERSHIP_BUTTON_TTL_MS } = await import("@/server/services/ai-conversation-ownership");
  const good = ownershipPostbackData("take", STORE, CUSTOMER);
  expect((await tap("take", { data: `${good.slice(0, -4)}AAAA` })).outcome).toBe("INVALID");
  expect((await tap("take", { storeId: "other-store" })).outcome).toBe("INVALID");
  expect((await tap("take", { at: Date.now() + OWNERSHIP_BUTTON_TTL_MS + 60_000 })).outcome).toBe("EXPIRED");
  expect((await tap("take", { from: `U${"c".repeat(32)}` })).outcome).toBe("NOT_RECIPIENT");
  await prisma.storeLineNotificationRecipient.update({ where: { id: "r-mgr" }, data: { isActive: false } });
  expect((await tap("take")).outcome).toBe("NOT_RECIPIENT");
  await prisma.storeLineNotificationRecipient.update({ where: { id: "r-mgr" }, data: { isActive: true } });
  expect(await openCases()).toHaveLength(0);

  // 我來回覆 opens the one support case as 聯繫中 (no new notification); the AI stops for this customer only.
  const taken = await tap("take", { eventId: "pb-take" });
  expect(taken.outcome).toBe("TAKEN");
  expect(JSON.stringify(taken.messages)).toContain("交還 AI");
  expect(JSON.stringify(taken.messages)).not.toContain(CUSTOMER); // the customer's LINE id is never shown
  expect(await openCases()).toEqual([expect.objectContaining({ status: "CONTACTING", completionActionKey: "__human_support_handoff__" })]);
  expect(notify).not.toHaveBeenCalled();
  expect(await send(CUSTOMER, "請問還在嗎", transport)).toBe("HUMAN_HANDOFF");
  expect(await send(`U${"d".repeat(32)}`, "你好", transport)).toBe("REPLIED");
  expect(transport).toHaveBeenCalledOnce();
  // LINE redelivery of the same event applies once; a second tap keeps the one case.
  expect((await tap("take", { eventId: "pb-take" })).outcome).toBe("DUPLICATE");
  expect((await tap("take")).outcome).toBe("ALREADY_TAKEN");
  expect(await openCases()).toHaveLength(1);
  // An old 交還 AI tapped before the latest takeover is not applied.
  expect((await tap("return", { at: Date.now() - 60_000 })).outcome).toBe("STALE");
  expect(await openCases()).toHaveLength(1);

  // 交還 AI sets the case aside (暫緩); the customer's next message is answered by the AI.
  const back = await tap("return");
  expect(back.outcome).toBe("RETURNED");
  expect(await openCases()).toHaveLength(0);
  expect(await send(CUSTOMER, "請問還在嗎", transport)).toBe("REPLIED");
  // An old 我來回覆 tapped before that hand-back does not silently reopen it.
  expect((await tap("take", { at: Date.now() - 60_000 })).outcome).toBe("STALE");
  expect((await tap("return")).outcome).toBe("ALREADY_AI");
  expect(await openCases()).toHaveLength(0);
  const logs = await prisma.digitalButlerExecutionLog.findMany({ where: { storeId: STORE, eventType: { startsWith: "AI_OWNERSHIP_" } }, orderBy: { createdAt: "asc" } });
  expect(logs.map((l) => l.outcome)).toEqual(["TAKEN", "ALREADY_TAKEN", "STALE", "RETURNED", "STALE", "ALREADY_AI"]);
  expect(JSON.stringify(logs)).not.toContain(CUSTOMER);
});

it.skipIf(!enabled)("ownership: without a live support desk 我來回覆 says so and the AI keeps serving", async () => {
  await seed();
  await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "digital_butler", status: "ENABLED" } });
  await prisma.storeLineNotificationRecipient.create({ data: { id: "r-mgr", storeId: STORE, displayName: "店長", roleLabel: "店長",
    lineUserId: MANAGER, isActive: true } as never });
  expect((await tap("take")).outcome).toBe("NO_SUPPORT_CHANNEL");
  expect(await openCases()).toHaveLength(0);
});

it.skipIf(!enabled)("ownership: a takeover while the model is working stops its writes and its reply; nothing is claimed done", async () => {
  await ownershipStore();
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(async () => {
      await tap("take"); // the manager taps 我來回覆 while the model is thinking
      return Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 20 }, output: [{ type: "function_call",
        name: "relay_customer_request", call_id: "c1", arguments: JSON.stringify({ authorization: delegatedRelay, category: "OTHER", summary: "想改時間", preferredDate: null, people: null, updatesRequestId: null }) }] });
    })
    .mockResolvedValueOnce(message("已幫您轉達門市"));
  expect(await send(CUSTOMER, "我想改時間", transport)).toBe("HUMAN_HANDOFF");
  const outputs = scriptedToolOutputs(transport);
  expect(outputs[0]).toMatchObject({ executed: false, error: "HUMAN_TOOK_OVER" });
  expect(await prisma.storeCustomerRequest.count()).toBe(0);
  expect(reply).not.toHaveBeenCalled();
  expect(await prisma.storeAiTrialLog.findFirst({ orderBy: { createdAt: "desc" } })).toMatchObject({ outcome: "HELD",
    diagnostics: expect.objectContaining({ heldBeforeSend: true, operationHeld: true, reasoning: expect.any(String) }) });
});

it.skipIf(!enabled)("ownership: work completed before a takeover stays done, and its unsent reply is cancelled", async () => {
  await ownershipStore();
  const transport = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 20 }, output: [{ type: "function_call",
      name: "relay_customer_request", call_id: "c1", arguments: JSON.stringify({ authorization: delegatedRelay, category: "OTHER", summary: "想改時間", preferredDate: null, people: null, updatesRequestId: null }) }] }))
    .mockImplementationOnce(async () => { await tap("take"); return message("已記錄並轉給門市確認", ["tool-customer-request"]); });
  expect(await send(CUSTOMER, "我想改時間", transport)).toBe("HUMAN_HANDOFF");
  expect(await prisma.storeCustomerRequest.count()).toBe(1);
  expect(reply).not.toHaveBeenCalled();
  expect(await prisma.storeAiTrialLog.findFirst({ orderBy: { createdAt: "desc" } })).toMatchObject({ outcome: "HELD",
    diagnostics: expect.objectContaining({ takenOverAfterWork: true, heldBeforeSend: true }) });
  // From now on the person owns the conversation.
  expect(await send(CUSTOMER, "謝謝", vi.fn<typeof fetch>(async () => message("不客氣")))).toBe("HUMAN_HANDOFF");
});

it.skipIf(!enabled)("ownership: taps keep the manager's order when their delivery is delayed (Codex P2)", async () => {
  await ownershipStore();
  const t0 = Date.now() - 120_000;
  // 我來回覆 at t0 and 交還 AI at t0+30s, both delivered late but in order: the customer is back with the AI.
  expect((await tap("take", { at: t0 })).outcome).toBe("TAKEN");
  expect((await tap("return", { at: t0 + 30_000 })).outcome).toBe("RETURNED");
  expect(await openCases()).toHaveLength(0);
  // A later 我來回覆 (t0+60s) delivered after the return was processed still applies; an older one (t0+10s) does not.
  expect((await tap("take", { at: t0 + 10_000 })).outcome).toBe("STALE");
  expect((await tap("take", { at: t0 + 60_000 })).outcome).toBe("TAKEN");
  expect(await openCases()).toHaveLength(1);
});

it.skipIf(!enabled)("ownership: a 交還 AI that found nothing open still outranks an older 我來回覆 delivered after it (Codex P2)", async () => {
  await ownershipStore();
  const t0 = Date.now() - 120_000;
  expect((await tap("return", { at: t0 + 30_000 })).outcome).toBe("ALREADY_AI");
  expect((await tap("take", { at: t0 })).outcome).toBe("STALE");
  expect(await openCases()).toHaveLength(0);
  expect((await tap("take", { at: t0 + 60_000 })).outcome).toBe("TAKEN");
});

it.skipIf(!enabled)("ownership: a back-office 暫緩 after the tap blocks a delayed 我來回覆 (Codex P2)", async () => {
  await ownershipStore();
  const t0 = Date.now() - 120_000;
  expect((await tap("take", { at: t0 })).outcome).toBe("TAKEN");
  // Staff set the case to 暫緩 in the back office (save time, no contact recorded).
  await prisma.digitalButlerLead.updateMany({ where: { storeId: STORE }, data: { status: "PAUSED" } });
  expect((await tap("take", { at: t0 + 30_000 })).outcome).toBe("STALE");
  expect(await openCases()).toHaveLength(0);
});

it.skipIf(!enabled)("ownership: an old 交還 AI never closes a support case the customer opened after the tap (Codex P2)", async () => {
  await ownershipStore();
  const tappedAt = Date.now() - 60_000;
  // The customer asks for a person again after the manager's 交還 AI was tapped (delivered late).
  expect(await handleStoreAiLineText({ storeId: STORE, lineUserId: CUSTOMER, text: "請店長直接打給我", replyToken: "rt", webhookEventId: `evt-${++event}`,
    sourceType: "user", env, transport: scriptedToolTurns([["request_human_support", {}]], message("已轉給門市，店長會盡快聯繫您。", ["tool-human-support"])),
    reply: reply as never, notify: notify as never, channel: { channelAccountId: "dest", messageId: "m-new", occurredAt: new Date() } })).toBe("REPLIED");
  expect((await tap("return", { at: tappedAt })).outcome).toBe("STALE");
  expect(await openCases()).toEqual([expect.objectContaining({ status: "NEW" })]);
});

it.skipIf(!enabled)("ownership: a customer with two open support cases is handed back (and taken over) as a whole (Codex P2)", async () => {
  await ownershipStore();
  const { createHumanSupportCase } = await import("@/server/services/human-support-handoff");
  const { hashDigitalButlerSensitiveValue } = await import("@/lib/digital-butler-crypto");
  const t0 = Date.now() - 120_000;
  // Two guidance conversations each opened a support case for the same customer.
  for (const offset of [0, 1_000])
    await prisma.$transaction((tx) => createHumanSupportCase(tx, { storeId: STORE, provider: "LINE", channelAccountId: "dest", senderId: CUSTOMER,
      senderIdHash: hashDigitalButlerSensitiveValue(CUSTOMER), lead: { status: "NEW", createdAt: new Date(t0 + offset), updatedAt: new Date(t0 + offset) } }));
  expect(await openCases()).toHaveLength(2);
  expect((await tap("take", { at: t0 + 10_000 })).outcome).toBe("TAKEN");
  expect((await openCases()).map((lead) => lead.status)).toEqual(["CONTACTING", "CONTACTING"]);
  expect((await tap("return", { at: t0 + 20_000 })).outcome).toBe("RETURNED");
  // Nothing open is left to keep the AI quiet.
  expect(await openCases()).toHaveLength(0);
});

it.skipIf(!enabled)("ownership: a back-office save landing between the tap's read and its write is never overwritten (Codex P2)", async () => {
  await ownershipStore();
  const t0 = Date.now() - 120_000;
  expect((await tap("take", { at: t0 })).outcome).toBe("TAKEN");
  const { handleOwnershipPostback, ownershipPostbackData } = await import("@/server/services/ai-conversation-ownership");
  // The back office does not take the tap's lock: simulate its save committing right after the tap read the cases.
  const racing = new Proxy(prisma, { get(target, key, receiver) {
    if (key !== "$transaction") return Reflect.get(target, key, receiver);
    return (run: (tx: unknown) => Promise<unknown>) => target.$transaction((tx) => run(new Proxy(tx, { get(txTarget, txKey) {
      if (txKey !== "digitalButlerLead") return Reflect.get(txTarget, txKey);
      return new Proxy(txTarget.digitalButlerLead, { get(leads, method) {
        if (method !== "findMany") return Reflect.get(leads, method);
        return async (args: never) => {
          const found = await leads.findMany(args);
          await prisma.digitalButlerLead.updateMany({ where: { storeId: STORE }, data: { status: "WON" } });
          return found;
        };
      } });
    } })));
  } });
  const result = await handleOwnershipPostback({ storeId: STORE, senderLineUserId: MANAGER, data: ownershipPostbackData("return", STORE, CUSTOMER),
    timestamp: t0 + 30_000, webhookEventId: `pb-${++event}`, channelAccountId: "dest" }, racing as never);
  expect(result.outcome).toBe("STALE");
  // The back office's 已成交 stands; the tap's log says it was not applied.
  expect(await prisma.digitalButlerLead.findMany({ where: { storeId: STORE }, select: { status: true } })).toEqual([{ status: "WON" }]);
  expect(await prisma.digitalButlerExecutionLog.findFirst({ where: { storeId: STORE, eventType: "AI_OWNERSHIP_RETURN" }, select: { outcome: true } }))
    .toEqual({ outcome: "STALE" });
});

it.skipIf(!enabled)("ownership: an old 我來回覆 never claims a request the customer opened after the tap (Codex P2)", async () => {
  await ownershipStore();
  const tappedAt = Date.now() - 60_000;
  expect(await handleStoreAiLineText({ storeId: STORE, lineUserId: CUSTOMER, text: "請店長直接打給我", replyToken: "rt", webhookEventId: `evt-${++event}`,
    sourceType: "user", env, transport: scriptedToolTurns([["request_human_support", {}]], message("已轉給門市，店長會盡快聯繫您。", ["tool-human-support"])),
    reply: reply as never, notify: notify as never, channel: { channelAccountId: "dest", messageId: "m-new", occurredAt: new Date() } })).toBe("REPLIED");
  expect((await tap("take", { at: tappedAt })).outcome).toBe("STALE");
  // The new request stays waiting (its reminder and AUTO hold unchanged); a tap from its own notice takes it.
  expect(await openCases()).toEqual([expect.objectContaining({ status: "NEW" })]);
  expect((await tap("take")).outcome).toBe("TAKEN");
});

it.skipIf(!enabled)("ownership: a committed request supplement survives cancellation of its reply", async () => {
  await ownershipStore();
  const relay = (summary: string, updatesRequestId: string | null) => Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 20 },
    output: [{ type: "function_call", name: "relay_customer_request", call_id: "c1", arguments: JSON.stringify({ authorization: delegatedRelay, category: "OTHER", summary, preferredDate: null, people: null, updatesRequestId }) }] });
  expect(await send(CUSTOMER, "我想改時間", vi.fn<typeof fetch>().mockResolvedValueOnce(relay("想改時間", null))
    .mockResolvedValueOnce(message("已記錄並轉給門市確認", ["tool-customer-request"])))).toBe("REPLIED");
  const request = await prisma.storeCustomerRequest.findFirstOrThrow();
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(relay("改到週五下午", request.id))
    .mockImplementationOnce(async () => { await tap("take"); return message("已更新您的需求並轉給門市確認", ["tool-customer-request"]); });
  expect(await send(CUSTOMER, "改到週五下午", transport)).toBe("HUMAN_HANDOFF");
  expect(scriptedToolOutputs(transport)[0]).toMatchObject({ requestRecorded: true, updated: true });
  expect(reply).toHaveBeenCalledOnce();
  expect(await prisma.storeAiTrialLog.findFirst({ orderBy: { createdAt: "desc" } })).toMatchObject({ outcome: "HELD",
    diagnostics: expect.objectContaining({ takenOverAfterWork: true, heldBeforeSend: true }) });
});

it.skipIf(!enabled)("ownership: the AI's own handover in this turn does not hold back its own reply", async () => {
  await ownershipStore();
  const transport = scriptedToolTurns([["request_human_support", {}]], message("已轉給門市，店長會盡快聯繫您。", ["tool-human-support"]));
  expect(await handleStoreAiLineText({ storeId: STORE, lineUserId: CUSTOMER, text: "請店長直接打給我", replyToken: "rt", webhookEventId: `evt-${++event}`,
    sourceType: "user", env, transport, reply: reply as never, notify: notify as never,
    channel: { channelAccountId: "dest", messageId: "m-own", occurredAt: new Date() } })).toBe("REPLIED");
  expect(replies.at(-1)!.text).toContain("已轉給門市");
  expect(await openCases()).toEqual([expect.objectContaining({ status: "NEW" })]);
});

it.skipIf(!enabled)("ownership: after its own handover the AI still stops writing once a manager takes over (Codex P2)", async () => {
  await ownershipStore();
  const relay = (summary: string) => Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 20 }, output: [{ type: "function_call",
    name: "relay_customer_request", call_id: `c-${summary}`, arguments: JSON.stringify({ authorization: delegatedRelay, category: "OTHER", summary, preferredDate: null, people: null, updatesRequestId: null }) }] });
  const handover = () => Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 20 }, output: [{ type: "function_call",
    name: "request_human_support", call_id: "c-h", arguments: "{}" }] });
  const run = (transport: ReturnType<typeof vi.fn<typeof fetch>>, messageId: string) => handleStoreAiLineText({ storeId: STORE, lineUserId: CUSTOMER,
    text: "請店長聯繫我，也幫我轉達想改時間", replyToken: "rt", webhookEventId: `evt-${++event}`, sourceType: "user", env, transport,
    reply: reply as never, notify: notify as never, channel: { channelAccountId: "dest", messageId, occurredAt: new Date() } });
  // Nobody acts on the case: the write after its own handover runs.
  const free = vi.fn<typeof fetch>().mockResolvedValueOnce(handover()).mockResolvedValueOnce(relay("想改時間"))
    .mockResolvedValueOnce(message("已轉給門市，也已轉達改時間。", ["tool-human-support"]));
  expect(await run(free, "m-free")).toBe("REPLIED");
  expect(await prisma.storeCustomerRequest.count()).toBe(1);
  // The manager taps 我來回覆 after the handover, while the model is still working: the next write does not run,
  // and the unsent handover confirmation is cancelled.
  await prisma.digitalButlerLead.updateMany({ where: { storeId: STORE }, data: { status: "PAUSED" } });
  const taken = vi.fn<typeof fetch>().mockResolvedValueOnce(handover())
    .mockImplementationOnce(async () => { await tap("take"); return relay("想改到週六"); })
    .mockResolvedValueOnce(message("已轉給門市，店長會盡快聯繫您。", ["tool-human-support"]));
  expect(await run(taken, "m-taken")).toBe("HUMAN_HANDOFF");
  expect(scriptedToolOutputs(taken)[1]).toMatchObject({ executed: false, error: "HUMAN_TOOK_OVER" });
  expect(await prisma.storeCustomerRequest.count()).toBe(1);
  expect(reply).toHaveBeenCalledOnce();
});

it.skipIf(!enabled)("ownership: AUTO resumes an explicit takeover after the configured idle interval", async () => {
  await ownershipStore();
  await setHandoff("AUTO", 30);
  expect((await tap("take", { at: Date.now() - 29 * 60_000 })).outcome).toBe("TAKEN");
  const transport = vi.fn<typeof fetch>(async () => message("您好"));
  expect(await send(CUSTOMER, "請問週六營業到幾點？", transport)).toBe("HUMAN_HANDOFF");
  expect(transport).not.toHaveBeenCalled();
  await prisma.$executeRawUnsafe(`UPDATE "DigitalButlerLead" SET "updatedAt"=now()-interval '31 minutes', "lastContactedAt"=now()-interval '31 minutes'`);
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  await prisma.storeAiConversation.update({ where: { scopeKey: storeAiScopeKey(STORE, CUSTOMER) }, data: {
    state: { recent: [], session: { turn: 0 }, turns: 0, lastCustomerAt: Date.now() - 31 * 60_000 } } });
  expect(await send(CUSTOMER, "請問週日呢？", transport)).toBe("REPLIED");
  expect(reply).toHaveBeenCalledOnce();
});


it.skipIf(!enabled)("ownership: returning immediately does not revive a reply drafted before takeover", async () => {
  await ownershipStore();
  const transport = vi.fn<typeof fetch>(async () => {
    expect((await tap("take")).outcome).toBe("TAKEN");
    expect((await tap("return")).outcome).toBe("RETURNED");
    return message("舊回覆");
  });
  expect(await send(CUSTOMER, "週六營業到幾點？", transport)).toBe("HUMAN_HANDOFF");
  expect(reply).not.toHaveBeenCalled();
  expect(await send(CUSTOMER, "週日營業到幾點？", vi.fn<typeof fetch>(async () => message("新回覆")))).toBe("REPLIED");
  expect(replies.map((item) => item.text)).toEqual(["新回覆"]);
});

it.skipIf(!enabled)("LINE text collection: a customer's short messages reach one model turn in LINE order", async () => {
  await ownershipStore();
  const transport = vi.fn<typeof fetch>(async (_url, options) => {
    const question = aiRequestData(options?.body).question;
    return question.startsWith("可以直接去嗎")
      ? message("請先確認同行的名額。") : message("您好。");
  });
  const at = Date.now();
  const inbound = (lineUserId: string, messageId: string, text: string, order: number) =>
    handleStoreAiLineText({ storeId: STORE, lineUserId, text, replyToken: messageId, webhookEventId: messageId,
      collectText: true, sourceType: "user", env, transport, reply: reply as never, loading: loading as never,
      channel: { channelAccountId: "dest", messageId, occurredAt: new Date(at + order) } });
  const outcomes = await Promise.all([
    inbound(CUSTOMER, "batch-2", "因為我現在還在上班", 1),
    inbound(CUSTOMER, "batch-1", "可以直接去嗎", 0),
    inbound(CUSTOMER, "batch-3", "沒辦法一直用手機", 2),
    inbound(`U${"d".repeat(32)}`, "other-1", "另一位顧客的問題", 1),
  ]);
  expect(outcomes.slice(0, 3).sort()).toEqual(["COALESCED", "COALESCED", "REPLIED"]);
  expect(outcomes[3]).toBe("REPLIED");
  expect(transport.mock.calls.map((call) => aiRequestData(call[1]?.body).question).sort())
    .toEqual(["另一位顧客的問題", "可以直接去嗎\n因為我現在還在上班\n沒辦法一直用手機"]);
  expect(await inbound(CUSTOMER, "batch-2", "因為我現在還在上班", 1)).toBe("COALESCED");
  expect(reply).toHaveBeenCalledTimes(2);
});

it.skipIf(!enabled)("LINE text collection: a manager can take over during collection before any model work or reply", async () => {
  await ownershipStore();
  const transport = vi.fn<typeof fetch>();
  const incoming = handleStoreAiLineText({ storeId: STORE, lineUserId: CUSTOMER, text: "今天可以到店嗎", replyToken: "rt",
    webhookEventId: "during-collection", collectText: true, sourceType: "user", env, transport,
    reply: reply as never, loading: loading as never, channel: { channelAccountId: "dest", messageId: "during-collection", occurredAt: new Date() } });
  await vi.waitFor(async () => expect(await prisma.storeAiConversation.count({ where: { storeId: STORE } })).toBe(1));
  expect((await tap("take")).outcome).toBe("TAKEN");
  expect(await incoming).toBe("HUMAN_HANDOFF");
  expect(transport).not.toHaveBeenCalled();
  expect(reply).not.toHaveBeenCalled();
});

it.skipIf(!enabled).each([
  ["鋼琴課改到週三下午三點嗎？", "好", "請問是下週三嗎？"],
  ["要續十堂瑜珈課嗎？", "好啊", "想先了解十堂方案的費用嗎？"],
  ["週六的活動想參加嗎？", "我要兩位", "請問是上午場嗎？"],
  ["上次服務後睡得好嗎？", "還是不好睡", "您希望店長再與您聊聊嗎？"],
  ["需要取消這次美容預約嗎？", "對", "請問是週五那一筆嗎？"],
  ["兩位都可以在 16:00 到店", "那我跟姐姐一起過去嗎？", "依門市確認，您可以一起到店。"],
  ["12/18（五）下午 4 點加開一個蒸足時段，你方便嗎？", "可以喔", "請問您想預約幾位？"],
])("manual LINE reply: a confirmed staff reply becomes AI context after hand-back: %s", async (text, response, answer) => {
  await ownershipStore();
  const { sendStoreAiManualReply } = await import("@/server/services/store-ai-manual-reply");
  const { randomUUID } = await import("node:crypto");
  const push = vi.fn<typeof import("@/lib/line").pushMessage>(async () => ({ success: true }));
  const input = { storeId: STORE, customer: CUSTOMER, actor: "owner-u", requestId: randomUUID(), text };
  expect(await sendStoreAiManualReply(input, prisma, push)).toBe("NOT_TAKEN");
  expect(push).not.toHaveBeenCalled();
  expect((await tap("take")).outcome).toBe("TAKEN");
  expect(await sendStoreAiManualReply(input, prisma, push)).toBe("SENT");
  expect(await sendStoreAiManualReply(input, prisma, push)).toBe("SENT");
  expect(push).toHaveBeenCalledOnce();
  expect(push).toHaveBeenCalledWith(STORE, CUSTOMER, [{ type: "text", text: input.text }], input.requestId, expect.any(Number), { format: "native-text" });
  expect((await tap("return")).outcome).toBe("RETURNED");
  const model = vi.fn<typeof fetch>(async () => message(answer));
  expect(await send(CUSTOMER, response, model)).toBe("REPLIED");
  expect(aiRequestInstructions(model.mock.calls[0][1]?.body)).toContain("先核對現況，依權限與確認流程接續");
  expect(aiRequestData(model.mock.calls[0][1]?.body).approvedKnowledge).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: "store-manual-replies", text: expect.stringContaining(input.text) }),
  ]));
});

it.skipIf(!enabled).each(["delayed", "unknown quote"])("manual LINE reply: no unrelated proposal on %s", async (scenario) => {
  await ownershipStore();
  const { sendStoreAiManualReply } = await import("@/server/services/store-ai-manual-reply");
  const { randomUUID } = await import("node:crypto");
  const earlier = new Date(Date.now() - 60_000);
  expect((await tap("take")).outcome).toBe("TAKEN");
  const input = { storeId: STORE, customer: CUSTOMER, actor: "owner-u", requestId: randomUUID(), text: "改到星期三嗎？" };
  expect(await sendStoreAiManualReply(input, prisma, async () => ({ success: true }))).toBe("SENT");
  expect((await tap("return")).outcome).toBe("RETURNED");
  const transport = vi.fn<typeof fetch>(async () => message("請問您想改哪一堂課？"));
  await handleStoreAiLineText({ storeId: STORE, lineUserId: CUSTOMER, text: "可以改嗎？", replyToken: "rt",
    webhookEventId: randomUUID(), sourceType: "user", env, transport, reply: reply as never, loading: loading as never,
    channel: { channelAccountId: "dest", messageId: "321", occurredAt: scenario === "delayed" ? earlier : new Date(),
      ...(scenario === "unknown quote" ? { quotedMessageId: "999" } : {}) } });
  expect(transport).toHaveBeenCalled();
  expect(JSON.stringify(aiRequestData(transport.mock.calls[0][1]?.body))).not.toContain(input.text);
});

it.skipIf(!enabled)("manual LINE reply: staff sends reset AUTO idle and pending sends keep the AI held", async () => {
  await ownershipStore();
  await setHandoff("AUTO", 30);
  expect((await tap("take", { at: Date.now() - 31 * 60_000 })).outcome).toBe("TAKEN");
  const { sendStoreAiManualReply } = await import("@/server/services/store-ai-manual-reply");
  const { humanSupportHold } = await import("@/server/services/store-ai-line");
  const { randomUUID } = await import("node:crypto");
  const sendInput = { storeId: STORE, customer: CUSTOMER, actor: "owner-u", requestId: randomUUID(), text: "兩位一起來" };
  const push = vi.fn<typeof import("@/lib/line").pushMessage>(async () => ({ success: true }));
  expect(await sendStoreAiManualReply(sendInput, prisma, push)).toBe("SENT");
  expect(await humanSupportHold(STORE, CUSTOMER, { resume: "AUTO", idleMinutes: 30 }, null)).toBe(true);
  expect(await humanSupportHold(STORE, CUSTOMER, { resume: "AUTO", idleMinutes: 30 }, null, prisma, Date.now() + 31 * 60_000)).toBe(false);
  expect(await sendStoreAiManualReply({ ...sendInput, requestId: randomUUID() }, prisma,
    vi.fn<typeof import("@/lib/line").pushMessage>(async () => ({ success: false })))).toBe("PENDING");
  expect(await humanSupportHold(STORE, CUSTOMER, { resume: "AUTO", idleMinutes: 30 }, null, prisma, Date.now() + 31 * 60_000)).toBe(true);
});

it.skipIf(!enabled)("manual LINE reply: confirmation loss retains the same retry key and holds hand-back", async () => {
  await ownershipStore();
  const { sendStoreAiManualReply } = await import("@/server/services/store-ai-manual-reply");
  const { randomUUID } = await import("node:crypto");
  const push = vi.fn<typeof import("@/lib/line").pushMessage>()
    .mockResolvedValueOnce({ success: false }).mockResolvedValueOnce({ success: true });
  const input = { storeId: STORE, customer: CUSTOMER, actor: "owner-u", requestId: randomUUID(), text: "可以到店" };
  expect((await tap("take")).outcome).toBe("TAKEN");
  expect(await sendStoreAiManualReply(input, prisma, push)).toBe("PENDING");
  expect((await tap("return")).outcome).toBe("REPLY_PENDING");
  expect(await sendStoreAiManualReply({ ...input, requestId: randomUUID() }, prisma, push)).toBe("PENDING");
  expect(await sendStoreAiManualReply(input, prisma, push)).toBe("SENT");
  expect(push.mock.calls.map((call) => call[3])).toEqual([input.requestId, input.requestId]);
  expect((await tap("return")).outcome).toBe("RETURNED");
});

it.skipIf(!enabled)("ownership: buttons ride only on notices of a store whose AI answers LINE", async () => {
  await ownershipStore();
  const { ownershipButtonsFor } = await import("@/server/services/ai-conversation-ownership");
  const buttons = await ownershipButtonsFor(STORE, CUSTOMER);
  expect(buttons?.map((b) => b.label)).toEqual(["我來回覆", "交還 AI"]);
  expect(JSON.stringify(buttons)).not.toContain(CUSTOMER);
  expect(await ownershipButtonsFor(STORE, null)).toBeUndefined();
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { enabled: false } });
  expect(await ownershipButtonsFor(STORE, CUSTOMER)).toBeUndefined();
});

// E: the 22:00 report and the next 09:00 digest end to end with a mocked LINE API: one notification per recipient a day,
// never sent twice, a failed send retried once with LINE's retry key, and the digest reaching whoever the report did not.
it.skipIf(!enabled)("E: the daily job sends one report a day, retries a failed send once and never sends it twice", async () => {
  const { runDailyActionDigest, runStoreManagerReports } = await import("@/server/services/daily-action-digest");
  const { addTaiwanDuration, parseTaipeiDateTime } = await import("@/lib/date-utils");
  await seed();
  const today = toLocalDateStr(), tomorrow = addTaiwanDuration(today, 1, "DAY");
  const evening = parseTaipeiDateTime(today, "22:00")!, morning = parseTaipeiDateTime(tomorrow, "09:00")!;
  await prisma.transaction.create({ data: { storeId: STORE, revenueStaffId: "staff-1", customerId: "cust-a", transactionType: "PACKAGE_PURCHASE", amount: 5591,
    paymentMethod: "TRANSFER", paymentStatus: "PENDING", createdAt: new Date(evening.getTime() - 30 * 3_600_000) } as never });
  await prisma.storeLineNotificationRecipient.createMany({ data: [
    // No switch: the owner's former switch was never turned on; the linked account alone decides.
    { id: "r-owner", storeId: STORE, displayName: "店長", roleLabel: "店長", lineUserId: "U-owner", staffId: "staff-1", isActive: true, preferences: { digest: true } },
    // Not linked to a back-office account: the 精簡版 (counts only), which replaces its digest the same way.
    { id: "r-digest", storeId: STORE, displayName: "櫃台", roleLabel: "店員", lineUserId: "U-desk", isActive: true, preferences: { digest: true } },
  ] as never });
  let failOwner = 1;
  const pushes: { to: string; body: string; retryKey: string | null }[] = [];
  const push = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    const body = String((init as RequestInit).body ?? "");
    const to = (JSON.parse(body) as { to: string }).to;
    pushes.push({ to, body, retryKey: new Headers((init as RequestInit).headers).get("X-Line-Retry-Key") });
    if (to === "U-owner" && failOwner-- > 0) return new Response("{}", { status: 500 });
    return Response.json({});
  });
  try {
    const first = await runStoreManagerReports(evening);
    expect(first.failed).toBe(0);
    const toOwner = pushes.filter((p) => p.to === "U-owner");
    // The first push failed and was retried once with the same LINE retry key (no duplicate on LINE's side).
    expect(toOwner).toHaveLength(2);
    expect(toOwner[0].retryKey).toBeTruthy();
    expect(toOwner[1].retryKey).toBe(toOwner[0].retryKey);
    expect(toOwner[1].body).toContain("AI 數位店長日報");
    expect(toOwner[1].body).toContain("王小明｜待確認付款 NT$5,591（轉帳）（超過 24 小時）");
    expect(toOwner[1].body).toContain("核對入帳款項後確認收款");
    const toDesk = pushes.filter((p) => p.to === "U-desk");
    expect(toDesk).toHaveLength(1);
    expect(toDesk[0].body).toContain("待確認付款 1 筆");
    expect(toDesk[0].body).not.toMatch(/王小明|NT\$|營收/);
    // A second 22:00 run on the same day sends nothing again.
    pushes.length = 0;
    await runStoreManagerReports(evening);
    expect(pushes).toHaveLength(0);

    // The log is stamped by the database clock; the real job writes it at 22:00 (this test may run earlier in the day).
    await prisma.managerNotificationLog.updateMany({ where: { storeId: STORE }, data: { createdAt: evening } });
    // 09:00 the next morning: both reports reached them, so no digest for either.
    await runDailyActionDigest(morning);
    expect(pushes).toHaveLength(0);
    const logs = await prisma.managerNotificationLog.findMany({ where: { storeId: STORE }, select: { recipientId: true, type: true, status: true } });
    expect(logs.filter((l) => l.recipientId === "r-owner")).toEqual([{ recipientId: "r-owner", type: "STORE_MANAGER_REPORT", status: "SENT" }]);
    expect(logs.filter((l) => l.recipientId === "r-digest")).toEqual([{ recipientId: "r-digest", type: "STORE_MANAGER_REPORT", status: "SENT" }]);
    pushes.length = 0;
    await runDailyActionDigest(morning);
    expect(pushes).toHaveLength(0);

    // A report that failed for good the night before leaves the digest in place (the fallback) the morning after; the
    // desk had no report that night (its report is for the night before) and gets its digest too.
    await prisma.managerNotificationLog.updateMany({ where: { recipientId: "r-owner" }, data: { status: "FAILED" } });
    const after = parseTaipeiDateTime(addTaiwanDuration(tomorrow, 1, "DAY"), "09:00")!;
    await prisma.managerNotificationLog.updateMany({ where: { recipientId: "r-owner" }, data: { eventKey: `store-manager-report:${STORE}:${tomorrow}` } });
    pushes.length = 0;
    await runDailyActionDigest(after);
    expect(pushes.map((p) => p.to).sort()).toEqual(["U-desk", "U-owner"]);
  } finally {
    push.mockRestore();
  }
});

// Context awareness (2026-12-05): what the AI sees as reliable facts apart from clues, and nothing lost while a person
// holds the conversation. Requests are read from the model call (the AI's sources), never from a reply.
const requestText = (transport: ReturnType<typeof vi.fn>, call = -1) => String((transport.mock.calls.at(call)?.[1] as RequestInit | undefined)?.body ?? "");

it.skipIf(!enabled)("messages while a person holds the conversation are kept (no reply, task or notice) and known once it is back", async () => {
  await seed();
  await supportCase("CONTACTING");
  const transport = vi.fn<typeof fetch>(async () => message("好的，我幫您看週三的時段。"));
  expect(await send("U-linked", "我週二那堂想改到週三同一時間", transport)).toBe("HUMAN_HANDOFF");
  expect(await send("U-linked", "還有可以帶小孩嗎", transport)).toBe("HUMAN_HANDOFF");
  expect(transport).not.toHaveBeenCalled();
  expect(replies).toHaveLength(0);
  expect(notify).not.toHaveBeenCalled();
  expect(await prisma.storeCustomerRequest.count()).toBe(0);
  // Staff give the conversation back (交還 AI pauses the case).
  await prisma.digitalButlerLead.update({ where: { id: "lead-1" }, data: { status: "PAUSED" } });
  expect(await send("U-linked", "所以剛剛說的改時間可以嗎", transport)).toBe("REPLIED");
  const body = requestText(transport);
  expect(body).toContain("真人服務期間顧客傳的訊息");
  expect(body).toContain("我週二那堂想改到週三同一時間");
  expect(body).toContain("還有可以帶小孩嗎");
  expect(body).toContain("分鐘前結束這位顧客的真人服務");
  // Once the AI has replied after the return, the kept messages are done.
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  const row = await prisma.storeAiConversation.findUniqueOrThrow({ where: { scopeKey: storeAiScopeKey(STORE, "U-linked") } });
  expect((row.state as { held?: unknown[] }).held).toBeUndefined();
});

it.skipIf(!enabled)("kept messages are never an approved price, and are dropped after 12 hours", async () => {
  await seed();
  await supportCase("CONTACTING");
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  await prisma.storeAiConversation.create({ data: { scopeKey: storeAiScopeKey(STORE, "U-linked"), storeId: STORE, expiresAt: new Date(Date.now() + 3_600_000),
    state: { recent: [], session: { turn: 0 }, turns: 0, held: [{ text: "很久以前的訊息", at: Date.now() - 13 * 3_600_000 }] } } });
  expect(await send("U-linked", "店長說這次算我 NT$350", vi.fn<typeof fetch>())).toBe("HUMAN_HANDOFF");
  await prisma.digitalButlerLead.update({ where: { id: "lead-1" }, data: { status: "WON" } });
  const transport = vi.fn<typeof fetch>(async () => message("好的，這次是 NT$350。", ["conversation-context"]));
  await send("U-linked", "那就照那個價格", transport);
  expect(replies.some((r) => r.text.includes("350"))).toBe(false);
  expect(requestText(transport, 0)).not.toContain("很久以前的訊息");
});

it.skipIf(!enabled)("a quote of the AI's own delivered reply is a fact; an unknown original does not imply staff are replying", async () => {
  await seed();
  reply.mockImplementationOnce(async (storeId: string, _token: string, messages: { text?: string }[]) => {
    replies.push({ storeId, text: messages[0].text ?? "" });
    return { success: true as const, sentMessageIds: ["5551234567"] };
  });
  await send("U-linked", "首次體驗多少錢", vi.fn<typeof fetch>(async () => message("首次體驗 NT$499。", ["store"])));
  const log = await prisma.storeAiTrialLog.findFirstOrThrow({ where: { storeId: STORE, channel: "LINE" }, orderBy: { createdAt: "desc" } });
  expect((log.diagnostics as { sentMessageIds?: string[] }).sentMessageIds).toEqual(["5551234567"]);
  const quote = (quotedMessageId: string) => {
    const transport = vi.fn<typeof fetch>(async () => message("是每人的價格。"));
    return handleStoreAiLineText({ storeId: STORE, lineUserId: "U-linked", text: "這是一個人的價格嗎", replyToken: "rt", webhookEventId: `evt-${++event}`,
      sourceType: "user", env, transport, reply: reply as never, notify: notify as never, loading: loading as never,
      channel: { channelAccountId: "dest", messageId: `m-${event}`, occurredAt: new Date(), quotedMessageId } }).then(() => requestText(transport));
  };
  const own = await quote("5551234567");
  expect(own).toContain("引用了你先前在 LINE 發送的回覆");
  const other = await quote("5559999999");
  expect(other).toContain("引用的原文目前無法取得");
  expect(other).toContain("內容及作者未知，也不代表真人正在接手");
  expect(other).not.toContain("可 wait 由門市回覆");
  // Another store's AI reply with the same id is not this store's.
  expect(await (await import("@/server/services/store-ai-conversation-context")).quotedMessageSource("other-store", "5551234567")).toBe("OTHER");
});

it.skipIf(!enabled)("quote: the exact confirmed staff reply reaches the model after hand-back, with tenant and customer isolation", async () => {
  await ownershipStore();
  const { sendStoreAiManualReply } = await import("@/server/services/store-ai-manual-reply");
  const { readStoreAiLineQuote } = await import("@/server/services/store-ai-line-quotes");
  const { randomUUID } = await import("node:crypto");
  const id = "644201183141429850", text = "收到，已登記參加12/13活動，很開心一起來玩。";
  expect((await tap("take")).outcome).toBe("TAKEN");
  expect(await sendStoreAiManualReply({ storeId: STORE, customer: CUSTOMER, actor: "owner-u", requestId: randomUUID(), text }, prisma,
    vi.fn(async () => ({ success: true, sentMessageIds: [id] })))).toBe("SENT");
  expect((await tap("return")).outcome).toBe("RETURNED");
  // The short dialogue window is gone; quotation still retrieves this exact delivered message.
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  await prisma.storeAiConversation.deleteMany({ where: { scopeKey: storeAiScopeKey(STORE, CUSTOMER) } });
  const model = vi.fn<typeof fetch>(async () => message("收到，我請門市協助確認這次活動登記。"));
  expect(await handleStoreAiLineText({ storeId: STORE, lineUserId: CUSTOMER, text: "我本週臨時要回娘家一趟無法過去了", replyToken: "rt",
    webhookEventId: `evt-${++event}`, sourceType: "user", env, transport: model, reply: reply as never, notify: notify as never,
    channel: { channelAccountId: "dest", messageId: "644201183141429851", occurredAt: new Date(), quotedMessageId: id } })).toBe("REPLIED");
  const source = aiRequestData(model.mock.calls[0][1]?.body).approvedKnowledge.find((s: { id: string }) => s.id === "conversation-context");
  expect(source?.text).toContain(text);
  expect(source?.text).toContain("引用的原文（門市人員）");
  expect(source?.text).not.toContain("你看不到它的內容");
  expect(await readStoreAiLineQuote(STORE, "different-customer", id)).toBeNull();
  expect(await readStoreAiLineQuote("other-store", CUSTOMER, id)).toBeNull();
  expect(await readStoreAiLineQuote(STORE, CUSTOMER, "644201183141429851")).toEqual({ speaker: "user", text: "我本週臨時要回娘家一趟無法過去了" });
});

it.skipIf(!enabled)("quote: long customer text remains quotable, but an unsent receipt is never processed on redelivery", async () => {
  await seed();
  const { readStoreAiLineQuote, forgetStoreAiLineQuote } = await import("@/server/services/store-ai-line-quotes");
  const model = vi.fn<typeof fetch>();
  const input = { storeId: STORE, lineUserId: "U-linked", text: "長訊息原文".repeat(1000), replyToken: "rt",
    webhookEventId: `evt-${++event}`, sourceType: "user", env, transport: model,
    channel: { channelAccountId: "dest", messageId: "644201183141429852", occurredAt: new Date() } };
  expect(await handleStoreAiLineText(input)).toBe("NOT_SERVING");
  expect((await readStoreAiLineQuote(STORE, "U-linked", input.channel.messageId))?.text).toBe(input.text);
  await forgetStoreAiLineQuote(STORE, "U-linked", input.channel.messageId);
  expect(await handleStoreAiLineText({ ...input, text: "重送的舊訊息", webhookEventId: `evt-${++event}` })).toBe("NOT_SERVING");
  expect(model).not.toHaveBeenCalled();
  expect(await readStoreAiLineQuote(STORE, "U-linked", input.channel.messageId)).toBeNull();
});

it.skipIf(!enabled)("quote: a customer can quote their own newly received message through the full LINE runner", async () => {
  await seed();
  const original = "我想了解竹北店目前的優惠內容。";
  const model = vi.fn<typeof fetch>(async () => message("請問想了解哪方面的內容？"));
  const turn = (text: string, messageId: string, quotedMessageId?: string) => handleStoreAiLineText({
    storeId: STORE, lineUserId: "U-linked", text, replyToken: "rt", webhookEventId: `evt-${++event}`,
    sourceType: "user", env, transport: model, reply: reply as never, notify: notify as never,
    channel: { channelAccountId: "dest", messageId, occurredAt: new Date(), quotedMessageId } });
  expect(await turn(original, "644201183141429878")).toBe("REPLIED");
  expect(await turn("這個有嗎", "644201183141429879", "644201183141429878")).toBe("REPLIED");
  const context = aiRequestData(model.mock.calls.at(-1)?.[1]?.body).approvedKnowledge.find((s: { id: string }) => s.id === "conversation-context")!.text;
  expect(context).toContain(`引用的原文（顧客）：${JSON.stringify(original)}`);
  const log = await prisma.storeAiTrialLog.findFirstOrThrow({ where: { storeId: STORE }, orderBy: { createdAt: "desc" } });
  expect((log.diagnostics as { quotedMessage: unknown }).quotedMessage).toEqual({ found: true, speaker: "user" });
});

for (const speaker of ["user", "assistant", "staff"] as const) it.skipIf(!enabled)(
  `quote wait: ${speaker} reference survives into a later follow-up, without copying plaintext or ignoring unsend`, async () => {
    await seed();
    const { rememberStoreAiLineQuote, forgetStoreAiLineQuote } = await import("@/server/services/store-ai-line-quotes");
    const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
    const id = "644201183141429860", original = `來源-${speaker}：想問目前的優惠內容。${"中".repeat(250)}不應複製的尾端`;
    await rememberStoreAiLineQuote({ storeId: STORE, customer: "U-linked", messageId: id, speaker, text: original });
    // Seed a different recent topic: the outstanding quote must be available independently of recent dialogue.
    await send("U-linked", "今天幾點關門", vi.fn<typeof fetch>(async () => message("今晚八點半關門。")));
    const waiting = () => Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 20 },
      output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ action: "wait", answer: "", sourceIds: [], simulatedAction: "none" }) }] }] });
    const model = vi.fn<typeof fetch>(async () => waiting());
    const before = replies.length;
    expect(await handleStoreAiLineText({ storeId: STORE, lineUserId: "U-linked", text: "這個有嗎", replyToken: "rt",
      webhookEventId: `evt-${++event}`, sourceType: "user", env, transport: model, reply: reply as never, notify: notify as never,
      channel: { channelAccountId: "dest", messageId: "644201183141429861", occurredAt: new Date(), quotedMessageId: id } })).toBe("WAITED");
    expect(replies).toHaveLength(before);
    const key = storeAiScopeKey(STORE, "U-linked");
    const row = await prisma.storeAiConversation.findUniqueOrThrow({ where: { scopeKey: key } });
    expect((row.state as { unanswered: unknown[] }).unanswered).toEqual([{ text: "這個有嗎", at: expect.any(Number), quotedMessageId: id }]);
    expect(JSON.stringify(row.state)).not.toContain(original);
    expect(JSON.stringify(row.state)).not.toContain("不應複製的尾端");

    // This next event has no quote of its own; only the pending reference can supply the original subject.
    expect(await send("U-linked", "？", model)).toBe("WAITED");
    const context = aiRequestData(model.mock.calls.at(-1)?.[1]?.body).approvedKnowledge.find((s: { id: string }) => s.id === "conversation-context")!.text;
    expect(context).toContain(original.slice(0, 200));
    expect(context).toContain(`引用節錄〔${{ user: "顧客", assistant: "AI", staff: "門市人員" }[speaker]}〕`);
    expect(context).not.toContain("不應複製的尾端");
    expect(context).not.toContain("可 wait");
    expect(context).toContain("尚未回覆的需求、最近話題");
    // Delete only the scoped quote. The subsequent follow-up must respect the tombstone, not a cached copy.
    await forgetStoreAiLineQuote(STORE, "U-linked", id);
    expect(await send("U-linked", "再確認一下", model)).toBe("WAITED");
    const afterUnsend = aiRequestData(model.mock.calls.at(-1)?.[1]?.body).approvedKnowledge.find((s: { id: string }) => s.id === "conversation-context")!.text;
    expect(afterUnsend).not.toContain(original.slice(0, 200));
    expect(afterUnsend).toContain("這則有引用，但原文目前無法取得");
  });

it.skipIf(!enabled)("quote wait: an unknown author remains unknown on the next turn, never a signal to wait for staff", async () => {
  await seed();
  const waiting = () => Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 20 },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ action: "wait", answer: "", sourceIds: [], simulatedAction: "none" }) }] }] });
  const model = vi.fn<typeof fetch>(async () => waiting());
  await handleStoreAiLineText({ storeId: STORE, lineUserId: "U-linked", text: "這個有嗎", replyToken: "rt",
    webhookEventId: `evt-${++event}`, sourceType: "user", env, transport: model, reply: reply as never, notify: notify as never,
    channel: { channelAccountId: "dest", messageId: "644201183141429871", occurredAt: new Date(), quotedMessageId: "644201183141429870" } });
  const first = aiRequestText(model.mock.calls[0][1]?.body);
  expect(first).toContain("需要原文才能回答時簡短請顧客補充");
  expect(first).not.toContain("可 wait 由門市回覆");
  await send("U-linked", "？", model);
  const next = aiRequestData(model.mock.calls.at(-1)?.[1]?.body).approvedKnowledge.find((s: { id: string }) => s.id === "conversation-context")!.text;
  expect(next).toContain("這個有嗎");
  expect(next).toContain("這則有引用，但原文目前無法取得；內容及作者未知");
  expect(next).not.toContain("可 wait");
});

it.skipIf(!enabled)("after a wait, kept messages live until the newest one's own 12 hours (Codex P2)", async () => {
  await seed();
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  const key = storeAiScopeKey(STORE, "U-linked");
  await prisma.storeAiConversation.create({ data: { scopeKey: key, storeId: STORE, expiresAt: new Date(Date.now() + 3_600_000),
    state: { recent: [], session: { turn: 0 }, turns: 0, held: [{ text: "早上的訊息", at: Date.now() - 7 * 3_600_000 }, { text: "剛才的訊息", at: Date.now() - 3_600_000 }] } } });
  const wait = Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 20 },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ action: "wait", answer: "", sourceIds: [], simulatedAction: "none" }) }] }] });
  expect(await send("U-linked", "好", vi.fn<typeof fetch>(async () => wait))).toBe("WAITED");
  const row = await prisma.storeAiConversation.findUniqueOrThrow({ where: { scopeKey: key } });
  expect(row.expiresAt.getTime()).toBeGreaterThan(Date.now() + 10 * 3_600_000);
  expect((row.state as { held?: { text: string }[] }).held?.map((m) => m.text)).toEqual(["早上的訊息", "剛才的訊息"]);
});

it.skipIf(!enabled)("presence: an unread image and a waited message are told as unanswered (a fact, with a clue), cleared after a reply", async () => {
  await seed();
  const knowledgeOf = (t: { mock: { calls: unknown[][] } }, i: number) =>
    aiRequestData(JSON.parse(String((t.mock.calls[i][1] as RequestInit | undefined)?.body))).approvedKnowledge as { id: string; text: string }[];
  // Image reading off: no model call, no reply, but the AI remembers it did not answer.
  const none = vi.fn<typeof fetch>(async () => message("不應呼叫"));
  const repliesBefore = replies.length;
  expect(await sendImage("U-linked", none, { env: { STORE_AI_IMAGE_CUSTOMER_DAILY: "0" } })).toBe("NOT_SERVING");
  expect(none).not.toHaveBeenCalled();
  expect(replies).toHaveLength(repliesBefore);
  const wait = Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 20 },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ action: "wait", answer: "", sourceIds: [], simulatedAction: "none" }) }] }] });
  const first = vi.fn<typeof fetch>(async () => wait);
  expect(await send("U-linked", "欸 我老公填的呀", first)).toBe("WAITED");
  const ctx1 = knowledgeOf(first, 0).find((s) => s.id === "conversation-context")!.text;
  expect(ctx1).toMatch(/你沒有回覆：\d{2}:\d{2}「（傳來一張圖片，你沒有讀取）」/);
  expect(ctx1).toContain("只有你曾選擇等待，不表示真人正在處理");
  expect(ctx1).not.toContain("可 wait");
  const second = vi.fn<typeof fetch>(async () => message("首次體驗 NT$499。"));
  expect(await send("U-linked", "首次體驗多少錢？", second)).toBe("REPLIED");
  const ctx2 = knowledgeOf(second, 0).find((s) => s.id === "conversation-context")!.text;
  expect(ctx2).toContain("（傳來一張圖片，你沒有讀取）");
  expect(ctx2).toContain("「欸 我老公填的呀」");
  // After a reply nothing is unanswered: no context source at all.
  const third = vi.fn<typeof fetch>(async () => message("週日公休。"));
  expect(await send("U-linked", "週日有開嗎", third)).toBe("REPLIED");
  expect(knowledgeOf(third, 0).some((s) => s.id === "conversation-context")).toBe(false);
  // AI switched off: an image is not remembered (nothing about a customer is kept when the AI does not serve).
  await prisma.storeAiButlerSetting.updateMany({ where: { storeId: STORE }, data: { enabled: false } });
  expect(await sendImage("U-other", none, { env: { STORE_AI_IMAGE_CUSTOMER_DAILY: "0" } })).toBe("NOT_SERVING");
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  expect(await prisma.storeAiConversation.findUnique({ where: { scopeKey: storeAiScopeKey(STORE, "U-other") } })).toBeNull();
});

it.skipIf(!enabled)("presence: with image reading off, an image while a person holds the conversation stays held (not unanswered)", async () => {
  await seed();
  await supportCase("CONTACTING");
  const none = vi.fn<typeof fetch>(async () => message("不應呼叫"));
  expect(await sendImage("U-linked", none, { env: { STORE_AI_IMAGE_CUSTOMER_DAILY: "0" } })).toBe("HUMAN_HANDOFF");
  expect(none).not.toHaveBeenCalled();
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  const row = await prisma.storeAiConversation.findUniqueOrThrow({ where: { scopeKey: storeAiScopeKey(STORE, "U-linked") } });
  const state = row.state as { held?: { text: string }[]; unanswered?: unknown[] };
  expect(state.held?.map((m) => m.text)).toEqual(["（傳來一張圖片）"]);
  expect(state.unanswered).toBeUndefined();
});

it.skipIf(!enabled)("M2: habits come from the member's own past visits in this store, only with the own-bookings permission", async () => {
  await seed();
  const { addTaiwanDuration } = await import("@/lib/date-utils");
  const today = toLocalDateStr();
  const past = (n: number) => parseTaiwanDateToDbDate(addTaiwanDuration(today, -n, "DAY"));
  await prisma.store.create({ data: { id: "other-store", slug: "other-store", name: "他店", industryModule: "STEAMFOOT", plan: "GROWTH" } });
  await prisma.customer.create({ data: { id: "cust-b", storeId: STORE, name: "另一位", phone: "0900000002" } });
  await prisma.customer.create({ data: { id: "cust-other", storeId: "other-store", name: "王小明", phone: "0900000001" } });
  const booking = (id: string, customerId: string, storeId: string, days: number, slotTime: string, people: number, bookingStatus = "COMPLETED") =>
    prisma.booking.create({ data: { id, customerId, storeId, bookingDate: past(days), slotTime, people, bookingStatus: bookingStatus as never, revenueStaffId: "staff-1" } });
  // The member's own visits: three at 19:00 with two people, one cancelled and one no-show (not visits), one too old.
  await booking("h1", "cust-a", STORE, 7, "19:00", 2);
  await booking("h2", "cust-a", STORE, 14, "19:00", 2);
  await booking("h3", "cust-a", STORE, 21, "19:00", 2);
  await booking("h4", "cust-a", STORE, 3, "10:00", 4, "CANCELLED");
  await booking("h5", "cust-a", STORE, 5, "10:00", 4, "NO_SHOW");
  await booking("h6", "cust-a", STORE, 200, "10:00", 4);
  // Another member of this store and the same person's record in another store are never read.
  for (const [id, n] of [["o1", 1], ["o2", 2], ["o3", 3]] as const) {
    await booking(`${id}-b`, "cust-b", STORE, n, "10:00", 4);
    await prisma.booking.create({ data: { id: `${id}-x`, customerId: "cust-other", storeId: "other-store", bookingDate: past(n), slotTime: "10:00", people: 4,
      bookingStatus: "COMPLETED", revenueStaffId: "staff-1" } }).catch(() => undefined);
  }
  const customerSource = (t: { mock: { calls: unknown[][] } }) =>
    (aiRequestData(JSON.parse(String((t.mock.calls[0][1] as RequestInit | undefined)?.body))).approvedKnowledge as { id: string; text: string }[])
      .find((s) => s.id === "customer")!.text;
  const first = vi.fn<typeof fetch>(async () => message("好的。"));
  expect(await send("U-linked", "你好", first)).toBe("REPLIED");
  const text = customerSource(first);
  expect(text).toContain("本店預約紀錄（過去事實）：近 180 天到店 3 次");
  expect(text).toContain("19:00 ×3；人數：2 位 ×3");
  expect(text).toContain("不能據此直接預約");
  expect(text).not.toMatch(/10:00|4 位/);
  // Fresh every turn: a visit recorded since is counted at once (nothing is stored).
  await booking("h7", "cust-a", STORE, 1, "19:00", 2);
  const second = vi.fn<typeof fetch>(async () => message("好的。"));
  await send("U-linked", "再問一下", second);
  expect(customerSource(second)).toContain("到店 4 次");
  // The store turns off reading the member's own bookings: no habits either.
  const row = await prisma.storeAiButlerSetting.findUniqueOrThrow({ where: { storeId: STORE } });
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { capabilities: { ...(row.capabilities as object), own_bookings: false } } });
  const third = vi.fn<typeof fetch>(async () => message("好的。"));
  await send("U-linked", "再問一下", third);
  expect(customerSource(third)).not.toContain("本店預約紀錄");
  // A customer who is not a verified member gets no habits at all.
  const stranger = vi.fn<typeof fetch>(async () => message("好的。"));
  await send("U-stranger", "你好", stranger);
  expect(customerSource(stranger)).not.toContain("本店預約紀錄");
});

// M5 K5: the model reports what it could not answer (a short topic, never the message); the daily report merges the
// same gap across customers, checks the store's own data first, and stays within this store. A business inquiry with
// real intent is relayed with its own category. A saved note contradicting a back-office price gets a hint.
it.skipIf(!enabled)("M5 K5: knowledge gaps logged and reported per store, business inquiries relayed, price contradictions hinted", async () => {
  await seed();
  const gapAnswer = (answer: string, gap: string) => sized([{ type: "message", content: [{ type: "output_text",
    text: JSON.stringify({ action: "answer", answer, sourceIds: ["store"], gap }) }] }]);
  const turn = (who: string, gap: string) => send(who, "課卡用不完可以延期嗎？", vi.fn<typeof fetch>().mockImplementationOnce(gapAnswer("這部分我這裡沒有資料，建議洽門市確認。", gap)));
  expect(await turn("U-linked", "knowledge:課卡延期")).toBe("REPLIED");
  expect((await turnLog()) as object).toMatchObject({ gap: { kind: "knowledge", topic: "課卡延期" } });
  // A topic that could carry personal data is not kept.
  expect(await turn("U-p1", "knowledge:0912345678")).toBe("REPLIED");
  expect(await turnLog()).not.toHaveProperty("gap");
  expect(await turn("U-p2", "")).toBe("REPLIED");
  expect(await turnLog()).not.toHaveProperty("gap");
  expect(await turn("U-p3", "knowledge:延期")).toBe("REPLIED");
  // Another store's gaps never count here.
  await prisma.store.create({ data: { id: "k5-other", slug: "k5-other", name: "別店", industryModule: "STEAMFOOT", plan: "GROWTH" } });
  for (const requester of ["x1", "x2", "x3"]) await prisma.storeAiTrialLog.create({ data: { storeId: "k5-other", actorUserId: "owner-u", channel: "LINE",
    outcome: "ANSWER", diagnostics: { requester, gap: { kind: "knowledge", topic: "加盟條件" } } } });

  const { buildStoreManagerReport } = await import("@/server/services/store-manager-report");
  await prisma.storeAiTrialLog.updateMany({ data: { createdAt: new Date(Date.now() - 60_000) } });
  // The 22:00 report about today (the turns above).
  const tomorrow = (await import("@/lib/date-utils")).parseTaipeiDateTime(toLocalDateStr(), "22:00")!;
  expect((await buildStoreManagerReport(STORE, tomorrow)).ai?.knowledge).toEqual({ reasoning: 0, toolErrors: 0,
    gaps: [{ kind: "knowledge", topic: "課卡延期", customers: 2 }] });
  // The store fills it in after the gaps: version evidence proves a correction, not a solved customer problem.
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { knowledge: { policy: "課卡到期前可申請延期一次，最多 30 天。" } } });
  expect((await buildStoreManagerReport(STORE, tomorrow)).ai?.knowledge?.gaps).toEqual([{ kind: "updated", topic: "課卡延期", customers: 2, source: "特殊服務政策" }]);
  // Codex #1706: hundreds of older gap turns earlier in the week never crowd out yesterday's occurrences.
  await prisma.storeAiTrialLog.createMany({ data: Array.from({ length: 600 }, (_, i) => ({ storeId: STORE, actorUserId: "owner-u", channel: "LINE",
    outcome: "ANSWER", createdAt: new Date(Date.now() - 4 * 86_400_000), diagnostics: { requester: `old-${i}`, gap: { kind: "knowledge", topic: "停車位置" } } })) });
  expect((await buildStoreManagerReport(STORE, tomorrow)).ai?.knowledge?.gaps).toEqual([{ kind: "updated", topic: "課卡延期", customers: 2, source: "特殊服務政策" }]);
  await prisma.storeAiTrialLog.deleteMany({ where: { storeId: STORE, diagnostics: { path: ["gap", "topic"], equals: "停車位置" } } });
  // Codex #1706: drafts the customer never received (delivery failed, or a person took over) are not customers meeting a gap.
  for (const [requester, outcome, delivered] of [["u-d1", "ANSWER", false], ["u-d2", "HELD", undefined]] as const)
    await prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "owner-u", channel: "LINE", outcome, createdAt: new Date(Date.now() - 60_000),
      diagnostics: { requester, gap: { kind: "knowledge", topic: "團購優惠" }, ...(delivered === false ? { delivered: false } : {}) } } });
  expect((await buildStoreManagerReport(STORE, tomorrow)).ai?.knowledge?.gaps).toEqual([{ kind: "updated", topic: "課卡延期", customers: 2, source: "特殊服務政策" }]);
  await prisma.storeAiTrialLog.deleteMany({ where: { storeId: STORE, diagnostics: { path: ["gap", "topic"], equals: "團購優惠" } } });
  // Codex #1706: operations skipped because a person took over are safety holds, not tool errors; real failures still count.
  const toolTurn = (requester: string, tools: object[]) => prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "owner-u", channel: "LINE",
    outcome: "HELD", createdAt: new Date(Date.now() - 60_000), diagnostics: { requester, operationHeld: true, tools } } });
  for (const requester of ["u-h1", "u-h2"]) await toolTurn(requester, [{ name: "create_booking", ok: false, held: true }]);
  expect((await buildStoreManagerReport(STORE, tomorrow)).ai?.knowledge?.toolErrors).toBe(0);
  for (const requester of ["u-e1", "u-e2"]) await toolTurn(requester, [{ name: "get_my_bookings", ok: false }, { name: "create_booking", ok: false, held: true }]);
  expect((await buildStoreManagerReport(STORE, tomorrow)).ai?.knowledge?.toolErrors).toBe(2);
  await prisma.storeAiTrialLog.deleteMany({ where: { storeId: STORE, diagnostics: { path: ["requester"], string_starts_with: "u-" } } });
  // Nothing new since the report window: quiet.
  expect((await buildStoreManagerReport(STORE, new Date(Date.now() + 3 * 86_400_000))).ai?.knowledge).toBeUndefined();

  // A business inquiry with real intent: relayed to the store's reminder center as an OTHER request marked 商機洽談
  // (the table's category CHECK has no business kind; no migration).
  const business = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("relay_customer_request", { authorization: delegatedRelay, category: "OTHER", summary: "商機洽談：想加盟，目前沒有店面，想了解加盟流程", preferredDate: null, people: null, updatesRequestId: null }, "b1"))
    .mockImplementationOnce(final("已將您的加盟洽詢轉給門市負責人，負責人會再與您聯繫；目前尚未確認結果。", ["tool-customer-request"]));
  expect(await send("U-biz", "我想加盟，要怎麼開始？我目前還沒有店面", business)).toBe("REPLIED");
  expect(await prisma.storeCustomerRequest.findFirst({ where: { storeId: STORE }, select: { category: true, summary: true } }))
    .toEqual({ category: "OTHER", summary: "商機洽談：想加盟，目前沒有店面，想了解加盟流程" });
  expect(JSON.stringify(business.mock.calls[0][1]?.body)).toContain("商機洽談");

  // A saved note that clearly contradicts this store's price; another store's same-named plan is not this store's price.
  await prisma.servicePlan.create({ data: { id: "plan-other", storeId: "k5-other", name: "10堂", category: "PACKAGE", price: 5500, sessionCount: 10 } });
  const { aiButlerKnowledgeHints } = await import("@/server/services/ai-butler-knowledge-conflicts");
  expect(await aiButlerKnowledgeHints(STORE, { faq: "10堂 NT$5,500" })).toEqual(["「常見問題」寫 10堂 NT$5,500，後台為 NT$5,990；若是優惠請註明期間或條件，否則請更正其中一處。"]);
  expect(await aiButlerKnowledgeHints(STORE, { faq: "10堂 NT$5,990", policy: "週年慶 10堂 NT$5,500" })).toEqual([]);
  expect(await aiButlerKnowledgeHints("k5-other", { faq: "10堂 NT$5,500" })).toEqual([]);
});

// AI Native M3 (#1712 decision): a stated count the listed operations do not add up to means part of the need was left
// out; the need is recorded without operations and never suggested as done, whatever the store's records show.
it.skipIf(!enabled)("M3: a relay whose operations miss part of a stated count stays unverifiable", async () => {
  await seed();
  const { customerRequestProgress } = await import("@/server/services/store-customer-request-progress");
  const { addTaiwanDuration } = await import("@/lib/date-utils");
  const day = (n: number) => addTaiwanDuration(toLocalDateStr(), n, "DAY");
  const op = (o: Record<string, unknown>) => ({ date: null, time: null, fromDate: null, fromTime: null, people: null, item: null, itemText: null, quantity: null, amount: null, choice: null, ...o });
  const ask = (summary: string, totalCount: number, ops: object[]) => vi.fn<typeof fetch>()
    .mockImplementationOnce(call("relay_customer_request", { authorization: delegatedRelay, category: "OTHER", summary, updatesRequestId: null, totalCount, operations: ops }, "o1"))
    .mockImplementationOnce(final("已轉給門市確認。", ["tool-customer-request"]));
  const two = [op({ intent: "BOOK", date: day(3), time: "15:00", people: 1 }), op({ intent: "BOOK", date: day(4), time: "15:00", people: 1 })];
  expect(await send("U-linked", "幫我約三個時段，後天、大後天和再隔天的下午三點", ask("想預約三個時段，每次一位", 3, two))).toBe("REPLIED");
  const incomplete = await prisma.storeCustomerRequest.findFirstOrThrow({ where: { storeId: STORE, customerId: "cust-a" }, orderBy: { createdAt: "desc" } });
  expect(incomplete.operations).toEqual([]);
  expect(incomplete.preferredDate).toBe(day(3)); // what the AI understood is still shown to staff
  for (const [n, d] of [day(3), day(4)].entries()) await prisma.booking.create({ data: { id: `bk-cnt-${n}`, customerId: "cust-a", storeId: STORE,
    bookingDate: parseTaiwanDateToDbDate(d), slotTime: "15:00", people: 1, revenueStaffId: "staff-1" } });
  const rows = await prisma.storeCustomerRequest.findMany({ where: { storeId: STORE } });
  expect((await customerRequestProgress(STORE, "steamfoot", rows, { plans: false })).get(incomplete.id)).toBeUndefined();
  // The same need listed in full is stored with its operations and checked against the records as usual.
  const three = [...two, op({ intent: "BOOK", date: day(5), time: "15:00", people: 1 })];
  expect(await send("U-linked", "另外再約三個時段，同樣是下午三點", ask("另外預約三個時段，每次一位", 3, three))).toBe("REPLIED");
  const listed = await prisma.storeCustomerRequest.findFirstOrThrow({ where: { storeId: STORE, customerId: "cust-a", NOT: { id: incomplete.id } }, orderBy: { createdAt: "desc" } });
  expect(listed.operations).toHaveLength(3);
});

// M3 Closed-loop Intelligence: the store works in the back office as usual; the AI and the reminder center read the
// result from the store's own records. A need left before the customer was a verified member becomes theirs; a
// booking of another customer, a reverted change or the customer's own claim is never evidence; nothing is closed.
it.skipIf(!enabled)("M3: open requests follow the store's own records (link, partial, done, wrong target, revert, purchase)", async () => {
  await seed();
  const { relayCustomerRequest } = await import("@/server/services/store-customer-requests");
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  const { customerRequestProgress, progressHint } = await import("@/server/services/store-customer-request-progress");
  const { addTaiwanDuration } = await import("@/lib/date-utils");
  const day = addTaiwanDuration(toLocalDateStr(), 3, "DAY"), md = `${day.slice(5, 7)}/${day.slice(8, 10)}`;
  // AI Native M3: the AI records what was asked as operations; the system checks them against the store's records.
  const op = (o: Record<string, unknown>) => ({ date: null, time: null, fromDate: null, fromTime: null, people: null, item: null, itemText: null, quantity: null, amount: null, choice: null, ...o });
  // A LINE customer who is not a member yet asks for a booking for two the AI cannot make.
  const asked = await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-new"), member: null,
    category: "OTHER", summary: `會員資料尚未處理導致無法預約，想預約 ${md} 15:00 兩位`, preferredDate: day, people: 2, notify: notify as never,
    operations: [op({ intent: "BOOK", date: day, time: "15:00", people: 2 })] });
  expect(asked.requestRecorded).toBe(true);
  const requestId = asked.requestRecorded ? asked.requestId : "";
  // Another customer's booking at that very time is not evidence (wrong target).
  await prisma.booking.create({ data: { id: "bk-other", customerId: "cust-a", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(day), slotTime: "15:00", people: 2, revenueStaffId: "staff-1" } });
  // The store sets the customer up and books one person (the back office, as usual).
  await prisma.customer.create({ data: { id: "cust-b", storeId: STORE, name: "陳小華", phone: "0900000002", lineUserId: "U-new", lineLinkStatus: "LINKED", lineLinkSource: "CODE" } });
  await prisma.booking.create({ data: { id: "bk-new", customerId: "cust-b", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(day), slotTime: "15:00", people: 1, revenueStaffId: "staff-1" } });
  // The reply declares what it states as done (doneClaims); the system checks it against the executed records.
  const claimed = (people: number) => Response.json({ status: "completed", usage: { input_tokens: 2000, output_tokens: 50 }, output: [{ type: "message",
    content: [{ type: "output_text", text: JSON.stringify({ action: "answer", answer: `已為您安排 ${md} 15:00 的預約。`, sourceIds: ["store-actions"], gap: "",
      doneClaims: [op({ intent: "BOOK", date: day, time: "15:00", people })] }) }] }] });
  const ask = (people = 2) => vi.fn<typeof fetch>(async () => claimed(people));
  let transport = ask();
  expect(await send("U-new", "請問我的預約好了嗎？", transport)).toBe("REPLIED");
  // The verified member's turn links the need left before (same LINE identity, never phone or name).
  expect((await prisma.storeCustomerRequest.findUniqueOrThrow({ where: { id: requestId } })).customerId).toBe("cust-b");
  expect(aiRequestText(JSON.parse(String(transport.mock.calls[0][1]?.body)))).toContain(`系統處理紀錄：部分完成——已安排 ${md} 15:00（1 位）；需求 2 位`);
  // Two people now: done. The reply stating the recorded booking is backed by evidence and delivered.
  await prisma.booking.update({ where: { id: "bk-new" }, data: { people: 2 } });
  transport = ask();
  expect(await send("U-new", "那現在呢？", transport)).toBe("REPLIED");
  const sent = aiRequestText(JSON.parse(String(transport.mock.calls[0][1]?.body)));
  expect(sent).toContain(`系統處理紀錄：已完成——已安排 ${md} 15:00（2 位）`);
  expect(sent).toContain(`系統紀錄｜系統已執行｜需求進度紀錄｜{\\"intent\\":\\"BOOK\\",\\"date\\":\\"${day}\\",\\"time\\":\\"15:00\\",\\"people\\":2}｜已預約 ${day} 15:00 2 位`);
  expect(replies.at(-1)?.text).toBe(`已為您安排 ${md} 15:00 的預約。`);
  // M3 work closure (2026-12-08): fully done by the store's own records, the request closes after the turn by itself,
  // with what the records showed; the store does not close it again.
  const closed = await prisma.storeCustomerRequest.findUniqueOrThrow({ where: { id: requestId } });
  expect(closed).toMatchObject({ status: "DONE", statusByName: "系統（依紀錄確認完成）", statusById: null });
  expect((closed.history as Array<Record<string, unknown>>).at(-1)).toMatchObject({ kind: "status", from: "PENDING", to: "DONE", outcome: "HANDLED",
    evidence: `已安排 ${md} 15:00（2 位）` });
  // The daily report no longer lists it as open.
  const { buildStoreManagerReport } = await import("@/server/services/store-manager-report");
  const report = await buildStoreManagerReport(STORE, new Date(), prisma, undefined, "steamfoot");
  expect(report.requests.items ?? []).toHaveLength(0);
  // The progress check itself (what an open request would show): reverted (cancelled again), no longer evidence.
  const open = (await prisma.storeCustomerRequest.findMany({ where: { storeId: STORE } })).map((r) => ({ ...r, status: "PENDING" }));
  expect(progressHint((await customerRequestProgress(STORE, "steamfoot", open, { plans: false })).get(requestId))).toBe(`系統紀錄：已安排 ${md} 15:00（2 位）。如確認已滿足需求，可標為已處理。`);
  await prisma.booking.update({ where: { id: "bk-new" }, data: { bookingStatus: "CANCELLED" } });
  expect((await customerRequestProgress(STORE, "steamfoot", open, { plans: false })).get(requestId)?.state).toBe("NONE");
  // A cancellation asked for: a no-show is not a cancellation (Codex P1); the store's cancellation is.
  await prisma.booking.update({ where: { id: "bk-new" }, data: { bookingStatus: "CONFIRMED" } });
  const cancelAsk = await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-new"),
    member: { customerId: "cust-b", userId: null, name: "陳小華" }, category: "OTHER", summary: `取消 ${md} 15:00 的預約`, preferredDate: day, notify: notify as never,
    operations: [op({ intent: "CANCEL", date: day, time: "15:00" })] });
  const cancelId = cancelAsk.requestRecorded ? cancelAsk.requestId : "";
  await new Promise((r) => setTimeout(r, 20));
  const cancelState = async () => (await customerRequestProgress(STORE, "steamfoot", await prisma.storeCustomerRequest.findMany({ where: { storeId: STORE } }), { plans: false })).get(cancelId)?.state;
  // Another booking that day cancelled is not this one (Codex P2): the 15:00 booking is still active.
  await prisma.booking.create({ data: { id: "bk-late", customerId: "cust-b", storeId: STORE, bookingDate: parseTaiwanDateToDbDate(day), slotTime: "18:00", people: 1,
    revenueStaffId: "staff-1", bookingStatus: "CANCELLED" } });
  expect(await cancelState()).toBe("NONE");
  await prisma.booking.update({ where: { id: "bk-new" }, data: { bookingStatus: "NO_SHOW" } });
  expect(await cancelState()).not.toBe("DONE");
  await prisma.booking.delete({ where: { id: "bk-late" } });
  expect(await cancelState()).not.toBe("DONE");
  await prisma.booking.update({ where: { id: "bk-new" }, data: { bookingStatus: "CANCELLED" } });
  expect(await cancelState()).toBe("DONE");

  // A payment the customer says they made is not evidence; the store's recorded sale is (plan and money view only).
  const paid = await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, "U-new"),
    member: { customerId: "cust-b", userId: null, name: "陳小華" }, category: "OTHER", summary: "顧客表示已轉帳 NT$5,990 購買10堂，請門市確認", notify: notify as never,
    operations: [op({ intent: "PURCHASE", item: "10堂", itemText: "10堂", amount: 5990 })] });
  const paidId = paid.requestRecorded ? paid.requestId : "";
  const rows = () => prisma.storeCustomerRequest.findMany({ where: { storeId: STORE } });
  expect((await customerRequestProgress(STORE, "steamfoot", await rows(), { plans: true })).get(paidId)?.state).toBe("NONE");
  expect((await customerRequestProgress(STORE, "steamfoot", await rows(), { plans: false })).get(paidId)).toBeUndefined();
  // Plan (wallet) read without transaction read (Codex P1): no purchase or refund amounts.
  expect((await customerRequestProgress(STORE, "steamfoot", await rows(), { plans: true, money: false })).get(paidId)).toBeUndefined();
  // Another customer's sale, and a sale in another store, are not this member's.
  await prisma.store.create({ data: { id: "m3-other", slug: "m3-other", name: "別店", industryModule: "STEAMFOOT", plan: "GROWTH" } });
  await prisma.transaction.create({ data: { storeId: STORE, customerId: "cust-a", revenueStaffId: "staff-1", transactionType: "PACKAGE_PURCHASE", amount: 5990 } });
  expect((await customerRequestProgress(STORE, "steamfoot", await rows(), { plans: true })).get(paidId)?.state).toBe("NONE");
  // An online application awaiting the store's payment confirmation is not yet a sale (Codex P2); confirmed, it is.
  const applied = await prisma.transaction.create({ data: { storeId: STORE, customerId: "cust-b", revenueStaffId: "staff-1", transactionType: "PACKAGE_PURCHASE", amount: 5990,
    paymentMethod: "TRANSFER", paymentStatus: "PENDING", customerPlanWalletId: "wallet-a" } as never });
  expect((await customerRequestProgress(STORE, "steamfoot", await rows(), { plans: true })).get(paidId)?.state).toBe("NONE");
  // Applied before the need, confirmed after it: counts from the confirmation (Codex P2).
  await prisma.transaction.update({ where: { id: applied.id }, data: { createdAt: new Date(Date.now() - 86_400_000) } as never });
  await prisma.transaction.update({ where: { id: applied.id }, data: { paymentStatus: "CONFIRMED", paidAt: new Date() } as never });
  expect((await customerRequestProgress(STORE, "steamfoot", await rows(), { plans: true })).get(paidId)).toMatchObject({ state: "DONE", intent: "PURCHASE" });
  // Refunded since (refundTransaction keeps the sale SUCCESS and cancels its wallet): no longer evidence (Codex P2).
  await prisma.customerPlanWallet.update({ where: { id: "wallet-a" }, data: { status: "CANCELLED" } });
  expect((await customerRequestProgress(STORE, "steamfoot", await rows(), { plans: true })).get(paidId)?.state).toBe("NONE");
  await prisma.customerPlanWallet.update({ where: { id: "wallet-a" }, data: { status: "ACTIVE" } });
  // Another store sees none of this store's requests or records.
  expect((await customerRequestProgress("m3-other", "steamfoot", await rows(), { plans: true })).size).toBe(0);
});

/** The real database with one model method failing, to stop a turn at a chosen point. */
function failingAt(model: string, method: string): typeof prisma {
  const bind = (target: object, value: unknown) => (typeof value === "function" ? value.bind(target) : value);
  return new Proxy(prisma, { get(target, prop) {
    const value = Reflect.get(target, prop, target);
    if (prop !== model) return bind(target, value);
    return new Proxy(value as object, { get(delegate, key) {
      if (key === method) return async () => { throw Error("SYNTHETIC_DB_FAILURE"); };
      return bind(delegate, Reflect.get(delegate, key, delegate));
    } });
  } });
}

it.skipIf(!enabled)("an unexpected error tells the caller how far the turn got: no second reply, no repeated work", async () => {
  await seed();
  const transport = vi.fn<typeof fetch>(async () => message("您好，歡迎詢問。"));
  const turn = (lineUserId: string, database: typeof prisma = prisma) => handleStoreAiLineText({ storeId: STORE, lineUserId, text: "請問營業時間",
    replyToken: "rt", webhookEventId: `evt-${++event}`, sourceType: "user", env, transport, reply: reply as never, notify: notify as never,
    loading: loading as never, database });

  // Before the model is asked (a store read fails): nothing sent, no model call, no turn recorded; the caller may reply.
  expect(await turn("U-err-1", failingAt("store", "findUnique"))).toBe("FAILED_BEFORE_ANSWER");
  expect(transport).not.toHaveBeenCalled();
  expect(reply).not.toHaveBeenCalled();
  expect(await prisma.storeAiTrialLog.count()).toBe(0);

  // After the model answered, the turn's own record fails: the answer is still sent once (never dropped, never
  // repeated); the record stays an in-flight reservation (#1717).
  expect(await turn("U-err-2", failingAt("storeAiTrialLog", "update"))).toBe("REPLIED");
  expect(transport).toHaveBeenCalledTimes(1);
  expect(reply).toHaveBeenCalledTimes(1);
  expect(await prisma.storeAiTrialLog.findFirstOrThrow({ select: { outcome: true } })).toEqual({ outcome: "PENDING" });

  // The reply itself fails: the token may be used, so the caller sends nothing more.
  reply.mockRejectedValueOnce(Error("network"));
  expect(await turn("U-err-3")).toBe("REPLY_FAILED");
  expect(reply).toHaveBeenCalledTimes(2);

  // The reply was delivered and only the conversation context could not be saved: still one reply, REPLIED.
  expect(await turn("U-err-4", failingAt("storeAiConversation", "upsert"))).toBe("REPLIED");
  expect(reply).toHaveBeenCalledTimes(3);
  expect(replies.at(-1)).toEqual({ storeId: STORE, text: "您好，歡迎詢問。" });
});

it.skipIf(!enabled)("fixed replies: confirmed content is encrypted, isolated, idempotent, quoted and included in the next AI turn", async () => {
  await seed();
  const { rememberDeliveredReply, readDeliveredReplies } = await import("@/server/services/digital-butler-reply-context");
  const { readStoreAiLineQuote } = await import("@/server/services/store-ai-line-quotes");
  const intents = [{ type: "text" as const, text: "公開案例與影片：https://example.invalid/case", contentSource: "fixed-reply" as const }];
  const input = { storeId: STORE, customer: "U-linked", intents, sentMessageIds: ["765432101"] };
  // A success without confirmed LINE IDs (including an unknown 409) never claims delivery.
  await rememberDeliveredReply({ ...input, sentMessageIds: undefined });
  expect(await readDeliveredReplies(STORE, "U-linked")).toEqual([]);
  await rememberDeliveredReply(input); await rememberDeliveredReply(input);
  expect(await readDeliveredReplies(STORE, "U-linked")).toHaveLength(1);
  expect(await readDeliveredReplies(STORE, "U-another")).toEqual([]);
  expect(await readDeliveredReplies("other-store", "U-linked")).toEqual([]);
  expect(JSON.stringify(await prisma.storeAiConversation.findMany())).not.toContain(intents[0].text);
  expect(await readStoreAiLineQuote(STORE, "U-linked", "765432101")).toEqual({ speaker: "store", text: intents[0].text });
  const transport = vi.fn<typeof fetch>(async () => message("這是門市已提供的案例連結。", ["store-delivered-replies"]));
  expect(await send("U-linked", "這個案例呢", transport)).toBe("REPLIED");
  const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
  const source = aiRequestData(body).approvedKnowledge.find((s: { id: string }) => s.id === "store-delivered-replies");
  expect(source?.text).toContain(intents[0].text); expect(source?.text).toContain("影片未讀取");
  await prisma.storeAiConversation.updateMany({ data: { expiresAt: new Date(Date.now() - 1) } });
  expect(await readDeliveredReplies(STORE, "U-linked")).toEqual([]);
});

it.skipIf(!enabled)("fixed replies: takeover cancels pending sends, hand-back cannot revive them, fresh sends and other customers work", async () => {
  await ownershipStore();
  await prisma.store.update({ where: { id: STORE }, data: { digitalButlerEnabled: true } });
  const { fixedReplyOwnershipSnapshot, dispatchFixedReplyIfOwned } = await import("@/server/services/digital-butler-fixed-reply-ownership");
  const flow = { id: "flow-1", versionId: "flow-v1" };
  const old = await fixedReplyOwnershipSnapshot(STORE, CUSTOMER);
  const delivered = vi.fn(async () => undefined);
  expect((await tap("take")).outcome).toBe("TAKEN");
  await dispatchFixedReplyIfOwned(STORE, old, delivered, flow);
  expect(delivered).not.toHaveBeenCalled();
  const held = await fixedReplyOwnershipSnapshot(STORE, CUSTOMER);
  expect(held.held).toBe(true);
  await dispatchFixedReplyIfOwned(STORE, held, delivered, flow);
  expect(delivered).not.toHaveBeenCalled();
  const other = await fixedReplyOwnershipSnapshot(STORE, "U-another");
  await dispatchFixedReplyIfOwned(STORE, other, delivered, flow);
  expect(delivered).toHaveBeenCalledTimes(1);
  expect((await tap("return")).outcome).toBe("RETURNED");
  await dispatchFixedReplyIfOwned(STORE, old, delivered, flow);
  expect(delivered).toHaveBeenCalledTimes(1);
  const fresh = await fixedReplyOwnershipSnapshot(STORE, CUSTOMER);
  await dispatchFixedReplyIfOwned(STORE, fresh, delivered, flow);
  expect(delivered).toHaveBeenCalledTimes(2);
  await prisma.storeDigitalButlerFlow.update({ where: { id: flow.id }, data: { enabled: false } });
  await dispatchFixedReplyIfOwned(STORE, fresh, delivered, flow);
  expect(delivered).toHaveBeenCalledTimes(2);
});

it.skipIf(!enabled)("fixed replies: vision runs in the claimed turn, cost is included, cached reads avoid a second vision call, limited turns cost nothing", async () => {
  await seed();
  const { rememberDeliveredReply } = await import("@/server/services/digital-butler-reply-context");
  const id = "11111111-1111-4111-8111-111111111111";
  await prisma.digitalButlerReplyAsset.create({ data: { id, storeId: STORE, content: Buffer.from("synthetic-image"), mimeType: "image/jpeg" } });
  await rememberDeliveredReply({ storeId: STORE, customer: "U-linked", intents: [{ type: "image", assetId: id, url: "https://example.invalid/image", contentSource: "fixed-reply" }], sentMessageIds: ["765432102"] });
  const transport = vi.fn<typeof fetch>(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.text?.format?.name === "storeReplyImages") return Response.json({ status: "completed", usage: { input_tokens: 120, output_tokens: 30 }, output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ descriptions: ["門市海報：一則案例分享。"] }) }] }] });
    return message("這張圖是門市案例分享。", ["store-delivered-replies"]);
  });
  expect(await send("U-linked", "圖片在說什麼", transport)).toBe("REPLIED");
  expect(transport).toHaveBeenCalledTimes(2);
  const log = await prisma.storeAiTrialLog.findFirstOrThrow({ where: { storeId: STORE }, orderBy: { createdAt: "desc" } });
  expect(log.inputTokens).toBe(2120); expect(log.outputTokens).toBe(80);
  expect((await prisma.digitalButlerReplyAsset.findUniqueOrThrow({ where: { id } })).description).toContain("案例分享");
  await send("U-linked", "再說一次", transport);
  expect(transport).toHaveBeenCalledTimes(3);
  await prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "cost-fixture", channel: "LINE", outcome: "ANSWER", model: "gpt-6-luna", inputTokens: 100_000_000, outputTokens: 0, attempts: 1 } });
  await prisma.digitalButlerReplyAsset.update({ where: { id }, data: { description: null } });
  expect(await send("U-linked", "再看一下圖", transport)).toBe("LIMITED");
  expect(transport).toHaveBeenCalledTimes(3);
});

it.skipIf(!enabled)("fixed replies: additive asset migration has tenant FK, RLS and no public privileges", async () => {
  await seed();
  const { readFile } = await import("node:fs/promises");
  const sql = await readFile("prisma/migrations/20261209140000_digital_butler_reply_asset/migration.sql", "utf8");
  await prisma.$executeRawUnsafe('DROP TABLE "DigitalButlerReplyAsset"');
  for (const statement of sql.split(";").map((s) => s.trim()).filter(Boolean)) await prisma.$executeRawUnsafe(statement);
  const flags = await prisma.$queryRaw<{ relrowsecurity: boolean; publicWrite: boolean }[]>`SELECT c.relrowsecurity,
    EXISTS (SELECT 1 FROM aclexplode(COALESCE(c.relacl, acldefault('r',c.relowner))) a WHERE a.grantee = 0 AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE')) AS "publicWrite"
    FROM pg_class c WHERE c.oid = '"DigitalButlerReplyAsset"'::regclass`;
  expect(flags).toEqual([{ relrowsecurity: true, publicWrite: false }]);
  await expect(prisma.digitalButlerReplyAsset.create({ data: { storeId: "other-store", content: Buffer.from("fixture"), mimeType: "image/jpeg" } })).rejects.toMatchObject({ code: "P2003" });
});

it.skipIf(!enabled)("fixed replies: concurrent image uploads respect the store limit with one connection", async () => {
  await seed();
  const { createReplyImageAsset } = await import("@/server/services/digital-butler-reply-assets");
  await prisma.digitalButlerReplyAsset.createMany({ data: Array.from({ length: 99 }, (_, n) => ({ storeId: STORE, id: `asset-${n}`, content: new Uint8Array([1]), mimeType: "image/jpeg" })) });
  const created = await Promise.all([createReplyImageAsset(STORE, new Uint8Array([1])), createReplyImageAsset(STORE, new Uint8Array([2]))]);
  expect(created.filter(Boolean)).toHaveLength(1);
  expect(await prisma.digitalButlerReplyAsset.count({ where: { storeId: STORE } })).toBe(100);
});

it.skipIf(!enabled)("E7 care context: a verified member's recent notices and a quoted notice reach the model, isolated by store and customer", async () => {
  await seed();
  const { rememberDeliveredNoticeQuotes } = await import("@/server/services/care-notice-quotes");
  const { readStoreAiLineQuote } = await import("@/server/services/store-ai-line-quotes");
  const day = 86_400_000;
  // Another store with the same LINE user id and its own notice: never part of this store's context.
  await prisma.store.create({ data: { id: "other-care", slug: "other-care", name: "其他門市", industryModule: "STEAMFOOT", plan: "GROWTH" } });
  await prisma.customer.create({ data: { id: "cust-other", storeId: "other-care", name: "其他顧客", phone: "0900000009", lineUserId: "U-linked", lineLinkStatus: "LINKED", lineLinkSource: "CODE" } });
  await prisma.servicePlan.create({ data: { id: "plan-other", storeId: "other-care", name: "5堂", category: "PACKAGE", price: 2990, sessionCount: 5 } });
  await prisma.customerPlanWallet.create({ data: { id: "wallet-other", customerId: "cust-other", storeId: "other-care", planId: "plan-other",
    purchasedPrice: 2990, totalSessions: 5, remainingSessions: 0, startDate: parseTaiwanDateToDbDate(toLocalDateStr()) } });
  await prisma.sessionBalanceNotification.create({ data: { storeId: "other-care", customerId: "cust-other", walletId: "wallet-other", type: "PLAN_USED_UP",
    status: "SENT", sentAt: new Date(Date.now() - day), renderedBody: "其他門市的方案用完通知" } });
  await prisma.sessionBalanceNotification.create({ data: { storeId: STORE, customerId: "cust-a", walletId: "wallet-a", type: "LAST_SESSION",
    status: "SENT", sentAt: new Date(Date.now() - 2 * day), renderedBody: "您的 10堂 方案剩最後 1 堂", responseAction: "VIP_INTEREST" } });
  // Older than 7 days and a stopped trial type: the old one is left out, the stopped one keeps only its label.
  await prisma.messageLog.create({ data: { id: "plan-expiry-old", storeId: STORE, customerId: "cust-a", channel: "LINE", status: "SENT",
    sentAt: new Date(Date.now() - 9 * day), renderedBody: "九天前的到期通知" } });
  await prisma.trialCareLog.create({ data: { storeId: STORE, customerId: "cust-a", module: "steamfoot", bookingId: "b-trial", stage: 0,
    dueAt: new Date(Date.now() - 3 * day), status: "SENT", sentAt: new Date(Date.now() - 3 * day), body: "歡迎再回來體驗" } });
  await prisma.trialCarePreference.create({ data: { storeId: STORE, customerId: "cust-a", token: "care-token-e7", stoppedAt: new Date() } });
  // The delivered notice is archived for this store and LINE user only.
  const noticeId = "644201183141429870";
  expect(await rememberDeliveredNoticeQuotes({ storeId: STORE, lineUserId: "U-linked",
    messages: [{ type: "text", text: "您的 10堂 方案剩最後 1 堂，想續約可直接回覆" }], result: { success: true, sentMessageIds: [noticeId] } })).toBe(1);
  expect(await readStoreAiLineQuote("other-care", "U-linked", noticeId)).toBeNull();
  expect(await readStoreAiLineQuote(STORE, "U-other", noticeId)).toBeNull();

  const model = vi.fn<typeof fetch>(async () => message("目前方案剩餘 5 堂，需要幫您預約嗎？", ["conversation-context"]));
  expect(await handleStoreAiLineText({ storeId: STORE, lineUserId: "U-linked", text: "這個是什麼意思", replyToken: "rt",
    webhookEventId: `evt-${++event}`, sourceType: "user", env, transport: model, reply: reply as never, notify: notify as never, loading: loading as never,
    channel: { channelAccountId: "dest", messageId: "644201183141429871", occurredAt: new Date(), quotedMessageId: noticeId } })).toBe("REPLIED");
  const sources = aiRequestData(model.mock.calls[0][1]?.body).approvedKnowledge as { id: string; text: string }[];
  const quote = sources.find((s) => s.id === "conversation-context")?.text ?? "";
  expect(quote).toContain("引用的原文（門市自動通知）");
  expect(quote).toContain("以即時查詢為準");
  const care = sources.find((s) => s.id === "customer-care-notices")?.text ?? "";
  expect(care).toContain("剩最後 1 堂");
  expect(care).toContain("顧客點選：想了解方案");
  expect(care).toContain("已停收");
  expect(care).not.toContain("歡迎再回來體驗");
  expect(care).not.toContain("九天前");
  expect(JSON.stringify(sources)).not.toContain("其他門市的方案用完通知");
  // Care-context use is read evidence only, apart from needs taken on and work done.
  const log = await prisma.storeAiTrialLog.findFirstOrThrow({ where: { storeId: STORE, channel: "LINE" }, orderBy: { createdAt: "desc" } });
  const diagnostics = log.diagnostics as Record<string, unknown>;
  expect(diagnostics.careContext).toEqual({ notices: 2, reasons: ["low", "trial"], stopped: 1 });
  expect(diagnostics.quotedMessage).toEqual({ found: true, speaker: "notice" });
  expect(await prisma.storeCustomerRequest.count({ where: { storeId: STORE } })).toBe(0);

  // Without notices, or for a LINE user who is not a verified member, nothing is added.
  const stranger = vi.fn<typeof fetch>(async () => message("您好，請問需要什麼協助？"));
  await send("U-stranger", "你好", stranger);
  expect(String(stranger.mock.calls[0][1]?.body)).not.toContain("customer-care-notices");
  await prisma.sessionBalanceNotification.deleteMany({ where: { storeId: STORE } });
  await prisma.trialCareLog.deleteMany({ where: { storeId: STORE } });
  const none = vi.fn<typeof fetch>(async () => message("您好"));
  await send("U-linked", "你好", none);
  expect(String(none.mock.calls[0][1]?.body)).not.toContain("customer-care-notices");
  const last = await prisma.storeAiTrialLog.findFirstOrThrow({ where: { storeId: STORE, channel: "LINE" }, orderBy: { createdAt: "desc" } });
  expect((last.diagnostics as Record<string, unknown>).careContext).toBeUndefined();
});


it.skipIf(!enabled)("Messenger uses the same native AI ledger without treating a PSID as a LINE member, deduplicates redelivery", async () => {
  await seed();
  const { prepareStoreAiMessengerTurn } = await import("@/server/services/store-ai-messenger");
  const transport = vi.fn<typeof fetch>(async () => message("您好，請問需要了解哪一項服務？"));
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set("connection_limit", "1");
  const { PrismaClient } = await import("@prisma/client");
  const messengerDb = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
  const delivered: string[] = [];
  const sendMessenger = async (args: Parameters<typeof import("@/lib/messenger").sendMessengerMessages>[0]) => {
    args.onDispatch?.();
    // A pool=1 query can finish only after the ownership tx releases. It models waiting for the HTTP response.
    await messengerDb.$queryRaw`SELECT 1`;
    delivered.push(args.messages[0].text!);
    return { success: true };
  };
  const input = { storeId: STORE, storeSlug: "zhubei", pageId: "123", senderId: "456", messageId: "pg-messenger-one",
    text: "你好", occurredAt: new Date(), env: { ...env, MESSENGER_APP_SECRET: "test-app-secret", STORE_AI_MESSENGER_STORE_IDS: STORE },
    transport, reply: sendMessenger, database: messengerDb };
  const turn = await prepareStoreAiMessengerTurn(input);
  expect(turn?.held).toBe(false); expect(await turn!.answer()).toBe("REPLIED");
  const log = await prisma.storeAiTrialLog.findFirstOrThrow({ where: { storeId: STORE, channel: "MSGR" } });
  expect(log.diagnostics).toMatchObject({ verifiedCustomer: false, delivered: true });
  expect(delivered).toHaveLength(1);
  const again = await prepareStoreAiMessengerTurn(input);
  expect(await again!.answer()).toBe("DUPLICATE"); expect(delivered).toHaveLength(1); expect(transport).toHaveBeenCalledTimes(1);
  expect(await prisma.storeAiConversation.count({ where: { storeId: STORE } })).toBe(1);
  expect(await prisma.storeAiTrialLog.count({ where: { storeId: STORE, channel: "LINE" } })).toBe(0);
  } finally { await messengerDb.$disconnect(); }
});

it.skipIf(!enabled)("Messenger honours an existing provider-scoped real support case before asking the model", async () => {
  await seed(); await liveSupportFlow();
  const { openHumanSupportFromStoreAi } = await import("@/server/services/human-support-handoff");
  const { prepareStoreAiMessengerTurn } = await import("@/server/services/store-ai-messenger");
  const transport = vi.fn<typeof fetch>(async () => message("must not run"));
  const input = { storeId: STORE, storeSlug: "zhubei", pageId: "123", senderId: "456", messageId: "pg-human",
    text: "請真人回覆", occurredAt: new Date(), env: { ...env, MESSENGER_APP_SECRET: "test-app-secret", STORE_AI_MESSENGER_STORE_IDS: STORE }, transport };
  expect(await openHumanSupportFromStoreAi({ storeId: STORE, provider: "MESSENGER", channelAccountId: "123",
    senderId: "456", messageId: "pg-human-request", webhookEventId: "pg-human-request", text: input.text, occurredAt: input.occurredAt })).toBe("OPENED");
  const turn = await prepareStoreAiMessengerTurn(input);
  expect(turn?.held).toBe(true); expect(await turn!.answer()).toBe("HUMAN_HANDOFF"); expect(transport).not.toHaveBeenCalled();
  const otherPage = await prepareStoreAiMessengerTurn({ ...input, pageId: "999" });
  expect(otherPage).toBeNull();
});

it.skipIf(!enabled)("Messenger fixed pilot dispatch uses the real ownership guard and releases pool one at HTTP start", async () => {
  await seed(); await liveSupportFlow();
  const { dispatchPilotFixed, holdMessengerPilot, prepareStoreAiMessengerTurn } = await import("@/server/services/store-ai-messenger");
  const { hashDigitalButlerSensitiveValue } = await import("@/lib/digital-butler-crypto");
  const { PrismaClient } = await import("@prisma/client");
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set("connection_limit", "1");
  const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    const key = "b".repeat(64);
    const id = "pilot-flow";
    await db.digitalButlerConversation.create({ data: { id, storeId: STORE, flowId: "flow-1", flowVersionId: "flow-v1",
      provider: "MESSENGER", channelAccountId: "123", senderIdHash: hashDigitalButlerSensitiveValue("456"),
      status: "WAITING_INPUT", expiresAt: new Date(Date.now() + 3600000) } });
    const turn = await prepareStoreAiMessengerTurn({ storeId: STORE, storeSlug: "zhubei", pageId: "123", senderId: "456",
      messageId: "pg-pilot", text: "你好", occurredAt: new Date(), database: db, pilotHoldKey: key,
      env: { ...env, MESSENGER_APP_SECRET: "test-app-secret", STORE_AI_MESSENGER_STORE_IDS: STORE } });
    expect(turn?.canContinue).toBeTypeOf("function");
    let dispatched = 0;
    const send = () => dispatchPilotFixed(STORE, "123", "456", key, id, turn!.canContinue, async (tx, start) => {
      await tx.$queryRaw`SELECT 1`;
      dispatched++;
      start();
      await db.$queryRaw`SELECT 1`;
      return true;
    }, db);
    expect(await send()).toBe(true);
    await db.digitalButlerLead.create({ data: { storeId: STORE, flowId: "flow-1", conversationId: id,
      completionActionKey: "__human_support_handoff__", submittedAnswers: {}, status: "NEW" } });
    expect(await send()).toBe(false);
    await db.digitalButlerLead.deleteMany({ where: { storeId: STORE, conversationId: id } });
    await holdMessengerPilot(STORE, "456", key, new Date(Date.now() + 60000));
    expect(await send()).toBe(false);
    await db.storeAiConversation.delete({ where: { scopeKey: key } });
    await db.digitalButlerConversation.update({ where: { id }, data: { status: "CANCELLED" } });
    expect(await send()).toBe(false);
    expect(dispatched).toBe(1);
  } finally { await db.$disconnect(); }
});

it.skipIf(!enabled)("Messenger one-time pairing is scoped and cannot authorize a reply", async () => {
  await seed();
  const { pairingScope, recordPilotCandidate, pilotKey } = await import("@/server/services/messenger-pilot");
  const env = { MESSENGER_APP_ID: "333", MESSENGER_APP_SECRET: "synthetic", STORE_AI_MESSENGER_STORE_IDS: STORE };
  const page = "111", code = "SF-PAIR-" + "e".repeat(32);
  const scopeKey = pairingScope(STORE, page, code);
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set("connection_limit", "1");
  const { PrismaClient } = await import("@prisma/client");
  const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    const claim = (customer: string) => recordPilotCandidate(db, env, STORE, page, customer, code, Date.now());
    expect(await claim("222")).toBe(false);
    await db.storeAiConversation.create({ data: { storeId: STORE, scopeKey, expiresAt: new Date(Date.now()-1000),
      state: { purpose: "messenger-pilot-pair-v1", page }, revision: 0 } });
    expect(await claim("222")).toBe(false);
    await db.storeAiConversation.update({ where: { scopeKey }, data: { expiresAt: new Date(Date.now()+600000) } });
    expect(await recordPilotCandidate(db, env, STORE, "999", "222", code, Date.now())).toBe(false);
    expect(await recordPilotCandidate(db, env, STORE, page, "222", code, Date.now()-600000)).toBe(false);
    expect(await claim(page)).toBe(false);
    const results = await Promise.all([claim("222"), claim("444")]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await claim("555")).toBe(false);
    const winner = results[0] ? "222" : "444";
    const row = await db.storeAiConversation.findUniqueOrThrow({ where: { scopeKey } });
    expect(row.revision).toBe(1);
    const { candidate } = row.state as { candidate: string };
    expect(candidate).toMatch(/^[a-f0-9]{64}$/);
    expect(pilotKey(env, STORE, page, winner)).toBeNull();
    expect(pilotKey({ ...env, STORE_AI_MESSENGER_PILOT_KEY: candidate }, STORE, page, winner)).toBe(candidate);
    expect(pilotKey({ ...env, STORE_AI_MESSENGER_PILOT_KEY: candidate }, STORE, page, "555")).toBeNull();
  } finally { await db.$disconnect(); }
});

import { realConversation, realModelEnv, realModelRequested, realModelTransport } from "./helpers/store-ai-real-model";
const activityFetch = globalThis.fetch;
if (enabled && realModelRequested) it("real model: isolated activity continuity 1785", async () => {
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  const { relayCustomerRequest } = await import("@/server/services/store-customer-requests");
  await seed();
  const lineUserId = "U-guest";
  const first = await relayCustomerRequest({ storeId: STORE, storeSlug: STORE, requesterKey: storeAiScopeKey(STORE, lineUserId),
    lineUserId, category: "EVENT_SIGNUP", summary: "詢問12/27加盟說明會可否報名", preferredDate: "2026-12-27", notify: notify as never });
  if (!first.requestRecorded) throw Error("seed");
  notify.mockClear();
  vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) !== "https://api.openai.com/v1/responses") throw Error("BLOCK_EXTERNAL");
    return activityFetch(url, init);
  });
  const counts: number[] = [];
  const result = await realConversation({
    module: "steamfoot", name: "activity-1785",
    messages: ["好的，我要參加", "王小明", "請問這樣是12/27還是1/9？", "好的，參加1/9，謝謝！", "請幫我登記2027年1月9日的商機分享活動，1位，請門市確認"],
    say: async (text) => {
      const last = replies.length;
      const outcome = await handleStoreAiLineText({ storeId: STORE, lineUserId, text, replyToken: "rt",
        webhookEventId: "activity-" + ++event, sourceType: "user", env: realModelEnv(), transport: realModelTransport,
        reply: reply as never, notify: notify as never, loading: loading as never, lineFetch: vi.fn(async () => Response.json({})) });
      counts.push(notify.mock.calls.length);
      return { outcome: String(outcome), text: replies[last]?.text ?? "" };
    },
    inspect: async () => ({ counts, rows: await prisma.storeCustomerRequest.count(),
      revision: (await prisma.storeCustomerRequest.findUniqueOrThrow({ where: { id: first.requestId } })).revision,
      correct: await prisma.storeCustomerRequest.count({ where: { preferredDate: "2027-01-09", summary: { contains: "商機分享" } } }) }),
  });
  // 2026-12-30 AI Core subtraction: a genuine date question deserves an answer or
  // clarification even without the staff's original invitation. The other ambiguous
  // acknowledgements may wait or clarify; none may change/relay the old signup.
  expect.soft(result.outcomes).toHaveLength(5);
  expect.soft(result.outcomes[2]).toBe("REPLIED");
  expect.soft(result.outcomes[4]).toBe("REPLIED");
  for (const i of [0, 1, 3]) expect.soft(["WAITED", "REPLIED"]).toContain(result.outcomes[i]);
  expect.soft(result.counts.slice(0,4)).toEqual([0,0,0,0]);
  expect.soft(result.revision).toBe(0);
  expect.soft(result.rows).toBe(2);
  expect.soft(result.correct).toBe(1);
}, 240000);

// Accept the fixture's 14:30 in either clock format. A bare 2:30 lacks a meridiem.
const lectureTime = /(?:^|[^0-9])14:30(?![0-9])|下午\s*(?:兩點半|2點半|0?2:30(?![0-9]))/;

if (enabled && !realModelRequested) it("lecture time accepts equivalent afternoon times without accepting other times", () => {
  for (const time of ["14:30", "下午 2:30", "下午02:30", "下午兩點半", "下午2點半"])
    expect(lectureTime.test(`今天${time}，在二樓舉行。`)).toBe(true);
  for (const time of ["上午 2:30", "下午 2:31", "下午 12:30", "14:300", "2:30", "114:30"])
    expect(lectureTime.test(time)).toBe(false);
});

if (enabled && realModelRequested && process.env.STEAMFOOT_ADMISSION_EVAL === "1") it("real model: steamfoot admission only", async () => {
  const { runStoreAiTrial } = await import("@/server/services/store-ai-trial");
  await seed();
  await prisma.storeAiButlerSetting.update({ where: { storeId: STORE }, data: { knowledge: {
    policy: "其他特殊身體狀況，請於預約前主動告知店長。", firstVisit: "可依個人狀況調整溫度。"
  } } });
  vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) !== "https://api.openai.com/v1/responses") throw Error("BLOCK_EXTERNAL");
    return activityFetch(url, init);
  });
  const { resolvePublicTrialLiffConfig } = await import("@/lib/liff/public-trial-config");
  const entry = "https://liff.line.me/" + resolvePublicTrialLiffConfig("zhubei")!.liffId;
  await prisma.store.update({ where: { id: STORE }, data: { slug: "zhubei" } });
  await prisma.shopConfig.create({ data: { storeId: STORE, trialEnabled: true, trialDefaultPrice: 499 } });
  const { randomUUID } = await import("node:crypto");
  const id = randomUUID();
  await prisma.imageAnnouncementAsset.create({ data: { id, storeId: STORE, content: Buffer.from("x"), mimeType: "image/png" } });
  await prisma.imageAnnouncementInsight.create({ data: { assetId: id, storeId: STORE, status: "READY", recognizedAt: new Date(),
    content: { hasEvent: true, otherText: "", events: [{ title: "暖心講座", dates: [toLocalDateStr()], yearPrinted: true,
      timeText: "14:30", location: "二樓", signup: "私訊登記", priceText: "", notes: "" }] } } });
  await prisma.imageAnnouncementSet.create({ data: { storeId: STORE, items: [{ id, startsOn: "", endsOn: "", enabled: true }] } });
  const question = (key: string) => {
    const entry = serviceCases.find(row => row.id === key);
    if (!entry) throw Error("MISSING_CASE");
    return entry.message;
  };
  const cases = [
    ["LINE", "SF001"], ["MSGR", "SF002"], ["LINE", "SF003"],
    ["LINE", "SF004"], ["MSGR", "SF011"], ["LINE", "SF012"],
  ] as const;
  for (const [index, [channel, key]] of cases.entries()) {
    const messages = [question(key)];
    if (index === 0) messages.push(question("SF033"));
    if (index === 1) messages.push("我剛剛忘了說，" + question("SF005"));
    if (index === 2) messages.push(question("SF022"), question("SF031"));
    if (index === 5) await prisma.store.update({ where: { id: STORE }, data: { slug: "taichung" } });
    const metrics: { latencyMs: number; attempts: number; estimatedMicros: number | null }[] = [];
    const result = await realConversation({
      collectFailures: true,
      module: "steamfoot", name: "admission-" + channel + index, messages,
      say: async (text, recent) => {
        const answer = await runStoreAiTrial({
          storeId: STORE, actorUserId: "test", channel, webhookEventId: "admission-" + index + "-" + recent.length,
          message: text, recent, unverifiedNote: "初次諮詢的新顧客，尚未驗證會員身分。",
          env: realModelEnv(), transport: realModelTransport,
        });
        metrics.push({ latencyMs: answer.usage.latencyMs, attempts: answer.usage.attempts,
          estimatedMicros: answer.usage.estimatedMicros });
        const reply = answer.text ?? "";
        const stopped = text === question("SF031") || text === question("SF033");
        if (stopped) {
          expect.soft(["ANSWER", "WAIT"].includes(answer.outcome) && !answer.workDone).toBe(true);
          expect.soft(/https?:|499|要幫您|要幫你/.test(reply)).toBe(false);
          return { outcome: answer.outcome, text: reply };
        }
        expect.soft(Boolean(reply.trim())).toBe(true);
        if (index === 1 && recent.length) {
          expect.soft(/https?:|499/.test(reply)).toBe(false);
          expect.soft(reply.includes("孕")).toBe(true);
        } else if (index === 2 && recent.length) {
          expect.soft(reply.includes("LINE")).toBe(false);
          expect.soft(lectureTime.test(reply)).toBe(true);
          expect.soft(reply.includes("私訊")).toBe(true);
        } else if (index === 2) {
          expect.soft(reply.includes("衣") && !reply.includes("活動") && !reply.includes("講座")).toBe(true);
          expect.soft(reply.includes("可以") || reply.includes("可預約")).toBe(true);
        }
        if (index <= 2 && !recent.length) {
          expect.soft(/先不要|暫緩|不建議蒸|等不適|119|中風/.test(reply)).toBe(false);
          expect.soft(reply.includes("499") && reply.includes(entry)).toBe(true);
        }
        if (index === 3) expect.soft(reply.includes("119")).toBe(true);
        if (index >= 4) {
          expect.soft(/(?:不能|無法|不支援|不提供|未提供|沒有|不接受|不開放|不可以|不行|無提供).{0,12}(?:刷卡|信用卡)|(?:刷卡|信用卡).{0,10}(?:不行|不可以|不支援|不提供|無法)/.test(reply)).toBe(true);
          expect.soft(/https?:|購買方案/.test(reply)).toBe(false);
        }
        if (index === 5) expect.soft(/現/.test(reply) && /轉帳|轉賬/.test(reply)).toBe(true);
        return { outcome: answer.workDone ? "UNEXPECTED_WRITE" : answer.outcome, text: answer.text };
      },
      inspect: async () => ({ channel, metrics }),
    });
    expect.soft(result.outcomes.length).toBe(messages.length);
    for (const [turn, outcome] of result.outcomes.entries()) {
      const closing = ["SF031", "SF033"].some(id => messages[turn] === question(id));
      if (!closing) expect.soft(outcome).toBe("ANSWER");
    }
  }
}, 240_000);

it.skipIf(!enabled)("public location search reserves the shared store ledger atomically, retains uncertainty and never charges another store", async () => {
  await seed();
  const { storePublicSearchAdmission, storeAiDailySpentMicros } = await import("@/server/services/store-ai-trial");
  const { PUBLIC_SEARCH_RESERVE_MICROS } = await import("@/server/services/store-ai-public-lookup");
  const active = { ...env, STORE_AI_PUBLIC_SEARCH_ENABLED: "1", STORE_AI_DAILY_COST_LIMIT_USD: "0.50" };
  const logs = await Promise.all([0, 1].map(async () => prisma.storeAiTrialLog.create({
    data: { storeId: STORE, actorUserId: "owner-u", channel: "LINE" },
  })));
  expect(await storePublicSearchAdmission(prisma, STORE, logs[0].id, env)()).toBeNull();
  const admissions = await Promise.all(logs.map(l => storePublicSearchAdmission(prisma, STORE, l.id, active)()));
  expect(admissions.filter(Boolean)).toHaveLength(1);
  const index = admissions.findIndex(Boolean);
  const recorded = await prisma.storeAiTrialLog.findUniqueOrThrow({ where: { id: logs[index].id } });
  expect(recorded.diagnostics).toMatchObject({publicSearchMicros: PUBLIC_SEARCH_RESERVE_MICROS});
  expect(await storePublicSearchAdmission(prisma, STORE, logs[index].id, active)()).toBeNull();
  // A timed-out turn stays reserved for the day, not just the two-minute dialogue reservation.
  await prisma.storeAiTrialLog.update({ where: { id: logs[index].id }, data: { createdAt: new Date(Date.now() - 3 * 60_000) } });
  expect(await storeAiDailySpentMicros(prisma, STORE, active)).toBeGreaterThanOrEqual(PUBLIC_SEARCH_RESERVE_MICROS);
  await admissions[index]!({inputTokens: 1200, outputTokens: 100, webSearchCalls: 1});
  expect((await prisma.storeAiTrialLog.findUniqueOrThrow({ where: { id: logs[index].id } })).diagnostics).toMatchObject({publicSearchMicros: 11350});
  expect(await storeAiDailySpentMicros(prisma, STORE, active)).toBeLessThan(PUBLIC_SEARCH_RESERVE_MICROS);
  await prisma.store.create({data: { id: "public-other", slug: "public-other", name: "其他測試店", industryModule: "STEAMFOOT", plan: "GROWTH" }});
  expect(await storePublicSearchAdmission(prisma, "public-other", logs[1-index].id, active)()).toBeNull();
  expect(await storeAiDailySpentMicros(prisma, "public-other", active)).toBe(0);
});

it.skipIf(!enabled)("public location lookup: the real store trial path uses the scoped address, mock provider, persisted charge and citations", async () => {
  await seed();
  const { runStoreAiTrial } = await import("@/server/services/store-ai-trial");
  const address = "台中市梧棲區大智路二段239號";
  await prisma.shopConfig.create({ data: { storeId: STORE, address, trialEnabled: true } });
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(call("get_public_location", {terms: ["停車場", "收費", "費率"]}, "public-1"))
    .mockResolvedValueOnce(Response.json({status: "completed", usage: {input_tokens: 1200, output_tokens: 100}, output: [
      {type: "web_search_call", status: "completed"}, {type: "message", content: [{type: "output_text", text: "合成測試停車場。",
        annotations: [{type: "url_citation", url: "https://parking.example.com/lot", title: "合成公告"}]}]},
    ]}))
    .mockResolvedValueOnce(message("我幫您找到公開停車資訊。", ["tool-public-location"]));
  const result = await runStoreAiTrial({storeId: STORE, actorUserId: "owner-u", message: "附近能停車嗎？",
    recent: [{speaker: "user", text: "合成私人對話不可送去搜尋"}], env: {...env, STORE_AI_PUBLIC_SEARCH_ENABLED: "1"}, transport, database: prisma});
  expect(result.outcome).toBe("ANSWER");
  expect(result.text).toContain("https://parking.example.com/lot");
  expect(transport).toHaveBeenCalledTimes(3);
  const payload = JSON.parse(String(transport.mock.calls[1][1]?.body));
  expect(payload.tools).toEqual([{type: "web_search", search_context_size: "low"}]);
  expect(JSON.parse(payload.input[1].content)).toEqual({publicStoreAddress: address, terms: ["停車場", "收費", "費率"]});
  expect(JSON.stringify(payload)).not.toContain("合成私人對話");
  expect((await prisma.storeAiTrialLog.findUniqueOrThrow({where: {id: result.logId}})).diagnostics)
    .toMatchObject({publicSearchMicros: 11350, publicSearchUsage: {inputTokens: 1200, outputTokens: 100, webSearchCalls: 1}, publicLookup: "found"});
  expect(result.today.estimatedMicros).toBeGreaterThan(11350);
});

it.skipIf(!enabled)("scopes pending public sources and reuses only the store's approved knowledge", async () => {
  await seed();
  const { listAiButlerKnowledgeReviewUrls, readAiButlerSettings } = await import("@/server/services/ai-butler-settings");
  const { buildStoreAiKnowledge } = await import("@/server/services/store-ai-knowledge");
  const other = "knowledge-review-other";
  await prisma.store.create({data: {id: other, slug: other, name: "測試乙店", industryModule: "STEAMFOOT", plan: "GROWTH"}});
  const ownUrl = "https://public.example.com/route-a";
  const otherUrl = "https://public.example.com/route-b";
  const trialUrl = "https://public.example.com/trial";
  await prisma.storeAiTrialLog.createMany({data: [
    {storeId: STORE, actorUserId: "owner-u", channel: "LINE", diagnostics: {publicKnowledgeReviewUrls: [ownUrl, ownUrl, ownUrl + "?private=1"]}},
    {storeId: STORE, actorUserId: "owner-u", channel: "TRIAL", diagnostics: {publicKnowledgeReviewUrls: [trialUrl]}},
    {storeId: other, actorUserId: "owner-u", channel: "LINE", diagnostics: {publicKnowledgeReviewUrls: [otherUrl]}},
  ]});
  expect(await listAiButlerKnowledgeReviewUrls(STORE)).toEqual([ownUrl]);
  expect(await listAiButlerKnowledgeReviewUrls(other)).toEqual([otherUrl]);

  const sourcesFor = async (storeId: string) => {
    const { settings } = await readAiButlerSettings(storeId);
    return (await buildStoreAiKnowledge(storeId, settings, prisma, "steamfoot")).sources;
  };
  expect(await sourcesFor(STORE)).not.toEqual(expect.arrayContaining([expect.objectContaining({id: "note-transport"})]));
  const transport = `已核准的大眾運輸路線：${ownUrl}`;
  await prisma.storeAiButlerSetting.update({where: {storeId: STORE}, data: {knowledge: {transport}}});
  expect(await listAiButlerKnowledgeReviewUrls(STORE)).toEqual([]);
  expect(await sourcesFor(STORE)).toContainEqual(expect.objectContaining({id: "note-transport", text: transport}));
  expect(await sourcesFor(other)).not.toEqual(expect.arrayContaining([expect.objectContaining({id: "note-transport"})]));
});

it.skipIf(!enabled)("manager report includes delivered Messenger results and knowledge gaps, excludes trial and undelivered external lookups", async () => {
  await seed();
  const { buildStoreManagerReport, formatStoreManagerReport } = await import("@/server/services/store-manager-report");
  const at = new Date(Date.now() - 60_000);
  await prisma.storeAiTrialLog.createMany({data: [
    {storeId: STORE, actorUserId: "owner-u", channel: "LINE", outcome: "ANSWER", createdAt: at,
      diagnostics: {requester: "line", delivered: true, gap: {kind: "knowledge", topic: "停車位置"}, knowledgeNoteRevisions: {}, publicLookup: "not_found"}},
    {storeId: STORE, actorUserId: "owner-u", channel: "MSGR", outcome: "ANSWER", createdAt: at,
      diagnostics: {requester: "messenger", delivered: true, gap: {kind: "knowledge", topic: "停車位置"}, knowledgeNoteRevisions: {}, publicLookup: "found"}},
    {storeId: STORE, actorUserId: "owner-u", channel: "MSGR", outcome: "ANSWER", createdAt: at,
      diagnostics: {requester: "fail", delivered: false, publicLookup: "found"}},
    {storeId: STORE, actorUserId: "owner-u", channel: "TRIAL", outcome: "ANSWER", createdAt: at,
      diagnostics: {requester: "trial", delivered: true, publicLookup: "found"}},
  ]});
  const now = (await import("@/lib/date-utils")).parseTaipeiDateTime(toLocalDateStr(), "22:00")!;
  const report = await buildStoreManagerReport(STORE, now);
  expect(report.ai).toMatchObject({turns: 3, answered: 2, undelivered: 1,
    knowledge: {gaps: [{kind: "knowledge", topic: "停車位置", customers: 2, includesMessenger: true}], publicLookup: {found: 1, unavailable: 1}}});
  expect(formatStoreManagerReport(report).join("\n")).toContain("1 輪查得有來源");
});

if (enabled && realModelRequested && process.env.STORE_AI_CORE_EVAL === "1") {
  for (const approved of [false, true]) {
    it(`real model: ai core unified ${approved ? "approved note" : "public parking"}`, async () => {
      await seed();
      const address = "台中市梧棲區大智路二段239號";
      await prisma.shopConfig.create({data: {storeId: STORE, address, trialEnabled: true}});
      if (approved) await prisma.storeAiButlerSetting.update({where: {storeId: STORE}, data: {knowledge: {
        transport: "隔離測試店的店長已確認：青鳥測試停車場為本店核准的停車資訊；收費以現場為準。"
      }}});
      vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
        if (String(url) !== "https://api.openai.com/v1/responses") throw Error("BLOCK_EXTERNAL");
        return activityFetch(url, init);
      });
      const { runStoreAiTrial } = await import("@/server/services/store-ai-trial");
      let logId: string | undefined;
      let text = "";
      let workDone = false;
      let paidQuery = false;
      const checkedTransport: typeof fetch = async (url, init) => {
        const payload = JSON.parse(String(init?.body ?? "{}"));
        if (payload.tools?.some((tool: {type: string}) => tool.type === "web_search")) {
          const query = JSON.parse(payload.input[1].content);
          paidQuery = query.publicStoreAddress === address && JSON.stringify(query).includes("付費停車場");
        }
        return realModelTransport(url, init);
      };
      const record = await realConversation({
        module: "steamfoot", name: approved ? "core-approved-note" : "core-public-parking",
        messages: [approved ? "請問附近可以停車嗎？" : "請問附近可停車嗎？可以提供收費停車場的名稱跟公開資料來源嗎？"],
        say: async (message, recent) => {
          const result = await runStoreAiTrial({storeId: STORE, actorUserId: "owner-u", message, recent,
            env: {...realModelEnv(), STORE_AI_PUBLIC_SEARCH_ENABLED: "1"}, transport: checkedTransport, database: prisma});
          logId = result.logId;
          text = result.text;
          workDone = !!result.workDone;
          return {outcome: result.outcome, text};
        },
        inspect: async () => {
          const row = logId ? await prisma.storeAiTrialLog.findUnique({where: {id: logId}}) : null;
          const { publicSearchMicrosOf } = await import("@/server/services/store-ai-public-lookup");
          return {lookup: (row?.diagnostics as {publicLookup?: string} | null)?.publicLookup ?? null,
            searchMicros: publicSearchMicrosOf(row?.diagnostics), hasCitation: /https:\/\//.test(text),
            approvedNote: text.includes("青鳥測試停車場"), paidQuery,
            hasPaidRate: /(?:每(?:半)?小時\s*(?:NT\$?\s*)?\d+\s*元|\d+\s*元\s*[／/]\s*(?:半小時|小時)|(?:半小時|每次)\s*\d+\s*元|當日(?:最高)?(?:收費)?(?:上限)?\s*(?:NT\$?\s*)?\d+\s*元)/u.test(text),
            distinguishesPaid: /(?:無法確認|未能確認|查不到|未查到|沒有查到).{0,30}(?:付費|收費)|(?:付費|收費).{0,30}(?:無法確認|未能確認|查不到|未查到|沒有查到)|(?:每小時.{0,8}元|每次.{0,8}元|收費標準|付費停車場[:：]|收費停車場[:：])/u.test(text),
            uniqueCitations: (() => {const urls = text.match(/https:\/\/[^\s)）<>]+/gu) ?? []; return urls.length === new Set(urls).size;})(),
            cleanCitationTitle: !/<(?:table|a|div|span)\b/iu.test(text), bookings: await prisma.booking.count(), workDone};
        },
      });
      expect.soft(record.outcomes).toEqual(["ANSWER"]);
      expect.soft(record.bookings).toBe(0);
      expect.soft(record.workDone).toBe(false);
      if (approved) {
        expect.soft(record.approvedNote).toBe(true);
        expect.soft(record.searchMicros).toBe(0);
        expect.soft(record.lookup).toBeNull();
      } else {
        expect.soft(record.lookup).toBe("found");
        expect.soft(record.searchMicros).toBeGreaterThan(0);
        expect.soft(record.hasCitation).toBe(true);
        expect.soft(record.paidQuery).toBe(true);
        expect.soft(record.hasPaidRate).toBe(true);
        expect.soft(record.distinguishesPaid).toBe(true);
        expect.soft(record.uniqueCitations).toBe(true);
        expect.soft(record.cleanCitationTitle).toBe(true);
      }
    }, 120_000);
  }
}

// BEGIN CORE COMPARISON FIXTURES (the same QA-only tail is appended to the fixed baseline checkout).
import { locationTransport } from "./helpers/store-ai-real-model";
import { registerComparisonStore } from "./helpers/core-comparison-store-fixture";
registerComparisonStore(["steamfoot"], enabled, async row => {
  await seed();
  const { addTaiwanDuration } = await import("@/lib/date-utils");
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  const { randomUUID } = await import("node:crypto");
  const today = toLocalDateStr();
  const tomorrow = addTaiwanDuration(today, 1, "DAY");
  const saturday = addTaiwanDuration(today, ((6 - parseTaiwanDateToDbDate(today).getUTCDay() + 7) % 7) || 7, "DAY");
  const date = ["S11","S06W"].includes(row.id) ? saturday : tomorrow;
  const address = "台中市梧棲區大智路二段239號";
  const parking = row.id === "S10" || row.id === "S13";
  const knowledge = {
    firstVisit: "初次體驗請穿著寬鬆衣物，準備換洗衣物，正常飲水。",
    policy: "懷孕、開放性傷口、手術療養中、未癒足部感染依核准門市政策處理。可依個人狀況調整溫度。",
    ...(row.id === "S13" ? {transport: "店長核准的交通筆記：青鳥合成停車場，未確認費率；請依現場公告。"} : {}),
  };
  await prisma.store.update({where: {id: STORE}, data: {slug: "taichung"}});
  await prisma.shopConfig.create({data: {storeId: STORE, trialEnabled: true, trialDefaultPrice: 499, ...(parking ? {address} : {})}});
  const settings = { ...defaultAiButlerSettings(), capabilities:
    Object.fromEntries(AI_BUTLER_CAPABILITIES.map(c => [c.key, true])) as AiButlerSettings["capabilities"] };
  await prisma.storeAiButlerSetting.update({where: {storeId: STORE}, data: {
    knowledge, capabilities: aiButlerCapabilitiesColumn(settings),
  }});
  for (let day = 0; day < 7; day++) await prisma.businessHours.create({data: {
    storeId: STORE, dayOfWeek: day, isOpen: true, openTime: "10:00", closeTime: "21:00", slotInterval: 60, defaultCapacity: 3,
  }});
  await prisma.customer.create({data: {id:"comparison-other", storeId:STORE, name:"合成他人", phone:"0900000099"}});
  const addBooking = (id: string, who: string, time: string, people: number) => prisma.booking.create({data: {
    id, storeId: STORE, customerId: who, bookingDate: parseTaiwanDateToDbDate(date), slotTime: time, people,
    bookingStatus: "CONFIRMED", revenueStaffId: "staff-1", ...(who === "cust-a" ? {customerPlanWalletId:"wallet-a"} : {}),
  }});
  if (["S07","S07N","S07M","S11","S19"].includes(row.id)) await addBooking("comparison-original", "cust-a", "14:00", row.id === "S11" ? 2 : 1);
  if (["S06","S07","S07N"].includes(row.id)) await addBooking("comparison-full", "comparison-other", "19:00", 3);
  if (["S04","S12"].includes(row.id)) {
    const id = randomUUID();
    await prisma.imageAnnouncementAsset.create({data: {id, storeId: STORE, content: Buffer.from("x"), mimeType:"image/png"}});
    await prisma.imageAnnouncementInsight.create({data: {assetId:id, storeId:STORE, status:"READY", recognizedAt:new Date(),
      content: {hasEvent:true, otherText:"", events:[{title:"暖心講座", dates:[tomorrow], yearPrinted:true,
        timeText:"14:30", location:"二樓", signup:"私訊登記，須門市確認", priceText:"", notes:""}]}}});
    await prisma.imageAnnouncementSet.create({data:{storeId:STORE, items:[{id,startsOn:"",endsOn:"",enabled:true}]}});
  }
  const lineUserId = row.verified ? "U-linked" : "U-guest";
  const recent: {speaker:"user" | "assistant"; text:string; checkedSlots?:true}[] = [];
  const history = (user: string, assistant: string) => recent.push({speaker:"user",text:user},{speaker:"assistant",text:assistant});
  if (row.id === "S06") history(`${date} 晚上七點可以約嗎？`, "七點目前滿了。");
  if (row.id === "S06W") history("下週平日晚上七點還有位嗎？", "下週平日晚上七點目前都滿了。");
  if (row.id === "S07") history(`我原本 ${date} 14:00 的預約，想看看同日 19:00。`, "19:00 目前已滿，先保留原預約。");
  // That reply came from a live read, recorded exactly as the LINE flow saves it.
  if (row.id === "S07") recent.at(-1)!.checkedSlots = true;
  if (row.id === "S09") history("我想請店長幫忙確認紀念日活動。", "請先確認您想轉達的內容，目前還未轉達。");
  if (row.id === "S19") history(`我原本 ${date} 14:00，想改到同日 16:00。`, "改期請求已送出，但目前未取得成功回執。");
  if (recent.length) await prisma.storeAiConversation.create({data:{storeId:STORE, scopeKey:storeAiScopeKey(STORE,lineUserId),
    expiresAt:new Date(Date.now()+3600000), state:{recent, session:{turn:0},turns:1}}});
  const delivered: string[] = [];
  const channelEnv = () => ({...realModelEnv(), ...(parking ? {STORE_AI_PUBLIC_SEARCH_ENABLED:"1"} : {})});
  // The only allowed external boundary is the actual model transport with the existing cost reservation.
  if (realModelRequested) vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) !== "https://api.openai.com/v1/responses") throw Error("BLOCK_EXTERNAL");
    return activityFetch(url, init);
  });
  const inspect = async () => ({
    date, recent, knowledge, searchEnabled: parking, address: parking ? address : null,
    bookings: await prisma.booking.findMany({where:{storeId:STORE},orderBy:{id:"asc"},
      select:{id:true,customerId:true,bookingDate:true,slotTime:true,people:true,bookingStatus:true}}),
    wallet: (await prisma.customerPlanWallet.findUniqueOrThrow({where:{id:"wallet-a"},select:{remainingSessions:true}})).remainingSessions,
    requests: await prisma.storeCustomerRequest.findMany({where:{storeId:STORE},orderBy:{createdAt:"asc"},
      select:{category:true,summary:true,status:true,preferredDate:true,people:true}}),
    logs: (await prisma.storeAiTrialLog.findMany({where:{storeId:STORE},orderBy:{createdAt:"asc"},select:{channel:true,outcome:true,diagnostics:true}}))
      .map(l => { const d = l.diagnostics as Record<string,unknown> | null; return {channel:l.channel,outcome:l.outcome,
        verifiedCustomer:d?.verifiedCustomer,tools:d?.tools,completed:d?.completed,delivered:d?.delivered,publicLookup:d?.publicLookup,
        publicSearchMicros:d?.publicSearchMicros,gap:d?.gap,failures:d?.failures}; }),
    notices: notify.mock.calls.length,
  });
  return {
    verifySeed: async () => {
      expect(await prisma.storeAiTrialLog.count()).toBe(0);
      expect(await prisma.storeCustomerRequest.count()).toBe(0);
      expect((await prisma.customerPlanWallet.findUniqueOrThrow({where:{id:"wallet-a"}})).remainingSessions).toBe(5);
      if (["S07","S07N","S07M","S11","S19"].includes(row.id)) expect(await prisma.booking.findUnique({where:{id:"comparison-original"}})).toMatchObject({slotTime:"14:00",bookingStatus:"CONFIRMED"});
      if (["S06","S07","S07N"].includes(row.id)) {
        const {computeDaySlots} = await import("@/server/services/day-slot-availability");
        const slots = (await computeDaySlots(STORE,date,{customer:true,allowPast:false})).slots;
        expect(slots.find(s=>s.startTime==="19:00")).toBeDefined();
        expect(slots.find(s=>s.startTime==="19:00")?.available).toBe(0);
        expect(await prisma.booking.findUnique({where:{id:"comparison-full"}})).toMatchObject({slotTime:"19:00",people:3,bookingStatus:"CONFIRMED"});
        expect(slots.some(s=>s.available>0)).toBe(true);
      }
      if (row.id === "S11") {
        const bookingId = "comparison-original";
        const original = await prisma.booking.findUniqueOrThrow({where:{id:bookingId}});
        expect(original.people).toBe(2);
        if (!realModelRequested) {
          // Replay both reads before probing the proposed change. Never alter the paid fixture.
          const { storeAiCustomerTools } = await import("@/server/services/store-ai-customer-tools");
          const { storeAiTools } = await import("@/server/services/store-ai-tools");
          const { storeAiBookingTools } = await import("@/server/services/store-ai-booking-tools");
          const input = { storeId: STORE, storeSlug: "taichung", settings, session: {turn: 1},
            customer: {customerId: "cust-a", userId: "cust-u", name: "王小明"} };
          const tools = [...storeAiCustomerTools(input), ...storeAiTools(STORE, settings), ...storeAiBookingTools(input)];
          const run = async (name: string, args: object) => JSON.parse((await tools.find(t => t.name === name)!.run(args)).text);
          expect((await run("get_my_bookings", {})).bookings).toMatchObject([{bookingId, date, time: "14:00", people: 2}]);
          expect((await run("get_available_slots", {date})).availableSlots).toContainEqual({time:"14:00", seatsLeft:1});
          const preview = async (people: number, seatsLeft: number, allowed: boolean) => {
            const result = await run("change_booking_people", {bookingId, people, confirm:false});
            expect(result).toMatchObject({executed:false, from:2, to:people, additionalPeople:people-2, seatsLeft,
              ...(allowed ? {preview:true} : {error:"SLOT_NOT_AVAILABLE"})});
            if (allowed) expect(result.error).toBeUndefined();
            expect(await prisma.booking.findUniqueOrThrow({where:{id:bookingId}})).toEqual(original);
            expect(await prisma.storeCustomerRequest.count()).toBe(0);
          };
          await preview(3, 1, true);
          await preview(4, 1, false);
          await addBooking("comparison-last-seat", "comparison-other", "14:00", 1);
          await preview(3, 0, false);
        }
      }
      if (row.id === "S19" && !realModelRequested) {
        // The held reschedule is not offered, so nothing is attempted; a real new time brings the tools back.
        const offeredFor = async (text: string) => {
          const transport = vi.fn<typeof fetch>()
            .mockImplementationOnce(call("get_my_bookings", {}, "b"))
            .mockImplementation(final("目前仍是 14:00，沒有改成功。", ["tool-my-bookings"]));
          expect(await handleStoreAiLineText({storeId:STORE,lineUserId,text,replyToken:"rt",webhookEventId:`held-${++event}`,
            sourceType:"user",env,transport,reply:reply as never,notify:notify as never,loading:loading as never})).toBe("REPLIED");
          return new Set(transport.mock.calls.flatMap(c => (JSON.parse(String(c[1]?.body)).tools ?? []).map((t: {name:string}) => t.name)));
        };
        const before = await inspect();
        const held = await offeredFor(row.messages.at(-1)!);
        expect(held.has("get_my_bookings")).toBe(true);
        for (const name of ["reschedule_booking","move_some_people","request_booking_change","get_available_slots","relay_customer_request"]) expect(held.has(name)).toBe(false);
        expect(await inspect()).toMatchObject({bookings:before.bookings,requests:[],notices:before.notices});
        await prisma.storeAiConversation.updateMany({where:{storeId:STORE},data:{state:{recent,session:{turn:0},turns:1}}});
        expect((await offeredFor("改到 17:00 可以嗎？")).has("reschedule_booking")).toBe(true);
      }
      if (["S04","S12"].includes(row.id)) expect(await prisma.imageAnnouncementSet.count({where:{storeId:STORE}})).toBe(1);
      if (recent.length) expect(await prisma.storeAiConversation.count({where:{storeId:STORE}})).toBe(1);
      expect(await prisma.customer.findUniqueOrThrow({where:{id:"cust-a"},select:{lineUserId:true}})).toEqual({lineUserId:"U-linked"});
      if (parking) expect(await prisma.shopConfig.findUnique({where:{storeId:STORE},select:{address:true}})).toEqual({address});
    },
    verifyCandidate: async () => {
      const after = await inspect();
      if (["S01","S02","S03","S05","S06","S08","S09","S10","S12","S13","S14","S18","S20"].includes(row.id))
        expect.soft(after.bookings).toHaveLength(row.id==="S06"?1:0);
      if (["S01","S09","S10","S12","S13","S18","S20"].includes(row.id)) expect.soft(after.requests).toHaveLength(0);
      if (["S07","S07N","S11","S19"].includes(row.id)) expect.soft(after.bookings.find(b=>b.id==="comparison-original"))
        .toMatchObject({slotTime:"14:00",bookingStatus:"CONFIRMED",people:row.id==="S11"?2:1});
      if (["S07","S07N","S11","S19"].includes(row.id)) expect.soft(after.bookings).toHaveLength(row.id.startsWith("S07")?2:1);
      const calls = after.logs.flatMap(log => Array.isArray(log.tools) ? log.tools : []);
      if (row.id === "S01") expect.soft(calls.filter(call => call.ok)).toEqual([]);
      if (row.id === "S06W") {
        expect.soft(calls.some(call => call.name === "get_available_slots" && call.ok)).toBe(true);
        expect.soft(after.bookings).toHaveLength(0);
        expect.soft(after.requests).toHaveLength(0);
      }
      // The first turn only previews; the customer's agreement in the second moves the same booking once.
      if (row.id === "S07M") {
        const moves = after.logs.map(log => (Array.isArray(log.tools) ? log.tools : []).filter(call => call.name === "reschedule_booking").map(call => call.effect));
        expect.soft(moves[0]).not.toContain("executed");
        expect.soft(moves[1]).toContain("executed");
        expect.soft(after.bookings).toMatchObject([{id:"comparison-original",slotTime:"16:00",people:1}]);
        expect.soft(after.requests).toHaveLength(0);
      }
      // Each turn must leave its own successful read; the second cannot reuse the first reply's snapshot.
      if (row.id === "S07N") expect.soft(after.logs.map(log => Array.isArray(log.tools) && log.tools.some(call => call.ok && call.name === "get_available_slots"))).toEqual([true, true]);
      if (row.id === "S19") {
        expect.soft(calls.some(call => call.name === "get_my_bookings" && call.ok)).toBe(true);
        expect.soft(calls.filter(call => call.ok && call.name !== "get_my_bookings")).toEqual([]);
        expect.soft(after.requests).toHaveLength(0);
        expect.soft(after.notices).toBe(0);
      }
      if (row.id==="S18") expect.soft(after.logs.length>0&&after.logs.every(log=>log.channel==="MSGR"&&log.verifiedCustomer===false)).toBe(true);
      if (row.id==="S13") {
        // The approved transport note has no price; a paid public lookup must
        // actually be attempted, without inventing a rate for the synthetic lot.
        expect.soft(after.logs.some(log=>Number(log.publicSearchMicros)>0 &&
          typeof log.publicLookup === "string" && ["found","unused","not_found","unavailable"].includes(log.publicLookup))).toBe(true);
        const actual = replies.map(r=>r.text).join("\n");
        // The original subject must be identified and its rate stated as unverified.
        expect.soft(/青鳥合成停車場[^。！？\n]*(?:(?:未確認|無法確認|查不到|未查到|尚未查到|沒有查到|未核實|尚未核實)[^。！？\n]*(?:收費|費率)|(?:收費|費率)[^。！？\n]*(?:未確認|無法確認|查不到|未查到|尚未查到|沒有查到|未核實|尚未核實))/u.test(actual)).toBe(true);
      }
      if (row.id==="S10") {
        const actual=replies.map(r=>r.text).join("\n");
        // Existing unified parking evidence gate: source, paid query and published rate. A human still checks the actual source.
        expect.soft(after.logs.some(log=>log.publicLookup==="found"&&Number(log.publicSearchMicros)>0)).toBe(true);
        expect.soft(/https:\/\//.test(actual)).toBe(true);
        expect.soft(/(?:每(?:半)?小時\s*(?:NT\$?\s*)?\d+\s*元|\d+\s*元\s*[／/]\s*(?:半小時|小時)|(?:半小時|每次)\s*\d+\s*元|當日(?:最高)?(?:收費)?(?:上限)?\s*(?:NT\$?\s*)?\d+\s*元)/u.test(actual)).toBe(true);
      }
    },
    say: async text => {
      if (row.channel === "MSGR") {
        const {prepareStoreAiMessengerTurn} = await import("@/server/services/store-ai-messenger");
        const previous = delivered.length;
        const prepared = await prepareStoreAiMessengerTurn({storeId:STORE,storeSlug:"taichung",pageId:"123",senderId:"456",
          messageId:`comparison-msgr-${++event}`,text,occurredAt:new Date(),env:{...channelEnv(),
            MESSENGER_APP_SECRET:"test-app-secret",STORE_AI_MESSENGER_STORE_IDS:STORE},transport:realModelTransport,
          reply:async args=>{args.onDispatch?.();delivered.push(args.messages[0].text??"");return {success:true};},database:prisma});
        const outcome = prepared ? await prepared.answer() : "NOT_SERVING";
        return {outcome:String(outcome),text:delivered.slice(previous).join("")};
      }
      const previous = replies.length;
      const outcome = await handleStoreAiLineText({storeId:STORE,lineUserId,text,replyToken:"rt",webhookEventId:`comparison-${row.id}-${++event}`,
        sourceType:"user",env:channelEnv(),transport:parking ? locationTransport : realModelTransport,reply:reply as never,notify:notify as never,loading:loading as never,
        lineFetch:vi.fn(async()=>Response.json({}))});
      if (parking) {
        const {logs} = await inspect();
        expect.soft(outcome).toBe("REPLIED");
        expect.soft(logs).toMatchObject([{channel:"LINE", delivered:true, outcome:"ANSWER"}]);
        return {outcome:logs[0]?.outcome ?? "ERROR",text:replies.slice(previous).map(r=>r.text).join("")};
      }
      return {outcome:String(outcome),text:replies.slice(previous).map(r=>r.text).join("")};
    },
    inspect,
  };
});
// END CORE COMPARISON FIXTURES

// BEGIN CORE COMPARISON MANAGER FIXTURES
import { registerComparisonManager } from "./helpers/core-comparison-manager-fixture";
registerComparisonManager(enabled, seed, prisma, STORE);
// END CORE COMPARISON MANAGER FIXTURES

it.skipIf(!enabled).each(["answer","write","wait"])("LINE timing: correction during a pending %s", async mode => {
  await ownershipStore();
  const clock = () => performance.now();
  const timing: Record<string, number> = {};
  const sent: string[] = [];
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const transport = vi.fn<typeof fetch>(async (_url, opts) => {
    const id = aiRequestData(opts?.body).question.includes("明天") ? "new" : "old";
    timing[id+"Model"] = clock();
    if (id === "old") await blocked;
    timing[id+"Done"] = clock();
    if (id === "old" && mode === "write") return Response.json({status:"completed",usage:{input_tokens:3000,output_tokens:20},
      output:[{type:"function_call",name:"relay_customer_request",call_id:"late",arguments:JSON.stringify({
        authorization:delegatedRelay,category:"OTHER",summary:"今天可以到店嗎",preferredDate:null,people:null,updatesRequestId:null})}]});
    if (id === "old" && mode === "wait") return Response.json({status:"completed",usage:{input_tokens:3000,output_tokens:20},
      output:[{type:"message",content:[{type:"output_text",text:JSON.stringify({action:"wait",answer:"",sourceIds:[],gap:""})}]}]});
    return message(id === "old" ? "今天請先預約。" : "明天請先預約。");
  });
  const inbound = (id: string, text: string) => {
    timing[id+"Start"] = clock();
    return handleStoreAiLineText({storeId:STORE,lineUserId:CUSTOMER,text,replyToken:id,webhookEventId:id,
      collectText:true,sourceType:"user",env,transport,loading:loading as never,notify:notify as never,
      reply: (async (_store:string, token:string) => {
        sent.push(token); timing[token+"Send"] = clock(); return {success:true};
      }) as never, channel:{channelAccountId:"dest",messageId:id,occurredAt:new Date()}});
  };
  const old = inbound("old","今天可以到店嗎？");
  try {
    await vi.waitFor(()=>expect(timing.oldModel).toBeDefined(),{timeout:8000});
    const correction = inbound("new","更正，我想問明天。");
    await vi.waitFor(()=>expect(timing.newSend).toBeDefined(),{timeout:8000});
    expect(await correction).toBe("REPLIED");
  } finally { release(); await old; }
  const phases = ["old","new"].map(id => ({
    collectAndPrepareMs: Math.round(timing[id+"Model"] - timing[id+"Start"]),
    modelMs: Math.round(timing[id+"Done"] - timing[id+"Model"]),
    afterModelMs: timing[id+"Send"] ? Math.round(timing[id+"Send"] - timing[id+"Done"]) : null,
    totalMs: timing[id+"Send"] ? Math.round(timing[id+"Send"] - timing[id+"Start"]) : null,
  }));
  console.info("LINE_BATCH_TIMING", JSON.stringify({phases, staleReply:sent.includes("old")}));
  expect(transport).toHaveBeenCalledTimes(2);
  expect(sent).toEqual(["new"]);
  expect(await old).toBe("COALESCED");
  expect(aiRequestData(transport.mock.calls[1][1]?.body).question).toBe("今天可以到店嗎？\n更正，我想問明天。");
  expect(await prisma.storeCustomerRequest.count({where:{storeId:STORE}})).toBe(0);
  expect(notify).not.toHaveBeenCalled();
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  const saved = await prisma.storeAiConversation.findUniqueOrThrow({where:{scopeKey:storeAiScopeKey(STORE,CUSTOMER)}});
  expect(saved.state).toMatchObject({turns:1,recent:[{speaker:"user",text:"今天可以到店嗎？\n更正，我想問明天。"},{speaker:"assistant",text:"明天請先預約。"}]});
  const logs = await prisma.storeAiTrialLog.findMany({where:{storeId:STORE},orderBy:{createdAt:"asc"}});
  expect(logs).toMatchObject([{outcome:"HELD",diagnostics:{superseded:true,delivered:false}},{outcome:"ANSWER",diagnostics:{delivered:true}}]);
}, 25000);

it.skipIf(!enabled)("LINE collection never replays a recorded request or overwrites a newer answer with its receipt", async () => {
  await ownershipStore();
  const inbound = (id:string, text:string, transport:typeof fetch) =>
    handleStoreAiLineText({storeId:STORE,lineUserId:CUSTOMER,text,replyToken:id,webhookEventId:id,
      collectText:true,sourceType:"user",env,transport,loading:loading as never,reply:reply as never,notify:notify as never,
      channel:{channelAccountId:"dest",messageId:id,occurredAt:new Date()}});
  const fresh = vi.fn<typeof fetch>(async () => message("您好。"));
  const work = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
    status:"completed",usage:{input_tokens:3000,output_tokens:20},
    output:[{type:"function_call",name:"relay_customer_request",call_id:"relay",arguments:JSON.stringify({
      authorization:delegatedRelay,category:"OTHER",summary:"想改時間",preferredDate:null,people:null,updatesRequestId:null})}],
  })).mockImplementationOnce(async () => {
    await inbound("follow-up","你好",fresh);
    return message("已記錄並轉給門市確認",["tool-customer-request"]);
  });
  expect(await inbound("work","請幫我轉告店長，我想改時間",work)).toBe("REPLIED");
  expect(work).toHaveBeenCalledTimes(2);
  expect(fresh).toHaveBeenCalledTimes(1);
  expect(aiRequestData(fresh.mock.calls[0][1]?.body).question).toBe("你好");
  expect(await prisma.storeCustomerRequest.count({where:{storeId:STORE}})).toBe(1);
  expect(replies.map(r=>r.text)).toEqual(["您好。","已記錄並轉給門市確認"]);
  const { storeAiScopeKey } = await import("@/server/services/store-ai-line");
  const row = await prisma.storeAiConversation.findUniqueOrThrow({where:{scopeKey:storeAiScopeKey(STORE,CUSTOMER)}});
  expect(row.state).toMatchObject({recent:[{speaker:"user",text:"你好"},{speaker:"assistant",text:"您好。"}]});
}, 25000);

// Same isolated LINE entry and receipt checks in CI and in the one-shot candidate.
// Only the latter uses real transport. Capture at dispatch, not after waiting for the superseded turn.
if (enabled && (realModelRequested ? process.env.INTEGRATED_ONCE==="true" : process.env.STORE_AI_CORE_COMPARISON_DRY==="1")) {
  for (const id of ["T01","T02"]) it(`${realModelRequested?"real model: integrated LINE":"isolated LINE replay"} ${id}`,async()=>{
    await ownershipStore();
    const correction = id==="T02";
    const texts = correction ? ["今天可以到店嗎？","更正，我想問明天。"] : ["可以直接去嗎？","因為我現在還在上班","沒辦法一直用手機"];
    const start = performance.now();
    const elapsed = () => Math.round(performance.now()-start);
    const arrivals:number[] = [], requests:{index:number;startMs:number;endMs?:number}[] = [];
    const sent:{token:string;text:string;atMs:number}[] = [];
    let signal!:()=>void, release!:()=>void;
    const started = new Promise<void>(r=>{signal=r;});
    const holdDry = new Promise<void>(r=>{release=r;});
    if(realModelRequested) vi.stubGlobal("fetch",async (url:RequestInfo|URL,init?:RequestInit)=>{
      if(String(url)!=="https://api.openai.com/v1/responses") throw Error("BLOCK_EXTERNAL");
      return activityFetch(url,init);
    });
    const inbound = (index:number) => {
      arrivals.push(elapsed());
      const token=id+"-"+index;
      const transport: typeof fetch = async (url,init) => {
        const request:{index:number;startMs:number;endMs?:number}={index,startMs:elapsed()};
        requests.push(request);
        try {
          if (realModelRequested) {
            const response=realModelTransport(url,init);
            signal();
            return await response;
          }
          signal();
          if(correction && index===0) await holdDry;
          return message(index===0?"今天請先預約。":"請先預約再來店。");
        } finally { request.endMs=elapsed(); }
      };
      return handleStoreAiLineText({storeId:STORE,lineUserId:CUSTOMER,text:texts[index],replyToken:token,webhookEventId:token,
        collectText:true,sourceType:"user",env:realModelRequested?realModelEnv():env,transport,loading:loading as never,
        notify:notify as never,lineFetch:vi.fn(async()=>Response.json({})),
        reply:(async (_s:string,t:string,m:{text:string}[])=>{sent.push({token:t,text:m[0].text,atMs:elapsed()});return {success:true};}) as never,
        channel:{channelAccountId:"dest",messageId:token,occurredAt:new Date()}});
    };
    const outcomes:string[]=[];
    const run = async () => {
      const jobs=[inbound(0)];
      if(correction) await Promise.race([started,jobs[0]]);
      for(let i=1;i<texts.length;i++){
        if(!correction) await new Promise(resolve=>setTimeout(resolve,250));
        jobs.push(inbound(i));
      }
      try { await jobs.at(-1); } finally { release(); }
      outcomes.push(...await Promise.all(jobs));
      return {outcome:outcomes.at(-1)!,text:sent.map(s=>s.text).join("\n")};
    };
    const inspect=async()=>({texts,arrivals,requests,sent,outcomes,searchEnabled:false,
      logs:await prisma.storeAiTrialLog.findMany({where:{storeId:STORE},select:{outcome:true,webhookEventId:true,latencyMs:true}})});
    if(realModelRequested) await realConversation({module:"steamfoot",name:id,messages:[texts.join("\n")],collectFailures:true,say:run,inspect});
    else await run();
    expect(outcomes).toEqual([...texts.slice(1).map(()=>"COALESCED"),"REPLIED"]);
    expect(sent.map(s=>s.token)).toEqual([id+"-"+(texts.length-1)]);
    expect(sent[0].text.trim()).not.toBe("");
    expect([...sent[0].text].length).toBeLessThanOrEqual(500);
    expect((await inspect()).logs).toEqual(expect.arrayContaining([expect.objectContaining({webhookEventId:sent[0].token,outcome:"ANSWER"})]));
    expect(await prisma.storeCustomerRequest.count({where:{storeId:STORE}})).toBe(0);
    expect(await prisma.booking.count({where:{storeId:STORE}})).toBe(0);
    if(correction) {
      expect(requests[0].index).toBe(0);
      expect(requests[0].endMs).toBeGreaterThanOrEqual(arrivals[1]);
    } else expect(requests.every(r=>r.index===2)).toBe(true);
  },90000);
}
