import {it, expect} from "vitest";
import {knowledgeNoteUse, knowledgeNoteRevisions, knowledgeGapItems} from "@/server/services/store-ai-knowledge-gaps";

const old = {id:"note-transport",title:"交通與停車",url:"",text:"交通資料尚未完整"};
const fresh = {...old,text:"停車位置：最新的核准交通說明"};
const yesterday = new Date("2026-12-29T08:00:00Z"), today = new Date("2026-12-30T08:00:00Z");
const gap = {requester:"LINE:contact",kind:"knowledge",topic:"停車位置",at:yesterday,noteRevisions:knowledgeNoteRevisions([old])};
const use = {requester:gap.requester,kind:"adopted",topic:fresh.id,at:today,noteRevisions:knowledgeNoteUse([fresh],[fresh.id],[])};
it("tracks only cited approved versions and no raw note text", () => {
  expect(use.noteRevisions).toEqual(knowledgeNoteRevisions([fresh]));
  expect(knowledgeNoteUse([fresh],[],[])).toEqual({});
  expect(knowledgeNoteUse([fresh],["tool-untrusted"],[{name:"get_untrusted",text:JSON.stringify({status:"found",summary:fresh.text})}])).toEqual({});
  expect(knowledgeNoteUse([fresh],["tool-untrusted"],[{name:"get_untrusted",text:JSON.stringify({status:"approved_note",text:fresh.text})}])).toEqual({});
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

it("does not let the last of two conflicting note versions win", () => {
  const calls = [old, fresh].map(note => ({name:"get_store_knowledge", text:JSON.stringify([note])}));
  expect(knowledgeNoteUse([fresh],["tool-store-knowledge"],calls)).toEqual({});
  expect(knowledgeNoteUse([old],["tool-store-knowledge"],calls.slice(1))).toEqual({});
});
