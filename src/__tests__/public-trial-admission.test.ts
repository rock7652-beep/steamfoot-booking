import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { STEAMFOOT_ADMISSION } from "@/lib/steamfoot-trial-faq";
import StorePage from "@/app/pricing/experience/[storeSlug]/book/page";
import ZhubeiPage from "@/app/pricing/experience/zhubei/book/page";

vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/lib/store-resolver", () => ({ resolveStorePresentation: async (slug: string) =>
  ({ slug, address: "測試門市", mapUrl: "#map", contactUrl: "#line" }) }));
vi.mock("@/lib/customer-facing-store-name", () => ({ getCustomerFacingStoreName: () => "測試店" }));
vi.mock("@/server/actions/public-trial-booking", () => ({}));
vi.mock("@/components/booking-line-entry", () => ({ BookingLineEntry: () => null }));
vi.mock("@/components/add-ons/customer-booking-goods", () => ({ CustomerBookingGoodsField: () => null }));
vi.mock("@/lib/customer-booking-goods", () => ({ bookingGoodsTotal: () => 0 }));
vi.mock("@/hooks/use-steam-booking-cutoff", () => ({ useSteamBookingCutoff: () => false }));
vi.mock("@/lib/liff/public-trial-config", () => ({ resolvePublicTrialLiffConfig: () => null, zhubeiPublicTrialLiffUrl: () => "#line" }));

const chrome = "/usr/bin/google-chrome";
const nodeRequire = createRequire(join(process.cwd(), "package.json"));
let browser: import("playwright").Browser | undefined;
let css = "";
beforeAll(async () => {
  vi.stubGlobal("React", React);
  if (!existsSync(chrome)) {
    if (process.env.GITHUB_ACTIONS === "true" && process.env.RUNNER_OS === "Linux") throw new Error("Chrome unavailable for trial preview");
    return;
  }
  const from = join(process.cwd(), "src/app/globals.css");
  const tailwind = nodeRequire("@tailwindcss/postcss");
  css = (await nodeRequire("postcss")([tailwind({ base: join(process.cwd(), "src/app/pricing/experience") })])
    .process(readFileSync(from, "utf8"), { from })).css;
  browser = await nodeRequire("playwright").chromium.launch({ executablePath: chrome });
}, 60000);
afterAll(async () => { await browser?.close(); vi.unstubAllGlobals(); });

it.each(["zhubei", "taichung", "hsinchu"])("renders the same admission policy twice in %s", async storeSlug => {
  const searchParams = Promise.resolve({});
  const element = storeSlug === "zhubei" ? await ZhubeiPage({ searchParams })
    : await StorePage({ params: Promise.resolve({ storeSlug }), searchParams });
  const html = renderToStaticMarkup(element);
  expect(html.split(STEAMFOOT_ADMISSION)).toHaveLength(3);
  expect(html).not.toMatch(/主動告知門市|請於預約前先聯繫|近期接受手術|腳部有傷口、破皮|如有懷孕、慢性病/);
  expect(html).toContain("立即停止並告知現場人員");
  if (!browser) return;
  const page = await browser.newPage();
  try {
    await page.route("**/*", route => route.abort());
    await page.setContent(html);
    await page.addStyleTag({ content: css });
    const notice = page.locator('section[aria-labelledby="trial-notice-title"]');
    const faq = page.locator("details").filter({ hasText: STEAMFOOT_ADMISSION });
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await faq.locator("summary").click({ timeout: 3000 });
      for (const block of [notice, faq]) {
        expect(await block.innerText()).toContain(STEAMFOOT_ADMISSION);
        expect(await block.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1)).toBe(true);
      }
      const checkbox = notice.getByRole("checkbox");
      await checkbox.check({ timeout: 3000 });
      await checkbox.uncheck({ timeout: 3000 });
      await faq.locator("summary").click({ timeout: 3000 });
    }
    console.info("Public trial preview passed", storeSlug, "375/768/1440");
  } finally { await page.close(); }
}, 30000);

it("keeps the companion notice free of extra approval requirements", () => {
  const form = readFileSync(join(process.cwd(), "src/app/pricing/experience/zhubei/book/zhubei-trial-booking-form.tsx"), "utf8");
  expect(form).toContain("轉告同行者");
  expect(form).not.toContain("都需事先告知");
});
