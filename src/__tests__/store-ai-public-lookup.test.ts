import { describe, expect, it, vi } from "vitest";
import { PUBLIC_SEARCH_OUTPUT_TOKENS } from "@/server/services/brand-ai-pricing";
import { AI_CUSTOMER_REPLY_CHARS } from "@/server/services/ai-customer-service-framework";
import { defaultAiButlerSettings } from "@/lib/ai-butler-settings";
import { parseStoreDialogue, storeDialogueDomain } from "@/server/services/store-ai-dialogue";
import { openAiPublicLocationSearch, reusedPublicLocationSearch, publicSearchChargeMicros, publicSearchEnabled, publicSearchMicrosOf, PUBLIC_SEARCH_RESERVE_MICROS, publicLocationReply, readPublicLocationResult, storePublicLookupTools,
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
    const invalid = [
      { terms: ["停車場"], address: otherAddress },
      { terms: ["停車場"], query: "顧客甲的資料" },
      { terms: ["停車場"], scope: "顧客甲的資料" },
      { terms: ["停車場", "合成人名王小明"] },
      { terms: ["公車", "0912345678"] },
      { terms: ["公車", "０００９１２３４５６７８"] },
      { terms: ["坡道", "https://example.com"] },
      { terms: ["無障礙", "公車\u200B"] },
      { terms: [] },
      { terms: ["公車", "公車"] },
      { terms: Array(9).fill("公車") },
      { terms: "公車" },
    ];
    for (const args of invalid)
      expect(JSON.parse((await tool.run(args)).text)).toEqual({ status: "unavailable" });
    expect(search).not.toHaveBeenCalled();
    expect(JSON.parse((await tool.run({ terms: ["停車場"] })).text)).toEqual(result);
    expect(search).toHaveBeenCalledExactlyOnceWith(address, ["停車場"]);
    expect(JSON.parse((await tool.run({ terms: ["大眾運輸"] })).text)).toEqual({ status: "unavailable" });
    expect(search).toHaveBeenCalledTimes(1);
  });
  it("isolates stores and does not reuse another store's search location", async () => {
    const search = vi.fn(async () => result);
    await storePublicLookupTools(address, search)[0].run({ terms: ["停車場"] });
    await storePublicLookupTools(otherAddress, search)[0].run({ terms: ["大眾運輸"] });
    expect(search.mock.calls).toEqual([[address, ["停車場"]], [otherAddress, ["大眾運輸"]]]);
  });
  it("degrades without a false success when the search is unavailable or throws", async () => {
    const search = vi.fn(async () => { throw Error("sensitive error"); });
    expect(JSON.parse((await storePublicLookupTools(address, search)[0].run({ terms: ["停車場"] })).text)).toEqual({ status: "unavailable" });
    expect(publicLocationReply({ status: "not_found" })).toBeNull();
  });
});

describe("native OpenAI search is isolated, requires admission, and records search usage", () => {
  const mockTransport = () => vi.fn<typeof fetch>(async () => Response.json(envelope()));
  it("sends only the public address and approved public descriptors, not a private chat or store identifier", async () => {
    const transport = mockTransport(), settle = vi.fn(async () => {});
    const reserve = vi.fn(async () => settle);
    const search = openAiPublicLocationSearch("synthetic-key", reserve, transport);
    expect(await search(address, ["停車場"])).toMatchObject({ status: "found" });
    expect(reserve).toHaveBeenCalledTimes(1);
    const [url, options] = transport.mock.calls[0];
    expect(url).toBe("https://api.openai.com/v1/responses");
    const body = JSON.parse(String(options?.body));
    expect(body).toMatchObject({ model: "gpt-5.4-mini", store: false, max_tool_calls: 2, max_output_tokens: PUBLIC_SEARCH_OUTPUT_TOKENS, tools: [{ type: "web_search", search_context_size: "low" }] });
    expect(body.input).toHaveLength(2);
    expect(Object.keys(JSON.parse(body.input[1].content))).toEqual(["publicStoreAddress", "terms"]);
    expect(JSON.parse(body.input[1].content).publicStoreAddress).toBe(address);
    expect(settle).toHaveBeenCalledExactlyOnceWith({ inputTokens: 1200, outputTokens: 100, webSearchCalls: 1 });
  });
  it("validates private or arbitrary values again at the provider boundary before reserving", async () => {
    const transport = mockTransport();
    const reserve = vi.fn();
    const search = openAiPublicLocationSearch("synthetic-key", reserve, transport);

    expect(await search(address, ["停車場", "name@example.com"] as never)).toEqual({status: "unavailable"});
    expect(await search(address, ["公車", "台中市測試路1號"] as never)).toEqual({status: "unavailable"});
    expect(reserve).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });
  it("accepts a completed follow-up and accounts for both native searches", async () => {
    const data = envelope();
    data.output.unshift({type: "web_search_call", status: "completed"});
    const transport = vi.fn<typeof fetch>(async () => Response.json(data));
    const settle = vi.fn(async () => {});
    const search = openAiPublicLocationSearch("synthetic-key", async () => settle, transport);

    expect(await search(address, ["大眾運輸"])).toMatchObject({status: "found"});
    expect(transport).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledExactlyOnceWith({inputTokens: 1200, outputTokens: 100, webSearchCalls: 2});
    expect(publicSearchChargeMicros({inputTokens: 1200, outputTokens: 100, webSearchCalls: 2})).toBe(21350);
  });
  it("cannot send a paid request before admission", async () => {
    const transport = mockTransport();
    const search = openAiPublicLocationSearch("synthetic-key", async () => null, transport);
    expect(await search(address, ["停車場"])).toEqual({ status: "unavailable" });
    expect(transport).not.toHaveBeenCalled();
  });
  it("does not treat unannotated model text as a sourced result", async () => {
    const transport = vi.fn<typeof fetch>(async () => Response.json(envelope([])));
    const settle = vi.fn(async () => {});
    const search = openAiPublicLocationSearch("synthetic-key", async () => settle, transport);
    expect(await search(address, ["停車場"])).toEqual({ status: "not_found" });
    expect(settle).toHaveBeenCalledTimes(1);
  });
  it("retains unknown usage on a transport failure; cannot report zero-charge success", async () => {
    const transport = vi.fn<typeof fetch>(async () => { throw Error("network failure"); });
    const settle = vi.fn(async () => {});
    const search = openAiPublicLocationSearch("synthetic-key", async () => settle, transport);
    expect(await search(address, ["停車場"])).toEqual({ status: "unavailable" });
    expect(settle).toHaveBeenCalledExactlyOnceWith({ inputTokens: null, outputTokens: null, webSearchCalls: null });
  });
});

describe("public search adapter distinguishes failure stages without leaking provider data", () => {
  const unknownUsage = { inputTokens: null, outputTokens: null, webSearchCalls: null };
  const knownUsage = { inputTokens: 1200, outputTokens: 100, webSearchCalls: 1 };
  const diagnostics = "store_ai_public_search_diagnostic";
  const withResponse = (response: Response) => {
    const transport = vi.fn<typeof fetch>(async () => response);
    const settle = vi.fn(async () => {});
    const reserve = vi.fn(async () => settle);
    const search = openAiPublicLocationSearch("synthetic-key", reserve, transport);
    return { transport, settle, reserve, search };
  };
  it("accepts a completed search even when unrelated reasoning has different/null fields; keeps the original citation URL", async () => {
    const data = envelope([{ type: "url_citation", title: null, url: "https://www.parking.example.com/lot", start_index: 0, end_index: 12 }]);
    const { search, settle } = withResponse(Response.json({ ...data,
      output: [{ type: "reasoning", status: null, content: null }, ...data.output] }));
    expect(await search(address, ["停車場", "收費", "費率"])).toEqual({ status: "found", summary: "合成停車場每小時 NT$10。",
      citations: [{ url: "https://www.parking.example.com/lot", title: "parking.example.com" }] });
    expect(settle).toHaveBeenCalledExactlyOnceWith(knownUsage);
  });
  it("keeps a valid citation when an unrelated annotation has non-text fields", async () => {
    const { search } = withResponse(Response.json(envelope([
      { type: "file_citation", title: null, url: null, file_id: "synthetic-do-not-use" },
      { type: "url_citation", title: "合成公告", url: "https://parking.example.com/lot" },
    ])));
    expect(await search(address, ["停車場", "收費", "費率"])).toMatchObject({ status: "found", citations: [{ url: "https://parking.example.com/lot" }] });
  });
  it("distinguishes refused HTTP requests from empty search results, keeps the reservation, and never retries", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { search, transport, reserve, settle } = withResponse(Response.json({
        error: { type: "invalid_request_error", code: "unsupported_parameter", param: "max_tool_calls", message: "private synthetic provider body" },
      }, { status: 400 }));
      const [tool] = storePublicLookupTools(address, search);
      expect(JSON.parse((await tool.run({ terms: ["停車場", "收費", "費率"] })).text)).toEqual({ status: "unavailable" });
      expect(JSON.parse((await tool.run({ terms: ["停車場", "收費", "費率"] })).text)).toEqual({ status: "unavailable" });
      expect(transport).toHaveBeenCalledTimes(1);
      expect(reserve).toHaveBeenCalledTimes(1);
      expect(settle).toHaveBeenCalledExactlyOnceWith(unknownUsage);
      expect(warn).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ event: diagnostics, code: "http_error", httpStatus: 400,
        providerType: "invalid_request_error", providerCode: "unsupported_parameter", providerParam: "max_tool_calls" }));
    } finally { warn.mockRestore(); }
  });
  it("does not log arbitrary provider fields or errors when the HTTP body is unreadable", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      for (const response of [
        Response.json({ error: { type: "secret type", code: address, param: "synthetic-key", message: "private synthetic body" },
          status: "private status", incomplete_details: { reason: "private reason" } }, { status: 503 }),
        new Response("<private synthetic body>", { status: 503 }),
      ]) {
        const { search, settle } = withResponse(response);
        expect(await search(address, ["停車場", "收費", "費率"])).toEqual({ status: "unavailable" });
        expect(settle).toHaveBeenCalledExactlyOnceWith(unknownUsage);
      }
      expect(warn.mock.calls).toEqual(Array(2).fill([JSON.stringify({ event: diagnostics, code: "http_error", httpStatus: 503 })]));
    } finally { warn.mockRestore(); }
  });
  it("classifies incomplete provider responses and does not release the reservation even when partial usage appears", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const data = envelope();
      const { search, settle } = withResponse(Response.json({ ...data, status: "incomplete",
        incomplete_details: { reason: "max_output_tokens" },
        output: [data.output[0], {...data.output[1], status: "incomplete"}] }));
      expect(await search(address, ["停車場", "收費", "費率"])).toEqual({ status: "unavailable" });
      expect(settle).toHaveBeenCalledExactlyOnceWith(unknownUsage);
      expect(warn).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ event: diagnostics, code: "response_not_completed", httpStatus: 200,
        responseStatus: "incomplete", incompleteReason: "max_output_tokens" }));
    } finally { warn.mockRestore(); }
  });
  it("preserves only a completed independently cited message after output exhaustion, retaining the full cost reservation", async () => {
    const data = envelope();
    const unfinished = { type: "message", status: "incomplete", content: [
      { type: "output_text", text: "未完成的未證實費率", annotations: [
        {type: "url_citation", title: "未完成", url: "https://parking.example.com/unfinished"},
      ] },
    ] };
    const { search, settle } = withResponse(Response.json({ ...data, status: "incomplete",
      incomplete_details: { reason: "max_output_tokens" }, output: [...data.output, unfinished] }));
    expect(await search(address, ["停車場", "收費", "費率"])).toEqual({ status: "found", partial: true,
      summary: "合成停車場每小時 NT$10。", citations: [{ title: "合成公告", url: "https://parking.example.com/lot" }] });
    expect(settle).toHaveBeenCalledExactlyOnceWith(unknownUsage);
  });
  it("never uses a partially returned message when the provider stops for content filtering", async () => {
    const { search, settle } = withResponse(Response.json({ ...envelope(), status: "incomplete",
      incomplete_details: { reason: "content_filter" } }));
    expect(await search(address, ["停車場", "收費", "費率"])).toEqual({status: "unavailable"});
    expect(settle).toHaveBeenCalledExactlyOnceWith(unknownUsage);
  });
  it("separates invalid JSON, invalid envelopes, incomplete search calls, absent/over-budget calls and malformed messages", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const data = envelope();
      const fixtures = [
        { response: new Response("private malformed response"), code: "invalid_json", expectedUsage: unknownUsage },
        { response: Response.json({ status: "completed", output: [{ status: "completed" }] }), code: "invalid_envelope", expectedUsage: unknownUsage },
        { response: Response.json({ ...data, output: [{ type: "web_search_call", status: "in_progress" }, data.output[1]] }),
          code: "search_call_not_completed", expectedUsage: unknownUsage },
        { response: Response.json({ ...data, output: [data.output[1]] }), code: "search_call_count", expectedUsage: unknownUsage },
        { response: Response.json({ ...data, output: [...data.output, data.output[0], data.output[0]] }), code: "search_call_count", expectedUsage: unknownUsage },
        { response: Response.json({ ...data, output: [data.output[0], { type: "message", content: [{ type: "output_text", text: null }] }] }),
          code: "invalid_message", expectedUsage: knownUsage },
      ];
      for (const { response, code, expectedUsage } of fixtures) {
        warn.mockClear();
        const { search, settle } = withResponse(response);
        expect(await search(address, ["停車場", "收費", "費率"])).toEqual({ status: "unavailable" });
        expect(settle).toHaveBeenCalledExactlyOnceWith(expectedUsage);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(JSON.parse(warn.mock.calls[0][0] as string)).toMatchObject({ event: diagnostics, code, httpStatus: 200 });
      }
    } finally { warn.mockRestore(); }
  });
  it("distinguishes valid sources with missing usage from failed search content; retains the cost reservation", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { search, settle } = withResponse(Response.json({ ...envelope(), usage: null }));
      expect(await search(address, ["停車場", "收費", "費率"])).toMatchObject({ status: "found" });
      expect(settle).toHaveBeenCalledExactlyOnceWith(unknownUsage);
      expect(publicSearchChargeMicros(unknownUsage)).toBe(PUBLIC_SEARCH_RESERVE_MICROS);
      expect(warn).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ event: diagnostics, code: "usage_unknown", httpStatus: 200 }));
    } finally { warn.mockRestore(); }
  });
  it("does not silently omit invalid or over-budget citations merely to return a success", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const good = { type: "url_citation", title: "合成公告", url: "https://parking.example.com/lot" };
      const invalid = { ...good, url: "https://127.0.0.1/private" };
      const broken = withResponse(Response.json(envelope([good, invalid])));
      expect(await broken.search(address, ["停車場", "收費", "費率"])).toEqual({ status: "not_found" });
      expect(broken.settle).toHaveBeenCalledExactlyOnceWith(knownUsage);
      expect(warn).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ event: diagnostics, code: "invalid_citation", httpStatus: 200 }));
      warn.mockClear();
      const large = withResponse(Response.json(envelope(Array.from({ length: 3 }, (_, i) => ({ ...good, url: `https://parking.example.com/${i}/${"a".repeat(405)}` })))));
      expect(await large.search(address, ["停車場", "收費", "費率"])).toEqual({ status: "unavailable" });
      expect(large.settle).toHaveBeenCalledExactlyOnceWith(knownUsage);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.parse(warn.mock.calls[0][0] as string)).toEqual({ event: diagnostics, code: "result_budget", httpStatus: 200,
        summaryChars: "合成停車場每小時 NT$10。".length, citationCount: 3, replyChars: expect.any(Number) });
      expect(JSON.parse(warn.mock.calls[0][0] as string).replyChars).toBeGreaterThan(AI_CUSTOMER_REPLY_CHARS);
    } finally { warn.mockRestore(); }
  });
  it("accepts a longer sourced summary and four distinct sources when the complete reply fits the delivery limit", async () => {
    const data = envelope(Array.from({length: 4}, (_, i) => ({
      type: "url_citation", title: "合成公告", url: `https://parking.example.com/lot/${i}`,
    })));
    const summary = "合成停車場每小時20元。" + "合成測試資訊。".repeat(60);
    Object.assign(data.output[1].content![0], {text: summary});
    const {search, settle} = withResponse(Response.json(data));
    const found = await search(address, ["停車場", "費率", "使用限制"]);
    expect(found).toMatchObject({status: "found", summary, citations: expect.arrayContaining([{title: "合成公告", url: "https://parking.example.com/lot/3"}])});
    expect(readPublicLocationResult(JSON.stringify(found))).toEqual(found);
    expect(publicLocationReply(found)!.length).toBeLessThanOrEqual(AI_CUSTOMER_REPLY_CHARS);
    expect(settle).toHaveBeenCalledExactlyOnceWith(knownUsage);
  });
  it("keeps a complete long annotated URL when the actual message still fits, stripping unannotated links from summary", async () => {
    const url = `https://parking.example.com/lot/${"a".repeat(400)}`;
    const data = envelope([{type: "url_citation", title: "合成公告", url}]);
    Object.assign(data.output[1].content![0], {text: "合成場站每小時20元。www.unverified.example/other"});
    const {search} = withResponse(Response.json(data));
    const found = await search(address, ["停車場", "收費", "費率"]);
    expect(found).toEqual({status: "found", summary: "合成場站每小時20元。", citations: [{title: "合成公告", url}]});
    expect(publicLocationReply(found)).toContain(url);
    expect(publicLocationReply(found)).not.toContain("www.unverified.example");
  });
  it("rejects an unsafe summary without leaking its content or misreporting the charge", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const data = envelope();
      Object.assign(data.output[1].content![0], {text: "合成聯絡電話 0912345678"});
      const {search, settle} = withResponse(Response.json(data));
      expect(await search(address, ["停車場", "收費", "費率"])).toEqual({status: "not_found"});
      expect(settle).toHaveBeenCalledExactlyOnceWith(knownUsage);
      expect(warn).toHaveBeenCalledExactlyOnceWith(JSON.stringify({event: diagnostics, code: "unsafe_summary", httpStatus: 200}));
    } finally {warn.mockRestore();}
  });
  it("sends distinct combinations of public places, constraints and facts unchanged", async () => {
    const transport = vi.fn<typeof fetch>(async () => Response.json(envelope()));
    const search = openAiPublicLocationSearch("synthetic-key", async () => async () => {}, transport);
    const queries = [
      ["停車場", "收費", "費率"], ["停車場", "免費"],
      ["公園", "公共廁所", "輪椅", "開放狀態"],
      ["充電站", "快速充電", "夜間", "付款方式"],
    ] as const;

    for (const terms of queries) expect(await search(address, terms)).toMatchObject({status: "found"});
    const queriesSent = transport.mock.calls.map(([, options]) => {
      const payload = JSON.parse(String(options?.body));
      return JSON.parse(payload.input[1].content).terms;
    });
    expect(queriesSent).toEqual(queries);
  });
  it("has no independent summary target or maximum; uses the existing whole-reply envelope", async () => {
    const data = envelope();
    const summary = "合成停車場每小時20元。" + "合成測試資訊。".repeat(143);
    Object.assign(data.output[1].content![0], {text: summary});
    const {search, transport} = withResponse(Response.json(data));
    const response = await search(address, ["停車場", "收費", "費率"]);
    expect(summary.length).toBeGreaterThan(1000);
    expect(response).toMatchObject({status: "found", summary});
    expect(readPublicLocationResult(JSON.stringify(response))).toEqual(response);
    expect(publicLocationReply(response)!.length).toBeLessThanOrEqual(AI_CUSTOMER_REPLY_CHARS);
    expect(JSON.parse(String(transport.mock.calls[0][1]?.body)).input[0].content).not.toMatch(/\d+字/u);
  });
  it("keeps a separately cited valid part when another part contains an unsafe source", async () => {
    const data = envelope();
    const valid = data.output[1].content![0];
    const bad = {...valid, text: "不得顯示的合成資訊", annotations: [{type: "url_citation", title: "不安全", url: "https://127.0.0.1/internal", start_index: 0, end_index: 1}]};
    data.output[1].content!.push(bad);
    const {search, settle} = withResponse(Response.json(data));
    const found = await search(address, ["停車場", "收費", "費率"]);
    expect(found).toMatchObject({status: "found", partial: true, summary: valid.text, citations: [{url: "https://parking.example.com/lot"}]});
    expect(publicLocationReply(found)).toContain("可核實的部分");
    expect(publicLocationReply(found)).not.toContain("不得顯示");
    expect(publicLocationReply(found)).not.toContain("127.0.0.1");
    expect(readPublicLocationResult(JSON.stringify(found))).toEqual(found);
    expect(settle).toHaveBeenCalledExactlyOnceWith(knownUsage);
  });
  it("keeps only independently cited safe lines when inline annotations establish exact source boundaries", async () => {
    const goodUrl = "https://parking.example.com/lot", badUrl = "https://127.0.0.1/private";
    const goodLine = `合成付費場站每小時20元。([公告](${goodUrl}))`;
    const badLine = `不可靠的合成場站。([公告](${badUrl}))`;
    const text = goodLine + "\n" + badLine;
    const data = envelope([{type: "url_citation", title: "可靠來源", url: goodUrl, start_index: 0, end_index: goodLine.length},
      {type: "url_citation", title: "不安全來源", url: badUrl, start_index: goodLine.length + 1, end_index: text.length}]);
    Object.assign(data.output[1].content![0], {text});
    const {search} = withResponse(Response.json(data));
    const result = await search(address, ["停車場", "收費", "費率"]);
    expect(result).toMatchObject({status: "found", partial: true, citations: [{url: goodUrl}]});
    expect(publicLocationReply(result)).toContain("每小時20元");
    expect(publicLocationReply(result)).not.toContain("不可靠");
  });
  it("degrades a delivery overflow to independently sourced content without cutting links", async () => {
    const first = envelope().output[1].content![0];
    const secondUrl = "https://parking.example.com/" + "a".repeat(500);
    const data = envelope();
    data.output[1].content!.push({...first, text: "合成其他場站。" + "合成資訊。".repeat(140),
      annotations: [{type: "url_citation", url: secondUrl, title: "合成公告", start_index: 0, end_index: 1}]});
    const {search} = withResponse(Response.json(data));
    const result = await search(address, ["停車場", "收費", "費率"]);
    expect(result).toMatchObject({status: "found", partial: true, summary: first.text, citations: [{url: "https://parking.example.com/lot"}]});
    expect(publicLocationReply(result)).not.toContain(secondUrl);
  });
  it("logs only a transport or settlement code when failures contain private error strings", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const settle = vi.fn(async () => {});
      const failedTransport = vi.fn<typeof fetch>(async () => { throw Error("private transport body"); });
      const failedSearch = openAiPublicLocationSearch("synthetic-key", async () => settle, failedTransport);
      expect(await failedSearch(address, ["停車場", "收費", "費率"])).toEqual({ status: "unavailable" });
      expect(settle).toHaveBeenCalledExactlyOnceWith(unknownUsage);
      expect(warn).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ event: diagnostics, code: "transport_failed" }));
      warn.mockClear();
      const failedLedger = openAiPublicLocationSearch("synthetic-key", async () => async () => { throw Error("private ledger error"); },
        async () => Response.json(envelope()));
      expect(await failedLedger(address, ["停車場", "收費", "費率"])).toEqual({ status: "unavailable" });
      expect(warn).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ event: diagnostics, code: "settlement_failed" }));
    } finally { warn.mockRestore(); }
  });
});

describe("external evidence does not change the store's own facts or permissions", () => {
  it("renders the actual cited result with its source, without a new booking claim", () => {
    const parsed = parseStoreDialogue(reply("合成測試停車場，營運者公開費率每小時 NT$10。"), [src, store], "附近可停車嗎", true, true);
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
    await domain.tools![0].run({ terms: ["停車場"] });
    expect(fallbackText()).toContain("https://parking.example.com/lot");
    expect(fallbackText()).not.toContain("暫時無法確認");
  });
});

describe("public search charges, no new budget", () => {
  it("defaults off and reserves full provider context plus one search", () => {
    expect(publicSearchEnabled({})).toBe(false);
    expect(publicSearchEnabled({ STORE_AI_PUBLIC_SEARCH_ENABLED: "1" })).toBe(true);
    expect(PUBLIC_SEARCH_OUTPUT_TOKENS).toBe(8192);
    expect(PUBLIC_SEARCH_RESERVE_MICROS).toBe(356864);
    expect(publicSearchChargeMicros({inputTokens: 1200, outputTokens: 100, webSearchCalls: 1})).toBe(11350);
    expect(publicSearchChargeMicros({inputTokens: 1200, outputTokens: 1100, webSearchCalls: 1})).toBe(15850);
  });
  it("retains the reservation on uncertain or empty usage and does not cap overages down", () => {
    expect(publicSearchChargeMicros({inputTokens: null, outputTokens: null, webSearchCalls: null})).toBe(PUBLIC_SEARCH_RESERVE_MICROS);
    expect(publicSearchChargeMicros({inputTokens: 100, outputTokens: 0, webSearchCalls: 0})).toBe(PUBLIC_SEARCH_RESERVE_MICROS);
    expect(publicSearchChargeMicros({inputTokens: 500000, outputTokens: 650, webSearchCalls: 1})).toBeGreaterThan(PUBLIC_SEARCH_RESERVE_MICROS);
    expect(publicSearchMicrosOf({publicSearchMicros: 11350})).toBe(11350);
    expect(publicSearchMicrosOf({publicSearchMicros: "11350"})).toBe(0);
  });
});

it("does not repeat a complete sourced reply or render provider HTML citation titles", async () => {
  const answer = "合成測試停車場：https://parking.example.com/lot";
  const parsed = parseStoreDialogue(reply(answer), [src, store], "", true, true);
  expect(parsed).toMatchObject({text: answer});
  const transport = vi.fn<typeof fetch>(async () => Response.json(envelope([{type: "url_citation", title: "<table id=\"e1\">", url: "https://parking.example.com/lot"}])));
  const search = openAiPublicLocationSearch("synthetic-key", async () => async () => {}, transport);
  expect(await search(address, ["停車場", "收費", "費率"])).toMatchObject({status: "found", citations: [{title: "parking.example.com"}]});
  expect(JSON.parse(JSON.parse(String(transport.mock.calls[0][1]?.body)).input[1].content).terms).toEqual(["停車場", "收費", "費率"]);
});

it("offers only public search with no alternate note-reading path", async () => {
  const search = vi.fn(async () => result);
  const [tool] = storePublicLookupTools(address, search);

  expect(tool.parameters).toMatchObject({required: ["terms", "scope"], additionalProperties: false});
  expect(JSON.parse((await tool.run({terms: ["停車場"], source: "store_first"})).text)).toEqual({status: "unavailable"});
  expect(search).not.toHaveBeenCalled();
  expect(JSON.parse((await tool.run({terms: ["大眾運輸"]})).text)).toEqual(result);
  expect(JSON.parse((await tool.run({terms: ["停車場"]})).text)).toEqual({status: "unavailable"});
  expect(search).toHaveBeenCalledExactlyOnceWith(address, ["大眾運輸"]);
});

it("keeps the full validated receipt server-side and does not ask the dialogue model to rewrite its URLs", async () => {
  const { domain } = storeDialogueDomain({version: "fixture", sources: [store]}, defaultAiButlerSettings(),
    "測試店", storePublicLookupTools(address, async () => result), "LINE");
  const tool = domain.tools![0];
  const output = await tool.run({terms: ["停車場"]});
  expect(output.text).not.toContain("https://");
  expect(JSON.parse(output.text).externalEvidence).toEqual([{summary: result.summary, sourceRefs: [1]}]);
  const evidence = {id: tool.sourceId, title: tool.name, url: "", text: output.text};
  const parsed = domain.parse(reply("附近可參考以下公開停車資訊。"), [store, evidence], {} as never, "附近可停車嗎");
  expect(parsed).toMatchObject({text: expect.stringContaining("https://parking.example.com/lot")});
  expect(() => domain.parse(reply("不明連結 https://unapproved.example.com/offer"), [store, evidence], {} as never, "附近可停車嗎")).toThrow("UNAPPROVED_URL");
});

it("requires terminal isolation before serving evidence alongside mutation tools", async () => {
  const mutation = {name: "store_mutation", sourceId: "tool-store-mutation", description: "合成店務工具",
    parameters: {}, run: vi.fn(async () => ({text: "{}"}))};
  const { domain } = storeDialogueDomain({version: "fixture", sources: [store]}, defaultAiButlerSettings(),
    "測試店", [...storePublicLookupTools(address, async () => result), mutation], "LINE");
  const tool = domain.tools![0];
  const output = await tool.run({terms: ["停車場"], scope: "specific_place"});

  expect(tool.finalReference).toBe(true);
  expect(JSON.parse(output.text).externalEvidence).toEqual([{summary: result.summary, sourceRefs: [1]}]);
  expect(JSON.parse(output.text).specificPlaceUnverified).toBe(true);
  expect(output.text).not.toContain(result.citations[0].url);
  expect(mutation.run).not.toHaveBeenCalled();
  const evidence = {id: tool.sourceId, title: tool.name, url: "", text: output.text};
  expect(() => domain.parse(reply("以下是其他公開資訊。"), [store, evidence], {} as never, "指定地點的費率")).toThrow("INVALID_TEXT");
  const answer = "店長先前說的地點尚未核實，無法確認收費。";
  expect(domain.parse(reply(answer, [store.id]), [store,evidence], {} as never, "指定地點的費率")).toMatchObject({text:answer});
  expect(domain.parse(reply(answer), [store,evidence], {} as never, "指定地點的費率"))
    .toMatchObject({text:answer+"\n\n[1] "+result.citations[0].url});
});

it("preserves the complete model answer and exact URL without adding even a long receipt", () => {
  const long = {...result, summary: "合成停車場每小時20元。" + "合成測試資訊。".repeat(143)};
  const source = {...src, text: JSON.stringify(long)};
  const answer = "合成停車場每小時20元。" + "以下公開資訊供您參考。".repeat(30);
  expect(parseStoreDialogue(reply(answer), [source], "附近停車", true, true))
    .toMatchObject({text:answer+"\n\n[1] "+result.citations[0].url});
  expect(() => parseStoreDialogue(reply("字".repeat(1200)), [source], "", true, true)).toThrow("INVALID_TEXT");
  for (const fake of ["合成停車場每小時21元。","合成停車場每次20元。","本店每小時20元。"])
    expect(() => parseStoreDialogue(reply(fake), [source], "", true, true)).toThrow("UNAPPROVED_PRICE");
  expect(() => parseStoreDialogue(reply("距離888公尺。"), [source], "", true, true)).toThrow("INVALID_TEXT");
});

describe("ordinary layout is not mistaken for a claimed figure", () => {
  const cite = [{title: "公告", url: "https://parking.example.com/lot"}];
  const blocks = [
    {summary: "1. 甲停車場位於大智路二段，每小時30元，當日上限150元。(parking.example.com)", citations: cite},
    {summary: "2. 乙停車場標示為未收費管理。(parking.example.com)", citations: cite},
  ];
  const found: PublicLocationResult = {status: "found", summary: blocks.map(b => b.summary).join("\n"), citations: cite, blocks};
  const source = {...src, text: JSON.stringify(found)};
  const say = (answer: string) => parseStoreDialogue(reply(answer), [source, store], "附近有收費停車場嗎", true, true);

  it.each([
    "附近可參考甲停車場 [1]，費率請以現場為準。",
    "附近有：\n1. 甲停車場\n2. 乙停車場",
    "- 甲停車場位於大智路二段，每小時30元，當日上限150元。\n- 乙停車場標示為未收費管理。",
    "1. 甲停車場位於大智路二段，每小時30元，當日上限150元 [1]。",
  ])("accepts %j with its source", answer => {
    expect(say(answer)).toMatchObject({text: expect.stringContaining(answer)});
    expect(say(answer)).toMatchObject({text: expect.stringContaining(cite[0].url)});
  });

  it.each([
    ["1. 乙停車場每小時30元。", "UNAPPROVED_PRICE"],
    ["- 甲停車場位於大智路二段，每小時35元，當日上限150元。", "UNAPPROVED_PRICE"],
    ["甲停車場 [2]。", "INVALID_TEXT"],
    ["1.5 公里外有甲停車場。", "INVALID_TEXT"],
    ["甲停車場有 88 個車位。", "INVALID_TEXT"],
    ["- 本店體驗每小時30元。", "UNAPPROVED_PRICE"],
  ])("still refuses %j", (answer, code) => expect(() => say(answer)).toThrow(code));

  it("delivers the sourced findings themselves when no model draft can be used", async () => {
    const {domain, fallbackText} = storeDialogueDomain({version: "fixture", sources: [store]}, defaultAiButlerSettings(),
      "測試店", storePublicLookupTools(address, async () => found), "LINE");
    await domain.tools![0].run({terms: ["停車場", "費率"], scope: "nearby"});
    expect(fallbackText()).toBe(publicLocationReply(found));
    expect(fallbackText()).toContain("每小時30元");
  });
});

describe("a sourced finding is reused instead of paid for again", () => {
  const memory = () => {
    const kept = new Map<string, unknown>();
    return ((run: () => Promise<unknown>, key: string[]) => async () => {
      const id = JSON.stringify(key);
      if (!kept.has(id)) kept.set(id, await run());
      return kept.get(id);
    }) as never;
  };
  const week = 7 * 24 * 60 * 60 * 1000;

  it("shares one search per address and descriptors within the period, never across addresses", async () => {
    let now = week * 10;
    const search = vi.fn(async () => result);
    const reused = reusedPublicLocationSearch(search, memory(), () => now);
    expect(await reused(address, ["停車場", "費率"])).toEqual(result);
    expect(await reused(address, ["費率", "停車場"])).toEqual(result);
    expect(search).toHaveBeenCalledTimes(1);
    await reused(otherAddress, ["停車場", "費率"]);
    await reused(address, ["捷運"]);
    expect(search).toHaveBeenCalledTimes(3);
    now += week;
    await reused(address, ["停車場", "費率"]);
    expect(search).toHaveBeenCalledTimes(4);
  });

  it.each(["not_found", "unavailable"] as const)("never keeps a %s lookup", async status => {
    const search = vi.fn(async (): Promise<PublicLocationResult> => ({status}));
    const reused = reusedPublicLocationSearch(search, memory());
    expect(await reused(address, ["停車場"])).toEqual({status});
    expect(await reused(address, ["停車場"])).toEqual({status});
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("does not pay twice when the cache itself fails before or after the search", async () => {
    for (const cache of [
      () => async () => { throw Error("no cache"); },
      (run: () => Promise<unknown>) => async () => { await run(); throw Error("write failed"); },
    ]) {
      const search = vi.fn(async () => result);
      expect(await reusedPublicLocationSearch(search, cache as never)(address, ["停車場"])).toEqual(result);
      expect(search).toHaveBeenCalledTimes(1);
    }
  });
});
