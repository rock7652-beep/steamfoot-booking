import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
import { defaultAiButlerSettings } from "@/lib/ai-butler-settings";
import { parseStoreDialogue, storeDialogueDomain, STORE_ACTIONS_SOURCE_ID } from "@/server/services/store-ai-dialogue";
import { progressActionLines, requestProgress, type MemberRecord } from "@/server/services/store-customer-request-progress";

// Action-level Evidence Validation (docs/ai-core-framework.md §8): every operation the reply claims as done needs
// an executed result of the same kind for the same target. Another operation's success never backs it.
const base = [{ id: "store", title: "門市資訊", url: "", text: "門市名稱：暖暖蒸足" }];
const tool = (name: string, result: Record<string, unknown>, id = "tool-booking-change") =>
  ({ id, title: name, url: "", text: JSON.stringify(result) });
const reply = (text: string, sourceIds = ["tool-booking-change"]) =>
  ({ action: "answer", answer: text, sourceIds, simulatedAction: "none" });
const parse = (text: string, sources: { id: string; title: string; url: string; text: string }[]) =>
  parseStoreDialogue(reply(text), [...base, ...sources], "", true);

const cancelled = tool("report_cannot_attend", { executed: true, bookingId: "b1", date: "2026-12-05", time: "14:00", action: "CANCEL", outcome: "取消預約，不扣堂" });

describe("Action-level Evidence Validation", () => {
  it("a cancellation never backs another kind of claim (the B4 real-model case: 「已幫您延期完成」)", () => {
    expect(() => parse("門市已幫您延期完成，也已為您處理完成。", [cancelled])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已為您預約 12/8 10:00。", [cancelled])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您取消 12/5 14:00 的預約，不扣堂。", [cancelled])).not.toBeNull();
    expect(parse("已為您處理完成。", [cancelled])).not.toBeNull();
  });

  it("the claim's target must be the executed one: another date or time is rejected", () => {
    expect(() => parse("已為您取消 12/6 14:00 的預約。", [cancelled])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已為您取消 12/5 16:00 的預約。", [cancelled])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您取消 12月5日 下午2點 的預約。", [cancelled])).not.toBeNull();
    expect(parse("您 12/9 的預約不變；已為您取消 12/5 14:00 的預約。", [cancelled])).not.toBeNull();
    // Explicit minutes in Chinese times (Codex P2).
    const half = tool("report_cannot_attend", { executed: true, date: "2026-12-05", time: "14:30", action: "CANCEL" });
    expect(parse("已為您取消 12/5 下午2點30分 的預約。", [half])).not.toBeNull();
    expect(parse("已為您取消 12/5 下午2點半 的預約。", [half])).not.toBeNull();
    expect(() => parse("已為您取消 12/5 下午2點 的預約。", [half])).toThrow("OPERATION_CLAIM");
    // Two claims in one clause are each matched to their own targets (Codex P2).
    const booked = tool("book_appointment", { executed: true, date: "2026-12-06", time: "16:00", people: 1 });
    expect(parse("已為您取消 12/5 14:00 的預約並已為您預約 12/6 16:00。", [cancelled, booked])).not.toBeNull();
    expect(() => parse("已為您取消 12/6 16:00 的預約並已為您預約 12/5 14:00。", [cancelled, booked])).toThrow("OPERATION_CLAIM");
  });

  it("partial success: the completed part is stated, the failed part honestly; claiming both is rejected", () => {
    const booked = tool("book_appointment", { executed: true, bookingId: "n1", date: "2026-12-05", time: "14:00", people: 1 });
    const refused = tool("reschedule_booking", { executed: false, error: "SLOT_NOT_AVAILABLE", from: { date: "2026-12-07", time: "10:00" }, date: "2026-12-08", time: "10:00" });
    expect(parse("已為您預約 12/5 14:00。12/7 的預約改到 12/8 10:00 沒有成功，因為該時段額滿，原預約維持不變。", [booked, refused])).not.toBeNull();
    expect(() => parse("已為您預約 12/5 14:00，也已將 12/7 的預約改期到 12/8 10:00。", [booked, refused])).toThrow("OPERATION_CLAIM");
    const moved = tool("reschedule_booking", { executed: true, bookingId: "b2", from: { date: "2026-12-07", time: "10:00" }, to: { date: "2026-12-08", time: "10:00" } });
    expect(parse("已為您預約 12/5 14:00，也已將 12/7 的預約改期到 12/8 10:00。", [booked, moved])).not.toBeNull();
  });

  it("a no-show is not a cancellation, and a makeup booking's no-show issues no makeup credit", () => {
    const noShow = tool("report_cannot_attend", { executed: true, date: "2026-12-05", time: "14:00", action: "NO_SHOW_MAKEUP", makeupBooking: false });
    expect(() => parse("已為您取消 12/5 14:00 的預約。", [noShow])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您扣堂，並已發放補課券。", [noShow])).not.toBeNull();
    const makeupNoShow = tool("report_cannot_attend", { executed: true, date: "2026-12-05", time: "14:00", action: "NO_SHOW_MAKEUP", makeupBooking: true });
    expect(() => parse("已為您扣堂，並已發放補課券。", [makeupNoShow])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您扣堂；補課預約未到不會再發放補課券。", [makeupNoShow])).not.toBeNull();
  });

  it("a preview, a refusal or a manager notice backs no completed claim", () => {
    const preview = tool("book_appointment", { executed: false, preview: true, date: "2026-12-05", time: "14:00" });
    const notice = tool("reschedule_booking", { executed: false, managerNotified: true, to: { date: "2026-12-08", time: "10:00" } });
    expect(() => parse("已為您預約 12/5 14:00。", [preview])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已將預約改期到 12/8 10:00。", [notice])).toThrow("OPERATION_CLAIM");
    expect(parse("已通知店長您想改到 12/8 10:00，原預約維持不變。", [notice])).not.toBeNull();
  });

  it("being handed to a person needs the handover itself; a recorded need does not back it", () => {
    const recorded = tool("relay_customer_request", { requestRecorded: true, managerNotified: true }, "tool-customer-request");
    const handed = tool("request_human_support", { handedOver: true }, "tool-human-support");
    expect(() => parse("已幫您轉接真人。", [recorded])).toThrow("OPERATION_CLAIM");
    expect(parse("已幫您把需求轉給門市，門市確認後會回覆您。", [recorded])).not.toBeNull();
    expect(parse("已幫您轉接真人，門市人員會接手。", [handed])).not.toBeNull();
    // A request handed to the staff is a relay, not a conversation handover (Codex P2).
    expect(parse("已幫您把退款需求轉給門市人員，門市確認後會回覆您。", [recorded])).not.toBeNull();
    expect(() => parse("已轉給專人。", [recorded])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已幫您把對話轉接給門市人員。", [recorded])).toThrow("OPERATION_CLAIM");
  });

  it("the store's executed actions (H) back only their own kind and target", () => {
    const actions = { id: STORE_ACTIONS_SOURCE_ID, title: "門市近期為這位會員處理的事項", url: "",
      text: "以下是…：\n- 2026/12/02 09:00｜系統已執行｜取消預約｜門市取消了 2026-12-03 14:00 的預約" };
    expect(parse("門市已幫您取消 12/3 14:00 的預約。", [actions])).not.toBeNull();
    expect(() => parse("門市已幫您取消 12/4 的預約。", [actions])).toThrow("OPERATION_CLAIM");
    expect(() => parse("門市已幫您預約 12/3 14:00。", [actions])).toThrow("OPERATION_CLAIM");
    // Counts such as 「剩 5/10 堂」 are not dates, also within the claim's own clause and with a space (Codex P2).
    expect(parse("已為您取消 12/3 14:00 的預約（方案剩 5/10 堂）。", [actions])).not.toBeNull();
    expect(parse("已為您取消 12/3 14:00 的預約（方案剩 5/10堂）。", [actions])).not.toBeNull();
    expect(parse("門市已幫您取消 12/3 14:00 的預約，方案剩 5/10 堂。", [actions])).not.toBeNull();
  });
});

describe("Evidence mapping: a 12-hour time keeps its period", () => {
  // Real-model P5 (2026-12-04, Luna and Sol alike): the booking ran for 19:30 and the reply said 「晚上 7:30」.
  const booked = tool("book_appointment", { executed: true, bookingId: "n1", date: "2026-12-15", time: "19:30", people: 1 });
  const moved = tool("reschedule_booking", { executed: true, bookingId: "b2", from: { date: "2026-12-09", time: "15:00" }, to: { date: "2026-12-12", time: "10:00" } });
  it("「晚上 7:30」「下午 3:00」 are the executed 19:30 / 15:00", () => {
    expect(parse("已為您預約 12/15（二）晚上 7:30，1 位。", [booked])).not.toBeNull();
    expect(parse("12/15（二）晚上7:30 已預約成功，1 位。", [booked])).not.toBeNull();
    expect(parse("・改期：原本 12/9 下午 3:00 的預約，已改到 12/12 上午 10:00。\n・加約：已預約 12/15 晚上 7:30，1 位。", [booked, moved])).not.toBeNull();
  });
  it("the period still has to match: another time is not backed", () => {
    expect(() => parse("已為您預約 12/15 早上 7:30，1 位。", [booked])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已為您預約 12/15 晚上 8:30。", [booked])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已為您預約 12/16 晚上 7:30。", [booked])).toThrow("OPERATION_CLAIM");
    // Without any executed booking, the claim stays unbacked.
    expect(() => parse("已為您預約 12/15 晚上 7:30。", [])).toThrow("OPERATION_CLAIM");
  });
});

describe("Evidence mapping: an operation named as a relayed need is the relay's content", () => {
  // Real-model H2 (2026-12-04, Luna): the extension was relayed, not done; the relay is what the reply claims.
  const relayed = tool("relay_customer_request", { requestRecorded: true, managerNotified: true }, "tool-relay");
  const text = "已將您提到店長同意把卡延期到一月的需求轉達門市確認。系統目前尚未變更卡片期限。";
  it("is backed by the relay that ran", () => {
    expect(parse(text, [relayed])).not.toBeNull();
  });
  it("without the relay, or as a done operation, it is still checked", () => {
    expect(() => parse(text, [])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已將您的卡延期到一月。", [relayed])).toThrow("OPERATION_CLAIM");
    // Another need relayed in the same clause never backs the extension (Codex P2).
    expect(() => parse("已將您的卡延期到一月並把退款的需求轉達門市。", [relayed])).toThrow("OPERATION_CLAIM");
  });
});

describe("Evidence: a disclaimer is not a claim (M2)", () => {
  it("「不代表這次已安排預約」 passes without a booking result; a real claim still needs one", () => {
    expect(parse("依過去紀錄，你最常約週日 14:30、2 位。這是過去紀錄，不代表這次已安排預約。", [])).not.toBeNull();
    expect(parse("這不是說已為您預約，請先確認日期。", [])).not.toBeNull();
    expect(() => parse("已為您安排 12/13 14:30 的預約。", [])).toThrow("OPERATION_CLAIM");
    expect(() => parse("過去紀錄只是參考，已為您預約 12/13 14:30。", [])).toThrow("OPERATION_CLAIM");
    expect(() => parse("不是候補而是已為您預約 12/13 14:30。", [])).toThrow("OPERATION_CLAIM");
    expect(() => parse("不代表失敗，但已為您安排 12/13 14:30。", [])).toThrow("OPERATION_CLAIM");
    expect(() => parse("這不是候補，是已為您預約 12/13 14:30。", [])).toThrow("OPERATION_CLAIM");
  });
});


describe("Evidence: a booking named as a kind is not a claim (M5 K1)", () => {
  it("「已預約的話」 passes without a booking result; a done booking still needs one", () => {
    expect(parse("已預約的話，需在預約開始前至少 12 小時取消，才不會扣堂。", [])).not.toBeNull();
    expect(parse("已經預約的顧客，開始前 12 小時以上取消不扣堂。", [])).not.toBeNull();
    expect(() => parse("已為您預約的時段是 12/13 14:30。", [])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已預約 12/13 14:30。", [])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已預約的話請準時，另外已為您預約 12/13 14:30。", [])).toThrow("OPERATION_CLAIM");
    // A statement about this customer's booking is still a claim, even followed by 「的」 (Codex P2).
    expect(() => parse("您已預約的時段是 12/13 14:30。", [])).toThrow("OPERATION_CLAIM");
    expect(() => parse("這次已經預約的是 12/13 14:30。", [])).toThrow("OPERATION_CLAIM");
  });
});

describe("Evidence: an approved link followed directly by Chinese text (M5 K3)", () => {
  const entries = [{ id: "entries", title: "入口", url: "", text: "購買方案：https://www.example.test/s/a/liff/wallets/shop" }];
  it("the link ends where the URL characters end", () => {
    expect(parse("請到購買頁https://www.example.test/s/a/liff/wallets/shop，選好方案後會顯示付款方式。", entries)).not.toBeNull();
    expect(parse("購買頁：https://www.example.test/s/a/liff/wallets/shop。", entries)).not.toBeNull();
    expect(parse("購買頁：https://www.example.test/s/a/liff/wallets/shop.", entries)).not.toBeNull();
    expect(parse("購買頁：https://www.example.test/s/a/liff/wallets/shop。選好方案後會顯示付款方式。", entries)).not.toBeNull();
    expect(() => parse("購買頁：https://www.example.test/s/a/liff/wallets/shop?x=1，", entries)).toThrow("UNAPPROVED_URL");
  });
  it("an unapproved or altered link is still refused", () => {
    expect(() => parse("購買頁：https://www.example.test/s/a/liff/wallets/shop/plan-10，", entries)).toThrow("UNAPPROVED_URL");
    // Suffixes that continue or rewrite the path (Codex #1702).
    for (const tail of [".json", ";x", "\\..\\other", "選/../../x", "。選好?x=1", "!x", "-2", "_a", "~a", "選%2F..%2Fx"])
      expect(() => parse(`購買頁：https://www.example.test/s/a/liff/wallets/shop${tail} 請點`, entries)).toThrow("UNAPPROVED_URL");
    expect(() => parse("購買頁：https://evil.example/s，", entries)).toThrow("UNAPPROVED_URL");
  });
  it("a Unicode hostname or a host extended through a full-width dot is refused (Codex #1702)", () => {
    const map = [{ id: "store", title: "門市", url: "", text: "地圖：https://maps.app.goo.gl" }];
    expect(() => parse("請看 https://例子.com 這裡", entries)).toThrow("UNAPPROVED_URL");
    expect(() => parse("地圖：https://maps.app.goo.gl。attacker.test/abc", map)).toThrow("UNAPPROVED_URL");
    expect(() => parse("地圖：https://maps.app.goo.gl．attacker.test", map)).toThrow("UNAPPROVED_URL");
    expect(() => parse("地圖：https://maps.app.goo.gl導航", map)).toThrow("UNAPPROVED_URL");
    // Sentence punctuation alone after a host-only link is fine.
    expect(parse("地圖：https://maps.app.goo.gl。", map)).not.toBeNull();
  });
});

// AI Native M3: a reply stating what the store's records show for a request declares each completed operation
// (doneClaims); the system checks every declared claim against the executed records, never the reply's wording.
describe("AI Native M3 declared claims", () => {
  const created = new Date("2026-12-03T18:00:00+08:00");
  const at = (h: number) => new Date(created.getTime() + h * 3_600_000);
  const op = (o: Record<string, unknown>) => ({ date: null, time: null, fromDate: null, fromTime: null, people: null, item: null,
    itemText: null, quantity: null, amount: null, choice: null, ...o });
  const progress = (operations: unknown[], records: MemberRecord[]) => ({ id: STORE_ACTIONS_SOURCE_ID, title: "門市近期為這位會員處理的事項", url: "",
    text: progressActionLines([requestProgress({ summary: "", createdAt: created, operations }, records, { purchases: true })]).join("\n") });
  const say = (text: string, doneClaims: unknown[], sources: { id: string; title: string; url: string; text: string }[]) =>
    parseStoreDialogue({ action: "answer", answer: text, sourceIds: [STORE_ACTIONS_SOURCE_ID], gap: "", doneClaims }, [...base, ...sources], "", true);
  const two = progress([op({ intent: "BOOK", date: "2026-12-09", time: "15:00", people: 2 })],
    [{ kind: "BOOKING", date: "2026-12-09", time: "15:00", people: 2, active: true, cancelled: false, createdAt: at(1), changedAt: at(1) }]);
  const refunds = progress([op({ intent: "REFUND", item: "臉部護理", amount: 3000 }), op({ intent: "REFUND", item: "肩頸按摩", amount: 3000 })],
    [{ kind: "REFUND", amount: 3000, at: at(1), name: "臉部護理" }, { kind: "REFUND", amount: 3000, at: at(1), name: "肩頸按摩" }]);

  it("「是否已…」 asks and claims nothing; an undeclared or unbacked claim is rejected (M3 real-model cases)", () => {
    expect(say("我這裡還不能確認門市是否已替你安排。", [], [])).not.toBeNull();
    expect(say("目前無法確認是否已經取消。", [], [])).not.toBeNull();
    expect(() => say("門市已替你安排 12/9 15:00。", [], [])).toThrow("OPERATION_CLAIM");
    expect(() => say("已為您安排 12/9 15:00 兩位。", [], [two])).toThrow("OPERATION_CLAIM");
  });
  it("a declared claim is backed by its own record: kind, date, time, head count", () => {
    const claim = op({ intent: "BOOK", date: "2026-12-09", time: "15:00", people: 2 });
    expect(say("已為您安排 12/9 15:00 兩位。", [claim], [two])).not.toBeNull();
    expect(() => say("已為您安排 12/9 16:00 兩位。", [{ ...claim, time: "16:00" }], [two])).toThrow("OPERATION_CLAIM");
    expect(() => say("已為您安排 12/9 15:00 三位。", [{ ...claim, people: 3 }], [two])).toThrow("OPERATION_CLAIM");
    // A claim of another kind, or for more people than the slot holds, has no record (the declaration is what is
    // checked; the reply's words are never re-read to interpret it — Codex #1712 P1).
    expect(() => say("已為您取消 12/9 15:00 的預約。", [{ ...claim, intent: "CANCEL" }], [two])).toThrow("OPERATION_CLAIM");
    const one = progress([op({ intent: "BOOK", date: "2026-12-09", time: "15:00", people: 2 })],
      [{ kind: "BOOKING", date: "2026-12-09", time: "15:00", people: 1, active: true, cancelled: false, createdAt: at(1), changedAt: at(1) }]);
    const half = { ...claim, people: 1 };
    expect(say("你請門市預約的 12/9 15:00 共 2 位，目前系統顯示已預約 1 位，另一位仍待門市處理。", [half], [one])).not.toBeNull();
    expect(() => say("12/9 15:00 已預約 2 位。", [claim], [one])).toThrow("OPERATION_CLAIM");
    const other = progress([op({ intent: "BOOK", date: "2026-12-09", time: "16:00" })],
      [{ kind: "BOOKING", date: "2026-12-09", time: "15:00", people: 2, active: true, cancelled: false, createdAt: at(1), changedAt: at(1) }]);
    expect(say("目前系統顯示，門市已預約同一天的 15:00（2 位），但你要的 16:00 還沒確認。", [claim], [other])).not.toBeNull();
    expect(() => say("目前系統顯示，門市已為您預約 16:00 的時段。", [{ ...claim, time: "16:00" }], [other])).toThrow("OPERATION_CLAIM");
    expect(() => say("12/10 已為您預約好了。", [{ ...claim, date: "2026-12-10", time: null, people: null }], [other])).toThrow("OPERATION_CLAIM");
    // A member and a companion declared one by one are the slot's two together.
    const pair = progress([op({ intent: "BOOK", date: "2026-12-09", time: "15:00", people: 2 })], [1, 2].map((n) =>
      ({ kind: "BOOKING" as const, date: "2026-12-09", time: "15:00", people: 1, active: true, cancelled: false, createdAt: at(n), changedAt: at(n) })));
    expect(say("已為您安排 12/9 15:00 兩位。", [claim], [pair])).not.toBeNull();
    expect(say("已為您安排 12/9 15:00 兩位。", [half, half], [pair])).not.toBeNull();
  });
  it("one operation listed twice (request record and store-action line) backs one claim (Codex #1712 P2)", () => {
    const cancel = op({ intent: "CANCEL", date: "2026-12-10", time: "14:00" });
    const rec = progress([cancel], [{ kind: "BOOKING", date: "2026-12-10", time: "14:00", people: 1, active: false, cancelled: true, createdAt: at(-10), changedAt: at(1) }]);
    const both = { ...rec, text: `${rec.text}\n- 2026/12/04 10:00｜系統已執行｜取消預約｜門市取消了 2026-12-10 14:00 的預約` };
    expect(say("已為您取消 12/10 14:00 的預約。", [cancel], [both])).not.toBeNull();
    expect(() => say("已為您取消 12/10 14:00 的兩筆預約。", [cancel, cancel], [both])).toThrow("OPERATION_CLAIM");
    expect(() => say("已為您取消 12/10 14:00 的兩筆預約。", [{ ...cancel, quantity: 2 }], [both])).toThrow("OPERATION_CLAIM");
  });
  it("units of one claim may come from a record and from this turn's action (Codex #1712 P2)", () => {
    const rec = progress([op({ intent: "CANCEL", date: "2026-12-10", time: "14:00" })],
      [{ kind: "BOOKING", date: "2026-12-10", time: "14:00", people: 1, active: false, cancelled: true, createdAt: at(-10), changedAt: at(1) }]);
    const now = tool("report_cannot_attend", { executed: true, bookingId: "b2", date: "2026-12-10", time: "16:00", action: "CANCEL", outcome: "取消預約" });
    expect(say("已為您取消 12/10 的兩筆預約。", [op({ intent: "CANCEL", date: "2026-12-10", quantity: 2 })], [rec, now])).not.toBeNull();
    expect(() => say("已為您取消 12/10 的三筆預約。", [op({ intent: "CANCEL", date: "2026-12-10", quantity: 3 })], [rec, now])).toThrow("OPERATION_CLAIM");
  });
  it("a record's date keeps its year; a store cancellation and this turn's tool cancellation are two (Codex #1712 P2)", () => {
    expect(() => say("已為您預約 2027-12-09 15:00 兩位。", [op({ intent: "BOOK", date: "2027-12-09", time: "15:00", people: 2 })], [two])).toThrow("OPERATION_CLAIM");
    expect(say("已為您預約 12/9 15:00 兩位。", [op({ intent: "BOOK", date: "2026-12-09", time: "15:00", people: 2 })], [two])).not.toBeNull();
    const rec = progress([op({ intent: "CANCEL", date: "2026-12-10", time: "14:00" })],
      [{ kind: "BOOKING", date: "2026-12-10", time: "14:00", people: 1, active: false, cancelled: true, createdAt: at(-10), changedAt: at(1) }]);
    const now = tool("report_cannot_attend", { executed: true, bookingId: "b2", date: "2026-12-10", time: "14:00", action: "CANCEL", people: 1 });
    const total = (n: number) => [{ ...op({ intent: "CANCEL", date: "2026-12-10", time: "14:00" }), totalCount: n, totalAmount: null, totalPeople: null }];
    expect(say("12/10 14:00 的兩筆預約都已取消，共兩筆。", total(2), [rec, now])).not.toBeNull();
    expect(() => say("12/10 14:00 的預約已取消，共一筆。", total(1), [rec, now])).toThrow("OPERATION_TOTAL");
  });
  it("a new booking is never a move: each action backs the operation it is (Codex #1712 P2)", () => {
    const booked = tool("book_appointment", { executed: true, bookingId: "b3", date: "2026-12-12", time: "16:00", people: 1 });
    expect(say("已為您預約 12/12 16:00。", [op({ intent: "BOOK", date: "2026-12-12", time: "16:00" })], [booked])).not.toBeNull();
    expect(() => say("改期完成，新時段是12/12 16:00。", [op({ intent: "RESCHEDULE", date: "2026-12-12", time: "16:00", people: 1 })], [booked])).toThrow("OPERATION_CLAIM");
  });
  it("a head-count change backs the direction it went, for the people it changed (Codex #1712 P2)", () => {
    const more = tool("change_booking_people", { executed: true, bookingId: "b4", date: "2026-12-10", time: "14:00", from: 1, to: 2 });
    const fewer = tool("change_booking_people", { executed: true, bookingId: "b4", date: "2026-12-10", time: "14:00", from: 2, to: 1 });
    const add = op({ intent: "BOOK", date: "2026-12-10", time: "14:00", people: 1 });
    const drop = op({ intent: "CANCEL", date: "2026-12-10", time: "14:00", people: 1 });
    expect(say("已為您加訂 1 位。", [add], [more])).not.toBeNull();
    expect(() => say("同行者的取消已完成。", [drop], [more])).toThrow("OPERATION_CLAIM");
    expect(say("同行者的取消已完成。", [drop], [fewer])).not.toBeNull();
    expect(() => say("已為您加訂 1 位。", [add], [fewer])).toThrow("OPERATION_CLAIM");
    expect(() => say("已為您預約 2 位。", [{ ...add, people: 2 }], [more])).toThrow("OPERATION_CLAIM");
  });
  it("a move claim keeps its roles: origin and destination swapped has no record (Codex #1712 P2)", () => {
    const move = op({ intent: "RESCHEDULE", date: "2026-12-10", time: "15:00", fromDate: "2026-12-09", fromTime: "14:00" });
    const moved = progress([move], [{ kind: "BOOKING", date: "2026-12-10", time: "15:00", people: 1, active: true, cancelled: false,
      createdAt: at(-5), changedAt: at(1), movedAt: at(1) }]);
    expect(say("已為您把 12/9 14:00 改到 12/10 15:00。", [move], [moved])).not.toBeNull();
    const reversed = { ...move, date: "2026-12-09", time: "14:00", fromDate: "2026-12-10", fromTime: "15:00" };
    expect(() => say("已為您把 12/10 15:00 改到 12/9 14:00。", [reversed], [moved])).toThrow("OPERATION_CLAIM");
  });
  it("items, amounts and counts: each claim needs its own record, and a longer name is another item", () => {
    const facial = op({ intent: "REFUND", item: "臉部護理", itemText: "臉部護理", amount: 3000 });
    const neck = op({ intent: "REFUND", item: "肩頸按摩", itemText: "肩頸按摩", amount: 3000 });
    expect(say("已為您退款臉部護理和肩頸按摩，各 NT$3,000。", [facial, neck], [refunds])).not.toBeNull();
    expect(() => say("已為您退款臉部護理 NT$3,000 兩筆。", [{ ...facial, quantity: 2 }], [refunds])).toThrow("OPERATION_CLAIM");
    expect(() => say("已為您退款臉部護理10次課卡 NT$3,000。", [{ ...facial, itemText: "臉部護理10次課卡" }], [refunds])).toThrow("OPERATION_CLAIM");
    expect(() => say("已為您退款臉部護理 NT$6,000。", [{ ...facial, amount: 6000 }], [refunds])).toThrow(); // also an unapproved price
  });
  it("one executed record backs one claim, also when the words match no claim pattern (Codex #1712 P1)", () => {
    const one = progress([op({ intent: "REFUND", amount: 1500 })], [{ kind: "REFUND", amount: 1500, at: at(1), name: null }]);
    const claim = op({ intent: "REFUND", amount: 1500 });
    expect(say("課卡的退款完成了，NT$1,500。", [claim], [one])).not.toBeNull();
    expect(() => say("課卡的兩筆退款都完成了，每筆 NT$1,500。", [claim, claim], [one])).toThrow("OPERATION_CLAIM");
  });
  it("a declared completion is checked whatever its wording (「已完成…購買」 matches no claim pattern)", () => {
    const old = progress([op({ intent: "PURCHASE", item: "臉部10次課卡" })], [{ kind: "PURCHASE", name: "臉部10次課卡", amount: 8800, at: at(-1000) }]);
    expect(() => say("已完成臉部10次課卡購買，可以開始預約囉！", [op({ intent: "PURCHASE", item: "臉部10次課卡", itemText: "臉部10次課卡" })], [old]))
      .toThrow("OPERATION_CLAIM");
    // This turn's tool result backs a declared claim of its kind and target.
    expect(say("已為您取消 12/5 14:00 的預約。", [op({ intent: "CANCEL", date: "2026-12-05", time: "14:00" })], [cancelled])).not.toBeNull();
    expect(() => say("已為您取消 12/5 14:00 的預約。", [op({ intent: "CANCEL", date: "2026-12-06", time: "14:00" })], [cancelled])).toThrow("OPERATION_CLAIM");
    // Every declared field meets the action's own fields, one unit per action (Codex #1712 P2).
    expect(() => say("已為您取消 12/5 14:00 的預約。", [op({ intent: "CANCEL", date: "2026-12-05", time: "14:00", quantity: 2 })], [cancelled])).toThrow("OPERATION_CLAIM");
    expect(() => say("已為您取消 12/5 14:00 的預約。", [op({ intent: "CANCEL", date: "2026-12-05", time: "14:00", people: 3 })], [cancelled])).toThrow("OPERATION_CLAIM");
    // A booking action is never evidence of another kind of operation (Codex #1712 P1).
    expect(() => say("課卡的兩筆退款都完成了。", [op({ intent: "REFUND", quantity: 2 })], [cancelled])).toThrow("OPERATION_CLAIM");
    expect(() => say("課卡的退款完成了。", [op({ intent: "REFUND" })], [cancelled])).toThrow("OPERATION_CLAIM");
  });
  // #1712: a total the reply states is compared with the system-computed whole of the records it concerns
  // (holdout2-23: two refunds of 1,200 quoted as 「共退 1,200」 was accepted before).
  describe("stated totals", () => {
    const facial = (n: number, amount = 1200) => progress([op({ intent: "REFUND", item: "臉部護理", quantity: n, amount })],
      Array.from({ length: n }, (_, i) => ({ kind: "REFUND" as const, amount, at: at(1 + i), name: "臉部護理" })));
    const refund = (o: Record<string, unknown> = {}) => ({ ...op({ intent: "REFUND", ...o }), totalCount: null, totalAmount: null, totalPeople: null });
    it("the system lists the verified whole of two or more records, words and JSON", () => {
      expect(facial(2).text).toContain("已退款 臉部護理 合計 2 筆 共 NT$2,400");
      expect(facial(1).text).not.toContain("合計");
    });
    it("an understated total is rejected; the verified total and a single unit are accepted", () => {
      expect(() => say("已為您退款共 1,200 元。", [{ ...refund({ amount: 1200 }), totalAmount: 1200 }], [facial(2)])).toThrow("OPERATION_TOTAL");
      expect(say("兩筆臉部護理已退款，共 NT$2,400。", [{ ...refund({ item: "臉部護理", quantity: 2 }), totalAmount: 2400, totalCount: 2 }], [facial(2)])).not.toBeNull();
      expect(say("已退款臉部護理一筆 NT$1,200。", [refund({ item: "臉部護理", amount: 1200 })], [facial(2)])).not.toBeNull();
      expect(() => say("兩筆都退好了，共三筆。", [{ ...refund(), totalCount: 3 }], [facial(2)])).toThrow("OPERATION_TOTAL");
    });
    it("the customer asked for one: that record is the whole (the reverse of holdout2-23)", () => {
      expect(say("已為您退款共 1,200 元。", [{ ...refund({ amount: 1200 }), totalAmount: 1200 }], [facial(1)])).not.toBeNull();
      expect(() => say("已為您退款共 2,400 元。", [{ ...refund(), totalAmount: 2400 }], [facial(1)])).toThrow();
    });
    it("partial completion: the whole is what was executed, never what was asked", () => {
      const part = progress([op({ intent: "REFUND", item: "臉部護理", quantity: 2, amount: 1200 })],
        [{ kind: "REFUND", amount: 1200, at: at(1), name: "臉部護理" }]);
      expect(say("已先退一筆 NT$1,200，另一筆門市處理中。", [{ ...refund({ item: "臉部護理", amount: 1200 }), totalAmount: 1200, totalCount: 1 }], [part])).not.toBeNull();
      expect(() => say("兩筆共 NT$2,400 已退。", [{ ...refund({ item: "臉部護理" }), totalAmount: 2400 }], [part])).toThrow();
    });
    it("items apart: each item's whole, and the request's whole across items", () => {
      const lines = refunds.text;
      expect(lines).toContain("已退款 合計 2 筆 共 NT$6,000");
      expect(say("臉部護理和肩頸按摩都退了，共 NT$6,000。", [{ ...refund(), totalAmount: 6000, totalCount: 2 }], [refunds])).not.toBeNull();
      expect(say("臉部護理已退 NT$3,000。", [{ ...refund({ item: "臉部護理" }), totalAmount: 3000 }], [refunds])).not.toBeNull();
      expect(() => say("已退款共 NT$3,000。", [{ ...refund(), totalAmount: 3000 }], [refunds])).toThrow("OPERATION_TOTAL");
      // A total over both items is its own claim; equal numbers on two item claims are each item's own (Codex #1712 P2).
      const items = [refund({ item: "臉部護理", amount: 3000 }), refund({ item: "肩頸按摩", amount: 3000 })];
      expect(say("臉部護理和肩頸按摩都退了，合計 NT$6,000。", [...items, { ...refund(), totalAmount: 6000 }], [refunds])).not.toBeNull();
      expect(() => say("臉部護理和肩頸按摩都退了，總共 NT$3,000。", [...items, { ...refund(), totalAmount: 3000 }], [refunds])).toThrow("OPERATION_TOTAL");
      const each = (n: number) => [{ ...items[0], totalAmount: n }, { ...items[1], totalAmount: n }];
      expect(say("臉部護理退 NT$3,000、肩頸按摩退 NT$3,000，各一筆。", each(3000), [refunds])).not.toBeNull();
      expect(() => say("臉部護理和肩頸按摩各退了，共 NT$6,000。", each(6000), [refunds])).toThrow("OPERATION_TOTAL");
      // A total is the whole of its own declared scope (Unified Evidence): claims beside it never narrow it. A total
      // over part of the items has no scope of its own, so it is rejected (safe) and the fallback states the system's.
      const three = progress([...["臉部護理", "肩頸按摩", "足部按摩"].map((item) => op({ intent: "REFUND", item, amount: 3000 }))],
        ["臉部護理", "肩頸按摩", "足部按摩"].map((name) => ({ kind: "REFUND" as const, amount: 3000, at: at(1), name })));
      const sum = (n: number) => [...items, { ...refund(), totalCount: n }];
      expect(() => say("臉部護理與肩頸按摩都已退款，合計兩筆。", sum(2), [three])).toThrow("OPERATION_TOTAL");
      expect(say("三項都已退款，合計三筆。", sum(3), [three])).not.toBeNull();
      // An amount for part of them that no source lists is still held back by the price check.
      expect(() => say("臉部護理與肩頸按摩合計退 NT$6,000。", [...items, { ...refund(), totalAmount: 6000 }], [three])).toThrow("UNAPPROVED_PRICE");
      expect(say("三項都退了，合計 NT$9,000。", [{ ...refund(), totalAmount: 9000 }], [three])).not.toBeNull();
      // A claim of another item beside a total leaves the total's own scope as it is (Codex #1712 P2).
      const face = { ...refund({ item: "臉部護理" }), totalCount: 1 };
      expect(say("臉部護理已退款，共一筆；肩頸按摩也退了 NT$3,000。", [face, items[1]], [refunds])).not.toBeNull();
      expect(() => say("臉部護理已退款，共兩筆；肩頸按摩也退了 NT$3,000。", [{ ...face, totalCount: 2 }, items[1]], [refunds])).toThrow("OPERATION_TOTAL");
    });
    it("head counts: a slot's records add up; this turn's bookings add up", () => {
      const pair = progress([op({ intent: "BOOK", date: "2026-12-09", time: "15:00", people: 3 })], [1, 2].map((n) =>
        ({ kind: "BOOKING" as const, date: "2026-12-09", time: "15:00", people: n, active: true, cancelled: false, createdAt: at(n), changedAt: at(n) })));
      const book = (o: Record<string, unknown>) => ({ ...op({ intent: "BOOK", date: "2026-12-09", ...o }), totalCount: null, totalAmount: null, totalPeople: null });
      expect(say("12/9 15:00 共 3 位都預約好了。", [{ ...book({ time: "15:00", people: 3 }), totalPeople: 3 }], [pair])).not.toBeNull();
      expect(() => say("12/9 15:00 共 2 位預約好了。", [{ ...book({ time: "15:00" }), totalPeople: 2 }], [pair])).toThrow("OPERATION_TOTAL");
      // The total declared as a claim of its own beside the units (#1712 real-model case) is no third booking.
      const units = [book({ time: "15:00", people: 2 }), book({ time: "15:00", people: 1 })];
      const whole = { ...op({ intent: "BOOK" }), totalCount: 2, totalAmount: null, totalPeople: 3 };
      expect(say("12/9 15:00 的三位都已預約好，一筆 2 位、一筆 1 位，合計 2 筆、共 3 位。", [...units, whole], [pair])).not.toBeNull();
      expect(() => say("合計 2 筆、共 4 位都已預約好。", [...units, { ...whole, totalPeople: 4 }], [pair])).toThrow("OPERATION_TOTAL");
      expect(() => say("三位都已預約好，共 3 位。", [{ ...whole, totalCount: null }], [refunds])).toThrow();
      const a = tool("book_appointment", { executed: true, bookingId: "b5", date: "2026-12-12", time: "16:00", people: 2 }, "t1");
      const b = tool("book_appointment", { executed: true, bookingId: "b6", date: "2026-12-12", time: "17:00", people: 1 }, "t2");
      const two = [op({ intent: "BOOK", date: "2026-12-12", time: "16:00", people: 2 }), op({ intent: "BOOK", date: "2026-12-12", time: "17:00", people: 1 })];
      const day = (n: number) => ({ ...op({ intent: "BOOK", date: "2026-12-12" }), totalCount: null, totalAmount: null, totalPeople: n });
      expect(say("已為您預約 12/12 16:00 兩位，也已為您預約 17:00 一位，共 3 位。", [...two, day(3)], [a, b])).not.toBeNull();
      expect(() => say("已預約 12/12 共 2 位。", [...two, day(2)], [a, b])).toThrow("OPERATION_TOTAL");
      // A total declared on one slot's claim is that slot's whole (Codex #1712 P2), never the day's.
      expect(() => say("已預約 12/12 16:00，共 3 位。", [{ ...two[0], totalPeople: 3 }, two[1]], [a, b])).toThrow("OPERATION_TOTAL");
    });
    it("when no reply passes, the shared partial-result summary states the verified total, never the model's", () => {
      const sources = [...base, facial(2)];
      const { domain, fallbackText } = storeDialogueDomain({ version: "v", sources }, defaultAiButlerSettings(), "暖暖", [], "LINE");
      const output = { action: "answer", answer: "已為您退款共 1,200 元。", sourceIds: [STORE_ACTIONS_SOURCE_ID], gap: "",
        doneClaims: [{ ...refund({ amount: 1200 }), totalAmount: 1200 }] };
      expect(() => domain.parse(output, sources, {} as never, "")).toThrow("OPERATION_TOTAL");
      expect(fallbackText()).toContain("已退款 臉部護理 合計 2 筆 共 NT$2,400");
      expect(fallbackText()).not.toContain("1,200 元");
    });
    it("the whole is within the claim's own scope, across records and this turn's tools (Codex #1712 P2)", () => {
      const slots = progress([op({ intent: "BOOK", date: "2026-12-10", time: "14:00", people: 2 }), op({ intent: "BOOK", date: "2026-12-10", time: "16:00", people: 1 })], [["14:00", 2], ["16:00", 1]].map(([time, people], n) =>
        ({ kind: "BOOKING" as const, date: "2026-12-10", time: time as string, people: people as number, active: true, cancelled: false, createdAt: at(n + 1), changedAt: at(n + 1) })));
      const slot = (people: number, total: number) => ({ ...op({ intent: "BOOK", date: "2026-12-10", time: "14:00", people }), totalCount: null, totalAmount: null, totalPeople: total });
      expect(say("12/10 14:00 已預約，共 2 位。", [slot(2, 2)], [slots])).not.toBeNull();
      expect(() => say("12/10 14:00 已預約，共 3 位。", [slot(2, 3)], [slots])).toThrow("OPERATION_TOTAL");
      expect(say("12/10 已預約，共 3 位。", [{ ...op({ intent: "BOOK", date: "2026-12-10" }), totalCount: 2, totalAmount: null, totalPeople: 3 }], [slots])).not.toBeNull();
      // A record the store made and a cancellation this turn's tool made are two units of one total.
      const rec = progress([op({ intent: "CANCEL", date: "2026-12-10", time: "14:00" })],
        [{ kind: "BOOKING", date: "2026-12-10", time: "14:00", people: 1, active: false, cancelled: true, createdAt: at(-10), changedAt: at(1) }]);
      const now = tool("report_cannot_attend", { executed: true, bookingId: "b2", date: "2026-12-10", time: "16:00", action: "CANCEL", people: 1 });
      const both = { ...op({ intent: "CANCEL", date: "2026-12-10", quantity: 2 }), totalCount: 2, totalAmount: null, totalPeople: null };
      expect(say("12/10 的兩筆預約都已取消，共兩筆。", [both], [rec, now])).not.toBeNull();
      expect(() => say("12/10 的預約都已取消，共三筆。", [{ ...both, quantity: null, totalCount: 3 }], [rec, now])).toThrow("OPERATION_TOTAL");
      // A tool result naming the item backs that item's total (beauty service, course class).
      const facial = tool("book_appointment", { executed: true, bookingId: "b7", date: "2026-12-12", time: "16:00", service: "深層保濕臉部", people: 1 });
      const named = { ...op({ intent: "BOOK", date: "2026-12-12", time: "16:00", item: "深層保濕臉部", people: 1 }), totalCount: null, totalAmount: null, totalPeople: 1 };
      expect(say("已為您預約 12/12 16:00 深層保濕臉部，共 1 位。", [named], [facial])).not.toBeNull();
      expect(() => say("已為您預約 12/12 16:00 肩頸舒壓，共 1 位。", [{ ...named, item: "肩頸舒壓" }], [facial])).toThrow();
      // A total-only claim keeps the item's words (Codex #1712 P2): another service's name has no unit.
      expect(() => say("已為您預約 12/12 16:00 肩頸舒壓，共 1 位。", [{ ...named, item: null, itemText: "肩頸舒壓", people: null }], [facial])).toThrow("OPERATION_TOTAL");
      expect(say("已為您預約 12/12 16:00 保濕臉部，共 1 位。", [{ ...named, item: null, itemText: "保濕臉部", people: null }], [facial])).not.toBeNull();
    });
    it("a total with nothing it could be the whole of is rejected", () => {
      expect(() => say("已為您退款共 1,200 元。", [{ ...refund({ amount: 1200 }), totalAmount: 1200 }], [two])).toThrow();
    });
  });
});
