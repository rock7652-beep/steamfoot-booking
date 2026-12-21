vi.mock("@/server/services/store-member-connection", () => ({ storePhoneNeedsConfirmation: vi.fn(async () => false), completeAuthorizedFirstStoreLogin: vi.fn(async () => false) }));
/**
 * submitOnboarding server action (PR-C2) 行為測試
 *
 * 涵蓋 plan §3.2 / §3.3 列的 status mapping：
 *   - helper success 三種 → ok
 *   - helper rejection 三種 → bound_other / phone_taken_by_login_account / ambiguous
 *   - helper validation_error.invalid_phone → invalid_phone
 *   - verify EXPIRED → expired
 *   - verify NETWORK / 其他 → service_unavailable
 *   - resolveStoreBySlug null → service_unavailable
 *   - 環境變數 / input shape edge cases → service_unavailable
 *
 * Mock 範圍：
 *   - @/lib/liff/verify-id-token (verifyLiffIdToken + LiffIdTokenError class)
 *   - @/lib/store-resolver (resolveStoreBySlug)
 *   - @/server/services/bind-line-to-customer (bindLineToCustomerInStore)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── mocks (必須在 import action 之前) ──
vi.mock("@/lib/db", () => ({ prisma: {} }));
const mockRecovery = vi.fn();
vi.mock("@/server/services/liff-login-recovery", () => ({ requestLiffLoginRecovery: (...args: unknown[]) => mockRecovery(...args) }));
const mockRemind = vi.hoisted(() => vi.fn(async (): Promise<"sent"|"recorded"|"not_recorded"> => "sent"));
vi.mock("@/server/services/liff-login-review-reminder", () => ({ remindStoreOfLoginReview: mockRemind }));
const mockFirstActivation = vi.fn();
const mockNotificationActivation = vi.hoisted(() => vi.fn(async () => "not_applicable"));
vi.mock("@/server/services/verified-notification-first-login", () => ({ activateVerifiedNotificationMember: mockNotificationActivation }));
vi.mock("@/server/services/precreated-first-line-login", () => ({ activateUnlinkedStoreMember: (...args: unknown[]) => mockFirstActivation(...args) }));
const mockMember = vi.fn();
vi.mock("@/server/services/verified-line-customer", () => ({ resolveVerifiedLineCustomer: (...args: unknown[]) => mockMember(...args) }));
const mockVerify = vi.fn();
const mockResolveStoreBySlug = vi.fn();
const mockBindLine = vi.fn();
const mockAuthorizedLiffRebind = vi.fn();
const mockAutoLiffMigration = vi.fn();
const mockAuthorizedFirstCapture = vi.fn();
const mockIdentitySync = vi.fn();
const mockIndustry = vi.fn();
const mockCourseOnboarding = vi.fn();
const mockCoursePhoneLogin = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/course-phone-login", () => ({ requestCoursePhoneLogin: mockCoursePhoneLogin }));
const mockBeautyOnboarding = vi.fn();
vi.mock("@/server/services/beauty-line-onboarding", () => ({
  onboardVerifiedBeautyMember: (...args: unknown[]) => mockBeautyOnboarding(...args),
}));
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: (...args: unknown[]) => mockIndustry(...args) }));
vi.mock("@/server/services/course-line-onboarding", () => ({ onboardOrRecoverCourseLineMember: (...args: unknown[]) => mockCourseOnboarding(...args) }));

vi.mock("@/lib/liff/verify-id-token", async () => {
  // 保留真正的 LiffIdTokenError class，讓 action 用 instanceof 判型
  const actual = await vi.importActual<typeof import("@/lib/liff/verify-id-token")>(
    "@/lib/liff/verify-id-token"
  );
  return {
    ...actual,
    verifyLiffIdToken: (...args: unknown[]) => mockVerify(...args),
  };
});

vi.mock("@/lib/store-resolver", () => ({
  resolveStoreBySlug: (...args: unknown[]) => mockResolveStoreBySlug(...args),
}));

vi.mock("@/server/services/bind-line-to-customer", () => ({
  bindLineToCustomerInStore: (...args: unknown[]) => mockBindLine(...args),
}));

vi.mock("@/server/services/customer-identity-link", () => ({
  upsertCustomerIdentityLink: (...args: unknown[]) => mockIdentitySync(...args),
}));

vi.mock("@/server/services/liff-login-rebind", () => ({
  tryExecuteAuthorizedLiffLoginRebind: (...args: unknown[]) =>
    mockAuthorizedLiffRebind(...args),
  tryAutoMigrateRecentLiffLoginIdentity: (...args: unknown[]) =>
    mockAutoLiffMigration(...args),
  tryExecuteAuthorizedLiffLoginFirstCapture: (...args: unknown[]) =>
    mockAuthorizedFirstCapture(...args),
}));

import { submitOnboarding } from "@/app/(liff)/liff/onboarding/actions";
import { LineIdentityReviewError } from "@/server/services/line-identity-review";
import { LiffIdTokenError } from "@/lib/liff/verify-id-token";

const CHANNEL = "channel-123";
const STORE = { id: "store-zhubei", slug: "zhubei", name: "暖暖蒸足" };
const LINE_USER_ID = "U_line_user_abc";
const VALID_INPUT = {
  idToken: "valid.jwt.string",
  storeSlug: "zhubei",
  name: "王小明",
  phone: "0912345678",
};

function verifiedOk(overrides: { displayName?: string | null } = {}) {
  return {
    lineUserId: LINE_USER_ID,
    channelId: CHANNEL,
    displayName: overrides.displayName ?? "LINE 暱稱",
    pictureUrl: null,
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
  };
}

describe("submitOnboarding action (PR-C2)", () => {
  it("uses exact LINE identity on a form opened earlier, without requiring the entered name again", async () => {
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    mockNotificationActivation.mockResolvedValueOnce("activated");
    expect(await submitOnboarding({ ...VALID_INPUT, name: "不同輸入拼法" })).toEqual({ status: "ok" });
    expect(mockNotificationActivation).toHaveBeenCalledWith({ storeId: STORE.id, lineUserId: LINE_USER_ID, accountScope: null });
    expect(mockRecovery).not.toHaveBeenCalled();
    expect(mockBindLine).not.toHaveBeenCalled();
  });
  it("shows the pending code first, then rechecks LINE before requesting the store alert", async () => {
    const { storePhoneNeedsConfirmation } = await import("@/server/services/store-member-connection");
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    vi.mocked(storePhoneNeedsConfirmation).mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    mockRecovery.mockResolvedValue({ status: "pending", verificationCode: "ABC123", inPersonOption: true });
    mockRemind.mockClear();
    await expect(submitOnboarding({ ...VALID_INPUT, reviewMode: "show_code" }))
      .resolves.toEqual({ status: "show_review_code", verificationCode: "ABC123" });
    expect(mockRemind).not.toHaveBeenCalled();
    await expect(submitOnboarding({ ...VALID_INPUT, reviewMode: "notify_store", reviewCode: "ABC123" }))
      .resolves.toMatchObject({ status: "login_review_pending", verificationCode: "ABC123" });
    expect(mockRecovery).toHaveBeenLastCalledWith(expect.objectContaining({ existingVerificationCode: "ABC123" }));
    expect(mockVerify).toHaveBeenCalledTimes(2);
    expect(mockRemind).toHaveBeenCalledTimes(1);
    expect(mockBindLine).not.toHaveBeenCalled();
  });
  it("returns notice recording and delivery separately, without treating either as login", async () => {
    const { storePhoneNeedsConfirmation } = await import("@/server/services/store-member-connection");
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    vi.mocked(storePhoneNeedsConfirmation).mockResolvedValueOnce(true);
    mockRecovery.mockResolvedValue({ status: "pending", verificationCode: "ABC123" });
    mockRemind.mockResolvedValueOnce("not_recorded");
    expect(await submitOnboarding(VALID_INPUT)).toMatchObject({ status: "login_review_pending", notice: "not_recorded" });
    expect(mockBindLine).not.toHaveBeenCalled();
  });
  it("keeps the immediate alert for a conflict and never registers from a stale button", async () => {
    const { storePhoneNeedsConfirmation } = await import("@/server/services/store-member-connection");
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    vi.mocked(storePhoneNeedsConfirmation).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    mockRecovery.mockResolvedValue({ status: "pending", verificationCode: "ABC123" });
    mockRemind.mockClear();
    expect(await submitOnboarding({ ...VALID_INPUT, reviewMode: "show_code" })).toMatchObject({ status: "login_review_pending" });
    expect(await submitOnboarding({ ...VALID_INPUT, reviewMode: "notify_store", reviewCode: "ABC123" })).toEqual({ status: "service_unavailable" });
    expect(mockRemind).toHaveBeenCalledTimes(1);
    expect(mockBindLine).not.toHaveBeenCalled();
  });
  it("queues an exact verified login for staff confirmation without reporting success", async () => {
    const { storePhoneNeedsConfirmation } = await import("@/server/services/store-member-connection");
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    vi.mocked(storePhoneNeedsConfirmation).mockResolvedValueOnce(true);
    mockRecovery.mockResolvedValueOnce({ status: "pending", verificationCode: "ABC123" });
    await expect(submitOnboarding(VALID_INPUT)).resolves.toEqual({ status: "login_review_pending", verificationCode: "ABC123", referenceId: expect.any(String), notice: "sent" });
    expect(mockRemind).toHaveBeenCalledWith(STORE.id, STORE.slug, VALID_INPUT.phone, { lineUserId: LINE_USER_ID, channelId: CHANNEL, verificationCode: "ABC123" });
    expect(mockRecovery).toHaveBeenCalledWith({ storeId: STORE.id, channelId: CHANNEL, lineUserId: LINE_USER_ID, phone: VALID_INPUT.phone });
    expect(mockBindLine).not.toHaveBeenCalled();
  });
  it("offers the same review flow when a verified account lacks confirmed store membership", async () => {
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    mockMember.mockRejectedValueOnce(new LineIdentityReviewError("store_membership_unconfirmed"));
    mockRecovery.mockResolvedValueOnce({ status: "pending", verificationCode: "ABC123" });
    expect(await submitOnboarding(VALID_INPUT)).toMatchObject({ status: "login_review_pending" });
    expect(mockBindLine).not.toHaveBeenCalled();
  });
  it("consumes an approved recovery even when the Account lookup still reports missing membership", async () => {
    const { completeAuthorizedFirstStoreLogin } = await import("@/server/services/store-member-connection");
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    mockMember.mockRejectedValueOnce(new LineIdentityReviewError("store_membership_unconfirmed"));
    vi.mocked(completeAuthorizedFirstStoreLogin).mockResolvedValueOnce(true);
    expect(await submitOnboarding(VALID_INPUT)).toEqual({ status: "ok" });
    expect(mockRecovery).not.toHaveBeenCalled();
  });
  it("completes staff-authorized first login before the phone collision guard", async () => {
    const { storePhoneNeedsConfirmation, completeAuthorizedFirstStoreLogin } = await import("@/server/services/store-member-connection");
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    vi.mocked(storePhoneNeedsConfirmation).mockResolvedValueOnce(true);
    vi.mocked(completeAuthorizedFirstStoreLogin).mockResolvedValueOnce(true);
    await expect(submitOnboarding(VALID_INPUT)).resolves.toEqual({ status: "ok" });
    expect(completeAuthorizedFirstStoreLogin).toHaveBeenCalledWith({ storeId: STORE.id, phone: VALID_INPUT.phone, candidateLineUserId: LINE_USER_ID, accountScope: null });
    expect(mockBindLine).not.toHaveBeenCalled();
  });
  it("activates the uniquely matched unlinked member after verified LINE login", async () => {
    const { storePhoneNeedsConfirmation } = await import("@/server/services/store-member-connection");
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    vi.mocked(storePhoneNeedsConfirmation).mockResolvedValueOnce(true);
    mockFirstActivation.mockResolvedValueOnce("activated");
    await expect(submitOnboarding(VALID_INPUT)).resolves.toEqual({ status: "ok" });
    expect(mockFirstActivation).toHaveBeenCalledWith({ storeId: STORE.id, lineUserId: LINE_USER_ID, name: VALID_INPUT.name, phone: VALID_INPUT.phone, accountScope: null });
    expect(mockBindLine).not.toHaveBeenCalled();
  });
  it("does not activate an existing Customer from phone input alone", async () => {
    const { storePhoneNeedsConfirmation } = await import("@/server/services/store-member-connection");
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    vi.mocked(storePhoneNeedsConfirmation).mockResolvedValueOnce(true);
    await expect(submitOnboarding(VALID_INPUT)).resolves.toEqual({status:"identity_review_required", referenceId: expect.stringMatching(/^[a-f0-9-]{36}$/)});
    expect(mockBindLine).not.toHaveBeenCalled();
  });
  it.each(["account_owner_conflict", "ambiguous_legacy_identity", "customer_owner_conflict", "store_membership_conflict", "account_unavailable"] as const)("retains private onboarding rejection evidence for %s without granting access", async reason => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockMember.mockRejectedValueOnce(new LineIdentityReviewError(reason));
    const result = await submitOnboarding(VALID_INPUT);
    expect(result).toEqual({ status: "ambiguous", referenceId: expect.stringMatching(/^[a-f0-9-]{36}$/) });
    expect(result).not.toHaveProperty("reason");
    expect(mockBindLine).not.toHaveBeenCalled();
    expect(mockIdentitySync).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith("[line-bind][liff-exchange] identity_review_required", expect.objectContaining({
      extra: expect.objectContaining({ reason, entryPoint: "onboarding", stage: "verified_identity_lookup",
        referenceId: "referenceId" in result ? result.referenceId : undefined }),
    }));
    const evidence = JSON.stringify(warn.mock.calls);
    for (const privateValue of [VALID_INPUT.idToken, VALID_INPUT.phone, VALID_INPUT.name, LINE_USER_ID]) expect(evidence).not.toContain(privateValue);
  });

  it("does not report successful login when the store link fails to persist", async () => {
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    mockBindLine.mockResolvedValue({ status: "already_synced", userId: "user-1", customerId: "customer-1" });
    mockIdentitySync.mockResolvedValue({ status: "error", error: "write_failed" });
    await expect(submitOnboarding(VALID_INPUT)).resolves.toEqual({ status: "service_unavailable" });
  });

  beforeEach(() => {
    mockCoursePhoneLogin.mockReset();
    mockNotificationActivation.mockReset().mockResolvedValue("not_applicable");
    mockFirstActivation.mockReset().mockResolvedValue("review");
    mockRecovery.mockReset().mockResolvedValue({ status: "review" });
    mockIndustry.mockReset().mockResolvedValue("steamfoot");
    mockCourseOnboarding.mockReset();
    mockBeautyOnboarding.mockReset();
    mockMember.mockReset().mockResolvedValue(null);
    vi.stubEnv("CENTRAL_MEMBER_LINE_LOGIN_CHANNEL_ID", CHANNEL);
    mockIdentitySync.mockReset().mockResolvedValue({ status: "upserted" });
    mockVerify.mockReset();
    mockResolveStoreBySlug.mockReset();
    mockBindLine.mockReset();
    mockAuthorizedLiffRebind.mockReset();
    mockAuthorizedLiffRebind.mockResolvedValue({ status: "not_authorized" });
    mockAutoLiffMigration.mockReset();
    mockAutoLiffMigration.mockResolvedValue({ status: "not_eligible" });
    mockAuthorizedFirstCapture.mockReset();
    mockAuthorizedFirstCapture.mockResolvedValue({ status: "not_authorized" });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("requests phone-only course confirmation using only the verified LINE subject and store channel", async () => {
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    mockIndustry.mockResolvedValue("course");
    mockCoursePhoneLogin.mockResolvedValue({ status: "login_review_pending", referenceId: "request", verificationCode: "ABC123" });
    expect(await submitOnboarding({ ...VALID_INPUT, name: "" })).toMatchObject({ status: "login_review_pending" });
    expect(mockCoursePhoneLogin).toHaveBeenCalledWith({ storeId: STORE.id, phone: VALID_INPUT.phone, lineUserId: LINE_USER_ID, identityProvider: "line", channelId: CHANNEL });
    expect(mockCourseOnboarding).not.toHaveBeenCalled();
  });
  it("does not enqueue a course phone request from an invalid LINE token", async () => {
    mockIndustry.mockResolvedValue("course");
    mockVerify.mockRejectedValue(new Error("invalid token"));
    expect(await submitOnboarding({ ...VALID_INPUT, name: "" })).toMatchObject({ status: "service_unavailable" });
    expect(mockCoursePhoneLogin).not.toHaveBeenCalled();
  });

  it("routes verified course onboarding through the atomic service without legacy mutations", async () => {
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    mockIndustry.mockResolvedValue("course");
    mockCourseOnboarding.mockResolvedValue({ status: "identity_review_required" });
    await expect(submitOnboarding(VALID_INPUT)).resolves.toEqual({ status: "identity_review_required" });
    expect(mockCourseOnboarding).toHaveBeenCalledWith(expect.objectContaining({ storeId: STORE.id, lineUserId: LINE_USER_ID }));
    expect(mockBindLine).not.toHaveBeenCalled();
    expect(mockIdentitySync).not.toHaveBeenCalled();
  });
  it("returns a confirmation code and diagnostic reference for an existing course member", async () => {
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    mockIndustry.mockResolvedValue("course");
    mockCourseOnboarding.mockResolvedValue({ status: "login_review_pending", verificationCode: "ABC123" });
    await expect(submitOnboarding(VALID_INPUT)).resolves.toEqual({
      status: "login_review_pending", verificationCode: "ABC123", referenceId: expect.stringMatching(/^[a-f0-9-]{36}$/),
    });
    expect(mockCourseOnboarding).toHaveBeenCalledWith(expect.objectContaining({ channelId: CHANNEL, lineUserId: LINE_USER_ID }));
    expect(mockBindLine).not.toHaveBeenCalled(); expect(mockIdentitySync).not.toHaveBeenCalled();
  });
  it.each(["ok", "identity_review_required", "service_unavailable"])("routes configured beauty registration through its own service: %s", async status => {
    vi.stubEnv("STORE_LINE_CONFIG_JSON", JSON.stringify([{
      storeId: STORE.id, slug: STORE.slug, providerId: "901", loginChannelId: "902",
      messagingProviderId: "901", messagingChannelId: "903", liffId: "902-beauty",
      basicId: "@beauty", destination: "U" + "a".repeat(32),
      accessTokenEnv: "TEST_TOKEN", channelSecretEnv: "TEST_SECRET",
    }]));
    vi.stubEnv("STORE_LINE_ADDITIONAL_CONFIG_JSON", "");
    mockIndustry.mockResolvedValue("beauty");
    mockVerify.mockResolvedValue(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValue(STORE);
    mockBeautyOnboarding.mockResolvedValue({ status });
    expect(await submitOnboarding(VALID_INPUT)).toEqual({ status });
    expect(mockVerify).toHaveBeenCalledWith(VALID_INPUT.idToken, "902");
    expect(mockBeautyOnboarding).toHaveBeenCalledWith({
      storeId: STORE.id, lineUserId: LINE_USER_ID, identityProvider: "line-provider:901",
      name: VALID_INPUT.name, phone: VALID_INPUT.phone, lineName: verifiedOk().displayName,
    });
    expect(mockBindLine).not.toHaveBeenCalled();
    expect(mockIdentitySync).not.toHaveBeenCalled();
    expect(mockCourseOnboarding).not.toHaveBeenCalled();
  });

  // ────────────────────────────────────────────────────────
  // Helper success → ok
  // ────────────────────────────────────────────────────────

  it("uses a verified existing membership before looking up the submitted phone", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockMember.mockResolvedValueOnce({ id: "existing", userId: "owner" });
    expect(await submitOnboarding(VALID_INPUT)).toEqual({ status: "ok" });
    expect(mockBindLine).not.toHaveBeenCalled();
  });
  it("does not suggest retrying a permanent identity collision", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockBindLine.mockResolvedValueOnce({ status: "unique_conflict", conflictTarget: "phone,role" });
    expect(await submitOnboarding(VALID_INPUT)).toEqual({ status: "ambiguous" });
  });
  describe("helper success → ok", () => {
    it("created_new → ok", async () => {
      mockVerify.mockResolvedValueOnce(verifiedOk());
      mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
      mockBindLine.mockResolvedValueOnce({
        status: "created_new",
        customerId: "cust-new",
        userId: "user-new",
        lineAccountSync: "created",
      });
      const r = await submitOnboarding(VALID_INPUT);
      expect(r).toEqual({ status: "ok" });
    });

    it("bound_existing → ok", async () => {
      mockVerify.mockResolvedValueOnce(verifiedOk());
      mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
      mockBindLine.mockResolvedValueOnce({
        status: "bound_existing",
        customerId: "cust-staff",
        userId: "user-new",
        userCreated: true,
        lineAccountSync: "created",
      });
      const r = await submitOnboarding(VALID_INPUT);
      expect(r).toEqual({ status: "ok" });
    });

    it("already_synced → ok", async () => {
      mockVerify.mockResolvedValueOnce(verifiedOk());
      mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
      mockBindLine.mockResolvedValueOnce({
        status: "already_synced",
        customerId: "cust-existing",
        userId: "user-existing",
      });
      const r = await submitOnboarding(VALID_INPUT);
      expect(r).toEqual({ status: "ok" });
    });
  });

  // ────────────────────────────────────────────────────────
  // Helper validation_error → invalid_phone / service_unavailable
  // ────────────────────────────────────────────────────────

  it("helper validation_error.invalid_phone → invalid_phone", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockBindLine.mockResolvedValueOnce({
      status: "validation_error",
      reason: "invalid_phone",
    });
    const r = await submitOnboarding(VALID_INPUT);
    expect(r).toEqual({ status: "invalid_phone" });
  });

  it("helper validation_error.missing_input → service_unavailable (caller bug)", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockBindLine.mockResolvedValueOnce({
      status: "validation_error",
      reason: "missing_input",
    });
    const r = await submitOnboarding(VALID_INPUT);
    expect(r).toEqual({ status: "service_unavailable" });
  });

  // ────────────────────────────────────────────────────────
  // Helper rejection → 顧客面 status
  // ────────────────────────────────────────────────────────

  it("already_bound_to_other_line → bound_other", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockBindLine.mockResolvedValueOnce({
      status: "already_bound_to_other_line",
      customerId: "cust-y",
      existingLineUserId: "U_other_line",
    });
    const r = await submitOnboarding(VALID_INPUT);
    expect(r).toEqual({ status: "bound_other" });
  });

  it("allows authorized first capture when a legacy notification recipient blocks binding", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockBindLine.mockResolvedValueOnce({
      status: "already_bound_to_other_line",
      customerId: "cust-y",
      existingLineUserId: "U_messaging_recipient",
    });
    mockAuthorizedFirstCapture.mockResolvedValueOnce({ status: "executed", requestId: "capture-1" });
    expect(await submitOnboarding(VALID_INPUT)).toEqual({ status: "ok" });
    expect(mockAuthorizedFirstCapture).toHaveBeenCalledWith({
      storeId: STORE.id,
      customerId: "cust-y",
      phone: VALID_INPUT.phone,
      candidateLineUserId: LINE_USER_ID,
    });
  });

  it("keeps a conflicting first-capture identity blocked", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockBindLine.mockResolvedValueOnce({
      status: "already_bound_to_other_line", customerId: "cust-y", existingLineUserId: "U_other",
    });
    mockAuthorizedFirstCapture.mockResolvedValueOnce({ status: "rejected", code: "LOGIN_IDENTITY_CONFLICT" });
    expect(await submitOnboarding(VALID_INPUT)).toEqual({ status: "bound_other" });
  });

  it("owner-authorized LIFF Login migration → ok without changing notification identity", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockBindLine.mockResolvedValueOnce({
      status: "already_bound_to_other_line",
      customerId: "cust-y",
      existingLineUserId: "U_messaging_recipient",
    });
    mockAuthorizedLiffRebind.mockResolvedValueOnce({
      status: "executed",
      requestId: "request-1",
    });

    const r = await submitOnboarding(VALID_INPUT);

    expect(r).toEqual({ status: "ok" });
    expect(mockAuthorizedLiffRebind).toHaveBeenCalledWith({
      storeId: STORE.id,
      customerId: "cust-y",
      phone: VALID_INPUT.phone,
      candidateLineUserId: LINE_USER_ID,
    });
  });

  it("recent exact new-customer LIFF migration → ok without staff interruption", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockBindLine.mockResolvedValueOnce({
      status: "already_bound_to_other_line",
      customerId: "cust-recent",
      existingLineUserId: "U_retired_liff",
    });
    mockAutoLiffMigration.mockResolvedValueOnce({ status: "executed" });

    const r = await submitOnboarding(VALID_INPUT);

    expect(r).toEqual({ status: "ok" });
    expect(mockAutoLiffMigration).toHaveBeenCalledWith({
      storeId: STORE.id,
      customerId: "cust-recent",
      phone: VALID_INPUT.phone,
      name: VALID_INPUT.name,
      candidateLineUserId: LINE_USER_ID,
    });
    expect(mockAuthorizedLiffRebind).not.toHaveBeenCalled();
  });

  it("phone_taken_by_other_user → phone_taken_by_login_account", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockBindLine.mockResolvedValueOnce({
      status: "phone_taken_by_other_user",
      customerId: "cust-z",
      sameLineUserId: false,
    });
    const r = await submitOnboarding(VALID_INPUT);
    expect(r).toEqual({ status: "phone_taken_by_login_account" });
    expect(mockAuthorizedLiffRebind).toHaveBeenCalled();
    expect(mockAuthorizedFirstCapture).toHaveBeenCalled();
  });

  it("owner-authorized old-LIFF rebind also repairs phone_taken_by_other_user", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockBindLine.mockResolvedValueOnce({
      status: "phone_taken_by_other_user",
      customerId: "cust-jian",
      sameLineUserId: false,
    });
    mockAuthorizedLiffRebind.mockResolvedValueOnce({
      status: "executed",
      requestId: "request-jian",
    });

    const r = await submitOnboarding(VALID_INPUT);

    expect(r).toEqual({ status: "ok" });
    expect(mockAuthorizedLiffRebind).toHaveBeenCalledWith({
      storeId: STORE.id,
      customerId: "cust-jian",
      phone: VALID_INPUT.phone,
      candidateLineUserId: LINE_USER_ID,
    });
    expect(mockAuthorizedFirstCapture).not.toHaveBeenCalled();
  });

  it("ambiguous_multiple_candidates → ambiguous", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockBindLine.mockResolvedValueOnce({
      status: "ambiguous_multiple_candidates",
      candidateIds: ["a", "b"],
    });
    const r = await submitOnboarding(VALID_INPUT);
    expect(r).toEqual({ status: "ambiguous" });
  });

  // ────────────────────────────────────────────────────────
  // Verify errors
  // ────────────────────────────────────────────────────────

  it("verify EXPIRED → expired", async () => {
    mockVerify.mockRejectedValueOnce(
      new LiffIdTokenError("EXPIRED", "idToken expired")
    );
    const r = await submitOnboarding(VALID_INPUT);
    expect(r).toEqual({ status: "expired" });
    // 不該繼續走到 helper
    expect(mockResolveStoreBySlug).not.toHaveBeenCalled();
    expect(mockBindLine).not.toHaveBeenCalled();
  });

  it("verify NETWORK → service_unavailable", async () => {
    mockVerify.mockRejectedValueOnce(
      new LiffIdTokenError("NETWORK", "ENOTFOUND")
    );
    const r = await submitOnboarding(VALID_INPUT);
    expect(r).toEqual({ status: "service_unavailable" });
    expect(mockBindLine).not.toHaveBeenCalled();
  });

  it("verify AUD_MISMATCH → service_unavailable (顧客面不細分)", async () => {
    mockVerify.mockRejectedValueOnce(
      new LiffIdTokenError("AUD_MISMATCH", "aud mismatch")
    );
    const r = await submitOnboarding(VALID_INPUT);
    expect(r).toEqual({ status: "service_unavailable" });
  });

  it("verify ISS_MISMATCH → service_unavailable", async () => {
    mockVerify.mockRejectedValueOnce(
      new LiffIdTokenError("ISS_MISMATCH", "iss mismatch")
    );
    const r = await submitOnboarding(VALID_INPUT);
    expect(r).toEqual({ status: "service_unavailable" });
  });

  it("verify INVALID → service_unavailable", async () => {
    mockVerify.mockRejectedValueOnce(
      new LiffIdTokenError("INVALID", "bad signature")
    );
    const r = await submitOnboarding(VALID_INPUT);
    expect(r).toEqual({ status: "service_unavailable" });
  });

  it("verify throws non-LiffIdTokenError → service_unavailable", async () => {
    mockVerify.mockRejectedValueOnce(new Error("unexpected"));
    const r = await submitOnboarding(VALID_INPUT);
    expect(r).toEqual({ status: "service_unavailable" });
  });

  // ────────────────────────────────────────────────────────
  // Store / config edges
  // ────────────────────────────────────────────────────────

  it("resolveStoreBySlug returns null → service_unavailable", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(null);
    const r = await submitOnboarding(VALID_INPUT);
    expect(r).toEqual({ status: "service_unavailable" });
    expect(mockBindLine).not.toHaveBeenCalled();
  });

  // ────────────────────────────────────────────────────────
  // Input shape edges
  // ────────────────────────────────────────────────────────

  it("missing idToken in input → service_unavailable (caller bug)", async () => {
    const r = await submitOnboarding({ ...VALID_INPUT, idToken: "" });
    expect(r).toEqual({ status: "service_unavailable" });
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it("missing storeSlug in input → service_unavailable", async () => {
    const r = await submitOnboarding({ ...VALID_INPUT, storeSlug: "" });
    expect(r).toEqual({ status: "service_unavailable" });
  });

  it("empty name in input → service_unavailable (caller should pre-validate)", async () => {
    const r = await submitOnboarding({ ...VALID_INPUT, name: "" });
    expect(r).toEqual({ status: "service_unavailable" });
  });

  it("empty phone in input → service_unavailable (caller should pre-validate)", async () => {
    const r = await submitOnboarding({ ...VALID_INPUT, phone: "" });
    expect(r).toEqual({ status: "service_unavailable" });
  });

  // ────────────────────────────────────────────────────────
  // Helper invocation contract
  // ────────────────────────────────────────────────────────

  it("passes verified lineUserId / lineName / storeId to helper", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk({ displayName: "DisplayName from LINE" }));
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockBindLine.mockResolvedValueOnce({
      status: "created_new",
      customerId: "c",
      userId: "u",
      lineAccountSync: "created",
    });

    await submitOnboarding(VALID_INPUT);

    expect(mockBindLine).toHaveBeenCalledWith({
      storeId: STORE.id,
      lineUserId: LINE_USER_ID,
      lineName: "DisplayName from LINE",
      phone: VALID_INPUT.phone,
      name: VALID_INPUT.name,
      allowCreate: true,
    });
  });

  it.each([
    { id: "store-zhubei", slug: "zhubei", name: "暖暖蒸足" },
    { id: "store-hsinchu", slug: "hsinchu", name: "以斯帖蒸足坊" },
    { id: "store-taichung", slug: "taichung", name: "暖沐蒸足" },
    { id: "store-future", slug: "future-store", name: "未來新門市" },
  ])("allows atomic new-member creation for $name", async (store) => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(store);
    mockBindLine.mockResolvedValueOnce({
      status: "created_new",
      customerId: `customer-${store.slug}`,
      userId: `user-${store.slug}`,
      lineAccountSync: "created",
    });

    await expect(
      submitOnboarding({ ...VALID_INPUT, storeSlug: store.slug }),
    ).resolves.toEqual({ status: "ok" });
    expect(mockBindLine).toHaveBeenLastCalledWith(
      expect.objectContaining({ storeId: store.id, allowCreate: true }),
    );
  });

  it("verifies idToken with the central member LINE channel", async () => {
    mockVerify.mockResolvedValueOnce(verifiedOk());
    mockResolveStoreBySlug.mockResolvedValueOnce(STORE);
    mockBindLine.mockResolvedValueOnce({
      status: "already_synced",
      customerId: "c",
      userId: "u",
    });

    await submitOnboarding(VALID_INPUT);

    expect(mockVerify).toHaveBeenCalledWith(VALID_INPUT.idToken, CHANNEL);
  });
});


vi.mock("@/server/services/store-liff-context", async importOriginal => ({
  ...await importOriginal<typeof import("@/server/services/store-liff-context")>(),
  assertStoreLiffContext: vi.fn().mockResolvedValue(undefined),
}));
