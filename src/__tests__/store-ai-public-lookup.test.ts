import { describe, expect, it, vi } from "vitest";
import { defaultAiButlerSettings } from "@/lib/ai-butler-settings";
import { parseStoreDialogue, storeDialogueDomain } from "@/server/services/store-ai-dialogue";
import { openAiPublicLocationSearch, publicSearchChargeMicros, publicSearchEnabled, publicSearchMicrosOf, PUBLIC_SEARCH_RESERVE_MICROS, publicLocationReply, readPublicLocationResult, storePublicLookupTools,
  STORE_PUBLIC_LOOKUP_SOURCE, STORE_PUBLIC_LOOKUP_TOOL, type PublicLocationResult } from "@/server/services/store-ai-public-lookup";

vi.mock("@/lib/db", () => ({ prisma: {} }));

const address = "台中市梧棲區大智路二段239號";
const otherAddress = "新竹縣竹北市測試路100號";
const result: PublicLocationResult = { status: "found", summary: "合成測試停車場，營運者公開費率每小時 NT$10。",
  citations: [{ title: "合成停車場公告（非真實資訊）", url: "https://parking.example.com/lot" }] };
const src = { id: STORE_PUBLIC_LOOKUP_SOURCE, title: STORE_PUBLIC_LOOKUP_TOOL, text: JSON.stringify(result), url: "" };
const store = { id: "plans", title: "方案", text: "體驗 NT$499", url: "" };
const reply = (answer: string, sourceIds = [STORE_PUBLIC_LOOKUP_SOURCE]) => ({ action: "answer", answer, sourceIds, gap: "" });

function envelope(citations: unknown[] = [{ type: "url_citation", title: "合成公告", url: "https://parking.example.com/lot", start_index: 0, end_index: 12 }]) {
  return { status: "completed", usage: { input_tokens: 1200, output_tokens: 100 }, output: [
    { type: "web_search_call", status: "completed" },
    { type: "message", status: "completed", role: "assistant", content: [
      { type: "output_text", text: "合成停車場每小時 NT$10。", annotations: citations },
    ] },
  ] };
}

describe("public location lookup is a separate read-only, tenant-bound capability", () => {
  it("is unavailable without an injected admitted search or a complete non-contact address", () => {
    const search = vi.fn(async () => result);
    expect(storePublicLookupTools(address)).toEqual([]);
    for (const bad of [null, "", "竹北市", "測試地址\n0912345678", "https://example.com/map", "台中市測試路1號 0912345678"])
      expect(storePublicLookupTools(bad, search)).toEqual([]);
    expect(search).not.toHaveBeenCalled();
  });
  it("does not accept a customer address, text or an arbitrary URL as a search argument", async () => {
    const search = vi.fn(async () => result);
    const [tool] = storePublicLookupTools(address, search);
    expect(tool).toMatchObject({ kind: "query", referenceOnly: true, maxCallsPerTurn: 1 });
    for (const args of [{ topic: "parking", address: otherAddress }, { topic: "parking", query: "顧客甲的資料" }, { topic: "https://example.com" }])
      expect(JSON.parse((await tool.run(args)).text)).toEqual({ status: "unavailable" });
    expect(search).not.toHaveBeenCalled();
    expect(JSON.parse((await tool.run({ topic: "parking" })).text)).toEqual(result);
    expect(search).toHaveBeenCalledExactlyOnceWith(address, "parking");
    expect(JSON.parse((await tool.run({ topic: "transit" })).text)).toEqual({ status: "unavailable" });
    expect(search).toHaveBeenCalledTimes(1);
  });
  it("isolates stores and does not reuse another store's search location", async () => {
    const search = vi.fn(async () => result);
    await storePublicLookupTools(address, search)[0].run({ topic: "parking" });
    await storePublicLookupTools(otherAddress, search)[0].run({ topic: "transit" });
    expect(search.mock.calls).toEqual([[address, "parking"], [otherAddress, "transit"]]);
  });
  it("degrades without a false success when the search is unavailable or throws", async () => {
    const search = vi.fn(async () => { throw Error("sensitive error"); });
    expect(JSON.parse((await storePublicLookupTools(address, search)[0].run({ topic: "parking" })).text)).toEqual({ status: "unavailable" });
    expect(publicLocationReply({ status: "not_found" })).toBeNull();
  });
});

describe("native OpenAI search is isolated, requires admission, and records search usage", () => {
  const mockTransport = () => vi.fn<typeof fetch>(async () => Response.json(envelope()));
  it("sends only the public address and the fixed topic, not a private chat or store identifier", async () => {
    const transport = mockTransport(), settle = vi.fn(async () => {});
    const reserve = vi.fn(async () => settle);
    const search = openAiPublicLocationSearch("synthetic-key", reserve, transport);
    expect(await search(address, "parking")).toMatchObject({ status: "found" });
    expect(reserve).toHaveBeenCalledTimes(1);
    const [url, options] = transport.mock.calls[0];
    expect(url).toBe("https://api.openai.com/v1/responses");
    const body = JSON.parse(String(options?.body));
    expect(body).toMatchObject({ model: "gpt-5.4-mini", store: false, max_tool_calls: 1, tools: [{ type: "web_search", search_context_size: "low" }] });
    expect(body.input).toHaveLength(2);
    expect(Object.keys(JSON.parse(body.input[1].content))).toEqual(["publicStoreAddress", "topic"]);
    expect(JSON.parse(body.input[1].content).publicStoreAddress).toBe(address);
    expect(settle).toHaveBeenCalledExactlyOnceWith({ inputTokens: 1200, outputTokens: 100, webSearchCalls: 1 });
  });
  it("cannot send a paid request before admission", async () => {
    const transport = mockTransport();
    const search = openAiPublicLocationSearch("synthetic-key", async () => null, transport);
    expect(await search(address, "parking")).toEqual({ status: "unavailable" });
    expect(transport).not.toHaveBeenCalled();
  });
  it("does not treat unannotated model text as a sourced result", async () => {
    const transport = vi.fn<typeof fetch>(async () => Response.json(envelope([])));
    const settle = vi.fn(async () => {});
    const search = openAiPublicLocationSearch("synthetic-key", async () => settle, transport);
    expect(await search(address, "parking")).toEqual({ status: "not_found" });
    expect(settle).toHaveBeenCalledTimes(1);
  });
  it("retains unknown usage on a transport failure; cannot report zero-charge success", async () => {
    const transport = vi.fn<typeof fetch>(async () => { throw Error("network failure"); });
    const settle = vi.fn(async () => {});
    const search = openAiPublicLocationSearch("synthetic-key", async () => settle, transport);
    expect(await search(address, "parking")).toEqual({ status: "unavailable" });
    expect(settle).toHaveBeenCalledExactlyOnceWith({ inputTokens: null, outputTokens: null, webSearchCalls: null });
  });
});

describe("external evidence does not change the store's own facts or permissions", () => {
  it("renders the actual cited result with its source, without a new booking claim", () => {
    const parsed = parseStoreDialogue(reply("我幫您找到可以參考的停車資訊。"), [src, store], "附近可停車嗎", true, true);
    expect(parsed).toMatchObject({ text: expect.stringContaining("合成測試停車場") });
    expect(parsed && "text" in parsed ? parsed.text : "").toContain("https://parking.example.com/lot");
    expect(parsed && "text" in parsed ? parsed.text : "").not.toContain("已為您預約");
  });
  it("cannot authorize a store price copied from the public parking fee or a fabricated booking", () => {
    expect(() => parseStoreDialogue(reply("本店體驗只要 NT$10。"), [src, store], "", true, true)).toThrow("UNAPPROVED_PRICE");
    expect(() => parseStoreDialogue(reply("已為您預約明天下午。"), [src, store], "", true, true)).toThrow("OPERATION_CLAIM");
    expect(() => parseStoreDialogue(reply("連結 https://unapproved.example.com/offer"), [src, store], "", true, true)).toThrow("UNAPPROVED_URL");
  });
  it("cannot use an unrun or non-tool source as a public lookup and never drops a citation to fit", () => {
    const noTool = parseStoreDialogue(reply("目前還沒有查到。"), [store], "", true, true);
    expect(noTool).toMatchObject({ text: "目前還沒有查到。", sourceIds: [] });
    expect(publicLocationReply(readPublicLocationResult(JSON.stringify({ ...result, citations: [{ title: "bad", url: "https://127.0.0.1/a" }] })))).toBeNull();
    expect(publicLocationReply(readPublicLocationResult(JSON.stringify({ ...result, citations: [] })))).toBeNull();
  });
  it("keeps the sourced public lookup in the fallback if the main model reply failed validation", async () => {
    const settings = defaultAiButlerSettings();
    const { domain, fallbackText } = storeDialogueDomain({ version: "fixture", sources: [store] }, settings,
      "測試店", storePublicLookupTools(address, async () => result), "LINE");
    await domain.tools![0].run({ topic: "parking" });
    expect(fallbackText()).toContain("https://parking.example.com/lot");
    expect(fallbackText()).not.toContain("暫時無法確認");
  });
});

describe("public search charges, no new budget", () => {
  it("defaults off and reserves full provider context plus one search", () => {
    expect(publicSearchEnabled({})).toBe(false);
    expect(publicSearchEnabled({ STORE_AI_PUBLIC_SEARCH_ENABLED: "1" })).toBe(true);
    expect(PUBLIC_SEARCH_RESERVE_MICROS).toBe(312925);
    expect(publicSearchChargeMicros({inputTokens: 1200, outputTokens: 100, webSearchCalls: 1})).toBe(11350);
  });
  it("retains the reservation on uncertain or empty usage and does not cap overages down", () => {
    expect(publicSearchChargeMicros({inputTokens: null, outputTokens: null, webSearchCalls: null})).toBe(PUBLIC_SEARCH_RESERVE_MICROS);
    expect(publicSearchChargeMicros({inputTokens: 100, outputTokens: 0, webSearchCalls: 0})).toBe(PUBLIC_SEARCH_RESERVE_MICROS);
    expect(publicSearchChargeMicros({inputTokens: 500000, outputTokens: 650, webSearchCalls: 1})).toBeGreaterThan(PUBLIC_SEARCH_RESERVE_MICROS);
    expect(publicSearchMicrosOf({publicSearchMicros: 11350})).toBe(11350);
    expect(publicSearchMicrosOf({publicSearchMicros: "11350"})).toBe(0);
  });
});

it("uses the store's existing approved note before any paid query, then permits one supplemental lookup", async () => {
  const search = vi.fn(async () => result);
  const note = "已核准：合成自有停車場。";
  const [tool] = storePublicLookupTools(address, search, note);
  expect(tool.maxCallsPerTurn).toBe(2);
  expect(JSON.parse((await tool.run({topic: "parking", source: "public"})).text)).toEqual({status: "approved_note", text: note});
  expect(search).not.toHaveBeenCalled();
  expect(JSON.parse((await tool.run({topic: "paid_parking", source: "public"})).text)).toEqual(result);
  expect(search).toHaveBeenCalledExactlyOnceWith(address, "paid_parking");
  expect(JSON.parse((await tool.run({topic: "free_parking", source: "public"})).text)).toEqual({status: "unavailable"});
});

it("does not repeat a complete sourced reply or render provider HTML citation titles", async () => {
  const answer = "合成測試停車場：https://parking.example.com/lot";
  const parsed = parseStoreDialogue(reply(answer), [src, store], "", true, true);
  expect(parsed).toMatchObject({text: answer});
  const transport = vi.fn<typeof fetch>(async () => Response.json(envelope([{type: "url_citation", title: "<table id=\"e1\">", url: "https://parking.example.com/lot"}])));
  const search = openAiPublicLocationSearch("synthetic-key", async () => async () => {}, transport);
  expect(await search(address, "paid_parking")).toMatchObject({status: "found", citations: [{title: "parking.example.com"}]});
  expect(JSON.parse(JSON.parse(String(transport.mock.calls[0][1]?.body)).input[1].content).topic).toContain("付費停車場");
});

it("does not charge a generic parking query twice when the approved note answers it", async () => {
  const search = vi.fn(async () => result);
  const note = "青鳥測試停車場，收費以現場為準。";
  const [tool] = storePublicLookupTools(address, search, note);
  for (const source of ["store_first", "public"]) {
    expect(JSON.parse((await tool.run({topic: "parking", source})).text)).toEqual({status: "approved_note", text: note});
  }
  expect(search).not.toHaveBeenCalled();
});

it("keeps the full validated receipt server-side and does not ask the dialogue model to rewrite its URLs", async () => {
  const { domain } = storeDialogueDomain({version: "fixture", sources: [store]}, defaultAiButlerSettings(),
    "測試店", storePublicLookupTools(address, async () => result), "LINE");
  const tool = domain.tools![0];
  const output = await tool.run({topic: "parking", source: "store_first"});
  expect(output.text).not.toContain("https://");
  const evidence = {id: tool.sourceId, title: tool.name, url: "", text: output.text};
  const parsed = domain.parse(reply("附近可參考以下公開停車資訊。"), [store, evidence], {} as never, "附近可停車嗎");
  expect(parsed).toMatchObject({text: expect.stringContaining("https://parking.example.com/lot")});
  expect(() => domain.parse(reply("不明連結 https://unapproved.example.com/offer"), [store, evidence], {} as never, "附近可停車嗎")).toThrow("UNAPPROVED_URL");
});
