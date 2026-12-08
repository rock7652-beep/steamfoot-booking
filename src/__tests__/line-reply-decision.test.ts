import { describe, expect, it } from "vitest";
import { BRAND_PLAN_COMMAND, isBrandRuleText } from "@/lib/line-reply-decision";

describe("shared LINE reply decision (brand OA)", () => {
  it("the brand's own guidance texts are rule replies, never the brand AI's", () => {
    expect(isBrandRuleText(BRAND_PLAN_COMMAND)).toBe(true);
    expect(isBrandRuleText("我想了解適合我的方案")).toBe(true);
  });
  it("anything else is for the AI (exact texts only, no guessing)", () => {
    for (const text of ["找到適合方案嗎", "我想了解方案", "你好", ""]) expect(isBrandRuleText(text)).toBe(false);
  });
});
