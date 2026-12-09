import { afterEach, describe, expect, it, vi } from "vitest";
import { refreshLiffSession } from "@/lib/liff/session-refresh";

const BRIDGE = "https://liff.line.me/2010761154-duGBs1Ng/provider-join";
const LINE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari Line/15.0.0";
function setup(search: string, body: unknown, store?: Map<string, string>, userAgent = LINE_UA) {
  const replace = vi.fn();
  const sessionStorage = store && { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  vi.stubGlobal("window", { location: { search, replace }, navigator: { userAgent }, ...(sessionStorage ? { sessionStorage } : {}) });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => body })));
  return replace;
}
afterEach(() => vi.unstubAllGlobals());

describe("store-Provider bridge redirect", () => {
  it("follows the bridge once, without showing onboarding", async () => {
    const replace = setup("", { status: "need_onboarding", displayName: null, providerBridgeUrl: BRIDGE });
    let settled = false;
    void refreshLiffSession({ idToken: "t", storeSlug: "zhubei" }).then(() => { settled = true; });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(replace).toHaveBeenCalledWith(BRIDGE);
    expect(settled).toBe(false);
  });

  it("never follows it twice in one browsing session even if the server cookie was dropped", async () => {
    const store = new Map<string, string>();
    let replace = setup("", { status: "need_onboarding", displayName: null, providerBridgeUrl: BRIDGE }, store);
    void refreshLiffSession({ idToken: "t", storeSlug: "zhubei" });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(replace).toHaveBeenCalledTimes(1);
    replace = setup("", { status: "need_onboarding", displayName: null, providerBridgeUrl: BRIDGE }, store);
    expect(await refreshLiffSession({ idToken: "t", storeSlug: "zhubei" })).toEqual({ status: "need_onboarding", displayName: null });
    expect(replace).not.toHaveBeenCalled();
  });

  it("never follows it again after returning, nor to anything but a LIFF bridge URL", async () => {
    for (const [search, url] of [["?providerBridge=done", BRIDGE], ["?liff.state=%2F%3FproviderBridge%3Ddone", BRIDGE],
      ["", "https://evil.example/provider-join"], ["", "https://liff.line.me/2010761154-duGBs1Ng/profile"]]) {
      const replace = setup(search, { status: "need_onboarding", displayName: null, providerBridgeUrl: url });
      expect(await refreshLiffSession({ idToken: "t", storeSlug: "zhubei" })).toEqual({ status: "need_onboarding", displayName: null });
      expect(replace).not.toHaveBeenCalled();
    }
  });

  it("only inside the LINE app (an external browser cannot prove the central login and would hop every time)", async () => {
    const replace = setup("", { status: "need_onboarding", displayName: null, providerBridgeUrl: BRIDGE }, undefined,
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1");
    expect(await refreshLiffSession({ idToken: "t", storeSlug: "zhubei" })).toEqual({ status: "need_onboarding", displayName: null });
    expect(replace).not.toHaveBeenCalled();
  });
});
