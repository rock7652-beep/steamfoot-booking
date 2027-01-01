import {it, expect, vi} from "vitest";
import {openAiPublicLocationSearch, publicLocationReply, readPublicLocationResult, storePublicLookupTools} from "@/server/services/store-ai-public-lookup";
import {knowledgeNoteUse, knowledgeNoteRevisions, knowledgeGapItems} from "@/server/services/store-ai-knowledge-gaps";

const address = "台中市梧棲區大智路二段239號";
const a = "合成甲停車場，每小時20元。";
const b = "合成乙停車場，每小時40元。";
const source = (text: string, offset: number, url: string) => ({type:"url_citation", title:"合成公告", url, start_index:offset, end_index:offset+text.length});
const urlA = "https://example.com/a", urlB = "https://example.org/b";
const response = (txt: string, annotations: unknown[]) => Response.json({status:"completed", usage:{input_tokens:100,output_tokens:100}, output:[
  {type:"web_search_call",status:"completed"}, {type:"message",content:[{type:"output_text",text:txt,annotations}]}]});
const reserve = async () => async () => {};
it("keeps each independently cited place beside its exact original source, even without literal URLs in the text", async () => {
  const result = await openAiPublicLocationSearch("test", reserve, async () => response(a+"\n"+b,[source(a,0,urlA),source(b,a.length+1,urlB)]))(address,["停車場"]);
  expect(result).toMatchObject({status:"found",blocks:[{summary:a,citations:[{url:urlA}]},{summary:b,citations:[{url:urlB}]}]});
  const reply = publicLocationReply(result)!;
  expect(reply.indexOf(a)).toBeLessThan(reply.indexOf(urlA));
  expect(reply.indexOf(urlA)).toBeLessThan(reply.indexOf(b));
  expect(reply.indexOf(b)).toBeLessThan(reply.indexOf(urlB));
  expect(readPublicLocationResult(JSON.stringify(result))).toEqual(result);
  expect(readPublicLocationResult(JSON.stringify({...result,summary:b+"\n"+a}))).toEqual({status:"unavailable"});
});
it("does not borrow a citation for another unsourced line", async () => {
  const result = await openAiPublicLocationSearch("test", reserve, async () => response(a+"\n"+b,[source(a,0,urlA)]))(address,["停車場"]);
  expect(result).toMatchObject({status:"found",partial:true,summary:a});
  expect(publicLocationReply(result)).not.toContain(b);
});
it("keeps multiple requested facts when repeating their shared source would exceed the delivery budget", async () => {
  const longUrl = "https://example.org/official/" + "a".repeat(650);
  const access = "合成公園圖書館有輪椅坡道。";
  const hours = "合成公園圖書館週末開放至下午五點。";
  const result = await openAiPublicLocationSearch("test", reserve, async () => response(
    access + "\n" + hours, [source(access, 0, longUrl), source(hours, access.length + 1, longUrl)],
  ))(address, ["圖書館", "無障礙", "營業時間", "假日"]);
  const reply = publicLocationReply(result);
  expect(result).not.toHaveProperty("partial");
  expect(reply).toContain(access + " [1]\n" + hours + " [1]");
  expect(reply?.split(longUrl)).toHaveLength(2);
  expect(readPublicLocationResult(JSON.stringify(result))).toEqual(result);
});
it("does not assign cross-line citations to either place", async () => {
  const result = await openAiPublicLocationSearch("test", reserve, async () => response(a+"\n"+b,[source(a+"\n"+b,0,urlA)]))(address,["停車場"]);
  expect(result.status).not.toBe("found");
});
it("uses the remaining shared budget rather than a seven-second timer, reserves response time and passes cancellation", async () => {
  const controller = new AbortController();
  let remaining = 17_000;
  const timeout = vi.spyOn(AbortSignal, "timeout");
  const transport = vi.fn<typeof fetch>(async (_url, init) => {
    expect(init?.signal?.aborted).toBe(false);
    controller.abort();
    expect(init?.signal?.aborted).toBe(true);
    throw Error("aborted");
  });
  try {
    const search = openAiPublicLocationSearch("test", reserve, transport);
    const [tool] = storePublicLookupTools(address, search);
    await tool.run({terms: ["停車場", "收費", "費率"]}, {signal:controller.signal,remainingMs:()=>remaining});
    expect(timeout).toHaveBeenCalledWith(14_500);
    expect(transport).toHaveBeenCalledTimes(1);
    remaining = 2_400;
    const reserved = vi.fn(reserve);
    const late = openAiPublicLocationSearch("test",reserved,transport);
    expect(await late(address,["停車場"],{signal:new AbortController().signal,remainingMs:()=>remaining})).toEqual({status:"unavailable"});
    expect(reserved).not.toHaveBeenCalled();
  } finally {timeout.mockRestore();}
});
const old = {id:"note-transport",title:"交通與停車",url:"",text:"交通資料尚未完整"};
const fresh = {...old,text:"停車位置：最新的核准交通說明"};
const yesterday = new Date("2026-12-29T08:00:00Z"), today = new Date("2026-12-30T08:00:00Z");
const gap = {requester:"LINE:contact",kind:"knowledge",topic:"停車位置",at:yesterday,noteRevisions:knowledgeNoteRevisions([old])};
const use = {requester:gap.requester,kind:"adopted",topic:fresh.id,at:today,noteRevisions:knowledgeNoteUse([fresh],[fresh.id],[])};
it("tracks only cited approved versions and no raw note text", () => {
  expect(use.noteRevisions).toEqual(knowledgeNoteRevisions([fresh]));
  expect(knowledgeNoteUse([fresh],[],[])).toEqual({});
  expect(knowledgeNoteUse([fresh],["tool-public-location"],[{name:"get_public_location",text:JSON.stringify({status:"found",summary:fresh.text})}])).toEqual({});
  expect(knowledgeNoteUse([fresh],["tool-public-location"],[{name:"get_public_location",text:JSON.stringify({status:"approved_note",text:fresh.text})}])).toEqual({});
  expect(knowledgeNoteUse([fresh],["tool-store-knowledge"],[{name:"get_store_knowledge",text:JSON.stringify([fresh])}])).toEqual(use.noteRevisions);
  expect(JSON.stringify(use.noteRevisions)).not.toContain(fresh.text);
});
it("shows single-contact revised note citation only with real temporal/version evidence, not presumed resolution", () => {
  expect(knowledgeGapItems([gap,use],today,[fresh])).toEqual([{kind:"updated",topic:"停車位置",customers:1,source:fresh.title,adopted:1}]);
  for (const invalid of [{...use,requester:"MSGR:contact"},{...use,noteRevisions:gap.noteRevisions},{...use,at:yesterday}]) {
    expect(knowledgeGapItems([gap,invalid],today,[fresh])).toEqual([]);
  }
  expect(knowledgeGapItems([{...gap,noteRevisions:null},use],today,[fresh])).toEqual([]);
});

it("sends a generic search instruction and sends a composable public descriptor", async () => {
  const transport = vi.fn<typeof fetch>(async () => response(a, [source(a, 0, urlA)]));
  const held = vi.fn(reserve);
  const search = openAiPublicLocationSearch("test", held, transport);
  const [tool] = storePublicLookupTools(address, search);
  const result = readPublicLocationResult((await tool.run({ terms: ["大眾運輸"], scope: "specific_place" })).text);
  expect(result).toMatchObject({status: "found", specificPlaceUnverified: true});
  expect(held).toHaveBeenCalledTimes(1);
  const input = JSON.parse(String(transport.mock.calls[0][1]?.body)).input;
  expect(input[0].content).not.toMatch(/免費場|車位|費率|場站/u);
  expect(JSON.parse(input[1].content)).toEqual({
    publicStoreAddress: address,
    terms: ["大眾運輸"],
  });
});

it("rejects a public receipt masquerading as a store approval", () => {
  expect(readPublicLocationResult(JSON.stringify({status:"approved_note",text:fresh.text}))).toEqual({status:"unavailable"});
});
it("does not let the last of two conflicting note versions win", () => {
  const calls = [old, fresh].map(note => ({name:"get_store_knowledge", text:JSON.stringify([note])}));
  expect(knowledgeNoteUse([fresh],["tool-store-knowledge"],calls)).toEqual({});
  expect(knowledgeNoteUse([old],["tool-store-knowledge"],calls.slice(1))).toEqual({});
});
it("drops unfinished messages even when the overall response reports success", async () => {
  const data = await response(a,[source(a,0,urlA)]).json();
  data.output[1].status = "incomplete";
  const search = openAiPublicLocationSearch("test",reserve,async () => Response.json(data));
  expect((await search(address,["停車場"])).status).not.toBe("found");
});
it("rejects an out-of-range source even on one line", async () => {
  const search = openAiPublicLocationSearch("test",reserve,async () => response(a,[source(a,1,urlA)]));
  expect((await search(address,["停車場"])).status).not.toBe("found");
});

it.each([0, 4, 9])("preserves a requested fact at line %i within an oversized shared-source answer", async position => {
  const fee = "合成甲停車場公布費率為每半小時20元。";
  const lines = Array.from({length:10}, (_, i) =>
    (i === position ? fee : "合成周邊公告第"+i+"項。").padEnd(i === 9 ? 113 : 122, "例"));
  const text = lines.join("\n");
  const url = "https://example.org/" + "x".repeat(104);
  const annotations = lines.map(line => source(line, text.indexOf(line), url));
  const search = openAiPublicLocationSearch("test",reserve,async () => response(text,annotations));
  const result = await search(address,["停車場","收費","費率"]);
  const reply = publicLocationReply(result)!;
  expect(text).toHaveLength(1220);
  expect(result).toMatchObject({status:"found",partial:true});
  expect(reply.length).toBeLessThanOrEqual(1200);
  expect(reply.split(url)).toHaveLength(2);
  expect(reply).toContain(fee);
  expect(readPublicLocationResult(JSON.stringify(result))).toEqual(result);
});
