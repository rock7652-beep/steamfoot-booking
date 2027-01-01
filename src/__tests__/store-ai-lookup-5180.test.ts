import { expect, it, vi } from "vitest";
import { selectBrandAiAnswer } from "@/server/services/brand-ai-provider";
import { defaultAiButlerSettings } from "@/lib/ai-butler-settings";
import { parseStoreDialogue, storeDialogueDomain } from "@/server/services/store-ai-dialogue";
import { storePublicLookupTools, publicLocationReply, readPublicLocationResult, STORE_PUBLIC_LOOKUP_SOURCE, STORE_PUBLIC_LOOKUP_TOOL } from "@/server/services/store-ai-public-lookup";
import { S10, S13 } from "./fixtures/lookup-5180.json";

vi.mock("@/lib/db", () => ({ prisma: {} }));

// Run 53081501889 saved final messages, not rejected drafts or the raw tool payload.
// Invert the numbered citations, then require the real renderer to round-trip every character.
function replay(row: typeof S13, rendered: string, specific: boolean) {
  const [, ...lines] = rendered.split("\n");
  const refs = lines.findIndex(line => line.startsWith("[1] "));
  const citations = lines.slice(refs).flatMap((line, i) => i % 2 ? [] :
    [{title:line.split("來源：")[1], url:lines[refs+i+1]}]);
  const blocks = lines.slice(0,refs).map(line => {
    const [,summary,id] = line.match(/^(.+) \[(\d+)\]$/)!;
    return {summary,citations:[citations[Number(id)-1]]};
  });
  const text = JSON.stringify({status:"found", partial:true, blocks, citations,
    summary:blocks.map(b=>b.summary).join("\n"), ...(specific && {specificPlaceUnverified:true})});
  expect(publicLocationReply(readPublicLocationResult(text))).toBe(rendered);
  const source = {id:STORE_PUBLIC_LOOKUP_SOURCE,title:STORE_PUBLIC_LOOKUP_TOOL,text,url:""};
  const sources = row.note ? [source,{id:"note-transport", title:"交通",text:row.note,url:""}] : [source];
  const run = (answer:string, ids=sources.map(s=>s.id)) =>
    parseStoreDialogue({action:"answer",answer,sourceIds:ids,gap:""}, sources,row.question,true,true);
  return {run, result:readPublicLocationResult(text), links:citations.map(({url},i)=>`[${i+1}] ${url}`).join("\n")};
}

// These are controlled drafts. Run #5180 did not preserve the rejected model responses.
it("does not append S10's contradictory second answer or invent a paid rate", () => {
  const [,receipt] = S10.delivered.split("\n\n");
  const {run,links} = replay(S10,receipt,false);
  const answer = "查到的公有停車場標示為未收費管理，未查到附近收費停車場的公布費率。";
  expect(run(answer)).toMatchObject({text:answer+"\n\n"+links});
  expect(() => run("每小時30元。")).toThrow("UNAPPROVED_PRICE");
});

it("retains the original subject and all three S13 links above the former mixed-source limit", () => {
  const {run,links} = replay(S13,S13.delivered,true);
  expect(S13.delivered.length).toBe(1117);
  const draft = "店長提過的青鳥合成停車場，費率尚未確認。附近大仁南路與大智路二段路口有公有停車場，其中一處標示為未收費管理，無法用它來判斷青鳥合成停車場是否收費，請以現場公告為準。";
  expect(draft.length).toBeGreaterThan(81);
  expect(run(draft)).toMatchObject({text:draft+"\n\n"+links});
  expect(() => run("")).toThrow(/^INVALID_TEXT$/);
  expect(() => run("已確認該處免費。")).toThrow(/^INVALID_TEXT$/);
});

it.each(["answer","write","repair-write"])("isolates the S13 evidence through the provider and repair path: %s", async mode => {
  const {result,links} = replay(S13,S13.delivered,true);
  const mutation = {name:"store_mutation",sourceId:"tool-store-mutation",description:"合成店務工具",
    parameters:{},run:vi.fn(async () => ({text:"{}"}))};
  const note = {id:"note-transport",title:"交通",text:S13.note,url:""};
  const search = vi.fn(async () => result);
  const {domain} = storeDialogueDomain({version:"fixture",sources:[note]},defaultAiButlerSettings(),"測試店",
    [...storePublicLookupTools("台中市梧棲區大智路二段239號",search),mutation],"LINE");
  const answer = "青鳥合成停車場的收費未確認。附近另有公有停車場，不能據此推斷青鳥的費率。";
  const call = (name:string, args:object) => ({type:"function_call",name,arguments:JSON.stringify(args),call_id:name});
  const msg = (value:string) => ({type:"message",content:[{type:"output_text",text:JSON.stringify({
    action:"answer",answer:value,sourceIds:[note.id,STORE_PUBLIC_LOOKUP_SOURCE],gap:""})}]});
  const sequence = [call(STORE_PUBLIC_LOOKUP_TOOL,{terms:["停車場"],scope:"specific_place"}),
    ...(mode==="repair-write" ? [msg("")] : []),mode==="answer"?msg(answer):call(mutation.name,{})];
  const transport = vi.fn<typeof fetch>(async () => Response.json({status:"completed",
    usage:{input_tokens:2500,output_tokens:100},output:[sequence.shift()]}));
  const response = await selectBrandAiAnswer(S13.question,{BRAND_AI_VERSION:"2",OPENAI_API_KEY:"synthetic"},
    transport,async()=>true,undefined,undefined,domain);
  expect(search).toHaveBeenCalledTimes(1);
  expect(transport).toHaveBeenCalledTimes(mode==="repair-write"?3:2);
  for (const [,opts] of transport.mock.calls.slice(1)) {
    const body = JSON.parse(String(opts?.body));
    expect(body.tool_choice).toBe("none");
    expect(JSON.stringify(body.input)).toContain("頂寮西停車場");
  }
  expect(mutation.run).not.toHaveBeenCalled();
  if (mode==="answer") expect(response).toMatchObject({outcome:"ANSWER",text:answer+"\n\n"+links});
  else expect(response.outcome).toBe("ERROR");
});
