import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getLineAccessTokenForStore } from "@/lib/line-config";
import { digitalButlerTriggerKeywords } from "./digital-butler-runtime";
import { requireDigitalButlerConversationActivation } from "@/lib/digital-butler-entitlement";

/**
 * The store's own LINE guidance (rich menu buttons and Digital Butler keywords), so the AI understands what a
 * tapped button means and can point to the menu, while the menu and auto-replies stay exactly as designed.
 * Read-only: the rich menu is read from the LINE Messaging API (GET only, never changed), cached briefly and
 * skipped on any failure. Keyword auto-replies set in LINE Official Account Manager are not readable by API.
 */
export type LineGuidanceItem = { label: string; sends?: string; opens?: string; source: "rich-menu" | "digital-butler";
  /** A rich-menu button that sends its text as an ordinary message (LINE's "message" action). */ textButton?: true };

const LINE_API = "https://api.line.me/v2/bot";
const CACHE_MS = 10 * 60_000;
const MAX_ITEMS = 20;
const cache = new Map<string, { at: number; items: LineGuidanceItem[] }>();
const clip = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

type RichMenuAction = { type?: string; label?: string; text?: string; uri?: string; displayText?: string };

/** Buttons of the store's default rich menu (per-user linked menus are not read). */
export async function readRichMenuGuidance(token: string, lineFetch: typeof fetch = fetch): Promise<LineGuidanceItem[]> {
  const init = { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(1500) };
  const current = await lineFetch(`${LINE_API}/user/all/richmenu`, init);
  if (!current.ok) return []; // 404: the store has no default rich menu
  const { richMenuId } = (await current.json()) as { richMenuId?: unknown };
  if (typeof richMenuId !== "string" || !/^[\w-]{1,100}$/.test(richMenuId)) return [];
  const menu = await lineFetch(`${LINE_API}/richmenu/${richMenuId}`, init);
  if (!menu.ok) return [];
  const { areas } = (await menu.json()) as { areas?: { action?: RichMenuAction }[] };
  const items: LineGuidanceItem[] = [];
  for (const area of Array.isArray(areas) ? areas : []) {
    const a = area?.action ?? {};
    if (a.type === "message" && clip(a.text, 200)) items.push({ label: clip(a.label, 40) || clip(a.text, 40), sends: clip(a.text, 200), source: "rich-menu", textButton: true });
    else if (a.type === "uri" && /^https:\/\//.test(clip(a.uri, 500))) items.push({ label: clip(a.label, 40) || "連結", opens: clip(a.uri, 500), source: "rich-menu" });
    else if (a.type === "postback" && (clip(a.displayText, 200) || clip(a.label, 40)))
      items.push({ label: clip(a.label, 40) || clip(a.displayText, 40), ...(clip(a.displayText, 200) ? { sends: clip(a.displayText, 200) } : {}), source: "rich-menu" });
  }
  return items.slice(0, MAX_ITEMS);
}

/** Trigger keywords of the store's enabled, published Digital Butler flows. */
export async function readDigitalButlerGuidance(storeId: string, database = prisma): Promise<LineGuidanceItem[]> {
  const flows = await database.storeDigitalButlerFlow.findMany({
    where: { storeId, enabled: true, status: "PUBLISHED", currentPublishedVersionId: { not: null } },
    select: { name: true, publishedVersion: { select: { definition: true } } }, take: 10,
  });
  return flows.flatMap((flow) => digitalButlerTriggerKeywords((flow.publishedVersion?.definition ?? null) as Prisma.JsonValue)
    .filter(Boolean).slice(0, 3).map((keyword) => ({ label: clip(flow.name, 40), sends: clip(keyword, 60), source: "digital-butler" as const })))
    .slice(0, MAX_ITEMS);
}

export async function loadLineGuidance(storeId: string, opts: { database?: typeof prisma; lineFetch?: typeof fetch; now?: number;
  activation?: (storeId: string) => Promise<void> } = {}) {
  const now = opts.now ?? Date.now();
  const hit = cache.get(storeId);
  if (hit && now - hit.at < CACHE_MS) return hit.items;
  // A store without a LINE token configuration still gets its Digital Butler guidance.
  let token: string | null = null;
  try { token = getLineAccessTokenForStore(storeId); } catch { token = null; }
  const [menu, flows] = await Promise.all([
    token ? readRichMenuGuidance(token, opts.lineFetch).catch(() => []) : Promise.resolve([]),
    // Same activation as the Digital Butler runtime (entitlement and store switch): never point to a flow that cannot run (Codex P2).
    (opts.activation ?? requireDigitalButlerConversationActivation)(storeId)
      .then(() => readDigitalButlerGuidance(storeId, opts.database)).catch(() => []),
  ]);
  const items = [...menu, ...flows];
  cache.set(storeId, { at: now, items });
  return items;
}

export function clearLineGuidanceCache() { cache.clear(); }

/**
 * The rich-menu text button whose text this message is, exactly (a tap sends the button's own text; no fuzzy match).
 * Read from the store's current menu (cached 10 minutes, so a changed menu applies by itself); none on any read failure.
 * LINE does not tell whether the store set a keyword auto-reply for it, so a match is a tap, not proof of a reply.
 */
export function tappedTextButton(items: LineGuidanceItem[], message: string) {
  const text = message.trim();
  return text ? items.find((i) => i.textButton && i.sends === text) : undefined;
}

/** Knowledge source for the AI, plus a note when this message is exactly a button's text (a likely tap). */
export function lineGuidanceSources(items: LineGuidanceItem[], message: string) {
  if (!items.length) return [];
  const lines = items.map((i) => `- ${i.source === "rich-menu" ? "圖文選單" : "LINE 自動回覆關鍵字"}「${i.label}」：` +
    (i.sends ? `送出「${i.sends}」` : `開啟 ${i.opens}`));
  const sources = [{ id: "line-guidance", title: "LINE 選單與快速回覆", text: `門市 LINE 原有的引導（維持原設計）：\n${lines.join("\n")}` }];
  const tapped = tappedTextButton(items, message);
  if (tapped) sources.push({ id: "line-tap", title: "這則訊息來自選單", text:
    `顧客這則訊息與圖文選單「${tapped.label}」送出的文字相同，是點了選單；門市的自動回覆可能也已回覆，請接續補充，不重複、不矛盾。這是給你理解用的，不必對顧客說「你點了選單」，直接自然回應。` });
  return sources;
}

/**
 * The question a store guidance flow asked and the customer has not answered with a button. The flow handed this
 * message to the AI; the AI decides whether it answers that question or is a new need.
 */
export function pendingQuestionSources(question?: string, channel: "LINE" | "Messenger" = "LINE") {
  const text = question?.trim().slice(0, 600);
  if (!text) return [];
  return [{ id: channel === "LINE" ? "line-pending-question" : "messenger-pending-question", title: "門市引導流程尚未回答的問題", text:
    `門市 ${channel} 引導流程先前問過顧客：\n${text}\n顧客這則訊息不是選項或格式內的回答，已交給你。若是在回答這個問題就順著處理；若是新的問題或需求就直接回答或處理。不要求顧客重新點選或重新輸入，也不要提到流程。` }];
}
