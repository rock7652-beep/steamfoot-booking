import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
import { parseStoreDialogue, STORE_ACTIONS_SOURCE_ID } from "@/server/services/store-ai-dialogue";
import { progressActionLines, requestProgress } from "@/server/services/store-customer-request-progress";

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

  it("「是否已…」 asks and claims nothing; a request's recorded progress backs its own claim (M3 real-model cases)", () => {
    expect(parse("系統尚未記錄完成；我這裡還不能確認門市是否已替你安排。", [])).not.toBeNull();
    expect(parse("需求仍是門市待處理；系統紀錄未顯示門市是否已通知您。", [])).not.toBeNull();
    expect(parse("目前無法確認是否已經取消。", [])).not.toBeNull();
    expect(parse("我這裡沒有看到已完成預約的紀錄。", [])).not.toBeNull();
    expect(parse("系統裡還沒有對應的預約紀錄；因此目前還不能確認該時段已預約成功。", [])).not.toBeNull();
    expect(parse("目前系統尚未顯示已完成預約；需求仍是門市待處理。", [])).not.toBeNull();
    expect(() => parse("沒有問題，已完成預約 12/9 15:00。", [])).toThrow("OPERATION_CLAIM");
    // The same words as a statement still need evidence.
    expect(() => parse("門市已替你安排 12/9 15:00。", [])).toThrow("OPERATION_CLAIM");
    expect(() => parse("門市已通知您。", [])).toThrow("OPERATION_CLAIM");
    const progress = { id: STORE_ACTIONS_SOURCE_ID, title: "門市近期為這位會員處理的事項", url: "",
      text: "- 系統紀錄｜系統已執行｜建立預約｜已安排 12/09 15:00 的預約（2 位）" };
    expect(parse("系統紀錄顯示，12/09 15:00 的兩位預約已安排完成；系統紀錄未顯示門市是否已通知您。", [progress])).not.toBeNull();
    expect(() => parse("已為您安排 12/10 15:00 的預約。", [progress])).toThrow("OPERATION_CLAIM");
    const partial = { ...progress, text: "- 系統紀錄｜系統已執行｜建立預約｜已安排 12/04 14:00 的預約" };
    expect(() => parse("已為您預約12/04 15:00。", [partial])).toThrow("OPERATION_CLAIM");
    // A booking for fewer people than asked never backs a claim for the whole party (Codex P2).
    const one = { ...progress, text: "- 系統紀錄｜系統已執行｜建立預約｜已安排 12/04 15:00 1 位" };
    expect(() => parse("已為您預約12/04 15:00 2位。", [one])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已為您預約12/04 15:00 兩位。", [one])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您預約12/04 15:00 1位。", [one])).not.toBeNull();
    // Two slots of one person each never back two people at either (Codex P2).
    const split = { ...progress, text: "- 系統紀錄｜系統已執行｜建立預約｜已安排 12/04 14:00 1 位\n- 系統紀錄｜系統已執行｜建立預約｜已安排 12/04 16:00 1 位" };
    expect(() => parse("已為您預約12/04 14:00 2位。", [split])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您預約12/04 14:00 1位。", [split])).not.toBeNull();
    expect(parse("已為您預約12/04 15:00。", [one])).not.toBeNull();
    // Service identity (Codex P2): a facial booking never backs a massage claim, nor a service stated as not booked.
    const facial = { ...progress, text: "- 系統紀錄｜系統已執行｜建立預約｜已安排 12/10 15:00「臉部護理」2 位（未安排「肩頸按摩」）" };
    expect(() => parse("已為您預約12/10 15:00肩頸按摩2位。", [facial])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您預約12/10 15:00臉部護理2位。", [facial])).not.toBeNull();
    const cancelOne = { ...progress, text: "- 系統紀錄｜系統已執行｜取消預約｜12/10 15:00「臉部護理」 已取消 1 筆（未取消「肩頸按摩」）" };
    expect(() => parse("已為您取消12/10 15:00肩頸按摩的預約。", [cancelOne])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您取消12/10 15:00臉部護理的預約。", [cancelOne])).not.toBeNull();
    const facialOne = { ...progress, text: "- 系統紀錄｜系統已執行｜建立預約｜已安排 12/10 15:00「臉部護理」 1 位（未安排「肩頸按摩」）" };
    expect(() => parse("已為您預約12/10 15:00肩頸按摩1位。", [facialOne])).toThrow("OPERATION_CLAIM");
    // A single-service record with the store's list (Codex P2): a service the record does not name is never backed.
    const single = { ...progress, text: "- 系統紀錄｜系統已執行｜建立預約｜已安排 12/10 15:00「臉部護理」 1 位\n- 參考（非執行紀錄）｜本店項目｜服務項目｜「臉部護理」「肩頸按摩」「空中瑜伽」「瑜伽」" };
    expect(() => parse("已為您預約12/10 15:00肩頸按摩1位。", [single])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您預約12/10 15:00臉部護理1位。", [single])).not.toBeNull();
    // Several services in one confirmation (Codex P2): each matched to its own record at the slot, with its own head count.
    const twoSvc = { ...progress, text: "- 系統紀錄｜系統已執行｜建立預約｜已安排 12/10 15:00「臉部護理」 1 位\n- 系統紀錄｜系統已執行｜建立預約｜已安排 12/10 15:00「肩頸按摩」 1 位\n- 參考（非執行紀錄）｜本店項目｜服務項目｜「臉部護理」「肩頸按摩」「空中瑜伽」" };
    expect(parse("已為您預約12/10 15:00臉部護理和肩頸按摩。", [twoSvc])).not.toBeNull();
    expect(parse("已為您預約12/10 15:00臉部護理和肩頸按摩共2位。", [twoSvc])).not.toBeNull();
    expect(parse("已為您預約12/10 15:00臉部護理和肩頸按摩各1位。", [twoSvc])).not.toBeNull();
    expect(() => parse("已為您預約12/10 15:00臉部護理和肩頸按摩共3位。", [twoSvc])).toThrow("OPERATION_CLAIM");
    // A count after each name is that service's own (Codex P2).
    const pairSvc = { ...progress, text: "- 系統紀錄｜系統已執行｜建立預約｜已安排 12/10 15:00「臉部護理」 2 位\n- 系統紀錄｜系統已執行｜建立預約｜已安排 12/10 15:00「肩頸按摩」 1 位\n- 參考（非執行紀錄）｜本店項目｜服務項目｜「臉部護理」「肩頸按摩」" };
    expect(parse("已為您預約12/10 15:00臉部護理兩位和肩頸按摩一位。", [pairSvc])).not.toBeNull();
    expect(parse("已為您預約12/10 15:00兩位臉部護理和一位肩頸按摩。", [pairSvc])).not.toBeNull();
    expect(() => parse("已為您預約12/10 15:00臉部護理一位和肩頸按摩兩位。", [pairSvc])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已為您預約12/10 15:00臉部護理兩位和肩頸按摩一位，共四位。", [pairSvc])).toThrow("OPERATION_CLAIM");
    // A count after a comma still belongs to the claim (Codex P2).
    expect(() => parse("已為您預約12/10 15:00臉部護理和肩頸按摩，各兩位。", [twoSvc])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已為您預約12/10 15:00臉部護理和肩頸按摩，共3位。", [twoSvc])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您預約12/10 15:00臉部護理和肩頸按摩，各1位。", [twoSvc])).not.toBeNull();
    expect(() => parse("已為您預約12/10 15:00臉部護理，共2位。", [single])).toThrow("OPERATION_CLAIM");
    // Never from the next sentence (Codex P2).
    expect(parse("已為您預約12/10 15:00臉部護理1位。下次若有兩位同行，請再告訴我們。", [single])).not.toBeNull();
    expect(() => parse("已為您預約12/10 15:00兩位臉部護理和一位肩頸按摩。", [twoSvc])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已為您預約12/10 15:00臉部護理和空中瑜伽。", [twoSvc])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已為您預約12/10 16:00臉部護理和肩頸按摩。", [twoSvc])).toThrow("OPERATION_CLAIM");
    // The longest name only: 「空中瑜伽」 is not also a claim about 「瑜伽」.
    const aerial = { ...progress, text: "- 系統紀錄｜系統已執行｜建立預約｜已安排 12/10 15:00「空中瑜伽」 1 位\n- 參考（非執行紀錄）｜本店項目｜服務項目｜「空中瑜伽」「瑜伽」" };
    expect(parse("已為您預約12/10 15:00空中瑜伽1位。", [aerial])).not.toBeNull();
    expect(() => parse("已為您預約12/10 15:00瑜伽1位。", [aerial])).toThrow("OPERATION_CLAIM");
    const each = { ...progress, text: "- 系統紀錄｜系統已執行｜建立預約｜已安排 12/10 15:00「臉部護理」1 位\n- 系統紀錄｜系統已執行｜建立預約｜已安排 12/10 15:00「肩頸按摩」2 位" };
    expect(() => parse("已為您預約12/10 15:00臉部護理2位。", [each])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您預約12/10 15:00肩頸按摩2位。", [each])).not.toBeNull();
    // A partial refund never backs a claim of the full amount (Codex P2).
    const refunded = { ...progress, text: "- 系統紀錄｜系統已執行｜退款紀錄｜已記錄退款 NT$1,500" };
    // The requested amount is in the context (the open request), so only the claim check can stop it.
    const asked = { id: "customer-requests", title: "顧客的需求與處理狀態", url: "", text: "- requestId r1｜OTHER｜申請退費 NT$3,000｜尚未結案" };
    expect(() => parse("已為您退款 NT$3,000。", [refunded, asked])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款 NT$1,500。", [refunded])).not.toBeNull();
    expect(parse("門市已為您退款。", [refunded])).not.toBeNull();
    // Each refund is its own evidence record (Codex P2): one item's amount never backs another item's refund.
    const at = new Date("2026-12-01T02:00:00Z"), after = new Date("2026-12-01T03:00:00Z");
    const done = requestProgress({ summary: "請退款臉部10次課卡 NT$6,200 和身體10次課卡 NT$3,000", createdAt: at },
      [{ kind: "REFUND", amount: 6200, at: after, name: "臉部10次課卡" }, { kind: "REFUND", amount: 3000, at: after, name: "身體10次課卡" }], { purchases: true });
    expect(done.state).toBe("DONE");
    const pairs = { ...progress, text: progressActionLines([done]).join("\n") };
    expect(() => parse("已為您退款臉部10次課卡 NT$3,000。", [pairs])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款臉部10次課卡 NT$6,200。", [pairs])).not.toBeNull();
    // A cancellation's evidence carries its head count (Codex P2): one person cancelled never backs two.
    const party = requestProgress({ summary: "請取消12/10 15:00兩位瑜伽預約", preferredDate: "2026-12-10", people: 2, createdAt: at },
      [{ kind: "SERVICE", name: "瑜伽" }, { kind: "BOOKING", date: "2026-12-10", time: "15:00", people: 1, service: "瑜伽", active: false, cancelled: true,
        createdAt: new Date("2026-11-30T02:00:00Z"), changedAt: after }], { purchases: true });
    expect(party.state).toBe("PARTIAL");
    const oneParty = { ...progress, text: progressActionLines([party]).join("\n") };
    expect(() => parse("已為您取消12/10 15:00兩位瑜伽預約。", [oneParty])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您取消12/10 15:00一位瑜伽預約。", [oneParty])).not.toBeNull();
    // An amount-only refund's evidence still names what was refunded (Codex P2): another item is not backed.
    const plain = requestProgress({ summary: "請退款 NT$3,000", createdAt: at },
      [{ kind: "SERVICE", name: "臉部護理" }, { kind: "SERVICE", name: "肩頸按摩" }, { kind: "REFUND", amount: 3000, at: after, name: "臉部護理" }], { purchases: true });
    expect(plain.state).toBe("DONE");
    const facialRefund = { ...progress, text: progressActionLines([plain]).join("\n") };
    expect(() => parse("已為您退款肩頸按摩 NT$3,000。", [facialRefund])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款臉部護理 NT$3,000。", [facialRefund])).not.toBeNull();
    expect(parse("已為您退款 NT$3,000。", [facialRefund])).not.toBeNull();
    // A short name said on its own beside a longer one is its own claim (Codex P2).
    const aerialOnly = { ...progress, text: "- 系統紀錄｜系統已執行｜建立預約｜已安排 12/10 15:00「空中瑜伽」 1 位\n- 參考（非執行紀錄）｜本店項目｜服務項目｜「瑜伽」「空中瑜伽」" };
    expect(() => parse("已為您預約12/10 15:00瑜伽和空中瑜伽。", [aerialOnly])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您預約12/10 15:00空中瑜伽。", [aerialOnly])).not.toBeNull();
    // A completed reschedule backs its own confirmation, original slot included (Codex P2), and never a booking of
    // the original slot.
    const moved = requestProgress({ summary: "把12/10 14:00的預約改到12/12 16:00", preferredDate: "2026-12-12", createdAt: at },
      [{ kind: "BOOKING", date: "2026-12-12", time: "16:00", people: 1, active: true, cancelled: false, createdAt: after, changedAt: null }], { purchases: true });
    expect(moved.state).toBe("DONE");
    const move = { ...progress, text: progressActionLines([moved]).join("\n") };
    expect(parse("已將12/10 14:00的預約改期到12/12 16:00。", [move])).not.toBeNull();
    expect(() => parse("已為您預約12/10 14:00。", [move])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已將12/10 15:00的預約改期到12/12 16:00。", [move])).toThrow("OPERATION_CLAIM");
    // Its direction and slot pairs too (Codex P2): a reversed or recombined move is not backed.
    expect(() => parse("已將12/12 16:00的預約改期到12/10 14:00。", [move])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已將12/10 16:00的預約改期到12/12 14:00。", [move])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您改期到12/12 16:00。", [move])).not.toBeNull();
    // A claimed number of refunds needs that many refund records (Codex P2).
    const oneOfTwo = requestProgress({ summary: "請退款兩筆各 NT$1,500", createdAt: at }, [{ kind: "REFUND", amount: 1500, at: after }], { purchases: true });
    expect(oneOfTwo.state).toBe("PARTIAL");
    const halfRefund = { ...progress, text: progressActionLines([oneOfTwo]).join("\n") };
    expect(() => parse("已為您退款兩筆各 NT$1,500。", [halfRefund])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款一筆 NT$1,500。", [halfRefund])).not.toBeNull();
    const bothRefunds = requestProgress({ summary: "請退款兩筆各 NT$1,500", createdAt: at },
      [{ kind: "REFUND", amount: 1500, at: after }, { kind: "REFUND", amount: 1500, at: after }], { purchases: true });
    expect(bothRefunds.state).toBe("DONE");
    expect(parse("已為您退款兩筆各 NT$1,500。", [{ ...progress, text: progressActionLines([bothRefunds]).join("\n") }])).not.toBeNull();
    // One refund matched by two requests is still one refund (Codex P2).
    const plainOne = requestProgress({ summary: "請退款 NT$1,500", createdAt: at }, [{ kind: "REFUND", amount: 1500, at: after }], { purchases: true });
    const overlap = { ...progress, text: progressActionLines([oneOfTwo, plainOne]).join("\n") };
    expect(() => parse("已為您退款兩筆各 NT$1,500。", [overlap])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款 NT$1,500。", [overlap])).not.toBeNull();
    // Several refunds in one sentence, each item with its own amount (Codex P2).
    expect(parse("已為您退款臉部10次課卡 NT$6,200 和身體10次課卡 NT$3,000。", [pairs])).not.toBeNull();
    expect(() => parse("已為您退款臉部10次課卡 NT$3,000 和身體10次課卡 NT$6,200。", [pairs])).toThrow("OPERATION_CLAIM");
    // A refund recorded without its item never backs a refund naming one (Codex P2).
    const nameless = requestProgress({ summary: "請退款臉部護理 NT$3,000", createdAt: at },
      [{ kind: "SERVICE", name: "臉部護理" }, { kind: "REFUND", amount: 3000, at: after }], { purchases: true });
    expect(nameless.state).toBe("PARTIAL");
    const namelessRefund = { ...progress, text: progressActionLines([nameless]).join("\n") };
    expect(() => parse("已為您退款臉部護理 NT$3,000。", [namelessRefund])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款 NT$3,000。", [namelessRefund])).not.toBeNull();
    // Each amount's own count in a combined claim (Codex P2): two refunds never back three.
    const two = requestProgress({ summary: "請退款臉部護理 NT$1,500 和肩頸按摩 NT$3,000", createdAt: at },
      [{ kind: "SERVICE", name: "臉部護理" }, { kind: "SERVICE", name: "肩頸按摩" },
        { kind: "REFUND", amount: 1500, at: after, name: "臉部護理" }, { kind: "REFUND", amount: 3000, at: after, name: "肩頸按摩" }], { purchases: true });
    expect(two.state).toBe("DONE");
    const twoRefunds = { ...progress, text: progressActionLines([two]).join("\n") };
    expect(() => parse("已為您退款兩筆臉部護理各 NT$1,500 和一筆肩頸按摩 NT$3,000。", [twoRefunds])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款一筆臉部護理 NT$1,500 和一筆肩頸按摩 NT$3,000。", [twoRefunds])).not.toBeNull();
    // One item named twice, each with its own count, is two refunds (Codex P2).
    const yogaOne = requestProgress({ summary: "請退款晨間瑜伽 NT$3,000", createdAt: at },
      [{ kind: "SERVICE", name: "晨間瑜伽" }, { kind: "REFUND", amount: 3000, at: after, name: "晨間瑜伽" }], { purchases: true });
    const oneYoga = { ...progress, text: progressActionLines([yogaOne]).join("\n") };
    expect(() => parse("已為您退款一筆晨間瑜伽和一筆晨間瑜伽，各 NT$3,000。", [oneYoga])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款一筆晨間瑜伽 NT$3,000。", [oneYoga])).not.toBeNull();
    // A count after its amount is that refund's own (Codex P2): two massage refunds never back a second facial one.
    const three = requestProgress({ summary: "請退款臉部護理 NT$1,500 一筆和肩頸按摩 NT$3,000 兩筆", createdAt: at },
      [{ kind: "SERVICE", name: "臉部護理" }, { kind: "SERVICE", name: "肩頸按摩" }, { kind: "REFUND", amount: 1500, at: after, name: "臉部護理" },
        { kind: "REFUND", amount: 3000, at: after, name: "肩頸按摩" }, { kind: "REFUND", amount: 3000, at: after, name: "肩頸按摩" }], { purchases: true });
    const threeRefunds = { ...progress, text: progressActionLines([three]).join("\n") };
    expect(() => parse("已為您退款臉部護理 NT$1,500 兩筆和肩頸按摩 NT$3,000 一筆。", [threeRefunds])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款臉部護理 NT$1,500 一筆和肩頸按摩 NT$3,000 兩筆。", [threeRefunds])).not.toBeNull();
    // One refund never backs two claims in separate clauses (Codex P2).
    const oneFace = requestProgress({ summary: "請退款臉部護理 NT$3,000", createdAt: at },
      [{ kind: "SERVICE", name: "臉部護理" }, { kind: "REFUND", amount: 3000, at: after, name: "臉部護理" }], { purchases: true });
    const oneFaceLines = { ...progress, text: progressActionLines([oneFace]).join("\n") };
    expect(() => parse("已為您退款一筆臉部護理 NT$3,000，另外已為您退款一筆臉部護理 NT$3,000。", [oneFaceLines])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款一筆臉部護理 NT$3,000。", [oneFaceLines])).not.toBeNull();
    // An explicit count is specific too (Codex P2): 「兩筆」 then 「一筆」 is three refunds.
    expect(() => parse("已為您退款兩筆，另外已為您退款一筆。", [twoRefunds])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款兩筆。", [twoRefunds])).not.toBeNull();
    // One shared 「各」 price for several items: each item its own refund (Codex P2).
    const shared = requestProgress({ summary: "請退款臉部護理和肩頸按摩各 NT$3,000", createdAt: at },
      [{ kind: "SERVICE", name: "臉部護理" }, { kind: "SERVICE", name: "肩頸按摩" },
        { kind: "REFUND", amount: 3000, at: after, name: "臉部護理" }, { kind: "REFUND", amount: 3000, at: after, name: "肩頸按摩" }], { purchases: true });
    expect(shared.state).toBe("DONE");
    const sharedRefunds = { ...progress, text: progressActionLines([shared]).join("\n") };
    expect(parse("已為您退款臉部護理和肩頸按摩，各 NT$3,000。", [sharedRefunds])).not.toBeNull();
    // A count said once for each item (Codex P2): 「各兩筆」 is four refunds, never backed by two.
    expect(() => parse("已為您退款臉部護理和肩頸按摩，各兩筆 NT$3,000。", [sharedRefunds])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款臉部護理和肩頸按摩，各一筆 NT$3,000。", [sharedRefunds])).not.toBeNull();
    // A stated total is exactly the refunds named (Codex P2).
    expect(() => parse("已為您退款臉部護理和肩頸按摩，共三筆 NT$3,000。", [sharedRefunds])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款臉部護理和肩頸按摩，共兩筆，各 NT$3,000。", [sharedRefunds])).not.toBeNull();
    // Packages named per item are still packages (Codex P2).
    expect(() => parse("已為您退款臉部護理10次課卡和肩頸按摩10次課卡，各 NT$3,000。", [sharedRefunds])).toThrow("OPERATION_CLAIM");
    // Evidence order never strips a service out of a known package name (Codex P2).
    const svcOnly = requestProgress({ summary: "請退款臉部護理 NT$1,000", createdAt: at },
      [{ kind: "SERVICE", name: "臉部護理" }, { kind: "REFUND", amount: 1000, at: after, name: "臉部護理" }], { purchases: true });
    const cardOnly = requestProgress({ summary: "請退款臉部護理10次課卡 NT$3,000", createdAt: at },
      [{ kind: "REFUND", amount: 3000, at: after, name: "臉部護理10次課卡" }], { purchases: true });
    expect([svcOnly.state, cardOnly.state]).toEqual(["DONE", "DONE"]);
    for (const order of [[svcOnly, cardOnly], [cardOnly, svcOnly]]) {
      expect(parse("已為您退款臉部護理10次課卡 NT$3,000。", [{ ...progress, text: progressActionLines(order).join("\n") }])).not.toBeNull();
    }
    expect(shared.state).toBe("DONE");
    const sharedTwo = requestProgress({ summary: "請退款臉部護理和肩頸按摩，各兩筆 NT$3,000", createdAt: at },
      [{ kind: "SERVICE", name: "臉部護理" }, { kind: "SERVICE", name: "肩頸按摩" },
        { kind: "REFUND", amount: 3000, at: after, name: "臉部護理" }, { kind: "REFUND", amount: 3000, at: after, name: "肩頸按摩" }], { purchases: true });
    expect(sharedTwo.state).toBe("PARTIAL");
    // A stated total in the request too (Codex P2): two refunds never complete three.
    const threeAll = requestProgress({ summary: "請退款臉部護理和肩頸按摩，共三筆各 NT$3,000", createdAt: at },
      [{ kind: "SERVICE", name: "臉部護理" }, { kind: "SERVICE", name: "肩頸按摩" },
        { kind: "REFUND", amount: 3000, at: after, name: "臉部護理" }, { kind: "REFUND", amount: 3000, at: after, name: "肩頸按摩" }], { purchases: true });
    expect(threeAll.state).toBe("PARTIAL");
    expect(requestProgress({ summary: "請退款臉部護理和肩頸按摩，共三筆各 NT$3,000", createdAt: at },
      [{ kind: "SERVICE", name: "臉部護理" }, { kind: "SERVICE", name: "肩頸按摩" }, { kind: "REFUND", amount: 3000, at: after, name: "臉部護理" },
        { kind: "REFUND", amount: 3000, at: after, name: "肩頸按摩" }, { kind: "REFUND", amount: 3000, at: after, name: "肩頸按摩" }], { purchases: true }).state).toBe("DONE");
    expect(() => parse("已為您退款臉部護理和肩頸按摩，各 NT$3,000。", [facialRefund])).toThrow("OPERATION_CLAIM");
    // The shared price after the comma is still checked (Codex P2): other amounts never back it.
    const other = requestProgress({ summary: "請退款臉部護理 NT$1,500 和肩頸按摩 NT$2,000", createdAt: at },
      [{ kind: "SERVICE", name: "臉部護理" }, { kind: "SERVICE", name: "肩頸按摩" },
        { kind: "REFUND", amount: 1500, at: after, name: "臉部護理" }, { kind: "REFUND", amount: 2000, at: after, name: "肩頸按摩" }], { purchases: true });
    const otherRefunds = { ...progress, text: progressActionLines([other]).join("\n") };
    expect(() => parse("已為您退款臉部護理和肩頸按摩，各 NT$1,500。", [otherRefunds])).toThrow("OPERATION_CLAIM");
    // Each item's own count without amounts (Codex P2): two refunds never back three.
    expect(() => parse("已為您退款兩筆臉部護理和一筆肩頸按摩。", [otherRefunds])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款一筆臉部護理和一筆肩頸按摩。", [otherRefunds])).not.toBeNull();
    // A count after each name is that item's own (Codex P2).
    const oneTwo = requestProgress({ summary: "請退款臉部護理一筆和肩頸按摩兩筆", createdAt: at },
      [{ kind: "SERVICE", name: "臉部護理" }, { kind: "SERVICE", name: "肩頸按摩" }, { kind: "REFUND", amount: 1500, at: after, name: "臉部護理" },
        { kind: "REFUND", amount: 2000, at: after, name: "肩頸按摩" }, { kind: "REFUND", amount: 2000, at: after, name: "肩頸按摩" }], { purchases: true });
    const oneTwoRefunds = { ...progress, text: progressActionLines([oneTwo]).join("\n") };
    expect(() => parse("已為您退款臉部護理兩筆和肩頸按摩一筆。", [oneTwoRefunds])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款臉部護理一筆和肩頸按摩兩筆。", [oneTwoRefunds])).not.toBeNull();
    expect(parse("已為您退款一筆臉部護理和兩筆肩頸按摩。", [oneTwoRefunds])).not.toBeNull();
    // Overlapping names keep each item's own count (Codex P2): 「瑜伽」 is read at its own mention, not inside 「空中瑜伽」.
    const yoga = requestProgress({ summary: "請退款空中瑜伽和瑜伽", createdAt: at },
      [{ kind: "SERVICE", name: "空中瑜伽" }, { kind: "SERVICE", name: "瑜伽" },
        { kind: "REFUND", amount: 1500, at: after, name: "空中瑜伽" }, { kind: "REFUND", amount: 1200, at: after, name: "瑜伽" }], { purchases: true });
    expect(yoga.state).toBe("DONE");
    const yogaRefunds = { ...progress, text: progressActionLines([yoga]).join("\n") };
    expect(() => parse("已為您退款一筆空中瑜伽和兩筆瑜伽。", [yogaRefunds])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已為您退款兩筆空中瑜伽和一筆瑜伽。", [yogaRefunds])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款一筆空中瑜伽和一筆瑜伽。", [yogaRefunds])).not.toBeNull();
    // A package the store's list does not name is still a named item (Codex P2): never backed by another's refund.
    const card = requestProgress({ summary: "請退款臉部10次課卡 NT$3,000", createdAt: at },
      [{ kind: "SERVICE", name: "臉部護理" }, { kind: "SERVICE", name: "肩頸按摩" },
        { kind: "REFUND", amount: 3000, at: after, name: "臉部10次課卡" }], { purchases: true });
    expect(card.state).toBe("DONE");
    const cardRefund = { ...progress, text: progressActionLines([card]).join("\n") };
    expect(() => parse("已為您退款身體10次課卡 NT$3,000。", [cardRefund])).toThrow("OPERATION_CLAIM");
    expect(() => parse("已為您退款年度方案 NT$3,000。", [cardRefund])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款臉部10次課卡 NT$3,000。", [cardRefund])).not.toBeNull();
    // A count after a comma, the amount already named (Codex P2).
    expect(() => parse("已為您退款臉部10次課卡 NT$3,000，共兩筆。", [cardRefund])).toThrow("OPERATION_CLAIM");
    expect(parse("已為您退款 NT$3,000，會退回原信用卡。", [cardRefund])).not.toBeNull();
    // A cancellation asked without a time keeps the cancelled booking's own time (Codex P2).
    const dayOnly = requestProgress({ summary: "請取消12/10的瑜伽預約", preferredDate: "2026-12-10", createdAt: at },
      [{ kind: "SERVICE", name: "瑜伽" }, { kind: "BOOKING", date: "2026-12-10", time: "14:00", people: 1, service: "瑜伽", active: false, cancelled: true,
        createdAt: new Date("2026-11-30T02:00:00Z"), changedAt: after }], { purchases: true });
    expect(dayOnly.state).toBe("DONE");
    const dayCancel = { ...progress, text: progressActionLines([dayOnly]).join("\n") };
    expect(parse("已為您取消12/10 14:00瑜伽預約。", [dayCancel])).not.toBeNull();
    expect(parse("已為您取消12/10瑜伽預約。", [dayCancel])).not.toBeNull();
    expect(() => parse("已為您取消12/10 15:00瑜伽預約。", [dayCancel])).toThrow("OPERATION_CLAIM");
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
