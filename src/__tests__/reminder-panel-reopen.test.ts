// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReminderPanelData } from "@/server/queries/reminder-panel";
const m = vi.hoisted(() => ({ fetch: vi.fn(), report: vi.fn(), register: vi.fn(() => () => {}), navigate: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/settings",
  useRouter: () => ({ refresh: m.refresh }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/app/(dashboard)/dashboard/reminders/steam-reminder-view", async () => {
  const { useKeyedReminderMutation } = await import("@/app/(dashboard)/dashboard/reminders/reminder-setting-feedback");
  return { SteamReminderView: ({ data }: { data: { enabled: boolean } }) => {
    const mutation = useKeyedReminderMutation();
    return createElement("button", { onClick: () => mutation.run("toggle", async () => ({ success: true }), () => {}) }, String(data.enabled));
  }};
});
vi.mock("@/app/(dashboard)/dashboard/courses/reminders/course-reminder-view", () => ({ CourseReminderView: () => null }));
import { OperationScope } from "@/components/operations/operation-scope";
import { SettingsPanelContext } from "@/components/admin/settings-panel-context";
import { ReminderPanelReader } from "@/app/(dashboard)/dashboard/reminders/reminder-panel-reader";

let root: Root, host: HTMLDivElement;
const initial = {module:"steamfoot",storeId:"store-a",actorId:"actor",params:{tab:"customer"},enabled:true} as unknown as ReminderPanelData;
const response = (storeId="store-a") => ({ ok:true, json: async () => ({
  success:true,storeId,module:"steamfoot",query:"tab=customer",data:{value:{...initial,enabled:false,storeId},dates:[]},
})});
function render(open: boolean, scope = "store-a", data = initial) {
  return act(async () => root.render(createElement(OperationScope,{key:scope,scope},
    createElement(SettingsPanelContext.Provider,{value:{report:m.report,navigate:m.navigate,registerReader:m.register}},
      open ? createElement(ReminderPanelReader,{initial:data}) : null))));
}
beforeEach(() => {
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  sessionStorage.clear();
  window.history.replaceState(null,"","/dashboard/settings?panel=reminders&panelQuery=tab%3Dcustomer");
  host=document.createElement("div"); document.body.append(host); root=createRoot(host);
  vi.stubGlobal("fetch",m.fetch); m.fetch.mockReset();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
it("does not refetch first open or each mutation; fresh scoped read hides stale RSC on reopen", async () => {
  await render(true);
  expect(host.textContent).toBe("true");
  expect(m.fetch).not.toHaveBeenCalled();
  await act(async () => host.querySelector("button")!.click());
  expect(m.fetch).not.toHaveBeenCalled();
  await render(false);
  let finish!: (value:ReturnType<typeof response>)=>void;
  m.fetch.mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
  await render(true);
  expect(host.textContent).toContain("讀取最新提醒設定");
  expect(host.querySelector("button")).toBeNull();
  expect(m.fetch).toHaveBeenCalledTimes(1);
  expect(m.fetch.mock.calls[0][0]).toContain("expectedStoreId=store-a");
  await act(async () => finish(response()));
  expect(host.textContent).toBe("false");
  await render(false);
  await render(true,"store-b",{...initial,storeId:"store-b"});
  expect(host.textContent).toBe("true");
  expect(m.fetch).toHaveBeenCalledTimes(1);
});
it("does not show stale results on a failed scoped re-open; allows retry", async () => {
  await render(true);
  await act(async () => host.querySelector("button")!.click());
  await render(false);
  m.fetch.mockResolvedValueOnce(response("store-b"));
  await render(true);
  expect(host.textContent).toContain("店舖已變更");
  expect(host.textContent).not.toContain("true");
  m.fetch.mockResolvedValueOnce(response());
  await act(async () => host.querySelector("button")!.click());
  expect(host.textContent).toBe("false");
});
