// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ settle: vi.fn() }));
vi.mock("@/server/actions/settle-page-actions", () => ({ settlePageActions: m.settle }));
import { openStoreView, requestStoreView } from "@/lib/store-view-switch-client";

const fetchMock = vi.fn();
const reply = (body: unknown, status = 200) => fetchMock.mockResolvedValue(Response.json(body, { status }));
beforeEach(() => { vi.resetAllMocks(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => vi.unstubAllGlobals());

it("posts outside the current page route and returns the confirmed destination", async () => {
  reply({ success: true, data: { destination: "/s/b/admin/dashboard" } });
  await expect(requestStoreView("store-b", "/s/a/admin/dashboard")).resolves.toEqual({ success: true, data: { destination: "/s/b/admin/dashboard" } });
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/store-view", expect.objectContaining({ method: "POST", credentials: "same-origin",
    body: JSON.stringify({ storeId: "store-b", pathname: "/s/a/admin/dashboard" }) }));
});
it("returns an explicit rejection so the unchanged store can be restored", async () => {
  reply({ success: false, error: "該店已停用" }, 403);
  await expect(requestStoreView("store-b", "/dashboard")).resolves.toEqual({ success: false, error: "該店已停用" });
});
it.each([null, {}, { success: true }, { success: true, data: { destination: "https://other.example/s/b/admin/dashboard" } },
  { success: true, data: { destination: "//other.example" } }])("treats %j as an unknown outcome", async body => {
  reply(body, 200);
  await expect(requestStoreView("store-b", "/dashboard")).rejects.toThrow("STORE_VIEW_RESULT_UNKNOWN");
});
it("treats a lost connection or an error page as an unknown outcome", async () => {
  fetchMock.mockRejectedValueOnce(new TypeError("offline"));
  await expect(requestStoreView("store-b", "/dashboard")).rejects.toThrow();
  fetchMock.mockResolvedValueOnce(new Response("<html>502</html>", { status: 502 }));
  await expect(requestStoreView("store-b", "/dashboard")).rejects.toThrow();
});
it("waits for saves already queued on the page before changing the store", async () => {
  let saved!: () => void;
  m.settle.mockReturnValue(new Promise<void>(resolve => { saved = resolve; }));
  reply({ success: true, data: { destination: "/s/b/admin/dashboard" } });
  const switching = requestStoreView("store-b", "/dashboard");
  await Promise.resolve();
  expect(fetchMock).not.toHaveBeenCalled();
  saved(); await switching;
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
it("does not change the store when earlier saves cannot be confirmed", async () => {
  m.settle.mockRejectedValue(new TypeError("offline"));
  await expect(requestStoreView("store-b", "/dashboard")).rejects.toThrow();
  expect(fetchMock).not.toHaveBeenCalled();
});
it("keeps unsaved-change prompts until a confirmed switch opens the new store", () => {
  const warn = vi.fn((event: Event) => event.preventDefault());
  window.addEventListener("beforeunload", warn);
  try {
    window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(warn).toHaveBeenCalledTimes(1);
    openStoreView("#confirmed");
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    expect(warn).toHaveBeenCalledTimes(1); expect(leaving.defaultPrevented).toBe(false);
  } finally { window.removeEventListener("beforeunload", warn); }
});
