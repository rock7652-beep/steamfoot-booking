import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
const { CUSTOMER_REQUEST_NOTICE_PATTERNS, classifyDigitalNotices, mergeNoticePage, moduleNoticePatterns, noticeTotals } = await import("@/server/services/store-notice-center");

// The whitelists each module's reminder center used before P3-1, verbatim, to prove the shared patterns select the same events.
const BEFORE = {
  steamfoot: `("eventType" IN ('OUTSTANDING_PAYMENT','DIGITAL_BUTLER_LEAD_CREATED','HUMAN_SUPPORT_REQUESTED','HUMAN_SUPPORT_FINAL_REMINDER','VIP_INTEREST','INCOMPLETE_SERVICE_REMINDER','DAILY_ACTION_DIGEST','CUSTOMER_REQUEST') OR ("eventType"='TRANSFER_PENDING_CONFIRMATION' AND "eventKey" LIKE 'pending-payment:%'))`,
  course: `"eventType" IN ('VIP_INTEREST','OUTSTANDING_PAYMENT','TRANSFER_PENDING_CONFIRMATION','DIGITAL_BUTLER_LEAD_CREATED','HUMAN_SUPPORT_REQUESTED','HUMAN_SUPPORT_FINAL_REMINDER','INCOMPLETE_SERVICE_REMINDER','DAILY_ACTION_DIGEST','CUSTOMER_REQUEST')`,
  beauty: `(("eventType"='DIGITAL_BUTLER_LEAD_CREATED' AND "eventKey" LIKE 'digital-butler-lead:%') OR ("eventType"='HUMAN_SUPPORT_REQUESTED' AND "eventKey" LIKE 'human-support-requested:%') OR ("eventType"='HUMAN_SUPPORT_FINAL_REMINDER' AND "eventKey" LIKE 'human-support-final-reminder:%') OR ("eventType"='VIP_INTEREST' AND ("eventKey" LIKE 'renewal-interest:%' OR "eventKey" LIKE 'vip-interest:%')) OR ("eventType"='OUTSTANDING_PAYMENT' AND "eventKey" LIKE 'beauty-receivable:%') OR ("eventType"='TRANSFER_PENDING_CONFIRMATION' AND "eventKey" LIKE 'beauty-purchase-pending:%') OR ("eventType"='INCOMPLETE_SERVICE_REMINDER' AND "eventKey" LIKE 'beauty-incomplete:%') OR ("eventType"='DAILY_ACTION_DIGEST' AND "eventKey" LIKE 'beauty-digest:%'))`,
};
const TYPES = ["OUTSTANDING_PAYMENT", "TRANSFER_PENDING_CONFIRMATION", "DIGITAL_BUTLER_LEAD_CREATED", "HUMAN_SUPPORT_REQUESTED", "HUMAN_SUPPORT_FINAL_REMINDER",
  "VIP_INTEREST", "INCOMPLETE_SERVICE_REMINDER", "DAILY_ACTION_DIGEST", "CUSTOMER_REQUEST", "OUTSTANDINGXPAYMENT", "UNRELATED"];
const KEYS = ["pending-payment:1", "course-purchase-pending:1", "beauty-purchase-pending:1", "digital-butler-lead:1", "human-support-requested:1",
  "human-support-final-reminder:1", "renewal-interest:1", "vip-interest:1", "beauty-receivable:service:1", "course-receivable:1", "beauty-incomplete:1",
  "beauty-digest:1", "incomplete-service-reminder:1", "customer-request:1", "ai-booking:1", "x%y", "a_b"];
let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`CREATE TABLE n("eventType" text NOT NULL,"eventKey" text NOT NULL)`);
  for (const t of TYPES) for (const k of KEYS) await db.query(`INSERT INTO n VALUES ($1,$2)`, [t, k]);
}, 30000);
afterAll(async () => { await db.close(); });
const select = async (where: string, params: unknown[] = []) =>
  (await db.query<{ e: string }>(`SELECT "eventType"||'|'||"eventKey" AS e FROM n WHERE ${where} ORDER BY 1`, params)).rows.map((r) => r.e);

it.each(["steamfoot", "course", "beauty"] as const)("%s: the shared patterns select exactly the events the module listed before", async (module) => {
  const shared = `("eventType"||':'||"eventKey") LIKE ANY($1::text[])`;
  // A request notice is always keyed customer-request:<id> (the only writer; every request reader joins on it; production
  // 2026-12-05: 17 of 17). The shared pattern states that key, so other-keyed CUSTOMER_REQUEST rows are no longer listed.
  const before = await select(`${BEFORE[module]} AND NOT ("eventType"='CUSTOMER_REQUEST' AND "eventKey" NOT LIKE 'customer-request:%')`);
  // Steamfoot and course listed customer requests in the same query; they are now read by the shared request reader.
  const now = await select(shared, [[...moduleNoticePatterns(module), ...(module === "beauty" ? [] : CUSTOMER_REQUEST_NOTICE_PATTERNS)]]);
  expect(now).toEqual(before);
  expect(before.length).toBeGreaterThan(5);
  // LIKE wildcards in event names are literal (OUTSTANDINGXPAYMENT is not OUTSTANDING_PAYMENT).
  expect(now.some((e) => e.startsWith("OUTSTANDINGX"))).toBe(false);
});

it("customer requests use one pattern for every module, and Beauty's own events never include them", async () => {
  expect(await select(`("eventType"||':'||"eventKey") LIKE ANY($1::text[])`, [CUSTOMER_REQUEST_NOTICE_PATTERNS])).toEqual(["CUSTOMER_REQUEST|customer-request:1"]);
  expect(moduleNoticePatterns("beauty").some((p) => p.startsWith("CUSTOMER"))).toBe(false);
});

it("classifies events once, with generic labels and no raw references", () => {
  const row = (eventType: string | null, eventKey: string | null, targetId: string | null) => ({ kind: "MOVE", customerName: "", eventType, eventKey, targetId });
  const steam = classifyDigitalNotices("steamfoot", [row("TRANSFER_PENDING_CONFIRMATION", "pending-payment:1", "private-order"),
    row("HUMAN_SUPPORT_REQUESTED", "ai-booking:b1:x", "booking-1"), row("HUMAN_SUPPORT_REQUESTED", "human-support-requested:1", "lead-1"),
    row("CUSTOMER_REQUEST", "customer-request:r1", "r1"), row("INCOMPLETE_SERVICE_REMINDER", "k", "b"), row(null, null, "booking-9")]);
  expect(steam).toEqual([
    { kind: "PAYMENT", customerName: "方案付款", targetId: null },
    { kind: "SUPPORT", customerName: "eventKey:ai-booking:b1:x", targetId: "booking-1" },
    { kind: "SUPPORT", customerName: "真人客服", targetId: null },
    { kind: "REQUEST", customerName: "request:r1", targetId: "r1" },
    { kind: "REMINDER", customerName: "服務未完成", targetId: null },
    // A module's own notice keeps its row as read.
    { kind: "MOVE", customerName: "", targetId: "booking-9" },
  ]);
  // Course: its own wording, and an AI hand-off key is never shown raw outside steamfoot.
  expect(classifyDigitalNotices("course", [row("INCOMPLETE_SERVICE_REMINDER", "k", "s"), row("HUMAN_SUPPORT_REQUESTED", "ai-x", "t")]))
    .toEqual([{ kind: "REMINDER", customerName: "課程出席", targetId: null }, { kind: "SUPPORT", customerName: "真人客服", targetId: null }]);
  expect(classifyDigitalNotices("beauty", [row("DAILY_ACTION_DIGEST", "beauty-digest:1", "store"), row("VIP_INTEREST", "vip-interest:1", "c")]))
    .toEqual([{ kind: "DIGEST", customerName: "門市", targetId: null }, { kind: "VIP", customerName: "續購需求", targetId: null }]);
});

it("merges request history into one newest-first page and adds open requests to the badge", () => {
  const at = (id: string, minute: number) => ({ id, createdAt: new Date(0), publishedAt: new Date(minute * 60_000) });
  const own = [at("a", 9), at("b", 5), at("c", 1)], requests = [at("digital:r", 7), at("digital:q", 3)];
  expect(mergeNoticePage(own, requests, 0).map((r) => r.id)).toEqual(["a", "digital:r", "b", "digital:q", "c"]);
  expect(mergeNoticePage(own, requests, 2).map((r) => r.id)).toEqual(["b", "digital:q", "c"]);
  expect(mergeNoticePage(own, [], 1).map((r) => r.id)).toEqual(["b", "c"]);
  const later = new Date("2026-12-05T00:00:00Z"), earlier = new Date("2026-12-04T00:00:00Z");
  expect(noticeTotals({ count: 2, latest: earlier }, { count: 3, latestAt: later })).toEqual({ count: 5, latestAt: later.toISOString() });
  expect(noticeTotals(undefined, { count: 0, latestAt: null })).toEqual({ count: 0, latestAt: null });
});
