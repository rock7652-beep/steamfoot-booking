import { beforeEach, describe, expect, it, vi } from "vitest";
const proof = { lineUserId: "verified-subject", channelId: "channel", verificationCode: "ABC123" };
const m = vi.hoisted(() => ({ module: vi.fn(), findMany: vi.fn(), relay: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { customer: { findMany: m.findMany } } }));
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: m.module }));
vi.mock("@/server/services/store-customer-requests", () => ({ relayCustomerRequest: m.relay }));
import { remindStoreOfLoginReview } from "@/server/services/liff-login-review-reminder";

beforeEach(() => {
  vi.resetAllMocks();
  m.module.mockResolvedValue("steamfoot");
  m.relay.mockResolvedValue({ requestRecorded: true, managerNotified: true });
  m.findMany.mockResolvedValue([{ id: "c", name: "會員", userId: "member-user" }]);
});
describe("pending login confirmation reaches the store's reminder center", () => {
  it("records one login-review item (not a customer need) for the store's own customer; grants nothing", async () => {
    await remindStoreOfLoginReview("s", "slug", "0912-345-678", proof);
    expect(m.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { storeId: "s", phone: "0912345678", mergedIntoCustomerId: null } }));
    expect(m.relay).toHaveBeenCalledWith(expect.objectContaining({ storeId: "s", storeSlug: "slug", memberLoginReview: true,
      member: { customerId: "c", userId: null, name: "會員" }, requesterKey: expect.stringMatching(/^[a-f0-9]{64}$/),
      summary: expect.stringContaining("當面核對"), loginReviewEvidence: { requestKey: expect.stringMatching(/^login:[a-f0-9]{64}$/), channelKey: "login:channel", verificationCode: "ABC123" } }));
    // The claimant is unverified: never recorded as the member's own action.
    expect(JSON.stringify(m.relay.mock.calls)).not.toContain("member-user");
  });
  it("uses one requester per customer, so resubmissions and competing claims are one item", async () => {
    await remindStoreOfLoginReview("s", "slug", "0912345678", proof);
    await remindStoreOfLoginReview("s", "slug", "0912345678", proof);
    m.findMany.mockResolvedValue([{ id: "other", name: "別人", userId: null }]);
    await remindStoreOfLoginReview("s", "slug", "0922222222", proof);
    const keys = m.relay.mock.calls.map(([input]) => input.requesterKey);
    expect(keys[0]).toBe(keys[1]); expect(keys[2]).not.toBe(keys[0]);
  });
  it.each([["beauty", [{ id: "c", name: "會員", userId: null }]], ["steamfoot", []], ["steamfoot", [{ id: "a" }, { id: "b" }]]])
  ("does nothing for %s or without exactly one customer", async (industry, rows) => {
    m.module.mockResolvedValue(industry); m.findMany.mockResolvedValue(rows);
    await remindStoreOfLoginReview("s", "slug", "0912345678", proof);
    expect(m.relay).not.toHaveBeenCalled();
  });
  it.each([[true, false, "recorded"], [false, false, "not_recorded"], [true, true, "sent"]])("reports actual record and send result %s %s", async (requestRecorded, managerNotified, expected) => {
    m.relay.mockResolvedValue({ requestRecorded, managerNotified });
    expect(await remindStoreOfLoginReview("s", "slug", "0912345678", proof)).toBe(expected);
  });
  it("never blocks the customer's flow", async () => {
    m.relay.mockRejectedValue(new Error("down"));
    await expect(remindStoreOfLoginReview("s", "slug", "0912345678", proof)).resolves.toBe("not_recorded");
  });
});
