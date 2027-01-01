import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ switch: vi.fn() }));
vi.mock("@/server/services/store-view-switch", () => ({ switchViewedStore: m.switch }));
import { POST } from "@/app/api/store-view/route";
import { blocksFrontendPreviewWrite } from "@/lib/frontend-preview";
const pathname = "/s/a/admin/dashboard";
const request = (body: unknown, origin: string | null = "https://www.steamfoot.com") => new Request("https://www.steamfoot.com/api/store-view", {
  method: "POST", headers: { "Content-Type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify(body),
});
const success = { success: true, data: { destination: "/s/b/admin/dashboard" } };
beforeEach(() => { vi.resetAllMocks(); m.switch.mockResolvedValue(success); });

it.each([null, "https://another-site.example"])("rejects missing or foreign origin %s before changing view", async origin => {
  expect((await POST(request({ storeId: "b", pathname }, origin))).status).toBe(403);
  expect(m.switch).not.toHaveBeenCalled();
});
it.each([null, {}, { storeId: "b" }, { storeId: 1, pathname }, { storeId: " ", pathname }, { storeId: "b", pathname: 1 },
  { storeId: "b".repeat(101), pathname }, { storeId: "b", pathname: "/".repeat(501) }])("rejects malformed selection %#", async body => {
  expect((await POST(request(body))).status).toBe(400);
  expect(m.switch).not.toHaveBeenCalled();
});
it("uses the existing audited switch for a child store and for returning to the own store", async () => {
  for (const storeId of ["b", "__own__"]) {
    const response = await POST(request({ storeId, pathname }));
    expect(response.status).toBe(200); expect(await response.json()).toEqual(success);
    expect(m.switch).toHaveBeenLastCalledWith(storeId, pathname);
  }
});
it("propagates authorization denial without claiming a successful switch", async () => {
  m.switch.mockResolvedValue({ success: false, error: "只有母店店長可切換展店" });
  const response = await POST(request({ storeId: "b", pathname }));
  expect(response.status).toBe(403); expect(await response.json()).toMatchObject({ success: false });
});
it("stays blocked from read-only previews", () => {
  expect(blocksFrontendPreviewWrite("POST", "/api/store-view", "https://www.steamfoot.com/frontend-preview")).toBe(true);
});
