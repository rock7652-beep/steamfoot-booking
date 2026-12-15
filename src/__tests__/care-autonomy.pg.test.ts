// #1729（2026-12-15）AI 自主關懷：有效套票久未回店納入 AI 回店關懷、事件閉環與成果獨立統計。
// 合成資料在真實 PostgreSQL（connection_limit=1）上驗證；LINE 傳送、綁定檢查、真人客服判斷以假物件取代，不連外、不發送任何真實訊息。
// Run: STORE_AI_WORK_PG_TESTS=1 DATABASE_URL=… npx vitest run src/__tests__/care-autonomy.pg.test.ts
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined }));
const line = vi.hoisted(() => ({
  push: vi.fn(async () => ({ success: true, sentMessageIds: ["m1"] })),
  probe: vi.fn(async (): Promise<import("@/lib/line").StoreLineRecipientProbe> => ({ status: "COMPATIBLE" })),
}));
vi.mock("@/lib/line", () => ({ pushMessage: line.push, probeStoreLineRecipient: line.probe }));
vi.mock("@/lib/feature-gate", () => ({ hasStoreFeature: async () => true, getStoreFeaturePresentation: async () => "ENABLED" }));
vi.mock("@/lib/line-delivery-pause", () => ({ isSystemLineDeliveryPaused: () => false, isLineDeliveryEventCurrent: () => true }));
vi.mock("@/server/services/digital-butler-fixed-reply-ownership", () => ({ conversationHeldByPerson: async (_storeId: string, userId: string) => userId === "U-human" }));
const ai = vi.hoisted(() => ({ live: true }));
vi.mock("@/server/services/announcement-insights", () => ({ announcementInsightsEnabled: async () => ai.live }));
vi.mock("@/server/services/store-ai-line", () => ({ storeAiScopeKey: (_storeId: string, lineUserId: string) => `key-${lineUserId}` }));
vi.mock("@/server/services/care-notice-quotes", () => ({ rememberDeliveredNoticeQuotes: async () => 1 }));

const { createOwnPgDatabase } = await import("./helpers/own-pg-database");
const enabled = await createOwnPgDatabase(process.env.CUSTOMER_CARE_PG_URL, "care_autonomy") || process.env.STORE_AI_WORK_PG_TESTS === "1";
const originalDatabaseUrl = process.env.DATABASE_URL;
if (enabled && process.env.DATABASE_URL) {
  const pooled = new URL(process.env.DATABASE_URL);
  pooled.searchParams.set("connection_limit", "1");
  pooled.searchParams.set("pool_timeout", "5");
  process.env.DATABASE_URL = pooled.toString();
}
const { prisma } = await import("@/lib/db");
const service = await import("@/server/services/care-automation");
const { readSteamfootAiCare } = await import("@/server/queries/customer-care-summary");
const { addTaiwanDuration, toLocalDateStr } = await import("@/lib/date-utils");

const today = toLocalDateStr();
const day = (offset: number) => new Date(`${addTaiwanDuration(today, offset, "DAY")}T00:00:00.000Z`);
const key = (offset: number) => `inactive:${addTaiwanDuration(today, offset, "DAY")}`;
/** 台灣時間今天中午（發送時段內）。 */
const noon = new Date(`${today}T04:00:00.000Z`);
const STORE = "auto-a", OTHER = "auto-b", COURSE = "auto-course";
let seq = 0;
const token = () => (++seq).toString(16).padStart(48, "0");

async function customer(storeId: string, id: string, opts: { line?: string | null; visitsAgo?: number[]; active?: boolean; stoppedKinds?: string[] } = {}) {
  await prisma.customer.create({ data: { id, storeId, name: id, phone: `09${String(++seq).padStart(8, "0")}`, lineUserId: opts.line === undefined ? `U-${id}` : opts.line } });
  for (const [i, ago] of (opts.visitsAgo ?? [40, 54, 68]).entries()) await prisma.booking.create({ data: { id: `${id}-v${i}`, customerId: id, storeId, bookingDate: day(-ago), createdAt: day(-ago), slotTime: "14:00", bookingType: "PACKAGE_SESSION", bookingStatus: "COMPLETED" } });
  const plan = await prisma.servicePlan.findFirstOrThrow({ where: { storeId } });
  const wallet = await prisma.customerPlanWallet.create({ data: { customerId: id, storeId, planId: plan.id, purchasedPrice: 5000, totalSessions: 10,
    remainingSessions: opts.active === false ? 0 : 5, startDate: day(-200), status: opts.active === false ? "USED_UP" : "ACTIVE" } });
  if (opts.stoppedKinds) await prisma.trialCarePreference.create({ data: { storeId, customerId: id, token: token(), careStoppedKinds: opts.stoppedKinds, careKindEventAt: { inactive: day(-60).toISOString() } } });
  return wallet;
}
const log = (storeId: string, customerId: string, episodeKey: string, status: string, at: Date, extra: { reason?: string; body?: string } = {}) =>
  prisma.careAutomationLog.create({ data: { storeId, customerId, module: "STEAMFOOT", kind: "inactive", episodeKey, mode: "AUTO", status, reason: extra.reason ?? null, body: extra.body ?? "AI 寫的問候", sentAt: status === "SENT" ? at : null, createdAt: at } });

async function seed() {
  await prisma.$executeRawUnsafe(`TRUNCATE "Store" CASCADE`);
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
  for (const id of [STORE, OTHER, COURSE]) {
    await prisma.store.create({ data: { id, slug: id, name: `${id} 店`, industryModule: id === COURSE ? "COURSE" : "STEAMFOOT", plan: "GROWTH" } });
    await prisma.servicePlan.create({ data: { storeId: id, name: "十堂", category: "PACKAGE", price: 5000, sessionCount: 10 } });
    await prisma.careAutomationSetting.create({ data: { storeId: id, kind: "inactive", mode: "AUTO" } });
  }
  // 1. 有效套票、40 天未到店：符合 AI 回店關懷。
  await customer(STORE, "active-lapsed");
  // 有效套票但只 20 天未到店：不符合。
  await customer(STORE, "active-recent", { visitsAgo: [20, 34] });
  // 有效套票、本人名下 40 天未到店，但 10 天前以同行身分完成到店：實際有到店，不送「好久不見」。
  await customer(STORE, "companion-recent");
  await prisma.booking.create({ data: { id: "group-host", customerId: "active-recent", storeId: STORE, bookingDate: day(-10), slotTime: "14:00", bookingType: "PACKAGE_SESSION", bookingStatus: "COMPLETED", people: 2 } });
  await prisma.bookingParticipantGroup.create({ data: { id: "group-1", bookingId: "group-host", storeId: STORE, originalPeople: 2 } });
  await prisma.bookingParticipant.createMany({ data: [
    { groupId: "group-1", storeId: STORE, position: 1, source: "RESERVATION", customerId: "active-recent", service: "PACKAGE_SESSION", status: "COMPLETED" },
    { groupId: "group-1", storeId: STORE, position: 2, source: "RESERVATION", customerId: "companion-recent", service: "PACKAGE_SESSION", status: "COMPLETED" },
  ] });
  // 已以同行身分連結在別人之後的群組預約（尚未到店）：等同已有預約，不送。
  await customer(STORE, "companion-upcoming");
  await prisma.booking.create({ data: { id: "group-next", customerId: "active-recent", storeId: STORE, bookingDate: day(5), slotTime: "14:00", bookingType: "PACKAGE_SESSION", bookingStatus: "CONFIRMED", people: 2 } });
  await prisma.bookingParticipantGroup.create({ data: { id: "group-2", bookingId: "group-next", storeId: STORE, originalPeople: 2 } });
  await prisma.bookingParticipant.createMany({ data: [
    { groupId: "group-2", storeId: STORE, position: 1, source: "RESERVATION", customerId: "active-recent", service: "PACKAGE_SESSION", status: "PENDING" },
    { groupId: "group-2", storeId: STORE, position: 2, source: "RESERVATION", customerId: "companion-upcoming", service: "PACKAGE_SESSION", status: "PENDING" },
  ] });
  // 2. 已有預約：不送。
  await customer(STORE, "active-booked");
  await prisma.booking.create({ data: { id: "active-booked-next", customerId: "active-booked", storeId: STORE, bookingDate: day(3), slotTime: "15:00", bookingType: "PACKAGE_SESSION", bookingStatus: "CONFIRMED" } });
  // 3. 近 30 天已收到方案提醒（剩餘次數通知 15 天前）：不重複關懷。
  const w = await customer(STORE, "active-plan-reminded");
  await prisma.sessionBalanceNotification.create({ data: { storeId: STORE, customerId: "active-plan-reminded", walletId: w.id, type: "LAST_SESSION", status: "SENT", sentAt: day(-15), createdAt: day(-15) } });
  // 4. 10 天前已送出本次事件：不重送、也不變成店長待辦。
  await customer(STORE, "sent-10d");
  await log(STORE, "sent-10d", key(-40), "SENT", new Date(noon.getTime() - 10 * 86_400_000));
  // 5. 同一事件 40 天前已送出（最後到店 80 天前、之後沒有到店）：超過 30 天也不無條件重送。
  await customer(STORE, "sent-40d", { visitsAgo: [80, 94] });
  await log(STORE, "sent-40d", key(-80), "SENT", new Date(noon.getTime() - 40 * 86_400_000));
  // 6. 上次關懷後又實際到店（35 天前），之後再超過 30 天未到：新事件。
  await customer(STORE, "new-visit", { visitsAgo: [35, 90, 104] });
  await log(STORE, "new-visit", key(-90), "SENT", new Date(noon.getTime() - 50 * 86_400_000));
  // 7. 未綁定 LINE、已停收、真人客服處理中：都不送。
  await customer(STORE, "unbound", { line: null });
  await customer(STORE, "refused", { stoppedKinds: ["inactive"] });
  await customer(STORE, "human", { line: "U-human" });
  // 8. 歷史略過（LINE 綁定未確認）：同一事件不自動重送。
  await customer(STORE, "skipped-before", { active: false, visitsAgo: [40, 47, 54, 61, 68] });
  await log(STORE, "skipped-before", key(-40), "SKIPPED", new Date(noon.getTime() - 2 * 86_400_000), { reason: "本店 LINE 綁定尚未確認或無法傳送", body: "" });
  // 9. 同一位顧客：回覆、預約、回店、需要處理同時成立。
  await customer(STORE, "multi", { visitsAgo: [45, 59] });
  // 10. 合併：舊紀錄的送出算到目前顧客，只算一次。
  await prisma.customer.create({ data: { id: "multi-old", storeId: STORE, name: "multi-old", phone: "0911000099", mergedIntoCustomerId: "multi" } });
  // 其他店同樣狀況：不算進本店。
  await customer(OTHER, "other-multi");
  // 課程模組：同樣資料也不由蒸足 AI 回店關懷處理。
  await customer(COURSE, "course-lapsed");
}

beforeAll(async () => { if (enabled) await seed(); });
beforeEach(() => { vi.stubEnv("VERCEL_ENV", "production"); line.push.mockClear(); });
afterAll(async () => { if (enabled) await prisma.$disconnect(); process.env.DATABASE_URL = originalDatabaseUrl; });

const template = { available: async () => false, write: async () => null };

it.skipIf(!enabled)("AI return care covers lapsed active-package regulars and new events only, with every safety check kept", async () => {
  const episodes = await service.currentCareAutomationEpisodes(STORE, ["inactive"]);
  expect(episodes.get("inactive:active-lapsed")).toMatchObject({ episodeKey: key(-40), context: { activePlan: true } });
  expect(episodes.has("inactive:active-recent")).toBe(false);
  expect(episodes.has("inactive:companion-recent")).toBe(false);
  expect(await service.readCareAutoQueue(STORE, [{ customerId: "companion-recent", lastVisitAt: day(-40), alertAfterDays: 30 }])).toEqual(new Set());
  // 同行到店後的門檻沿用該列：有效套票 30 天；用完或到期的每週熟客可短到 14 天（20 天前同行到店仍符合，事件起點為同行到店日）。
  const own = addTaiwanDuration(today, -40, "DAY"), companion = addTaiwanDuration(today, -20, "DAY");
  const companions = new Map([["c", companion]]);
  expect(service.latestIndividualVisit("c", own, companions, 30, today)).toBeNull();
  expect(service.latestIndividualVisit("c", own, companions, 14, today)).toBe(companion);
  expect(service.latestIndividualVisit("other", own, companions, 14, today)).toBe(own);
  expect(episodes.get("inactive:skipped-before")?.context?.activePlan).toBe(false);
  // 12. 其他產業模組不受影響。
  expect((await service.currentCareAutomationEpisodes(COURSE, ["inactive"])).size).toBe(0);

  const result = await service.runCareAutomation({ clock: () => noon, storeIds: [STORE], writer: template });
  const sentTo = line.push.mock.calls.map((c) => (c as unknown as [string, string])[1]).sort();
  // 1、6：有效套票久未到店、到店後的新事件。2、3、4、5、7、8 都不送。
  expect(sentTo).toEqual(["U-active-lapsed", "U-multi", "U-new-visit"]);
  expect(result).toMatchObject({ sent: 3, failed: 0 });
  const logs = await prisma.careAutomationLog.findMany({ where: { storeId: STORE }, orderBy: { createdAt: "asc" } });
  // 發送前檢查不通過的不寫紀錄；只新增三筆送出，歷史略過、已送出的紀錄維持原狀。
  expect(logs.filter((l) => l.sentAt?.getTime() === noon.getTime()).map((l) => [l.customerId, l.status, l.episodeKey]).sort())
    .toEqual([["active-lapsed", "SENT", key(-40)], ["multi", "SENT", key(-45)], ["new-visit", "SENT", key(-35)]]);
  expect(logs.find((l) => l.customerId === "skipped-before")).toMatchObject({ status: "SKIPPED" });
  expect(await prisma.careAutomationLog.count({ where: { storeId: { in: [OTHER, COURSE] } } })).toBe(0);
});

it.skipIf(!enabled)("names why each protected customer was not sent, without writing a record", async () => {
  const store = await prisma.store.findUniqueOrThrow({ where: { id: STORE } });
  const episodes = await service.currentCareAutomationEpisodes(STORE, ["inactive"]);
  const reason = async (id: string) => (await service.deliverCareAutomation(store, episodes.get(`inactive:${id}`)!, { clock: () => noon, dailyCap: 10, mode: "AUTO", compose: async () => "x" })).reason;
  expect(await reason("active-booked")).toBe("顧客已有預約");
  expect(await reason("companion-upcoming")).toBe("顧客已有預約");
  expect(await reason("active-plan-reminded")).toBe("近 30 天已收到方案提醒");
  expect(await reason("sent-10d")).toBe("這次事件已處理過");
  expect(await reason("sent-40d")).toBe("這次事件已處理過");
  expect(await reason("skipped-before")).toBe("這次事件已處理過");
  expect(await reason("unbound")).toBe("未綁定本店 LINE");
  expect(await reason("refused")).toBe("顧客已停收此類訊息");
  expect(await reason("human")).toBe("真人客服處理中");
  expect(line.push).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("counts reply, booking, visit and manual need independently for one customer, once each, per store", async () => {
  const sentAt = noon;
  const after = (minutes: number) => new Date(sentAt.getTime() + minutes * 60_000);
  // 舊紀錄（合併前）在 14 天內的另一則：仍只算目前顧客一位。
  await log(STORE, "multi-old", "inactive:legacy", "SENT", new Date(noon.getTime() - 3 * 86_400_000));
  await prisma.storeAiTrialLog.create({ data: { storeId: STORE, actorUserId: "line-customer", channel: "LINE", outcome: "ANSWER", diagnostics: { requester: "key-U-multi" }, createdAt: after(30) } });
  await prisma.booking.create({ data: { id: "multi-return", customerId: "multi", storeId: STORE, bookingDate: day(0), createdAt: after(60), slotTime: "18:00", bookingType: "PACKAGE_SESSION", bookingStatus: "COMPLETED" } });
  await prisma.storeCustomerRequest.create({ data: { storeId: STORE, requesterKey: "k".repeat(64), customerId: "multi", category: "OTHER", summary: "想改時間", needKey: "n".repeat(64), createdAt: after(90) } });
  // 其他店同一時間的送出與預約：不算進本店。
  await log(OTHER, "other-multi", key(-40), "SENT", sentAt);
  await prisma.booking.create({ data: { customerId: "other-multi", storeId: OTHER, bookingDate: day(1), createdAt: after(60), slotTime: "18:00", bookingType: "PACKAGE_SESSION", bookingStatus: "CONFIRMED" } });

  const later = new Date(noon.getTime() + 86_400_000);
  const { customers, counts, unsent } = await service.readCareAutoTracking(STORE, later);
  expect(customers.get("multi")).toMatchObject({ status: "needs_you", evidence: { openRequest: true, bookedAfter: true, repliedAfter: true, visitedAfter: true } });
  expect(customers.has("multi-old")).toBe(false);
  expect(customers.get("sent-10d")?.status).toBe("sent");
  // 4. 送出超過 7 天：只是已發送，不是店長待辦。
  // 本輪 AI 無法使用，三則為固定模板備援（不算 AI 撰寫）；10 天前那則為 AI 撰寫。
  expect(counts).toMatchObject({ sent: 4, ai: 1, template: 3, replied: 1, booked: 1, visited: 1, needsYou: 1, skipped: 1, failed: 0, stopped: 0 });
  expect(unsent.get("skipped-before")).toMatchObject({ status: "SKIPPED" });
  expect((await service.readCareAutoTracking(OTHER, later)).counts).toMatchObject({ sent: 1, booked: 1, visited: 0, needsYou: 0 });

  // 11. 顧客經營頁首、首頁與 AI 關懷工作區共用同一來源。
  const page = await readSteamfootAiCare(STORE, [], later);
  expect(page.counts).toEqual(counts);
  expect(page.summary).toEqual({ on: true, days: 14, needsYou: 1, cared: 4, visited: 1 });
  expect(page.offers.multi.status).toBe("needs_you");
  expect(page.offers["skipped-before"]).toMatchObject({ status: "skipped", note: "本店 LINE 綁定尚未確認或無法傳送" });
});

it.skipIf(!enabled)("counts a return visit by when it happened, even if the booking was made before the care message", async () => {
  const later = new Date(noon.getTime() + 86_400_000);
  // 關懷前就排好的群組預約，關懷當天 18:00 以同行身分完成到店：算回店；同一天 09:00（關懷前）的到店不算。
  await prisma.booking.create({ data: { id: "other-early", customerId: "other-multi", storeId: OTHER, bookingDate: day(0), createdAt: day(-5), slotTime: "09:00", bookingType: "PACKAGE_SESSION", bookingStatus: "COMPLETED" } });
  expect((await service.readCareAutoTracking(OTHER, later)).counts.visited).toBe(0);
  await prisma.booking.create({ data: { id: "other-group", customerId: "other-multi", storeId: OTHER, bookingDate: day(0), createdAt: day(-5), slotTime: "18:00", bookingType: "PACKAGE_SESSION", bookingStatus: "COMPLETED", people: 2 } });
  await prisma.bookingParticipantGroup.create({ data: { id: "group-other", bookingId: "other-group", storeId: OTHER, originalPeople: 2 } });
  await prisma.bookingParticipant.create({ data: { groupId: "group-other", storeId: OTHER, position: 1, source: "RESERVATION", customerId: "other-multi", service: "PACKAGE_SESSION", status: "COMPLETED" } });
  expect((await service.readCareAutoTracking(OTHER, later)).counts).toMatchObject({ sent: 1, booked: 1, visited: 1 });
});

it.skipIf(!enabled)("queues only eligible, reachable, unhandled events as 待發送", async () => {
  const overview = (await import("@/server/queries/customer-care")).getCustomerCareOverview;
  const rows = (await overview({ role: "OWNER", storeId: STORE }, STORE)).inactiveCustomers;
  // 已送出的事件（含剛送出的）都不再列為待發送；未綁定、停收、已有預約不列。
  expect([...await service.readCareAutoQueue(STORE, rows)].sort()).toEqual(["active-plan-reminded", "human"]);
});
