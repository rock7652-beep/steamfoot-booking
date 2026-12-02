// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("@/server/actions/course-plan-reminders", () => ({ saveCoursePlanReminderBatch: mocks.save }));
import { CourseLowBalanceSettings } from "@/app/(dashboard)/dashboard/courses/reminders/low-balance-settings";
import { computePlanReminderSave, emptyConfig, type PlanReminderPlan } from "@/lib/plan-reminder-rules";
import type { PlanReminderWorkspace } from "@/components/admin/plan-reminder-manager";

let root: Root, host: HTMLDivElement;
const plans: PlanReminderPlan[] = Array.from({ length: 77 }, (_, i) => ({ id: `p${i}`, name: `方案${String(i).padStart(2, "0")}`, unit: i % 4 === 0 ? "POINT" : "SESSION", isActive: i < 70, rule: { balance: { enabled: false, threshold: null }, expiry: { enabled: true, days: [14, 7] } } }));
const workspace: PlanReminderWorkspace = { storeId: "s", configRevision: null, config: emptyConfig("course"), plans };
function serverEcho(input: { defaults?: never; plans: Record<string, never> }) {
  const c = computePlanReminderSave({ module: "course", plans, config: workspace.config, changes: { defaults: input.defaults, plans: input.plans } });
  return { success: true, workspace: { ...workspace, configRevision: "2026-12-02T00:00:00.000Z", config: c.config, plans: c.states.map(s => ({ ...s.plan, rule: s.rule })) } };
}
const q = <T extends Element = HTMLElement>(sel: string) => document.body.querySelector<T>(sel);
const byText = (text: string, tag = "button") => [...document.body.querySelectorAll<HTMLElement>(tag)].find(b => b.textContent?.trim() === text);
async function click(el: HTMLElement | null | undefined) { expect(el).toBeTruthy(); await act(async () => el!.click()); }
async function type(el: HTMLInputElement | HTMLSelectElement | null, value: string) {
  expect(el).toBeTruthy();
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value); el!.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })); });
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mocks.save.mockReset().mockImplementation(async (input: never) => serverEcho(input));
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(createElement(CourseLowBalanceSettings, { workspace, masterExpiryEnabled: false })));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const open = () => click(byText("管理方案›") ?? [...host.querySelectorAll<HTMLElement>("button")].find(b => b.textContent?.includes("管理方案")));

it("opens a large dialog over the kept reminder row and shows the actual master switch state", async () => {
  expect(host.textContent).toContain("77 項方案");
  await open();
  expect(q('[role="dialog"]')).toBeTruthy();
  expect(host.textContent).toContain("方案餘額與到期設定");
  expect(document.body.textContent).toContain("全店到期提醒：關閉中");
  expect(document.body.textContent).toContain("全店關閉中");
  expect(document.body.textContent).toContain("示意資料，預覽不會發送通知");
});

it("batch-applies to every filtered plan beyond the rendered rows, grouped by unit, and keeps fine-tuning", async () => {
  await open();
  expect(document.body.querySelectorAll('input[aria-label^="勾選 方案"]')).toHaveLength(60);
  await click(byText("批次設定"));
  await click([...document.body.querySelectorAll<HTMLElement>("label")].find(l => l.textContent === "全部方案（77）"));
  await type(q<HTMLSelectElement>('select[aria-label="剩餘提醒批次動作"]'), "custom");
  await type(q<HTMLInputElement>('input[aria-label="批次堂數門檻"]'), "2");
  await type(q<HTMLInputElement>('input[aria-label="批次點數門檻"]'), "20");
  await click(byText("套用到 77 個方案"));
  expect(document.body.textContent).toContain("已套用到 77 個方案，尚未儲存");
  // Fine-tune a single plan after the batch.
  await type(q<HTMLInputElement>('input[aria-label="搜尋提醒方案"]'), "方案76");
  await click(byText("修改"));
  await type(q<HTMLInputElement>('input[aria-label="方案76 提醒門檻"]'), "4");
  await click(byText("儲存全部修改"));
  expect(document.body.textContent).toContain("確認儲存：影響 77 個方案");
  expect(document.body.textContent).toContain("不會立即發送通知");
  await click(byText("確認儲存"));
  const sent = mocks.save.mock.calls[0][0];
  expect(Object.keys(sent.plans)).toHaveLength(77);
  expect(sent.plans.p0.balance.value).toEqual({ enabled: true, threshold: 20 });
  expect(sent.plans.p1.balance.value).toEqual({ enabled: true, threshold: 2 });
  expect(sent.plans.p76.balance.value).toEqual({ enabled: true, threshold: 4 });
  expect(sent.plans.p1.expiry).toBeUndefined();
  // Success keeps the dialog, search and open editor.
  expect(q('[role="dialog"]')).toBeTruthy();
  expect(q<HTMLInputElement>('input[aria-label="搜尋提醒方案"]')!.value).toBe("方案76");
  expect(q<HTMLInputElement>('input[aria-label="方案76 提醒門檻"]')!.value).toBe("4");
  expect(document.body.textContent).toContain("已儲存 ✓");
});

it("keeps drafts after a failed save and after closing the dialog", async () => {
  mocks.save.mockResolvedValueOnce({ success: false, error: "連線中斷" });
  await open();
  await click(byText("修改"));
  await click([...document.body.querySelectorAll<HTMLElement>("label")].find(l => l.textContent === "個別設定"));
  await click(q<HTMLInputElement>('input[aria-label="方案00 啟用提醒"]'));
  await type(q<HTMLInputElement>('input[aria-label="方案00 提醒門檻"]'), "30");
  await click(byText("儲存全部修改")); await click(byText("確認儲存"));
  expect(document.body.textContent).toContain("連線中斷（修改已保留）");
  expect(q<HTMLInputElement>('input[aria-label="方案00 提醒門檻"]')!.value).toBe("30");
  await click(byText("關閉"));
  expect(q('[role="dialog"]')).toBeNull();
  expect(host.textContent).toContain("未儲存");
  await open();
  expect(q<HTMLInputElement>('input[aria-label="方案00 提醒門檻"]')!.value).toBe("30");
});

it("store default edits update following plans live and validate each quota unit", async () => {
  await open();
  await click(q<HTMLInputElement>('input[aria-label="全店預設剩餘提醒"]'));
  await type(q<HTMLInputElement>('input[aria-label="全店預設堂數門檻"]'), "3");
  expect(document.body.textContent).toContain("請填寫點的門檻");
  expect(byText("儲存全部修改")!.hasAttribute("disabled")).toBe(true);
  await type(q<HTMLInputElement>('input[aria-label="全店預設點數門檻"]'), "30");
  expect(document.body.textContent).toContain("剩 3 堂／用完提醒");
  expect(document.body.textContent).toContain("剩 30 點／用完提醒");
});

it("expiry day tags prevent duplicates and can be removed", async () => {
  await open();
  const input = q<HTMLInputElement>('input[aria-label="全店預設到期提醒新增天數"]');
  await type(input, "7"); await click(byText("新增天數"));
  expect(document.body.textContent).toContain("已有 7 天");
  await type(input, "30"); await click(byText("新增天數"));
  await click(q<HTMLElement>('button[aria-label="移除 14 天"]'));
  expect([...document.body.querySelectorAll('ul[aria-label="全店預設到期提醒已設定天數"] li')].map(li => li.textContent?.replace("×", ""))).toEqual(["30 天前", "7 天前"]);
});

it("read-only users can browse and preview but not change settings", async () => {
  await act(async () => root.render(createElement(CourseLowBalanceSettings, { workspace, readOnly: true })));
  await open();
  expect(document.body.textContent).toContain("唯讀檢視");
  expect(q<HTMLInputElement>('input[aria-label="全店預設剩餘提醒"]')!.closest("fieldset")!.disabled).toBe(true);
  expect(q<HTMLInputElement>('input[aria-label="搜尋提醒方案"]')!.closest("fieldset")).toBeNull();
  expect(byText("儲存全部修改")!.hasAttribute("disabled")).toBe(true);
});
