// @vitest-environment jsdom
import { act, createElement as el, Fragment, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
const m = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => m, usePathname: () => window.location.pathname, useSearchParams: () => new URLSearchParams(window.location.search) }));
import { RightSheet } from "@/components/admin/right-sheet";
import { RightSheetHost } from "@/components/admin/right-sheet-host";
import { CourseSettingsPanel } from "@/app/(dashboard)/dashboard/courses/settings-panel";
import { useSettingsPanelGuard } from "@/components/admin/settings-panel-context";
import { COURSE_SETTINGS_PANELS, courseSettingsPanelHref } from "@/lib/course-settings-panels";
let root: Root, host: HTMLDivElement;
function Form({ pending = false }: { pending?: boolean }) {
  const [dirty, setDirty] = useState(false);
  useSettingsPanelGuard(dirty, pending);
  return el(Fragment, null,
    el("button", { onClick: () => setDirty(true) }, "修改"), el("button", { onClick: () => setDirty(false) }, "模擬儲存成功"),
    el("a", { href: "/s/a/admin/dashboard/courses/reminders?tab=logs" }, "發送紀錄"), el("a", { href: "/s/a/admin/dashboard/courses?view=settings&section=notifications" }, "返回設定"),
    el("form", { "data-settings-panel-filter": true }, el("input", { name: "tab", defaultValue: "logs" }), el("input", { name: "search", defaultValue: "測試" }), el("button", null, "篩選")));
}
async function render(pending = false) { await act(async () => root.render(el(RightSheetHost, { children: el(CourseSettingsPanel, { panel: "reminders", children: el(Form, { pending }) }) }))); }
async function click(label: string) { const node = [...host.querySelectorAll("button,a")].find(e => e.textContent === label) as HTMLElement; expect(node).toBeTruthy(); await act(async () => node.click()); }
beforeEach(() => {
  vi.resetAllMocks(); Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.history.replaceState(null, "", "/s/a/admin/dashboard/courses?view=settings&section=notifications&panel=reminders&month=2026-09");
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
describe("course settings side panel", () => {
  it("maps every settings destination, preserving inner filters separately", () => {
    for (const [id, config] of Object.entries(COURSE_SETTINGS_PANELS)) {
      const url = new URL(courseSettingsPanelHref(config.href + "?page=2&tab=logs"), "https://example.com");
      expect(url.pathname).toBe("/dashboard/courses"); expect(url.searchParams.get("panel")).toBe(id); expect(url.searchParams.get("section")).toBe(config.section); expect(url.searchParams.get("panelQuery")).toBe("page=2&tab=logs");
    }
    expect(courseSettingsPanelHref("/dashboard/courses?view=customers")).toBe("/dashboard/courses?view=customers");
  });
  it("closes without losing the selected category, store prefix or background query", async () => {
    await render(); await click("關閉視窗");
    expect(window.location.pathname + window.location.search).toBe("/s/a/admin/dashboard/courses?view=settings&section=notifications&month=2026-09");
    expect(m.replace).not.toHaveBeenCalled();
    expect(host.querySelector("[data-right-sheet]")?.getAttribute("aria-hidden")).toBe("true");
  });
  it("keeps tabs and GET filters in the panel", async () => {
    await render(); await click("發送紀錄");
    const tabTarget = new URL(m.replace.mock.calls[0][0], "https://example.com");
    expect(tabTarget.searchParams.get("panel")).toBe("reminders"); expect(tabTarget.searchParams.get("panelQuery")).toBe("tab=logs"); expect(tabTarget.searchParams.get("month")).toBe("2026-09");
    m.replace.mockClear(); await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    const target = new URL(m.replace.mock.calls[0][0], "https://example.com"); expect(target.pathname).toBe("/s/a/admin/dashboard/courses"); expect(new URLSearchParams(target.searchParams.get("panelQuery")!).get("search")).toBe("測試");
  });
  it("discards dirty drafts silently on close, Escape, tab changes and reload", async () => {
    const confirm=vi.spyOn(window,"confirm");
    await render(); await click("修改"); await click("發送紀錄"); expect(m.replace).toHaveBeenCalledOnce();
    m.replace.mockClear();await click("關閉視窗");
    expect(host.querySelector("[data-right-sheet]")?.getAttribute("aria-hidden")).toBe("true");expect(m.replace).not.toHaveBeenCalled();expect(confirm).not.toHaveBeenCalled();
    await act(async()=>root.unmount());window.history.replaceState(null,"","/s/a/admin/dashboard/courses?view=settings&section=notifications&panel=reminders&month=2026-09");root=createRoot(host);
    await render(); await click("修改");await act(async()=>document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true})));
    expect(host.querySelector("[data-right-sheet]")?.getAttribute("aria-hidden")).toBe("true");expect(confirm).not.toHaveBeenCalled();
    const unload=new Event("beforeunload",{cancelable:true});window.dispatchEvent(unload);expect(unload.defaultPrevented).toBe(false);confirm.mockRestore();
  });
  it("blocks dismissing a pending save and allows closing after successful save", async () => {
    await render(true); await click("關閉視窗"); expect(host.textContent).toContain("設定仍在儲存"); expect(host.textContent).not.toContain("不儲存並關閉"); expect(m.replace).not.toHaveBeenCalled();
    await render(false); await click("修改"); await click("模擬儲存成功"); await click("返回設定"); expect(host.querySelector("[data-right-sheet]")?.getAttribute("aria-hidden")).toBe("true");expect(m.replace).not.toHaveBeenCalled();
  });
  it("leaves Escape to nested editors", async () => {
    const discardNested=vi.fn();
    const renderNested=(open:boolean)=>el(RightSheetHost,{children:el(CourseSettingsPanel,{panel:"reminders",children:open?el(RightSheet,{open,presentation:"centered",onClose:discardNested,children:el("button",null,"關閉子視窗")}):el(Form)})});
    await act(async()=>root.render(renderNested(false)));
    await act(async()=>root.render(renderNested(true)));
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(discardNested).toHaveBeenCalledOnce();
    expect(window.location.search).toContain("panel=reminders");
    expect(m.replace).not.toHaveBeenCalled();
  });
});

it("keeps the same outer window geometry across loading and different settings pages",async()=>{
 await act(async()=>root.render(el(CourseSettingsPanel,{panel:'reminders',children:el('p',null,'正在讀取設定…')})));
 const dialog=host.querySelector('[role="dialog"]')!;
 expect(dialog.getAttribute('data-fixed-height')).toBe('true');
 const geometry=dialog.getAttribute('style');
 await act(async()=>root.render(el(CourseSettingsPanel,{panel:'hours',children:el('div',null,'設定內容')})));
 expect(host.querySelector('[role="dialog"]')).toBe(dialog);
 expect(dialog.getAttribute('style')).toBe(geometry);
});
it('Beauty skips discard confirmation but keeps an in-flight panel mounted',async()=>{
 window.history.replaceState(null,'','/s/a/admin/dashboard/beauty?tab=設定&panel=reminders');
 const panel=(pending:boolean)=>el(CourseSettingsPanel,{panel:'reminders',workspaceHref:'/dashboard/beauty',confirmDiscard:false,children:el(Form,{pending})});
 await act(async()=>root.render(panel(true)));await click('修改');await click('關閉視窗');
 expect(window.location.search).toContain('panel=reminders');expect(host.textContent).not.toContain('放棄');
 await act(async()=>root.render(panel(false)));await click('關閉視窗');
 expect(window.location.search).not.toContain('panel=');expect(host.querySelector('[data-right-sheet]')?.getAttribute('aria-hidden')).toBe('true');
});

it("keeps beauty reminder tabs in the settings panel", async () => {
 window.history.replaceState(null, "", "/hq/dashboard/beauty?tab=設定&section=notifications&panel=reminders&panelQuery=tab%3Dmanager");
 await act(async () => root.render(el(CourseSettingsPanel, { panel: "reminders", workspaceHref: "/dashboard/beauty", children: el("a", { href: "/hq/dashboard/beauty/reminders?tab=technician" }, "技師通知") })));
 await click("技師通知");
 const target = new URL(m.replace.mock.calls[0][0], "https://example.com");
 expect(target.pathname).toBe("/hq/dashboard/beauty");
 expect(target.searchParams.get("panel")).toBe("reminders");
 expect(target.searchParams.get("panelQuery")).toBe("tab=technician");
});
