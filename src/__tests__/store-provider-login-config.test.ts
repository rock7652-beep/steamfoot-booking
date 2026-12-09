import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveCentralMemberLiffIdForStore, resolveStoreProviderLogin } from "@/lib/liff/central-member-config";
import { resolvePublicTrialLiffConfig, zhubeiPublicTrialLiffUrl } from "@/lib/liff/public-trial-config";
import { resolveStoreLiffContext } from "@/server/services/store-liff-context";

afterEach(() => vi.unstubAllEnvs());

describe("Zhubei store-Provider LINE Login switch", () => {
  it("is off until the member LIFF id is set: everything stays on the central channel", () => {
    vi.stubEnv("NEXT_PUBLIC_ZHUBEI_MEMBER_LIFF_ID", "");
    expect(resolveStoreProviderLogin("zhubei")).toBeNull();
    expect(resolveCentralMemberLiffIdForStore("zhubei")).toBe("2010761154-duGBs1Ng");
    expect(resolvePublicTrialLiffConfig("zhubei")).toEqual({ liffId: "2010761154-i4DO3oFO", lineLoginChannelId: "2010761154" });
    expect(resolveStoreLiffContext("zhubei").channelId).toBe("2010761154");
  });

  it("switches Zhubei member and trial login to channel 2011147985, reusing the existing trial LIFF", () => {
    vi.stubEnv("NEXT_PUBLIC_ZHUBEI_MEMBER_LIFF_ID", "2011147985-member1");
    expect(resolveCentralMemberLiffIdForStore("zhubei")).toBe("2011147985-member1");
    expect(resolveStoreLiffContext("zhubei")).toMatchObject({ channelId: "2011147985", identityProvider: "line" });
    expect(resolvePublicTrialLiffConfig("zhubei")).toEqual({ liffId: "2011147985-tQ5wrAdH", lineLoginChannelId: "2011147985" });
    expect(zhubeiPublicTrialLiffUrl()).toBe("https://liff.line.me/2011147985-tQ5wrAdH");
    // Other stores are unaffected.
    expect(resolveCentralMemberLiffIdForStore("hsinchu")).toBe("2010761154-SWaHxZqg");
    expect(resolveStoreLiffContext("taichung").channelId).toBe("2010761154");
    expect(resolvePublicTrialLiffConfig("hsinchu")?.lineLoginChannelId).toBe("2010761154");
  });

  it.each(["2010761154-member1", "2011147985-tQ5wrAdH", "member1", "2011147985-"])("ignores a member LIFF id outside the Zhubei Login channel: %s", value => {
    vi.stubEnv("NEXT_PUBLIC_ZHUBEI_MEMBER_LIFF_ID", value);
    expect(resolveStoreProviderLogin("zhubei")).toBeNull();
    expect(resolveCentralMemberLiffIdForStore("zhubei")).toBe("2010761154-duGBs1Ng");
  });
});
