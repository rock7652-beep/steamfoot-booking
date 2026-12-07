import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { progressActionLines, progressHint, requestAmount, requestIntent, requestIntents, requestOtherDates, requestProgress, requestTime,
  type MemberRecord } from "@/server/services/store-customer-request-progress";

// M3 Closed-loop Intelligence: the progress of an open request is read from the member's own records only.
const created = new Date("2026-12-03T18:00:00+08:00");
const later = (h: number) => new Date(created.getTime() + h * 3_600_000);
const booking = (date: string, time: string, o: Partial<Extract<MemberRecord, { kind: "BOOKING" }>> = {}): MemberRecord =>
  ({ kind: "BOOKING", date, time, people: 1, active: true, cancelled: false, createdAt: later(1), changedAt: later(1), ...o });
const all = { purchases: true };

describe("M3 request intent and details", () => {
  it("reads only needs the system can check, never an event or promotion as a booking", () => {
    expect(requestIntent({ summary: "會員資料未處理導致無法預約；想預約 2026-12-04 15:00" })).toBe("BOOK");
    expect(requestIntent({ summary: "想把 12/10 的預約改到 12/12" })).toBe("RESCHEDULE");
    expect(requestIntent({ summary: "取消 12/10 的預約" })).toBe("CANCEL");
    expect(requestIntent({ summary: "顧客表示已轉帳 NT$5,591，請門市確認" })).toBe("PURCHASE");
    expect(requestIntent({ summary: "申請退費" })).toBe("REFUND");
    expect(requestIntent({ category: "EVENT_SIGNUP", summary: "想報名參加 12/13 週年慶派對，預約兩位" })).toBeNull();
    expect(requestIntent({ category: "PROMOTION", summary: "現在購買10堂可加送兩堂嗎" })).toBe("PURCHASE");
    expect(requestIntent({ summary: "課卡延期" })).toBeNull(); // a plan extension: the store-action evidence handles it
    expect(requestIntent({ summary: "詢問六色汗案例" })).toBeNull();
  });
  it("keeps a cancellation a refund request explicitly asks for", () => {
    const ask = { category: "REFUND_OR_COMPLAINT", summary: "請取消12/10 15:00的預約，並退款 NT$3,000", preferredDate: "2026-12-10", createdAt: created };
    expect(requestIntents(ask)).toEqual(["REFUND", "CANCEL"]);
    // A complaint mentioning its cancelled booking asks for the refund only.
    expect(requestIntents({ category: "REFUND_OR_COMPLAINT", summary: "12/10的預約被取消了，請退款" })).toEqual(["REFUND"]);
    // A new booking asked beside the refund (Codex P2) is needed too.
    const book = { category: "REFUND_OR_COMPLAINT", summary: "請退款 NT$3,000，並預約12/10 15:00", preferredDate: "2026-12-10", createdAt: created };
    expect(requestIntents(book)).toEqual(["REFUND", "BOOK"]);
    expect(requestIntents({ category: "REFUND_OR_COMPLAINT", summary: "12/10的預約體驗不好，請退款" })).toEqual(["REFUND"]);
    const paid = { kind: "REFUND", amount: 3000, at: later(2) } as const;
    expect(requestProgress(book, [paid], all).state).not.toBe("DONE");
    expect(requestProgress(book, [paid, booking("2026-12-10", "15:00")], all).state).toBe("DONE");
    const refund = { kind: "REFUND", amount: 3000, at: later(2) } as const;
    expect(requestProgress(ask, [booking("2026-12-10", "15:00"), refund], all).state).not.toBe("DONE");
    expect(requestProgress(ask, [booking("2026-12-10", "15:00", { active: false, cancelled: true, changedAt: later(2) }), refund], all).state).toBe("DONE");
  });
  it("reads one time, one amount and the other dates; several are ambiguous", () => {
    expect(requestTime("想預約 12/4 15:00")).toBe("15:00");
    expect(requestTime("下午3點")).toBe("15:00");
    expect(requestTime("3點半")).toBe("15:30");
    expect(requestTime("14:00 或 16:00")).toBeNull();
    // The whole expression, period and minutes (Codex P2).
    expect(requestTime("想預約12/04 下午3點30分")).toBe("15:30");
    expect(requestTime("下午3:30")).toBe("15:30");
    expect(requestTime("晚上7點")).toBe("19:00");
    expect(requestTime("3點 12/10")).toBe("15:00");
    expect(requestAmount("已轉帳 NT$5,591")).toBe(5591);
    expect(requestAmount("5591 元或 5990 元")).toBeNull();
    expect(requestOtherDates("把 12/10 的預約改到 12/12", "2026-12-12", created)).toEqual(["2026-12-10"]);
    expect(requestOtherDates("改到 2026-12-12", "2026-12-12", created)).toEqual([]);
    // Each yearless date is the next one from the request (Codex P2): a December move into January.
    expect(requestOtherDates("把12/31 14:00的預約改到1/2 16:00", "2027-01-02", created)).toEqual(["2026-12-31"]);
    expect(requestOtherDates("把12/1的預約改到12/5", "2026-12-05", created)).toEqual(["2026-12-01"]); // a little earlier: this year
  });
});

describe("M3 request progress (four states)", () => {
  const book = { summary: "想預約 12/04 15:00", preferredDate: "2026-12-04", createdAt: created };
  it("DONE only for this member's booking made after the need, still in effect", () => {
    expect(requestProgress(book, [booking("2026-12-04", "15:00")], all)).toMatchObject({ state: "DONE", intent: "BOOK", text: "已安排 12/04 15:00 的預約" });
    // Made before the need was stated: not evidence.
    expect(requestProgress(book, [booking("2026-12-04", "15:00", { createdAt: later(-2) })], all).state).toBe("NONE");
    // Cancelled since (undone): not evidence.
    expect(requestProgress(book, [booking("2026-12-04", "15:00", { active: false })], all).state).toBe("NONE");
    // Another date: not evidence.
    expect(requestProgress(book, [booking("2026-12-05", "15:00")], all).state).toBe("NONE");
    expect(requestProgress(book, [], all)).toMatchObject({ state: "NONE", text: "系統尚無 12/04 15:00 的新預約" });
  });
  it("PARTIAL when the time or party size differs", () => {
    expect(requestProgress(book, [booking("2026-12-04", "14:00")], all)).toMatchObject({ state: "PARTIAL", text: "已安排 12/04 14:00 的預約，與需求的 15:00 不同" });
    expect(requestProgress({ ...book, people: 2 }, [booking("2026-12-04", "15:00")], all)).toMatchObject({ state: "PARTIAL", text: "已安排 12/04 15:00 1 位，需求為 2 位" });
    expect(requestProgress({ ...book, people: 2 }, [booking("2026-12-04", "15:00", { people: 2 })], all)).toMatchObject({ state: "DONE", text: "已安排 12/04 15:00 的預約（2 位）" });
  });
  it("UNKNOWN without a date, or for a need it cannot read", () => {
    expect(requestProgress({ ...book, preferredDate: null }, [booking("2026-12-04", "15:00")], all).state).toBe("UNKNOWN");
    expect(requestProgress({ summary: "詢問退費方式與規定", createdAt: created }, [], { purchases: false }).state).toBe("UNKNOWN");
    expect(requestProgress({ summary: "活動報名", createdAt: created }, [], all).state).toBe("UNKNOWN");
  });
  it("a reschedule is DONE only when the original named date no longer has the booking", () => {
    const move = { summary: "把 12/10 的預約改到 12/12", preferredDate: "2026-12-12", createdAt: created };
    const old = booking("2026-12-10", "10:00", { createdAt: later(-48), changedAt: later(-48) });
    // Moved in place: the booking now on 12/12, created earlier, its reschedule recorded after the need.
    expect(requestProgress(move, [booking("2026-12-12", "10:00", { createdAt: later(-48), changedAt: later(2), movedAt: later(2) })], all))
      .toMatchObject({ state: "DONE", text: "已安排 12/12 10:00 的預約，原預約已不在" });
    // Only edited since (a note): no move is shown, so it cannot be checked (Codex P2).
    expect(requestProgress(move, [booking("2026-12-12", "10:00", { createdAt: later(-48), changedAt: later(2) })], all).state).toBe("UNKNOWN");
    expect(requestProgress(move, [booking("2026-12-12", "10:00", { createdAt: later(-48), changedAt: later(2), movedAt: later(-24) })], all).state).toBe("UNKNOWN");
    expect(requestProgress(move, [booking("2026-12-12", "10:00"), old], all)).toMatchObject({ state: "PARTIAL", text: "已安排 12/12 10:00 的預約；原 12/10 10:00 的預約仍有效" });
    // An origin booking made again after the need is still there (Codex P2).
    expect(requestProgress(move, [booking("2026-12-12", "10:00"), booking("2026-12-10", "10:00")], all).state).toBe("PARTIAL");
    expect(requestProgress({ ...move, summary: "改到 12/12" }, [booking("2026-12-12", "10:00")], all))
      .toMatchObject({ state: "PARTIAL", text: "已安排 12/12 10:00 的預約；系統無法確認原預約是否已取消" });
    // Across the new year: the December original is still there (Codex P2).
    const newYear = { summary: "把12/31 14:00的預約改到1/2 16:00", preferredDate: "2027-01-02", createdAt: created };
    const dec = booking("2026-12-31", "14:00", { createdAt: later(-48), changedAt: later(-48) });
    expect(requestProgress(newYear, [booking("2027-01-02", "16:00"), dec], all)).toMatchObject({ state: "PARTIAL", text: "已安排 01/02 16:00 的預約；原 12/31 14:00 的預約仍有效" });
    expect(requestProgress(newYear, [booking("2027-01-02", "16:00"), { ...dec, active: false, cancelled: true } as MemberRecord], all).state).toBe("DONE");
    // Only the original slot named counts (Codex P2): another booking that day (another time or class) is not it.
    const yoga = { summary: "把 12/10 14:00 的瑜伽改到 12/12 16:00", preferredDate: "2026-12-12", createdAt: created };
    const service = (o: Partial<Extract<MemberRecord, { kind: "BOOKING" }>>) => booking("2026-12-10", "18:00", { createdAt: later(-48), changedAt: later(-48), ...o });
    const offered: MemberRecord[] = [{ kind: "SERVICE", name: "瑜伽" }, { kind: "SERVICE", name: "皮拉提斯" }];
    const moved = booking("2026-12-12", "16:00", { service: "瑜伽" });
    expect(requestProgress(yoga, [...offered, moved, service({ service: "皮拉提斯" })], all)).toMatchObject({ state: "DONE" });
    expect(requestProgress(yoga, [...offered, moved, service({ service: "瑜伽" })], all)).toMatchObject({ state: "DONE" }); // 18:00, not 14:00
    expect(requestProgress(yoga, [...offered, moved, service({ service: "瑜伽", time: "14:00" })], all))
      .toMatchObject({ state: "PARTIAL", text: "已安排 12/12 16:00 的預約；原 12/10 14:00 的預約仍有效" });
    // No original time named and two bookings that day: the original cannot be identified.
    expect(requestProgress(move, [booking("2026-12-12", "10:00"), old, { ...old, time: "18:00" } as MemberRecord], all))
      .toMatchObject({ state: "PARTIAL", text: "已安排 12/12 10:00 的預約；系統無法確認原預約是否已取消" });
  });
  it("a cancellation needs the named booking cancelled; restored is not done", () => {
    const cancel = { summary: "取消 12/10 15:00 的預約", preferredDate: "2026-12-10", createdAt: created };
    expect(requestProgress(cancel, [booking("2026-12-10", "15:00", { active: false, cancelled: true, createdAt: later(-48), changedAt: later(1) })], all)).toMatchObject({ state: "DONE" });
    expect(requestProgress(cancel, [booking("2026-12-10", "15:00", { createdAt: later(-48), changedAt: later(3) })], all).state).toBe("NONE");
    expect(requestProgress(cancel, [booking("2026-12-10", "15:00", { active: false, cancelled: true, createdAt: later(-48), changedAt: later(1) }),
      booking("2026-12-10", "15:00", { createdAt: later(-48) })], all).state).toBe("PARTIAL");
    // No booking of this member on that date: nothing to check.
    expect(requestProgress(cancel, [booking("2026-12-11", "15:00", { active: false })], all).state).toBe("UNKNOWN");
    // A no-show is not a cancellation (Codex P1): the entitlement may still be deducted.
    expect(requestProgress(cancel, [booking("2026-12-10", "15:00", { active: false, cancelled: false, createdAt: later(-48), changedAt: later(1) })], all).state).toBe("UNKNOWN");
  });
  it("a request of several operations is done only when each is (Codex P2)", () => {
    expect(requestIntents({ summary: "申請退款 NT$1,500，並購買臉部10次課卡" })).toEqual(["REFUND", "PURCHASE"]);
    expect(requestIntents({ summary: "把 12/10 的預約改到 12/12" })).toEqual(["RESCHEDULE"]); // the booking it mentions is not another
    expect(requestIntents({ summary: "取消 12/10 的預約" })).toEqual(["CANCEL"]);
    const both = { summary: "申請退款 NT$1,500，並購買臉部10次課卡", createdAt: created };
    const refund: MemberRecord = { kind: "REFUND", amount: 1500, at: later(2) };
    const p = requestProgress(both, [refund], all);
    expect(p).toMatchObject({ state: "PARTIAL", text: expect.stringMatching(/已記錄退款 NT\$1,500；購買紀錄系統尚無紀錄，請核對$/) });
    expect(progressActionLines([p])).toEqual([expect.stringMatching(/^- 系統紀錄｜系統已執行｜退款紀錄｜.*已記錄退款 NT\$1,500$/)]);
    expect(requestProgress(both, [], all)).toMatchObject({ state: "NONE" });
    // Each money operation reads its own clauses (Codex P2): the refund's amount is not the purchase's.
    expect(requestProgress(both, [refund, { kind: "PURCHASE", name: "臉部10次", amount: 12000, at: later(3) }], all).state).toBe("DONE");
    const priced = { summary: "請退款 NT$1,500，並購買臉部10次課卡 NT$6,200", createdAt: created };
    const card: MemberRecord = { kind: "PURCHASE", name: "臉部10次課卡", amount: 6200, at: later(3) };
    expect(requestProgress(priced, [refund, card], all).state).toBe("DONE");
    expect(requestProgress(priced, [refund, { ...card, amount: 5000 }], all).state).toBe("PARTIAL");
    expect(requestProgress(priced, [{ kind: "REFUND", amount: 6200, at: later(2) }, card], all).state).toBe("PARTIAL");
    const cancelRefund = { summary: "取消 12/10 15:00 的預約，並申請退費", createdAt: created };
    const cancelled = booking("2026-12-10", "15:00", { active: false, cancelled: true, createdAt: later(-48), changedAt: later(2) });
    expect(requestProgress({ ...cancelRefund, preferredDate: "2026-12-10" }, [cancelled], all)).toMatchObject({ state: "PARTIAL" });
    const done = requestProgress({ ...cancelRefund, preferredDate: "2026-12-10" }, [cancelled, refund], all);
    expect(done.state).toBe("DONE");
    expect(progressActionLines([done])).toEqual([expect.stringMatching(/^- 系統紀錄｜系統已執行｜退款紀錄｜.*已記錄退款 NT\$1,500$/),
      "- 系統紀錄｜系統已執行｜取消預約｜12/10 15:00 已取消 1 筆（1 位）"]);
    // A cancellation and another booking asked (Codex P2): each its own operation and its own date.
    const swap = { summary: "請取消12/10 15:00的預約，另外預約12/12 15:00", preferredDate: "2026-12-10", createdAt: created };
    expect(requestIntents(swap)).toEqual(["CANCEL", "BOOK"]);
    const fresh = booking("2026-12-12", "15:00", { createdAt: later(3) });
    expect(requestProgress(swap, [cancelled, fresh], all).state).toBe("DONE");
    expect(requestProgress(swap, [cancelled], all)).toMatchObject({ state: "PARTIAL", text: expect.stringMatching(/建立預約系統尚無紀錄/) });
    expect(requestProgress(swap, [booking("2026-12-10", "15:00", { createdAt: later(-48), changedAt: later(-48) }), fresh], all).state).toBe("PARTIAL");
    // A cancellation that only mentions its booking stays one operation.
    expect(requestIntents({ summary: "請取消12/10 15:00的預約，預約編號 A12" })).toEqual(["CANCEL"]);
    // A reschedule and another booking asked (Codex P2): the second date is not another origin.
    const moveAndBook = { summary: "請把12/10 14:00的預約改到12/12 16:00，另外預約12/14 16:00", preferredDate: "2026-12-12", createdAt: created };
    expect(requestIntents(moveAndBook)).toEqual(["RESCHEDULE", "BOOK"]);
    const moved = booking("2026-12-12", "16:00", { createdAt: later(-48), changedAt: later(2), movedAt: later(2) });
    expect(requestProgress(moveAndBook, [moved], all).state).toBe("PARTIAL");
    expect(requestProgress(moveAndBook, [moved, booking("2026-12-14", "16:00", { createdAt: later(3) })], all).state).toBe("DONE");
    // A reschedule naming its booking in a clause of its own stays one operation.
    expect(requestIntents({ summary: "請把12/10 14:00的預約，改到12/12 16:00" })).toEqual(["RESCHEDULE"]);
    expect(requestIntents({ summary: "12/10的預約，請幫我改到12/12" })).toEqual(["RESCHEDULE"]);
    // A reschedule and a separate cancellation (Codex P2): the cancelled date is not another origin.
    const moveAndCancel = { summary: "請把12/10 14:00的預約改到12/12 16:00，另外請取消12/14的預約", preferredDate: "2026-12-12", createdAt: created };
    expect(requestIntents(moveAndCancel)).toEqual(["CANCEL", "RESCHEDULE"]);
    const dec14 = (o: Partial<Extract<MemberRecord, { kind: "BOOKING" }>>) => booking("2026-12-14", "18:00", { createdAt: later(-48), changedAt: later(-48), ...o });
    expect(requestProgress(moveAndCancel, [moved, dec14({})], all).state).toBe("PARTIAL");
    expect(requestProgress(moveAndCancel, [moved, dec14({ active: false, cancelled: true, changedAt: later(3) })], all).state).toBe("DONE");
    // Cancelling the move's own origin stays one reschedule.
    expect(requestIntents({ summary: "請改到12/12 16:00，並取消原本12/10的預約" })).toEqual(["RESCHEDULE"]);
    // A booking beside a refund (Codex P2): the refunded service is not another booking.
    const refundBook = { summary: "請退款晨間瑜伽 NT$3,000，並預約12/10 15:00肩頸按摩", preferredDate: "2026-12-10", createdAt: created };
    const yogaBack: MemberRecord = { kind: "REFUND", amount: 3000, at: later(1), name: "晨間瑜伽" };
    const massage = booking("2026-12-10", "15:00", { service: "肩頸按摩", createdAt: later(2) });
    const offered: MemberRecord[] = [{ kind: "SERVICE", name: "晨間瑜伽" }, { kind: "SERVICE", name: "肩頸按摩" }];
    expect(requestProgress(refundBook, [...offered, yogaBack, massage], all).state).toBe("DONE");
    expect(requestProgress(refundBook, [...offered, yogaBack], all).state).toBe("PARTIAL");
    // Words before any operation is named belong to the first one: 「12/10 15:00，請幫我預約」 keeps its date and time.
    const lead = { summary: "12/10 15:00，請幫我預約，並購買臉部10次課卡", preferredDate: "2026-12-10", createdAt: created };
    expect(requestProgress(lead, [booking("2026-12-10", "10:00", { createdAt: later(2) }), { kind: "PURCHASE", name: "臉部10次課卡", amount: 6200, at: later(3) }], all).state).toBe("PARTIAL");
    expect(requestProgress(lead, [booking("2026-12-10", "15:00", { createdAt: later(2) }), { kind: "PURCHASE", name: "臉部10次課卡", amount: 6200, at: later(3) }], all).state).toBe("DONE");
  });
  it("equal refunds asked twice need two refunds; a partial move is booking evidence only (Codex P2)", () => {
    const two = { summary: "請退款兩筆費用，第一筆 NT$1,500，第二筆 NT$1,500", createdAt: created };
    const r = (h: number): MemberRecord => ({ kind: "REFUND", amount: 1500, at: later(h) });
    expect(requestProgress(two, [r(1)], all)).toMatchObject({ state: "PARTIAL", text: "已記錄退款 NT$1,500，需求為 NT$1,500、NT$1,500，請核對其餘退款" });
    expect(requestProgress(two, [r(1), r(2)], all).state).toBe("DONE");
    expect(requestProgress({ ...two, summary: "退款兩筆，各 NT$1,500" }, [r(1)], all).state).toBe("PARTIAL");
    expect(requestProgress({ ...two, summary: "申請退款 NT$1,500" }, [r(1)], all).state).toBe("DONE");
    // A count without amounts (Codex P2): 「兩筆費用」 needs two refunds.
    const count = { ...two, summary: "請退款兩筆費用" };
    expect(requestProgress(count, [r(1)], all)).toMatchObject({ state: "PARTIAL", text: "已記錄退款 NT$1,500，需求為 2 筆，請核對其餘退款" });
    expect(requestProgress(count, [r(1), r(2)], all).state).toBe("DONE");
    // A store item named without a product word (Codex P2): an equally priced other item is not it.
    const face = { summary: "請購買臉部護理 NT$3,000", createdAt: created };
    const catalog: MemberRecord[] = [{ kind: "SERVICE", name: "臉部護理" }, { kind: "SERVICE", name: "肩頸按摩" }];
    const sale = (name: string): MemberRecord => ({ kind: "PURCHASE", name, amount: 3000, at: later(1) });
    expect(requestProgress(face, [...catalog, sale("肩頸按摩")], all).state).toBe("PARTIAL");
    expect(requestProgress(face, [...catalog, sale("臉部護理")], all).state).toBe("DONE");
    expect(requestProgress({ ...face, summary: "請購買臉部護理" }, [...catalog, sale("臉部護理")], all).state).toBe("DONE");
    // A refund of a named product is its own refund (Codex P2): another card at the same price is not it.
    // An abbreviated service beside a product (Codex P2): 「按摩」 is still 肩頸按摩's target.
    const withMassage = { summary: "請退款10堂課卡和按摩，各 NT$3,000", createdAt: created };
    const menu: MemberRecord[] = [{ kind: "SERVICE", name: "肩頸按摩" }];
    const back3k = (name: string): MemberRecord => ({ kind: "REFUND", amount: 3000, at: later(1), name });
    expect(requestProgress(withMassage, [...menu, back3k("瑜伽10堂課卡")], all).state).toBe("PARTIAL");
    expect(requestProgress(withMassage, [...menu, back3k("瑜伽10堂課卡"), back3k("肩頸按摩")], all).state).toBe("DONE");
    const buyMassage = { summary: "請購買10堂課卡和按摩，各 NT$3,000", createdAt: created };
    const sold = (name: string): MemberRecord => ({ kind: "PURCHASE", name, amount: 3000, at: later(1) });
    expect(requestProgress(buyMassage, [...menu, sold("瑜伽10堂課卡")], all).state).toBe("PARTIAL");
    expect(requestProgress(buyMassage, [...menu, sold("瑜伽10堂課卡"), sold("肩頸按摩")], all).state).toBe("DONE");
    // The purchase a refund describes is not another operation (Codex P2).
    const pastBuy = { summary: "請退款已購買的瑜伽10堂課卡 NT$3,000", category: "REFUND_OR_COMPLAINT", createdAt: created };
    expect(requestIntents(pastBuy)).toEqual(["REFUND"]);
    expect(requestProgress(pastBuy, [back3k("瑜伽10堂課卡")], all).state).toBe("DONE");
    expect(requestIntents({ summary: "請退款之前買的瑜伽10堂課卡" })).toEqual(["REFUND"]);
    expect(requestIntents({ summary: "申請退款，並購買臉部10次課卡" })).toEqual(["REFUND", "PURCHASE"]);
    // An exact name and its abbreviation each with its own count (Codex P2): two targets.
    const yogaMenu: MemberRecord[] = [{ kind: "SERVICE", name: "晨間瑜伽" }, { kind: "SERVICE", name: "肩頸按摩" }];
    const mixed = { summary: "請退款一筆晨間瑜伽 NT$3,000，另外一筆瑜伽 NT$4,000，以及一筆肩頸按摩 NT$4,000", createdAt: created };
    const refundOf2 = (name: string, amount: number): MemberRecord => ({ kind: "REFUND", amount, at: later(1), name });
    expect(requestProgress(mixed, [...yogaMenu, refundOf2("晨間瑜伽", 3000), refundOf2("肩頸按摩", 4000)], all).state).toBe("PARTIAL");
    expect(requestProgress(mixed, [...yogaMenu, refundOf2("晨間瑜伽", 3000), refundOf2("晨間瑜伽", 4000), refundOf2("肩頸按摩", 4000)], all).state).toBe("DONE");
    const mixedBuy = { ...mixed, summary: mixed.summary.replace("請退款", "請購買").replace(/一筆/g, "一份") };
    const saleOf = (name: string, amount: number): MemberRecord => ({ kind: "PURCHASE", name, amount, at: later(1) });
    expect(requestProgress(mixedBuy, [...yogaMenu, saleOf("晨間瑜伽", 3000), saleOf("肩頸按摩", 4000)], all).state).toBe("PARTIAL");
    expect(requestProgress(mixedBuy, [...yogaMenu, saleOf("晨間瑜伽", 3000), saleOf("晨間瑜伽", 4000), saleOf("肩頸按摩", 4000)], all).state).toBe("DONE");
    // A recorded name starting with its count is not inside a larger count (Codex P2).
    const twelve = { summary: "請退款12堂課卡 NT$3,000", createdAt: created };
    expect(requestProgress(twelve, [back3k("2堂課卡")], all).state).toBe("PARTIAL");
    expect(requestProgress(twelve, [back3k("12堂課卡")], all).state).toBe("DONE");
    expect(requestProgress({ summary: "請購買12堂課卡 NT$3,000", createdAt: created }, [sold("2堂課卡")], all).state).not.toBe("DONE");
    // A payment card is not the product (Codex P2).
    expect(requestProgress({ summary: "請退款 NT$3,000 到原信用卡", createdAt: created }, [back3k("瑜伽10堂課卡")], all).state).toBe("DONE");
    expect(requestProgress({ summary: "已用信用卡付款 NT$3,000", createdAt: created }, [sold("瑜伽10堂課卡")], all).state).toBe("DONE");
    expect(requestProgress({ summary: "請退款瑜伽10堂課卡 NT$3,000 到原信用卡", createdAt: created }, [back3k("身體10堂課卡")], all).state).toBe("PARTIAL");
    // The whole session count (Codex P2): 「2堂」 is not 「12堂」.
    const twoBack = { summary: "請退款2堂課卡 NT$3,000", createdAt: created };
    expect(requestProgress(twoBack, [{ kind: "REFUND", amount: 3000, at: later(1), name: "瑜伽12堂課卡" }], all).state).toBe("PARTIAL");
    expect(requestProgress(twoBack, [{ kind: "REFUND", amount: 3000, at: later(1), name: "瑜伽2堂課卡" }], all).state).toBe("DONE");
    expect(requestProgress({ summary: "請購買2堂課卡 NT$3,000", createdAt: created }, [{ kind: "PURCHASE", name: "瑜伽12堂課卡", amount: 3000, at: later(1) }], all).state).not.toBe("DONE");
    const back = { summary: "請退費臉部10次課卡 NT$6,200", createdAt: created };
    const refundOf = (name: string | null): MemberRecord => ({ kind: "REFUND", amount: 6200, at: later(1), name });
    expect(requestProgress(back, [refundOf("身體10次課卡")], all)).toMatchObject({ state: "PARTIAL", text: "已記錄退款 「身體10次課卡」NT$6,200，無法確認為需求的項目，請核對" });
    expect(requestProgress(back, [refundOf(null)], all).state).toBe("PARTIAL");
    expect(requestProgress(back, [refundOf("身體10次課卡"), refundOf("臉部10次課卡")], all).state).toBe("DONE");
    expect(requestProgress({ ...back, summary: "請退款 NT$6,200" }, [refundOf(null)], all).state).toBe("DONE");
    // Several items named without product words (Codex P2): each needs its own sale, at the 「各」 price.
    const pair = { summary: "請購買臉部護理和肩頸按摩，各 NT$3,000", createdAt: created };
    expect(requestProgress(pair, [...catalog, sale("臉部護理")], all)).toMatchObject({ state: "PARTIAL", text: expect.stringContaining("需求共 2 項") });
    expect(requestProgress(pair, [...catalog, sale("臉部護理"), sale("臉部護理")], all).state).toBe("PARTIAL");
    expect(requestProgress(pair, [...catalog, sale("臉部護理"), { ...sale("肩頸按摩"), amount: 2000 } as MemberRecord], all).state).toBe("PARTIAL");
    expect(requestProgress(pair, [...catalog, sale("臉部護理"), sale("肩頸按摩")], all).state).toBe("DONE");
    // Each refunded item at its own amount (Codex P2): two refunds of the facial card never cover the body card.
    const twoCards = { summary: "請退款臉部10次課卡 NT$6,200 和身體10次課卡 NT$3,000", createdAt: created };
    const refundAt = (name: string, amount: number): MemberRecord => ({ kind: "REFUND", amount, at: later(1), name });
    expect(requestProgress(twoCards, [refundAt("臉部10次課卡", 6200), refundAt("臉部10次課卡", 3000)], all).state).toBe("PARTIAL");
    expect(requestProgress(twoCards, [refundAt("臉部10次課卡", 3000), refundAt("身體10次課卡", 6200)], all).state).toBe("PARTIAL");
    expect(requestProgress(twoCards, [refundAt("臉部10次課卡", 6200), refundAt("身體10次課卡", 3000)], all).state).toBe("DONE");
    // A move with fewer people (or another time) at the destination, the original still there: evidence is a booking.
    const move = { summary: "把 12/10 14:00 的預約改到 12/12 16:00，兩位", preferredDate: "2026-12-12", people: 2, createdAt: created };
    const old = booking("2026-12-10", "14:00", { people: 2, createdAt: later(-48), changedAt: later(-48) });
    expect(progressActionLines([requestProgress(move, [booking("2026-12-12", "16:00"), old], all)]))
      .toEqual(["- 系統紀錄｜系統已執行｜建立預約｜已安排 12/12 16:00 1 位"]);
    expect(progressActionLines([requestProgress(move, [booking("2026-12-12", "18:00"), old], all)]))
      .toEqual(["- 系統紀錄｜系統已執行｜建立預約｜已安排 12/12 18:00 1 位"]);
  });
  it("bookings at several times are evidence each with its own head count (Codex P2)", () => {
    // No time named: a party is counted within one slot, never across them.
    const anyTime = { summary: "想預約12/04，我和朋友兩位一起", preferredDate: "2026-12-04", people: 2, createdAt: created };
    expect(requestProgress(anyTime, [booking("2026-12-04", "14:00"), booking("2026-12-04", "16:00")], all))
      .toMatchObject({ state: "PARTIAL", text: "已安排 12/04 14:00 1 位、16:00 1 位，需求為 2 位" });
    expect(requestProgress(anyTime, [booking("2026-12-04", "14:00", { people: 2 }), booking("2026-12-04", "16:00")], all).state).toBe("DONE");
    const party = { summary: "想預約 12/04 15:00 兩位", preferredDate: "2026-12-04", people: 2, createdAt: created };
    const p = requestProgress(party, [booking("2026-12-04", "14:00"), booking("2026-12-04", "16:00")], all);
    expect(p.state).toBe("PARTIAL");
    expect(progressActionLines([p])).toEqual(["- 系統紀錄｜系統已執行｜建立預約｜已安排 12/04 14:00 1 位", "- 系統紀錄｜系統已執行｜建立預約｜已安排 12/04 16:00 1 位"]);
  });
  it("several times: the reschedule's destination is the one after 「改到」; otherwise the time is never dropped (Codex P2)", () => {
    const move = { summary: "把 12/10 14:00 的預約改到 12/12 16:00", preferredDate: "2026-12-12", createdAt: created };
    expect(requestProgress(move, [booking("2026-12-12", "10:00")], all).state).toBe("PARTIAL");
    expect(requestProgress(move, [booking("2026-12-12", "16:00")], all)).toMatchObject({ state: "DONE", text: "已安排 12/12 16:00 的預約，原預約已不在" });
    // The executed evidence always names its head count (Codex P2): one person booked never backs two.
    expect(progressActionLines([requestProgress({ summary: "想預約 12/12 16:00 兩位", preferredDate: "2026-12-12", people: 2, createdAt: created },
      [booking("2026-12-12", "16:00")], all)])).toEqual(["- 系統紀錄｜系統已執行｜建立預約｜已安排 12/12 16:00 1 位"]);
    expect(progressActionLines([requestProgress(move, [booking("2026-12-12", "16:00")], all)])).toEqual(["- 系統紀錄｜系統已執行｜預約改期｜已安排 12/12 16:00 1 位", "- 系統紀錄｜系統已執行｜預約改期（原時段）｜原 12/10 14:00 改到 12/12 16:00 1 位"]);
    // A move within the same day: the original slot is that day's other time (Codex P2).
    const sameDay = { summary: "把12/10 14:00的預約改到12/10 16:00", preferredDate: "2026-12-10", createdAt: created };
    const old = booking("2026-12-10", "14:00", { createdAt: later(-48), changedAt: later(-48) });
    expect(requestProgress(sameDay, [booking("2026-12-10", "16:00", { createdAt: later(-48), movedAt: later(2) })], all))
      .toMatchObject({ state: "DONE", text: "已安排 12/10 16:00 的預約，原預約已不在" });
    expect(requestProgress({ ...sameDay, summary: "把12/10 14:00改到16:00" }, [booking("2026-12-10", "16:00")], all)).toMatchObject({ state: "DONE" });
    expect(requestProgress(sameDay, [old, booking("2026-12-10", "16:00")], all))
      .toMatchObject({ state: "PARTIAL", text: "已安排 12/10 16:00 的預約；原 12/10 14:00 的預約仍有效", evidenceIntent: "BOOK" });
    expect(requestProgress(sameDay, [{ ...old, active: false, cancelled: true } as MemberRecord, booking("2026-12-10", "16:00")], all).state).toBe("DONE");
    // The original date unnamed (only the destination, after 「改到」): the original cannot be checked.
    expect(requestProgress({ ...sameDay, summary: "把明天14:00改到12/10 16:00" }, [booking("2026-12-10", "16:00")], all))
      .toMatchObject({ state: "PARTIAL", text: "已安排 12/10 16:00 的預約；系統無法確認原預約是否已取消" });
    const either = { summary: "想預約 12/12 14:00 或 16:00", preferredDate: "2026-12-12", createdAt: created };
    expect(requestProgress(either, [booking("2026-12-12", "10:00")], all).state).toBe("UNKNOWN");
    expect(requestProgress({ ...either, summary: "取消 12/12 14:00 和 16:00 的預約" }, [booking("2026-12-12", "14:00", { active: false, cancelled: true })], all).state).toBe("UNKNOWN");
  });
  it("a customer's own claim is never evidence; a purchase recorded after the need is", () => {
    const paid = { summary: "顧客表示已轉帳 NT$5,591，請門市確認", createdAt: created };
    expect(requestProgress(paid, [], all)).toMatchObject({ state: "NONE", text: "系統尚無購買或收款紀錄" });
    expect(requestProgress(paid, [{ kind: "PURCHASE", name: "10堂", amount: 5591, at: later(20) }], all)).toMatchObject({ state: "DONE", intent: "PURCHASE" });
    expect(requestProgress(paid, [{ kind: "PURCHASE", name: "10堂", amount: 5990, at: later(20) }], all).state).toBe("PARTIAL");
    expect(requestProgress(paid, [{ kind: "PURCHASE", name: "10堂", amount: 5591, at: later(-1) }], all).state).toBe("NONE");
    // Without plan or money visibility: not checked at all.
    expect(requestProgress(paid, [{ kind: "PURCHASE", name: "10堂", amount: 5591, at: later(20) }], { purchases: false }).state).toBe("UNKNOWN");
    // A named product must be the one sold (Codex P2); with neither product nor amount it is only to be checked.
    const card = { summary: "想購買臉部 10 次", createdAt: created };
    expect(requestProgress(card, [{ kind: "PURCHASE", name: "臉部 10 次", amount: 15000, at: later(5) }], all).state).toBe("DONE");
    expect(requestProgress(card, [{ kind: "PURCHASE", name: "肩頸 5 次", amount: 15000, at: later(5) }], all).state).toBe("PARTIAL");
    expect(requestProgress({ summary: "已轉帳 NT$15,000 購買臉部 10 次", createdAt: created }, [{ kind: "PURCHASE", name: "身體 10 次", amount: 15000, at: later(5) }], all).state).toBe("PARTIAL");
    expect(requestProgress({ summary: "買10堂", createdAt: created }, [{ kind: "PURCHASE", name: "蒸足10堂方案", amount: 5990, at: later(5) }], all).state).toBe("DONE");
    // Several products asked under one intent (Codex P2): each needs its own sale.
    const twoCards = { summary: "購買臉部10次課卡和身體10次課卡", createdAt: created };
    const face = { kind: "PURCHASE" as const, name: "臉部10次課卡", amount: 12000, at: later(5) };
    const body = { kind: "PURCHASE" as const, name: "身體10次課卡", amount: 10000, at: later(6) };
    expect(requestProgress(twoCards, [face], all)).toMatchObject({ state: "PARTIAL", text: "已記錄購買 「臉部10次課卡」NT$12,000，需求共 2 項，請核對其餘項目" });
    expect(requestProgress(twoCards, [face, { ...face, at: later(7) }], all).state).toBe("PARTIAL");
    expect(requestProgress(twoCards, [face, body], all)).toMatchObject({ state: "DONE", text: "已記錄購買 「臉部10次課卡」NT$12,000、「身體10次課卡」NT$10,000" });
    expect(requestProgress({ summary: "購買臉部10次課卡 NT$12,000、身體10次課卡 NT$9,000", createdAt: created }, [face, body], all).state).toBe("PARTIAL");
    // Each priced product at its own price (Codex P2): swapped amounts are not done.
    const priced2 = { summary: "請購買臉部10次課卡 NT$6,200 和身體10次課卡 NT$3,000", createdAt: created };
    expect(requestProgress(priced2, [{ ...face, amount: 3000 }, { ...body, amount: 6200 }], all).state).toBe("PARTIAL");
    expect(requestProgress(priced2, [{ ...face, amount: 6200 }, { ...body, amount: 3000 }], all).state).toBe("DONE");
    // Several of one product (Codex P2): one card of two asked is not done; 「10次」 is the product, not a quantity.
    const twoOfOne = { summary: "請購買2張臉部10次課卡", createdAt: created };
    expect(requestProgress(twoOfOne, [face], all)).toMatchObject({ state: "PARTIAL", text: "已記錄購買 「臉部10次課卡」NT$12,000，需求為 2 份，請核對其餘數量" });
    expect(requestProgress(twoOfOne, [face, body], all).state).toBe("PARTIAL");
    expect(requestProgress(twoOfOne, [face, { ...face, at: later(7) }], all).state).toBe("DONE");
    expect(requestProgress({ summary: "購買兩張臉部10次課卡 NT$24,000", createdAt: created }, [face, { ...face, at: later(7) }], all).state).toBe("DONE");
    expect(requestProgress({ summary: "購買兩張臉部10次課卡 NT$24,000", createdAt: created }, [face], all).state).toBe("PARTIAL");
    // A per-unit price (Codex P2): two cheaper sales adding up to it are not done.
    const perCard = { summary: "請購買兩張臉部10次課卡，各 NT$3,000", createdAt: created };
    expect(requestProgress(perCard, [{ ...face, amount: 1500 }, { ...face, amount: 1500, at: later(7) }], all).state).toBe("PARTIAL");
    expect(requestProgress(perCard, [{ ...face, amount: 3000 }, { ...face, amount: 3000, at: later(7) }], all).state).toBe("DONE");
    // Any refund count (Codex P2): 「六筆」 needs six refunds.
    const six = { summary: "請退款六筆各 NT$1,500", createdAt: created };
    const r1500 = (h: number): MemberRecord => ({ kind: "REFUND", amount: 1500, at: later(h) });
    expect(requestProgress(six, [r1500(2)], all).state).toBe("PARTIAL");
    expect(requestProgress(six, [2, 3, 4, 5, 6, 7].map(r1500), all).state).toBe("DONE");
    expect(requestProgress({ summary: "購買2張臉部10次課卡和身體10次課卡", createdAt: created }, [face, body], all).state).toBe("PARTIAL");
    expect(requestProgress({ summary: "購買2張臉部10次課卡和身體10次課卡", createdAt: created }, [face, { ...face, at: later(7) }, body], all).state).toBe("DONE");
    expect(requestProgress({ summary: "購買臉部10次課卡", createdAt: created }, [face], all).state).toBe("DONE");
    // A duration is the product (Codex P2): 「12個月方案」 is one plan, not twelve.
    expect(requestProgress({ summary: "請購買12個月方案 NT$6,200", createdAt: created }, [{ kind: "PURCHASE", name: "12個月方案", amount: 6200, at: later(5) }], all).state).toBe("DONE");
    // Instalments of one purchase are one unit (Codex P2): two receipts of one card never fill two cards.
    const piano = { summary: "請購買2份鋼琴10堂課卡", createdAt: created };
    const receipt = (unit: string, amount: number, h: number) => ({ kind: "PURCHASE" as const, name: "鋼琴10堂課卡", amount, at: later(h), unit });
    expect(requestProgress(piano, [receipt("p1", 6000, 5), receipt("p1", 6000, 6)], all).state).toBe("PARTIAL");
    // One package paid in instalments is paid (Codex P2); a single receipt still matches a supplementary payment.
    const one = { summary: "請購買鋼琴10堂課卡 NT$6,200", createdAt: created };
    expect(requestProgress(one, [receipt("p1", 3000, 5), receipt("p1", 3200, 6)], all).state).toBe("DONE");
    expect(requestProgress(one, [receipt("p1", 3000, 5)], all).state).toBe("PARTIAL");
    expect(requestProgress({ summary: "鋼琴10堂課卡付款 NT$3,200", createdAt: created }, [receipt("p1", 3000, 5), receipt("p1", 3200, 6)], all).state).toBe("DONE");
    expect(requestProgress(piano, [receipt("p1", 6000, 5), receipt("p1", 6000, 6), receipt("p2", 12000, 7)], all).state).toBe("DONE");
    expect(requestProgress({ summary: "請購買2份鋼琴10堂課卡 NT$12,000", createdAt: created }, [receipt("p1", 6000, 5), receipt("p1", 6000, 6), receipt("p2", 12000, 7)], all).state).toBe("DONE");
    expect(requestProgress({ summary: "想購買，請門市聯絡", createdAt: created }, [{ kind: "PURCHASE", name: "10堂", amount: 5990, at: later(5) }], all)).toMatchObject({ state: "PARTIAL", text: "已記錄購買 「10堂」NT$5,990，請核對是否為顧客要買的項目" });
    expect(requestProgress({ summary: "申請退費 NT$3,000", createdAt: created }, [{ kind: "REFUND", amount: 3000, at: later(5) }], all).state).toBe("DONE");
    // Several amounts asked: each needs its own refund (Codex P2).
    const two = { summary: "請退款 NT$1,500 和 NT$3,000 兩筆費用", createdAt: created };
    expect(requestProgress(two, [{ kind: "REFUND", amount: 1500, at: later(5) }], all))
      .toMatchObject({ state: "PARTIAL", text: "已記錄退款 NT$1,500，需求為 NT$1,500、NT$3,000，請核對其餘退款" });
    expect(requestProgress(two, [{ kind: "REFUND", amount: 1500, at: later(5) }, { kind: "REFUND", amount: 1500, at: later(6) }], all).state).toBe("PARTIAL");
    expect(requestProgress(two, [{ kind: "REFUND", amount: 3000, at: later(5) }, { kind: "REFUND", amount: 1500, at: later(6) }], all).state).toBe("DONE");
    expect(requestProgress({ summary: "購買 NT$1,500 或 NT$3,000 的方案", createdAt: created },
      [{ kind: "PURCHASE", name: "十次方案", amount: 1500, at: later(5) }], all).state).toBe("PARTIAL");
  });
  it("the customer's later revision restarts the clock", () => {
    const revised = { ...book, history: [{ at: later(3).toISOString(), kind: "update", summary: "x", preferredDate: null, people: null }] };
    expect(requestProgress(revised, [booking("2026-12-04", "15:00")], all).state).toBe("NONE");
    expect(requestProgress(revised, [booking("2026-12-04", "15:00", { createdAt: later(4) })], all).state).toBe("DONE");
  });
  it("own_bookings off: a booking need is not checked for the AI", () => {
    expect(requestProgress(book, [booking("2026-12-04", "15:00")], { purchases: true, bookings: false }).state).toBe("UNKNOWN");
  });
});

describe("M3 the class or service named", () => {
  it("a booking of another class or service is not the one asked (Codex P2)", () => {
    const yoga = { summary: "想預約 12/04 15:00 瑜伽", preferredDate: "2026-12-04", createdAt: created };
    const offered: MemberRecord[] = [{ kind: "SERVICE", name: "晨間瑜伽" }, { kind: "SERVICE", name: "肌力循環" }];
    expect(requestProgress(yoga, [...offered, booking("2026-12-04", "15:00", { service: "肌力循環" })], all).state).toBe("NONE");
    expect(requestProgress(yoga, [...offered, booking("2026-12-04", "15:00", { service: "晨間瑜伽" })], all).state).toBe("DONE");
    // None named: any class on that date and time is the one asked.
    expect(requestProgress({ ...yoga, summary: "想預約 12/04 15:00" }, [...offered, booking("2026-12-04", "15:00", { service: "肌力循環" })], all).state).toBe("DONE");
  });

  it("a whole name wins over a shared part, and a shared part alone names none (Codex P2)", () => {
    const morning = { summary: "想預約12/10 15:00 晨間瑜伽", preferredDate: "2026-12-10", createdAt: created };
    const yogas: MemberRecord[] = [{ kind: "SERVICE", name: "晨間瑜伽" }, { kind: "SERVICE", name: "高階瑜伽" }];
    expect(requestProgress(morning, [...yogas, booking("2026-12-10", "15:00", { service: "高階瑜伽" })], all).state).toBe("NONE");
    expect(requestProgress(morning, [...yogas, booking("2026-12-10", "15:00", { service: "晨間瑜伽" })], all).state).toBe("DONE");
    // 「瑜伽」 is in both: which class was asked cannot be told, so never DONE.
    const anyYoga = { ...morning, summary: "想預約12/10 15:00 瑜伽" };
    expect(requestProgress(anyYoga, [...yogas, booking("2026-12-10", "15:00", { service: "高階瑜伽" })], all).state).toBe("UNKNOWN");
  });
});

describe("M3 several services in one request", () => {
  it("each named service needs its own booking (Codex P2)", () => {
    const pair = { summary: "請預約12/10 15:00兩位，一位臉部護理、一位肩頸按摩", preferredDate: "2026-12-10", people: 2, createdAt: created };
    const offered: MemberRecord[] = [{ kind: "SERVICE", name: "臉部護理" }, { kind: "SERVICE", name: "肩頸按摩" }];
    const p = requestProgress(pair, [...offered, booking("2026-12-10", "15:00", { people: 2, service: "臉部護理" })], all);
    expect(p).toMatchObject({ state: "PARTIAL", text: "已安排 「臉部護理」 12/10 15:00；需求另有「肩頸按摩」，系統尚無紀錄，請核對" });
    expect(progressActionLines([p])).toEqual(["- 系統紀錄｜系統已執行｜建立預約｜已安排 12/10 15:00「臉部護理」 2 位（未安排「肩頸按摩」）", "- 參考（非執行紀錄）｜本店項目｜服務項目｜「臉部護理」「肩頸按摩」"]);
    // Too few people and a service missing (Codex P2): the early return still marks the missing service.
    const short = requestProgress(pair, [...offered, booking("2026-12-10", "15:00", { service: "臉部護理" })], all);
    expect(progressActionLines([short])).toEqual(["- 系統紀錄｜系統已執行｜建立預約｜已安排 12/10 15:00「臉部護理」 1 位（未安排「肩頸按摩」）", "- 參考（非執行紀錄）｜本店項目｜服務項目｜「臉部護理」「肩頸按摩」"]);
    expect(requestProgress(pair, [...offered, booking("2026-12-10", "15:00", { service: "臉部護理" }), booking("2026-12-10", "15:00", { service: "肩頸按摩" })], all).state).toBe("DONE");
    // Both a short name and a longer one containing it, each named on its own (Codex P2): both are asked.
    const yogas: MemberRecord[] = [{ kind: "SERVICE", name: "瑜伽" }, { kind: "SERVICE", name: "空中瑜伽" }];
    const both = { summary: "請預約12/10 15:00一位瑜伽、一位空中瑜伽", preferredDate: "2026-12-10", people: 2, createdAt: created };
    expect(requestProgress(both, [...yogas, booking("2026-12-10", "15:00", { people: 2, service: "空中瑜伽" })], all).state).toBe("PARTIAL");
    expect(requestProgress(both, [...yogas, booking("2026-12-10", "15:00", { service: "空中瑜伽" }), booking("2026-12-10", "15:00", { service: "瑜伽" })], all).state).toBe("DONE");
    // 「空中瑜伽」 alone is only that one.
    expect(requestProgress({ ...both, summary: "請預約12/10 15:00空中瑜伽", people: 1 }, [...yogas, booking("2026-12-10", "15:00", { service: "空中瑜伽" })], all).state).toBe("DONE");
    // Each date its own service (Codex P2): 12/10 asks the facial only, 12/12 the massage only.
    const days = { summary: "請預約12/10 15:00臉部護理和12/12 15:00肩頸按摩", preferredDate: "2026-12-10", people: 1, createdAt: created };
    const onTenth = booking("2026-12-10", "15:00", { service: "臉部護理" }), onTwelfth = booking("2026-12-12", "15:00", { service: "肩頸按摩" });
    expect(requestProgress(days, [...offered, onTenth, onTwelfth], all).state).toBe("DONE");
    expect(requestProgress(days, [...offered, onTenth, booking("2026-12-12", "15:00", { service: "臉部護理" })], all).state).toBe("PARTIAL");
    expect(requestProgress(days, [...offered, onTenth], all).state).toBe("PARTIAL");
    // Each date its own time without a service named (Codex P2), and a service named once is each date's.
    const times = { summary: "請預約12/10 14:00和12/12 16:00的預約", preferredDate: "2026-12-10", people: 1, createdAt: created };
    // Each date's own party size (Codex P2): one on the 10th, two on the 12th.
    const sizes = { summary: "請預約12/10 14:00一位和12/12 16:00兩位", preferredDate: "2026-12-10", people: 1, createdAt: created };
    expect(requestProgress(sizes, [booking("2026-12-10", "14:00"), booking("2026-12-12", "16:00")], all).state).toBe("PARTIAL");
    expect(requestProgress({ ...sizes, people: 2 }, [booking("2026-12-10", "14:00"), booking("2026-12-12", "16:00", { people: 2 })], all).state).toBe("DONE");
    expect(requestProgress(times, [booking("2026-12-10", "14:00"), booking("2026-12-12", "16:00")], all).state).toBe("DONE");
    expect(requestProgress(times, [booking("2026-12-10", "16:00"), booking("2026-12-12", "14:00")], all).state).not.toBe("DONE");
    const shared = { ...times, summary: "請預約12/10 14:00和12/12 16:00，都做臉部護理" };
    expect(requestProgress(shared, [...offered, booking("2026-12-10", "14:00", { service: "臉部護理" }), booking("2026-12-12", "16:00", { service: "臉部護理" })], all).state).toBe("DONE");
    expect(requestProgress(shared, [...offered, booking("2026-12-10", "14:00", { service: "肩頸按摩" }), booking("2026-12-12", "16:00", { service: "臉部護理" })], all).state).not.toBe("DONE");
    // Cancelling each at its own time.
    const cancels = { ...times, summary: "請取消12/10 14:00和12/12 16:00的預約" };
    const gone = (d: string, t: string) => booking(d, t, { active: false, cancelled: true, changedAt: later(2) });
    expect(requestProgress(cancels, [gone("2026-12-10", "14:00"), gone("2026-12-12", "16:00")], all).state).toBe("DONE");
    // One time for both dates is each date's (「都是15:00」).
    expect(requestProgress({ ...days, summary: "請預約12/10臉部護理和12/12肩頸按摩，都是15:00" }, [...offered, onTenth, onTwelfth], all).state).toBe("DONE");
    // Each service's own head count (Codex P2): one facial and two massages is not two facials and one massage.
    const three = { ...pair, summary: "請預約12/10 15:00三位，兩位臉部護理、一位肩頸按摩", people: 3 };
    const face = (n: number) => booking("2026-12-10", "15:00", { people: n, service: "臉部護理" });
    const massage = (n: number) => booking("2026-12-10", "15:00", { people: n, service: "肩頸按摩" });
    const at0 = (t: string, n: number, service: string) => booking("2026-12-10", t, { people: n, service });
    expect(requestProgress(three, [...offered, face(1), massage(2)], all))
      .toMatchObject({ state: "PARTIAL", text: "已安排 12/10 15:00 「臉部護理」1 位、「肩頸按摩」2 位；「臉部護理」人數未達需求，請核對" });
    expect(requestProgress(three, [...offered, face(2), massage(1)], all).state).toBe("DONE");
    // Per-service counts stated without a total people field (Codex P2): still enforced.
    const noTotal = { ...pair, summary: "請預約12/10 15:00兩位臉部護理和一位肩頸按摩", people: null };
    expect(requestProgress(noTotal, [...offered, face(1), massage(1)], all).state).toBe("PARTIAL");
    expect(requestProgress(noTotal, [...offered, face(2), massage(1)], all).state).toBe("DONE");
    expect(requestProgress({ ...noTotal, summary: "請預約12/10兩位臉部護理和一位肩頸按摩" },
      [...offered, at0("14:00", 1, "臉部護理"), at0("14:00", 1, "肩頸按摩"), at0("16:00", 1, "臉部護理")], all).state).toBe("PARTIAL");
    // Equal groups are not a total and its split (Codex P2): 「兩位大人和兩位小孩」 is four.
    const family = { ...pair, summary: "請預約12/10 15:00兩位大人和兩位小孩", people: null };
    expect(requestProgress(family, [booking("2026-12-10", "15:00", { people: 2 })], all).state).toBe("PARTIAL");
    expect(requestProgress(family, [booking("2026-12-10", "15:00", { people: 4 })], all).state).toBe("DONE");
    expect(requestProgress({ ...three, people: null }, [...offered, face(2), massage(1)], all).state).toBe("DONE");
    // No time asked (Codex P2): one slot must hold the whole allocation; 14:00 and 16:00 are never combined.
    const noTime = { ...three, summary: "請預約12/10三位，兩位臉部護理、一位肩頸按摩" };
    const at = (t: string, n: number, service: string) => booking("2026-12-10", t, { people: n, service });
    expect(requestProgress(noTime, [...offered, at("14:00", 1, "臉部護理"), at("14:00", 2, "肩頸按摩"), at("16:00", 1, "臉部護理")], all))
      .toMatchObject({ state: "PARTIAL" });
    expect(requestProgress(noTime, [...offered, at("14:00", 2, "臉部護理"), at("14:00", 1, "肩頸按摩"), at("16:00", 1, "臉部護理")], all).state).toBe("DONE");
    // A single service done: the store's other services travel as reference (Codex P2), after the executed line.
    const facialAsk = { summary: "請預約12/10 15:00臉部護理", preferredDate: "2026-12-10", createdAt: created };
    const single = requestProgress(facialAsk, [...offered, face(1)], all);
    expect(single.state).toBe("DONE");
    expect(progressActionLines([single])).toEqual(["- 系統紀錄｜系統已執行｜建立預約｜已安排 12/10 15:00「臉部護理」 1 位",
      "- 參考（非執行紀錄）｜本店項目｜服務項目｜「臉部護理」「肩頸按摩」"]);
    // A party over several services with no count for each: not confirmable.
    expect(requestProgress({ ...three, summary: "請預約12/10 15:00三位，臉部護理和肩頸按摩" }, [...offered, face(1), massage(2)], all))
      .toMatchObject({ state: "PARTIAL", text: "已安排 12/10 15:00 「臉部護理」1 位、「肩頸按摩」2 位；各項服務人數無法確認，請核對" });
  });
});

describe("M3 head counts and abbreviated services (Codex P2)", () => {
  it("checks a single service's stated head count without a people field", () => {
    const ask = { summary: "請預約12/10 15:00瑜伽兩位", preferredDate: "2026-12-10", people: null, createdAt: created };
    const offered: MemberRecord[] = [{ kind: "SERVICE", name: "瑜伽" }];
    expect(requestProgress(ask, [...offered, booking("2026-12-10", "15:00", { service: "瑜伽" })], all).state).toBe("PARTIAL");
    expect(requestProgress(ask, [...offered, booking("2026-12-10", "15:00", { service: "瑜伽", people: 2 })], all).state).toBe("DONE");
    // The structured field still wins when present.
    expect(requestProgress({ ...ask, summary: "請預約12/10 15:00瑜伽", people: 2 }, [...offered, booking("2026-12-10", "15:00", { service: "瑜伽" })], all).state).toBe("PARTIAL");
  });
  it("applies a head count said once for all dates to each date", () => {
    const ask = { summary: "請預約12/10和12/12，都是15:00兩位", preferredDate: "2026-12-10", people: null, createdAt: created };
    expect(requestProgress(ask, [booking("2026-12-10", "15:00"), booking("2026-12-12", "15:00", { people: 2 })], all).state).toBe("PARTIAL");
    expect(requestProgress(ask, [booking("2026-12-10", "15:00", { people: 2 }), booking("2026-12-12", "15:00", { people: 2 })], all).state).toBe("DONE");
  });
  it("expands a shared 「各」 head count to every service", () => {
    const ask = { summary: "請預約12/10 15:00臉部護理和肩頸按摩，各兩位", preferredDate: "2026-12-10", people: null, createdAt: created };
    const offered: MemberRecord[] = [{ kind: "SERVICE", name: "臉部護理" }, { kind: "SERVICE", name: "肩頸按摩" }];
    const b = (service: string, people: number) => booking("2026-12-10", "15:00", { service, people });
    expect(requestProgress(ask, [...offered, b("臉部護理", 2), b("肩頸按摩", 2)], all).state).toBe("DONE");
    expect(requestProgress(ask, [...offered, b("臉部護理", 2), b("肩頸按摩", 1)], all).state).toBe("PARTIAL");
  });
  it("reads a trailing total once and an abbreviation's own count", () => {
    const offered: MemberRecord[] = [{ kind: "SERVICE", name: "晨間瑜伽" }, { kind: "SERVICE", name: "肩頸按摩" }];
    const b = (service: string, people: number) => booking("2026-12-10", "15:00", { service, people });
    const total = { summary: "請預約12/10 15:00晨間瑜伽兩位和肩頸按摩一位，共三位", preferredDate: "2026-12-10", people: null, createdAt: created };
    expect(requestProgress(total, [...offered, b("晨間瑜伽", 2), b("肩頸按摩", 1)], all).state).toBe("DONE");
    const short = { ...total, summary: "請預約12/10 15:00兩位瑜伽和一位肩頸按摩" };
    expect(requestProgress(short, [...offered, b("晨間瑜伽", 2), b("肩頸按摩", 1)], all).state).toBe("DONE");
    expect(requestProgress(short, [...offered, b("晨間瑜伽", 1), b("肩頸按摩", 1)], all).state).toBe("PARTIAL");
  });
  it("adds up refunds of one item asked separately", () => {
    const ask = { summary: "請退款一筆晨間瑜伽，另外一筆晨間瑜伽也要退款", createdAt: created };
    const offered: MemberRecord[] = [{ kind: "SERVICE", name: "晨間瑜伽" }];
    const r = { kind: "REFUND", name: "晨間瑜伽", amount: 3000, at: later(2) } as const;
    expect(requestProgress(ask, [...offered, r], all).state).toBe("PARTIAL");
    expect(requestProgress(ask, [...offered, r, { ...r }], all).state).toBe("DONE");
    // Beside another item too (Codex P2): the second yoga refund is still needed.
    const both = { summary: "請退款一筆晨間瑜伽 NT$3,000，另外一筆晨間瑜伽 NT$3,000，以及一筆肩頸按摩 NT$3,000", createdAt: created };
    const more: MemberRecord[] = [...offered, { kind: "SERVICE", name: "肩頸按摩" }], m = { ...r, name: "肩頸按摩" };
    expect(requestProgress(both, [...more, r, m], all).state).not.toBe("DONE");
    expect(requestProgress(both, [...more, r, { ...r }, m], all).state).toBe("DONE");
    // Each clause keeps its own amount (Codex P2): two NT$3,000 yoga refunds are not the NT$4,000 one.
    const priced = { summary: "請退款一筆晨間瑜伽 NT$3,000，另外一筆晨間瑜伽 NT$4,000，以及一筆肩頸按摩 NT$4,000", createdAt: created };
    const m4 = { ...m, amount: 4000 };
    expect(requestProgress(priced, [...more, r, { ...r }, m4], all).state).not.toBe("DONE");
    expect(requestProgress(priced, [...more, r, { ...r, amount: 4000 }, m4], all).state).toBe("DONE");
    // Different amounts, each with its own count (Codex P2): two of NT$1,500 and one of NT$3,000.
    const mixed = { summary: "請退款兩筆各 NT$1,500，以及一筆 NT$3,000", createdAt: created };
    const f15 = { kind: "REFUND", amount: 1500, at: later(2) } as const, f30 = { ...f15, amount: 3000 };
    expect(requestProgress(mixed, [f15, f30], all).state).not.toBe("DONE");
    expect(requestProgress(mixed, [f15, { ...f15 }, f30], all).state).toBe("DONE");
    const postfix = { ...mixed, summary: "請退款 NT$1,500 兩筆，以及 NT$3,000 一筆" };
    expect(requestProgress(postfix, [f15, f30], all).state).not.toBe("DONE");
    expect(requestProgress(postfix, [f15, { ...f15 }, f30], all).state).toBe("DONE");
    // Products named by their session counts (Codex P2): each refund is one product's.
    const cards = { summary: "請退款10堂課卡和20堂課卡，各 NT$3,000", createdAt: created };
    const c10 = { kind: "REFUND", name: "瑜伽10堂課卡", amount: 3000, at: later(2) } as const, c20 = { ...c10, name: "瑜伽20堂課卡" };
    expect(requestProgress(cards, [c10], all).state).not.toBe("DONE");
    expect(requestProgress(cards, [c10, c20], all).state).toBe("DONE");
    // A package by its session count beside a named service (Codex P2): both are needed.
    const mixed2 = { summary: "請退款10堂課卡和肩頸按摩，各 NT$3,000", createdAt: created };
    const massage: MemberRecord = { kind: "SERVICE", name: "肩頸按摩" };
    expect(requestProgress(mixed2, [massage, c10], all).state).not.toBe("DONE");
    expect(requestProgress(mixed2, [massage, c10, { ...c10, name: "肩頸按摩" }], all).state).toBe("DONE");
    const buyMixed = { summary: "請購買10堂課卡和肩頸按摩，各 NT$3,000", createdAt: created };
    const b10 = { kind: "PURCHASE", name: "瑜伽10堂課卡", amount: 3000, at: later(2) } as const;
    expect(requestProgress(buyMixed, [massage, b10], all).state).not.toBe("DONE");
    expect(requestProgress(buyMixed, [massage, b10, { ...b10, name: "肩頸按摩" }], all).state).toBe("DONE");
    // A purchase asked again in another clause (Codex P2): each needs its own sale.
    const buy = { summary: "請購買一份晨間瑜伽，另外一份晨間瑜伽", createdAt: created };
    const p = { kind: "PURCHASE", name: "晨間瑜伽", amount: 3000, at: later(2) } as const;
    expect(requestProgress(buy, [...offered, p], all).state).not.toBe("DONE");
    expect(requestProgress(buy, [...offered, p, { ...p }], all).state).toBe("DONE");
    // Priced again without a count (Codex P2): still another refund at its own amount.
    const bare = { ...priced, summary: "請退款晨間瑜伽 NT$3,000，另外晨間瑜伽 NT$4,000，以及肩頸按摩 NT$4,000" };
    expect(requestProgress(bare, [...more, r, { ...r }, m4], all).state).not.toBe("DONE");
    expect(requestProgress(bare, [...more, r, { ...r, amount: 4000 }, m4], all).state).toBe("DONE");
    // Abbreviated in each clause too (Codex P2): every mention is its own target.
    const short = { ...priced, summary: "請退款一筆瑜伽 NT$3,000，另外一筆瑜伽 NT$4,000，以及一筆肩頸按摩 NT$4,000" };
    expect(requestProgress(short, [...more, r, { ...r }, m4], all).state).not.toBe("DONE");
    expect(requestProgress(short, [...more, r, { ...r, amount: 4000 }, m4], all).state).toBe("DONE");
  });
  it("resolves an abbreviated purchase or refund item", () => {
    const offered: MemberRecord[] = [{ kind: "SERVICE", name: "晨間瑜伽" }, { kind: "SERVICE", name: "肩頸按摩" }];
    for (const kind of ["PURCHASE", "REFUND"] as const) {
      const summary = `請${kind === "PURCHASE" ? "購買" : "退款"}瑜伽 NT$3,000`;
      expect(requestProgress({ summary, createdAt: created }, [...offered, { kind, name: "肩頸按摩", amount: 3000, at: later(2) }], all).state).not.toBe("DONE");
      expect(requestProgress({ summary, createdAt: created }, [...offered, { kind, name: "晨間瑜伽", amount: 3000, at: later(2) }], all).state).toBe("DONE");
    }
    // Beside an exact item too (Codex P2): the yoga one is still needed.
    for (const kind of ["PURCHASE", "REFUND"] as const) {
      const summary = `請${kind === "PURCHASE" ? "購買" : "退款"}瑜伽和肩頸按摩，各 NT$3,000`;
      const massage = { kind, name: "肩頸按摩", amount: 3000, at: later(2) } as const, yoga = { kind, name: "晨間瑜伽", amount: 3000, at: later(2) } as const;
      expect(requestProgress({ summary, createdAt: created }, [...offered, massage], all).state).not.toBe("DONE");
      expect(requestProgress({ summary, createdAt: created }, [...offered, massage, yoga], all).state).toBe("DONE");
    }
  });
  it("resolves an abbreviated service beside an exact one", () => {
    const ask = { summary: "請預約12/10 15:00瑜伽和肩頸按摩", preferredDate: "2026-12-10", createdAt: created };
    const offered: MemberRecord[] = [{ kind: "SERVICE", name: "晨間瑜伽" }, { kind: "SERVICE", name: "肩頸按摩" }];
    expect(requestProgress(ask, [...offered, booking("2026-12-10", "15:00", { service: "肩頸按摩" })], all).state).toBe("PARTIAL");
    expect(requestProgress(ask, [...offered, booking("2026-12-10", "15:00", { service: "肩頸按摩" }), booking("2026-12-10", "15:00", { service: "晨間瑜伽" })], all).state).toBe("DONE");
    // A part of the exact name adds nothing (「按摩」 again is the same massage).
    const again = { ...ask, summary: "請預約12/10 15:00肩頸按摩，按摩久一點" };
    expect(requestProgress(again, [...offered, { kind: "SERVICE", name: "腳底按摩" }, booking("2026-12-10", "15:00", { service: "肩頸按摩" })], all).state).toBe("DONE");
  });
});

describe("M3 cancellation of several services", () => {
  it("names each cancelled service and marks those still booked (Codex P2)", () => {
    const ask = { summary: "請取消12/10 15:00的臉部護理和肩頸按摩預約", preferredDate: "2026-12-10", createdAt: created };
    const offered: MemberRecord[] = [{ kind: "SERVICE", name: "臉部護理" }, { kind: "SERVICE", name: "肩頸按摩" }];
    const gone = booking("2026-12-10", "15:00", { service: "臉部護理", active: false, cancelled: true, createdAt: later(-48), changedAt: later(2) });
    const kept = booking("2026-12-10", "15:00", { service: "肩頸按摩", createdAt: later(-48), changedAt: later(-48) });
    const p = requestProgress(ask, [...offered, gone, kept], all);
    expect(p.state).toBe("PARTIAL");
    expect(progressActionLines([p])).toEqual(["- 系統紀錄｜系統已執行｜取消預約｜12/10 15:00「臉部護理」 已取消 1 筆（1 位）（未取消「肩頸按摩」）", "- 參考（非執行紀錄）｜本店項目｜服務項目｜「臉部護理」「肩頸按摩」"]);
    // Done for the one asked; another service still booked at that slot is marked (Codex P2).
    const facialOnly = { ...ask, summary: "請取消12/10 15:00的臉部護理預約" };
    const done = requestProgress(facialOnly, [...offered, gone, kept], all);
    expect(done.state).toBe("DONE");
    expect(progressActionLines([done])).toEqual(["- 系統紀錄｜系統已執行｜取消預約｜12/10 15:00「臉部護理」 已取消 1 筆（1 位）（未取消「肩頸按摩」）", "- 參考（非執行紀錄）｜本店項目｜服務項目｜「臉部護理」「肩頸按摩」"]);
    // One cancelled and the other marked no-show (Codex P2): not the whole request.
    const noShow = booking("2026-12-10", "15:00", { service: "肩頸按摩", active: false, cancelled: false, createdAt: later(-48), changedAt: later(3) });
    const mixed = requestProgress(ask, [...offered, gone, noShow], all);
    expect(mixed).toMatchObject({ state: "PARTIAL", text: "12/10 15:00 已取消 1 筆，「肩頸按摩」系統尚無取消紀錄，請核對" });
    expect(progressActionLines([mixed])[0]).toBe("- 系統紀錄｜系統已執行｜取消預約｜12/10 15:00「臉部護理」 已取消 1 筆（1 位）（未取消「肩頸按摩」）");
    const both = booking("2026-12-10", "15:00", { service: "肩頸按摩", active: false, cancelled: true, createdAt: later(-48), changedAt: later(3) });
    expect(requestProgress(ask, [...offered, gone, both], all).state).toBe("DONE");
    // The same class for two (Codex P2): one cancelled and one no-show, or fewer cancelled than asked, is not done.
    const yoga: MemberRecord[] = [{ kind: "SERVICE", name: "瑜伽" }];
    const two = { summary: "請取消12/10 15:00兩位瑜伽預約", preferredDate: "2026-12-10", people: 2, createdAt: created };
    const y = (o: Partial<Extract<MemberRecord, { kind: "BOOKING" }>>) => booking("2026-12-10", "15:00", { service: "瑜伽", createdAt: later(-48), ...o });
    expect(requestProgress(two, [...yoga, y({ active: false, cancelled: true, changedAt: later(2) }), y({ active: false, cancelled: false, changedAt: later(3) })], all).state).toBe("PARTIAL");
    expect(requestProgress({ ...two, people: null }, [...yoga, y({ active: false, cancelled: true, changedAt: later(2) }), y({ active: false, cancelled: false, changedAt: later(3) })], all).state).toBe("PARTIAL");
    expect(requestProgress(two, [...yoga, y({ active: false, cancelled: true, changedAt: later(2) })], all)).toMatchObject({ state: "PARTIAL", text: "12/10 15:00 已取消 1 筆，需求為 2 位，請核對" });
    expect(requestProgress(two, [...yoga, y({ active: false, cancelled: true, changedAt: later(2) }), y({ active: false, cancelled: true, changedAt: later(2) })], all).state).toBe("DONE");
    // Each service's own head count (Codex P2): one facial and two massages cancelled is not two facials and one massage.
    const three = { summary: "請取消12/10 15:00三位，兩位臉部護理、一位肩頸按摩預約", preferredDate: "2026-12-10", people: 3, createdAt: created };
    const c = (service: string, people: number) => booking("2026-12-10", "15:00", { service, people, active: false, cancelled: true, createdAt: later(-48), changedAt: later(2) });
    expect(requestProgress(three, [...offered, c("臉部護理", 1), c("肩頸按摩", 2)], all)).toMatchObject({ state: "PARTIAL", text: "12/10 15:00 已取消 2 筆，「臉部護理」取消人數未達需求，請核對" });
    expect(requestProgress(three, [...offered, c("臉部護理", 2), c("肩頸按摩", 1)], all).state).toBe("DONE");
  });
});

describe("M3 several dates in one request", () => {
  it("each date booked or cancelled is its own target (Codex P2)", () => {
    const two = { summary: "請預約12/10和12/12的15:00", preferredDate: "2026-12-10", createdAt: created };
    expect(requestProgress(two, [booking("2026-12-10", "15:00")], all))
      .toMatchObject({ state: "PARTIAL", text: expect.stringMatching(/需求另有 12\/12，系統尚無紀錄，請核對$/) });
    expect(progressActionLines([requestProgress(two, [booking("2026-12-10", "15:00")], all)])).toEqual(["- 系統紀錄｜系統已執行｜建立預約｜已安排 12/10 15:00 1 位"]);
    expect(requestProgress(two, [booking("2026-12-10", "15:00"), booking("2026-12-12", "15:00")], all).state).toBe("DONE");
    expect(requestProgress(two, [], all).state).not.toBe("DONE");
    const cancel = { summary: "取消12/10和12/12的15:00", preferredDate: "2026-12-10", createdAt: created };
    const gone = (d: string) => booking(d, "15:00", { active: false, cancelled: true, createdAt: later(-48), changedAt: later(2) });
    expect(requestProgress(cancel, [gone("2026-12-10"), booking("2026-12-12", "15:00", { createdAt: later(-48), changedAt: later(-48) })], all).state).toBe("PARTIAL");
    expect(requestProgress(cancel, [gone("2026-12-10"), gone("2026-12-12")], all).state).toBe("DONE");
  });
});

describe("M3 hints and evidence lines", () => {
  it("shows DONE and PARTIAL only, and the store still closes it", () => {
    expect(progressHint({ state: "DONE", text: "已安排 12/04 15:00 的預約" })).toBe("系統紀錄：已安排 12/04 15:00 的預約。如確認已滿足需求，可標為已處理。");
    expect(progressHint({ state: "PARTIAL", text: "已安排 12/04 15:00 1 位，需求為 2 位" })).toBe("部分完成：已安排 12/04 15:00 1 位，需求為 2 位。其餘請確認後再結案。");
    expect(progressHint({ state: "NONE", text: "系統尚無退款紀錄" })).toBeNull();
    expect(progressActionLines([{ state: "DONE", text: "已安排 12/04 15:00 的預約", intent: "BOOK" }, { state: "NONE", text: "x", intent: "BOOK" }]))
      .toEqual(["- 系統紀錄｜系統已執行｜建立預約｜已安排 12/04 15:00 的預約"]);
    // Only the executed part of a partial result (Codex P2): the unmet 15:00 is never evidence.
    const partial = requestProgress({ summary: "想預約 12/04 15:00", preferredDate: "2026-12-04", createdAt: created }, [booking("2026-12-04", "14:00")], all);
    expect(progressActionLines([partial])).toEqual(["- 系統紀錄｜系統已執行｜建立預約｜已安排 12/04 14:00 1 位"]);
    // Half a reschedule is a new booking, not a move (Codex P2).
    const half = requestProgress({ summary: "把 12/10 的預約改到 12/12", preferredDate: "2026-12-12", createdAt: created },
      [booking("2026-12-12", "16:00"), booking("2026-12-10", "10:00", { createdAt: later(-48), changedAt: later(-48) })], all);
    expect(progressActionLines([half])).toEqual(["- 系統紀錄｜系統已執行｜建立預約｜已安排 12/12 16:00 1 位"]);
  });
});

describe("Purchases and refunds: an overlapping shorter name is not the item (Codex P2)", () => {
  const at = new Date("2026-12-01T02:00:00Z"), after = new Date("2026-12-01T03:00:00Z");
  const catalog = [{ kind: "SERVICE" as const, name: "瑜伽" }, { kind: "SERVICE" as const, name: "空中瑜伽" }];
  it("a 「瑜伽」 sale or refund never completes 「空中瑜伽」", () => {
    const buyYoga = requestProgress({ summary: "請購買空中瑜伽 NT$3,000", createdAt: at },
      [...catalog, { kind: "PURCHASE", name: "瑜伽", amount: 3000, at: after }], { purchases: true });
    expect(buyYoga.state).not.toBe("DONE");
    const buyAerial = requestProgress({ summary: "請購買空中瑜伽 NT$3,000", createdAt: at },
      [...catalog, { kind: "PURCHASE", name: "空中瑜伽", amount: 3000, at: after }], { purchases: true });
    expect(buyAerial.state).toBe("DONE");
    const refundYoga = requestProgress({ summary: "請退款空中瑜伽 NT$3,000", createdAt: at },
      [...catalog, { kind: "REFUND", name: "瑜伽", amount: 3000, at: after }], { purchases: true });
    expect(refundYoga.state).toBe("PARTIAL");
    const refundAerial = requestProgress({ summary: "請退款空中瑜伽 NT$3,000", createdAt: at },
      [...catalog, { kind: "REFUND", name: "空中瑜伽", amount: 3000, at: after }], { purchases: true });
    expect(refundAerial.state).toBe("DONE");
  });
  it("a 「瑜伽10堂課卡」 sale or refund never completes 「空中瑜伽10堂課卡」, by name or by count", () => {
    for (const summary of ["請購買空中瑜伽10堂課卡 NT$3,000", "請購買空中瑜伽10堂 NT$3,000"]) {
      expect(requestProgress({ summary, createdAt: at }, [{ kind: "PURCHASE", name: "瑜伽10堂課卡", amount: 3000, at: after }], { purchases: true }).state).not.toBe("DONE");
      expect(requestProgress({ summary, createdAt: at }, [{ kind: "PURCHASE", name: "空中瑜伽10堂課卡", amount: 3000, at: after }], { purchases: true }).state).toBe("DONE");
    }
    expect(requestProgress({ summary: "請退款空中瑜伽10堂課卡 NT$3,000", createdAt: at },
      [{ kind: "REFUND", name: "瑜伽10堂課卡", amount: 3000, at: after }], { purchases: true }).state).not.toBe("DONE");
    expect(requestProgress({ summary: "請退款空中瑜伽10堂課卡 NT$3,000", createdAt: at },
      [{ kind: "REFUND", name: "空中瑜伽10堂課卡", amount: 3000, at: after }], { purchases: true }).state).toBe("DONE");
    // A qualifier after the count is the product's too (Codex P2): 「早鳥方案」 is not 「一般方案」.
    for (const kind of ["PURCHASE", "REFUND"] as const) {
      const verb = kind === "PURCHASE" ? "購買" : "退款";
      expect(requestProgress({ summary: `請${verb}瑜伽10堂早鳥方案 NT$3,000`, createdAt: at },
        [{ kind, name: "瑜伽10堂一般方案", amount: 3000, at: after }], { purchases: true }).state).not.toBe("DONE");
      expect(requestProgress({ summary: `請${verb}瑜伽10堂早鳥方案 NT$3,000`, createdAt: at },
        [{ kind, name: "瑜伽10堂早鳥方案", amount: 3000, at: after }], { purchases: true }).state).toBe("DONE");
      expect(requestProgress({ summary: `請${verb}瑜伽10堂早鳥方案 NT$3,000`, createdAt: at },
        [{ kind, name: "瑜伽10堂", amount: 3000, at: after }], { purchases: true }).state).not.toBe("DONE");
      expect(requestProgress({ summary: `請${verb}瑜伽10堂方案 NT$3,000`, createdAt: at },
        [{ kind, name: "瑜伽10堂早鳥方案", amount: 3000, at: after }], { purchases: true }).state).toBe("DONE");
    }
    // A name longer than the qualifier window and one after a pronoun still match.
    expect(requestProgress({ summary: "請購買深層保濕臉部10次 NT$6,200", createdAt: at },
      [{ kind: "PURCHASE", name: "深層保濕臉部10次卡", amount: 6200, at: after }], { purchases: true }).state).toBe("DONE");
    expect(requestProgress({ summary: "幫我臉部10次 NT$6,200 購買", createdAt: at },
      [{ kind: "PURCHASE", name: "臉部10次卡", amount: 6200, at: after }], { purchases: true }).state).toBe("DONE");
  });
});

describe("Head counts per service: a shorter name inside a longer one is not its own mention (Codex P2)", () => {
  it("「一位空中瑜伽、兩位瑜伽」 is fulfilled by one aerial and two yoga", () => {
    const at = new Date("2026-12-01T02:00:00Z"), after = new Date("2026-12-01T03:00:00Z");
    const slot = (service: string, people: number) => ({ kind: "BOOKING" as const, date: "2026-12-10", time: "15:00", people, service, active: true, cancelled: false, createdAt: after, changedAt: null });
    const request = { summary: "請預約12/10 15:00三位，一位空中瑜伽、兩位瑜伽", preferredDate: "2026-12-10", people: 3, createdAt: at };
    const catalog = [{ kind: "SERVICE" as const, name: "瑜伽" }, { kind: "SERVICE" as const, name: "空中瑜伽" }];
    expect(requestProgress(request, [...catalog, slot("空中瑜伽", 1), slot("瑜伽", 2)], { purchases: true }).state).toBe("DONE");
    expect(requestProgress(request, [...catalog, slot("空中瑜伽", 2), slot("瑜伽", 1)], { purchases: true }).state).toBe("PARTIAL");
  });
});

describe("Refunds: each named target's own count in 筆 (Codex P2)", () => {
  it("「兩筆臉部10次課卡和一筆身體10次課卡」 needs two facial refunds", () => {
    const at = new Date("2026-12-01T02:00:00Z"), after = new Date("2026-12-01T03:00:00Z");
    const request = { summary: "請退款兩筆臉部10次課卡和一筆身體10次課卡", createdAt: at };
    const refund = (name: string) => ({ kind: "REFUND" as const, name, amount: 3000, at: after });
    expect(requestProgress(request, [refund("臉部10次課卡"), refund("身體10次課卡")], { purchases: true }).state).toBe("PARTIAL");
    expect(requestProgress(request, [refund("臉部10次課卡"), refund("臉部10次課卡"), refund("身體10次課卡")], { purchases: true }).state).toBe("DONE");
  });
});

describe("Overlapping item names: each one's own quantity (Codex P2)", () => {
  it("「一份空中瑜伽…和兩份瑜伽…」 needs two 瑜伽", () => {
    const at = new Date("2026-12-01T02:00:00Z"), after = new Date("2026-12-01T03:00:00Z");
    const catalog = [{ kind: "SERVICE" as const, name: "瑜伽" }, { kind: "SERVICE" as const, name: "空中瑜伽" }];
    const buy = (name: string) => ({ kind: "PURCHASE" as const, name, amount: 3000, at: after });
    const request = { summary: "請購買一份空中瑜伽 NT$3,000 和兩份瑜伽 NT$3,000", createdAt: at };
    expect(requestProgress(request, [...catalog, buy("空中瑜伽"), buy("瑜伽")], { purchases: true }).state).not.toBe("DONE");
    expect(requestProgress(request, [...catalog, buy("空中瑜伽"), buy("瑜伽"), buy("瑜伽")], { purchases: true }).state).toBe("DONE");
    const back = (name: string) => ({ kind: "REFUND" as const, name, amount: 3000, at: after });
    const refund = { summary: "請退款一筆空中瑜伽 NT$3,000 和兩筆瑜伽 NT$3,000", createdAt: at };
    expect(requestProgress(refund, [...catalog, back("空中瑜伽"), back("瑜伽")], { purchases: true }).state).not.toBe("DONE");
    expect(requestProgress(refund, [...catalog, back("空中瑜伽"), back("瑜伽"), back("瑜伽")], { purchases: true }).state).toBe("DONE");
  });
});
