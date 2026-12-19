// E6-AI 自動關懷：合成資料在真實 PostgreSQL 上逐條驗證防護與自動排程。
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
  probe: vi.fn(async (): Promise<import("@/lib/line").StoreLineRecipientProbe> => ({ status: "COMPATIBLE" })),
}));
vi.mock("@/lib/line", () => ({ pushMessage: line.push, probeStoreLineRecipient: line.probe }));
// 總部關閉的模組（例如 customer_care）；預設全部開通。
const features = vi.hoisted(() => ({ off: new Set<string>() }));
vi.mock("@/lib/feature-gate", () => ({
  hasStoreFeature: async (_storeId: string, key: string) => !features.off.has(key),
  getStoreFeaturePresentation: async (_storeId: string, key: string) => features.off.has(key) ? "LOCKED" : "ENABLED",
}));
vi.mock("@/lib/line-delivery-pause", () => ({ isSystemLineDeliveryPaused: () => false, isLineDeliveryEventCurrent: () => true }));
vi.mock("@/server/services/digital-butler-fixed-reply-ownership", () => ({
  // 與正式實作相同：讀不到時視為真人處理中（不送）。
  conversationHeldByPerson: async (_storeId: string, userId: string) => userId === "U-ownerfail" || userId === "U-human",
}));
const quotes = vi.hoisted(() => vi.fn(async () => 1));
// 門市 AI 是否上線（決定能否看到 LINE 回覆紀錄）與回覆紀錄的鍵；預設未上線。
const ai = vi.hoisted(() => ({ live: false, keyFails: false }));
vi.mock("@/server/services/announcement-insights", () => ({ announcementInsightsEnabled: async () => ai.live }));
vi.mock("@/server/services/store-ai-line", () => ({ storeAiScopeKey: (_storeId: string, lineUserId: string) => { if (ai.keyFails) throw new Error("STORE_LINE_SECRET_MISSING"); return `key-${lineUserId}`; } }));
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
    for (let i = 0; i < 5; i++) await prisma.booking.create({ data: { id: `${id}-v${i}`, customerId: id, storeId, bookingDate: day(-(20 + i * 7)), createdAt: day(-(20 + i * 7)), slotTime: "14:00", bookingType: "PACKAGE_SESSION", bookingStatus: "COMPLETED" } });
    await prisma.customerPlanWallet.create({ data: { customerId: id, storeId, planId: storeId === STORE ? plan : otherPlans[storeId], purchasedPrice: 5000, totalSessions: 10, remainingSessions: 0, startDate: day(-200), status: "USED_UP" } });
    if (opts.consent !== false) await prisma.trialCarePreference.create({ data: { storeId, customerId: id, token: TOKEN(++seq), careConsentAt: day(-30), careStoppedKinds: opts.stoppedKinds ?? [], stoppedAt: opts.stoppedAt ? day(-1) : null } });
  };
  await regular("ok");
  await regular("no-consent", { consent: false });
  await regular("cap-fresh", { consent: false });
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
  await prisma.careAutomationSetting.create({ data: { storeId: "e6-d", kind: "inactive", mode: "AUTO" } });
  await regular("race-1", { storeId: "e6-c" });
  await regular("race-2", { storeId: "e6-c" });
  await prisma.customer.create({ data: { id: "race-filler", storeId: "e6-c", name: "race-filler", phone: "0911999999" } });
  await prisma.careAutomationSetting.create({ data: { storeId: "e6-c", kind: "inactive", mode: "AUTO" } });
  // E1：體驗預約 10 天前取消、從未到店。
  await prisma.customer.create({ data: { id: "cancel-ok", storeId: STORE, name: "cancel-ok", phone: "0911000001", lineUserId: "U-cancel-ok" } });
  await prisma.booking.create({ data: { id: "cancel-ok-b", customerId: "cancel-ok", storeId: STORE, bookingDate: day(-10), slotTime: "10:00", bookingType: "FIRST_TRIAL", bookingStatus: "CANCELLED" } });
  await prisma.trialCarePreference.create({ data: { storeId: STORE, customerId: "cancel-ok", token: TOKEN(9001), careConsentAt: day(-20) } });
  for (const kind of ["cancelled", "inactive"]) await prisma.careAutomationSetting.create({ data: { storeId: STORE, kind, mode: "AUTO" } });
  await prisma.careAutomationSetting.create({ data: { storeId: "e6-b", kind: "inactive", mode: "OFF" } });
  // 自動排程：觀察期門市（7 位可送 + 1 位未同意）、舊的人工確認設定、觀察期已結束的門市、名單途中改變的門市。
  for (const id of ["e6-run", "e6-legacy", "e6-mature", "e6-mid"]) {
    await prisma.store.create({ data: { id, slug: id, name: `${id} 店`, industryModule: "STEAMFOOT", plan: "GROWTH" } });
    otherPlans[id] = (await prisma.servicePlan.create({ data: { storeId: id, name: "十堂", category: "PACKAGE", price: 5000, sessionCount: 10 } })).id;
  }
  for (let i = 1; i <= 7; i++) await regular(`run-${i}`, { storeId: "e6-run" });
  await regular("run-no-consent", { storeId: "e6-run", consent: false });
  await prisma.careAutomationSetting.create({ data: { storeId: "e6-run", kind: "inactive", mode: "AUTO" } });
  await regular("legacy-1", { storeId: "e6-legacy" });
  await prisma.careAutomationSetting.create({ data: { storeId: "e6-legacy", kind: "inactive", mode: "CONFIRM" } });
  for (let i = 1; i <= 7; i++) await regular(`mature-${i}`, { storeId: "e6-mature" });
  await prisma.customer.create({ data: { id: "mature-old", storeId: "e6-mature", name: "mature-old", phone: "0911999998" } });
  await prisma.careAutomationLog.create({ data: { storeId: "e6-mature", customerId: "mature-old", module: "STEAMFOOT", kind: "inactive", episodeKey: "inactive:older", mode: "AUTO", status: "SENT", sentAt: day(-15), createdAt: day(-15) } });
  await prisma.careAutomationSetting.create({ data: { storeId: "e6-mature", kind: "inactive", mode: "AUTO" } });
  for (const id of ["mid-a", "mid-b"]) await regular(id, { storeId: "e6-mid" });
  await prisma.careAutomationSetting.create({ data: { storeId: "e6-mid", kind: "inactive", mode: "AUTO" } });
  // 排程時間分配：時間不足延到下一輪（e6-defer）、發送時段最後 30 分鐘（e6-late）、AI 不可用（e6-noai）、公平排序（e6-fair-a 今天已送 1 則）。
  for (const id of ["e6-defer", "e6-late", "e6-noai", "e6-fair-a", "e6-fair-b"]) {
    await prisma.store.create({ data: { id, slug: id, name: `${id} 店`, industryModule: "STEAMFOOT", plan: "GROWTH" } });
    otherPlans[id] = (await prisma.servicePlan.create({ data: { storeId: id, name: "十堂", category: "PACKAGE", price: 5000, sessionCount: 10 } })).id;
    await regular(`${id}-1`, { storeId: id });
    await prisma.careAutomationSetting.create({ data: { storeId: id, kind: "inactive", mode: "AUTO" } });
  }
  await prisma.customer.create({ data: { id: "fair-a-earlier", storeId: "e6-fair-a", name: "fair-a-earlier", phone: "0911999997" } });
  await prisma.careAutomationLog.create({ data: { storeId: "e6-fair-a", customerId: "fair-a-earlier", module: "STEAMFOOT", kind: "inactive", episodeKey: "inactive:earlier", mode: "AUTO", status: "SENT", sentAt: noon, createdAt: noon } });
}

const inactive = (customerId: string, lastVisitAgo = 20) => ({ customerId, kind: "inactive" as const, episodeKey: `inactive:${addTaiwanDuration(today, -lastVisitAgo, "DAY")}` });
const template: import("@/server/services/care-automation").Compose = async ({ target, customerName }) => `${customerName} 您好，這裡是暖暖測試店（${target.kind}）`;
/** 逐位呼叫自動關懷的單筆發送（每日上限 10、固定文字），逐條驗證防護。 */
async function send(targets: { customerId: string; kind: "inactive" | "cancelled"; episodeKey: string }[], now = noon, storeId = STORE, clock?: () => Date) {
  const store = await prisma.store.findUniqueOrThrow({ where: { id: storeId } });
  const outcomes = [];
  for (const target of targets) outcomes.push(await service.deliverCareAutomation(store, target, { clock: clock ?? (() => now), dailyCap: 10, compose: template, mode: "AUTO" }));
  return outcomes;
}
const writer = (text: (facts: { customerName: string }) => string | null) => ({ available: async () => true, write: vi.fn(async (facts: { customerName: string }) => text(facts)) });

beforeAll(async () => { if (enabled) await seed(); });
beforeEach(() => { vi.stubEnv("VERCEL_ENV", "production"); line.push.mockClear(); });
afterAll(async () => { if (enabled) await prisma.$disconnect(); process.env.DATABASE_URL = originalDatabaseUrl; });

it.skipIf(!enabled)("never sends outside production, outside 10:00–20:00, or when the store has not turned it on", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  expect((await send([inactive("ok")]))[0]).toMatchObject({ status: "SKIPPED", reason: "預覽或測試環境不發送", stop: true });
  expect(await service.runCareAutomation({ clock: () => noon })).toMatchObject({ sent: 0, blocked: true });
  vi.stubEnv("VERCEL_ENV", "production");
  const night = new Date(`${today}T13:30:00.000Z`); // 21:30 台灣
  expect((await send([inactive("ok")], night))[0].reason).toContain("非發送時段");
  expect(await service.runCareAutomation({ clock: () => night })).toMatchObject({ sent: 0, skipped: 0 });
  expect((await send([inactive("other-store")], noon, "e6-b"))[0].reason).toBe("店家未開啟此類關懷");
  // 舊的「人工確認」設定一律視為關閉。
  expect((await send([inactive("legacy-1")], noon, "e6-legacy"))[0].reason).toBe("店家未開啟此類關懷");
  expect(await service.runCareAutomation({ clock: () => noon, storeIds: ["e6-legacy", "e6-b"] })).toMatchObject({ sent: 0 });
  expect(line.push).not.toHaveBeenCalled();
  expect(await prisma.careAutomationLog.count({ where: { customerId: { in: ["ok", "legacy-1"] } } })).toBe(0); // 未送出的檢查不占用事件
});

it.skipIf(!enabled)("records LINE throttling once without pushing or retrying the same episode", async () => {
  const target = inactive("ok");
  const where = { storeId: STORE, customerId: target.customerId, episodeKey: target.episodeKey };
  line.probe.mockClear();
  line.probe.mockResolvedValueOnce({ status: "UNAVAILABLE", httpStatus: 429 });
  try {
    expect((await send([target]))[0]).toMatchObject({ status: "SKIPPED", reason: expect.stringContaining("429") });
    expect((await send([target]))[0].status).toBe("SKIPPED");
    expect(line.probe).toHaveBeenCalledTimes(1);
    expect(line.push).not.toHaveBeenCalled();
    expect(await prisma.careAutomationLog.findMany({ where, select: { status: true, reason: true } }))
      .toEqual([{ status: "SKIPPED", reason: expect.stringContaining("429") }]);
  } finally {
    await prisma.careAutomationLog.deleteMany({ where });
  }
});

it.skipIf(!enabled)("checks every guard per customer and only sends to the eligible ones", async () => {
  const outcomes = await send(["ok", "no-consent", "stopped-kind", "stopped-other-kind", "stopped-trial", "no-line", "booked", "deferred", "human", "owner-check-fails", "cared-recently", "cared-long-ago", "other-notice"].map(id => inactive(id)));
  const by = Object.fromEntries(outcomes.map(o => [o.customerId, o]));
  expect(by.ok).toMatchObject({ status: "SENT" });
  expect(by["stopped-other-kind"]).toMatchObject({ status: "SENT" }); // 只停收另一類型
  expect(by["cared-long-ago"]).toMatchObject({ status: "SENT" });     // 超過 30 天
  // 預設接收：沒有同意紀錄也照常關懷（沿用體驗後關懷的拒收判斷）；建立的偏好紀錄只有停收用 token，不寫入同意。
  expect(by["no-consent"]).toMatchObject({ status: "SENT" });
  expect(await prisma.trialCarePreference.findUniqueOrThrow({ where: { storeId_customerId: { storeId: STORE, customerId: "no-consent" } } })).toMatchObject({ careConsentAt: null, stoppedAt: null, careStoppedKinds: [] });
  expect(by["stopped-kind"].reason).toBe("顧客已停收此類訊息");
  expect(by["stopped-trial"].reason).toBe("顧客已停收此類訊息");
  expect(by["no-line"].reason).toBe("未綁定本店 LINE");
  expect(by.booked.reason).toBe("顧客已有預約");
  expect(by.deferred.reason).toBe("已安排之後再追蹤");
  expect(by.human.reason).toBe("真人客服處理中");
  expect(by["owner-check-fails"].reason).toBe("真人客服處理中"); // 無法確認時不送
  expect(by["cared-recently"].reason).toBe("30 天內已關懷過");
  expect(by["other-notice"].reason).toBe("近 7 天已有其他自動通知");
  expect(outcomes.filter(o => o.status === "SKIPPED").every(o => !o.stop)).toBe(true); // 顧客層級原因不會停掉整家店
  expect(line.push).toHaveBeenCalledTimes(4);
  const sent = await prisma.careAutomationLog.findMany({ where: { storeId: STORE, status: "SENT", mode: "AUTO" }, orderBy: { customerId: "asc" } });
  expect(sent.map(l => [l.customerId, l.actorUserId])).toEqual([["cared-long-ago", null], ["no-consent", null], ["ok", null], ["stopped-other-kind", null]]);
  expect(sent[2].body).toBe("ok 您好，這裡是暖暖測試店（inactive）");
  expect(await prisma.messageLog.count({ where: { storeId: STORE, status: "SENT", renderedBody: { startsWith: "[回店關懷]" } } })).toBe(4);
  expect(quotes).toHaveBeenCalled(); // E7：送達後保存原文
});

it.skipIf(!enabled)("never sends the same event twice, nor a second message to a customer within 30 days across types", async () => {
  expect((await send([inactive("ok")]))[0].reason).toBe("這次事件已處理過");
  expect((await send([{ customerId: "ok", kind: "cancelled", episodeKey: "cancelled:x:10:00" }]))[0].reason).not.toBeNull();
  expect(line.push).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("rejects a stale event key and other stores' customers", async () => {
  expect((await send([inactive("race-1", 21)], noon, "e6-c"))[0].reason).toBe("顧客狀態已變更，不再符合");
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
  const [result] = await send([{ customerId: "cancel-ok", kind: "cancelled", episodeKey: `cancelled:${addTaiwanDuration(today, -10, "DAY")}:10:00` }]);
  expect(result.status).toBe("SENT");
  const notices = await getCareNotices(STORE, "steamfoot", ["cancel-ok", "stopped-kind"], new Date());
  expect(notices.get("cancel-ok")?.notices[0]).toMatchObject({ label: "取消後關懷", reason: "cancelled" });
  expect(notices.get("stopped-kind")?.stopped).toContain("回店關懷");
});

it.skipIf(!enabled)("stops at the store's daily cap", async () => {
  const count = await prisma.careAutomationLog.count({ where: { storeId: STORE, status: { in: ["SENDING", "SENT", "FAILED"] }, createdAt: { gte: new Date(`${today}T00:00:00+08:00`) } } });
  for (let i = count; i < 10; i++) await prisma.careAutomationLog.create({ data: { storeId: STORE, customerId: "no-line", module: "STEAMFOOT", kind: "inactive", episodeKey: `filler:${i}`, mode: "AUTO", status: "SENT", sentAt: new Date() } });
  expect((await send([inactive("cap-fresh")]))[0]).toMatchObject({ reason: "今日已達每店上限 10 則", stop: true });
  expect(line.push).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("lets the customer stop and resume one type from the LINE button, only with their own token", async () => {
  const token = (await prisma.trialCarePreference.findUniqueOrThrow({ where: { storeId_customerId: { storeId: STORE, customerId: "ok" } } })).token;
  expect(await service.handleCareAutomationPostback(STORE, "U-someone-else", `care-auto:stop:${token}:inactive`, Date.now())).toEqual([{ type: "text", text: "無法確認此通知的接收身分，請聯繫店家協助。" }]);
  expect(await service.handleCareAutomationPostback(STORE, "U-ok", `care-auto:stop:${token}:other`, Date.now())).toBeNull();
  await service.handleCareAutomationPostback(STORE, "U-ok", `care-auto:stop:${token}:inactive`, Date.now());
  expect((await service.readCareConsent(STORE, "ok")).stoppedKinds).toEqual(["inactive"]);
  await service.handleCareAutomationPostback(STORE, "U-ok", `care-auto:resume:${token}:inactive`, Date.now() - 60_000);
  expect((await service.readCareConsent(STORE, "ok")).stoppedKinds).toEqual(["inactive"]);
  await service.handleCareAutomationPostback(STORE, "U-ok", `care-auto:resume:${token}:inactive`, Date.now() + 1000);
  expect((await service.readCareConsent(STORE, "ok")).stoppedKinds).toEqual([]);
});

it.skipIf(!enabled)("records consent only for the given store's customer", async () => {
  await service.setMemberCareMessage(STORE, "no-line", true);
  expect((await service.readCareConsent(STORE, "no-line")).consented).toBe(true);
  await service.setMemberCareMessage(STORE, "no-line", false);
  expect((await service.readCareConsent(STORE, "no-line")).consented).toBe(false);
});

it.skipIf(!enabled)("two concurrent sends cannot both take the store's last daily slot", async () => {
  for (let i = 0; i < 9; i++) await prisma.careAutomationLog.create({ data: { storeId: "e6-c", customerId: "race-filler", module: "STEAMFOOT", kind: "inactive", episodeKey: `filler:${i}`, mode: "AUTO", status: "SENT", sentAt: new Date() } });
  const results = (await Promise.all([send([inactive("race-1")], noon, "e6-c"), send([inactive("race-2")], noon, "e6-c")])).map(r => r[0]);
  expect(results.map(o => o.status).sort()).toEqual(["SENT", "SKIPPED"]);
  expect(results.find(o => o.status === "SKIPPED")?.reason).toBe("今日已達每店上限 10 則");
  expect(await prisma.careAutomationLog.count({ where: { storeId: "e6-c", status: { in: ["SENDING", "SENT", "FAILED"] } } })).toBe(10);
});

it.skipIf(!enabled)("orders stop and resume per type, independent of other types and of trial care", async () => {
  const pref = await prisma.trialCarePreference.findUniqueOrThrow({ where: { storeId_customerId: { storeId: STORE, customerId: "stopped-other-kind" } } });
  const t = Date.now();
  await service.handleCareAutomationPostback(STORE, "U-stopped-other-kind", `care-auto:resume:${pref.token}:cancelled`, t + 5000);
  await prisma.trialCarePreference.update({ where: { id: pref.id }, data: { lastEventAt: new Date(t + 9000) } });
  const reply = await service.handleCareAutomationPostback(STORE, "U-stopped-other-kind", `care-auto:stop:${pref.token}:inactive`, t);
  expect(JSON.stringify(reply)).toContain("已停止本店的回店關懷");
  expect((await service.readCareConsent(STORE, "stopped-other-kind")).stoppedKinds).toEqual(["inactive"]);
});

it.skipIf(!enabled)("counts history and stops from customers merged into this one", async () => {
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
  expect((await send([inactive("late-merge-target")]))[0]?.reason).toBe("顧客已停收此類訊息");
  expect(line.push).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("uses the current time right before sending: nothing goes out once it is past 20:00", async () => {
  const beforeClose = new Date(`${today}T11:59:59.000Z`); // 台灣 19:59:59
  const afterClose = new Date(`${today}T12:00:01.000Z`);  // 台灣 20:00:01
  let calls = 0;
  const [result] = await send([inactive("late-evening")], noon, "e6-d", () => (calls++ === 0 ? beforeClose : afterClose));
  expect(result).toMatchObject({ status: "SKIPPED", reason: "已超過發送時段，未發送", stop: true });
  expect(line.push).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("does not send when the manager switches it off while the message is being written", async () => {
  const compose: import("@/server/services/care-automation").Compose = async ({ customerName }) => {
    await prisma.careAutomationSetting.update({ where: { storeId_kind: { storeId: "e6-d", kind: "inactive" } }, data: { mode: "OFF" } });
    return `${customerName} 您好`;
  };
  const store = await prisma.store.findUniqueOrThrow({ where: { id: "e6-d" } });
  const result = await service.deliverCareAutomation(store, inactive("mid-batch-first"), { clock: () => noon, dailyCap: 10, compose, mode: "AUTO" });
  expect(result).toMatchObject({ status: "SKIPPED", reason: "店家已關閉或修改設定", stop: true });
  expect(line.push).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("runs automatically: observation cap of 5, consent required, AI text with template fallback", async () => {
  const w = writer(({ customerName }) => customerName === "run-3" ? null : `${customerName}，好久不見！天氣轉涼，想來放鬆時直接回覆這則訊息喔。`);
  // 總部關閉顧客經營（LINE 通知仍開）時，既有的自動設定也不得發送。
  features.off.add("customer_care");
  try {
    expect(await service.runCareAutomation({ clock: () => noon, storeIds: ["e6-run"], writer: w })).toMatchObject({ sent: 0 });
    const store = await prisma.store.findUniqueOrThrow({ where: { id: "e6-run" } });
    expect(await service.deliverCareAutomation(store, inactive("run-1"), { clock: () => noon, dailyCap: 5, compose: template, mode: "AUTO" }))
      .toMatchObject({ status: "SKIPPED", reason: "未開通 LINE 通知或顧客經營", stop: true });
    expect(line.push).not.toHaveBeenCalled();
    expect(await prisma.careAutomationLog.count({ where: { storeId: "e6-run" } })).toBe(0);
  } finally { features.off.clear(); }
  const result = await service.runCareAutomation({ clock: () => noon, storeIds: ["e6-run"], writer: w });
  expect(result).toMatchObject({ sent: 5, failed: 0 });
  expect(result.ai + result.template).toBe(5);
  const logs = await prisma.careAutomationLog.findMany({ where: { storeId: "e6-run" } });
  expect(logs).toHaveLength(5); // 上限之後的人不寫紀錄
  expect(logs.every(l => l.mode === "AUTO" && l.status === "SENT" && l.actorUserId === null)).toBe(true);
  for (const log of logs) expect(log.body).toBe(log.customerId === "run-3"
    ? "run-3 您好，這裡是e6-run 店。好一陣子沒見到您了，最近還好嗎？想再來放鬆時，直接回覆這則訊息，我們幫您安排時間。"
    : `${log.customerId}，好久不見！天氣轉涼，想來放鬆時直接回覆這則訊息喔。`);
  // 同一天再跑：已達觀察期上限，不再送。
  line.push.mockClear();
  expect(await service.runCareAutomation({ clock: () => noon, storeIds: ["e6-run"], writer: w })).toMatchObject({ sent: 0 });
  expect(line.push).not.toHaveBeenCalled();
  // AI 不可用時改用模板，仍可送（觀察期結束的門市每日上限 10）。
  const off = { available: async () => false, write: vi.fn(async () => "never") };
  // 剩餘時間不足送出一位時不開始（避免被排程中止後留下「發送中」）。
  line.push.mockClear();
  expect(await service.runCareAutomation({ clock: () => noon, storeIds: ["e6-mature"], writer: off, deadline: Date.now() + 10_000 })).toMatchObject({ sent: 0, skipped: 0 });
  expect(line.push).not.toHaveBeenCalled();
  const mature = await service.runCareAutomation({ clock: () => noon, storeIds: ["e6-mature"], writer: off });
  expect(mature).toMatchObject({ sent: 7, ai: 0, template: 7 });
  expect(off.write).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("defers AI writing to the next run when this run is short on time, without a log or a used slot", async () => {
  const w = writer(({ customerName }) => `${customerName}，好久不見！`);
  // 剩 30 秒：夠送一位、不夠 AI 撰寫 → 不送、不寫紀錄，之後的門市也留到下一輪。
  const short = await service.runCareAutomation({ clock: () => noon, storeIds: ["e6-defer", "e6-noai"], writer: w, deadline: Date.now() + 30_000 });
  expect(short).toMatchObject({ sent: 0, skipped: 0, failed: 0, deferred: 1 });
  expect(w.write).not.toHaveBeenCalled();
  expect(line.push).not.toHaveBeenCalled();
  expect(await prisma.careAutomationLog.count({ where: { storeId: { in: ["e6-defer", "e6-noai"] } } })).toBe(0);
  // 下一輪時間足夠：由 AI 撰寫，恰好送一次。
  const next = await service.runCareAutomation({ clock: () => noon, storeIds: ["e6-defer"], writer: w });
  expect(next).toMatchObject({ sent: 1, ai: 1, template: 0, deferred: 0 });
  expect(await prisma.careAutomationLog.findMany({ where: { storeId: "e6-defer" }, select: { customerId: true, status: true, body: true } }))
    .toEqual([{ customerId: "e6-defer-1", status: "SENT", body: "e6-defer-1，好久不見！" }]);
  line.push.mockClear();
  expect(await service.runCareAutomation({ clock: () => noon, storeIds: ["e6-defer"], writer: w })).toMatchObject({ sent: 0, deferred: 0 });
  expect(line.push).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("does not defer when AI cannot write anyway, or in the last 30 minutes of the day", async () => {
  // AI 不可用：等下一輪也不會由 AI 撰寫，直接用固定模板。
  const off = { available: async () => false, write: vi.fn(async () => "never") };
  expect(await service.runCareAutomation({ clock: () => noon, storeIds: ["e6-noai"], writer: off, deadline: Date.now() + 30_000 }))
    .toMatchObject({ sent: 1, template: 1, deferred: 0 });
  // 台灣 19:40：時間不足時改用固定模板，避免當天送不出。
  const w = writer(() => "never");
  const evening = new Date(`${today}T11:40:00.000Z`);
  expect(await service.runCareAutomation({ clock: () => evening, storeIds: ["e6-late"], writer: w, deadline: Date.now() + 30_000 }))
    .toMatchObject({ sent: 1, ai: 0, template: 1, deferred: 0 });
  expect(w.write).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("serves the store that has sent the fewest today first", async () => {
  const result = await service.runCareAutomation({ clock: () => noon, storeIds: ["e6-fair-a", "e6-fair-b"], writer: writer(() => null) });
  expect(result).toMatchObject({ sent: 2, deferred: 0 });
  expect(line.push.mock.calls.map(([storeId]) => storeId)).toEqual(["e6-fair-b", "e6-fair-a"]);
});

it.skipIf(!enabled)("rechecks each recipient's eligibility instead of trusting the list from the start of the run", async () => {
  const plan = await prisma.servicePlan.findFirstOrThrow({ where: { storeId: "e6-mid" } });
  line.push.mockImplementationOnce(async (_storeId: string, userId: string) => {
    const other = userId === "U-mid-a" ? "mid-b" : "mid-a";
    await prisma.customerPlanWallet.create({ data: { customerId: other, storeId: "e6-mid", planId: plan.id, purchasedPrice: 5000, totalSessions: 10, remainingSessions: 10, startDate: day(0), status: "ACTIVE" } });
    return { success: true, sentMessageIds: ["m1"] };
  });
  const result = await service.runCareAutomation({ clock: () => noon, storeIds: ["e6-mid"], writer: writer(() => null) });
  expect(result).toMatchObject({ sent: 1, skipped: 1 });
  expect(line.push).toHaveBeenCalledTimes(1);
});

it.skipIf(!enabled)("shows each cared customer's status: booked, needs you, or sent", async () => {
  const sent = await prisma.careAutomationLog.findMany({ where: { storeId: "e6-run", status: "SENT" }, orderBy: { customerId: "asc" } });
  const [a, b] = sent;
  // The send uses the injected noon clock; responses must follow that clock,
  // not the wall clock (CI can run before noon in Taiwan).
  await prisma.booking.create({ data: { customerId: a.customerId, storeId: "e6-run", bookingDate: day(2), createdAt: new Date(a.sentAt!.getTime() + 60_000), slotTime: "15:00", bookingType: "SINGLE", bookingStatus: "CONFIRMED" } });
  await prisma.storeCustomerRequest.create({ data: { storeId: "e6-run", requesterKey: "k".repeat(64), customerId: b.customerId, category: "OTHER", summary: "想問時間", needKey: "n".repeat(64), createdAt: new Date(b.sentAt!.getTime() + 60_000) } });
  const statuses = await service.readCareAutoStatuses("e6-run", new Date(noon.getTime() + 5 * 86_400_000));
  expect(statuses.get(a.customerId)?.status).toBe("booked");
  expect(statuses.get(b.customerId)?.status).toBe("needs_you");
  // 看不到回覆紀錄的門市（未開通 AI）：只顯示已送出。
  expect(statuses.get(sent[2].customerId)?.status).toBe("sent");
  expect(statuses.size).toBe(5);
});

it.skipIf(!enabled)("counts AI-answered replies and messages kept for a human as replies, never claims no reply", async () => {
  const later = new Date(noon.getTime() + 5 * 86_400_000);
  const sent = await prisma.careAutomationLog.findMany({ where: { storeId: "e6-run", status: "SENT" }, orderBy: { customerId: "asc" } });
  const quiet = sent[2].customerId, talker = sent[3].customerId, heldTalker = sent[4].customerId;
  await prisma.storeAiTrialLog.create({ data: { storeId: "e6-run", actorUserId: "line-customer", channel: "LINE", outcome: "ANSWER", diagnostics: { requester: `key-U-${talker}` }, createdAt: new Date(noon.getTime() + 3_600_000) } });
  // 真人處理中：沒有 AI 紀錄，只有對話狀態記下顧客最後傳訊時間。
  await prisma.storeAiConversation.create({ data: { scopeKey: `key-U-${heldTalker}`, storeId: "e6-run", state: { recent: [], session: { turn: 0 }, turns: 0, lastCustomerAt: noon.getTime() + 7_200_000 }, expiresAt: new Date(later.getTime() + 86_400_000) } });
  ai.live = true; ai.keyFails = true; // 讀取失敗：只是看不到回覆
  expect((await service.readCareAutoStatuses("e6-run", later)).get(talker)?.status).toBe("sent");
  ai.keyFails = false;
  const statuses = await service.readCareAutoStatuses("e6-run", later);
  expect(statuses.get(quiet)?.status).toBe("sent");
  expect(statuses.get(talker)?.status).toBe("replied");
  expect(statuses.get(heldTalker)?.status).toBe("replied");
  ai.live = false;
});

it.skipIf(!enabled)("shows only confirmed sends as today's sends on the settings card", async () => {
  const panel = await service.readCareAutomationPanel(STORE);
  const sentToday = await prisma.careAutomationLog.count({ where: { storeId: STORE, status: "SENT", sentAt: { gte: new Date(`${today}T00:00:00+08:00`) } } });
  expect(await prisma.careAutomationLog.count({ where: { storeId: STORE, status: "FAILED" } })).toBeGreaterThan(0);
  expect(panel.sentToday).toBe(sentToday);
});

it.skipIf(!enabled)("AI writing claims the shared store AI cost limit under the cost lock (in-flight LINE turns reserved at worst case)", async () => {
  const { writeCareMessage } = await import("@/server/services/care-automation-writer");
  const { aiOperatingPolicy } = await import("@/server/services/ai-operating-policy");
  const { worstCaseTurnMicros, DEFAULT_AI_MODEL } = await import("@/server/services/ai-model-profiles");
  const env = { OPENAI_API_KEY: "test-key", BRAND_AI_MODEL: DEFAULT_AI_MODEL } as Record<string, string>;
  const facts = { storeId: "e6-mid", kind: "inactive" as const, customerName: "x", storeName: "e6-mid", today, daysSinceLastVisit: 30, usualGapDays: 7 };
  const ok = vi.fn(async () => new Response(JSON.stringify({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ message: "x 您好，好久不見，想來時直接回覆這則訊息喔。" }) }] }], usage: { input_tokens: 300, output_tokens: 60 } }), { status: 200 }));
  expect(await writeCareMessage(facts, { env, transport: ok as unknown as typeof fetch })).toContain("好久不見");
  expect(await prisma.storeAiTrialLog.count({ where: { storeId: "e6-mid", channel: "CARE", outcome: "ANSWER" } })).toBe(1);
  // 門市 AI 對話進行中（尚未完成、用量未知）的呼叫依最壞情況佔滿今日上限：撰寫不得再呼叫模型。
  const worst = worstCaseTurnMicros(DEFAULT_AI_MODEL, env)!;
  const inFlight = Math.ceil(aiOperatingPolicy(env).storeDailyCostMicros / worst) + 1;
  await prisma.storeAiTrialLog.createMany({ data: Array.from({ length: inFlight }, () => ({ storeId: "e6-mid", actorUserId: "line-customer", channel: "LINE" })) });
  const never = vi.fn();
  expect(await writeCareMessage(facts, { env, transport: never as unknown as typeof fetch })).toBeNull();
  expect(never).not.toHaveBeenCalled();
  expect(await prisma.storeAiTrialLog.count({ where: { storeId: "e6-mid", channel: "CARE" } })).toBe(1); // 未佔用新的用量
  await prisma.storeAiTrialLog.deleteMany({ where: { storeId: "e6-mid" } });
});

it.skipIf(!enabled)("member care switch: one switch for trial care and AI return care; default on when care will actually be sent (no consent is written); off stops both; on resumes both; existing stops kept; scoped to store and customer", async () => {
  await prisma.customer.create({ data: { id: "sw-1", storeId: STORE, name: "sw-1", phone: "0911777001", lineUserId: "U-sw-1" } });
  await prisma.customer.create({ data: { id: "sw-2", storeId: STORE, name: "sw-2", phone: "0911777002" } });
  // 本店 AI 回店關懷開啟中、沒有停收：預設接收，顯示開啟；只讀不建立紀錄，也不寫入同意。
  expect(await service.readMemberCareConsentView(STORE, "sw-1")).toEqual({ show: true, on: true });
  expect(await prisma.trialCarePreference.count({ where: { customerId: "sw-1" } })).toBe(0);
  // 關閉：同時停收體驗後關懷（stoppedAt）與回店關懷，並取消同意。
  const t0 = new Date("2026-12-10T03:00:00Z");
  expect(await service.setMemberCareMessage(STORE, "sw-1", false, t0)).toEqual({ on: false, blocked: false });
  let row = await prisma.trialCarePreference.findUniqueOrThrow({ where: { storeId_customerId: { storeId: STORE, customerId: "sw-1" } } });
  expect(row).toMatchObject({ careConsentAt: null, stoppedAt: t0, careStoppedKinds: ["inactive"], lastEventAt: t0 });
  expect(await service.readMemberCareConsentView(STORE, "sw-1")).toEqual({ show: true, on: false });
  // 再關一次：既有停收時間不覆寫。
  await service.setMemberCareMessage(STORE, "sw-1", false, new Date("2026-12-10T04:00:00Z"));
  expect((await prisma.trialCarePreference.findUniqueOrThrow({ where: { id: row.id } })).stoppedAt).toEqual(t0);
  // 開啟：本人恢復兩者並記錄同意。
  const t1 = new Date("2026-12-10T05:00:00Z");
  expect(await service.setMemberCareMessage(STORE, "sw-1", true, t1)).toEqual({ on: true, blocked: false });
  row = await prisma.trialCarePreference.findUniqueOrThrow({ where: { id: row.id } });
  expect(row).toMatchObject({ careConsentAt: t1, stoppedAt: null, careStoppedKinds: [], lastEventAt: t1 });
  // LINE 按鈕送來的較早停收不會蓋過本人較晚的開啟（與按鈕同一事件時間規則）。
  await service.handleCareAutomationPostback(STORE, "U-sw-1", `care-auto:stop:${row.token}:inactive`, t1.getTime() - 60_000);
  expect((await service.readMemberCareConsentView(STORE, "sw-1")).on).toBe(true);
  // 較晚按下的 LINE 停收照常生效，開關隨之顯示關閉。
  await service.handleCareAutomationPostback(STORE, "U-sw-1", `care-auto:stop:${row.token}:inactive`, t1.getTime() + 60_000);
  expect((await service.readMemberCareConsentView(STORE, "sw-1")).on).toBe(false);
  await service.setMemberCareMessage(STORE, "sw-1", true, new Date(t1.getTime() + 120_000));
  // 較舊的開關請求（例如與 LINE 停收同時送出、較晚取得鎖）不會蓋掉較新的停收。
  const later = new Date(t1.getTime() + 600_000);
  await service.handleCareAutomationPostback(STORE, "U-sw-1", `care-auto:stop:${row.token}:inactive`, later.getTime());
  await prisma.trialCarePreference.update({ where: { id: row.id }, data: { stoppedAt: later, lastEventAt: later } });
  expect(await service.setMemberCareMessage(STORE, "sw-1", true, new Date(later.getTime() - 1000))).toEqual({ on: false, blocked: false });
  expect(await prisma.trialCarePreference.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ stoppedAt: later, lastEventAt: later, careStoppedKinds: ["inactive"] });
  await service.setMemberCareMessage(STORE, "sw-1", true, new Date(later.getTime() + 1000));
  // 只寫本人：另一位顧客、別店都不受影響。
  expect(await prisma.trialCarePreference.count({ where: { customerId: "sw-2" } })).toBe(0);
  expect(await service.readMemberCareConsentView("e6-b", "sw-1")).toEqual({ show: false, on: false });
  // 先前在 LINE 停收體驗關懷（stoppedAt）：開關顯示關閉；系統不自動恢復；本人開啟才恢復（與 LINE「恢復接收」同一效果）。
  await prisma.trialCarePreference.create({ data: { storeId: STORE, customerId: "sw-2", token: TOKEN(9100), stoppedAt: t0 } });
  expect(await service.readMemberCareConsentView(STORE, "sw-2")).toEqual({ show: true, on: false });
  expect((await service.readCareConsent(STORE, "sw-2")).consented).toBe(false);
  expect(await service.setMemberCareMessage(STORE, "sw-2", true, t1)).toEqual({ on: true, blocked: false });
  expect(await prisma.trialCarePreference.findUniqueOrThrow({ where: { storeId_customerId: { storeId: STORE, customerId: "sw-2" } } })).toMatchObject({ stoppedAt: null, careConsentAt: t1 });
  // 合併進來的舊紀錄上有停收：顯示關閉，開啟被擋下，不改寫其他紀錄。
  expect((await service.readMemberCareConsentView(STORE, "merge-target-3")).on).toBe(false);
  expect(await service.setMemberCareMessage(STORE, "merge-target-3", true)).toEqual({ on: false, blocked: true });
  expect((await prisma.trialCarePreference.findUniqueOrThrow({ where: { storeId_customerId: { storeId: STORE, customerId: "merge-source-3" } } })).careStoppedKinds).toEqual(["inactive"]);
});

it.skipIf(!enabled)("member consent card: shown when the store is on (AUTO), kept for consented customers, scoped to store and customer", async () => {
  // 本店 AUTO：顯示開關；沒有停收即預設接收、顯示開啟（不寫入同意）。
  await prisma.customer.create({ data: { id: "a-new", storeId: STORE, name: "a-new", phone: "0911888000" } });
  expect(await service.readMemberCareConsentView(STORE, "a-new")).toEqual({ show: true, on: true });
  expect((await service.readCareConsent(STORE, "a-new")).consented).toBe(false);
  // 門市都沒有在發送關懷（e6-b 為 OFF、沒有體驗後關懷）：一般顧客看不到；已同意的顧客仍保留入口，方便關閉。
  await prisma.customer.create({ data: { id: "b-new", storeId: "e6-b", name: "b-new", phone: "0911888001" } });
  expect(await service.readMemberCareConsentView("e6-b", "b-new")).toEqual({ show: false, on: false });
  // 曾同意的顧客保留入口；本店沒有在發送關懷時實際不會收到，顯示關閉。
  expect(await service.readMemberCareConsentView("e6-b", "other-store")).toEqual({ show: true, on: false });
  // 跨店、跨顧客：別店的顧客 id 不會讀到本店狀態。
  expect(await service.readMemberCareConsentView("e6-b", "ok")).toEqual({ show: false, on: false });
  expect(await service.readMemberCareConsentView(STORE, "other-store")).toEqual({ show: false, on: false });
  // 總部關閉顧客經營：不顯示給未同意的顧客。
  features.off.add("customer_care");
  try { expect(await service.readMemberCareConsentView(STORE, "a-new")).toEqual({ show: false, on: false }); }
  finally { features.off.clear(); }
  // 非蒸足模組不顯示。
  await prisma.customer.create({ data: { id: "course-member", storeId: "e6-course", name: "course-member", phone: "0911888002" } });
  await prisma.careAutomationSetting.create({ data: { storeId: "e6-course", kind: "inactive", mode: "AUTO" } });
  expect(await service.readMemberCareConsentView("e6-course", "course-member")).toEqual({ show: false, on: false });
  // 舊的 CONFIRM 設定視為關閉。
  await prisma.careAutomationSetting.update({ where: { storeId_kind: { storeId: "e6-b", kind: "inactive" } }, data: { mode: "CONFIRM" } });
  expect(await service.readMemberCareConsentView("e6-b", "b-new")).toEqual({ show: false, on: false });
  // 只開體驗後關懷的門市也顯示同一個開關（同時管理兩種關懷）；未啟用（沒有 activatedAt）不算。
  await prisma.trialCareSetting.create({ data: { storeId: "e6-b", enabled: true, rules: [] } });
  expect(await service.readMemberCareConsentView("e6-b", "b-new")).toEqual({ show: false, on: false });
  const activatedAt = new Date(Date.now() - 10 * 86_400_000);
  await prisma.trialCareSetting.update({ where: { storeId: "e6-b" }, data: { activatedAt } });
  expect(await service.readMemberCareConsentView("e6-b", "b-new")).toEqual({ show: true, on: false });
  // 體驗後關懷：完成體驗、尚未購課、還有未處理的階段才顯示開啟（體驗後關懷可隨時停收，不需另外同意）。
  await prisma.trialCareSetting.update({ where: { storeId: "e6-b" }, data: { rules: [{ enabled: true, days: 1, time: "10:00", body: "a" }, { enabled: true, days: 4, time: "10:00", body: "b" }, { enabled: false, days: 10, time: "10:00", body: "c" }] } });
  await prisma.booking.create({ data: { id: "b-new-trial", customerId: "b-new", storeId: "e6-b", bookingDate: day(-2), slotTime: "10:00", bookingType: "FIRST_TRIAL", bookingStatus: "COMPLETED", trialCareCompletedAt: new Date(activatedAt.getTime() + 86_400_000) } });
  expect(await service.readMemberCareConsentView("e6-b", "b-new")).toEqual({ show: true, on: true });
  expect((await service.readCareConsent("e6-b", "b-new")).consented).toBe(false);
  // 已處理完所有啟用中的階段：之後不會再收到，顯示關閉。
  for (const stage of [0, 1]) await prisma.trialCareLog.create({ data: { storeId: "e6-b", customerId: "b-new", module: "STEAMFOOT", bookingId: "b-new-trial", stage, dueAt: day(-1), status: "SENT", sentAt: day(-1) } });
  expect(await service.readMemberCareConsentView("e6-b", "b-new")).toEqual({ show: true, on: false });
  await prisma.trialCareLog.deleteMany({ where: { storeId: "e6-b", customerId: "b-new", stage: 1 } });
  expect((await service.readMemberCareConsentView("e6-b", "b-new")).on).toBe(true);
  // 已購課：第 2 階段以後不會再送，顯示關閉；第 1 則問候尚未處理時照常送出，維持開啟（與發送端同一規則）。
  await prisma.customer.update({ where: { id: "b-new" }, data: { convertedAt: new Date() } });
  expect((await service.readMemberCareConsentView("e6-b", "b-new")).on).toBe(false);
  await prisma.trialCareLog.deleteMany({ where: { storeId: "e6-b", customerId: "b-new", stage: 0 } });
  expect((await service.readMemberCareConsentView("e6-b", "b-new")).on).toBe(true);
  await prisma.customer.update({ where: { id: "b-new" }, data: { convertedAt: null } });
  // 關閉的階段被記為略過，不算在啟用階段內：第 1 階段關閉、第 2 階段尚未處理時仍為開啟。
  await prisma.trialCareSetting.update({ where: { storeId: "e6-b" }, data: { rules: [{ enabled: false, days: 1, time: "10:00", body: "a" }, { enabled: true, days: 4, time: "10:00", body: "b" }, { enabled: false, days: 10, time: "10:00", body: "c" }] } });
  await prisma.trialCareLog.create({ data: { storeId: "e6-b", customerId: "b-new", module: "STEAMFOOT", bookingId: "b-new-trial", stage: 0, dueAt: day(-1), status: "SKIPPED", reason: "此階段已關閉" } });
  expect((await service.readMemberCareConsentView("e6-b", "b-new")).on).toBe(true);
  features.off.add("line_reminder");
  try { expect(await service.readMemberCareConsentView("e6-b", "b-new")).toEqual({ show: false, on: false }); }
  finally { features.off.clear(); }
  // 只停收 AI 回店關懷（LINE 按鈕）：體驗後關懷仍會送達，開關維持開啟，本人可直接關閉全部。
  await prisma.trialCarePreference.create({ data: { storeId: "e6-b", customerId: "b-new", token: TOKEN(9200), careStoppedKinds: ["inactive"] } });
  expect(await service.readMemberCareConsentView("e6-b", "b-new")).toEqual({ show: true, on: true });
  expect(await service.setMemberCareMessage("e6-b", "b-new", false)).toEqual({ on: false, blocked: false });
  expect(await service.readMemberCareConsentView("e6-b", "b-new")).toEqual({ show: true, on: false });
  // 已同意回店關懷，之後在體驗關懷訊息按停收（只設 stoppedAt）：兩種發送端都不會送，開關顯示關閉，本人可直接重新開啟。
  await prisma.trialCarePreference.update({ where: { storeId_customerId: { storeId: "e6-b", customerId: "b-new" } }, data: { careConsentAt: new Date(), careStoppedKinds: [], stoppedAt: new Date() } });
  expect(await service.readMemberCareConsentView("e6-b", "b-new")).toEqual({ show: true, on: false });
  expect(await service.setMemberCareMessage("e6-b", "b-new", true, new Date(Date.now() + 60_000))).toEqual({ on: true, blocked: false });
});
