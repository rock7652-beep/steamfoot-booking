// Shared LINE loading animation (Messaging API "Display a loading animation"), used by brand AI and store AI.
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ paused: vi.fn(), blocked: vi.fn(), storeToken: vi.fn(), butlerToken: vi.fn() }));
vi.mock("@/lib/line-delivery-pause", () => ({ isSystemLineDeliveryPaused: m.paused, isLineDeliveryEventCurrent: () => true }));
vi.mock("@/lib/runtime-env", () => ({ isPreviewExternalIntegrationBlocked: m.blocked }));
vi.mock("@/lib/line-config", () => ({
  getLineAccessTokenForStore: m.storeToken, getSteamButlerLineAccessToken: m.butlerToken,
  getLineSecretForStore: () => null, getSteamButlerLineSecret: () => null,
  LINE_SECRET_NOT_CONFIGURED_ERROR: "x", LINE_TOKEN_NOT_CONFIGURED_ERROR: "y",
}));

import { LINE_LOADING_DEFAULT_SECONDS, startLineLoadingAnimation } from "@/lib/line";

// Synthetic one-to-one chat id in LINE's user id format (never a real user).
const USER = `U${"0".repeat(32)}`;
const accepted = () => vi.fn<typeof fetch>(async () => new Response("{}", { status: 202 }));

beforeEach(() => {
  vi.resetAllMocks();
  m.paused.mockReturnValue(false); m.blocked.mockReturnValue(false);
  m.storeToken.mockReturnValue("store-token"); m.butlerToken.mockReturnValue("butler-token");
});

it("calls LINE's loading endpoint with the store token, the user and 20 seconds by default", async () => {
  const fetchImpl = accepted();
  expect(await startLineLoadingAnimation({ storeId: "s1" }, USER, { fetchImpl })).toEqual({ started: true });
  expect(LINE_LOADING_DEFAULT_SECONDS).toBe(20);
  const [url, init] = fetchImpl.mock.calls[0];
  expect(url).toBe("https://api.line.me/v2/bot/chat/loading/start");
  expect(init).toMatchObject({ method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer store-token" } });
  expect(JSON.parse(String(init?.body))).toEqual({ chatId: USER, loadingSeconds: 20 });
  expect(init?.signal).toBeInstanceOf(AbortSignal);
  expect(m.storeToken).toHaveBeenCalledWith("s1");
});

it("the brand AI uses the central Steam Butler account", async () => {
  const fetchImpl = accepted();
  expect(await startLineLoadingAnimation({ steamButler: true }, USER, { fetchImpl })).toEqual({ started: true });
  expect(fetchImpl.mock.calls[0][1]).toMatchObject({ headers: { Authorization: "Bearer butler-token" } });
  expect(m.storeToken).not.toHaveBeenCalled();
});

it("never calls LINE for a group or room id, an invalid duration, the system pause, preview isolation or a missing token", async () => {
  const fetchImpl = accepted();
  expect(await startLineLoadingAnimation({ storeId: "s1" }, `C${"0".repeat(32)}`, { fetchImpl })).toMatchObject({ started: false, reason: "not_one_to_one" });
  expect(await startLineLoadingAnimation({ storeId: "s1" }, `R${"0".repeat(32)}`, { fetchImpl })).toMatchObject({ started: false, reason: "not_one_to_one" });
  for (const loadingSeconds of [0, 3, 61, 12, 20.5]) {
    expect(await startLineLoadingAnimation({ storeId: "s1" }, USER, { fetchImpl, loadingSeconds })).toMatchObject({ reason: "invalid_seconds" });
  }
  m.paused.mockReturnValueOnce(true);
  expect(await startLineLoadingAnimation({ storeId: "s1" }, USER, { fetchImpl })).toMatchObject({ reason: "delivery_paused" });
  m.blocked.mockReturnValueOnce(true);
  expect(await startLineLoadingAnimation({ storeId: "s1" }, USER, { fetchImpl })).toMatchObject({ reason: "preview_blocked" });
  m.storeToken.mockReturnValueOnce(null);
  expect(await startLineLoadingAnimation({ storeId: "s1" }, USER, { fetchImpl })).toMatchObject({ reason: "token_not_configured" });
  expect(fetchImpl).not.toHaveBeenCalled();
});

it("never throws: LINE errors, network failures and timeouts only mean no animation", async () => {
  const rejected = vi.fn<typeof fetch>(async () => new Response('{"message":"bad"}', { status: 400 }));
  expect(await startLineLoadingAnimation({ storeId: "s1" }, USER, { fetchImpl: rejected })).toEqual({ started: false, reason: "line_api_rejected", httpStatus: 400 });
  const down = vi.fn<typeof fetch>(async () => { throw new TypeError("fetch failed"); });
  expect(await startLineLoadingAnimation({ storeId: "s1" }, USER, { fetchImpl: down })).toEqual({ started: false, reason: "network_error" });
  const slow = vi.fn<typeof fetch>((_u, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason))));
  const started = Date.now();
  expect(await startLineLoadingAnimation({ storeId: "s1" }, USER, { fetchImpl: slow, timeoutMs: 50 })).toEqual({ started: false, reason: "network_error" });
  expect(Date.now() - started).toBeLessThan(1_000);
  m.storeToken.mockImplementationOnce(() => { throw Error("config"); });
  expect(await startLineLoadingAnimation({ storeId: "s1" }, USER)).toEqual({ started: false, reason: "network_error" });
});
