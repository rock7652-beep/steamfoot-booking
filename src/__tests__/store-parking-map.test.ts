vi.mock("@/lib/retired-store-boundary", () => ({ retiredStoreBoundary: () => null }));
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const m = vi.hoisted(() => ({ store: vi.fn(), session: null as unknown }));
// The authenticated part of the proxy, run with the session this test sets.
vi.mock("@/lib/auth", () => ({ auth: (handler: (req: unknown) => unknown) => (req: NextRequest) => handler(Object.assign(req, { auth: m.session })) }));
vi.mock("@/lib/permissions", () => ({ isStaffRole: (role: string) => role !== "CUSTOMER" }));
vi.mock("@/lib/db", () => ({ prisma: { store: { findUnique: m.store } } }));
import { GET } from "@/app/parking/route";
import { storeParkingLink, storeParkingMapUrl } from "@/lib/store-parking-map";
import { proxy } from "@/proxy";

const runProxy = proxy as unknown as (req: NextRequest) => Promise<NextResponse> | NextResponse;
const visit = (slug?: string, query = "") => GET(new NextRequest(`https://www.example.test/parking${query}`, { headers: slug ? { "x-store-slug": slug } : {} }));
beforeEach(() => { vi.clearAllMocks(); m.session = null; });

it("sends the customer to a map of parking near this store's own address only", async () => {
  m.store.mockResolvedValue({ shopConfig: { address: " 台中市梧棲區大智路二段239號 " } });
  const response = await visit("taichung", "?query=elsewhere&url=https://evil.example");
  expect(m.store.mock.calls[0][0].where).toEqual({ slug: "taichung" });
  expect(response.status).toBe(302);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const target = new URL(response.headers.get("location")!);
  expect(target.origin + target.pathname).toBe("https://www.google.com/maps/search/");
  expect(Object.fromEntries(target.searchParams)).toEqual({ api: "1", query: "台中市梧棲區大智路二段239號 附近停車場" });
});

it.each([["no such store", null], ["no settings", { shopConfig: null }], ["blank address", { shopConfig: { address: "  " } }]])("says so plainly with %s", async (_name, store) => {
  m.store.mockResolvedValue(store);
  const response = await visit("new-store");
  expect(response.status).toBe(404);
  expect(response.headers.get("location")).toBeNull();
});

it.each([["taichung", "台中市梧棲區大智路二段239號"], ["hsinchu", "新竹市東區建中路120號"]])("uses the address %s already shows customers when its setting is empty, and its own setting first", async (slug, address) => {
  const target = async () => new URL((await visit(slug)).headers.get("location")!).searchParams.get("query");
  for (const shopConfig of [null, { address: null }, { address: " " }]) {
    m.store.mockResolvedValue({ shopConfig });
    expect(await target()).toBe(`${address} 附近停車場`);
  }
  m.store.mockResolvedValue({ shopConfig: { address: "新地址1號" } });
  expect(await target()).toBe("新地址1號 附近停車場");
});

it("reads no store without a store path, and builds no link without an address", async () => {
  expect((await visit()).status).toBe(404);
  expect(m.store).not.toHaveBeenCalled();
  expect(storeParkingMapUrl(null)).toBeNull();
});

it.each([["a visitor", null], ["a member", { user: { role: "CUSTOMER", storeSlug: "zhubei" } }], ["staff", { user: { role: "OWNER", storeId: "s", storeSlug: "zhubei" } }]])("opens without login for %s, for the store in the link", async (_who, session) => {
  m.session = session;
  const response = await runProxy(new NextRequest(storeParkingLink("https://www.steamfoot.com", "taichung")));
  expect(response.headers.get("location")).toBeNull();
  expect(new URL(response.headers.get("x-middleware-rewrite")!).pathname).toBe("/parking");
  expect(response.headers.get("x-middleware-request-x-store-slug")).toBe("taichung");
});
