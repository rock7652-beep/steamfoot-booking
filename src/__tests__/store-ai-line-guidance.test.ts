import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/line-config", () => ({ getLineAccessTokenForStore: () => null }));
vi.mock("@/server/services/digital-butler-runtime", () => ({ digitalButlerTriggerKeywords: () => [] }));
vi.mock("@/lib/digital-butler-entitlement", () => ({ requireDigitalButlerConversationActivation: async () => undefined }));
import { lineGuidanceSources, readRichMenuGuidance } from "@/server/services/store-ai-line-guidance";

const menu = { richMenuId: "richmenu-abc123", areas: [
  { action: { type: "message", label: "六色汗案例", text: "六色汗案例" } },
  { action: { type: "uri", label: "線上預約", uri: "https://liff.line.me/2010761154-i4DO3oFO" } },
  { action: { type: "uri", label: "壞連結", uri: "javascript:alert(1)" } },
  { action: { type: "postback", label: "我的預約", data: "action=bookings", displayText: "查看我的預約" } },
] };

describe("store rich menu guidance (read-only)", () => {
  it("reads the default rich menu's buttons with GET only", async () => {
    const lineFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ richMenuId: "richmenu-abc123" }))
      .mockResolvedValueOnce(Response.json(menu));
    const items = await readRichMenuGuidance("synthetic-token", lineFetch);
    expect(items).toEqual([
      { label: "六色汗案例", sends: "六色汗案例", source: "rich-menu" },
      { label: "線上預約", opens: "https://liff.line.me/2010761154-i4DO3oFO", source: "rich-menu" },
      { label: "我的預約", sends: "查看我的預約", source: "rich-menu" },
    ]);
    expect(lineFetch.mock.calls.map((c) => [String(c[0]), (c[1] as RequestInit | undefined)?.method ?? "GET"])).toEqual([
      ["https://api.line.me/v2/bot/user/all/richmenu", "GET"], ["https://api.line.me/v2/bot/richmenu/richmenu-abc123", "GET"]]);
  });

  it("no default rich menu or an odd id: nothing, no further call", async () => {
    const none = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("{}", { status: 404 }));
    expect(await readRichMenuGuidance("t", none)).toEqual([]);
    const odd = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ richMenuId: "../../channel" }));
    expect(await readRichMenuGuidance("t", odd)).toEqual([]);
    expect(odd).toHaveBeenCalledTimes(1);
  });

  it("turns the buttons into one knowledge source and marks a message that is exactly a button's text", () => {
    const items = [{ label: "六色汗案例", sends: "六色汗案例", source: "rich-menu" as const },
      { label: "竹北店－先了解、再預約", sends: "我想了解蒸足", source: "digital-butler" as const }];
    const tap = lineGuidanceSources(items, "六色汗案例 ");
    expect(tap.map((s) => s.id)).toEqual(["line-guidance", "line-tap"]);
    expect(tap[0].text).toContain("圖文選單「六色汗案例」：送出「六色汗案例」");
    expect(tap[1].text).toContain("可能是點了選單");
    expect(lineGuidanceSources(items, "六色汗是什麼？").map((s) => s.id)).toEqual(["line-guidance"]);
    expect(lineGuidanceSources([], "六色汗案例")).toEqual([]);
  });
});

it("gives the AI the guidance-flow question the customer did not answer with a button", async () => {
  const { pendingQuestionSources } = await import("@/server/services/store-ai-line-guidance");
  expect(pendingQuestionSources(undefined)).toEqual([]);
  expect(pendingQuestionSources("  ")).toEqual([]);
  const [source] = pendingQuestionSources("可選：蒸足如何進行、轉接客服");
  expect(source.id).toBe("line-pending-question");
  expect(source.text).toContain("可選：蒸足如何進行、轉接客服");
  expect(source.text).toContain("不要求顧客重新點選");
});
