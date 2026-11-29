import { expect, it } from "vitest";
import { brandKnowledge } from "@/server/services/brand-ai-knowledge";
import { emptyBrandProfile, parseBrandDialogue } from "@/server/services/brand-ai-dialogue";

const apply = "https://www.steamfoot.com/apply";
const profile = {
  industry: null, staffCount: null, storeCount: null, mode: null, needs: [], plan: null,
};
const parse = (answer: string, sourceIds = ["trial-application"]) =>
  parseBrandDialogue({ action: "answer", answer, sourceIds, profile },
    brandKnowledge("蒸管家申請與公開案例").sources, emptyBrandProfile);

it.each([
  [apply, apply],
  [`**${apply}**`, apply],
  [`[免費體驗](${apply})`, `免費體驗：${apply}`],
  [`**申請網址：${apply}**`, `申請網址：${apply}`],
  [`${apply}.`, apply],
  [`${apply}!`, apply],
])("normalizes LINE presentation while retaining the exact cited URL: %s", (input, output) => {
  expect(parse(input)?.text).toBe(output);
});

it("preserves an approved case query and normalizes multiple links without changing facts", () => {
  const cases = "https://www.steamfoot.com/cases?store=nuanmu";
  expect(parse(`[暖沐](${cases})\n**免費體驗：${apply}**`,
    ["public-cases", "trial-application"])?.text)
    .toBe(`暖沐：${cases}\n免費體驗：${apply}`);
});

it.each([
  "https://www.steamfoot.com.evil.invalid/apply",
  `${apply}/extra.`,
  `${apply}?next=https://evil.invalid`,
  `${apply}#unapproved`,
  "[官方申請](https://evil.invalid/pay)",
  "https://evil.invalid/#https://www.steamfoot.com/apply.",
  "https://www.steamfoot.com/cases",
])("still rejects unknown host/path/query/fragment or an uncited URL: %s", (input) => {
  expect(() => parse(input)).toThrow("UNAPPROVED_URL");
});

it.each([
  ["每**月**NT$1,480。", "MISSING_SUBSCRIPTION_TERM"],
  ["** **", "INVALID_TEXT"],
  ["**每月NT$999，12期。**", "UNAPPROVED_PRICE"],
  ["**會員電話0912345678。**", "PRIVATE_DATA"],
  ["**已為您完成退款。**", "OPERATION_CLAIM"],
  ["**已幫您轉接。**", "UNAVAILABLE_SERVICE_PROMISE"],
])("does not let Markdown normalization bypass factual or safety checks: %s", (input, code) => {
  expect(() => parse(input, ["plan-BASIC"])).toThrow(code);
});
