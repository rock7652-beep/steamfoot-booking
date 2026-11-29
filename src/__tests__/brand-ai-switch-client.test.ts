// @vitest-environment jsdom
import { act, createElement, type FunctionComponent } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const action = vi.hoisted(() => vi.fn());
vi.mock("@/server/actions/brand-ai-control", () => ({ setBrandAiEnabledAction: action }));
import { BrandAiControlProvider, BrandAiStatusText, BrandAiAuditList } from "@/app/(dashboard)/dashboard/settings/brand-ai/brand-ai-control-state";
import { BrandAiSwitch } from "@/app/(dashboard)/dashboard/settings/brand-ai/brand-ai-switch";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const serving = { enabled: true, state: "SERVING" as const, updatedAt: "2026-11-29T14:00:00.000Z", audits: [] };
const Provider = BrandAiControlProvider as unknown as FunctionComponent<{ initial: unknown }>;
const tree = (initial: typeof serving | Record<string, unknown>) =>
  createElement(Provider, { initial },
    createElement(BrandAiStatusText), createElement(BrandAiSwitch, { deploymentEnabled: true }), createElement(BrandAiAuditList));

it("updates status and audit list from the confirmed result, and keeps state on failure", async () => {
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  await act(async () => root.render(tree(serving)));
  const sw = () => host.querySelector<HTMLInputElement>("input[role=switch]")!;
  const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text)!;

  action.mockResolvedValueOnce({ success: false, error: "權限不足" });
  await act(async () => sw().click());
  await act(async () => button("確定停用").click());
  expect(host.textContent).toContain("服務中");
  expect(host.textContent).toContain("權限不足");
  expect(sw().checked).toBe(true);

  action.mockResolvedValueOnce({ success: true, data: { enabled: false, state: "HQ_STOPPED", updatedAt: "2026-11-29T14:05:00.000Z",
    audits: [{ id: "a1", enabled: false, actor: "總部", at: "2026-11-29T14:05:00.000Z" }] } });
  await act(async () => sw().click());
  await act(async () => button("確定停用").click());
  expect(action).toHaveBeenLastCalledWith(false);
  expect(host.textContent).toContain("已停用");
  expect(host.textContent).toContain("停用・總部");
  expect(sw().checked).toBe(false);

  // Newer server data (another admin re-enabled) replaces the older local result.
  await act(async () => root.render(tree({ ...serving, updatedAt: "2026-11-29T14:09:00.000Z",
    audits: [{ id: "a2", enabled: true, actor: "另一位總部", at: "2026-11-29T14:09:00.000Z" }] })));
  expect(host.textContent).toContain("服務中");
  expect(host.textContent).toContain("啟用・另一位總部");
  expect(sw().checked).toBe(true);

  // An older server snapshot never overwrites a newer confirmed write.
  action.mockResolvedValueOnce({ success: true, data: { enabled: false, state: "HQ_STOPPED", updatedAt: "2026-11-29T14:20:00.000Z", audits: [] } });
  await act(async () => sw().click());
  await act(async () => button("確定停用").click());
  await act(async () => root.render(tree({ ...serving, updatedAt: "2026-11-29T14:10:00.000Z" })));
  expect(host.textContent).toContain("已停用");
  await act(async () => root.unmount());
});
