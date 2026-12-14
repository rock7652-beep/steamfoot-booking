// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { taggedHealthState, entryHeaders, entryTrace, readEntryTrace, watchMemberLinks } from "@/lib/liff/entry-trace";
import { POST } from "@/app/api/liff/entry-click/route";
import { POST as health } from "@/app/api/liff/health-load/route";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); document.body.replaceChildren(); });
function navigate(path: string) { window.history.replaceState(null, "", path); }
function link(target: string, nav = false) {
  const a = document.createElement("a");
  a.href = target;
  a.addEventListener("click", e => e.preventDefault());
  document.body.append(nav ? document.createElement("nav") : document.createElement("div"));
  document.body.lastElementChild!.append(a);
  return a;
}
it.each([true,false])("correlates member navigation without forwarding link parameters (%s)", nav => {
  const store = nav ? "nav" : "home";
  const root = "/s/"+store+"/liff";
  navigate(root);
  const stop = watchMemberLinks(store);
  try {
    const fetch = vi.fn().mockResolvedValue({});
    vi.stubGlobal("fetch", fetch);
    link(root+"/health?secret=private",nav).click();
    const headers = fetch.mock.calls[0][1].headers;
    expect(JSON.stringify(fetch.mock.calls)).not.toContain("private");
    expect(fetch.mock.calls[0][1].credentials).toBe("omit");
    navigate(root+"/health");
    const trace = entryTrace(store);
    expect(trace?.source).toBe(nav ? "member_nav" : "member_home");
    expect(trace?.reference).toBe(headers["x-entry-ref"]);
    expect(entryTrace(store)).toBe(trace);
    expect(entryTrace("another")).toBeUndefined();
    navigate(root+"/profile");
    expect(entryTrace(store)?.source).toBe("unknown");
  } finally { stop(); }
});
it("accepts only an explicit unambiguous menu tag", () => {
  navigate("/s/demo/liff/health?entry=rich_menu");
  const trace = entryTrace("demo");
  expect(trace?.source).toBe("rich_menu");
  navigate("/s/demo/liff/profile?entry=rich_menu&entry=other");
  expect(entryTrace("demo")?.source).toBe("unknown");
  navigate("/s/demo/liff/health");
  expect(entryTrace("demo")?.source).toBe("unknown");
});
it("ignores stale clicks and cross-store destinations", () => {
  vi.useFakeTimers();
  navigate("/s/a/liff");
  const stop = watchMemberLinks("a");
  try {
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue({}));
    link("/s/b/liff/health").click();
    expect(fetch).not.toHaveBeenCalled();
    link("/s/a/liff/bookings").click();
    vi.advanceTimersByTime(31000);
    navigate("/s/a/liff/bookings");
    expect(entryTrace("a")?.source).toBe("unknown");
  } finally { stop(); }
});
it("validates source and timing and ignores arbitrary identity claims", () => {
  navigate("/s/demo/liff/health?entry=rich_menu");
  const headers = new Headers(entryHeaders(entryTrace("demo")));
  headers.set("origin","https://test.local");
  headers.set("x-customer-id","secret");
  expect(JSON.stringify(readEntryTrace(headers))).not.toContain("secret");
  const make = () => new Request("https://test.local/api/liff/entry-click",{method:"POST",headers});
  const info = vi.spyOn(console,"info").mockImplementation(()=>{});
  expect(POST(make()).status).toBe(400);
  headers.set("x-entry-source","member_nav");
  expect(POST(make()).status).toBe(204);
  headers.set("x-health-reference",headers.get("x-entry-ref")!);
  headers.set("x-health-stage","summary");
  headers.set("x-health-reason","recovered");
  expect(health(make()).status).toBe(204);
  expect(JSON.stringify(info.mock.calls)).not.toContain("secret");
  headers.set("x-entry-ms","-10");
  expect(POST(make()).status).toBe(400);
  headers.set("x-entry-ms","10");
  headers.set("origin","https://elsewhere.local");
  expect(POST(make()).status).toBe(400);
});

it("recognizes the LIFF primary redirect, never a nested or foreign link", () => {
  expect(taggedHealthState("/health?entry=rich_menu")).toBe(true);
  expect(taggedHealthState("%2Fhealth%3Fentry%3Drich_menu")).toBe(true);
  for (const state of ["/health", "/health?entry=rich_menu&entry=other", "//other/health?entry=rich_menu", "/resume?next=/health?entry=rich_menu", "%2F%ZZ"]) {
    expect(taggedHealthState(state)).toBe(false);
  }
});
