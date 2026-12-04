import { afterEach, describe, expect, it, vi } from "vitest";
import { refreshLiffSession } from "@/lib/liff/session-refresh";

const BRIDGE = "https://liff.line.me/2010761154-duGBs1Ng/provider-join";
function setup(search: string, body: unknown) {
  const replace = vi.fn();
  vi.stubGlobal("window", { location: { search, replace } });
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

  it("never follows it again after returning, nor to anything but a LIFF bridge URL", async () => {
    for (const [search, url] of [["?providerBridge=done", BRIDGE], ["?liff.state=%2F%3FproviderBridge%3Ddone", BRIDGE],
      ["", "https://evil.example/provider-join"], ["", "https://liff.line.me/2010761154-duGBs1Ng/profile"]]) {
      const replace = setup(search, { status: "need_onboarding", displayName: null, providerBridgeUrl: url });
      expect(await refreshLiffSession({ idToken: "t", storeSlug: "zhubei" })).toEqual({ status: "need_onboarding", displayName: null });
      expect(replace).not.toHaveBeenCalled();
    }
  });
});
