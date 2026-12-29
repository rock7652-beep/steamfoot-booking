import { describe, expect, it } from "vitest";
import { resolveCentralLineRecipient, type CentralLineRecipientInput } from "@/server/services/central-line-recipient";

const LINE_ID = "U1234567890abcdef1234567890abcdef";

function input(overrides: Partial<CentralLineRecipientInput> = {}): CentralLineRecipientInput {
  return {
    customerId: "customer-a",
    directUserId: "user-a",
    legacyLineUserId: LINE_ID,
    identityLinks: [{ userId: "user-a", provider: "line", providerAccountId: LINE_ID, lineUserId: LINE_ID }],
    users: [{ id: "user-a", status: "ACTIVE", accounts: [{ provider: "line", providerAccountId: LINE_ID, scope: null }] }],
    ...overrides,
  };
}

describe("resolveCentralLineRecipient", () => {
  it("resolves only the central LINE Account and masks the diagnostic output", () => {
    expect(resolveCentralLineRecipient(input())).toEqual({
      customerId: "customer-a",
      status: "READY",
      deliverable: true,
      centralUserId: "user-a",
      recipientLineUserId: LINE_ID,
      maskedRecipient: "U******cdef",
    });
  });

  it("does not infer a central user from legacy LINE alone", () => {
    expect(resolveCentralLineRecipient(input({ directUserId: null, identityLinks: [], users: [] })).status).toBe("NO_CENTRAL_USER");
  });

  it("blocks when direct and verified links point to different central users", () => {
    const result = resolveCentralLineRecipient(input({ identityLinks: [{ userId: "user-b", provider: "line", providerAccountId: LINE_ID, lineUserId: LINE_ID }] }));
    expect(result.status).toBe("CENTRAL_USER_CONFLICT");
    expect(result.recipientLineUserId).toBeNull();
  });

  it("blocks missing or multiple central LINE accounts", () => {
    expect(resolveCentralLineRecipient(input({ users: [{ id: "user-a", status: "ACTIVE", accounts: [] }] })).status).toBe("NO_CENTRAL_LINE");
    expect(resolveCentralLineRecipient(input({ users: [{ id: "user-a", status: "ACTIVE", accounts: [{ provider: "line", providerAccountId: LINE_ID, scope: null }, { provider: "line", providerAccountId: "U-different-central", scope: null }] }] })).status).toBe("CENTRAL_LINE_CONFLICT");
  });

  it("allows a channel-scoped identity-link id when it belongs to the same central user", () => {
    const result = resolveCentralLineRecipient(input({ identityLinks: [{ userId: "user-a", provider: "line", providerAccountId: "U-other", lineUserId: "U-other" }] }));
    expect(result.status).toBe("READY");
    expect(result.recipientLineUserId).toBe(LINE_ID);
  });

  it("allows a channel-scoped legacy store id to differ from central LINE", () => {
    const result = resolveCentralLineRecipient(input({ legacyLineUserId: "U-other-store-binding" }));
    expect(result.status).toBe("READY");
    expect(result.recipientLineUserId).toBe(LINE_ID);
  });

  it("blocks inactive central users", () => {
    expect(resolveCentralLineRecipient(input({ users: [{ id: "user-a", status: "DISABLED", accounts: [{ provider: "line", providerAccountId: LINE_ID, scope: null }] }] })).status).toBe("CENTRAL_USER_INACTIVE");
  });
  it("accepts one central account alongside a legal store-provider login, regardless of row order", () => {
    const accounts = [
      { provider: "line", providerAccountId: "U-store-login", scope: "store-provider:901" },
      { provider: "line", providerAccountId: LINE_ID, scope: null },
    ];
    for (const order of [accounts, [...accounts].reverse()]) {
      const result = resolveCentralLineRecipient(input({ users: [{ id: "user-a", status: "ACTIVE", accounts: order }] }));
      expect(result).toMatchObject({ status: "READY", deliverable: true, recipientLineUserId: LINE_ID });
    }
  });

  it("does not use a store-provider-only login as a central Messaging recipient", () => {
    const result = resolveCentralLineRecipient(input({ users: [{ id: "user-a", status: "ACTIVE", accounts: [
      { provider: "line", providerAccountId: "U-store-login", scope: "store-provider:901" },
    ] }] }));
    expect(result).toMatchObject({ status: "NO_CENTRAL_LINE", deliverable: false, recipientLineUserId: null });
  });

  it("retains a real central conflict alongside a legal store-provider login", () => {
    const result = resolveCentralLineRecipient(input({ users: [{ id: "user-a", status: "ACTIVE", accounts: [
      { provider: "line", providerAccountId: LINE_ID, scope: "openid profile" },
      { provider: "line", providerAccountId: "U-second-central", scope: null },
      { provider: "line", providerAccountId: "U-store-login", scope: "store-provider:901" },
    ] }] }));
    expect(result).toMatchObject({ status: "CENTRAL_LINE_CONFLICT", deliverable: false, recipientLineUserId: null });
  });

  it("does not confuse OAuth permission scopes with the store-provider marker", () => {
    const result = resolveCentralLineRecipient(input({ users: [{ id: "user-a", status: "ACTIVE", accounts: [
      { provider: "line", providerAccountId: LINE_ID, scope: "openid profile email" },
      { provider: "google", providerAccountId: "other", scope: null },
    ] }] }));
    expect(result).toMatchObject({ status: "READY", recipientLineUserId: LINE_ID });
  });

});
