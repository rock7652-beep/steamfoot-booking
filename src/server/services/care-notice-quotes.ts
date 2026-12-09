import "server-only";
import type { LineMessage, LinePushResult } from "@/lib/line";
import { rememberStoreAiLineQuote } from "./store-ai-line-quotes";

/** What the customer saw in each delivered bubble: its text, or a flex message's alt text. */
export function noticeMessageTexts(messages: LineMessage[]): string[] {
  return messages.map((m) => (m.type === "text" ? m.text : m.type === "flex" ? m.altText : "") ?? "");
}

/**
 * E7: keep the original of an automatic store notice that LINE confirmed delivered to this customer on the store's own
 * official account, so the digital butler can read it when the customer quotes it. The shared encrypted quote archive
 * applies (store and LINE identity scoped, 30-day expiry). Best effort: no ids (409 retry, older response) or any
 * storage error leaves the notice and its delivery status untouched, and nothing is ever re-sent.
 * Call only after the push, outside any transaction on the main client.
 */
export async function rememberDeliveredNoticeQuotes(input: {
  storeId: string; lineUserId: string; messages: LineMessage[]; result: Pick<LinePushResult, "success" | "sentMessageIds">;
}): Promise<number> {
  if (!input.result.success || !input.result.sentMessageIds?.length) return 0;
  const texts = noticeMessageTexts(input.messages);
  // LINE returns one id per message in request order; an unexpected count means the mapping is unknown.
  if (input.result.sentMessageIds.length !== texts.length) return 0;
  let kept = 0;
  for (const [i, messageId] of input.result.sentMessageIds.entries()) {
    const text = texts[i].trim();
    if (!text) continue;
    try {
      await rememberStoreAiLineQuote({ storeId: input.storeId, customer: input.lineUserId, messageId, speaker: "notice", text });
      kept += 1;
    } catch { /* safe degrade: a quote of this notice reads as unavailable */ }
  }
  return kept;
}

/** Inside a store-locked transaction: archive after the response instead (never wait on the main client's pool there). */
export async function rememberDeliveredNoticeQuotesLater(input: Parameters<typeof rememberDeliveredNoticeQuotes>[0]) {
  if (!input.result.success || !input.result.sentMessageIds?.length) return;
  try {
    const { after } = await import("next/server");
    after(() => rememberDeliveredNoticeQuotes(input).catch(() => 0));
  } catch { /* no request scope (scripts): skip, the notice itself is unaffected */ }
}
