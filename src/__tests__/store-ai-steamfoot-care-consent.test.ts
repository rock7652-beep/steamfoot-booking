import { describe, expect, it } from "vitest";
import { isSteamfootCareTurn, STEAMFOOT_CARE_CHECK_IN, STEAMFOOT_CARE_HANDOFF_QUESTION, steamfootCareCanShare } from "@/server/services/store-ai-care-consent";

describe("steamfoot care handoff consent", () => {
  it.each(["昨晚一直睡不著", "睡眠普通，先不用請店長聯繫", "身體不舒服"])("keeps unshared care feedback in chat: %s", (text) => {
    expect(steamfootCareCanShare(text, "")).toBe(false);
  });

  it("continues the check-in without treating a short wellbeing answer as consent", () => {
    expect(isSteamfootCareTurn("還可以", STEAMFOOT_CARE_CHECK_IN)).toBe(true);
    expect(steamfootCareCanShare("還可以", STEAMFOOT_CARE_CHECK_IN)).toBe(false);
    expect(steamfootCareCanShare("好", STEAMFOOT_CARE_CHECK_IN)).toBe(false);
    expect(steamfootCareCanShare("好", STEAMFOOT_CARE_HANDOFF_QUESTION)).toBe(true);
  });

  it("accepts affirmative consent only for a matching offer", () => {
    expect(steamfootCareCanShare("好👌", STEAMFOOT_CARE_HANDOFF_QUESTION)).toBe(true);
    expect(steamfootCareCanShare("先不要", STEAMFOOT_CARE_HANDOFF_QUESTION)).toBe(false);
    expect(steamfootCareCanShare("我再想想", STEAMFOOT_CARE_HANDOFF_QUESTION)).toBe(false);
    expect(steamfootCareCanShare("昨晚睡不著，麻煩店長聯繫我", "")).toBe(true);
    expect(steamfootCareCanShare("想預約明天 11:00", "明天要幾位呢？")).toBe(true);
  });
});
