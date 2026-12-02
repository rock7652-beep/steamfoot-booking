// @vitest-environment jsdom
// 2026-12 減法: fixed-content notices keep their switches but no longer offer previews; non-decision rows are gone.
import { act, createElement as el, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@/server/actions/plan-activation-notification", () => ({ setPlanActivationNotificationEnabled: vi.fn() }));
vi.mock("@/server/actions/work-order-notification", () => ({ setWorkOrderNotificationEnabled: vi.fn() }));
vi.mock("@/server/actions/reminder", () => ({ setPlanExpiryReminderEnabled: vi.fn() }));
vi.mock("@/server/actions/course-reminders", () => ({ setCourseExpiryReminderEnabled: vi.fn() }));
vi.mock("@/server/actions/beauty-technician-notifications", () => ({ setBeautyTechnicianNotification: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { LineMessagePolicy } from "@/components/admin/line-message-policy";
import { PlanActivationNotificationSetting } from "@/components/admin/plan-activation-notification-setting";
import { WorkOrderNotificationSetting } from "@/components/admin/work-order-notification-setting";
import { PlanExpiryReminderSettingCard } from "@/app/(dashboard)/dashboard/reminders/plan-expiry-reminder-setting-card";
import { TechnicianNotificationSettings } from "@/components/beauty/technician-notification-settings";
let host: HTMLDivElement, root: Root;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const render = (node: ReactElement) => act(async () => root.render(node));

it("LINE status keeps the delivery state only; add-friend and binding-reply rows are gone, preview notice is page-level", async () => {
  await render(el(LineMessagePolicy, { preview: false, paused: false, resumeAt: null }));
  expect(host.textContent).toContain("LINE 通知依本店已開啟的項目發送");
  expect(host.textContent).not.toMatch(/加入好友|綁定成功|預覽/);
  await render(el(LineMessagePolicy, { preview: false, paused: true, resumeAt: null }));
  expect(host.textContent).toContain("LINE 通知目前暫停");
  await render(el(LineMessagePolicy, { preview: true, paused: false, resumeAt: null }));
  expect(host.textContent).toBe("");
});

it.each([
  ["plan activation", () => el(PlanActivationNotificationSetting, { storeId: "s", initialEnabled: true }), 1],
  ["work order", () => el(WorkOrderNotificationSetting, { initialEnabled: false }), 1],
  ["steam expiry", () => el(PlanExpiryReminderSettingCard, { initialEnabled: true }), 1],
  ["course expiry", () => el(PlanExpiryReminderSettingCard, { initialEnabled: true, course: true }), 1],
  ["technician", () => el(TechnicianNotificationSettings, { readOnly: false, technicians: [], initial: { TECH_DIGEST: true, TECH_CHANGE: false } }), 2],
] as const)("%s keeps its switch(es) without a fixed preview", async (_name, make, switches) => {
  await render(make());
  expect(host.querySelectorAll('[role="switch"]')).toHaveLength(switches);
  expect(host.querySelector("details[data-reminder-row]")).toBeNull();
  expect(host.textContent).not.toMatch(/預覽|示範資料|示意資料/);
});
