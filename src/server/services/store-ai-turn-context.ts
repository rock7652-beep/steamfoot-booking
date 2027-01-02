// Only server-owned roles and source IDs establish provenance. Never derive
// permission, consent or a booking operation from the text of a reply.
export function storeTurnContext(
  recent: readonly { speaker: "user" | "assistant"; text: string }[],
  sources: readonly { id: string }[],
  choosingSlot: boolean,
) {
  const has = (id: string) => sources.some(s => s.id === id);
  if (has("conversation-context")) return "有引用或未回覆事項，依可見原文核對。";
  if (choosingSlot) return "有待選改期時段，仍須確認。";
  if (has("store-manual-replies")) return "有店長原文，按時間理解提議與回覆。";
  if (has("store-delivered-replies")) return "有門市已送出的訊息。";
  const last = recent.at(-1);
  if (!last) return sources.length ? "無最近對話，另有可見來源。" : "無最近對話。";
  return last.speaker === "user" ? "前輪顧客尚未收到 AI 回覆。" : "前輪是 AI 回覆。";
}

// A complete party-size field can narrow tools but never grants an operation.
// Questions, dates, requests to change the party, and mixed intents do not match.
const countOnly = /^(?:好(?:的|啊|喔)?[,、 ]*)?(?:我(?:們)?(?:會去|會到|參加)?[,、 ]*)?(?:共|總共|一共)? *(?:[1-9]\d?|[一二兩三四五六七八九十]{1,3}) *(?:位|個人|人)[。! ]*$/u;
export function countReplyScope(message: string, previousReply: string,
  sources: readonly { id: string; unavailableQuote?: boolean }[], choosingSlot: boolean) {
  if (choosingSlot || message.length > 48 || !countOnly.test(message.normalize("NFKC").trim())) return "normal";
  if (sources.some(s => s.id === "conversation-context" && s.unavailableQuote)) return "unresolved";
  if (sources.some(s => ["store-manual-replies", "store-delivered-replies", "conversation-context"].includes(s.id))) return "normal";
  // A bare size may belong to a booking flow even without chat history.
  if (!previousReply) return /我(?:們)?(?:會去|會到|參加)/u.test(message) ? "unresolved" : "normal";
  if (/(?:參加|出席|報名)意願/u.test(previousReply) && /(?:人數|幾位|幾人|多少人)/u.test(previousReply)) return "interest";
  return "normal";
}

type ActivityNeed = { people?: number | null; id: string; category: string; summary: string; preferredDate: string | null };
export const activityEvidenceSchema = {
  type: "object", additionalProperties: false,
  properties: {
    intent: { type: "string", enum: ["specific", "unclear", "question", "other"] },
    event: { type: ["string", "null"], description: "本輪顧客或明確引用原文中的活動全名。不要從舊需求、先前回答或公告補入。" },
    date: { type: ["string", "null"], description: "本輪明確選定的單一日期 YYYY-MM-DD。日期有疑問時填 null。" },
  },
  required: ["intent", "event", "date"],
} as const;

// Verify model-supplied evidence against this turn, never a generated summary alone.
export function allowActivityRelay(open: readonly ActivityNeed[], category: string, update: string | null,
  evidence: unknown, message: string, quote: string, date: string | null, summary: string, people?: number | null) {
  const target = open.find(r => r.id === update);
  if (category !== "EVENT_SIGNUP" && target?.category !== "EVENT_SIGNUP") {
    // With an open signup, changing the relay category cannot turn a question or unclear reply into a write.
    const intent = (evidence as { intent?: string } | null)?.intent;
    return intent === undefined || intent === "other";
  }
  if (update && (!target || target.category !== category)) return false;
  // Only a single, already quantified signup can receive a count-only amendment.
  // Verify the structured count against a literal quantity and pin the entire prior summary.
  if ((!evidence || (evidence as { intent?: string }).intent === "specific") && target?.people && people && Number.isInteger(people) && people > 0 && people !== target.people &&
      target.preferredDate === date && date && open.filter(r => r.category === category).length === 1 &&
      summary === target.summary + "，改為 " + people + " 位" && !quote) {
    const chinese = ["", "一", "兩", "三", "四", "五", "六", "七", "八", "九", "十"][people];
    const labels = chinese ? [String(people), chinese] : [String(people)];
    if (labels.some(n => ["位", "人"].some(unit => {
      const at = message.indexOf(n + unit);
      return at >= 0 && !"0123456789一二三四五六七八九十百".includes(message[at - 1] ?? " ");
    }))) return true;
  }
  if (!evidence || typeof evidence !== "object") return false;
  const e = evidence as Record<string, unknown>;
  if (e.intent !== "specific" || typeof e.event !== "string" || e.date !== date) return false;
  const name = e.event.trim();
  if (name.length < 3 || !summary.includes(name) || (target && !target.summary.includes(name))) return false;
  if (target?.preferredDate && target.preferredDate !== date) return false;
  return [message, quote].some(source => {
    if (!source.includes(name)) return false;
    if (!date) return true;
    const [year, month, day] = date.split("-");
    if (date.length !== 10 || year.length !== 4 || !Number(month) || !Number(day)) return false;
    const forms = [date, year + "/" + month + "/" + day, year + "年" + Number(month) + "月" + Number(day) + "日"];
    if (!target || target.preferredDate === date) forms.push(Number(month) + "/" + Number(day), Number(month) + "月" + Number(day) + "日");
    return forms.some(form => {
      const pos = source.indexOf(form);
      if (pos < 0) return false;
      const digits = "0123456789/";
      return !digits.includes(source[pos - 1] ?? " ") && !digits.includes(source[pos + form.length] ?? " ");
    });
  });
}

/** The record a reply leaves for the next turn, from the tools that really ran. */
export const trialSlotRecord = (lookups: string[] | undefined): { checkedSlots?: true } =>
  lookups?.includes("get_available_slots") ? { checkedSlots: true } : {};
