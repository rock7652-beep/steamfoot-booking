import { expect, it } from "vitest";
import { storeTurnContext } from "../server/services/store-ai-turn-context";

const question = { speaker: "assistant", text: "想參加的話告訴我人數，我幫您記錄參加意願給門市。" } as const;
it("only treats a recent assistant question as a possible open field", () => {
  expect(storeTurnContext([question], [], false)).toContain("你剛詢問人數");
  expect(storeTurnContext([question, { ...question, speaker: "user" }], [], false)).not.toContain("你剛詢問人數");
  expect(storeTurnContext([{...question, text: "想安排哪一天？"}], [], false)).toContain("補資料");
  expect(storeTurnContext([{...question, text: "已收到，謝謝。"}], [], false)).not.toContain("有提問");
});
it("prefers explicit context, pending selection and delivered messages over inferred follow-ups", () => {
  expect(storeTurnContext([question], [{id:"conversation-context"}], true)).toContain("引用");
  expect(storeTurnContext([question], [], true)).toContain("時段");
  expect(storeTurnContext([question], [{id:"store-delivered-replies"}], false)).toContain("門市");
  expect(storeTurnContext([], [{id:"store-manual-replies"}], false)).toContain("店長");
  expect(storeTurnContext([], [{id:"store-actions"}], false)).not.toContain("無前文");
  expect(storeTurnContext([], [], false)).toContain("婉拒");
});
