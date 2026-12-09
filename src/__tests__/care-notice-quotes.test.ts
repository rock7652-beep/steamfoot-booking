import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ remember: vi.fn(), after: vi.fn() }));
vi.mock("@/server/services/store-ai-line-quotes", () => ({ rememberStoreAiLineQuote: m.remember, LINE_QUOTE_MAX_CHARS: 5000 }));
vi.mock("next/server", () => ({ after: m.after }));
import { noticeMessageTexts, rememberDeliveredNoticeQuotes, rememberDeliveredNoticeQuotesLater } from "@/server/services/care-notice-quotes";

const messages = [{ type: "text" as const, text: "您的方案剩最後 1 堂" },
  { type: "flex" as const, altText: "方案將於 7 天後到期", contents: { type: "bubble" } }];
const input = { storeId: "s1", lineUserId: "U1", messages, result: { success: true, sentMessageIds: ["111", "222"] } };
beforeEach(() => { vi.resetAllMocks(); m.remember.mockResolvedValue(undefined); });

it("keeps each delivered bubble's own text under LINE's id for that bubble, as a store notice", async () => {
  expect(noticeMessageTexts(messages as never)).toEqual(["您的方案剩最後 1 堂", "方案將於 7 天後到期"]);
  expect(await rememberDeliveredNoticeQuotes(input as never)).toBe(2);
  expect(m.remember.mock.calls.map(([q]) => q)).toEqual([
    { storeId: "s1", customer: "U1", messageId: "111", speaker: "notice", text: "您的方案剩最後 1 堂" },
    { storeId: "s1", customer: "U1", messageId: "222", speaker: "notice", text: "方案將於 7 天後到期" },
  ]);
});

it.each([
  ["a failed send", { success: false, sentMessageIds: ["111", "222"] }],
  ["no ids (flex without ids, 409 duplicate)", { success: true }],
  ["an id count that does not match the messages", { success: true, sentMessageIds: ["111"] }],
])("archives nothing after %s", async (_, result) => {
  expect(await rememberDeliveredNoticeQuotes({ ...input, result } as never)).toBe(0);
  expect(m.remember).not.toHaveBeenCalled();
});

it("never throws when the archive fails, so the delivery and its status are untouched", async () => {
  m.remember.mockRejectedValueOnce(new Error("db down")).mockResolvedValueOnce(undefined);
  await expect(rememberDeliveredNoticeQuotes(input as never)).resolves.toBe(1);
});

it("defers the archive after the response inside a transaction, and degrades silently without request scope", async () => {
  await rememberDeliveredNoticeQuotesLater(input as never);
  expect(m.remember).not.toHaveBeenCalled();
  await m.after.mock.calls[0][0]();
  expect(m.remember).toHaveBeenCalledTimes(2);
  m.after.mockImplementation(() => { throw new Error("outside request scope"); });
  await expect(rememberDeliveredNoticeQuotesLater(input as never)).resolves.toBeUndefined();
  await rememberDeliveredNoticeQuotesLater({ ...input, result: { success: false } } as never);
  expect(m.after).toHaveBeenCalledTimes(2);
});

it("keeps a flex card's visible content, not its generic alt text, and never button labels", () => {
  // The trial-care card shape: generic stage label as alt text, the store's message in the body, buttons in the footer.
  const [text] = noticeMessageTexts([{ type: "flex", altText: "第一次回訪邀請", contents: { type: "bubble",
    body: { type: "box", layout: "vertical", contents: [{ type: "text", text: "王小姐您好，上次體驗後感覺如何？本週六還有空位喔", wrap: true }] },
    footer: { type: "box", layout: "vertical", contents: [{ type: "button", action: { type: "postback", label: "不再接收此類訊息", data: "x" } }] } } }] as never);
  expect(text).toBe("王小姐您好，上次體驗後感覺如何？本週六還有空位喔");
  const card = { type: "flex", altText: "方案通知", contents: { type: "bubble",
    header: { type: "box", layout: "vertical", contents: [{ type: "text", text: "剩最後 1 堂" }] },
    body: { type: "box", layout: "vertical", contents: [{ type: "text", text: "unused", contents: [{ type: "span", text: "已保留 " }, { type: "span", text: "12/12 14:00" }] }] },
    footer: { type: "box", layout: "vertical", contents: [{ type: "button", action: { type: "uri", label: "立即預約", uri: "https://example.test" } }] } } };
  expect(noticeMessageTexts([card] as never)).toEqual(["剩最後 1 堂\n已保留\n12/12 14:00"]);
  expect(noticeMessageTexts([{ type: "flex", altText: "只有替代文字", contents: { type: "bubble" } }] as never)).toEqual(["只有替代文字"]);
});

it("does not invent text for image notices or shift the following bubble id", async () => {
  const mixed = [{ type: "image" as const, originalContentUrl: "https://example.invalid/image", previewImageUrl: "https://example.invalid/image" }, messages[0]];
  expect(noticeMessageTexts(mixed)).toEqual(["", "您的方案剩最後 1 堂"]);
  expect(await rememberDeliveredNoticeQuotes({ ...input, messages: mixed })).toBe(1);
  expect(m.remember.mock.calls[0][0]).toMatchObject({ messageId: "222", text: "您的方案剩最後 1 堂" });
});
