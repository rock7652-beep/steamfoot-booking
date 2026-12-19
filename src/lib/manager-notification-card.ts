import type { LineFlexMessage } from "@/lib/line";
import { LINE_CARD_COLORS as colors, LINE_CARD_STYLES } from "@/lib/line-card-theme";

/** Adapt all manager event bodies at the shared delivery boundary; never change event rules. */
export function managerNotificationPresentation(body: string, storeSlug?: string) {
  const lines = body.split("\n").map(line => line.trim()).filter(Boolean);
  const title = lines.shift() || "店務通知";
  const actions: Array<{ type: "button"; style: "primary"; color: string; action: { type: "uri"; label: string; uri: string } }> = [];
  const details: string[] = [];
  for (const line of lines) {
    const match = line.match(/^(.*?)(https:\/\/\S+)$/);
    if (!match) { details.push(line); continue; }
    const url = new URL(match[2]);
    // Legacy VIP links used a global dashboard route. Keep the intended store explicit.
    if (storeSlug && url.pathname.startsWith("/dashboard")) {
      url.pathname = `/s/${encodeURIComponent(storeSlug)}/admin${url.pathname}`;
    }
    const label = match[1].replace(/[：:\s]+$/, "") || "查看顧客";
    actions.push({ type: "button", style: "primary", color: colors.primary,
      action: { type: "uri", label: Array.from(label).slice(0, 20).join(""), uri: url.toString() } });
  }
  return { title, details, actions };
}

/**
 * One body line. A line starting with ■ is a section heading (a longer report reads as sections on a phone), a line
 * starting with ・ is an item of the section above, a line starting with → is that item's next step; any other line is
 * plain text. Presentation only.
 */
function detailLine(text: string, index: number) {
  if (text.startsWith("■ ")) return { type: "text" as const, text: text.slice(2), color: colors.primary, weight: "bold" as const, size: "md" as const,
    wrap: true, ...(index > 0 ? { margin: "xl" as const } : {}) };
  // "→ " is the next step of the item above: kept close to it and indented under it.
  if (text.startsWith("→ ")) return { type: "text" as const, text, color: colors.primary, size: "sm" as const, weight: "bold" as const, wrap: true,
    offsetStart: "4px", margin: "xs" as const };
  // "資料統計：" is the report's footnote (when its numbers were read).
  if (text.startsWith("資料統計：")) return { type: "text" as const, text, color: colors.label, size: "xs" as const, wrap: true, margin: "xl" as const };
  return { type: "text" as const, text, color: colors.text, size: "sm" as const, wrap: true, ...(text.startsWith("・") ? { offsetStart: "4px" } : {}) };
}

/** LINE counts text in UTF-16 code units (an emoji is two): altText over 400 rejects the whole push. */
const ALT_TEXT_MAX = 400;
export function lineTextWithin(text: string, max: number) {
  let out = "";
  for (const ch of text) { if (out.length + ch.length > max) break; out += ch; }
  return out;
}

export type ManagerCardPostback = { label: string } & ({ data: string; displayText?: string } | { uri: string });
export function buildManagerNotificationCard(body: string, storeName: string, storeSlug?: string,
  /** Server-issued postback buttons (e.g. 我來回覆／交還 AI), after the link buttons. */
  postbacks: ManagerCardPostback[] = []): LineFlexMessage {
  const presented = managerNotificationPresentation(body, storeSlug);
  const { title, details } = presented;
  const actions: Record<string, unknown>[] = [...presented.actions, ...postbacks.map((p) => ({ type: "button", style: "secondary", height: "sm",
    action: { label: Array.from(p.label).slice(0, 20).join(""), ...("uri" in p ? { type: "uri", uri: p.uri } :
      { type: "postback", data: p.data, ...(p.displayText ? { displayText: p.displayText } : {}) }) } }))];
  return {
    type: "flex",
    altText: lineTextWithin(`${storeName}｜${title}｜${details.join("・")}`, ALT_TEXT_MAX),
    contents: {
      type: "bubble", styles: LINE_CARD_STYLES,
      header: { type: "box", layout: "vertical", paddingAll: "16px", spacing: "sm",
        backgroundColor: colors.headerBackground, contents: [
          { type: "text", text: title, color: colors.headerText, weight: "bold", size: "lg", wrap: true },
          { type: "text", text: storeName, color: colors.headerSubtext, size: "sm", wrap: true },
        ] },
      body: { type: "box", layout: "vertical", spacing: "md", contents:
        (details.length ? details : ["請查看後台通知內容"]).map((text, index) => detailLine(text, index)) },
      ...(actions.length ? { footer: { type: "box", layout: "vertical", spacing: "sm", contents: actions } } : {}),
    },
  };
}
