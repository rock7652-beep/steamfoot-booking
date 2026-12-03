import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ transaction: vi.fn(), access: vi.fn(), context: vi.fn(), module: vi.fn(), assertContext: vi.fn(),
  store: { findUnique: vi.fn() }, customer: { findMany: vi.fn(), update: vi.fn() },
  user: { findUnique: vi.fn(), create: vi.fn() }, account: { findUnique: vi.fn(), findMany: vi.fn() },
  link: { findFirst: vi.fn(), findMany: vi.fn() },
  request: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), upsert: vi.fn(), update: vi.fn() },
  bound: vi.fn(), completeFirst: vi.fn(),
  grant: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() }, audit: vi.fn() }));
const tx = { $queryRaw: vi.fn(), customer: { ...m.customer, findFirst: m.bound }, user: m.user, account: m.account,
  customerIdentityLink: m.link, storeMemberConnection: m.request, lineRebindRequest: m.grant, auditLog: { create: m.audit } };
vi.mock("@/lib/db", () => ({ prisma: { $transaction: m.transaction, store: m.store, storeMemberConnection: m.request } }));
vi.mock("@/server/services/store-member-connection", () => ({ completeAuthorizedFirstStoreLogin: m.completeFirst }));
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: m.module }));
vi.mock("@/server/services/inventory", () => ({ inventoryTransactionAccess: m.access }));
vi.mock("@/server/services/store-liff-context", () => ({ resolveStoreLiffContext: m.context, assertStoreLiffContext: m.assertContext }));
import { requestLiffLoginRecovery, approveLiffLoginRecovery, confirmLiffLoginRecoveryFromBoundLine, completeApprovedLiffLoginRecovery, SELF_CONFIRM_WINDOW_MS } from "@/server/services/liff-login-recovery";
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
});
describe("verified login recovery request", () => {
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

describe("member confirms a fresh Login request from the LINE this store already bound", () => {
  const boundUid = "U" + "a".repeat(32);
  const fresh = () => ({ ...pending(), updatedAt: new Date() });
  const send = (code = "abc123") => confirmLiffLoginRecoveryFromBoundLine({ storeId: "s", messagingLineUserId: boundUid, verificationCode: code });
  beforeEach(() => {
    m.request.findMany.mockResolvedValue([fresh()]);
    m.bound.mockResolvedValue({ id: "c" });
    m.customer.findMany.mockResolvedValue([{ ...customer, userId: null, identityLinks: [] }]);
    m.user.findUnique.mockResolvedValue(null); m.account.findMany.mockResolvedValue([]); m.link.findMany.mockResolvedValue([]);
  });
  it("grants the exact pinned capture with the member as actor; notification identity untouched", async () => {
    expect(await send()).toBe("confirmed");
    expect(m.request.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ storeId: "s", verificationCode: "ABC123", status: "PENDING" }) }));
    expect(m.bound).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: "c", storeId: "s", lineUserId: boundUid, lineLinkStatus: "LINKED", mergedIntoCustomerId: null }) }));
    expect(m.grant.create).toHaveBeenCalledWith({ data: expect.objectContaining({ createdByUserId: "new-user",
      reason: "LIFF_LOGIN_FIRST_CAPTURE_V1:verified:" + fingerprint, untilUsed: true }) });
    expect(m.customer.update).toHaveBeenCalledWith({ where: { id: "c" }, data: { userId: "new-user" } });
    expect(JSON.stringify(m.customer.update.mock.calls)).not.toContain("lineUserId");
    expect(m.audit).toHaveBeenCalledWith({ data: expect.objectContaining({ afterJson: expect.objectContaining({ basis: "bound_store_messaging_sent_code" }) }) });
  });
  it("rejects a sender that is not the LINE bound to that same customer", async () => {
    m.bound.mockResolvedValue(null);
    expect(await send()).toBe("review"); expect(m.grant.create).not.toHaveBeenCalled(); expect(m.user.create).not.toHaveBeenCalled();
  });
  it("rejects a stale request outside the short window", async () => {
    m.request.findMany.mockResolvedValue([{ ...pending(), updatedAt: new Date(Date.now() - SELF_CONFIRM_WINDOW_MS - 1000) }]);
    expect(await send()).toBe("review"); expect(m.bound).not.toHaveBeenCalled(); expect(m.grant.create).not.toHaveBeenCalled();
  });
  it.each([[[]], [[{ ...pending(), updatedAt: new Date() }, { ...pending(), id: "r2", updatedAt: new Date() }]]])("treats unknown or ambiguous codes as not found", async rows => {
    m.request.findMany.mockResolvedValue(rows);
    expect(await send()).toBe("not_found"); expect(m.grant.create).not.toHaveBeenCalled();
  });
  it("ignores malformed codes without touching the database", async () => {
    expect(await send("ZZZ")).toBe("not_found"); expect(m.transaction).not.toHaveBeenCalled();
  });
  it("keeps store isolation for independent providers and other modules", async () => {
    m.context.mockResolvedValue({ config: {}, identityProvider: "line-provider:901", channelId: "9" });
    expect(await send()).toBe("review"); expect(m.transaction).not.toHaveBeenCalled();
    m.context.mockResolvedValue({ identityProvider: "line", channelId: "123", config: null }); m.module.mockResolvedValue("beauty");
    expect(await send()).toBe("review"); expect(m.transaction).not.toHaveBeenCalled();
  });
  it("still refuses when the phone already belongs to another member account", async () => {
    m.user.findUnique.mockResolvedValue({ id: "someone" });
    expect(await send()).toBe("review"); expect(m.grant.create).not.toHaveBeenCalled();
  });
  it("reports outages as unavailable", async () => {
    m.transaction.mockRejectedValue(new Error("db down"));
    expect(await send()).toBe("unavailable");
  });
});
describe("approved Login request completes on next open", () => {
  it("uses the approved request's stored phone for the exact verified subject", async () => {
    m.request.findUnique.mockResolvedValue({ status: "APPROVED", phone: input.phone, channelKey: "login:123" });
    m.completeFirst.mockResolvedValue(true);
    expect(await completeApprovedLiffLoginRecovery("s", input.lineUserId)).toBe(true);
    expect(m.request.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { storeId_lineUserId: { storeId: "s", lineUserId: "login:" + fingerprint } } }));
    expect(m.completeFirst).toHaveBeenCalledWith({ storeId: "s", phone: input.phone, candidateLineUserId: input.lineUserId });
  });
  it.each([null, { status: "PENDING", phone: input.phone, channelKey: "login:123" }, { status: "APPROVED", phone: input.phone, channelKey: "dest" }])("does nothing without an approved Login request", async row => {
    m.request.findUnique.mockResolvedValue(row);
    expect(await completeApprovedLiffLoginRecovery("s", input.lineUserId)).toBe(false); expect(m.completeFirst).not.toHaveBeenCalled();
  });
});
