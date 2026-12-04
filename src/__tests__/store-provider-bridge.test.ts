import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mockVerify = vi.hoisted(() => vi.fn());
const mockStore = vi.hoisted(() => vi.fn());
const mockCustomer = vi.hoisted(() => vi.fn());
vi.mock("@/lib/liff/verify-id-token", () => ({ verifyLiffIdToken: mockVerify }));
vi.mock("@/lib/store-resolver", () => ({ resolveStoreBySlug: mockStore }));
vi.mock("@/server/services/verified-line-customer", () => ({ resolveVerifiedLineCustomer: mockCustomer }));
const mockRecovery = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => false));
vi.mock("@/server/services/liff-login-recovery", () => ({ completeApprovedLiffLoginRecovery: mockRecovery }));

import { issueProviderBridgeProof, readProviderBridgeProof } from "@/server/services/store-provider-bridge";
import { POST } from "@/app/api/liff/provider-bridge/route";
import { publicTrialPrimaryIntent } from "@/lib/liff/public-trial-intent";

const STORE = { id: "store-zhubei", slug: "zhubei" };
const post = (headers: Record<string, string>, body: unknown = { idToken: "central-tok", storeSlug: "zhubei" }) =>
  POST(new Request("https://www.steamfoot.com/api/liff/provider-bridge", { method: "POST", headers, body: JSON.stringify(body) }));
const sameOrigin = { "Content-Type": "application/json", "sec-fetch-site": "same-origin" };

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "test-secret");
  vi.stubEnv("NEXT_PUBLIC_ZHUBEI_MEMBER_LIFF_ID", "2011147985-FEmlGbUf");
  mockVerify.mockReset(); mockStore.mockReset(); mockCustomer.mockReset();
  mockStore.mockResolvedValue(STORE);
  mockVerify.mockResolvedValue({ lineUserId: "U" + "c".repeat(32), channelId: "2010761154" });
});
afterEach(() => vi.unstubAllEnvs());

describe("store-Provider bridge proof", () => {
  it("is bound to the store, expires after 10 minutes and cannot be altered", () => {
    const now = Date.UTC(2026, 11, 4, 3, 0, 0);
    const proof = issueProviderBridgeProof({ storeId: STORE.id, userId: "member", now })!;
    expect(readProviderBridgeProof(proof, STORE.id, now)).toEqual({ userId: "member" });
    expect(readProviderBridgeProof(proof, "other-store", now)).toBeNull();
    expect(readProviderBridgeProof(proof, STORE.id, now + 11 * 60_000)).toBeNull();
    const [body, mac] = proof.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), u: "attacker" })).toString("base64url");
    expect(readProviderBridgeProof(`${forged}.${mac}`, STORE.id, now)).toBeNull();
    vi.stubEnv("AUTH_SECRET", "another-secret");
    vi.stubEnv("NEXTAUTH_SECRET", "");
    expect(readProviderBridgeProof(proof, STORE.id, now)).toBeNull();
  });
});

describe("POST /api/liff/provider-bridge", () => {
  it("verifies the central LINE login and leaves an HttpOnly proof only for an existing active member", async () => {
    mockCustomer.mockResolvedValue({ id: "c", userId: "member", user: { status: "ACTIVE" } });
    const res = await post(sameOrigin);
    expect(await res.json()).toEqual({ status: "done" });
    expect(mockVerify).toHaveBeenCalledWith("central-tok", "2010761154");
    expect(mockCustomer).toHaveBeenCalledWith(STORE.id, "U" + "c".repeat(32), { identityProvider: "line" });
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^sf_provider_bridge=[^;]+; Path=\/api\/liff; Max-Age=600; HttpOnly; SameSite=Lax/);
    expect(readProviderBridgeProof(decodeURIComponent(cookie.split(";")[0].split("=")[1]), STORE.id)).toEqual({ userId: "member" });
  });

  it("completes a staff-approved central login request first, then proves that member", async () => {
    mockCustomer.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "c", userId: "recovered", user: { status: "ACTIVE" } });
    mockRecovery.mockResolvedValueOnce(true);
    const res = await post(sameOrigin);
    expect(mockRecovery).toHaveBeenCalledWith(STORE.id, "U" + "c".repeat(32), "2010761154");
    expect(readProviderBridgeProof(res.headers.get("set-cookie")!.split(";")[0].split("=")[1], STORE.id)).toEqual({ userId: "recovered" });
  });

  it("leaves nothing for a non-member, an inactive account or a failed verification", async () => {
    mockCustomer.mockResolvedValueOnce(null);
    expect((await post(sameOrigin)).headers.get("set-cookie")).toBeNull();
    mockCustomer.mockResolvedValueOnce({ id: "c", userId: "member", user: { status: "SUSPENDED" } });
    expect((await post(sameOrigin)).headers.get("set-cookie")).toBeNull();
    mockCustomer.mockResolvedValueOnce({ id: "c", userId: null, user: null });
    expect((await post(sameOrigin)).headers.get("set-cookie")).toBeNull();
    mockVerify.mockRejectedValueOnce(new Error("aud mismatch"));
    expect((await post(sameOrigin)).headers.get("set-cookie")).toBeNull();
  });

  it("refuses cross-site, header-less and non-JSON requests, and stores that are not switched on", async () => {
    for (const headers of <Record<string, string>[]>[
      { "Content-Type": "application/json", "sec-fetch-site": "cross-site" },
      { "Content-Type": "application/json" },
      { "Content-Type": "text/plain", "sec-fetch-site": "same-origin" },
    ]) expect((await post(headers)).status).toBe(403);
    expect((await post(sameOrigin, { idToken: "t", storeSlug: "hsinchu" })).status).toBe(404);
    vi.stubEnv("NEXT_PUBLIC_ZHUBEI_MEMBER_LIFF_ID", "");
    expect((await post(sameOrigin)).status).toBe(404);
    expect(mockVerify).not.toHaveBeenCalled();
  });
});

describe("LIFF primary redirect", () => {
  it("routes the central LIFF bridge path to the bridge, everything else unchanged", () => {
    expect(publicTrialPrimaryIntent("/provider-join")).toEqual({ kind: "provider-bridge" });
    expect(publicTrialPrimaryIntent("/?providerBridge=done")).toEqual({ kind: "member" });
    expect(publicTrialPrimaryIntent("/member-booking")).toEqual({ kind: "member" });
  });
});
