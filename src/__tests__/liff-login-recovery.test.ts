import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ transaction: vi.fn(), access: vi.fn(), context: vi.fn(), module: vi.fn(), assertContext: vi.fn(),
  store: { findUnique: vi.fn() }, customer: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  user: { findUnique: vi.fn(), create: vi.fn() }, account: { findUnique: vi.fn(), findMany: vi.fn() },
  link: { findFirst: vi.fn(), findMany: vi.fn() },
  request: { findUnique: vi.fn(), findFirst: vi.fn(), upsert: vi.fn(), update: vi.fn(), updateMany: vi.fn(), count: vi.fn() }, completeFirst: vi.fn(), verifiedMember: vi.fn(),
  grant: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() }, audit: vi.fn(),
  reminder: { findMany: vi.fn(), update: vi.fn() }, executeRaw: vi.fn() }));
const tx = { $queryRaw: vi.fn(), customer: m.customer, user: m.user, account: m.account,
  customerIdentityLink: m.link, storeMemberConnection: m.request, lineRebindRequest: m.grant, auditLog: { create: m.audit },
  storeCustomerRequest: m.reminder, $executeRaw: m.executeRaw };
vi.mock("@/lib/db", () => ({ prisma: { $transaction: m.transaction, store: m.store, storeMemberConnection: m.request, lineRebindRequest: m.grant } }));
vi.mock("@/server/services/store-member-connection", () => ({ completeAuthorizedFirstStoreLogin: m.completeFirst }));
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: m.module }));
vi.mock("@/server/services/inventory", () => ({ inventoryTransactionAccess: m.access }));
vi.mock("@/server/services/store-liff-context", () => ({ resolveStoreLiffContext: m.context, assertStoreLiffContext: m.assertContext }));
// Only external I/O boundaries are stubbed; the actual relay history helper remains in use.
vi.mock("@/lib/line", () => ({ getUserProfile: vi.fn() }));
vi.mock("@/server/services/digital-manager-notices", () => ({ recordDigitalManagerNotice: vi.fn() }));
vi.mock("@/server/services/operation-audit", () => ({ recordOperationAudit: vi.fn() }));
vi.mock("@/server/services/store-operation-module", () => ({ storeOperationModule: vi.fn() }));
vi.mock("@/server/services/store-manager-line-notifications", () => ({ notifyStoreManagerOnLine: vi.fn() }));
vi.mock("@/server/services/verified-line-customer", () => ({ resolveVerifiedLineCustomer: m.verifiedMember }));
import { requestLiffLoginRecovery, approveLiffLoginRecovery, completeApprovedLiffLoginRecovery, settleVerifiedLiffLoginRequest } from "@/server/services/liff-login-recovery";
import { sha256 } from "@/server/services/line-rebind";
import type { InventoryContext } from "@/server/services/inventory";
const input = { storeId: "s", channelId: "123", lineUserId: "U-verified", phone: "0912345678" };
const fingerprint = sha256(JSON.stringify(["s", "line", input.lineUserId]));
const customer = { id: "c", name: "會員", phone: input.phone, userId: "u", mergedIntoCustomerId: null, identityLinks: [{ userId: "u" }] };
const ctx = { storeId: "s", user: { id: "staff", role: "OWNER" } } as unknown as InventoryContext;
const pending = () => ({ id: "r", storeId: "s", customerId: "c", phone: input.phone, identityProvider: "line", channelKey: "login:123",
  lineUserId: "login:" + fingerprint, verificationCode: "ABC123", status: "PENDING", expiresAt: new Date(Date.now() + 60_000) });
beforeEach(() => {
  vi.resetAllMocks();
  m.module.mockResolvedValue("steamfoot");
  m.transaction.mockImplementation(async callback => callback(tx));
  m.access.mockResolvedValue(() => true);
  m.store.findUnique.mockResolvedValue({ slug: "store" });
  m.context.mockResolvedValue({ identityProvider: "line", channelId: "123", config: null });
  m.customer.findMany.mockResolvedValue([customer]);
  m.account.findUnique.mockResolvedValue(null); m.account.findMany.mockResolvedValue([{ providerAccountId: "old" }]);
  m.link.findFirst.mockResolvedValue(null); m.link.findMany.mockResolvedValue([{ userId: "u", providerAccountId: "old", lineUserId: "old" }]);
  m.user.findUnique.mockResolvedValue({ status: "ACTIVE", role: "CUSTOMER" });
  m.user.create.mockResolvedValue({ id: "new-user" });
  m.request.findUnique.mockResolvedValue(null); m.request.findFirst.mockResolvedValue(pending());
  m.grant.findFirst.mockResolvedValue(null); m.grant.create.mockResolvedValue({ id: "grant" });
  m.reminder.findMany.mockResolvedValue([]); m.request.count.mockResolvedValue(0);
});
describe("verified login recovery request", () => {
  it("allows in-person display only for an unclaimed record with no competing claims", async () => {
    m.customer.findMany.mockResolvedValue([{ ...customer, userId: null, lineLinkStatus: "UNLINKED", identityLinks: [] }]);
    m.request.findFirst.mockResolvedValue(null);
    m.user.findUnique.mockResolvedValue(null);
    m.customer.findFirst.mockResolvedValue(null);
    expect(await requestLiffLoginRecovery(input)).toMatchObject({ status: "pending", inPersonOption: true });
    m.user.findUnique.mockResolvedValueOnce({ id: "another-owner" });
    expect(await requestLiffLoginRecovery(input)).not.toHaveProperty("inPersonOption");
    m.customer.findFirst.mockResolvedValueOnce({ id: "shared-contact" });
    expect(await requestLiffLoginRecovery(input)).not.toHaveProperty("inPersonOption");
    m.request.findFirst.mockResolvedValueOnce(pending());
    expect(await requestLiffLoginRecovery(input)).not.toHaveProperty("inPersonOption");
    m.grant.findFirst.mockResolvedValueOnce({ id: "other" });
    expect(await requestLiffLoginRecovery(input)).not.toHaveProperty("inPersonOption");
    expect(m.user.create).not.toHaveBeenCalled();
    expect(m.customer.update).not.toHaveBeenCalled();
  });
  it("only queues a fingerprint and code; preserves account, membership and notification", async () => {
    expect(await requestLiffLoginRecovery(input)).toEqual({ status: "pending", verificationCode: expect.stringMatching(/^[A-F0-9]{6}$/) });
    expect(m.request.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({
      lineUserId: "login:" + fingerprint, channelKey: "login:123", status: "PENDING", centralUserId: null,
    }) }));
    expect(JSON.stringify(m.request.upsert.mock.calls)).not.toContain(input.lineUserId);
    expect(m.customer.update).not.toHaveBeenCalled(); expect(m.grant.create).not.toHaveBeenCalled(); expect(m.user.create).not.toHaveBeenCalled();
  });
  it("keeps the same pending code and expiry on repeated submissions", async () => {
    const previous = pending(); m.request.findUnique.mockResolvedValue(previous);
    expect(await requestLiffLoginRecovery(input)).toEqual({ status: "pending", verificationCode: "ABC123" });
    expect(m.request.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({ expiresAt: previous.expiresAt }) }));
  });
  it("rejects expired, replaced and missing confirmation codes from a stale notify button", async () => {
    for (const previous of [null, { ...pending(), expiresAt: new Date(0) }, { ...pending(), verificationCode: "DEF456" }]) {
      m.request.findUnique.mockResolvedValue(previous);
      expect(await requestLiffLoginRecovery({ ...input, existingVerificationCode: "ABC123" })).toEqual({ status: "unavailable" });
      expect(m.request.upsert).not.toHaveBeenCalled();
    }
    m.request.findUnique.mockResolvedValue(pending());
    expect(await requestLiffLoginRecovery({ ...input, existingVerificationCode: "ABC123" })).toMatchObject({ status: "pending", verificationCode: "ABC123" });
  });
  it("requires new confirmation after expiry instead of reusing approval", async () => {
    m.request.findUnique.mockResolvedValue({ ...pending(), status: "APPROVED", expiresAt: new Date(0) });
    expect(await requestLiffLoginRecovery(input)).toMatchObject({ status: "pending" });
    expect(m.request.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({ status: "PENDING", confirmedAt: null, confirmedByUserId: null }) }));
  });
  it.each([[], [customer, { ...customer, id: "duplicate" }]].map(rows => ({ rows })))("does not queue ambiguous/missing phones", async ({ rows }) => {
    m.customer.findMany.mockResolvedValue(rows);
    expect(await requestLiffLoginRecovery(input)).toEqual({ status: "review" }); expect(m.request.upsert).not.toHaveBeenCalled();
  });
  it("rejects a candidate account owned by somebody else", async () => {
    m.account.findUnique.mockResolvedValue({ userId: "other" });
    expect(await requestLiffLoginRecovery(input)).toEqual({ status: "review" }); expect(m.request.upsert).not.toHaveBeenCalled();
  });
  it("rejects a candidate already linked to another store member", async () => {
    m.link.findFirst.mockResolvedValue({ id: "conflict" });
    expect(await requestLiffLoginRecovery(input)).toEqual({ status: "review" }); expect(m.request.upsert).not.toHaveBeenCalled();
  });
  it("keeps lookup outages retryable", async () => {
    m.customer.findMany.mockRejectedValue(new Error("db down"));
    expect(await requestLiffLoginRecovery(input)).toEqual({ status: "unavailable" });
  });
});
describe("staff approval of verified login recovery", () => {
  it("approves a legacy course member's exact Login proof using the existing messaging owner", async () => {
    m.module.mockResolvedValue("course");
    m.customer.findMany.mockResolvedValue([{ ...customer, userId: null }]);
    m.account.findMany.mockResolvedValue([]); m.link.findMany.mockResolvedValue([]);
    await approveLiffLoginRecovery(ctx, "r", "c", "ABC123");
    expect(m.assertContext).toHaveBeenCalledWith({ id: "s", slug: "store" }, expect.objectContaining({ channelId: "123" }));
    expect(m.user.create).not.toHaveBeenCalled(); expect(m.customer.update).not.toHaveBeenCalled();
    expect(m.grant.create).toHaveBeenCalledWith({ data: expect.objectContaining({ reason: "LIFF_LOGIN_FIRST_CAPTURE_V1:verified:" + fingerprint }) });
  });
  it("rejects an unconfigured course audience before changing membership", async () => {
    m.module.mockResolvedValue("course"); m.assertContext.mockRejectedValue(new Error("channel mismatch"));
    await expect(approveLiffLoginRecovery(ctx, "r", "c", "ABC123")).rejects.toThrow("channel mismatch");
    expect(m.transaction).not.toHaveBeenCalled();
  });
  it.each(["beauty", "spa"])("does not extend legacy Login recovery to %s", async industry => {
    m.module.mockResolvedValue(industry);
    await expect(approveLiffLoginRecovery(ctx, "r", "c", "ABC123")).rejects.toThrow();
    expect(m.transaction).not.toHaveBeenCalled();
  });
  it("preserves independent provider isolation", async () => {
    m.module.mockResolvedValue("course"); m.context.mockResolvedValue({ config: {}, identityProvider: "line-provider:901" });
    await expect(approveLiffLoginRecovery(ctx, "r", "c", "ABC123")).rejects.toThrow(/本店/);
    expect(m.transaction).not.toHaveBeenCalled();
  });
  it("creates an exact one-time grant and audit, without changing notification or Login credentials", async () => {
    await approveLiffLoginRecovery(ctx, "r", "c", "ABC123");
    expect(m.grant.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      storeId: "s", customerId: "c", createdByUserId: "staff", phoneHash: sha256(input.phone), oldUserIdHash: sha256("old"),
      reason: "LIFF_LOGIN_CHANNEL_MIGRATION_V1:verified:" + fingerprint, status: "PENDING_CAPTURE",
      untilUsed: true,
    }) });
    expect(m.customer.update).not.toHaveBeenCalled(); expect(m.audit).toHaveBeenCalledOnce();
    expect(m.grant.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "EXPIRED" }) }));
  });
  it("preserves an existing matching grant and upgrades it until used", async () => {
    m.grant.findFirst.mockResolvedValue({ id: "existing", status: "PENDING_CAPTURE", consumedAt: null,
      reason: "LIFF_LOGIN_CHANNEL_MIGRATION_V1:verified:" + fingerprint,
      phoneHash: sha256(input.phone), oldUserIdHash: sha256("old") });
    m.grant.update.mockResolvedValue({ id: "existing" });
    await approveLiffLoginRecovery(ctx, "r", "c", "ABC123");
    expect(m.grant.update).toHaveBeenCalledWith({ where: { id: "existing" }, data: { untilUsed: true } });
    expect(m.grant.create).not.toHaveBeenCalled();
    expect(m.grant.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ untilUsed: false }) }));
  });
  it("creates an owner and pinned FIRST capture only after staff confirms an unowned trial record", async () => {
    m.customer.findMany.mockResolvedValue([{ ...customer, userId: null, identityLinks: [] }]);
    m.user.findUnique.mockResolvedValue(null); m.account.findMany.mockResolvedValue([]); m.link.findMany.mockResolvedValue([]);
    await approveLiffLoginRecovery(ctx, "r", "c", "ABC123");
    expect(m.customer.update).toHaveBeenCalledWith({ where: { id: "c" }, data: { userId: "new-user" } });
    expect(m.grant.create).toHaveBeenCalledWith({ data: expect.objectContaining({ reason: "LIFF_LOGIN_FIRST_CAPTURE_V1:verified:" + fingerprint, oldUserIdHash: null }) });
  });
  it.each([
    { status: "PENDING", expiresAt: new Date(0) }, { channelKey: "login:changed" }, { channelKey: "messaging" }, { lineUserId: "unverified" },
  ])("rejects stale, wrong-channel and notification requests: %o", async changes => {
    m.request.findFirst.mockResolvedValue({ ...pending(), ...changes });
    await expect(approveLiffLoginRecovery(ctx, "r", "c", "ABC123")).rejects.toThrow(); expect(m.grant.create).not.toHaveBeenCalled();
  });
  it("rechecks revoked staff permissions before approving", async () => {
    m.access.mockResolvedValue(() => false);
    await expect(approveLiffLoginRecovery(ctx, "r", "c", "ABC123")).rejects.toThrow(/權限/); expect(m.request.findFirst).not.toHaveBeenCalled();
  });
  it("does not replace a different active recovery", async () => {
    m.grant.findFirst.mockResolvedValue({ reason: "different", status: "PENDING_CAPTURE" });
    await expect(approveLiffLoginRecovery(ctx, "r", "c", "ABC123")).rejects.toThrow(/其他身分/); expect(m.grant.create).not.toHaveBeenCalled();
  });
  it("rejects an inactive owner", async () => {
    m.user.findUnique.mockResolvedValue({ status: "SUSPENDED", role: "CUSTOMER" });
    await expect(approveLiffLoginRecovery(ctx, "r", "c", "ABC123")).rejects.toThrow(); expect(m.grant.create).not.toHaveBeenCalled();
  });
  it("rejects a stale panel confirmation code after the request was renewed", async () => {
    m.request.findFirst.mockResolvedValue({ ...pending(), verificationCode: "NEW123" });
    await expect(approveLiffLoginRecovery(ctx, "r", "c", "ABC123")).rejects.toThrow();
    expect(m.grant.create).not.toHaveBeenCalled();
  });
  it("does not report expired or already-approved requests as newly authorized", async () => {
    m.request.findFirst.mockResolvedValue({ ...pending(), status: "APPROVED" });
    await expect(approveLiffLoginRecovery(ctx, "r", "c", "ABC123")).rejects.toThrow(/已確認/);
    expect(m.grant.create).not.toHaveBeenCalled();
  });
});

describe("login-review reminder follows the staff confirmation (regression 12/05)", () => {
  it("closes the customer's open 「會員專區登入待核對」 item as 已處理 when staff confirm", async () => {
    m.user.findUnique.mockImplementation(async (args: { select?: { name?: boolean } }) =>
      args.select?.name ? { name: "店長" } : { status: "ACTIVE", role: "CUSTOMER" });
    m.reminder.findMany.mockResolvedValue([{ id: "req-1", status: "PENDING", history: [] }]);
    await approveLiffLoginRecovery(ctx, "r", "c", "ABC123");
    const key = sha256(JSON.stringify(["s", "line-login-review", "c"]));
    expect(m.reminder.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { storeId: "s", requesterKey: key, status: { in: ["PENDING", "IN_PROGRESS"] } } }));
    expect(m.reminder.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "req-1" },
      data: expect.objectContaining({ status: "DONE", statusByName: "店長", statusById: "staff",
        history: [expect.objectContaining({ kind: "status", from: "PENDING", to: "DONE", outcome: "HANDLED", by: "店長" })] }) }));
    expect(m.executeRaw).toHaveBeenCalledTimes(1);
  });
  it("keeps the item open while another LINE account's claim on the same customer is still pending", async () => {
    m.reminder.findMany.mockResolvedValue([{ id: "req-1", status: "PENDING", history: [] }]);
    m.request.count.mockResolvedValue(1);
    await approveLiffLoginRecovery(ctx, "r", "c", "ABC123");
    expect(m.request.count).toHaveBeenCalledWith({ where: expect.objectContaining({ storeId: "s", customerId: "c", status: "PENDING",
      lineUserId: { startsWith: "login:", not: "login:" + fingerprint } }) });
    expect(m.reminder.update).not.toHaveBeenCalled();
  });
  it("does nothing to the reminders when the confirmation is refused", async () => {
    m.request.findFirst.mockResolvedValue({ ...pending(), status: "APPROVED" });
    m.reminder.findMany.mockResolvedValue([{ id: "req-1", status: "PENDING", history: [] }]);
    await expect(approveLiffLoginRecovery(ctx, "r", "c", "ABC123")).rejects.toThrow();
    expect(m.reminder.update).not.toHaveBeenCalled();
  });
});

describe("staff-approved Login request completes on next open", () => {
  it("passes the store-Provider marker through, so the new Login id is never taken as the central id", async () => {
    m.request.findUnique.mockResolvedValue({ status: "APPROVED", phone: input.phone, channelKey: "login:123", customerId: "c" });
    m.grant.findFirst.mockResolvedValue({ id: "pinned" }); m.completeFirst.mockResolvedValue(true);
    expect(await completeApprovedLiffLoginRecovery("s", input.lineUserId, "123", "store-provider:2005377483")).toBe(true);
    expect(m.completeFirst).toHaveBeenCalledWith(expect.objectContaining({ accountScope: "store-provider:2005377483" }));
  });
  const approved = { status: "APPROVED", phone: input.phone, channelKey: "login:123", customerId: "c" };
  it("uses the approved request's stored phone for the exact verified subject", async () => {
    m.request.findUnique.mockResolvedValue(approved);
    m.grant.findFirst.mockResolvedValue({ id: "pinned" });
    m.completeFirst.mockResolvedValue(true);
    expect(await completeApprovedLiffLoginRecovery("s", input.lineUserId, "123")).toBe(true);
    expect(m.request.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { storeId_lineUserId: { storeId: "s", lineUserId: "login:" + fingerprint } } }));
    // Only an unused grant pinned to exactly this subject counts.
    expect(m.grant.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
      storeId: "s", customerId: "c", status: "PENDING_CAPTURE", consumedAt: null, untilUsed: true, reason: { endsWith: ":verified:" + fingerprint } }) }));
    expect(m.completeFirst).toHaveBeenCalledWith({ storeId: "s", phone: input.phone, candidateLineUserId: input.lineUserId, accountScope: null });
  });
  it.each([null, { ...approved, status: "PENDING" }, { ...approved, channelKey: "dest" }, { ...approved, customerId: null }])("does nothing without a staff-approved Login request", async row => {
    m.request.findUnique.mockResolvedValue(row);
    m.grant.findFirst.mockResolvedValue({ id: "pinned" });
    expect(await completeApprovedLiffLoginRecovery("s", input.lineUserId, "123")).toBe(false); expect(m.completeFirst).not.toHaveBeenCalled();
  });
  it("ignores an approval from another Login channel", async () => {
    m.request.findUnique.mockResolvedValue(approved); m.grant.findFirst.mockResolvedValue({ id: "pinned" });
    expect(await completeApprovedLiffLoginRecovery("s", input.lineUserId, "999")).toBe(false); expect(m.completeFirst).not.toHaveBeenCalled();
  });
  it("an old approval whose pinned grant was used (or replaced by an unpinned one) never completes", async () => {
    m.request.findUnique.mockResolvedValue(approved); m.grant.findFirst.mockResolvedValue(null);
    expect(await completeApprovedLiffLoginRecovery("s", input.lineUserId, "123")).toBe(false); expect(m.completeFirst).not.toHaveBeenCalled();
  });
});

describe("settling a verified login without staff approval", () => {
  const subject = { storeId: "s", channelId: "123", lineUserId: input.lineUserId, customerId: "c", userId: "u" };
  it("retires only the exact pending request and never fabricates an approval", async () => {
    m.verifiedMember.mockResolvedValue({ id: "c", userId: "u" });
    m.request.updateMany.mockResolvedValue({ count: 1 });
    await settleVerifiedLiffLoginRequest(subject);
    expect(m.verifiedMember).toHaveBeenCalledWith("s", input.lineUserId, { identityProvider: "line", database: tx });
    expect(m.request.updateMany).toHaveBeenCalledWith({
      where: { id: "r", storeId: "s", channelKey: "login:123", lineUserId: "login:" + fingerprint, customerId: "c", identityProvider: "line", status: "PENDING" },
      data: { status: "RESOLVED" },
    });
    expect(m.grant.create).not.toHaveBeenCalled();
    expect(m.customer.update).not.toHaveBeenCalled();
  });
  it.each([null, { id: "other-c", userId: "u" }, { id: "c", userId: "other-u" }])("leaves an unverified or conflicting request alone: %j", async member => {
    m.verifiedMember.mockResolvedValue(member);
    await settleVerifiedLiffLoginRequest(subject);
    expect(m.request.updateMany).not.toHaveBeenCalled();
    expect(m.reminder.update).not.toHaveBeenCalled();
  });
  it("does not start a writing transaction if there is no exact pending request", async () => {
    m.request.findFirst.mockResolvedValue(null);
    await settleVerifiedLiffLoginRequest(subject);
    expect(m.transaction).not.toHaveBeenCalled();
  });
});
