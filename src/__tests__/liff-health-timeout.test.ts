// @vitest-environment jsdom
import React, { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HealthView } from "@/app/(liff)/liff/health/health-view";
import { loadHealthWithSessionRefresh } from "@/lib/liff/health-loader";

const api = vi.hoisted(() => ({ init: vi.fn(), summary: vi.fn(), router: { replace: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => api.router }));
vi.mock("@/lib/liff/client", () => ({
  initLiff: api.init, isInLineClient: () => true, getIDToken: () => "private-token",
}));
vi.mock("@/server/actions/liff-health", () => ({ fetchLiffHealthSummary: api.summary }));
vi.mock("@/components/health-trend-chart-loader", () => ({}));
const input = { storeSlug: "test", idToken: "old" };
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ status: "session_created" }) })));
  api.init.mockReset().mockResolvedValue({});
  api.summary.mockReset().mockResolvedValue({ status: "no_customer" });
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function mount() {
  await act(async () => root.render(createElement(HealthView, {
    storeSlug: "test", storeName: "Test", liffId: "test", contactUrl: "",
  })));
}
it.each(["init", "verify", "summary"])("stops a stalled %s and ignores late results", async stage => {
  const pending = Promise.withResolvers<unknown>();
  const target = stage === "init" ? api.init : stage === "summary" ? api.summary : vi.mocked(fetch);
  target.mockImplementationOnce(() => pending.promise as Promise<Response>);
  await mount();
  await act(async () => vi.advanceTimersByTimeAsync(9999));
  expect(container.textContent).not.toContain("查核碼");
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(container.textContent).toContain("重新整理");
  const text = container.textContent;
  const event = vi.mocked(fetch).mock.calls.at(-1);
  expect(event?.[1]?.headers).toMatchObject({ "x-health-stage": stage, "x-health-reason": "timeout" });
  expect(JSON.stringify(event)).not.toContain("private-token");
  await act(async () => pending.resolve({ status: "no_customer", ok: true, json: async () => ({ status: "session_created" }) }));
  expect(container.textContent).toEqual(text);
  if (stage !== "summary") expect(api.summary).not.toHaveBeenCalled();
});
it("clears the deadline after a completed request", async () => {
  await mount();
  await act(async () => vi.advanceTimersByTimeAsync(12000));
  expect(api.summary).toHaveBeenCalledTimes(1);
  expect(container.textContent).not.toContain("查核碼");
});
it.each(["old", "new"])("only retries with a changed token (%s)", async token => {
  const exchange = vi.fn().mockResolvedValueOnce({ status: "error", code: "ID_TOKEN_EXPIRED" })
    .mockResolvedValue({ status: "session_created" });
  await loadHealthWithSessionRefresh(input, { exchange, readToken: () => token });
  expect(exchange).toHaveBeenCalledTimes(token === "new" ? 2 : 1);
  expect(api.summary).toHaveBeenCalledTimes(token === "new" ? 1 : 0);
});

it("stops after a second expiry and never reads health data", async () => {
  const exchange = vi.fn().mockResolvedValue({ status: "error", code: "ID_TOKEN_EXPIRED" });
  const result = await loadHealthWithSessionRefresh(input, { exchange, readToken: () => "new" });
  expect(result.status).toBe("expired");
  expect(exchange).toHaveBeenCalledTimes(2);
  expect(api.summary).not.toHaveBeenCalled();
});
