import { LineIdentityReviewError } from "@/server/services/line-identity-review";
/**
 * POST /api/liff/exchange — Route Handler 行為測試 (PR-B)。
 *
 * 覆蓋 plan §3 PR-B 列的 4 條路徑：
 *   - 成功（Customer found → session_created）
 *   - aud 不符 → 401 AUD_MISMATCH
 *   - 過期 → 401 EXPIRED
 *   - 無 customer → 200 need_onboarding
 * 外加 edge cases：invalid body / missing config / store not found / network / signIn fail。
 *
 * Mock 範圍：
 *   - @/lib/auth → signIn (避免 boot NextAuth)
 *   - @/lib/liff/verify-id-token → verify helper
 *   - @/lib/db → prisma
 *   - @/lib/store-resolver → resolveStoreBySlug
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockModule = vi.fn();
const mockNotificationActivation = vi.hoisted(() => vi.fn(async () => "not_applicable"));
const mockCompleteApproved = vi.hoisted(() => vi.fn(async () => false));
const mockSettle = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/server/services/liff-login-recovery", () => ({ completeApprovedLiffLoginRecovery: mockCompleteApproved, settleVerifiedLiffLoginRequest: mockSettle }));
vi.mock("@/server/services/verified-notification-first-login", () => ({ activateVerifiedNotificationMember: mockNotificationActivation }));
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: (...args: unknown[]) => mockModule(...args) }));
const mockSignIn = vi.fn();
const mockVerify = vi.fn();
const mockResolveStoreBySlug = vi.fn();
const mockResolveCustomer = vi.fn();
const mockCanOnboardCourse = vi.fn();
const mockCanOnboardBeauty = vi.fn();
vi.mock("@/server/services/beauty-line-onboarding", () => ({
  canOnboardVerifiedBeautyMember: (...args: unknown[]) => mockCanOnboardBeauty(...args),
}));
const mockProviderLink = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => "not_applicable"));
const mockOfferBridge = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => true));
vi.mock("@/lib/auth", () => ({ signIn: (...args: unknown[]) => mockSignIn(...args) }));
vi.mock("@/server/services/store-provider-login-link", () => ({ linkStoreProviderLogin: mockProviderLink, shouldOfferProviderBridge: mockOfferBridge,
  storeProviderAccountScope: (slug: string, channelId: string) => (slug === "zhubei" && channelId === "2011147985" ? "store-provider:2005377483" : null) }));
vi.mock("@/server/services/verified-line-customer", () => ({
  resolveVerifiedLineCustomer: (...args: unknown[]) => mockResolveCustomer(...args),
}));
vi.mock("@/server/services/course-line-onboarding", () => ({
  canOnboardCentralLineAccountToCourse: (...args: unknown[]) => mockCanOnboardCourse(...args),
}));

vi.mock("@/lib/store-resolver", () => ({
  resolveStoreBySlug: (...args: unknown[]) => mockResolveStoreBySlug(...args),
}));

vi.mock("@/lib/liff/verify-id-token", async () => {
  // 保留真正的 LiffIdTokenError class（route 用 instanceof 比對）
  const actual = await vi.importActual<typeof import("@/lib/liff/verify-id-token")>(
    "@/lib/liff/verify-id-token"
  );
  return {
    ...actual,
    verifyLiffIdToken: (...args: unknown[]) => mockVerify(...args),
  };
});

import { POST } from "@/app/api/liff/exchange/route";
import { LiffIdTokenError } from "@/lib/liff/verify-id-token";

const CHANNEL = "channel-123";
const STORE = { id: "store-zhubei", slug: "zhubei", name: "竹北店" };
const LINE_USER_ID = "U_line_abc";

function postReq(body: unknown): Request {
  return new Request("http://localhost:3001/api/liff/exchange", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function verifiedOk(overrides: Partial<{ displayName: string | null; pictureUrl: string | null }> = {}) {
  return {
    lineUserId: LINE_USER_ID,
    channelId: CHANNEL,
    displayName: "LINE User",
    pictureUrl: null,
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    ...overrides,
  };
}

describe("POST /api/liff/exchange", () => {
  it("creates a session for the verified new trial member without onboarding or staff approval", async () => {
    mockModule.mockResolvedValue("steamfoot");
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    mockResolveCustomer.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "original-trial", userId: "new-user", name: "顧客" });
    mockNotificationActivation.mockResolvedValueOnce("activated");
    const response = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect(await response.json()).toMatchObject({ status: "session_created", customerId: "original-trial" });
    expect(mockNotificationActivation).toHaveBeenCalledWith({ storeId: STORE.id, lineUserId: LINE_USER_ID, accountScope: null });
    expect(mockSignIn).toHaveBeenCalledWith("liff-token", { idToken: "tok", storeSlug: "zhubei", redirect: false });
  });
  it.each(["unavailable", "activated"])("does not mint a session when first-login persistence cannot be confirmed: %s", async activation => {
    mockModule.mockResolvedValue("steamfoot");
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    mockResolveCustomer.mockResolvedValue(null);
    mockNotificationActivation.mockResolvedValueOnce(activation);
    const response = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect(response.status).toBe(503);
    expect(mockSignIn).not.toHaveBeenCalled();
  });
  it("retains onboarding when the verified LINE subject does not match the notification recipient", async () => {
    mockModule.mockResolvedValue("steamfoot");
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    mockResolveCustomer.mockResolvedValue(null);
    mockNotificationActivation.mockResolvedValueOnce("not_applicable");
    expect(await (await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }))).json()).toMatchObject({ status: "need_onboarding" });
    expect(mockSignIn).not.toHaveBeenCalled();
  });
  it("completes an already-approved Login request for the exact subject without the form", async () => {
    mockModule.mockResolvedValue("steamfoot");
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    mockResolveCustomer.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "c", userId: "u", name: "會員" });
    mockCompleteApproved.mockResolvedValueOnce(true);
    const body = await (await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }))).json();
    expect(mockCompleteApproved).toHaveBeenCalledWith(STORE.id, verifiedOk().lineUserId, verifiedOk().channelId, null);
    expect(body).toMatchObject({ status: "session_created" });
  });
  it("store-Provider login: an existing member's LINE hops once to the central LIFF; a bound fresh proof then joins", async () => {
    vi.stubEnv("NEXT_PUBLIC_ZHUBEI_MEMBER_LIFF_ID", "2011147985-member1");
    vi.stubEnv("AUTH_SECRET", "test-secret");
    try {
      const { issueProviderBridgeProof, readProviderBridgePending } = await import("@/server/services/store-provider-bridge");
      const fresh = () => ({ ...verifiedOk(), channelId: "2011147985", issuedAt: Math.floor(Date.now() / 1000) });
      mockModule.mockResolvedValue("steamfoot");
      mockVerify.mockResolvedValue(fresh());
      mockResolveStoreBySlug.mockResolvedValue(STORE);
      const req = (cookie?: string) => new Request("https://www.steamfoot.com/api/liff/exchange", { method: "POST",
        headers: { "Content-Type": "application/json", "sec-fetch-site": "same-origin", ...(cookie ? { cookie } : {}) },
        body: JSON.stringify({ idToken: "tok", storeSlug: "zhubei" }) });

      // 1. Existing member's chat LINE, no proof: onboarding plus the bridge, with a pending hop for this id.
      mockResolveCustomer.mockResolvedValue(null);
      let res = await POST(req());
      expect(mockVerify).toHaveBeenCalledWith("tok", "2011147985");
      expect(mockOfferBridge).toHaveBeenCalledWith(STORE.id, LINE_USER_ID);
      expect(await res.json()).toMatchObject({ status: "need_onboarding", providerBridgeUrl: "https://liff.line.me/2010761154-duGBs1Ng/provider-join" });
      const setCookie = res.headers.get("set-cookie")!;
      expect(setCookie).toMatch(/sf_pbridge_wait=1; Path=\/; Max-Age=600;/); // one hop at a time, retried later
      const pending = /sf_pbridge_pending=([^;]+)/.exec(setCookie)![1];
      expect(readProviderBridgePending(pending, STORE.id)).toMatchObject({ providerSub: LINE_USER_ID });
      expect(mockProviderLink).not.toHaveBeenCalled();
      // The store-Provider Login id is marked as such wherever it may be added to a member.
      expect(mockNotificationActivation).toHaveBeenCalledWith(expect.objectContaining({ accountScope: "store-provider:2005377483" }));
      // Already tried: no second hop. Not a member's LINE: never a hop.
      expect(await (await POST(req("sf_pbridge_wait=1"))).json()).not.toHaveProperty("providerBridgeUrl");
      // Regression 2026-12-05 (iPhone acceptance): the old 24h marker left by earlier code no longer blocks the hop.
      expect(await (await POST(req("sf_pbridge_try=1"))).json()).toHaveProperty("providerBridgeUrl");
      mockOfferBridge.mockResolvedValueOnce(false);
      expect(await (await POST(req())).json()).not.toHaveProperty("providerBridgeUrl");
      // A cached (not fresh) token never starts a hop.
      mockVerify.mockResolvedValueOnce({ ...fresh(), issuedAt: 1 });
      expect(await (await POST(req())).json()).not.toHaveProperty("providerBridgeUrl");

      // 2. Proof for this LINE id: joined, proof cleared (single use).
      const proof = issueProviderBridgeProof({ storeId: STORE.id, providerSub: LINE_USER_ID, userId: "member-user" })!;
      mockResolveCustomer.mockReset();
      mockResolveCustomer.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "c", userId: "member-user", name: "會員" });
      mockProviderLink.mockResolvedValueOnce("linked");
      res = await POST(req(`sf_pbridge_proof=${proof}; sf_pbridge_wait=1`));
      expect(await res.json()).toMatchObject({ status: "session_created" });
      expect(mockProviderLink).toHaveBeenCalledWith({ storeId: STORE.id, lineUserId: LINE_USER_ID, channelId: "2011147985",
        providerId: "2005377483", proofUserId: "member-user" });
      expect(res.headers.get("set-cookie")).toMatch(/sf_pbridge_proof=; Path=\/; Max-Age=0/);

      // 2b. Regression 2026-12-05 (iPhone acceptance trace): on the return LINE reuses the token issued when the
      // visit opened (before the proof). Still fresh and the same LINE id: the join completes.
      mockProviderLink.mockClear();
      mockResolveCustomer.mockReset();
      mockResolveCustomer.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "c", userId: "member-user", name: "會員" });
      mockProviderLink.mockResolvedValueOnce("linked");
      const laterProof = issueProviderBridgeProof({ storeId: STORE.id, providerSub: LINE_USER_ID, userId: "member-user", now: Date.now() + 23_000 })!;
      expect(await (await POST(req(`sf_pbridge_proof=${laterProof}`))).json()).toMatchObject({ status: "session_created" });
      expect(mockProviderLink).toHaveBeenCalledTimes(1);

      // 3. A proof for another LINE id or store, a tampered proof, a cached token, or no same-origin proof never joins.
      mockProviderLink.mockClear();
      mockResolveCustomer.mockReset();
      mockResolveCustomer.mockResolvedValue(null);
      const otherSub = issueProviderBridgeProof({ storeId: STORE.id, providerSub: "U" + "f".repeat(32), userId: "member-user" })!;
      const otherStore = issueProviderBridgeProof({ storeId: "other-store", providerSub: LINE_USER_ID, userId: "member-user" })!;
      await POST(req(`sf_pbridge_proof=${otherSub}`));
      await POST(req(`sf_pbridge_proof=${otherStore}`));
      await POST(req(`sf_pbridge_proof=${proof.slice(0, -2)}xx`));
      mockVerify.mockResolvedValueOnce({ ...fresh(), issuedAt: 1 });
      await POST(req(`sf_pbridge_proof=${proof}`));
      await POST(new Request("http://localhost:3001/api/liff/exchange", { method: "POST",
        headers: { "Content-Type": "application/json", cookie: `sf_pbridge_proof=${proof}` }, body: JSON.stringify({ idToken: "tok", storeSlug: "zhubei" }) }));
      expect(mockProviderLink).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); }
  });
  it("rejects cross-site and non-JSON requests before verifying or signing in (login CSRF)", async () => {
    mockVerify.mockClear(); mockSignIn.mockClear();
    const body = JSON.stringify({ idToken: "tok", storeSlug: "zhubei" });
    const url = "https://www.steamfoot.com/api/liff/exchange";
    for (const headers of <Record<string, string>[]>[
      { "Content-Type": "application/json", "sec-fetch-site": "cross-site" },
      { "Content-Type": "application/json", "sec-fetch-site": "same-site" },
      { "Content-Type": "application/json", origin: "https://evil.example", host: "www.steamfoot.com" },
      { "Content-Type": "text/plain", "sec-fetch-site": "same-origin" },
    ]) {
      const res = await POST(new Request(url, { method: "POST", headers, body }));
      expect(res.status).toBe(403);
    }
    expect(mockVerify).not.toHaveBeenCalled();
    expect(mockSignIn).not.toHaveBeenCalled();
  });
  it("central-channel logins never use the store-Provider join or bridge", async () => {
    mockProviderLink.mockClear();
    mockModule.mockResolvedValue("steamfoot");
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    mockResolveCustomer.mockResolvedValue(null);
    vi.stubEnv("NEXT_PUBLIC_ZHUBEI_MEMBER_LIFF_ID", "2011147985-member1");
    try {
      const res = await POST(new Request("https://www.steamfoot.com/api/liff/exchange", { method: "POST",
        headers: { "Content-Type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ idToken: "tok", storeSlug: "zhubei" }) }));
      expect(await res.json()).not.toHaveProperty("providerBridgeUrl");
    } finally { vi.unstubAllEnvs(); }
    expect(mockProviderLink).not.toHaveBeenCalled();
  });
  it("a chat link opened in the member area never changes a notification recipient (it can be forwarded)", async () => {
    mockModule.mockResolvedValue("steamfoot");
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    mockResolveCustomer.mockResolvedValue({ id: "c", userId: "u", name: "會員" });
    const res = await POST(postReq({ idToken: "tok", storeSlug: "zhubei", chatEntry: "chat.secret" }));
    expect(await res.json()).toMatchObject({ status: "session_created" });
  });
  it("consumes an exact approved recovery even when the central account initially lacks store membership", async () => {
    mockModule.mockResolvedValue("steamfoot");
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    mockResolveCustomer.mockRejectedValueOnce(new LineIdentityReviewError("store_membership_unconfirmed"))
      .mockResolvedValueOnce({ id: "original-customer", userId: "owner", name: "會員" });
    mockCompleteApproved.mockResolvedValueOnce(true);
    const response = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect(await response.json()).toMatchObject({ status: "session_created", customerId: "original-customer" });
    expect(mockCompleteApproved).toHaveBeenCalledWith(STORE.id, LINE_USER_ID, CHANNEL, null);
    expect(mockSignIn).toHaveBeenCalledTimes(1);
    expect(mockSettle).toHaveBeenCalledWith({ storeId: STORE.id, channelId: CHANNEL,
      lineUserId: LINE_USER_ID, customerId: "original-customer", userId: "owner" });
  });
  it("never mints or settles when approved recovery cannot be re-resolved", async () => {
    mockModule.mockResolvedValue("steamfoot");
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    mockResolveCustomer.mockRejectedValueOnce(new LineIdentityReviewError("store_membership_unconfirmed")).mockResolvedValueOnce(null);
    mockCompleteApproved.mockResolvedValueOnce(true);
    const response = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect(response.status).toBe(503);
    expect(mockSignIn).not.toHaveBeenCalled();
    expect(mockSettle).not.toHaveBeenCalled();
  });
  it("allows a steamfoot membership review form without minting a session", async () => {
    mockModule.mockResolvedValue("steamfoot");
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockResolveCustomer.mockRejectedValueOnce(new LineIdentityReviewError("store_membership_unconfirmed"));
    const response = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "need_onboarding" });
    expect(mockSignIn).not.toHaveBeenCalled();
  });
  beforeEach(() => {
    mockNotificationActivation.mockReset().mockResolvedValue("not_applicable");
    mockCompleteApproved.mockReset().mockResolvedValue(false);
    mockSettle.mockClear();
    vi.stubEnv("CENTRAL_MEMBER_LINE_LOGIN_CHANNEL_ID", CHANNEL);
    mockSignIn.mockReset();
    mockModule.mockReset().mockResolvedValue("course");
    mockVerify.mockReset();
    mockResolveStoreBySlug.mockReset();
    mockResolveCustomer.mockReset();
    mockCanOnboardCourse.mockReset();
    mockCanOnboardBeauty.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([
    "account_owner_conflict", "store_membership_unconfirmed", "ambiguous_legacy_identity",
    "customer_owner_conflict", "store_membership_conflict", "account_unavailable",
  ] as const)("correlates %s with verified evidence without disclosing ownership or granting access", async reason => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockResolveCustomer.mockRejectedValueOnce(new LineIdentityReviewError(reason));
    mockCanOnboardCourse.mockResolvedValueOnce(false);
    const response = await POST(postReq({ idToken: "private-id-token", storeSlug: "zhubei" }));
    const body = await response.json();
    expect(response.status).toBe(409);
    expect(body.referenceId).toMatch(/^[a-f0-9-]{36}$/);
    expect(body).not.toHaveProperty("reason");
    expect(body).not.toHaveProperty("verifiedIdentityFingerprint");
    expect(warn).toHaveBeenCalledWith("[line-bind][liff-exchange] identity_review_required", expect.objectContaining({
      storeId: STORE.id,
      extra: expect.objectContaining({ referenceId: body.referenceId, reason,
        identityProvider: "line", channelId: CHANNEL,
        verifiedIdentityFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) }),
    }));
    expect(JSON.stringify(warn.mock.calls)).not.toContain(LINE_USER_ID);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("private-id-token");
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  it("returns a review status without minting a session on identity conflicts", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockResolveCustomer.mockRejectedValueOnce(new LineIdentityReviewError("account_owner_conflict"));
    const response = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "IDENTITY_REVIEW_REQUIRED" });
    expect(mockSignIn).not.toHaveBeenCalled();
  });
  it("offers onboarding for a verified central member joining an empty course store", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce({ id: "course-store", slug: "course" });
    mockResolveCustomer.mockRejectedValueOnce(new LineIdentityReviewError("store_membership_unconfirmed"));
    mockCanOnboardCourse.mockResolvedValueOnce(true);
    const response = await POST(postReq({ idToken: "tok", storeSlug: "course" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "need_onboarding", storeSlug: "course" });
    expect(mockCanOnboardCourse).toHaveBeenCalledWith({
      storeId: "course-store", lineUserId: LINE_USER_ID, identityProvider: "line",
    });
    expect(mockSignIn).not.toHaveBeenCalled();
  });
  it.each([true, false])("offers configured beauty onboarding only when eligible: %s", async eligible => {
    vi.stubEnv("STORE_LINE_CONFIG_JSON", JSON.stringify([{
      storeId: "beauty-store", slug: "beauty", providerId: "901", loginChannelId: "902",
      messagingProviderId: "901", messagingChannelId: "903", liffId: "902-beauty",
      basicId: "@beauty", destination: "U" + "a".repeat(32),
      accessTokenEnv: "TEST_TOKEN", channelSecretEnv: "TEST_SECRET",
    }]));
    vi.stubEnv("STORE_LINE_ADDITIONAL_CONFIG_JSON", "");
    mockModule.mockResolvedValue("beauty");
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce({ id: "beauty-store", slug: "beauty" });
    mockResolveCustomer.mockRejectedValueOnce(new LineIdentityReviewError("store_membership_unconfirmed"));
    mockCanOnboardBeauty.mockResolvedValueOnce(eligible);
    const response = await POST(postReq({ idToken: "tok", storeSlug: "beauty" }));
    expect(response.status).toBe(eligible ? 200 : 409);
    expect(await response.json()).toMatchObject(eligible ? { status: "need_onboarding" } : { code: "IDENTITY_REVIEW_REQUIRED" });
    expect(mockCanOnboardBeauty).toHaveBeenCalledWith({
      storeId: "beauty-store", lineUserId: LINE_USER_ID, identityProvider: "line-provider:901",
    });
    expect(mockVerify).toHaveBeenCalledWith("tok", "902");
    expect(mockSignIn).not.toHaveBeenCalled();
  });
  it("keeps conflicting course memberships in staff review", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce({ id: "course-store", slug: "course" });
    mockResolveCustomer.mockRejectedValueOnce(new LineIdentityReviewError("store_membership_unconfirmed"));
    mockCanOnboardCourse.mockResolvedValueOnce(false);
    const response = await POST(postReq({ idToken: "tok", storeSlug: "course" }));
    expect(response.status).toBe(409);
    expect(mockSignIn).not.toHaveBeenCalled();
  });
  it("keeps database outages retryable without routing to onboarding", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockResolveCustomer.mockRejectedValueOnce(new Error("database unavailable"));
    const response = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "INTERNAL" });
    expect(mockSignIn).not.toHaveBeenCalled();
  });
  // ── plan §3 PR-B 4 條路徑 ──

  it("[plan path 1] success: Customer 命中 → signIn + session_created", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk({ displayName: "Alice" }));
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockResolveCustomer.mockResolvedValueOnce({
      id: "cust-1",
      userId: "user-1",
      name: "Alice",
      lineName: "alice-line",
    });
    mockSignIn.mockResolvedValueOnce("http://localhost:3001/");

    const res = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Server-Timing")).toMatch(/line_verify;dur=\d+/);
    expect(res.headers.get("Server-Timing")).toMatch(/session_mint;dur=\d+/);
    expect(res.headers.get("Server-Timing")).not.toMatch(/cust-1|user-1|Alice|tok/);
    const body = await res.json();
    expect(body).toMatchObject({
      status: "session_created",
      storeSlug: "zhubei",
      customerId: "cust-1",
      displayName: "Alice",
    });
    expect(mockSignIn).toHaveBeenCalledWith("liff-token", {
      idToken: "tok",
      storeSlug: "zhubei",
      redirect: false,
    });
  });

  it("PR-1: identity link 命中且 Customer.userId=null → 用 link.userId 建立 session", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk({ displayName: "Alice" }));
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockResolveCustomer.mockResolvedValueOnce({
      userId: "user-line",
      id: "cust-hsinchu",
      name: "Alice Hsinchu",
      lineName: null,
    });
    mockSignIn.mockResolvedValueOnce("http://localhost:3001/");

    const res = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: "session_created",
      customerId: "cust-hsinchu",
    });
    expect(mockResolveCustomer).toHaveBeenCalledWith(STORE.id, LINE_USER_ID, { explainFailure: true, identityProvider: "line" });
    expect(mockSignIn).toHaveBeenCalledWith("liff-token", {
      idToken: "tok",
      storeSlug: "zhubei",
      redirect: false,
    });
  });

  it("[plan path 2] aud mismatch → 401 ID_TOKEN_AUD_MISMATCH", async () => {
    mockVerify.mockRejectedValueOnce(
      new LiffIdTokenError("AUD_MISMATCH", "aud does not match")
    );
    const res = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      status: "error",
      code: "ID_TOKEN_AUD_MISMATCH",
    });
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  it("[plan path 3] expired idToken → 401 ID_TOKEN_EXPIRED", async () => {
    mockVerify.mockRejectedValueOnce(
      new LiffIdTokenError("EXPIRED", "idToken expired")
    );
    const res = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      status: "error",
      code: "ID_TOKEN_EXPIRED",
    });
  });

  it("[plan path 4] customer 未找到 → 200 need_onboarding", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk({ displayName: "Bob" }));
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockResolveCustomer.mockResolvedValueOnce(null);

    const res = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: "need_onboarding",
      storeSlug: "zhubei",
      lineUserId: LINE_USER_ID,
      displayName: "Bob",
    });
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  // ── edge cases ──

  it("invalid body (no idToken) → 400 INVALID_BODY", async () => {
    const res = await POST(postReq({ storeSlug: "zhubei" }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("INVALID_BODY");
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it("invalid body (no storeSlug) → 400", async () => {
    const res = await POST(postReq({ idToken: "tok" }));
    expect(res.status).toBe(400);
  });

  it("body not JSON → 400", async () => {
    const req = new Request("http://localhost:3001/api/liff/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "not json",
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("uses the managed LIFF channel instead of the web OAuth channel", async () => {
    vi.stubEnv("LINE_LOGIN_CHANNEL_ID", "legacy-web-oauth-channel");
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockResolveCustomer.mockResolvedValueOnce(null);

    await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));

    expect(mockVerify).toHaveBeenCalledWith("tok", CHANNEL);
  });

  it("network error from LINE verify → 502 VERIFY_NETWORK", async () => {
    mockVerify.mockRejectedValueOnce(
      new LiffIdTokenError("NETWORK", "ENOTFOUND api.line.me")
    );
    const res = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe("VERIFY_NETWORK");
  });

  it("iss mismatch → 401 ID_TOKEN_ISS_MISMATCH", async () => {
    mockVerify.mockRejectedValueOnce(
      new LiffIdTokenError("ISS_MISMATCH", "wrong issuer")
    );
    const res = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("ID_TOKEN_ISS_MISMATCH");
  });

  it("store slug not found → 404 STORE_NOT_FOUND", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(null);
    const res = await POST(postReq({ idToken: "tok", storeSlug: "ghost" }));
    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe("STORE_NOT_FOUND");
    expect(mockResolveCustomer).not.toHaveBeenCalled();
  });

  it("customer 存在但 userId=null → need_onboarding", async () => {
    // 後台建檔但未綁 User 的 Customer（race window）
    mockVerify.mockResolvedValueOnce(verifiedOk({ displayName: "Charlie" }));
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockResolveCustomer.mockResolvedValueOnce({
      id: "cust-2",
      userId: null,
      name: "Charlie",
      lineName: null,
    });
    const res = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("need_onboarding");
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  it("signIn 失敗（authorize 回 null）→ 401 SESSION_MINT_FAILED", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockResolveCustomer.mockResolvedValueOnce({
      id: "cust-1",
      userId: "user-1",
      name: "Alice",
      lineName: null,
    });
    mockSignIn.mockRejectedValueOnce(new Error("CredentialsSignin"));
    const res = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("SESSION_MINT_FAILED");
  });

  it("displayName fallback: verify 沒給 → 用 customer.lineName", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk({ displayName: null }));
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockResolveCustomer.mockResolvedValueOnce({
      id: "cust-3",
      userId: "user-3",
      name: "DB Name",
      lineName: "LINE 暱稱",
    });
    mockSignIn.mockResolvedValueOnce("http://localhost:3001/");
    const res = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect(res.status).toBe(200);
    expect((await res.json()).displayName).toBe("LINE 暱稱");
  });

  it("displayName fallback: verify 沒給且無 lineName → 用 customer.name", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk({ displayName: null }));
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockResolveCustomer.mockResolvedValueOnce({
      id: "cust-4",
      userId: "user-4",
      name: "DB Name",
      lineName: null,
    });
    mockSignIn.mockResolvedValueOnce("http://localhost:3001/");
    const res = await POST(postReq({ idToken: "tok", storeSlug: "zhubei" }));
    expect((await res.json()).displayName).toBe("DB Name");
  });
});


vi.mock("@/server/services/store-liff-context", async importOriginal => ({
  ...await importOriginal<typeof import("@/server/services/store-liff-context")>(),
  assertStoreLiffContext: vi.fn().mockResolvedValue(undefined),
}));
