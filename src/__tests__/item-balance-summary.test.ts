import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ItemBalanceSummary } from "@/components/admin/item-balance-summary";

const balance = { remaining: 10, available: 7, cost: 1, unit: "SESSION", planName: "方案" };
it("labels a balance that has not paid for this class yet", () => {
  expect(renderToStaticMarkup(createElement(ItemBalanceSummary, { balance, current: true }))).toContain("目前 10 堂");
  expect(renderToStaticMarkup(createElement(ItemBalanceSummary, { balance }))).not.toContain("目前");
});
