import { afterEach, describe, expect, it, vi } from "vitest";

const paused = vi.hoisted(() => ({ value: false, preview: false }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/line-delivery-pause", () => ({ isSystemLineDeliveryPaused: () => paused.value, isLineDeliveryEventCurrent: () => true }));
vi.mock("@/lib/runtime-env", () => ({ isPreviewExternalIntegrationBlocked: () => paused.preview }));
vi.mock("@/lib/line-config", () => ({
  getLineAccessTokenForStore: (storeId: string) => (storeId === "store-warm" ? "store-token" : null),
  getLineSecretForStore: () => null, getSteamButlerLineAccessToken: () => "brand-token", getSteamButlerLineSecret: () => null,
  LINE_SECRET_NOT_CONFIGURED_ERROR: "secret", LINE_TOKEN_NOT_CONFIGURED_ERROR: "token",
}));
vi.mock("@/lib/store-line-config", () => ({ getConfiguredStoreLine: () => null }));
vi.mock("@/lib/preview-line-acceptance", () => ({ allowsPreviewLinePush: () => false }));

import { startLineLoadingAnimation } from "@/lib/line";

const user = `U${"a".repeat(32)}`;

describe("LINE native loading indicator", () => {
  afterEach(() => { paused.value = false; paused.preview = false; });

  it("asks LINE for the store channel's indicator for this one-to-one chat (no message, no quota)", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 202 }));
    expect(await startLineLoadingAnimation({ storeId: "store-warm" }, user, { fetchImpl })).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.line.me/v2/bot/chat/loading/start");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer store-token");
    expect(JSON.parse(String(init?.body))).toEqual({ chatId: user, loadingSeconds: 20 });
  });

  it("uses the brand channel for the brand AI and keeps seconds within LINE's 5–60 steps of 5", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 202 }));
    await startLineLoadingAnimation({ steamButler: true }, user, { fetchImpl, seconds: 23 });
    await startLineLoadingAnimation({ steamButler: true }, user, { fetchImpl, seconds: 999 });
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body)).loadingSeconds).toBe(25);
    expect(JSON.parse(String(fetchImpl.mock.calls[1][1]?.body)).loadingSeconds).toBe(60);
    expect((fetchImpl.mock.calls[0][1]?.headers as Record<string, string>).Authorization).toBe("Bearer brand-token");
  });

  it("never throws and sends nothing when paused, in a blocked preview, unconfigured or not a user chat", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => { throw Error("network"); });
    expect(await startLineLoadingAnimation({ storeId: "store-warm" }, user, { fetchImpl })).toBe(false);
    fetchImpl.mockClear();
    expect(await startLineLoadingAnimation({ storeId: "store-other" }, user, { fetchImpl })).toBe(false);
    expect(await startLineLoadingAnimation({ storeId: "store-warm" }, "C123", { fetchImpl })).toBe(false);
    paused.value = true;
    expect(await startLineLoadingAnimation({ storeId: "store-warm" }, user, { fetchImpl })).toBe(false);
    paused.value = false; paused.preview = true;
    expect(await startLineLoadingAnimation({ storeId: "store-warm" }, user, { fetchImpl })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
