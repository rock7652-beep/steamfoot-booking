import { createHash, createHmac, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addTaiwanDuration, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import type { MessengerMessage } from "@/lib/messenger";
import type { AiDialogueTool } from "@/server/services/brand-ai-provider";
import { createOwnPgDatabase } from "./helpers/own-pg-database";
import { installDigitalManagerNoticeTable } from "./helpers/digital-manager-notice-test-table";

const m = vi.hoisted(() => ({ auth: vi.fn(), send: vi.fn(), run: vi.fn(), page: vi.fn(), handle: vi.fn() }));
vi.mock("@/lib/store-resolver", () => ({ resolveCentralMemberLiffId: async () => "123-test" }));
vi.mock("@/lib/auth", () => ({ auth: m.auth }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: vi.fn() }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@/lib/messenger", async (original) => ({
  ...(await original<typeof import("@/lib/messenger")>()),
  sendMessengerMessages: m.send,
}));
vi.mock("@/lib/messenger-config", async (original) => ({
  ...(await original<typeof import("@/lib/messenger-config")>()),
  resolveMessengerStoreByPageId: async () => ({ id: "pilot", slug: "pilot", accessToken: "synthetic" }),
}));
vi.mock("@/lib/messenger-outbound-page", () => ({ resolveMessengerOutboundPage: m.page }));
vi.mock("@/server/services/messenger-inquiry", () => ({ captureMessengerInquiry: vi.fn() }));
vi.mock("@/server/services/messenger-legacy-migration", () => ({ handleLegacyMessengerTest: async () => false }));
vi.mock("@/server/services/digital-butler-runtime", () => ({
  DigitalButlerRuntime: class {
    handleText = m.handle;
  },
}));
vi.mock("@/server/services/store-ai-trial", () => ({
  runStoreAiTrial: m.run,
  StoreAiTrialError: class extends Error {},
}));
vi.mock("@/lib/runtime-env", async (original) => ({
  ...(await original<typeof import("@/lib/runtime-env")>()),
  isPreviewExternalIntegrationBlocked: () => false,
}));

describe.runIf(!!process.env.SHARED_QUERY_PG_URL)("signed Messenger member pilot", () => {
  let db: typeof import("@/lib/db").prisma;
  let webhook: typeof import("@/app/api/messenger/webhook/route").POST;
  let authorize: typeof import("@/server/services/messenger-member-session").authorizeMessengerMember;
  const storeId = "pilot",
    page = "101",
    sender = "202",
    secret = randomBytes(32).toString("hex");
  const pilot = createHmac("sha256", secret)
    .update(JSON.stringify(["messenger-pilot-v1", storeId, page, sender]))
    .digest("hex");
  const date = addTaiwanDuration(toLocalDateStr(), 4, "DAY");
  const login = (id: string) => m.auth.mockResolvedValue({ user: { id, customerId: id, role: "CUSTOMER", storeId } });
  const out: MessengerMessage[] = [];
  const modelResults: string[] = [];
  let seq = 0;
  let intent: Record<string, unknown> = { action: "plans" };
  async function send(text: string, button?: string, from = sender, valid = true) {
    const body = JSON.stringify({
      object: "page",
      entry: [
        {
          id: page,
          messaging: [
            {
              sender: { id: from },
              recipient: { id: page },
              timestamp: Date.now(),
              message: { mid: "m" + ++seq, text, ...(button ? { quick_reply: { payload: button } } : {}) },
            },
          ],
        },
      ],
    });
    const signature =
      "sha256=" +
      createHmac("sha256", valid ? secret : "bad")
        .update(body)
        .digest("hex");
    const n = out.length;
    const response = await webhook(
      new Request("https://test.invalid/api/messenger/webhook", {
        method: "POST",
        body,
        headers: { "x-hub-signature-256": signature },
      }),
    );
    expect(response.status).toBe(valid ? 200 : 401);
    return out[n];
  }
  function hrefOf(message: MessengerMessage) {
    const button = message.attachment?.payload.buttons[0];
    expect(message.text).toBeUndefined();
    expect(button?.title).toBe("驗證會員身分");
    if (button?.type !== "web_url") throw Error("missing button");
    return button.url;
  }
  function ticketFrom(message: MessengerMessage) {
    const url = new URL(hrefOf(message));
    expect(url.origin + url.pathname).toBe("https://liff.line.me/123-test/resume");
    expect(url.searchParams.get("store")).toBe(storeId);
    const target = new URL(url.searchParams.get("next")!, "https://test.invalid");
    expect(target.pathname).toBe("/s/pilot/member-link/messenger");
    return target.searchParams.get("ticket")!;
  }
  const start = async () => {
    intent = { action: "plans" };
    const answer = await send("還有幾堂？");
    const href = hrefOf(answer!);
    const calls = m.run.mock.calls.length;
    expect(await send(href)).toBeUndefined();
    expect(m.run.mock.calls.length).toBe(calls);
    return ticketFrom(answer!);
  };
  beforeAll(async () => {
    if (!(await createOwnPgDatabase(process.env.SHARED_QUERY_PG_URL, "msgrmember"))) throw Error("local only");
    for (const [k, v] of Object.entries({
      MESSENGER_APP_SECRET: secret,
      MESSENGER_APP_ID: "100",
      STORE_AI_MESSENGER_STORE_IDS: storeId,
      STORE_AI_MESSENGER_PILOT_KEY: pilot,
      MESSENGER_MEMBER_PILOT_USER_ID: "me",
      BRAND_AI_ENABLED: "1",
      OPENAI_API_KEY: "synthetic",
      NEXTAUTH_URL: "https://test.invalid",
      DIGITAL_BUTLER_ENCRYPTION_KEY: randomBytes(32).toString("base64url"),
    }))
      vi.stubEnv(k, v);
    for (const [key, grants] of [
      ["MESSENGER_MEMBER_READ_KEY", "STEAMFOOT_MEMBER_QUERY_GRANTS"],
      ["MESSENGER_MEMBER_WRITE_KEY", "STEAMFOOT_BOOKING_GRANTS"],
    ]) {
      const value = randomBytes(32).toString("base64url");
      vi.stubEnv(key, value);
      vi.stubEnv(grants, JSON.stringify([{ storeId, sha256: createHash("sha256").update(value).digest("hex") }]));
    }
    m.page.mockResolvedValue({ ready: true, pageId: page, authorization: "legacy", accessToken: "synthetic" });
    m.handle.mockResolvedValue({ handled: false, messages: [] });
    m.send.mockImplementation(async ({ messages, onDispatch }) => {
      onDispatch?.();
      out.push(messages[0]);
      return { success: true };
    });
    m.run.mockImplementation(async ({ channelTools }: { channelTools: AiDialogueTool[] }) => {
      const tool = channelTools.find((t) => t.name === "messenger_member_service")!;
      const result = await tool.run({
        date: null,
        time: null,
        originalDate: null,
        originalTime: null,
        people: null,
        className: null,
        serviceName: null,
        technicianName: null,
        plan: null,
        ...intent,
      });
      modelResults.push(result.text);
      return { text: "synthetic", outcome: "ANSWER", logId: null };
    });
    db = (await import("@/lib/db")).prisma;
    await installDigitalManagerNoticeTable(db);
    webhook = (await import("@/app/api/messenger/webhook/route")).POST;
    authorize = (await import("@/server/services/messenger-member-session")).authorizeMessengerMember;
    await db.store.create({
      data: { id: storeId, slug: storeId, name: "隔離店", plan: "GROWTH", industryModule: "STEAMFOOT" },
    });
    await db.storeAiButlerSetting.create({
      data: {
        storeId,
        enabled: true,
        knowledge: {},
        serviceHours: { mode: "ALWAYS", custom: [] },
        capabilities: {
          own_bookings: true,
          own_entitlements: true,
          availability: true,
          create_booking: true,
          reschedule_booking: true,
          cancel_booking: true,
        },
      },
    });
    for (const featureKey of ["ai_butler", "member_portal"])
      await db.storeFeatureEntitlement.create({ data: { storeId, featureKey, status: "ENABLED" } });
    for (let dayOfWeek = 0; dayOfWeek < 7; dayOfWeek++)
      await db.businessHours.create({
        data: { storeId, dayOfWeek, openTime: "10:00", closeTime: "18:00", defaultCapacity: 2, slotInterval: 60 },
      });
    await db.user.create({ data: { id: "owner", name: "店長", role: "OWNER" } });
    await db.staff.create({ data: { id: "owner", userId: "owner", storeId, displayName: "店長", isOwner: true } });
    await db.user.create({ data: { id: "me", name: "PRIVATE", role: "CUSTOMER" } });
    await db.customer.create({ data: { id: "me", storeId, userId: "me", name: "PRIVATE", phone: "0900000001" } });
    await db.customerIdentityLink.create({data:{storeId,userId:"me",customerId:"me",provider:"line",providerAccountId:"line-me",lineUserId:"line-me"}});
    await db.servicePlan.create({
      data: { id: "plan", storeId, name: "會員套票", category: "PACKAGE", price: 100, sessionCount: 5 },
    });
    await db.customerPlanWallet.create({
      data: {
        id: "wallet",
        storeId,
        customerId: "me",
        planId: "plan",
        purchasedPrice: 100,
        totalSessions: 5,
        remainingSessions: 5,
        startDate: parseTaiwanDateToDbDate(toLocalDateStr()),
      },
    });
    await db.walletSession.createMany({
      data: [1, 2, 3, 4, 5].map((sessionNo) => ({ walletId: "wallet", sessionNo })),
    });
    login("me");
  }, 90000);
  afterAll(async () => {
    await db?.$disconnect();
    vi.unstubAllEnvs();
  });
  it("verifies sender and login, previews, applies only explicit quick replies, then revokes", async () => {
    expect(await send("查詢", undefined, sender, false)).toBeUndefined();
    expect(await send("查詢", undefined, "999")).toBeUndefined();
    const ticket = await start();
    expect(await send("https://test.invalid/s/pilot/member-link/messenger?ticket=" + ticket)).toBeUndefined();
    login("other");
    expect(await authorize(storeId, storeId, ticket)).toBe(false);
    login("me");
    expect(await authorize(storeId, storeId, ticket)).toBe(true);
    expect(await authorize(storeId, storeId, ticket)).toBe(false);
    m.auth.mockResolvedValue(null);
    const firstRead = await send("還有幾堂？");
    expect(firstRead?.text).toContain("剩餘 5堂");
    expect(firstRead?.text).toContain("要幫您安排下一次預約嗎");
    expect((await send("還有幾堂？"))?.text).not.toContain("要幫您安排");
    intent = { action: "create", date, time: "11:00", people: 1 };
    const first = await send("預約十一點");
    const yes = first.quick_replies![0].payload;
    expect(await send(yes)).toBeUndefined();
    expect(await send("確認", yes, "999")).toBeUndefined();
    expect(await send("確認", yes, sender, false)).toBeUndefined();
    expect((await send("放棄", first.quick_replies![1].payload)).text).toContain("已放棄");
    expect((await send("確認", yes)).text).toContain("失效");
    expect(await db.booking.count()).toBe(0);
    const next = await send("我要預約");
    const payload = next.quick_replies![0].payload;
    const calls = m.run.mock.calls.length;
    expect((await send("確認", payload)).text).toContain("已成立");
    await send("再按一次", payload);
    expect(m.run.mock.calls.length).toBe(calls);
    expect(await db.booking.count()).toBe(1);
    intent = { action: "bookings" };
    expect((await send("我的預約")).text).toContain("11:00");
    intent = { action: "reschedule", originalDate: date, originalTime: "11:00", date, time: "13:00" };
    const move = await send("改到一點");
    expect((await send("確認", move.quick_replies![0].payload)).text).toContain("完成改期");
    intent = { action: "cancel", originalDate: date, originalTime: "13:00" };
    const cancel = await send("取消");
    expect((await send("確認", cancel.quick_replies![0].payload)).text).toContain("已取消");
    expect(await db.walletSession.count({ where: { status: "RESERVED" } })).toBe(0);
    expect(modelResults.every((r) => r === JSON.stringify({ executed: false, privateReply: true }))).toBe(true);
    expect(JSON.stringify(await db.storeAiConversation.findMany())).not.toMatch(/會員套票|PRIVATE|ticket=|SF4:/);
    login("me");
    expect(await authorize(storeId, storeId, "", true)).toBe(true);
    await start();
  }, 30000);
  it("invalidates prior links and rejects expired login tickets", async () => {
    const old = await start();
    const latest = await start();
    expect(await authorize(storeId, storeId, old)).toBe(false);
    await db.storeAiConversation.updateMany({ where: { storeId }, data: { expiresAt: new Date(0) } });
    expect(await authorize(storeId, storeId, latest)).toBe(false);
  });
  it("suspends private service during human takeover and rejects expired buttons", async () => {
    const ticket = await start();
    expect(await authorize(storeId, storeId, ticket)).toBe(true);
    intent = { action: "create", date, time: "14:00", people: 1 };
    const review = await send("預約兩點");
    const button = review.quick_replies![0].payload;
    await db.storeAiConversation.create({
      data: { storeId, scopeKey: pilot, state: { held: true }, expiresAt: new Date(Date.now() + 300000) },
    });
    expect(await send("確認", button)).toBeUndefined();
    await db.storeAiConversation.updateMany({ where: { storeId }, data: { expiresAt: new Date(0) } });
    expect((await send("確認", button)).text).toContain("失效");
    expect(await db.booking.count({ where: { slotTime: "14:00" } })).toBe(0);
  });
  it("isolates signed test commands, login and buttons while the shop is off", async () => {
    login("me");
    const set = (enabled: boolean) => db.storeAiButlerSetting.update({ where: { storeId }, data: { enabled } });
    const off = await set(false);
    try {
      const command = "測試 我還剩幾堂？";
      intent = { action: "plans" };
      expect(await send(command)).toBeUndefined();
      vi.stubEnv("MESSENGER_TEST_SETTINGS_REVISION", off.updatedAt.toISOString());
      const before = m.run.mock.calls.length;
      expect(await send(command, undefined, "999")).toBeUndefined();
      expect(await send(command, undefined, sender, false)).toBeUndefined();
      expect(await send("測試")).toBeUndefined();
      expect(await send("一般", command)).toBeUndefined();
      expect(await send("還有幾堂？")).toBeUndefined();
      expect(m.run.mock.calls.length).toBe(before);
      const link = await send(command);
      const ticket = ticketFrom(link!);
      login("other");
      expect(await authorize(storeId, storeId, ticket)).toBe(false);
      login("me");
      expect(await authorize(storeId, storeId, ticket)).toBe(true);
      const { sharedMemberAccess } = await import("@/server/services/shared-member-access");
      expect(await sharedMemberAccess(storeId)).toBeNull();
      const [reply, silent] = await Promise.all([send(command), sharedMemberAccess(storeId)]);
      expect(reply?.text).toContain("剩餘 5堂");
      expect(silent).toBeNull();
      expect((await send("我還剩幾堂？"))?.text).toContain("剩餘 5堂");
      expect(await send("我還剩幾堂？", undefined, "999")).toBeUndefined();
      intent = { action: "create", date, time: "11:00", people: 1 };
      const button = (await send("測試：預約十一點"))!.quick_replies![0].payload;
      expect(await send("確認", button, "999")).toBeUndefined();
      const beforeText = await db.booking.count();
      intent = { action: "plans" };
      await send("確認");
      expect(await db.booking.count()).toBe(beforeText);
      expect((await send("確認", button)).text).toContain("已成立");
      const count = await db.booking.count();
      await send("確認", button);
      expect(await db.booking.count()).toBe(count);
      expect(await authorize(storeId, storeId, "", true)).toBe(true);
      const afterRevoke = m.run.mock.calls.length;
      expect(await send("我還剩幾堂？")).toBeUndefined();
      expect(m.run.mock.calls.length).toBe(afterRevoke);
      const fresh = ticketFrom((await send(command))!);
      expect(await authorize(storeId, storeId, fresh)).toBe(true);
      await set(false);
      expect(await send(command)).toBeUndefined();
      expect(await send("確認", button)).toBeUndefined();
      await set(true);
      intent = { action: "plans" };
      expect(hrefOf((await send("還有幾堂？"))!)).toContain("https://liff.line.me/123-test/resume");
    } finally {
      await authorize(storeId, storeId, "", true);
      vi.stubEnv("MESSENGER_TEST_SETTINGS_REVISION", undefined);
      await set(true);
    }
  }, 30000);
  it("retains explicit consent across days but revokes access and pending confirmations", async () => {
    const ticket = await start();
    expect(await authorize(storeId, storeId, ticket)).toBe(true);
    intent = { action: "create", date, time: "14:00", people: 1 };
    const expiredButton = (await send("預約兩點"))!.quick_replies![0].payload;
    const now = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now + 86400000);
    try {
      const { messengerSession } = await import("@/server/services/messenger-member-session");
      const c = {storeId,storeSlug:storeId,pageId:page,senderId:sender,occurredAt:new Date(Date.now())};
      expect((await messengerSession(c))?.data.customerId).toBe("me");
      const { messengerMemberButton } = await import("@/server/services/messenger-member-turn");
      expect((await messengerMemberButton(c, expiredButton, async () => true)).text).toContain("失效");
    } finally { vi.useRealTimers(); }
    intent = { action: "create", date, time: "14:00", people: 1 };
    const button = (await send("預約兩點"))!.quick_replies![0].payload;
    expect(await authorize(storeId, storeId, "", true)).toBe(true);
    expect((await send("確認", button)).text).toContain("失效");
    expect(await db.booking.count({where:{slotTime:"14:00"}})).toBe(0);
    await start();
  });
  it("invalidates a binding if the LINE identity changes", async () => {
    const ticket = await start();
    expect(await authorize(storeId,storeId,ticket)).toBe(true);
    await db.customerIdentityLink.updateMany({where:{storeId},data:{providerAccountId:"new-line"}});
    await start();
  });
  it("requires the same page and a current central membership", async () => {
    const ticket = await start();
    expect(await authorize(storeId, storeId, ticket)).toBe(true);
    m.page.mockResolvedValueOnce({ ready: true, pageId: "999", authorization: "legacy" });
    expect(await send("查詢")).toBeUndefined();
    await db.customer.update({ where: { id: "me" }, data: { userId: null } });
    expect((await send("查詢"))?.text).not.toContain("剩餘");
  });
});
