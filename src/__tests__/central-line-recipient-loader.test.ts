import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  findFirst: vi.fn(), findMany: vi.fn(), storeProbe: vi.fn(), centralProbe: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: { customer: { findFirst: m.findFirst, findMany: m.findMany } } }));
vi.mock("@/lib/line", () => ({ probeStoreLineRecipient: m.storeProbe, probeSteamButlerLineRecipient: m.centralProbe }));

import { resolveCentralLineRecipientForCustomer, resolveCentralLineRecipientsForCustomers } from "@/server/services/central-line-recipient-loader";
import { resolveVerifiedReminderLineRoute } from "@/server/services/verified-reminder-line-route";

const CENTRAL = "U-central";
const STORE = "U-store-login";
const user = {
  id: "member", status: "ACTIVE",
  accounts: [
    { provider: "line", providerAccountId: CENTRAL, scope: null },
    { provider: "line", providerAccountId: STORE, scope: "store-provider:901" },
  ],
};
function customer(direct = true) {
  return {
    id: "customer", userId: direct ? user.id : null, lineUserId: "U-unreachable-legacy",
    user: direct ? user : null,
    identityLinks: [{ userId: user.id, provider: "line", providerAccountId: CENTRAL, lineUserId: CENTRAL, user }],
  };
}
describe("scoped LINE recipient loading and reachability", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("STORE_LINE_CONFIG_JSON", "");
    vi.stubEnv("STORE_LINE_ADDITIONAL_CONFIG_JSON", "");
    m.storeProbe.mockResolvedValue({ status: "INCOMPATIBLE" });
    m.centralProbe.mockResolvedValue({ status: "COMPATIBLE" });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("reads the scope for direct and identity-linked users, including batch reminder lookup", async () => {
    m.findFirst.mockResolvedValue(customer());
    m.findMany.mockResolvedValue([customer(false)]);
    const single = await resolveCentralLineRecipientForCustomer("customer", "store-hsinchu");
    const batch = await resolveCentralLineRecipientsForCustomers(["customer"]);
    for (const resolution of [single, batch.get("customer")]) {
      expect(resolution).toMatchObject({ status: "READY", recipientLineUserId: CENTRAL });
    }
    const accounts = { select: { provider: true, providerAccountId: true, scope: true } };
    const userSelect = { select: expect.objectContaining({ accounts }) };
    const selection = expect.objectContaining({
      user: userSelect,
      identityLinks: { select: expect.objectContaining({ user: userSelect }) },
    });
    expect(m.findFirst).toHaveBeenCalledWith({ where: { id: "customer", storeId: "store-hsinchu" }, select: selection });
    expect(m.findMany).toHaveBeenCalledWith({ where: { id: { in: ["customer"] } }, select: selection });
    expect(await resolveVerifiedReminderLineRoute("store-hsinchu", "U-unreachable-legacy", single, "customer")).toEqual({
      status: "READY", channel: "CENTRAL", recipientLineUserId: CENTRAL,
    });
    expect(m.centralProbe).toHaveBeenCalledWith(CENTRAL);
    expect(m.centralProbe).not.toHaveBeenCalledWith(STORE);
  });

  it("preserves a reachable store-only recipient but never uses its Login subject as a central fallback", async () => {
    m.findFirst.mockResolvedValue({ ...customer(), user: { ...user, accounts: [user.accounts[1]] }, identityLinks: [] });
    const central = await resolveCentralLineRecipientForCustomer("customer", "store-hsinchu");
    expect(central).toMatchObject({ status: "NO_CENTRAL_LINE", deliverable: false });
    m.storeProbe.mockResolvedValueOnce({ status: "COMPATIBLE" });
    expect(await resolveVerifiedReminderLineRoute("store-hsinchu", STORE, central, "customer")).toEqual({
      status: "READY", channel: "STORE", recipientLineUserId: STORE,
    });
    expect(await resolveVerifiedReminderLineRoute("store-hsinchu", null, central, "customer")).toMatchObject({
      status: "BLOCKED", reason: "NO_CENTRAL_LINE",
    });
    expect(m.centralProbe).not.toHaveBeenCalled();
  });

  it("still blocks when LINE Messaging cannot reach the verified central Login subject", async () => {
    m.findFirst.mockResolvedValue(customer());
    m.centralProbe.mockResolvedValue({ status: "INCOMPATIBLE" });
    const central = await resolveCentralLineRecipientForCustomer("customer", "store-hsinchu");
    expect(await resolveVerifiedReminderLineRoute("store-hsinchu", null, central, "customer")).toMatchObject({
      status: "BLOCKED", reason: "CENTRAL_LINE_NOT_MESSAGING_REACHABLE",
    });
  });
});
