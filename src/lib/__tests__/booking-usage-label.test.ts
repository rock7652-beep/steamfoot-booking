import { describe, expect, it } from "vitest";
import { beautyBookingUsageLabel, courseBookingUsageLabel, steamBookingUsageLabel } from "../booking-usage-label";

describe("會員預約使用資訊", () => {
  it("蒸足優先使用預約錢包，並沿用已記錄的消費類型", () => {
    const booking = { bookingType: "PACKAGE_SESSION", isMakeup: false, servicePlan: { name: "直接綁定方案" } };
    expect(steamBookingUsageLabel({ ...booking, customerPlanWallet: { plan: { name: "實際扣堂方案" } } })).toBe("實際扣堂方案");
    expect(steamBookingUsageLabel(booking)).toBe("直接綁定方案");
    expect(steamBookingUsageLabel({ ...booking, isMakeup: true })).toBe("補課");
    expect(steamBookingUsageLabel({ ...booking, bookingType: "SINGLE" })).toBe("單次消費");
    expect(steamBookingUsageLabel({ ...booking, bookingType: "FIRST_TRIAL" })).toBe("體驗");
  });

  it("蒸足同筆多方案依已連結扣堂顯示，排除其他顧客或門市的明細", () => {
    const session = (name: string, customerId = "member", storeId = "store") => ({
      wallet: { customerId, storeId, plan: { name } },
    });
    expect(steamBookingUsageLabel({
      bookingType: "PACKAGE_SESSION", isMakeup: false, customerId: "member", storeId: "store",
      walletSessions: [session("甲方案"), session("乙方案"), session("甲方案"), session("同行人方案", "other"), session("其他門市", "member", "other")],
    })).toBe("甲方案 · 乙方案");
  });

  it("美業依每項服務的綁卡與體驗標記顯示", () => {
    expect(beautyBookingUsageLabel({ cardId: "old", isTrial: false }, "已結束方案")).toBe("已結束方案");
    expect(beautyBookingUsageLabel({ cardId: "missing", isTrial: false })).toBeNull();
    expect(beautyBookingUsageLabel({ cardId: null, isTrial: true })).toBe("體驗");
    expect(beautyBookingUsageLabel({ cardId: null, isTrial: false })).toBe("單次消費");
  });

  it("運動舞蹈與音樂區分綁卡、固定課待扣抵、體驗及補課", () => {
    const booking = { bookingKind: "CARD", openingMakeup: false, planName: "綁定方案" };
    expect(courseBookingUsageLabel(booking)).toBe("綁定方案");
    expect(courseBookingUsageLabel({ ...booking, planName: null })).toBeNull();
    expect(courseBookingUsageLabel({ ...booking, planName: null, bookingKind: "UNPAID" })).toBe("尚未使用方案");
    expect(courseBookingUsageLabel({ ...booking, planName: null, bookingKind: "TRIAL" })).toBe("體驗");
    expect(courseBookingUsageLabel({ ...booking, makeupForBookingId: "original" })).toBe("補課 · 綁定方案");
    expect(courseBookingUsageLabel({ ...booking, openingMakeup: true })).toBe("期初補課（獨立權益）");
    expect(courseBookingUsageLabel({ ...booking, planName: null, bookingKind: "TEACHER_MAKEUP" })).toBe("老師曠課免費補課");
  });
});
