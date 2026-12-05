import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mockVerify = vi.hoisted(() => vi.fn());
const mockStore = vi.hoisted(() => vi.fn());
const mockCustomer = vi.hoisted(() => vi.fn());
const mockRecovery = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => false));
vi.mock("@/lib/liff/verify-id-token", () => ({ verifyLiffIdToken: mockVerify }));
vi.mock("@/lib/store-resolver", () => ({ resolveStoreBySlug: mockStore }));
vi.mock("@/server/services/verified-line-customer", () => ({ resolveVerifiedLineCustomer: mockCustomer }));
vi.mock("@/server/services/liff-login-recovery", () => ({ completeApprovedLiffLoginRecovery: mockRecovery }));

import { isFreshLineLogin, issueProviderBridgePending, issueProviderBridgeProof, readProviderBridgePending,
  readProviderBridgeProof } from "@/server/services/store-provider-bridge";
import { POST } from "@/app/api/liff/provider-bridge/route";
import { publicTrialPrimaryIntent } from "@/lib/liff/public-trial-intent";

const STORE = { id: "store-zhubei", slug: "zhubei" };
const X = "U" + "a".repeat(32);
const CENTRAL = "U" + "c".repeat(32);
const nowSec = () => Math.floor(Date.now() / 1000);
const sameOrigin = { "Content-Type": "application/json", "sec-fetch-site": "same-origin" };
const withPending = (providerSub = X, storeId = STORE.id) =>
  ({ ...sameOrigin, cookie: `sf_pbridge_pending=${issueProviderBridgePending({ storeId, providerSub })}` });
const post = (headers: Record<string, string>, body: unknown = { idToken: "central-tok", storeSlug: "zhubei" }) =>
  POST(new Request("https://www.steamfoot.com/api/liff/provider-bridge", { method: "POST", headers, body: JSON.stringify(body) }));
const proofFrom = (res: Response) => {
  const cookie = (res.headers.get("set-cookie") ?? "").split(", ").find(c => c.startsWith("sf_pbridge_proof=") && !c.includes("Max-Age=0"));
  return cookie ? readProviderBridgeProof(cookie.split(";")[0].slice("sf_pbridge_proof=".length), STORE.id) : null;
};

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "test-secret");
  vi.stubEnv("NEXT_PUBLIC_ZHUBEI_MEMBER_LIFF_ID", "2011147985-FEmIGbUf");
  for (const m of [mockVerify, mockStore, mockCustomer, mockRecovery]) m.mockReset();
  mockRecovery.mockResolvedValue(false);
  mockStore.mockResolvedValue(STORE);
  mockVerify.mockResolvedValue({ lineUserId: CENTRAL, channelId: "2010761154", issuedAt: nowSec() });
  mockCustomer.mockResolvedValue({ id: "c", userId: "member", user: { status: "ACTIVE" } });
});
afterEach(() => vi.unstubAllEnvs());

describe("bridge cookies", () => {
  it("are store-bound, kind-bound, expire after 10 minutes and cannot be altered", () => {
    const now = Date.UTC(2026, 11, 4, 3, 0, 0);
    const proof = issueProviderBridgeProof({ storeId: STORE.id, providerSub: X, userId: "member", now })!;
    expect(readProviderBridgeProof(proof, STORE.id, now)).toEqual({ providerSub: X, userId: "member", issuedAt: Math.floor(now / 1000) });
    expect(readProviderBridgeProof(proof, "other-store", now)).toBeNull();
    expect(readProviderBridgeProof(proof, STORE.id, now + 11 * 60_000)).toBeNull();
    expect(readProviderBridgePending(proof, STORE.id, now)).toBeNull(); // a proof is not a pending hop
    const [body, tag] = proof.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), u: "attacker" })).toString("base64url");
    expect(readProviderBridgeProof(`${forged}.${tag}`, STORE.id, now)).toBeNull();
  });
  it("only a just-issued ID token counts as a login (cached tokens do not)", () => {
    const now = Date.now(); const s = Math.floor(now / 1000);
    expect(isFreshLineLogin({ issuedAt: s - 30 }, now)).toBe(true);
    expect(isFreshLineLogin({ issuedAt: s - 30 * 60 }, now)).toBe(false);
    expect(isFreshLineLogin({ issuedAt: 0 }, now)).toBe(false);
    expect(isFreshLineLogin({ issuedAt: s + 3600 }, now)).toBe(false);
  });
});

describe("POST /api/liff/provider-bridge", () => {
  it("proves a fresh central login of the member, whatever the store's notification recipient holds", async () => {
    // Regression 12/05: older store records hold the member's central Login id as the
    // notification recipient (or nothing), so the recipient is not part of the proof.
    const res = await post(withPending());
    expect(mockVerify).toHaveBeenCalledWith("central-tok", "2010761154");
    expect(mockCustomer).toHaveBeenCalledWith(STORE.id, CENTRAL, { identityProvider: "line" });
    expect(proofFrom(res)).toMatchObject({ providerSub: X, userId: "member" });
    expect(res.headers.get("set-cookie")).toMatch(/sf_pbridge_proof=[^;]+; Path=\/; Max-Age=600; HttpOnly; SameSite=Lax/);
    expect(res.headers.get("set-cookie")).toMatch(/sf_pbridge_pending=; Path=\/; Max-Age=0/);
  });

  it("completes a staff-approved central login request first, then proves that member", async () => {
    mockCustomer.mockReset();
    mockCustomer.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "c", userId: "recovered", user: { status: "ACTIVE" } });
    mockRecovery.mockResolvedValueOnce(true);
    const res = await post(withPending());
    expect(mockRecovery).toHaveBeenCalledWith(STORE.id, CENTRAL, "2010761154");
    expect(proofFrom(res)).toMatchObject({ providerSub: X, userId: "recovered" });
  });

  it("leaves no proof without a pending hop, for a cached token, a non-member, an inactive account or a failed verification", async () => {
    expect(proofFrom(await post(sameOrigin))).toBeNull();
    expect(proofFrom(await post(withPending(X, "other-store")))).toBeNull();
    mockVerify.mockResolvedValueOnce({ lineUserId: CENTRAL, channelId: "2010761154", issuedAt: nowSec() - 30 * 60 });
    expect(proofFrom(await post(withPending()))).toBeNull();
    mockCustomer.mockResolvedValueOnce(null);
    expect(proofFrom(await post(withPending()))).toBeNull();
    mockCustomer.mockResolvedValueOnce({ id: "c", userId: "member", user: { status: "SUSPENDED" } });
    expect(proofFrom(await post(withPending()))).toBeNull();
    mockCustomer.mockResolvedValueOnce({ id: "c", userId: null, user: null });
    expect(proofFrom(await post(withPending()))).toBeNull();
    // A central login issued before this hop started (captured earlier) is not evidence for it.
    const earlier = (seconds: number) => ({ ...withPending(), cookie: `sf_pbridge_pending=${issueProviderBridgePending({ storeId: STORE.id, providerSub: X, now: Date.now() + seconds * 1000 })}` });
    expect(proofFrom(await post(earlier(5)))).toBeNull();
    expect(proofFrom(await post(earlier(-5)))).not.toBeNull();
    mockVerify.mockRejectedValueOnce(new Error("aud mismatch"));
    expect(proofFrom(await post(withPending()))).toBeNull();
  });

  // 2026-12-05: a member whose hop failed once is not held out for a day (that would send them to store review).
  it("stops re-hopping for a day only when the fresh central login shows no member", async () => {
    const tries = (res: Response) => (res.headers.get("set-cookie") ?? "").split(", ").filter(c => c.startsWith("sf_pbridge_wait="));
    mockCustomer.mockResolvedValueOnce(null);
    expect(tries(await post(withPending()))).toEqual([expect.stringContaining("Max-Age=86400")]);
    mockVerify.mockResolvedValueOnce({ lineUserId: CENTRAL, channelId: "2010761154", issuedAt: nowSec() - 30 * 60 });
    expect(tries(await post(withPending()))).toEqual([]);
    mockVerify.mockRejectedValueOnce(new Error("network"));
    expect(tries(await post(withPending()))).toEqual([]);
    expect(tries(await post(withPending()))).toEqual([]); // a member: proof, no block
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
