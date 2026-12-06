// @vitest-environment jsdom
// P4-1: the 美業 settings list reuses the shared AI 數位管家 row (HQ three-state, permission) and opens it in its own panel.
import { act, createElement, type ComponentProps, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => window.location.pathname, useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("@/components/app-link", () => ({ AppLink: ({ children, ...props }: ComponentProps<"a">) => createElement("a", props, children) }));
vi.mock("@/server/actions/beauty-trial-fee-basis", () => ({ saveBeautyTrialFeeBasis: vi.fn() }));
vi.mock("@/server/actions/beauty-settings-patch", () => ({ saveBeautyOperationSwitch: vi.fn() }));
vi.mock("@/server/actions/subscription-referral", () => ({ createMySubscriptionReferralCode: vi.fn() }));
vi.mock("@/server/actions/course-store-notices", () => ({ saveCourseOperationSwitch: vi.fn() }));
vi.mock("@/server/actions/course-settings", () => ({ saveCourseSettingsSection: vi.fn(), saveCourseSelfBookingSettings: vi.fn(), saveMusicTrialFeeBasis: vi.fn() }));
vi.mock("@/server/actions/shop", () => ({ updateTrialSettings: vi.fn(), updateDutyScheduling: vi.fn(), updateBookableUntilDate: vi.fn(), updateCustomerBookingWindow: vi.fn() }));
vi.mock("@/server/actions/course-booking-window", () => ({ saveCourseBookingWindow: vi.fn() }));
vi.mock("@/server/actions/course-trial", () => ({ saveCourseTrialSettings: vi.fn() }));
vi.mock("@/server/actions/course-teacher-changes", () => ({ loadCourseTeacherChange: vi.fn(), loadCourseTeacherLeave: vi.fn(), changeCourseTeacherBooking: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/app/(dashboard)/dashboard/courses/course-waitlist-settings", () => ({ CourseWaitlistSettings: () => null }));
import { BeautySettingsWorkspace } from "@/components/beauty/settings-workspace";
import { FeaturePresentationProvider } from "@/components/feature-presentation";
import { FEATURES } from "@/lib/feature-flags";

let root: Root, host: HTMLDivElement;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); window.scrollTo = vi.fn();
  window.history.replaceState(null, "", "/s/a/admin/dashboard/beauty?tab=設定&section=notifications");
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const data = { storeId: "a", access: { settingsAccess: true, customerAccess: true },
  policy: { trialFeeBasis: "TRIAL_PRICE", leadMinutes: 60, cancelLeadMinutes: 1440, selfBooking: true, revision: "r", selfCancel: true, selfReschedule: false,
    backendNoticesEnabled: true, bookableUntilDate: null, bookableDays: 30 } } as unknown as ComponentProps<typeof BeautySettingsWorkspace>["data"];
// children go in as createElement's third argument (react/no-children-prop).
const Provider = FeaturePresentationProvider as unknown as ComponentType<Omit<ComponentProps<typeof FeaturePresentationProvider>, "children">>;
async function render(state: "HIDDEN" | "LOCKED" | "ENABLED", props: Partial<ComponentProps<typeof BeautySettingsWorkspace>>) {
  await act(async () => root.render(createElement(Provider, { states: { [FEATURES.AI_BUTLER]: state } },
    createElement(BeautySettingsWorkspace, { data, publicTrialHref: null, initial: { section: "store", name: "A 店", address: "", shopPhone: "", mapUrl: "", lineOfficialId: "", lineOfficialUrl: "" },
      canEdit: true, canPayment: true, labels: null, subscription: null, ...props }))));
  return host.querySelector('a[aria-label="開啟AI 數位管家"]');
}

it("opens the shared AI 數位管家 panel inside the 美業 settings when entitled and permitted", async () => {
  const link = await render("ENABLED", { canAiButler: true });
  const url = new URL(link!.getAttribute("href")!, window.location.origin);
  expect(url.pathname).toBe("/s/a/admin/dashboard/beauty");
  expect(url.searchParams.get("tab")).toBe("設定");
  expect(url.searchParams.get("panel")).toBe("ai");
});
it("follows HQ three-state, and never shows the row without the settings permission or in read-only view", async () => {
  expect(await render("LOCKED", { canAiButler: true })).toBeNull();
  expect(host.textContent).toContain("AI 數位管家未開通");
  expect(await render("HIDDEN", { canAiButler: true })).toBeNull();
  expect(host.textContent).not.toContain("AI 數位管家");
  for (const props of [{ canAiButler: false }, { canAiButler: true, readOnly: true }]) {
    expect(await render("ENABLED", props)).toBeNull();
    expect(host.textContent).not.toContain("AI 數位管家");
  }
});
