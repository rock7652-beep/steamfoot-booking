import { describe, expect, it } from "vitest";
import { canRelayStoreRequest, STEAMFOOT_CARE_HANDOFF_QUESTION, STORE_REQUEST_AUTHORIZATION_PARAMETER } from "@/server/services/store-ai-care-consent";

describe("durable store relay authorization", () => {
  it("requires the model to distinguish delegation, unfinished work, consent and absence of authorization", () => {
    expect(STORE_REQUEST_AUTHORIZATION_PARAMETER.required).toEqual(["basis", "consentQuote"]);
    expect(STORE_REQUEST_AUTHORIZATION_PARAMETER.properties.basis.enum).toEqual([
      "delegated", "staff_followup", "health_consent", "not_authorized",
    ]);
    for (const a of [undefined, null, {}, [], "delegated", { basis: "not_authorized", consentQuote: null },
      { basis: "other", consentQuote: null }, { basis: "delegated" }, { basis: "delegated", consentQuote: "好" }])
      expect(canRelayStoreRequest(a, "好", "")).toBe(false);
  });

  it("accepts delegated store work including a confirmed earlier request and staff follow-up without a redundant consent prompt", () => {
    for (const basis of ["delegated", "staff_followup"]) {
      expect(canRelayStoreRequest({ basis, consentQuote: null }, "好", "")).toBe(true);
      expect(canRelayStoreRequest({ basis, consentQuote: null }, "請幫我處理", "")).toBe(true);
    }
    expect(canRelayStoreRequest({ basis: "not_authorized", consentQuote: null }, "附近停車方便嗎？", "")).toBe(false);
  });

  it("checks private health sharing evidence against the current customer's own text", () => {
    const question = "我突然單側無力，可以蒸足嗎？";
    for (const consentQuote of [null, "", " ", "同意轉請店長", "突然單側無力", true])
      expect(canRelayStoreRequest({ basis: "health_consent", consentQuote }, question, "")).toBe(false);
    expect(canRelayStoreRequest({ basis: "health_consent", consentQuote: "同意轉請店長回覆" },
      "同意轉請店長回覆我的身體狀況。", "")).toBe(true);
    // Model interprets the meaning of consent in context, e.g. a positive reply to an explicit consent question.
    expect(canRelayStoreRequest({ basis: "health_consent", consentQuote: "好" }, "好", STEAMFOOT_CARE_HANDOFF_QUESTION)).toBe(true);
    expect(canRelayStoreRequest({ basis: "health_consent", consentQuote: "好" }, "好", "")).toBe(false);
    expect(canRelayStoreRequest({ basis: "health_consent", consentQuote: "請店長回覆" },
      "先不要請店長回覆。", STEAMFOOT_CARE_HANDOFF_QUESTION)).toBe(false);
    expect(canRelayStoreRequest({ basis: "health_consent", consentQuote: "突然單側無力" },
      "突然單側無力，請店長回覆我的身體狀況。", "")).toBe(false);
  });
});
