import "server-only";
import type { LineMessage, LinePushResult } from "@/lib/line";
import { LINE_QUOTE_MAX_CHARS, rememberStoreAiLineQuote } from "./store-ai-line-quotes";

/** The text components a customer sees in a flex bubble, in order (button labels and actions excluded). */
function flexVisibleText(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) { for (const child of node) flexVisibleText(child, out); return out; }
  if (!node || typeof node !== "object") return out;
  const value = node as Record<string, unknown>;
  if ((value.type === "text" || value.type === "span") && typeof value.text === "string" && value.text.trim()) {
    if (!Array.isArray(value.contents) || !value.contents.length) out.push(value.text.trim());
  }
  for (const key of ["header", "hero", "body", "footer", "contents"]) if (key in value) flexVisibleText(value[key], out);
  return out;
}

/** What the customer saw in each delivered bubble: its text, or a flex message's visible text (alt text only as fallback). */
export function noticeMessageTexts(messages: LineMessage[]): string[] {
  return messages.map((m) => {
    if (m.type === "text") return m.text ?? "";
    if (m.type !== "flex") return "";
    const visible = flexVisibleText((m as { contents?: unknown }).contents);
    return visible.length ? visible.join("\n") : m.altText ?? "";
  });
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
    const text = texts[i].trim().slice(0, LINE_QUOTE_MAX_CHARS);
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
