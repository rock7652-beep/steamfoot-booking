// @vitest-environment jsdom
import React, { act, createContext, useContext, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RightSheet } from "@/components/admin/right-sheet";
import { RightSheetHost, RightSheetLayer } from "@/components/admin/right-sheet-host";

const h = React.createElement;
const Scope = createContext("missing");
let root: ReturnType<typeof createRoot>, host: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.style.overflow = "";
  vi.restoreAllMocks();
});
const pressEscape = () => act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
const click = async (label: string) => {
  const button = [...host.querySelectorAll("button")].find(b => b.textContent === label);
  expect(button).toBeTruthy();
  await act(async () => button!.click());
};
function ScopedContent() { return h("p", null, useContext(Scope)); }
function Fixture() {
  const [open, setOpen] = useState(false), [nested, setNested] = useState(false);
  return h(RightSheetHost, { children: h("div", { "data-clipping-workspace": true, style: { overflow: "hidden", transform: "translateZ(0)" } },
    h(Scope.Provider, { value: "門市 A" },
      h("button", { onClick: () => setOpen(true) }, "開啟"),
      h(RightSheet, { open, presentation: "centered", covered: nested, onClose: () => setOpen(false), children: h(React.Fragment, null,
        h(ScopedContent), h("input", { defaultValue: "原草稿" }), h("button", { onClick: () => setNested(true) }, "子視窗"),
        nested && h(RightSheet, { open: true, presentation: "centered", onClose: () => setNested(false), children: h("button", null, "確認") })
      ) })
    )
  ) });
}
it("moves the actual sheet outside a clipped workspace while preserving context, drafts, and nested Escape", async () => {
  await act(async () => root.render(h(Fixture)));
  const trigger = host.querySelector("button")!;
  trigger.focus();
  await click("開啟");
  const workspace = host.querySelector("[data-clipping-workspace]")!;
  const overlay = host.querySelector("[data-right-sheet-host]")!;
  const sheet = overlay.querySelector("[data-right-sheet]")!;
  expect(workspace.contains(sheet)).toBe(false);
  expect(sheet.textContent).toContain("門市 A");
  const input = sheet.querySelector("input")!;
  input.value = "保留草稿";
  input.focus();
  await click("子視窗");
  expect(overlay.querySelectorAll("[data-right-sheet]")).toHaveLength(2);
  expect(sheet.hasAttribute("inert")).toBe(true);
  await pressEscape();
  expect(overlay.querySelectorAll("[data-right-sheet]")).toHaveLength(1);
  expect(sheet.hasAttribute("inert")).toBe(false);
  expect(sheet.querySelector("input")).toBe(input);
  expect(input.value).toBe("保留草稿");
  expect(document.body.style.overflow).toBe("hidden");
  await pressEscape();
  expect(sheet.getAttribute("aria-hidden")).toBe("true");
  expect(document.body.style.overflow).toBe("");
  expect(document.activeElement).toBe(trigger);
});


it("shares the dashboard overlay target with legacy fixed confirmation dialogs", async () => {
  await act(async () => root.render(h(RightSheetHost, {children: h("div", {"data-clipping-workspace": true}, h(RightSheetLayer, {children: h("div", {role: "alertdialog"}, "確認") }))})));
  expect(host.querySelector("[data-right-sheet-host] [role=alertdialog]")?.textContent).toBe("確認");
  expect(host.querySelector("[data-clipping-workspace] [role=alertdialog]")).toBeNull();
});
