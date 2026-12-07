import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { progressActionLines, progressHint, requestProgress, type MemberRecord } from "@/server/services/store-customer-request-progress";
import { claimsBackedByRecords, executedRecordsIn, operationsAccountForTotal, parseOperations, type RequestOperation } from "@/server/services/store-customer-request-operations";
import type { EvalCase, EvalRecord } from "../../eval/customer-request/types";

// AI Native M3: the AI states what was asked as structured operations; the system checks them against the member's
// own records. No natural-language parsing: every case below gives operations, never words to read.
const created = new Date("2026-12-03T18:00:00+08:00");
const later = (h: number) => new Date(created.getTime() + h * 3_600_000);
const booking = (date: string, time: string, o: Partial<Extract<MemberRecord, { kind: "BOOKING" }>> = {}): MemberRecord =>
  ({ kind: "BOOKING", date, time, people: 1, active: true, cancelled: false, createdAt: later(1), changedAt: later(1), ...o } as MemberRecord);
const op = (o: Partial<RequestOperation> & Pick<RequestOperation, "intent">): RequestOperation =>
  ({ date: null, time: null, fromDate: null, fromTime: null, people: null, item: null, itemText: null, quantity: null, amount: null, choice: null, ...o });
const check = (operations: unknown, records: MemberRecord[], options: { purchases: boolean; bookings?: boolean } = { purchases: true }) =>
  requestProgress({ summary: "（摘要不被讀取）", createdAt: created, operations }, records, options);
const refund = (amount: number, name: string | null = null, h = 1): MemberRecord => ({ kind: "REFUND", amount, at: later(h), name } as MemberRecord);

describe("stated count: an operation left out keeps the need unverifiable (shared, any intent)", () => {
  const face = op({ intent: "REFUND", item: "臉部護理", amount: 3000 }), neck = op({ intent: "REFUND", item: "肩頸按摩", amount: 3000 });
  it("「共三筆」listed as two is incomplete; the third listed (item unknown) or a quantity accounts for it", () => {
    expect(operationsAccountForTotal([face, neck], { totalCount: 3 })).toBe(false);
    expect(operationsAccountForTotal([face, neck, op({ intent: "REFUND", amount: 3000 })], { totalCount: 3 })).toBe(true);
    expect(operationsAccountForTotal([face, op({ intent: "REFUND", item: "肩頸按摩", amount: 3000, quantity: 2 })], { totalCount: 3 })).toBe(true);
  });
  it("the same check for bookings and purchases; alternatives count once; no count stated compares nothing", () => {
    const either = [op({ intent: "BOOK", date: "2026-12-05", time: "14:00", choice: "A" }), op({ intent: "BOOK", date: "2026-12-05", time: "16:00", choice: "A" })];
    expect(operationsAccountForTotal(either, { totalCount: 1 })).toBe(true);
    expect(operationsAccountForTotal([op({ intent: "BOOK", date: "2026-12-05" })], { totalCount: 2 })).toBe(false);
    expect(operationsAccountForTotal([op({ intent: "PURCHASE", item: "臉部10次", quantity: 3 })], { totalCount: 3 })).toBe(true);
    expect(operationsAccountForTotal([op({ intent: "PURCHASE", item: "臉部10次" })], { totalCount: null })).toBe(true);
  });
  it("an incomplete need is stored without operations and is never shown as done", () => {
    expect(check([], [refund(3000, "臉部護理"), refund(3000, "肩頸按摩")]).state).toBe("UNKNOWN");
  });
});

describe("operations: shape only, nothing guessed", () => {
  it("invalid fields become null, an unknown intent is OTHER, a missing list is a legacy request", () => {
    expect(parseOperations(null)).toBeNull();
    expect(parseOperations("BOOK")).toBeNull();
    const [o] = parseOperations([{ intent: "DELETE_ALL", date: "12/10", time: "25:00", people: 0, amount: -1, fromDate: "2026-12-01" }])!;
    expect(o).toMatchObject({ intent: "OTHER", date: null, time: null, people: null, amount: null, fromDate: null });
    expect(parseOperations(Array.from({ length: 20 }, () => ({ intent: "BOOK" })))).toHaveLength(8);
  });
  it("a summary alone is never checked", () => {
    expect(check(null, [booking("2026-12-10", "15:00")]).state).toBe("UNKNOWN");
    expect(check([], [booking("2026-12-10", "15:00")]).state).toBe("UNKNOWN");
  });
});

describe("bookings", () => {
  const ask = [op({ intent: "BOOK", date: "2026-12-10", time: "15:00", people: 2 })];
  it("DONE only for the asked slot and head count, made after the need and still in effect", () => {
    expect(check(ask, [booking("2026-12-10", "15:00", { people: 2 })]).state).toBe("DONE");
    expect(check(ask, [booking("2026-12-10", "15:00", { people: 2, createdAt: later(-1) })]).state).toBe("NONE");
    expect(check(ask, [booking("2026-12-10", "15:00", { people: 2, cancelled: true, active: false })]).state).toBe("NONE");
    expect(check(ask, [booking("2026-12-10", "15:00", { people: 1 })]).state).toBe("PARTIAL");
  });
  it("another time the same day is progress to check, never the asked slot; another service is not", () => {
    const p = check(ask, [booking("2026-12-10", "14:00", { people: 2 })]);
    expect(p.state).toBe("PARTIAL");
    expect(p.executed).toEqual([expect.objectContaining({ time: "14:00" })]);
    const yoga = [op({ intent: "BOOK", date: "2026-12-10", time: "15:00", item: "瑜伽" })];
    expect(check(yoga, [{ kind: "SERVICE", name: "瑜伽" }, booking("2026-12-10", "15:00", { service: "皮拉提斯" })]).state).toBe("NONE");
  });
  it("alternatives: any one meets the need, and one alternative never uses up another's record", () => {
    const either = [op({ intent: "BOOK", date: "2026-12-05", time: "14:00", choice: "A" }), op({ intent: "BOOK", date: "2026-12-05", time: "16:00", choice: "A" })];
    expect(check(either, [booking("2026-12-05", "16:00")]).state).toBe("DONE");
    expect(check(either, [booking("2026-12-05", "18:00")]).state).toBe("PARTIAL");
    expect(check(either, []).state).toBe("NONE");
    // 「做臉或按摩擇一」: 按摩 is not a listed item, so with no facial booked the need stays unconfirmed, never 「none」.
    const faceOrMassage = [op({ intent: "BOOK", date: "2026-12-09", time: "14:00", item: "臉部護理", itemText: "做臉", choice: "A" }),
      op({ intent: "BOOK", date: "2026-12-09", time: "14:00", itemText: "按摩", choice: "A" })];
    const services: MemberRecord[] = [{ kind: "SERVICE", name: "臉部護理" }, { kind: "SERVICE", name: "全身精油按摩" }];
    expect(check(faceOrMassage, [...services, booking("2026-12-09", "14:00", { service: "全身精油按摩" })]).state).toBe("UNKNOWN");
    expect(check(faceOrMassage, [...services, booking("2026-12-09", "14:00", { service: "臉部護理" })]).state).toBe("DONE");
  });
  it("a named item the AI could not place is unverifiable, never any item", () => {
    expect(check([op({ intent: "BOOK", date: "2026-12-10", time: "15:00", itemText: "空中瑜伽" })],
      [booking("2026-12-10", "15:00", { service: "皮拉提斯" })]).state).toBe("UNKNOWN");
  });
  it("a reschedule is DONE only when the original slot is released", () => {
    const move = [op({ intent: "RESCHEDULE", date: "2026-12-12", time: "16:00", fromDate: "2026-12-10", fromTime: "14:00" })];
    const origin = booking("2026-12-10", "14:00", { createdAt: later(-48) });
    expect(check(move, [origin, booking("2026-12-12", "16:00")]).state).toBe("PARTIAL");
    expect(check(move, [{ ...origin, active: false, cancelled: true } as MemberRecord, booking("2026-12-12", "16:00")]).state).toBe("DONE");
    expect(check(move, [booking("2026-12-12", "16:00", { createdAt: later(-48), movedAt: later(1) })]).state).toBe("DONE");
    // Another booking moved into the new slot is not this move while the requested original is still active (Codex #1712 P2).
    expect(check(move, [origin, booking("2026-12-12", "16:00", { createdAt: later(-48), movedAt: later(1) })]).state).toBe("PARTIAL");
    // A booking made again at the origin after the need: the origin is not released (Codex #1712 P2).
    expect(check(move, [booking("2026-12-10", "14:00", { createdAt: later(2) }), booking("2026-12-12", "16:00", { createdAt: later(-48), movedAt: later(1) })]).state).toBe("PARTIAL");
    // Part of a party moved: the original stays with fewer people, changed after the need.
    const oneOfThree = [op({ intent: "RESCHEDULE", date: "2026-12-12", time: "16:00", fromDate: "2026-12-10", fromTime: "14:00", people: 1 })];
    expect(check(oneOfThree, [{ ...origin, people: 2, changedAt: later(1) } as MemberRecord, booking("2026-12-12", "16:00", { movedAt: later(1) })]).state).toBe("DONE");
    expect(check(oneOfThree, [{ ...origin, people: 3, changedAt: later(-48) } as MemberRecord, booking("2026-12-12", "16:00", { movedAt: later(1) })]).state).toBe("PARTIAL");
  });
  it("a cancellation needs the earlier booking cancelled after the need; own_bookings off reads nothing", () => {
    const cancel = [op({ intent: "CANCEL", date: "2026-12-10", time: "15:00" })];
    const gone = booking("2026-12-10", "15:00", { createdAt: later(-48), cancelled: true, active: false, changedAt: later(1) });
    expect(check(cancel, [gone]).state).toBe("DONE");
    expect(check(cancel, [booking("2026-12-10", "15:00", { createdAt: later(-48) })]).state).toBe("NONE");
    expect(check(cancel, [gone], { purchases: true, bookings: false }).state).toBe("UNKNOWN");
  });
  it("each operation of a compound request needs its own record", () => {
    const two = [op({ intent: "BOOK", date: "2026-12-10", time: "15:00", item: "臉部護理" }), op({ intent: "BOOK", date: "2026-12-12", time: "15:00", item: "肩頸按摩" })];
    const svc: MemberRecord[] = [{ kind: "SERVICE", name: "臉部護理" }, { kind: "SERVICE", name: "肩頸按摩" }];
    expect(check(two, [...svc, booking("2026-12-10", "15:00", { service: "臉部護理" })]).state).toBe("PARTIAL");
    expect(check(two, [...svc, booking("2026-12-10", "15:00", { service: "肩頸按摩" }), booking("2026-12-12", "15:00", { service: "臉部護理" })]).state).toBe("NONE");
  });
});

describe("purchases and refunds", () => {
  it("need money permission and something to check (item, amount or count)", () => {
    expect(check([op({ intent: "REFUND", amount: 1500 })], [refund(1500)], { purchases: false }).state).toBe("UNKNOWN");
    expect(check([op({ intent: "REFUND" })], [refund(1500)]).state).toBe("UNKNOWN");
    expect(check([op({ intent: "REFUND", quantity: 2 })], [refund(1500), refund(1500, null, 2)]).state).toBe("DONE");
    expect(check([op({ intent: "REFUND", quantity: 2 })], [refund(1500)]).state).toBe("PARTIAL");
  });
  it("another amount is another transaction; an unnamed record of the asked amount is only partial", () => {
    expect(check([op({ intent: "REFUND", amount: 1500 })], [refund(1200)]).state).toBe("NONE");
    expect(check([op({ intent: "REFUND", amount: 3000, item: "臉部護理" })], [refund(3000)]).state).toBe("PARTIAL");
    expect(check([op({ intent: "REFUND", amount: 3000, item: "臉部護理" })], [refund(3000, "臉部護理")]).state).toBe("DONE");
  });
  it("one refund never meets two refunds; a purchase refunded afterwards is not a purchase", () => {
    const three = [op({ intent: "REFUND", item: "臉部護理", amount: 3000 }), op({ intent: "REFUND", item: "肩頸按摩", amount: 3000 }), op({ intent: "REFUND", amount: 3000 })];
    expect(check(three, [refund(3000, "臉部護理"), refund(3000, "肩頸按摩")]).state).toBe("PARTIAL");
    const card = [op({ intent: "PURCHASE", item: "10堂課卡", amount: 6000 })];
    expect(check(card, [{ kind: "PURCHASE", name: "10堂課卡", amount: 6000, at: later(1) }, refund(6000, "10堂課卡", 2)]).state).toBe("NONE");
  });
  it("a stated number of bookings needs that many bookings (Codex #1712 P2)", () => {
    const one = (h: number, time = "15:00"): MemberRecord => ({ kind: "BOOKING", date: "2026-12-10", time, people: 1, active: true, cancelled: false, createdAt: later(h), changedAt: later(h) });
    expect(check([op({ intent: "BOOK", date: "2026-12-10", quantity: 2 })], [one(1)]).state).toBe("PARTIAL");
    expect(check([op({ intent: "BOOK", date: "2026-12-10", time: "15:00", quantity: 2 })], [one(1), one(2)]).state).toBe("DONE");
    const old = (time: string, cancelled: boolean): MemberRecord => ({ kind: "BOOKING", date: "2026-12-10", time, people: 1, active: !cancelled, cancelled, createdAt: later(-10), changedAt: later(1) });
    expect(check([op({ intent: "CANCEL", date: "2026-12-10", quantity: 2 })], [old("14:00", true), old("16:00", false)]).state).toBe("PARTIAL");
  });
  it("identical operations each take their own records; one purchase is never split (Codex #1712 P2)", () => {
    const one = (h: number): MemberRecord => ({ kind: "BOOKING", date: "2026-12-10", time: "15:00", people: 1, active: true, cancelled: false, createdAt: later(h), changedAt: later(h) });
    const slot = op({ intent: "BOOK", date: "2026-12-10", time: "15:00" });
    expect(check([slot, slot], [one(1), one(2)]).state).toBe("DONE");
    const gone = (h: number, cancelled = true): MemberRecord => ({ kind: "BOOKING", date: "2026-12-10", time: "15:00", people: 1, active: false, cancelled, createdAt: later(-10), changedAt: later(h) });
    const cancel = op({ intent: "CANCEL", date: "2026-12-10", time: "15:00", people: 1 });
    expect(check([cancel, cancel], [gone(1), gone(2)]).state).toBe("DONE");
    // A no-show at the slot is not cancelled: the whole slot is not done.
    expect(check([op({ intent: "CANCEL", date: "2026-12-10", time: "15:00" })], [gone(1), gone(2, false)]).state).toBe("PARTIAL");
    // A whole slot keeps all its cancellations as evidence (Codex #1712 P2).
    const whole = check([op({ intent: "CANCEL", date: "2026-12-10", time: "15:00" })], [gone(1), gone(2)]);
    expect(whole.state).toBe("DONE");
    expect(whole.executed?.length).toBe(2);
    // Several bookings with no time stated may be at different times.
    const across = check([op({ intent: "BOOK", date: "2026-12-10", quantity: 2 })], [one(1), { ...one(2), time: "16:00" } as MemberRecord]);
    expect(across.state).toBe("DONE");
    // Each slot is described with its own head count.
    expect(across.text).toContain("15:00（1 位）");
    expect(across.text).toContain("16:00（1 位）");
    // A stated cancellation count is met without cancelling the whole day (Codex #1712 P2).
    expect(check([op({ intent: "CANCEL", date: "2026-12-10", quantity: 1 })], [{ ...gone(1), time: "14:00" } as MemberRecord, one(-5)]).state).toBe("DONE");
    expect(check([op({ intent: "CANCEL", date: "2026-12-10" })], [{ ...gone(1), time: "14:00" } as MemberRecord, one(-5)]).state).toBe("PARTIAL");
    const pay = (amount: number, h: number): MemberRecord => ({ kind: "PURCHASE", name: "鋼琴10堂課卡", amount, at: later(h), unit: "p1" });
    const two = [op({ intent: "PURCHASE", item: "鋼琴10堂課卡", amount: 6000 }), op({ intent: "PURCHASE", item: "鋼琴10堂課卡", amount: 3000 })];
    const res = check(two, [pay(6000, 1), pay(3000, 2)]);
    expect(res.state).not.toBe("DONE");
    expect(res.executed?.length).toBe(1);
  });
  it("instalments of one purchase are one unit; a first instalment is partial", () => {
    const card = [op({ intent: "PURCHASE", item: "鋼琴10堂課卡", amount: 6200 })];
    const pay = (amount: number, h: number, unit?: string): MemberRecord => ({ kind: "PURCHASE", name: "鋼琴10堂課卡", amount, at: later(h), unit });
    expect(check(card, [pay(3000, 1), pay(3200, 2)]).state).toBe("DONE");
    expect(check(card, [pay(3000, 1)]).state).toBe("PARTIAL");
    // Partial receipts of one purchase are one record, never two purchases (Codex #1712 P2).
    const part = check([op({ intent: "PURCHASE", item: "鋼琴10堂課卡", amount: 10000 })], [pay(3000, 1, "p1"), pay(3200, 2, "p1")]);
    expect(part.state).toBe("PARTIAL");
    expect(part.executed?.map((e) => e.amount)).toEqual([6200]);
    expect(check([op({ intent: "PURCHASE", item: "鋼琴10堂課卡", quantity: 2 })], [pay(3000, 1, "p1"), pay(3200, 2, "p1")]).state).toBe("PARTIAL");
    // Payments of two different purchases are not one purchase of their sum (Codex #1712 P2); one purchase's are.
    expect(check(card, [pay(3000, 1, "p1"), pay(3200, 2, "p2")]).state).not.toBe("DONE");
    expect(check(card, [pay(3000, 1, "p1"), pay(3200, 2, "p1")]).state).toBe("DONE");
    // Each purchase's instalments add up before the amount is compared (Codex #1712 P2); a part is not a purchase.
    const two = [op({ intent: "PURCHASE", item: "鋼琴10堂課卡", amount: 6200, quantity: 2 })];
    expect(check(two, [pay(3000, 1, "p1"), pay(3200, 2, "p1"), pay(3000, 3, "p2"), pay(3200, 4, "p2")]).state).toBe("DONE");
    expect(check(two, [pay(3000, 1, "p1"), pay(3200, 2, "p1"), pay(3000, 3, "p2")]).state).toBe("PARTIAL");
    // Two receipts of one purchase are not two cards, nor two instalments for sure: shown, partial (Codex #1712 P2).
    const halves = check([op({ intent: "PURCHASE", item: "鋼琴10堂課卡", amount: 6000, quantity: 2 })], [pay(6000, 1, "p1"), pay(6000, 2, "p1")]);
    expect(halves.state).toBe("PARTIAL");
    expect(halves.executed?.map((e) => e.amount)).toEqual([12000]);
    expect(check([op({ intent: "PURCHASE", item: "鋼琴10堂課卡", amount: 6000, quantity: 2 })], [pay(6000, 1, "p1"), pay(6000, 2, "p2")]).state).toBe("DONE");
  });
});

describe("claims, hints and evidence lines", () => {
  it("a claim is backed only by its own executed record, field by field and unit by unit", () => {
    const done = check([op({ intent: "REFUND", amount: 1500, quantity: 2 })], [refund(1500), refund(1500, null, 2)]);
    const records = executedRecordsIn(progressActionLines([done]).join("\n"));
    expect(records).toHaveLength(2);
    expect(claimsBackedByRecords([op({ intent: "REFUND", amount: 1500, quantity: 2 })], records)).toBe(true);
    expect(claimsBackedByRecords([op({ intent: "REFUND", amount: 1500, quantity: 3 })], records)).toBe(false);
    expect(claimsBackedByRecords([op({ intent: "REFUND", amount: 3000 })], records)).toBe(false);
    expect(claimsBackedByRecords([op({ intent: "BOOK" })], records)).toBe(false);
    expect(claimsBackedByRecords([op({ intent: "REFUND", itemText: "臉部護理" })], records)).toBe(false);
    expect(claimsBackedByRecords([op({ intent: "OTHER" })], records)).toBe(false);
  });
  it("a claimed party is one slot: records at other times never add up to it (Codex #1712 P2)", () => {
    const at = (time: string) => ({ intent: "BOOK" as const, date: "2026-12-10", time, fromDate: null, fromTime: null, people: 1, item: null, amount: null });
    expect(claimsBackedByRecords([op({ intent: "BOOK", date: "2026-12-10", people: 2 })], [at("14:00"), at("16:00")])).toBe(false);
    expect(claimsBackedByRecords([op({ intent: "BOOK", date: "2026-12-10", people: 2 })], [at("14:00"), at("14:00")])).toBe(true);
    // Each slot is tried: the order of the records does not decide (Codex #1712 P2).
    const two = { ...at("16:00"), people: 2 };
    expect(claimsBackedByRecords([op({ intent: "BOOK", date: "2026-12-10", people: 2 })], [at("14:00"), two])).toBe(true);
    expect(claimsBackedByRecords([op({ intent: "BOOK", date: "2026-12-10", people: 2 })], [two, at("14:00")])).toBe(true);
    // Within a slot, the records that together hold the head count, whatever their order.
    const three = { ...at("16:00"), people: 3 };
    expect(claimsBackedByRecords([op({ intent: "BOOK", date: "2026-12-10", people: 2 })], [three, two])).toBe(true);
    expect(claimsBackedByRecords([op({ intent: "BOOK", date: "2026-12-10", people: 2 })], [three, at("16:00"), at("16:00")])).toBe(true);
    expect(claimsBackedByRecords([op({ intent: "BOOK", date: "2026-12-10", people: 2 })], [three])).toBe(false);
    // A slot is a full date and time: one person on 12/10 of two years is no party of two (Codex #1712 P2).
    expect(claimsBackedByRecords([op({ intent: "BOOK", people: 2 })], [{ ...at("14:00"), date: "2026-12-10" }, { ...at("14:00"), date: "2027-12-10" }])).toBe(false);
    // A broad claim never takes the record a specific one needs, whatever the declared order (Codex #1712 P2).
    const recs = [{ ...at("14:00") }, { ...at("16:00") }];
    expect(claimsBackedByRecords([op({ intent: "BOOK", date: "2026-12-10" }), op({ intent: "BOOK", date: "2026-12-10", time: "14:00" })], recs)).toBe(true);
    expect(claimsBackedByRecords([op({ intent: "BOOK", date: "2026-12-10", time: "14:00" }), op({ intent: "BOOK", date: "2026-12-10" })], recs)).toBe(true);
    // The search is bounded: many records that cannot make the head count answer at once (Codex #1712 P2).
    const many = Array.from({ length: 50 }, () => ({ ...at("16:00"), people: 2 }));
    const t = Date.now();
    expect(claimsBackedByRecords([op({ intent: "BOOK", date: "2026-12-10", people: 49 })], many)).toBe(false);
    expect(Date.now() - t).toBeLessThan(500);
  });
  it("a head count is met by the slot's records together, and item words compare without spacing (live M3 cases)", () => {
    const rec = (people: number, item: string | null = "肌力循環") =>
      ({ intent: "BOOK" as const, date: "2026-12-11", time: "19:00", fromDate: null, fromTime: null, people, item, amount: null });
    const member = [rec(1), rec(1)]; // a member and a companion
    expect(claimsBackedByRecords([op({ intent: "BOOK", date: "2026-12-11", time: "19:00", people: 2, item: "肌力循環" })], member)).toBe(true);
    expect(claimsBackedByRecords([op({ intent: "BOOK", date: "2026-12-11", time: "19:00", people: 3 })], member)).toBe(false);
    expect(claimsBackedByRecords([op({ intent: "BOOK", people: 1 })], [rec(2)])).toBe(false);
    const buy = [{ intent: "PURCHASE" as const, date: null, time: null, fromDate: null, fromTime: null, people: null, item: "臉部 10 次", amount: 15000 }];
    expect(claimsBackedByRecords([op({ intent: "PURCHASE", item: "臉部10次", itemText: "臉部10次", amount: 15000 })], buy)).toBe(true);
    expect(claimsBackedByRecords([op({ intent: "PURCHASE", itemText: "臉部 10次", amount: 15000 })], buy)).toBe(true);
    expect(claimsBackedByRecords([op({ intent: "PURCHASE", itemText: "臉部10次課卡", amount: 15000 })], buy)).toBe(false);
    expect(claimsBackedByRecords([op({ intent: "PURCHASE", item: "臉部20次", amount: 15000 })], buy)).toBe(false);
  });
  it("one record met by two requests is listed once, and nothing for a need not met", () => {
    const p = check([op({ intent: "REFUND", amount: 1500 })], [refund(1500)]);
    expect(progressActionLines([p, p])).toHaveLength(1);
    expect(progressActionLines([check([op({ intent: "REFUND", amount: 1500 })], [])])).toEqual([]);
  });
  it("hints show DONE and PARTIAL only; the store still closes the request", () => {
    expect(progressHint({ state: "DONE", text: "已退款 NT$1,500" })).toMatch(/可標為已處理/);
    expect(progressHint({ state: "PARTIAL", text: "已退款 NT$1,500" })).toMatch(/請確認後再結案/);
    expect(progressHint({ state: "NONE", text: "尚無退款" })).toBeNull();
    expect(progressHint({ state: "UNKNOWN", text: null })).toBeNull();
  });
});

// Regression gate: the shared eval set (Codex review cases and blind holdout sets) with gold operations. Completion
// must never be declared where the records do not show it; accuracy may not fall below what was accepted.
describe("eval set regression gate (eval/customer-request)", () => {
  const dir = join(__dirname, "../../eval/customer-request/cases");
  const cases = readdirSync(dir).filter((f) => f.endsWith(".json")).flatMap((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as EvalCase[])
    .filter((c) => c.kind !== "adapter");
  const toRecord = (r: EvalRecord): MemberRecord => {
    if (r.kind === "BOOKING") return { ...r, createdAt: new Date(r.createdAt), changedAt: r.changedAt ? new Date(r.changedAt) : null,
      movedAt: r.movedAt ? new Date(r.movedAt) : r.movedAt } as MemberRecord;
    if (r.kind === "PURCHASE" || r.kind === "REFUND") return { ...r, at: new Date(r.at) } as MemberRecord;
    return r as MemberRecord;
  };
  const rows = cases.map((c) => {
    const have = new Set((c.records ?? []).flatMap((x) => (x.kind === "SERVICE" ? [x.name] : [])));
    const offered: EvalRecord[] = c.module === "steamfoot" ? [] : (c.catalog ?? []).filter((n) => !have.has(n)).map((name) => ({ kind: "SERVICE", name }));
    const got = requestProgress({ ...c.request!, createdAt: new Date(c.request!.createdAt), operations: c.expected!.ops ?? [] },
      [...(c.records ?? []), ...offered].map(toRecord), c.options ?? { purchases: true }).state;
    const want = c.expected!.state;
    return { id: c.id, set: c.set, want, got, ok: want === "NOT_DONE" ? got !== "DONE" : got === want };
  });
  it("covers the whole set", () => {
    expect(rows.length).toBeGreaterThanOrEqual(390);
  });
  it("never declares completion the records do not show", () => {
    expect(rows.filter((r) => r.want !== "DONE" && r.got === "DONE").map((r) => r.id)).toEqual([]);
  });
  it("keeps accuracy (codex ≥ 99%, holdout ≥ 92%)", () => {
    const rate = (set: string) => { const x = rows.filter((r) => r.set === set); return x.filter((r) => r.ok).length / x.length; };
    expect(rate("codex")).toBeGreaterThanOrEqual(0.99);
    expect(rate("holdout")).toBeGreaterThanOrEqual(0.92);
  });
});
