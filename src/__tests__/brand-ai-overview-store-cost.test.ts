import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@/app/(dashboard)/dashboard/settings/brand-ai/brand-ai-switch", () => ({ BrandAiSwitch: "span" }));
vi.mock("@/app/(dashboard)/dashboard/settings/brand-ai/brand-ai-control-state", () => ({
  BrandAiControlProvider: ({ children }: { children: React.ReactNode }) => children, BrandAiStatusText: "span", BrandAiLastChange: "span", BrandAiAuditList: "ul" }));
import { BrandAiOverview, type BrandAiOverviewProps } from "@/app/(dashboard)/dashboard/settings/brand-ai/brand-ai-overview";

beforeEach(() => vi.stubGlobal("React", React));
const usage = { events: 0, firstCalls: 0, repairCalls: 0, answered: 0, handoff: 0, errored: 0, noModelCall: 0, repairedAnswers: 0, inputTokens: 0,
  outputTokens: 0, latency: { avgMs: null, p50Ms: null, p90Ms: null }, estimatedMicros: 0, unpricedEvents: 0, byModel: [], byDay: [] };
const props = (extra: Partial<BrandAiOverviewProps>): BrandAiOverviewProps => ({
  state: "on" as BrandAiOverviewProps["state"], hqEnabled: true, deployment: { deploymentEnabled: true, limits: { daily: 500 } } as unknown as BrandAiOverviewProps["deployment"],
  live: { todayCalls: 0, activeLeases: 0, lastAnswerAt: null }, usage, unsent: { total: 0, byReason: [], recent: [] },
  range: { startDate: "2026-12-05", endDate: "2026-12-05", preset: "today" }, controlUpdatedAt: null, audits: [],
  storeTrials: [{ storeId: "a", store: "暖暖蒸足", channel: "LINE", models: ["gpt-6.2-sol（low）"], turns: 3, calls: 4, inputTokens: 20000, outputTokens: 200,
    cachedTokens: 15000, cacheWriteTokens: 2000, estimatedMicros: 12345 }], ...extra });

it("shows each store's model and reasoning level, cache reads and writes, and today's spend against the daily cap", () => {
  const html = renderToStaticMarkup(React.createElement(BrandAiOverview, props({ storeBudget: { limitMicros: 1_000_000,
    stores: [{ storeId: "a", store: "暖暖蒸足", micros: 850_000 }, { storeId: "b", store: "竹北運動", micros: 10_000 }] } })));
  expect(html).toContain("gpt-6.2-sol（low）");
  expect(html).toContain("15,000／2,000");
  expect(html).toContain("讀取 75%");
  expect(html).toContain("今日門市 AI 費用（每店每日上限 US$1.0000）");
  // 80% of the cap or more is flagged.
  expect(html).toMatch(/text-red-700[^>]*>US\$0\.8500（85%）/);
  expect(html).toMatch(/class="tabular-nums ">US\$0\.0100（1%）/);
  expect(html).toContain("不是 OpenAI 帳單");
});

it("says when today's spend could not be read, and when there is none", () => {
  expect(renderToStaticMarkup(React.createElement(BrandAiOverview, props({ storeBudget: null })))).toContain("今日費用暫時無法取得");
  expect(renderToStaticMarkup(React.createElement(BrandAiOverview, props({ storeBudget: { limitMicros: 1_000_000, stores: [] } })))).toContain("今日尚無門市 AI 費用");
});
