import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { MessengerConsent } from "@/app/(customer)/member-link/messenger/consent";
import Profile from "@/app/(liff)/liff/profile/page";

const login = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ auth: login }));
vi.mock("@/app/(liff)/liff/profile/profile-view", () => ({ ProfileView: () => null }));
vi.mock("@/lib/store-resolver", () => ({
  resolveStoreSlugForLiff: async () => "pilot",
  resolveStorePresentation: async () => ({ id: "one", slug: "pilot", name: "測試店" }),
  resolveCentralMemberLiffId: async () => "123-test",
}));

afterEach(() => { vi.unstubAllEnvs(); });

it.each([
  ["me", "one", "CUSTOMER", true],
  ["other", "one", "CUSTOMER", false],
  ["me", "other", "CUSTOMER", false],
  ["me", "one", "ADMIN", false],
] as const)("limits management to the pilot %s %s %s", async (id, storeId, role, visible) => {
  vi.stubEnv("STORE_AI_MESSENGER_STORE_IDS", "one");
  vi.stubEnv("MESSENGER_MEMBER_PILOT_USER_ID", "me");
  login.mockResolvedValue({ user: { id, storeId, role } });
  expect(renderToStaticMarkup(await Profile()).includes("/s/pilot/member-link/messenger")).toBe(visible);
});

it("requires an explicit action and hides consent without a ticket", () => {
  const change = vi.fn(async () => true);
  for (const hasTicket of [true, false]) {
    const html = renderToStaticMarkup(createElement(MessengerConsent, { change, hasTicket }));
    expect(html.includes("同意綁定 Messenger")).toBe(hasTicket);
    expect(html).toContain("解除綁定");
    expect(html).not.toContain("15 分鐘");
  }
  expect(change).not.toHaveBeenCalled();
});
