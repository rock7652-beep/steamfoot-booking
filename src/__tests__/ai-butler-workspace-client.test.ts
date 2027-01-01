// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { defaultAiButlerSettings } from "@/lib/ai-butler-settings";

const { action, reviewSources } = vi.hoisted(() => ({ action: vi.fn(), reviewSources: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {} }), usePathname: () => "/s/store/admin/dashboard/settings/ai-butler" }));
vi.mock("@/app/(dashboard)/dashboard/settings/ai-butler/actions", () => ({ saveAiButlerSection: action, readKnowledgeReviewSources: reviewSources }));
vi.mock("@/app/(dashboard)/dashboard/settings/ai-butler/trial-actions", () => ({ sendAiButlerTrialMessage: vi.fn() }));
import { AiButlerWorkspace } from "@/app/(dashboard)/dashboard/settings/ai-butler/ai-butler-workspace";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const base = defaultAiButlerSettings();
const duty = { nowHHmm: "12:00", today: { weekday: 1, periods: [] }, yesterday: { weekday: 0 } };
const setValue = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

it("keeps other sections' drafts when a save returns newer data, and resyncs after its own save", async () => {
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  await act(async () => root.render(createElement(AiButlerWorkspace, { messengerConnection: null, messengerReady: false, storeId: "s1", initial: { settings: base, updatedAt: null }, dutyContext: duty, lineConnected: false, trialToday: { turns: 0, limit: 50, estimatedMicros: 0 } })));
  const details = (title: string) => host.querySelector<HTMLDetailsElement>(`details[aria-label="${title}"]`)!;
  const name = () => details("服務方式").querySelector<HTMLInputElement>("input")!;
  const transport = () => details("門市知識").querySelectorAll<HTMLTextAreaElement>("textarea")[1];

  await act(async () => setValue(name(), "小暖草稿"));
  // Another admin changed the profile note and knowledge; this user saves the hours section.
  action.mockResolvedValueOnce({ success: true, data: { updatedAt: "2026-11-30T01:00:00.000Z", settings: {
    ...base, styleNote: "別人的說明", knowledge: { transport: "別人填的交通" }, serviceHours: { mode: "BUSINESS_HOURS", custom: [] } } } });
  await act(async () => [...details("服務時間").querySelectorAll<HTMLInputElement>("input[type=radio]")][1].click());
  await act(async () => [...details("服務時間").querySelectorAll("button")].find((b) => b.textContent === "儲存")!.click());
  expect(action).toHaveBeenLastCalledWith({ storeId: "s1", section: "serviceHours", value: { serviceHours: { mode: "BUSINESS_HOURS", custom: [] } } });
  expect(name().value).toBe("小暖草稿");                 // unsaved draft kept
  expect(transport().value).toBe("別人填的交通");         // untouched section follows the server
  expect(details("服務時間").textContent).toContain("依門市營業時間");

  // Saving the profile itself resyncs to the confirmed (normalised) value.
  action.mockResolvedValueOnce({ success: true, data: { updatedAt: "2026-11-30T01:01:00.000Z", settings: {
    ...base, assistantName: "小暖", styleNote: "別人的說明", knowledge: { transport: "別人填的交通" }, serviceHours: { mode: "BUSINESS_HOURS", custom: [] } } } });
  await act(async () => [...details("服務方式").querySelectorAll("button")].find((b) => b.textContent === "儲存")!.click());
  expect(name().value).toBe("小暖");
  expect(details("服務方式").textContent).not.toContain("未儲存");
  await act(async () => root.unmount());
});

it("a course store sees and saves only the course capabilities; saved steamfoot choices stay unchanged", async () => {
  const { AI_BUTLER_CAPABILITIES, STORE_AI_MODULE_CAPABILITIES } = await import("@/lib/ai-butler-settings");
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const saved = { ...base, capabilities: { ...base.capabilities, no_show_makeup: true } };
  await act(async () => root.render(createElement(AiButlerWorkspace, { messengerConnection: null, messengerReady: false, storeId: "s1", module: "course", initial: { settings: saved, updatedAt: null }, dutyContext: duty, lineConnected: false, trialToday: { turns: 0, limit: 50, estimatedMicros: 0 } })));
  const section = host.querySelector<HTMLDetailsElement>('details[aria-label="工作權限"]')!;
  // P2-2: a course store's own booking work (book, reschedule, leave/cancel) is listed; steamfoot-only work is not.
  expect(section.textContent).toContain("店務操作");
  const switches = [...section.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].map((i) => i.getAttribute("aria-label"));
  expect(switches).toEqual(AI_BUTLER_CAPABILITIES.filter((c) => STORE_AI_MODULE_CAPABILITIES.course.includes(c.key)).map((c) => c.label));
  expect(section.querySelector("fieldset")).toBeNull(); // the late-cancel policy is steamfoot's no-show rule; courses follow their own rules
  action.mockResolvedValueOnce({ success: true, data: { updatedAt: "2026-11-30T01:00:00.000Z", settings: saved } });
  await act(async () => [...section.querySelectorAll("button")].find((b) => b.textContent === "儲存")!.click());
  expect(action.mock.lastCall![0].value.capabilities).toMatchObject({ no_show_makeup: true });
  await act(async () => root.unmount());
});

it("keeps review sources read-only and clears them when the store changes", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (storeId: string) => root.render(createElement(AiButlerWorkspace, {
    messengerConnection: null, messengerReady: false, storeId,
    initial: { settings: base, updatedAt: null }, dutyContext: duty, lineConnected: false,
    trialToday: { turns: 0, limit: 50, estimatedMicros: 0 },
  }));
  await act(async () => render("review-a"));
  const section = () => host.querySelector<HTMLDetailsElement>('details[aria-label="門市知識"]')!;
  const read = () => Array.from(section().querySelectorAll("button")).find(button => button.textContent === "查看待查證公開來源")!;
  const url = "https://public.example.com/source-a";
  reviewSources.mockResolvedValueOnce({success: true, data: [url]});
  const priorSaves = action.mock.calls.length;

  await act(async () => read().click());
  expect(reviewSources).toHaveBeenLastCalledWith("review-a");
  expect(section().querySelector("a")?.href).toBe(url);
  expect(Array.from(section().querySelectorAll("textarea")).every(field => field.value === "")).toBe(true);
  expect(action.mock.calls).toHaveLength(priorSaves);

  await act(async () => render("review-b"));
  expect(section().querySelector("a")).toBeNull();
  await act(async () => root.unmount());
  host.remove();
});
