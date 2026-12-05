import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { isLineAppUserAgent } from "@/lib/liff/line-app-user-agent";

const m = vi.hoisted(() => ({
  effect: undefined as undefined | (() => void | (() => void)),
  inLineApp: false,
  state: vi.fn(), init: vi.fn(), inLine: vi.fn(), token: vi.fn(), lineUa: vi.fn(),
  replace: vi.fn(), fetch: vi.fn(),
}));
vi.mock("react", async () => ({
  ...await vi.importActual<typeof import("react")>("react"),
  useEffect: (effect: () => void | (() => void)) => { m.effect = effect; },
  useState: (initial: unknown) => [initial, m.state],
  useSyncExternalStore: () => m.inLineApp,
}));
vi.mock("@/lib/liff/client", () => ({ initLiff: m.init, isInLineClient: m.inLine, getIDToken: m.token, isLineAppUserAgent: m.lineUa }));
import { PublicTrialLiffBridge } from "@/app/(liff)/liff/public-trial/public-trial-liff-bridge";
import { BookingLineEntry } from "@/components/booking-line-entry";

const UA = {
  line: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.19.0 LIFF",
  lineAndroid: "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 Line/14.19.1/IAB",
  messenger: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/MessengerForiOS;FBAV/480.0;FBLC/zh_TW]",
  facebook: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/480.0;]",
  instagram: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 360.0.0 (iPhone15,2; iOS 18_1; zh_TW)",
  chrome: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  safari: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
};

beforeEach(() => {
  vi.resetAllMocks();
  m.effect = undefined; m.inLineApp = false;
  m.init.mockResolvedValue({ isLoggedIn: () => false, login: vi.fn() });
  m.token.mockReturnValue("test-id-token");
  vi.stubGlobal("window", { location: { origin: "https://preview.example", href: "https://preview.example/s/zhubei/liff/public-trial", search: "", replace: m.replace } });
  vi.stubGlobal("fetch", m.fetch);
});
afterEach(() => vi.unstubAllGlobals());

function bridge(props: Partial<Parameters<typeof PublicTrialLiffBridge>[0]> = {}) {
  renderToStaticMarkup(createElement(PublicTrialLiffBridge, {
    liffId: "test-liff", storeSlug: "zhubei", storeName: "測試門市", contactUrl: "https://line.me/test", ...props,
  }));
  return m.effect?.();
}

describe("LINE app detection", () => {
  it.each([["line", true], ["lineAndroid", true], ["messenger", false], ["facebook", false], ["instagram", false], ["chrome", false], ["safari", false]] as const)(
    "%s → %s", (key, expected) => expect(isLineAppUserAgent(UA[key])).toBe(expected));
});

describe("public trial entry outside the LINE app", () => {
  it.each([
    ["zhubei", undefined, "https://preview.example/pricing/experience/zhubei/book#booking-form"],
    ["hsinchu", undefined, "https://preview.example/pricing/experience/hsinchu/book#booking-form"],
    ["taichung", undefined, "https://preview.example/pricing/experience/taichung/book#booking-form"],
    ["soulife", "/beauty-trial/soulife", "https://preview.example/beauty-trial/soulife#booking-form"],
  ])("%s opens its existing public form without LIFF or LINE login", (storeSlug, bookingPath, expected) => {
    m.lineUa.mockReturnValue(false);
    bridge({ storeSlug, bookingPath, publicFormWithoutLine: true });
    expect(m.replace).toHaveBeenCalledWith(expected);
    expect(m.init).not.toHaveBeenCalled();
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it("inside LINE keeps automatic identity: verifies the token and opens the form with the entry", async () => {
    m.lineUa.mockReturnValue(true); m.inLine.mockReturnValue(true);
    m.init.mockResolvedValue({});
    m.fetch.mockResolvedValue({ json: async () => ({ status: "ok", entry: "verified-entry" }) });
    bridge({ publicFormWithoutLine: true });
    await vi.waitFor(() => expect(m.replace).toHaveBeenCalledWith("https://preview.example/pricing/experience/zhubei/book?entry=verified-entry&lineTrial=1#booking-form"));
    expect(m.init).toHaveBeenCalledWith("test-liff");
  });

  it("a form that requires LINE (fitness) keeps its LINE entry outside the LINE app", async () => {
    m.lineUa.mockReturnValue(false); m.inLine.mockReturnValue(false);
    const login = vi.fn(); m.init.mockResolvedValue({ isLoggedIn: () => false, login });
    bridge({ storeSlug: "ido-banqiao", bookingPath: "/sports-trial/ido-banqiao" });
    await vi.waitFor(() => expect(login).toHaveBeenCalledOnce());
    expect(m.replace).not.toHaveBeenCalled();
  });
});

describe("LINE verification button on public forms", () => {
  const render = (props: Parameters<typeof BookingLineEntry>[0]) => renderToStaticMarkup(createElement(BookingLineEntry, props));
  const liff = "https://liff.line.me/test-trial";

  it("public trial forms hide it outside LINE and keep the official-account link", () => {
    m.inLineApp = false;
    const html = render({ href: liff, friendHref: "https://lin.ee/test", lineAppOnly: true });
    expect(html).not.toContain("使用 LINE 驗證並預約");
    expect(html).not.toContain(liff);
    expect(html).toContain("加入本店官方 LINE");
  });
  it("public trial forms show it inside LINE", () => {
    m.inLineApp = true;
    expect(render({ href: liff, friendHref: "https://lin.ee/test", lineAppOnly: true })).toContain("使用 LINE 驗證並預約");
  });
  it("other pages (member registration) keep the button everywhere", () => {
    m.inLineApp = false;
    expect(render({ href: liff })).toContain("使用 LINE 驗證並預約");
  });
  it("renders nothing outside LINE when only the LINE button was configured", () => {
    m.inLineApp = false;
    expect(render({ href: liff, lineAppOnly: true })).toBe("");
  });
});

describe("wiring", () => {
  const src = (path: string) => readFileSync(path, "utf8");
  it("steamfoot and beauty bridges use their public form outside LINE; fitness and music do not", () => {
    const page = src("src/app/(liff)/liff/public-trial/page.tsx");
    expect(page.match(/publicFormWithoutLine/g)).toHaveLength(1);
    expect(page.indexOf("publicFormWithoutLine")).toBeGreaterThan(page.indexOf('industry !== "beauty" && industry !== "steamfoot"'));
  });
  it("public forms mark the LINE button as LINE-app only", () => {
    expect(src("src/app/pricing/experience/zhubei/book/zhubei-trial-booking-form.tsx")).toContain("lineAppOnly");
    expect(src("src/components/beauty/public-booking-form.tsx")).toContain("lineAppOnly");
    expect(src("src/app/(auth)/register/page.tsx")).not.toContain("lineAppOnly");
  });
  it("the Zhubei marketing CTA uses the public form, not a LIFF URL", () => {
    const landing = src("src/app/experience/zhubei/page.tsx");
    expect(landing).toContain('"/pricing/experience/zhubei/book#booking-form"');
    expect(landing).not.toMatch(/liff\.line\.me|PublicTrialLiffUrl/);
  });
});
