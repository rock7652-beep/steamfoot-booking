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

import { countReplyScope } from "../server/services/store-ai-turn-context";
it("bounds count-only replies without widening access to any operation", () => {
  const quote = [{ id: "conversation-context", unavailableQuote: true }];
  expect(countReplyScope("好，我們 2 個人", question.text, [], false)).toBe("interest");
  expect(countReplyScope("我們會去，2 位", question.text, quote, false)).toBe("unresolved");
  expect(countReplyScope("我們會去，兩位", "", [], false)).toBe("unresolved");
  for (const size of ["四位", "好，四位"]) expect(countReplyScope(size, "", [], false)).toBe("normal");
  expect(countReplyScope("兩位", "要預約幾位？", [], false)).toBe("normal");
  expect(countReplyScope("兩位", question.text, [{id:"store-manual-replies"}], false)).toBe("normal");
  expect(countReplyScope("兩位", question.text, [], true)).toBe("normal");
  for (const message of ["改成兩位", "兩位？", "我們兩位，能改明天嗎？", "2 位，請真人回電", "兩位都胸悶"]) {
    expect(countReplyScope(message, question.text, quote, false)).toBe("normal");
  }
});

import { allowActivityRelay } from "../server/services/store-ai-turn-context";
it("keeps an earlier signup from supplying its own evidence", () => {
  const date = "2026-12-27";
  const event = "加盟說明會";
  const open = [{ id: "old", category: "EVENT_SIGNUP", summary: event, preferredDate: date }];
  const evidence = { intent: "specific", event, date };
  const check = (message: string, quote = "", intent = "specific") =>
    allowActivityRelay(open, "EVENT_SIGNUP", "old", { ...evidence, intent }, message, quote, date, event);
  for (const message of ["好的，我要參加", "王小明", "請問這樣是12/27還是1/9？", "好的，參加1/9，謝謝！",
    "1/9 加盟說明會", "12/27 健康講座", "2027/12/27 加盟說明會", "12/270 加盟說明會"]) {
    expect(check(message)).toBe(false);
  }
  expect(check("12/27 加盟說明會還是1/9？", "", "question")).toBe(false);
  expect(check("參加12/27 加盟說明會")).toBe(true);
  expect(check("兩位", "12/27 加盟說明會")).toBe(true);
  expect(allowActivityRelay(open, "EVENT_SIGNUP", null, { ...evidence, event: "商機分享", date: "2027-01-09" },
    "參加1/9商機分享", "", "2027-01-09", "商機分享")).toBe(true);
  expect(allowActivityRelay(open, "OTHER", "old", null, "", "", null, "")).toBe(false);
  expect(allowActivityRelay(open, "OTHER", null, null, "", "", null, "")).toBe(true);
});

it("pins an existing activity when amending only the party size", () => {
  const date = "2027-01-09";
  const item = { id: "a", category: "EVENT_SIGNUP", preferredDate: date, summary: "商機分享", people: 1 };
  const change = (message: string, open = [item]) => allowActivityRelay(open, item.category, "a",
    null, message, "", date, "商機分享，改為 2 位", 2);
  expect(change("我朋友也要去，改成兩位")).toBe(true);
  expect(change("好的，我要參加")).toBe(false);
  expect(change("12位")).toBe(false);
  expect(change("兩位", [item, { ...item, id: "b" }])).toBe(false);
});
