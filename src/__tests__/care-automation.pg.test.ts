// E6 自主顧客關懷（人工確認送出）：合成資料在真實 PostgreSQL 上逐條驗證防護。
// LINE 傳送、綁定檢查、真人客服判斷以假物件取代；不連外、不發送任何真實訊息。
// Run: CUSTOMER_CARE_PG_URL=postgresql://…@127.0.0.1/postgres npx vitest run src/__tests__/care-automation.pg.test.ts
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined }));
const line = vi.hoisted(() => ({
  push: vi.fn(async (_storeId: string, userId: string) => {
    if (userId === "U-throw") throw new Error("network reset");
    if (userId === "U-fail") return { success: false, error: "rejected", httpStatus: 400 };
    return { success: true, sentMessageIds: ["m1"] };
  }),
  probe: vi.fn(async () => ({ status: "COMPATIBLE" })),
}));
vi.mock("@/lib/line", () => ({ pushMessage: line.push, probeStoreLineRecipient: line.probe }));
vi.mock("@/lib/feature-gate", () => ({ hasStoreFeature: async () => true }));
vi.mock("@/lib/line-delivery-pause", () => ({ isSystemLineDeliveryPaused: () => false, isLineDeliveryEventCurrent: () => true }));
vi.mock("@/server/services/digital-butler-fixed-reply-ownership", () => ({
  fixedReplyOwnershipSnapshot: async (_storeId: string, userId: string) => {
    if (userId === "U-ownerfail") throw new Error("db");
    return { held: userId === "U-human", takeover: null };
  },
}));
const quotes = vi.hoisted(() => vi.fn(async () => 1));
vi.mock("@/server/services/care-notice-quotes", () => ({ rememberDeliveredNoticeQuotes: quotes }));

const { createOwnPgDatabase } = await import("./helpers/own-pg-database");
const enabled = await createOwnPgDatabase(process.env.CUSTOMER_CARE_PG_URL, "care_automation") || process.env.STORE_AI_WORK_PG_TESTS === "1";
// 正式環境每個 Prisma client 只有一條連線（AGENTS.md）：交易內若誤用外部 client 會等到 pool timeout，這裡要能抓到。
const originalDatabaseUrl = process.env.DATABASE_URL;
if (enabled && process.env.DATABASE_URL) {
  const pooled = new URL(process.env.DATABASE_URL);
  pooled.searchParams.set("connection_limit", "1");
  pooled.searchParams.set("pool_timeout", "5");
  process.env.DATABASE_URL = pooled.toString();
}
const { prisma } = await import("@/lib/db");
const service = await import("@/server/services/care-automation");
const { getCareNotices } = await import("@/server/queries/customer-care-activity");
const { addTaiwanDuration, toLocalDateStr } = await import("@/lib/date-utils");

const today = toLocalDateStr();
const day = (offset: number) => new Date(`${addTaiwanDuration(today, offset, "DAY")}T00:00:00.000Z`);
/** 台灣時間今天中午（發送時段內）。 */
const noon = new Date(`${today}T04:00:00.000Z`);
const STORE = "e6-a";
const TOKEN = (n: number) => n.toString(16).padStart(48, "0");

let seq = 0;
async function seed() {
  await prisma.$executeRawUnsafe(`TRUNCATE "Store" CASCADE`);
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
  for (const id of [STORE, "e6-b", "e6-c", "e6-d", "e6-course"]) await prisma.store.create({ data: { id, slug: id, name: id === STORE ? "暖暖測試店" : id, industryModule: id === "e6-course" ? "COURSE" : "STEAMFOOT", plan: "GROWTH" } });
  await prisma.user.create({ data: { id: "owner-u", email: "owner@example.invalid", name: "店長", role: "OWNER" } });
  const plan = (await prisma.servicePlan.create({ data: { storeId: STORE, name: "十堂", category: "PACKAGE", price: 5000, sessionCount: 10 } })).id;
  const otherPlans: Record<string, string> = {};
  for (const storeId of ["e6-b", "e6-c", "e6-d"]) otherPlans[storeId] = (await prisma.servicePlan.create({ data: { storeId, name: "十堂", category: "PACKAGE", price: 5000, sessionCount: 10 } })).id;
  /** E4：套票用完、每週來一次，最後一次 20 天前（超過個人週期）。 */
  const regular = async (id: string, opts: { line?: string | null; consent?: boolean; stoppedKinds?: string[]; stoppedAt?: boolean; storeId?: string } = {}) => {
    const storeId = opts.storeId ?? STORE;
    await prisma.customer.create({ data: { id, storeId, name: id, phone: `09${String(++seq).padStart(8, "0")}`, lineUserId: opts.line === undefined ? `U-${id}` : opts.line } });
    for (let i = 0; i < 5; i++) await prisma.booking.create({ data: { id: `${id}-v${i}`, customerId: id, storeId, bookingDate: day(-(20 + i * 7)), slotTime: "14:00", bookingType: "PACKAGE_SESSION", bookingStatus: "COMPLETED" } });
    await prisma.customerPlanWallet.create({ data: { customerId: id, storeId, planId: storeId === STORE ? plan : otherPlans[storeId], purchasedPrice: 5000, totalSessions: 10, remainingSessions: 0, startDate: day(-200), status: "USED_UP" } });
    if (opts.consent !== false) await prisma.trialCarePreference.create({ data: { storeId, customerId: id, token: TOKEN(++seq), careConsentAt: day(-30), careStoppedKinds: opts.stoppedKinds ?? [], stoppedAt: opts.stoppedAt ? day(-1) : null } });
  };
  await regular("ok");
  await regular("no-consent", { consent: false });
  await regular("stopped-kind", { stoppedKinds: ["inactive"] });
  await regular("stopped-other-kind", { stoppedKinds: ["cancelled"] });
  await regular("stopped-trial", { stoppedAt: true });
  await regular("no-line", { line: null });
  await regular("booked");
  await prisma.booking.create({ data: { id: "booked-next", customerId: "booked", storeId: STORE, bookingDate: day(3), slotTime: "15:00", bookingType: "SINGLE", bookingStatus: "CONFIRMED" } });
  await regular("deferred");
  await prisma.customerFollowUp.create({ data: { customerId: "deferred", storeId: STORE, createdByUserId: "owner-u", result: "NO_ANSWER", careReason: "inactive", nextFollowUpDate: day(5) } });
  await regular("human", { line: "U-human" });
  await regular("owner-check-fails", { line: "U-ownerfail" });
  await regular("cared-recently");
  await prisma.careAutomationLog.create({ data: { storeId: STORE, customerId: "cared-recently", module: "STEAMFOOT", kind: "cancelled", episodeKey: "cancelled:old:10:00", mode: "CONFIRM", status: "SENT", sentAt: new Date(noon.getTime() - 10 * 86_400_000), createdAt: new Date(noon.getTime() - 10 * 86_400_000) } });
  await regular("cared-long-ago");
  await prisma.careAutomationLog.create({ data: { storeId: STORE, customerId: "cared-long-ago", module: "STEAMFOOT", kind: "inactive", episodeKey: "inactive:old", mode: "CONFIRM", status: "SENT", sentAt: new Date(noon.getTime() - 40 * 86_400_000), createdAt: new Date(noon.getTime() - 40 * 86_400_000) } });
  await regular("other-notice");
  await prisma.trialCareLog.create({ data: { storeId: STORE, customerId: "other-notice", module: "STEAMFOOT", bookingId: "other-notice-v0", stage: 0, dueAt: day(-3), status: "SENT", sentAt: new Date(noon.getTime() - 3 * 86_400_000) } });
  await regular("unknown-result", { line: "U-throw" });
  await regular("line-rejected", { line: "U-fail" });
  await regular("other-store", { storeId: "e6-b" });
  // 合併：舊顧客紀錄上的 E6 送出與停收，合併後要跟著算。
  await regular("merge-target");
  await regular("merge-target-2");
  await regular("merge-target-3");
  for (const [source, target] of [["merge-source", "merge-target"], ["merge-source-2", "merge-target-2"], ["merge-source-3", "merge-target-3"]]) {
    await prisma.customer.create({ data: { id: source, storeId: STORE, name: source, phone: `09${String(++seq).padStart(8, "0")}`, mergedIntoCustomerId: target } });
  }
  await prisma.careAutomationLog.create({ data: { storeId: STORE, customerId: "merge-source", module: "STEAMFOOT", kind: "inactive", episodeKey: `inactive:${addTaiwanDuration(today, -20, "DAY")}`, mode: "CONFIRM", status: "SENT", sentAt: day(-45), createdAt: day(-45) } });
  await prisma.careAutomationLog.create({ data: { storeId: STORE, customerId: "merge-source-2", module: "STEAMFOOT", kind: "cancelled", episodeKey: "cancelled:old:10:00", mode: "CONFIRM", status: "SENT", sentAt: day(-5), createdAt: day(-5) } });
  await prisma.trialCarePreference.create({ data: { storeId: STORE, customerId: "merge-source-3", token: TOKEN(++seq), careStoppedKinds: ["inactive"] } });
  // 收到關懷後才被合併：LINE 身分移到目前顧客，舊通知的停收按鈕仍要有效。
  await regular("late-merge-target", { line: "U-late-merge" });
  await prisma.customer.create({ data: { id: "late-merge-source", storeId: STORE, name: "late-merge-source", phone: `09${String(++seq).padStart(8, "0")}`, lineUserId: null, mergedIntoCustomerId: "late-merge-target" } });
  await prisma.trialCarePreference.create({ data: { storeId: STORE, customerId: "late-merge-source", token: TOKEN(9101), careConsentAt: day(-30) } });
  // 另一家店：不受前面測試已用掉的每日名額影響。
  for (const id of ["late-evening", "mid-batch-first", "bought-mid-batch"]) await regular(id, { storeId: "e6-d" });
  await prisma.careAutomationSetting.create({ data: { storeId: "e6-d", kind: "inactive", mode: "CONFIRM" } });
  await regular("race-1", { storeId: "e6-c" });
  await regular("race-2", { storeId: "e6-c" });
  await prisma.customer.create({ data: { id: "race-filler", storeId: "e6-c", name: "race-filler", phone: "0911999999" } });
  await prisma.careAutomationSetting.create({ data: { storeId: "e6-c", kind: "inactive", mode: "CONFIRM" } });
  // E1：體驗預約 10 天前取消、從未到店。
  await prisma.customer.create({ data: { id: "cancel-ok", storeId: STORE, name: "cancel-ok", phone: "0911000001", lineUserId: "U-cancel-ok" } });
  await prisma.booking.create({ data: { id: "cancel-ok-b", customerId: "cancel-ok", storeId: STORE, bookingDate: day(-10), slotTime: "10:00", bookingType: "FIRST_TRIAL", bookingStatus: "CANCELLED" } });
  await prisma.trialCarePreference.create({ data: { storeId: STORE, customerId: "cancel-ok", token: TOKEN(9001), careConsentAt: day(-20) } });
  for (const kind of ["cancelled", "inactive"]) await prisma.careAutomationSetting.create({ data: { storeId: STORE, kind, mode: "CONFIRM" } });
  await prisma.careAutomationSetting.create({ data: { storeId: "e6-b", kind: "inactive", mode: "OFF" } });
}

const inactive = (customerId: string, lastVisitAgo = 20) => ({ customerId, kind: "inactive" as const, episodeKey: `inactive:${addTaiwanDuration(today, -lastVisitAgo, "DAY")}` });
const send = (targets: ReturnType<typeof inactive>[], now = noon) => service.sendConfirmedCareAutomation({ storeId: STORE, actorUserId: "owner-u", targets, clock: () => now });

beforeAll(async () => { if (enabled) await seed(); });
beforeEach(() => { vi.stubEnv("VERCEL_ENV", "production"); line.push.mockClear(); });
afterAll(async () => { if (enabled) await prisma.$disconnect(); process.env.DATABASE_URL = originalDatabaseUrl; });

it.skipIf(!enabled)("never sends outside production, outside 10:00–20:00, or when the store has not turned the type on", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  expect((await send([inactive("ok")]))[0]).toMatchObject({ status: "SKIPPED", reason: "預覽或測試環境不發送" });
  vi.stubEnv("VERCEL_ENV", "production");
  const night = new Date(`${today}T13:30:00.000Z`); // 21:30 台灣
  expect((await send([inactive("ok")], night))[0].reason).toContain("非發送時段");
  expect((await service.sendConfirmedCareAutomation({ storeId: "e6-b", actorUserId: "owner-u", targets: [inactive("other-store")], clock: () => noon }))[0].reason).toBe("店家未開啟此類關懷");
  expect(line.push).not.toHaveBeenCalled();
  expect(await prisma.careAutomationLog.count({ where: { customerId: "ok" } })).toBe(0); // 未送出的檢查不占用事件
});

it.skipIf(!enabled)("checks every guard per customer and only sends to the eligible ones", async () => {
  const outcomes = await send(["ok", "no-consent", "stopped-kind", "stopped-other-kind", "stopped-trial", "no-line", "booked", "deferred", "human", "owner-check-fails", "cared-recently", "cared-long-ago", "other-notice"].map(id => inactive(id)));
  const by = Object.fromEntries(outcomes.map(o => [o.customerId, o]));
  expect(by.ok).toMatchObject({ status: "SENT" });
  expect(by["stopped-other-kind"]).toMatchObject({ status: "SENT" }); // 只停收另一類型
  expect(by["cared-long-ago"]).toMatchObject({ status: "SENT" });     // 超過 30 天
  expect(by["no-consent"].reason).toBe("顧客尚未同意接收關懷訊息");
  expect(by["stopped-kind"].reason).toBe("顧客已停收此類訊息");
  expect(by["stopped-trial"].reason).toBe("顧客已停收此類訊息");
  expect(by["no-line"].reason).toBe("未綁定本店 LINE");
  expect(by.booked.reason).toBe("顧客已有預約");
  expect(by.deferred.reason).toBe("已安排之後再追蹤");
  expect(by.human.reason).toBe("真人客服處理中");
  expect(by["owner-check-fails"].reason).toBe("真人客服處理中"); // 無法確認時不送
  expect(by["cared-recently"].reason).toBe("30 天內已關懷過");
  expect(by["other-notice"].reason).toBe("近 7 天已有其他自動通知");
  expect(line.push).toHaveBeenCalledTimes(3);
  const sent = await prisma.careAutomationLog.findMany({ where: { storeId: STORE, status: "SENT", actorUserId: "owner-u" }, orderBy: { customerId: "asc" } });
  expect(sent.map(l => l.customerId)).toEqual(["cared-long-ago", "ok", "stopped-other-kind"]);
  expect(sent[0].body).toContain("暖暖測試店");
  expect(await prisma.messageLog.count({ where: { storeId: STORE, status: "SENT", renderedBody: { startsWith: "[回店關懷]" } } })).toBe(3);
  expect(quotes).toHaveBeenCalled(); // E7：送達後保存原文
});

it.skipIf(!enabled)("never sends the same event twice, nor a second message to a customer within 30 days across types", async () => {
  expect((await send([inactive("ok")]))[0].reason).toBe("這次事件已處理過");
  // 同一位顧客換成另一類型、另一個事件：仍受 30 天一則限制。
  expect((await service.sendConfirmedCareAutomation({ storeId: STORE, actorUserId: "owner-u", targets: [{ customerId: "ok", kind: "cancelled", episodeKey: "cancelled:x:10:00" }], clock: () => noon }))[0].reason).not.toBeNull();
  expect(line.push).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("rejects a stale event key and other stores' customers", async () => {
  expect((await send([inactive("stopped-kind", 21)]))[0].reason).toBe("顧客狀態已變更，不再符合");
  expect((await send([inactive("other-store")]))[0].reason).toBe("顧客狀態已變更，不再符合");
  expect(line.push).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("marks failed and unknown results FAILED and never resends them", async () => {
  const [unknown, rejected] = await send([inactive("unknown-result"), inactive("line-rejected")]);
  expect(unknown).toMatchObject({ status: "FAILED", reason: "發送結果不明，為避免重複不自動補發" });
  expect(rejected.status).toBe("FAILED");
  expect(line.push).toHaveBeenCalledTimes(2);
  line.push.mockClear();
  const again = await send([inactive("unknown-result"), inactive("line-rejected")]);
  expect(again.map(o => o.reason)).toEqual(["這次事件已處理過", "這次事件已處理過"]);
  expect(line.push).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("sends the E1 cancelled-without-rebook care and shows it on the care row", async () => {
  const [result] = await service.sendConfirmedCareAutomation({ storeId: STORE, actorUserId: "owner-u", targets: [{ customerId: "cancel-ok", kind: "cancelled", episodeKey: `cancelled:${addTaiwanDuration(today, -10, "DAY")}:10:00` }], clock: () => noon });
  expect(result.status).toBe("SENT");
  const notices = await getCareNotices(STORE, "steamfoot", ["cancel-ok", "stopped-kind"], new Date());
  expect(notices.get("cancel-ok")?.notices[0]).toMatchObject({ label: "取消後關懷", reason: "cancelled" });
  expect(notices.get("stopped-kind")?.stopped).toContain("回店關懷");
});

it.skipIf(!enabled)("stops at the store's daily cap", async () => {
  // 今天已處理 6 則（3 送出 + 2 失敗 + 1 E1），補到 10 則後第 11 則不送。
  const count = await prisma.careAutomationLog.count({ where: { storeId: STORE, status: { in: ["SENDING", "SENT", "FAILED"] }, createdAt: { gte: new Date(`${today}T00:00:00+08:00`) } } });
  for (let i = count; i < 10; i++) await prisma.careAutomationLog.create({ data: { storeId: STORE, customerId: "no-line", module: "STEAMFOOT", kind: "inactive", episodeKey: `filler:${i}`, mode: "CONFIRM", status: "SENT", sentAt: new Date() } });
  await prisma.trialCarePreference.create({ data: { storeId: STORE, customerId: "no-consent", token: TOKEN(9002), careConsentAt: day(-1) } });
  expect((await send([inactive("no-consent")]))[0].reason).toBe("今日已達每店上限 10 則");
  expect(line.push).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("lets the customer stop and resume one type from the LINE button, only with their own token", async () => {
  const token = (await prisma.trialCarePreference.findUniqueOrThrow({ where: { storeId_customerId: { storeId: STORE, customerId: "ok" } } })).token;
  expect(await service.handleCareAutomationPostback(STORE, "U-someone-else", `care-auto:stop:${token}:inactive`, Date.now())).toEqual([{ type: "text", text: "無法確認此通知的接收身分，請聯繫店家協助。" }]);
  expect(await service.handleCareAutomationPostback(STORE, "U-ok", `care-auto:stop:${token}:other`, Date.now())).toBeNull();
  await service.handleCareAutomationPostback(STORE, "U-ok", `care-auto:stop:${token}:inactive`, Date.now());
  expect((await service.readCareConsent(STORE, "ok")).stoppedKinds).toEqual(["inactive"]);
  // 較舊的事件不覆蓋較新的選擇。
  await service.handleCareAutomationPostback(STORE, "U-ok", `care-auto:resume:${token}:inactive`, Date.now() - 60_000);
  expect((await service.readCareConsent(STORE, "ok")).stoppedKinds).toEqual(["inactive"]);
  await service.handleCareAutomationPostback(STORE, "U-ok", `care-auto:resume:${token}:inactive`, Date.now() + 1000);
  expect((await service.readCareConsent(STORE, "ok")).stoppedKinds).toEqual([]);
});

it.skipIf(!enabled)("records consent only for the given store's customer and offers previews only in confirm mode", async () => {
  await service.setCareConsent(STORE, "no-line", true);
  expect((await service.readCareConsent(STORE, "no-line")).consented).toBe(true);
  await service.setCareConsent(STORE, "no-line", false);
  expect((await service.readCareConsent(STORE, "no-line")).consented).toBe(false);
  const offers = await service.listCareAutomationOffers(STORE, noon);
  expect(offers.has("ok")).toBe(false);                          // 已處理的事件不再出現
  expect(offers.get("stopped-kind")?.blocked).toBe("顧客已停收此類訊息");
  expect(offers.get("booked")).toBeDefined();                     // 名單沿用顧客經營；送出時才擋
  expect(offers.get("human")?.preview).toContain("human 您好");
  expect(offers.has("other-store")).toBe(false);
  expect((await service.listCareAutomationOffers("e6-b", noon)).size).toBe(0); // 關閉時沒有待確認
  expect((await service.listCareAutomationOffers("e6-course", noon)).size).toBe(0); // 非蒸足 fail closed
});

it.skipIf(!enabled)("dismiss records the event as handled without sending", async () => {
  expect(await service.dismissCareAutomation({ storeId: STORE, actorUserId: "owner-u", target: inactive("booked") })).toBe(true);
  expect(await prisma.careAutomationLog.findFirst({ where: { customerId: "booked" } })).toMatchObject({ status: "SKIPPED", reason: "店長選擇不需要" });
  expect((await send([inactive("booked")]))[0].reason).toBe("這次事件已處理過");
});

it.skipIf(!enabled)("two concurrent sends cannot both take the store's last daily slot", async () => {
  // 今天已用 9 則（另一位顧客），兩位同時送出只能有一位拿到第 10 則。
  for (let i = 0; i < 9; i++) await prisma.careAutomationLog.create({ data: { storeId: "e6-c", customerId: "race-filler", module: "STEAMFOOT", kind: "inactive", episodeKey: `filler:${i}`, mode: "CONFIRM", status: "SENT", sentAt: new Date() } });
  const run = (customerId: string) => service.sendConfirmedCareAutomation({ storeId: "e6-c", actorUserId: "owner-u", targets: [inactive(customerId)], clock: () => noon });
  const results = (await Promise.all([run("race-1"), run("race-2")])).map(r => r[0]);
  expect(results.map(o => o.status).sort()).toEqual(["SENT", "SKIPPED"]);
  expect(results.find(o => o.status === "SKIPPED")?.reason).toBe("今日已達每店上限 10 則");
  expect(await prisma.careAutomationLog.count({ where: { storeId: "e6-c", status: { in: ["SENDING", "SENT", "FAILED"] } } })).toBe(10);
});

it.skipIf(!enabled)("orders stop and resume per type, independent of other types and of trial care", async () => {
  const pref = await prisma.trialCarePreference.findUniqueOrThrow({ where: { storeId_customerId: { storeId: STORE, customerId: "stopped-other-kind" } } });
  const t = Date.now();
  // 較新的「恢復取消後關懷」與體驗關懷事件先到，較舊的「停收回店關懷」後到：停收仍要生效。
  await service.handleCareAutomationPostback(STORE, "U-stopped-other-kind", `care-auto:resume:${pref.token}:cancelled`, t + 5000);
  await prisma.trialCarePreference.update({ where: { id: pref.id }, data: { lastEventAt: new Date(t + 9000) } });
  const reply = await service.handleCareAutomationPostback(STORE, "U-stopped-other-kind", `care-auto:stop:${pref.token}:inactive`, t);
  expect(JSON.stringify(reply)).toContain("已停止本店的回店關懷");
  expect((await service.readCareConsent(STORE, "stopped-other-kind")).stoppedKinds).toEqual(["inactive"]);
});

it.skipIf(!enabled)("counts history and stops from customers merged into this one", async () => {
  const offers = await service.listCareAutomationOffers(STORE, noon);
  expect(offers.has("merge-target")).toBe(false);                                // 舊紀錄已處理過同一事件
  expect(offers.get("merge-target-2")?.blocked).toBe("30 天內已關懷過");
  expect(offers.get("merge-target-3")?.blocked).toBe("顧客已停收此類訊息");
  const by = Object.fromEntries((await send([inactive("merge-target"), inactive("merge-target-2"), inactive("merge-target-3")])).map(o => [o.customerId, o.reason]));
  expect(by).toEqual({ "merge-target": "這次事件已處理過", "merge-target-2": "30 天內已關懷過", "merge-target-3": "顧客已停收此類訊息" });
  expect(line.push).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("honours a stop pressed on a message sent before the customer was merged", async () => {
  const token = TOKEN(9101);
  expect(await service.handleCareAutomationPostback(STORE, "U-someone-else", `care-auto:stop:${token}:inactive`, Date.now())).toEqual([{ type: "text", text: "無法確認此通知的接收身分，請聯繫店家協助。" }]);
  expect(await service.handleCareAutomationPostback("e6-b", "U-late-merge", `care-auto:stop:${token}:inactive`, Date.now())).toEqual([{ type: "text", text: "無法確認此通知的接收身分，請聯繫店家協助。" }]);
  expect((await prisma.trialCarePreference.findFirst({ where: { token } }))?.careStoppedKinds).toEqual([]);
  const reply = await service.handleCareAutomationPostback(STORE, "U-late-merge", `care-auto:stop:${token}:inactive`, Date.now());
  expect(reply?.[0]).toMatchObject({ type: "flex", altText: "已停止回店關懷" });
  expect((await prisma.trialCarePreference.findFirst({ where: { token } }))?.careStoppedKinds).toEqual(["inactive"]);
  expect((await service.listCareAutomationOffers(STORE, noon)).get("late-merge-target")?.blocked).toBe("顧客已停收此類訊息");
  expect((await send([inactive("late-merge-target")]))[0]?.reason).toBe("顧客已停收此類訊息");
  expect(line.push).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("uses each recipient's own clock: nobody is sent to once the batch crosses 20:00", async () => {
  const beforeClose = new Date(`${today}T11:59:59.000Z`); // 台灣 19:59:59
  const afterClose = new Date(`${today}T12:00:01.000Z`);  // 台灣 20:00:01
  let calls = 0;
  // 第一次取時間在時段內（通過前置檢查），送出前再取時已過 20:00。
  const [result] = await service.sendConfirmedCareAutomation({ storeId: "e6-d", actorUserId: "owner-u", targets: [inactive("late-evening")], clock: () => (calls++ === 0 ? beforeClose : afterClose) });
  expect(result).toMatchObject({ status: "SKIPPED", reason: "已超過發送時段，未發送" });
  expect(line.push).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("rechecks each recipient's eligibility instead of trusting the list from the start of the batch", async () => {
  const plan = await prisma.servicePlan.findFirstOrThrow({ where: { storeId: "e6-d" } });
  // 送第一位的同時，第二位剛買了新套票：輪到第二位時要重新判斷，不送。
  line.push.mockImplementationOnce(async () => {
    await prisma.customerPlanWallet.create({ data: { customerId: "bought-mid-batch", storeId: "e6-d", planId: plan.id, purchasedPrice: 5000, totalSessions: 10, remainingSessions: 10, startDate: day(0), status: "ACTIVE" } });
    return { success: true, sentMessageIds: ["m1"] };
  });
  const results = await service.sendConfirmedCareAutomation({ storeId: "e6-d", actorUserId: "owner-u", targets: [inactive("mid-batch-first"), inactive("bought-mid-batch")], clock: () => noon });
  expect(results.map(r => [r.customerId, r.status, r.reason])).toEqual([
    ["mid-batch-first", "SENT", null],
    ["bought-mid-batch", "SKIPPED", "顧客狀態已變更，不再符合"],
  ]);
  expect(line.push).toHaveBeenCalledTimes(1);
});
