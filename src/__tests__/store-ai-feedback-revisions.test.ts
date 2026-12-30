import { expect, it } from "vitest";
import { knowledgeGapItems, knowledgeNoteRevisions } from "@/server/services/store-ai-knowledge-gaps";

const note = (text: string) => ({ id: "note-transport", title: "交通與停車", url: "", text });
const now = new Date("2026-12-30T08:00:00Z");
const prior = knowledgeNoteRevisions([note("門市交通資訊尚未完整")]);
const newNote = note("停車位置：門市核准的最新說明");
const row = (requester: string | null, revisions: unknown = prior) => ({ requester, kind: "knowledge", topic: "停車位置", at: now, noteRevisions: revisions });

it("tracks a verified note revision without treating it as a solved customer problem", () => {
  const rows = [row("LINE:h1"), row("LINE:h2")];
  expect(knowledgeGapItems(rows, now, [])).toEqual([{kind: "knowledge", topic: "停車位置", customers: 2}]);
  expect(knowledgeGapItems(rows, now, [newNote])).toEqual([{kind: "updated", topic: "停車位置", customers: 2, source: "交通與停車"}]);
  expect(JSON.stringify(knowledgeNoteRevisions([newNote]))).not.toContain(newNote.text);
  expect(knowledgeGapItems([rows[0], row("LINE:h2", knowledgeNoteRevisions([newNote]))], now, [newNote]))
    .toEqual([{kind: "found", topic: "停車位置", customers: 2, source: "交通與停車"}]);
});
it("never interprets historic unversioned feedback, anonymous turns or repeated messages as verified learning", () => {
  expect(knowledgeGapItems([row("LINE:h1", null), row("LINE:h2", null)], now, [newNote])[0].kind).toBe("found");
  expect(knowledgeGapItems([row("same"), row("same"), row(null)], now, [newNote])).toEqual([]);
  expect(knowledgeGapItems([row("LINE:h1"), row("MSGR:h2")], now, [newNote])[0]).toMatchObject({includesMessenger: true, customers: 2});
  expect(knowledgeNoteRevisions([{...newNote, id:"store-manual-replies"}])).toEqual({});
});
