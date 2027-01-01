import { expect, it, vi } from "vitest";
import { parseStoreDialogue } from "@/server/services/store-ai-dialogue";
import { publicLocationReply, readPublicLocationResult, STORE_PUBLIC_LOOKUP_SOURCE, STORE_PUBLIC_LOOKUP_TOOL } from "@/server/services/store-ai-public-lookup";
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
  return (answer:string, ids=sources.map(s=>s.id)) =>
    parseStoreDialogue({action:"answer",answer,sourceIds:ids,gap:""}, sources,row.question,true,true);
}

it("reproduces S10's entire contradictory delivery", () => {
  const [answer,receipt] = S10.delivered.split("\n\n");
  expect(replay(S10,receipt,false)(answer)).toMatchObject({text:S10.delivered});
});

it("isolates the S13 mixed-source overflow with controlled drafts, not a claim about the missing drafts", () => {
  const run = replay(S13,S13.delivered,true);
  expect(S13.delivered.length).toBe(1117);
  const draft = (S13.note + S13.delivered.split("\n")[1]).slice(0,81);
  expect(run(draft)).toMatchObject({text:draft+"\n\n"+S13.delivered});
  expect(() => run(draft+"。")).toThrow(/^INVALID_TEXT$/);
  expect(run(draft+"。",[STORE_PUBLIC_LOOKUP_SOURCE])).toMatchObject({text:S13.delivered});
  expect(() => run("")).toThrow(/^INVALID_TEXT$/);
});
