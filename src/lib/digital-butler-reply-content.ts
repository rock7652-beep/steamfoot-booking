/** Ordered, authored replies. Exact configured triggers are routing, never language/intent parsing. */
export type FixedReplyItem = { type: "text"; text: string } | { type: "image"; assetId: string };
export const FIXED_REPLY_LIMIT = 5;
export function parseFixedReplyItems(value: unknown): FixedReplyItem[] {
  if (!Array.isArray(value) || !value.length || value.length > FIXED_REPLY_LIMIT) throw Error("回覆需為 1–5 則文字或圖片");
  return value.map((v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) throw Error("回覆格式不正確");
    if (v.type === "text" && typeof v.text === "string" && v.text.trim() && v.text.length <= 5000) return { type: "text", text: v.text };
    if (v.type === "image" && typeof v.assetId === "string" && /^[a-f0-9-]{36}$/.test(v.assetId)) return { type: "image", assetId: v.assetId };
    throw Error("文字需為 1–5000 字；圖片請重新上傳");
  });
}
export function fixedReplyDefinition(keywords: string[], items: FixedReplyItem[]) {
  return { trigger: { keywords }, steps: [
    { stepKey: "reply", type: "TEXT", config: { text: "固定內容回覆", replyItems: items } },
    { stepKey: "complete", type: "COMPLETE_FLOW", config: {} },
  ] };
}
export function readFixedReplyDefinition(value: unknown): { keywords: string[]; items: FixedReplyItem[] } | null {
  try {
    const v = value as ReturnType<typeof fixedReplyDefinition>;
    if (v.steps.length !== 2 || v.steps[0].type !== "TEXT" || v.steps[1].type !== "COMPLETE_FLOW") return null;
    const items = v.steps[0].config.replyItems;
    if (!Array.isArray(v.trigger.keywords) || !v.trigger.keywords.every((k) => typeof k === "string") || !Array.isArray(items)
      || !items.every((i) => i && (i.type === "text" && typeof i.text === "string" || i.type === "image" && typeof i.assetId === "string"))) return null;
    return { keywords: v.trigger.keywords, items };
  } catch { return null; }
}
export function fixedReplyAssetIds(value: unknown): string[] {
  const steps = (value as { steps?: { config?: { replyItems?: unknown } }[] } | null)?.steps;
  if (!Array.isArray(steps)) return [];
  return [...new Set(steps.flatMap((s) => s.config?.replyItems ? parseFixedReplyItems(s.config.replyItems).flatMap((i) => i.type === "image" ? [i.assetId] : []) : []))];
}
