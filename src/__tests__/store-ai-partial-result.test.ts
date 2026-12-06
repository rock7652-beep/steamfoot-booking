import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
import { storeAiToolFact } from "@/server/services/store-ai-tool-facts";
import { storeFallbackReply } from "@/server/services/store-ai-dialogue";

// AI Native Framework B: when a turn ends without a validated answer, the reply is built on the server from the
// tools' structured results only. These lock that previews never read as done and unknown shapes say nothing.
const fact = (tool: string, result: unknown) => storeAiToolFact(tool)!(JSON.stringify(result))?.text || null;

describe("store AI tool facts (partial result)", () => {
  it("states course lookups (P1) from their structured fields", () => {
    expect(fact("get_course_schedule", { date: "2026-12-05", classes: [{ name: "晨間瑜伽", time: "09:00", seatsLeft: 3 }, { name: "肌力循環", time: "19:00", seatsLeft: 0 }] }))
      .toBe("12/5（週六）的課程：09:00 晨間瑜伽（剩 3 位）、19:00 肌力循環（額滿）");
    expect(fact("get_course_schedule", { date: "2026-12-05", classes: [] })).toBe("12/5（週六）沒有開放會員預約的課程");
    expect(fact("get_course_schedule", { error: "DATE_OUT_OF_RANGE" })).toBeNull();
    // M5 K2: the catalog states its class and subject names and only an https trial entry it returned.
    expect(fact("get_course_catalog", { classes: [{ name: "晨間瑜伽" }], subjects: [{ name: "鋼琴" }], firstTrial: { entry: "https://liff.line.me/x/public-trial" } }))
      .toBe("本店近期的課程：晨間瑜伽、鋼琴；首次體驗可由此預約：https://liff.line.me/x/public-trial");
    expect(fact("get_course_catalog", { classes: [], subjects: [{ name: "鋼琴", teachers: ["林老師", 3, "王老師"] }] })).toBe("本店近期的課程：鋼琴（林老師、王老師）");
    expect(fact("get_course_catalog", { classes: [], firstTrial: { available: false } })).toBe("近期沒有開放會員預約的課程");
    expect(fact("get_course_catalog", { classes: [], firstTrial: { entry: "javascript:alert(1)" } })).toBe("近期沒有開放會員預約的課程");
    expect(fact("get_course_catalog", { error: "X" })).toBeNull();
    expect(fact("get_my_course_bookings", { bookings: [] })).toBe("您查詢期間內沒有排定的課程");
    expect(fact("get_my_course_bookings", { bookings: [{ date: "2026-12-05", time: "09:00", className: "晨間瑜伽" }, { date: "2026-12-06", time: "10:00", className: "伸展", learner: "小明" }] }))
      .toBe("您的課程：12/5（週六） 09:00 晨間瑜伽、12/6（週日） 10:00 伸展（小明）");
    // A truncated lookup says more remain and where to continue (Codex #1673).
    expect(fact("get_my_course_bookings", { bookings: [{ date: "2026-12-05", time: "09:00", className: "晨間瑜伽" }], more: true, nextCursor: "1796000000000.b-1" }))
      .toBe("您的課程：12/5（週六） 09:00 晨間瑜伽；之後還有其他課程");
    expect(fact("get_course_schedule", { date: "2026-12-30", classes: [{ name: "晨間瑜伽", time: "09:00", seatsLeft: 3, notOpenYet: true }] }))
      .toBe("12/30（週三）的課程（尚未開放會員預約）：09:00 晨間瑜伽（剩 3 位）");
    expect(fact("get_course_schedule", { date: "2026-12-05", classes: [{ name: "晨間瑜伽", time: "09:00", stopped: true, selfBookable: false }] }))
      .toBe("12/5（週六）的課程：09:00 晨間瑜伽（停課）");
    // A music card not yet activated: validity starts with the first lesson, never the stored placeholder date.
    expect(fact("get_my_course_balance", { cards: [{ plan: "鋼琴 10 堂", unit: "堂", available: 10, heldForUpcomingClasses: 0, expiryDate: "首堂上課起算 120 天" }] }))
      .toBe("您的課程方案：「鋼琴 10 堂」可用 10 堂，使用期限首堂上課起算 120 天");
    expect(fact("get_my_course_balance", { cards: [] })).toBe("您目前沒有有效的課程方案");
    expect(fact("get_my_course_balance", { cards: [{ plan: "團課 12 堂", unit: "堂", available: 6, heldForUpcomingClasses: 1, expiryDate: "2027-02-01" }, { plan: "點數卡", unit: "點", available: 30, heldForUpcomingClasses: 0, expiryDate: "無期限" }] }))
      .toBe("您的課程方案：「團課 12 堂」可用 6 堂（另有 1 堂保留給接下來的課），使用期限至 2027/02/01；「點數卡」可用 30 點，無使用期限");
    // A course store asking for a person without the online support desk: the need was recorded, never a handover.
    expect(fact("request_human_support", { handedOver: false, requestRecorded: true })).toBe("已把您的需求轉給門市人員，門市會再與您聯繫（目前尚未確認結果）");
  });

  it("states lookups from their structured fields", () => {
    expect(fact("get_available_slots", { date: "2026-12-05", weekday: "週六",
      availableSlots: [{ time: "14:00", seatsLeft: 2 }, { time: "16:00", seatsLeft: 1 }] }))
      .toBe("12/5（週六）目前可預約：14:00（剩 2 位）、16:00（剩 1 位）");
    expect(fact("get_available_slots", { date: "2026-12-07", availableSlots: [], note: "公休" })).toBe("12/7（週一）目前沒有可預約的時段");
    expect(fact("get_available_slots", { error: "DATE_OUT_OF_RANGE" })).toBeNull();
    const many = Array.from({ length: 11 }, (_, i) => ({ time: `${String(10 + i).padStart(2, "0")}:00`, seatsLeft: 1 }));
    expect(fact("get_available_slots", { date: "2026-12-05", availableSlots: many })).toMatch(/等 11 個時段$/);

    expect(fact("get_my_bookings", { bookings: [] })).toBe("您 60 天內沒有尚未完成的預約");
    expect(fact("get_my_bookings", { bookings: [{ bookingId: "b1", date: "2026-12-05", time: "14:00", people: 2 }] }))
      .toBe("您 60 天內的預約：12/5（週六） 14:00（2 位）");

    // The 12/2 production case: the plan facts the customer asked for are stated even if the answer failed validation.
    expect(fact("get_my_entitlements", {
      plans: [{ plan: "22堂課卡", remainingSessions: 20, totalSessions: 22, expiryDate: "2027-08-27" },
        { plan: "體驗", remainingSessions: 1, totalSessions: 3, expiryDate: "無期限" }],
      makeupCredits: { count: 2, earliestExpiry: "2026-12-08" },
    })).toBe("您的方案：「22堂課卡」剩 20 堂（共 22 堂），使用期限至 2027/08/27；「體驗」剩 1 堂（共 3 堂），無使用期限；可用補課券 2 張，最早 2026/12/08 到期");
    expect(fact("get_my_entitlements", { plans: [], makeupCredits: { count: 0, earliestExpiry: null } })).toBe("您目前沒有可使用的方案堂數");
  });

  it("an operation is done only when its own result says executed; previews and failures never read as done", () => {
    expect(fact("book_appointment", { executed: true, bookingId: "b", date: "2026-12-05", time: "14:00", people: 2 })).toBe("已為您預約 12/5（週六） 14:00，2 位");
    expect(fact("book_appointment", { executed: false, preview: true, date: "2026-12-05", time: "14:00", people: 2 })).toBeNull();
    expect(fact("book_appointment", { executed: false, error: "SLOT_NOT_AVAILABLE", date: "2026-12-05", time: "14:00" })).toBeNull();
    expect(fact("book_appointment", { executed: false, needsCustomerConfirmation: true, date: "2026-12-05", time: "14:00", people: 1 }))
      .toBe("12/5（週六） 14:00（1 位）的預約，尚未處理，需要您確認後才會執行");
    // The consequence the tool reports is part of the confirmation (Codex P2).
    const reason = "開始前 12 小時內的異動之後無法免費取消，請顧客確認後再執行";
    expect(fact("book_appointment", { executed: false, needsCustomerConfirmation: true, date: "2026-12-05", time: "14:00", people: 1, reason }))
      .toBe("12/5（週六） 14:00（1 位）的預約，尚未處理，需要您確認後才會執行（開始前 12 小時內的異動之後無法免費取消）");
    expect(fact("reschedule_booking", { executed: false, needsCustomerConfirmation: true, to: { date: "2026-12-06", time: "10:00" }, reason }))
      .toContain("無法免費取消");
    expect(fact("change_booking_people", { executed: false, needsCustomerConfirmation: true, date: "2026-12-05", time: "14:00", from: 1, to: 2, reason }))
      .toContain("無法免費取消");

    expect(fact("reschedule_booking", { executed: true, from: { date: "2026-12-05", time: "14:00" }, to: { date: "2026-12-06", time: "10:00" } }))
      .toBe("已將您的預約改到 12/6（週日） 10:00");
    expect(fact("reschedule_booking", { executed: false, bookingChanged: false, managerNotified: true, to: { date: "2026-12-06", time: "10:00" } }))
      .toBe("已通知店長：您想改到 12/6（週日） 10:00，原預約目前維持不變，店長確認後會回覆您");
    expect(fact("reschedule_booking", { executed: false, preview: true, wouldNotifyManager: true, to: { date: "2026-12-06", time: "10:00" } })).toBeNull();
    expect(fact("reschedule_booking", { executed: false, managerNotified: false, to: { date: "2026-12-06", time: "10:00" } })).toBeNull();

    expect(fact("report_cannot_attend", { executed: true, date: "2026-12-05", time: "14:00", outcome: "取消預約，不扣堂" }))
      .toBe("已為您處理 12/5（週六） 14:00 的預約：取消預約，不扣堂");
    expect(fact("report_cannot_attend", { executed: false, error: "ALREADY_PROCESSED", status: "CANCELLED" })).toBeNull();
    // A makeup booking marked no-show issues no new makeup credit, whatever the store's general policy text says (Codex P2).
    const makeup = { date: "2026-12-05", time: "14:00", action: "NO_SHOW_MAKEUP", makeupBooking: true,
      outcome: "依門市規則記為未到並扣堂，發放 10 天補課券", note: "補課預約未到不會再發放補課券" };
    for (const result of [{ executed: true, ...makeup }, { executed: false, needsCustomerConfirmation: true, ...makeup }]) {
      expect(fact("report_cannot_attend", result)).toContain("補課預約未到不會再發放補課券");
      expect(fact("report_cannot_attend", result)).not.toContain("發放 10 天補課券");
    }
    expect(fact("report_cannot_attend", { executed: false, needsCustomerConfirmation: true, date: "2026-12-05", time: "14:00", outcome: "依門市規則記為未到並扣堂" }))
      .toContain("尚未處理，需要您確認");
    expect(fact("report_cannot_attend", { executed: false, action: "NOTIFY_MANAGER", managerNotified: true, date: "2026-12-07", time: "14:00" }))
      .toBe("已通知店長：您無法前來 12/7（週一） 14:00 的預約，原預約目前維持不變，店長確認後會回覆您");
    expect(fact("report_cannot_attend", { executed: false, managerNotified: true, absent: 1, date: "2026-12-05", time: "14:00" }))
      .toBe("已通知店長：12/5（週六） 14:00 的預約有 1 位無法前來，原預約目前維持不變");

    expect(fact("change_booking_people", { executed: true, date: "2026-12-05", time: "14:00", from: 2, to: 3 })).toBe("已將 12/5（週六） 14:00 的預約調整為 3 位");
    expect(fact("move_some_people", { executed: true, to: { date: "2026-12-06", time: "10:00" }, moving: 1, staying: 1 }))
      .toBe("已將 1 位改到 12/6（週日） 10:00，其餘 1 位維持原時段");
    expect(fact("move_some_people", { executed: false, error: "FAILED", to: { date: "2026-12-06", time: "10:00" }, moving: 1 })).toBeNull();
  });

  it("requests to the store are stated only from their own recorded or notified result", () => {
    expect(fact("request_human_support", { handedOver: true })).toContain("已幫您轉給門市人員");
    expect(fact("request_human_support", { handedOver: false })).toBeNull();
    expect(fact("relay_customer_request", { requestRecorded: true, managerNotified: false })).toContain("目前尚未確認結果");
    expect(fact("relay_customer_request", { requestRecorded: false, error: "FAILED" })).toBeNull();
    expect(fact("request_booking_change", { bookingChanged: false, managerNotified: false })).toBeNull();
    expect(fact("report_late_arrival", { managerNotified: true, slotTime: "14:00" })).toBe("已通知門市您會晚到，原預約 14:00 維持不變");
  });

  it("knowledge reads and unknown tools have no summary; malformed results say nothing", () => {
    expect(storeAiToolFact("get_store_knowledge")).toBeUndefined();
    expect(storeAiToolFact("unknown_tool")).toBeUndefined();
    expect(storeAiToolFact("get_my_bookings")!("not json")).toBeNull();
    // A fact about one booking carries its id and whether the change completed (used to drop superseded notices).
    expect(storeAiToolFact("reschedule_booking")!(JSON.stringify({ executed: true, bookingId: "b1", to: { date: "2026-12-06", time: "10:00" } })))
      .toMatchObject({ subject: "booking:b1", done: true });
    expect(storeAiToolFact("request_booking_change")!(JSON.stringify({ bookingId: "b1", bookingChanged: false, managerNotified: true })))
      .toMatchObject({ subject: "booking:b1", done: false });
    expect(storeAiToolFact("get_my_bookings")!(JSON.stringify({ bookings: [] }))).not.toHaveProperty("subject");
    // A refusal changes nothing (lookups stay valid); a completed change without wordable fields still counts as a change.
    expect(storeAiToolFact("book_appointment")!(JSON.stringify({ executed: false, error: "ALREADY_BOOKED", bookingId: "b1" }))).toBeNull();
    expect(storeAiToolFact("book_appointment")!(JSON.stringify({ executed: true }))).toEqual({ text: "", done: true });
    // A booking that may have committed (the booking flow's uncertain status) or an unexpected error is uncertain (Codex P2).
    expect(storeAiToolFact("book_appointment")!(JSON.stringify({ executed: false, error: "service_unavailable" }))).toEqual({ text: "", uncertain: true });
    expect(storeAiToolFact("change_booking_people")!(JSON.stringify({ executed: false, error: "CONFLICT" }))).toEqual({ text: "", uncertain: true });
    expect(storeAiToolFact("book_appointment")!("not json")).toEqual({ text: "", uncertain: true });
    // Definitive refusals keep the lookups: nothing changed.
    for (const error of ["slot_full", "SLOT_NOT_AVAILABLE", "INSUFFICIENT_ENTITLEMENT"])
      expect(storeAiToolFact("book_appointment")!(JSON.stringify({ executed: false, error }))).toBeNull();
    expect(storeAiToolFact("relay_customer_request")!(JSON.stringify({ requestRecorded: false, error: "FAILED" }))).toBeNull();
    expect(storeAiToolFact("get_my_bookings")!("[]")).toBeNull();
    expect(fact("get_my_entitlements", { plans: "x" })).toBeNull();
  });
});

// P4-1: 美業 lookups also leave what they established when the final answer fails (Codex #1694).
describe("美業 lookup facts (partial result)", () => {
  it("states available times, bookings and plans from their structured fields", () => {
    expect(fact("get_beauty_available_times", { date: "2026-12-05", weekday: "六", service: "臉部保養", technician: "不指定", availableTimes: ["10:00", "13:30"] }))
      .toBe("12/5（週六）臉部保養目前可預約：10:00、13:30");
    expect(fact("get_beauty_available_times", { date: "2026-12-05", service: "臉部保養", firstTrial: true, technician: "小美", availableTimes: [], note: "當日沒有可預約時間" }))
      .toBe("12/5（週六）臉部保養（首次體驗），小美目前沒有可預約的時間");
    expect(fact("get_beauty_available_times", { error: "SERVICE_NOT_FOUND", services: ["臉部保養"] })).toBeNull();
    // An add-on choice still needed is not a list of times.
    expect(fact("get_beauty_available_times", { date: "2026-12-05", service: "臉部保養", error: "ADD_ON_CHOICE_NEEDED" })).toBeNull();
    expect(fact("get_my_beauty_bookings", { bookings: [] })).toBe("您目前沒有尚未開始的預約");
    expect(fact("get_my_beauty_bookings", { bookings: [{ bookingId: "b1", date: "2026-12-05", time: "10:00", service: "臉部保養" },
      { bookingId: "b2", date: "2026-12-05", time: "10:00", service: "肩頸舒壓", person: "小華" }], more: true }))
      .toBe("您的預約：12/5（週六） 10:00 臉部保養、12/5（週六） 10:00 肩頸舒壓（小華）；之後還有其他預約");
    expect(fact("get_my_beauty_plans", { plans: [], note: "目前沒有有效方案" })).toBe("您目前沒有有效的方案");
    expect(fact("get_my_beauty_plans", { plans: [{ plan: "臉部 10 次", remaining: 6, heldForUpcomingBookings: 1, available: 5, expiryDate: "2027-03-01" }], morePlans: true }))
      .toBe("您的方案：「臉部 10 次」可用 5 次（另有 1 次保留給接下來的預約），使用期限至 2027/03/01；另有其他方案");
    expect(fact("get_my_beauty_plans", { error: "MEMBER_PORTAL_UNAVAILABLE" })).toBeNull();
  });

  it("states 美業 reschedule times, and a refusal before booking marks nothing uncertain (P4-2)", () => {
    expect(fact("get_beauty_reschedule_times", { bookingId: "b1", service: "臉部保養", from: { date: "2026-12-05", weekday: "六", time: "10:00" }, date: "2026-12-06", availableTimes: ["11:00", "14:00"] }))
      .toBe("12/5（週六） 10:00 臉部保養 的預約在 12/6（週日）可改到：11:00、14:00");
    expect(fact("get_beauty_reschedule_times", { error: "BOOKING_NOT_FOUND" })).toBeNull();
    for (const error of ["PLAN_REQUIRED", "TRIAL_NOT_OFFERED", "TECHNICIAN_AMBIGUOUS", "ADD_ON_CHOICE_NEEDED", "MEMBER_PORTAL_UNAVAILABLE"])
      expect(storeAiToolFact("book_appointment")!(JSON.stringify({ executed: false, error, date: "2026-12-05", time: "10:00" }))?.uncertain).toBeUndefined();
    expect(fact("book_appointment", { executed: true, bookingId: "b9", date: "2026-12-05", time: "10:00", service: "臉部保養", firstTrial: true }))
      .toBe("已為您預約 12/5（週六） 10:00");
  });

  it("a successful lookup is kept when the final answer fails", () => {
    const facts = [fact("get_my_beauty_plans", { plans: [{ plan: "臉部 10 次", remaining: 6, heldForUpcomingBookings: 0, available: 6, expiryDate: "2027-03-01" }] })!];
    expect(storeFallbackReply([], true, facts)).toContain("・您的方案：「臉部 10 次」可用 6 次，使用期限至 2027/03/01");
  });
});

describe("store reply with a partial result", () => {
  it("lists the facts, then says honestly that the rest was not completed", () => {
    const text = storeFallbackReply([], true, ["您的方案：「22堂課卡」剩 20 堂"]);
    expect(text).toBe("這次先幫您確認到：\n・您的方案：「22堂課卡」剩 20 堂\n其他部分這次沒能完整回覆，可以再問我一次；需要的話也可以跟我說「找真人」。");
    expect(text).not.toMatch(/已為您處理完成|需要再確認/);
  });

  it("after a handover the rest is left to the store; a refused handover is not offered again", () => {
    expect(storeFallbackReply([JSON.stringify({ handedOver: true })], true, ["已幫您轉給門市人員，門市人員會接手這段對話"]))
      .toMatch(/門市人員接手後會協助您。$/);
    expect(storeFallbackReply([JSON.stringify({ handedOver: false })], true, ["您 60 天內沒有尚未完成的預約"])).not.toContain("找真人");
    expect(storeFallbackReply([], false, ["您 60 天內沒有尚未完成的預約"])).toContain("直接聯繫門市");
  });

  it("after a relay the rest is left to the store's follow-up (M5 K2)", () => {
    expect(storeFallbackReply([JSON.stringify({ requestRecorded: true })], false, ["已把您的需求轉給門市，門市確認後會再與您聯繫（目前尚未確認結果）", "本店近期的課程：鋼琴（林老師）"]))
      .toBe("這次先幫您確認到：\n・已把您的需求轉給門市，門市確認後會再與您聯繫（目前尚未確認結果）\n・本店近期的課程：鋼琴（林老師）\n其他部分門市確認後會再與您聯繫。");
  });

  it("without facts the earlier fallback is unchanged", () => {
    expect(storeFallbackReply([JSON.stringify({ executed: true })], true)).toContain("已為您處理完成");
    expect(storeFallbackReply([], true, [])).toContain("找真人");
  });
});
