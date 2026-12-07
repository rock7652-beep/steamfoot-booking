import "server-only";
import { prisma } from "@/lib/db";
import { dayRange, formatTWDateTime, toLocalDateStr } from "@/lib/date-utils";
import { requestNeedStatedAt } from "./store-customer-request-evidence";
import { musicNativeWorkflowEnabled } from "./music-native-workflow";
import { namesInText, RESCHEDULE_MOVE_LABEL, SERVICE_CATALOG_LABEL } from "./store-ai-dialogue";

/**
 * M3 Closed-loop Intelligence: what the store has already done for an open customer request, read from each module's
 * own authoritative records (bookings, purchases, refunds), never from what the customer said. Deterministic and
 * read-only; it never closes a request or tells the customer anything. Shared by every module.
 *
 * Four states:
 * - DONE: a record of this member, made after the need was stated and still in effect, fulfils it.
 * - PARTIAL: some of it is done (fewer people, another time, a different amount, the new slot booked while the old
 *   one is still there or cannot be checked).
 * - NONE: the system understands the need but there is no such record yet.
 * - UNKNOWN: the system cannot verify this kind of need, or it lacks what it needs (a date, a member).
 */
export type RequestProgressState = "DONE" | "PARTIAL" | "NONE" | "UNKNOWN";
/** `evidence`: only what was executed (its targets back a reply's claim; a booking's always names its head count);
 * the rest of `text` explains what is not. */
export type RequestProgress = { state: RequestProgressState; text: string | null; intent?: RequestIntent;
  /** One entry per executed record (a booking per slot, with its own head count). */ evidence?: string | string[];
  /** The operation the evidence shows when it is not the request's own (a reschedule half done is a new booking). */ evidenceIntent?: RequestIntent;
  /** A request of several operations (「退款並購買課卡」): each one's own progress. */ parts?: RequestProgress[];
  /** Every class or service the store offers that the check saw: a reply naming one the evidence does not is not backed. */
  services?: string[];
  /** A completed reschedule's original and new slot together, one entry per new slot: backs only 「改期」. */ moves?: string[] };
export type RequestIntent = "BOOK" | "RESCHEDULE" | "CANCEL" | "PURCHASE" | "REFUND";
export type RequestProgressModule = "steamfoot" | "course" | "beauty";

/** One of the member's own records, already in Taiwan time. `changedAt`: the last change known (null: not recorded).
 * `active`: still in effect; `cancelled`: cancelled itself (a no-show is neither, and never backs a cancellation). */
export type MemberRecord =
  | { kind: "BOOKING"; date: string; time: string; people: number; active: boolean; cancelled: boolean; createdAt: Date; changedAt: Date | null;
      /** The class or service booked (course, beauty); steamfoot has one service. */ service?: string | null;
      /** When the booking itself was moved to this date (its reschedule record); not any later edit. */ movedAt?: Date | null }
  /** A class or service the store offers on the dates asked (course sessions, beauty services): tells whether the
   * request names one. */
  | { kind: "SERVICE"; name: string }
  /** `unit`: the purchase a payment belongs to (instalments of one purchase share it); absent, the record is its own. */
  | { kind: "PURCHASE"; name: string; amount: number; at: Date; unit?: string }
  /** `name`: what was refunded (the purchase, card or service), when the store records it. */
  | { kind: "REFUND"; amount: number; at: Date; name?: string | null };

export type ProgressRequest = { category?: string | null; summary: string; preferredDate?: string | null; people?: number | null; createdAt: Date; history?: unknown };

const norm = (text: string) => text.normalize("NFKC");
// Order matters: a cancellation or reschedule also mentions the booking; a purchase may mention a date.
const INTENTS: Array<[RequestIntent, RegExp]> = [
  ["REFUND", /退費|退款|退錢/],
  ["CANCEL", /取消\s*(預約|課程|這次|明天|今天|當天|那天|那堂|原|\d)|(預約|課程|課).{0,6}取消|不能去|無法前往|請假/],
  ["RESCHEDULE", /改期|改到|改成|改約|換到|換成|挪到|更改.{0,4}(時間|日期|時段)|調整.{0,4}(時間|日期|時段)/],
  ["PURCHASE", /購買|購入|加購|續購|續約|續卡|開卡|買.{0,6}(堂|次|方案|課卡|卡)|轉帳|匯款|付款|入帳|繳費|已付/],
  ["BOOK", /預約|訂位|約診|幫我約|想約|安排|報名.{0,6}(課|堂)|登記.{0,4}(時段|時間)/],
];
/** Needs that are not a booking even when they name a date: an event or promotion is not a visit (wrong evidence). */
const NOT_A_BOOKING = new Set(["EVENT_SIGNUP", "PROMOTION", "REFUND_OR_COMPLAINT"]);

export function requestIntent(request: Pick<ProgressRequest, "category" | "summary">): RequestIntent | null {
  return requestIntents(request)[0] ?? null;
}
/**
 * Every operation the request asks for, in INTENTS order (Codex P2: 「申請退款，並購買臉部10次課卡」 is two). A
 * reschedule or cancellation also mentions the booking, which is not another operation.
 */
export function requestIntents(request: Pick<ProgressRequest, "category" | "summary">): RequestIntent[] {
  const text = norm(request.summary);
  // 延期 of a plan (課卡延期) is handled by the store-action evidence; a booking is not a plan.
  if (/延期|延長|展延/.test(text) && !/預約|時段/.test(text)) return [];
  const notBooking = NOT_A_BOOKING.has(request.category ?? "");
  // A refund or complaint mentions its booking (「預約被取消了，請退款」), but one that explicitly asks to cancel or move a
  // booking too (「請取消12/10的預約，並退款」, Codex P2) asks for that operation as well.
  // A new booking asked in its own clause with its own date (「請退款 NT$3,000，並預約12/10 15:00」, Codex P2) is one too;
  // 「12/10的預約」 only names an existing one.
  const asked = (intent: RequestIntent) => request.category === "REFUND_OR_COMPLAINT"
    && (intent === "BOOK" ? text.split(CLAUSE).some((c) => EXPLICIT_BOOK.test(c) && !/的預約|取消|改/.test(c) && /\d{1,2}\s*[/月]\s*\d{1,2}|\d{4}-\d{1,2}-\d{1,2}/.test(c))
      : (intent === "CANCEL" ? EXPLICIT_CANCEL : intent === "RESCHEDULE" ? EXPLICIT_RESCHEDULE : null)?.test(text));
  const found = INTENTS.filter(([intent, pattern]) => pattern.test(text)
    && !(notBooking && (intent === "BOOK" || intent === "RESCHEDULE" || intent === "CANCEL") && !asked(intent))).map(([intent]) => intent);
  // A booking asked in its own clause with its own date (「取消12/10的預約，另外預約12/12 15:00」, Codex P2) is another
  // operation; a cancellation that merely mentions its booking is not. So is one beside a reschedule (「請把12/10的預約
  // 改到12/12 16:00，另外預約12/14 16:00」, Codex P2), which must ask for it explicitly: 「12/10的預約，改到…」 names the
  // booking being moved.
  const pattern = (intent: RequestIntent) => INTENTS.find(([i]) => i === intent)![1];
  const ownBooking = (explicit: boolean) => text.split(CLAUSE).some((c) => pattern("BOOK").test(c) && !pattern("CANCEL").test(c)
    && !pattern("RESCHEDULE").test(c) && (!explicit || (EXPLICIT_BOOK.test(c) && !/的預約/.test(c)))
    && /\d{1,2}\s*[/月]\s*\d{1,2}|\d{4}-\d{1,2}-\d{1,2}/.test(c));
  const dropBook = found.includes("RESCHEDULE") ? !ownBooking(true) : found.includes("CANCEL") && !ownBooking(false);
  // A cancellation beside a reschedule is another operation when asked explicitly in its own clause with its own date
  // (「…改到12/12 16:00，另外請取消12/14的預約」, Codex P2); 「取消原本的」 is the move's own origin.
  const ownCancel = text.split(CLAUSE).some((c) => EXPLICIT_CANCEL.test(c) && !pattern("RESCHEDULE").test(c) && !/原/.test(c)
    && /\d{1,2}\s*[/月]\s*\d{1,2}|\d{4}-\d{1,2}-\d{1,2}/.test(c));
  // A refund describing the purchase it refunds (「退款已購買的瑜伽10堂課卡」, Codex P2) asks for no purchase: only a
  // purchase asked as such (「並購買…」) is another operation.
  const pastPurchase = found.includes("REFUND") && [...text.matchAll(new RegExp(pattern("PURCHASE").source, "g"))]
    .every((m) => /(?:已|之前|先前|當初|上次|原本|原先|曾)\s*$/.test(text.slice(0, m.index)) || /^\s*的/.test(text.slice((m.index ?? 0) + m[0].length)));
  return found.filter((i) => !(i === "BOOK" && dropBook) && !(i === "CANCEL" && found.includes("RESCHEDULE") && !ownCancel)
    && !(i === "PURCHASE" && pastPurchase));
}
const EXPLICIT_BOOK = /^\s*(?:預約|訂位)|(?:請|要|想|幫我|麻煩|需要|希望|再)\s*(?:幫忙)?\s*(?:預約|訂位|約)/;
const EXPLICIT_CANCEL = /(?:請|要|想|幫我|麻煩|需要|希望)\s*(?:幫忙)?\s*取消/;
const EXPLICIT_RESCHEDULE = /(?:請|要|想|幫我|麻煩|需要|希望)\s*(?:幫忙)?\s*(?:改期|改到|改成|改約|換到|換成|挪到|更改|調整)/;
/** Where one operation's words end and another's begin (「，並」「另外」…). */
const CLAUSE = /[，,；;。]|並且|並|另外|還有|以及|同時/;

/**
 * Each operation's own clauses of a compound request (「請退款 NT$1,500，並購買臉部10次課卡 NT$6,200」): a clause
 * belongs to the operation it names, and a clause naming none to the one before it.
 */
function operationSummaries(summary: string, intents: RequestIntent[]): Map<RequestIntent, string> {
  const out = new Map<RequestIntent, string>();
  let owner: RequestIntent | null = null, lead = "";
  for (const clause of norm(summary).split(CLAUSE)) {
    const named = INTENTS.find(([intent, pattern]) => intents.includes(intent) && pattern.test(clause));
    owner = named ? named[0] : owner;
    // Clauses before any operation is named (「12/10 15:00，請幫我預約」) belong to the first one.
    if (!owner) { lead = `${lead}${lead ? "，" : ""}${clause}`; continue; }
    const before = out.get(owner) ?? lead;
    out.set(owner, before ? `${before}，${clause}` : clause);
    lead = "";
  }
  return out;
}

/** A time the request names (15:00, 15點, 下午3點); null when none or ambiguous. */
export function requestTime(summary: string): string | null {
  const times = requestTimes(summary);
  return times.size === 1 ? [...times][0] : null;
}
function requestTimes(summary: string) {
  const text = norm(summary);
  const times = new Set<string>();
  const PERIOD = "(上午|早上|中午|下午|晚上|傍晚)?\\s*";
  const add = (period: string | undefined, hour: number, minute: number, bare: boolean) => {
    let h = hour;
    if ((period === "下午" || period === "晚上" || period === "傍晚") && h < 12) h += 12;
    if (!period && bare && h >= 1 && h <= 7) h += 12; // 「3點」 at a store means the afternoon
    if (h < 24 && minute < 60) times.add(`${String(h).padStart(2, "0")}:${String(minute).padStart(2, "0")}`);
  };
  // The whole expression, with its period and minutes (Codex P2): 「下午3:30」 is 15:30, 「下午3點30分」 too.
  for (const m of text.matchAll(new RegExp(`${PERIOD}(?<![\\d/])(\\d{1,2})[:：](\\d{2})(?!\\d)`, "g"))) add(m[1], +m[2], +m[3], false);
  for (const m of text.matchAll(new RegExp(`${PERIOD}(\\d{1,2})\\s*點(?:(半)|(\\d{1,2})(?![\\d/])\\s*分?)?`, "g"))) add(m[1], +m[2], m[3] ? 30 : m[4] ? +m[4] : 0, true);
  return times;
}
const MOVE_TO = /改到|改成|改約|換到|換成|挪到|調到|移到/;
/**
 * The time the need is about: the only time it names, or for a reschedule the one named after 「改到」 (the
 * destination). `undefined`: several times and none identifiable (Codex P2): the time is never dropped then.
 */
function targetTime(intent: RequestIntent, summary: string): string | null | undefined {
  const times = requestTimes(summary);
  if (times.size <= 1) return times.size ? [...times][0] : null;
  if (intent !== "RESCHEDULE") return undefined;
  const text = norm(summary), at = text.search(MOVE_TO);
  if (at < 0) return undefined;
  const to = requestTimes(text.slice(at));
  return to.size === 1 ? [...to][0] : undefined;
}

/** The amount the request names (NT$5,591 / 5591 元); null when none or several. */
export function requestAmount(summary: string): number | null {
  const amounts = requestAmounts(summary);
  return amounts.length === 1 ? amounts[0] : null;
}

/** Every distinct amount the request names (several: not one target, never an open match, Codex P2). */
export function requestAmounts(summary: string): number[] {
  return [...new Set(amountMentions(summary))];
}
function amountMentions(summary: string) {
  return [...norm(summary).matchAll(/(?:NT\$|NTD|\$)\s*([\d,]+)|([\d,]+)\s*(?:元|塊)/gi)]
    .map((m) => Number((m[1] ?? m[2]).replace(/,/g, ""))).filter((n) => Number.isFinite(n) && n > 0);
}
/**
 * The refunds a request asks for, one entry each (Codex P2): 「第一筆 NT$1,500，第二筆 NT$1,500」 is two of NT$1,500, and
 * 「兩筆各 NT$1,500」 too. A repeated mention of one amount counts as asked again (never fewer than named).
 */
function refundAmounts(summary: string): number[] {
  const mentions = amountMentions(summary);
  const count = refundCount(summary);
  if (new Set(mentions).size === 1) return count > mentions.length ? Array(count).fill(mentions[0]) : mentions;
  // Different amounts, each with its own count (「兩筆各 NT$1,500，以及一筆 NT$3,000」, Codex P2): each amount as many times
  // as its clause asks; a count said just before its amount (「兩筆，各 NT$1,500」) is that amount's.
  const out: number[] = [];
  let pending: number | null = null;
  const COUNT = /(?<!第|共|合計|總計)(\d+|[一兩二三四五六七八九十])\s*筆/;
  const clauses = norm(summary).split(/[，；;。]|,(?!\d{3})|以及|還有|另外|和|跟|及|與|、/);
  const lastPriced = clauses.map((c) => amountMentions(c).length > 0).lastIndexOf(true);
  // One count after the last amount, as many as the amounts (「NT$1,500 和 NT$3,000 兩筆費用」), totals them; otherwise a
  // count after its amount is that amount's (「NT$1,500 兩筆，以及 NT$3,000 一筆」, Codex P2).
  const counts = [...norm(summary).matchAll(new RegExp(COUNT.source, "g"))];
  for (const [i, clause] of clauses.entries()) {
    const own = amountMentions(clause), n = clause.match(COUNT);
    const num = n ? COUNT_WORD[n[1]] ?? Number(n[1]) : null;
    const before = !!n && (n.index ?? 0) < clause.search(/NT\$|NTD|\$|\d[\d,]*\s*(?:元|塊)/i);
    const total = !before && i === lastPriced && counts.length === 1 && num === mentions.length;
    const k: number | null = n ? (total ? null : num) : pending;
    if (!own.length) { pending = n ? k : pending; continue; }
    pending = null;
    if (own.length === 1 && k && k > 1) out.push(...Array(k).fill(own[0]));
    else out.push(...own);
  }
  return out.length >= mentions.length ? out : mentions;
}

function refundCount(summary: string) {
  // Any stated count (Codex P2: 「六筆」 is six); an ordinal (「第二筆」) names one refund, not a count. A total (「共三筆」)
  // is the count; otherwise counts asked separately add up (「一筆晨間瑜伽，另外一筆晨間瑜伽」 is two, Codex P2).
  const text = norm(summary), num = (m: RegExpMatchArray) => COUNT_WORD[m[1]] ?? Number(m[1]);
  const total = text.match(/(?:共|合計|總計)\s*(\d+|[一兩二三四五六七八九十])\s*筆/);
  if (total) return num(total);
  return [...text.matchAll(/(?<!第|各)(\d+|[一兩二三四五六七八九十])\s*筆/g)].reduce((n, m) => n + num(m), 0);
}

const offeredServices = (records: MemberRecord[]) =>
  [...new Set(records.flatMap((r) => r.kind === "SERVICE" ? [r.name] : r.kind === "BOOKING" && r.service ? [r.service] : []))];
/** Each date mention in the request with where it starts, as YYYY-MM-DD (the same reading as requestDates). */
function dateMentions(summary: string, createdAt: Date): { date: string; at: number }[] {
  const text = norm(summary), out: { date: string; at: number }[] = [];
  for (const m of text.matchAll(/\d{4}-\d{1,2}-\d{1,2}/g)) {
    const [d] = requestDates(m[0], createdAt);
    if (d) out.push({ date: d, at: m.index ?? 0 });
  }
  const rest = text.replace(/\d{4}-\d{1,2}-\d{1,2}/g, (m) => " ".repeat(m.length));
  for (const m of rest.matchAll(/(?<![\d/])(\d{1,2})\s*[/月]\s*(\d{1,2})\s*[日號]?(?![\d/])/g)) {
    const [d] = requestDates(m[0], createdAt);
    if (d) out.push({ date: d, at: m.index ?? 0 });
  }
  return out.sort((a, b) => a.at - b.at);
}
/**
 * The part of the request about one of several dates (Codex P2): what precedes the first date, then from this date's
 * mention to the next date's. A time only stated once for all (「…，都是15:00」) is kept. null: the date is not named
 * once.
 */
function dateScoped(summary: string, date: string, createdAt: Date): string | null {
  const mentions = dateMentions(summary, createdAt), mine = mentions.filter((m) => m.date === date);
  if (mentions.length < 2 || mine.length !== 1) return null;
  const text = norm(summary), i = mentions.indexOf(mine[0]);
  const own = `${text.slice(0, mentions[0].at)}${text.slice(mine[0].at, mentions[i + 1]?.at ?? text.length)}`;
  const shared = requestTime(summary);
  return requestTimes(own).size || !shared ? own : `${own} ${shared}`;
}

/** Dates the request names other than its preferred date (the original booking of a reschedule), as YYYY-MM-DD. */
export function requestOtherDates(summary: string, preferredDate: string | null | undefined, createdAt: Date): string[] {
  // The preferred date by its month and day: the request's own year for it may differ from the one inferred here.
  return requestDates(summary, createdAt).filter((d) => !preferredDate || d.slice(5) !== preferredDate.slice(5));
}
/**
 * Every date the request names, as YYYY-MM-DD. A date without a year is the next one from when the request was made
 * (a little earlier still counts), each on its own (Codex P2): in December, 「12/31 改到 1/2」 is this 12/31 and next
 * year's 1/2, never the destination's year for both.
 */
function requestDates(summary: string, createdAt: Date): string[] {
  const today = toLocalDateStr(createdAt), floor = toLocalDateStr(new Date(createdAt.getTime() - 60 * 24 * 3_600_000));
  const out = new Set<string>();
  const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const add = (y: number | null, m: number, d: number) => {
    if (m < 1 || m > 12 || d < 1 || d > 31) return;
    const year = Number(today.slice(0, 4));
    out.add(y !== null ? iso(y, m, d) : iso(iso(year, m, d) < floor ? year + 1 : year, m, d));
  };
  const text = norm(summary);
  for (const m of text.matchAll(/(\d{4})-(\d{1,2})-(\d{1,2})/g)) add(+m[1], +m[2], +m[3]);
  for (const m of text.replace(/\d{4}-\d{1,2}-\d{1,2}/g, " ").matchAll(/(?<![\d/])(\d{1,2})\s*[/月]\s*(\d{1,2})\s*[日號]?(?![\d/])/g)) add(null, +m[1], +m[2]);
  return [...out];
}

/**
 * The original time of a move within the same day (「把12/10 14:00改到16:00」, Codex P2): the request names only the
 * destination date, before 「改到」, with one other time there. null when the original slot is not identifiable.
 */
function sameDayOrigin(summary: string, date: string, createdAt: Date, target: string | null): string | null {
  if (!target) return null;
  const text = norm(summary), at = text.search(MOVE_TO);
  if (at < 0) return null;
  const head = text.slice(0, at);
  if (!requestDates(head, createdAt).includes(date)) return null;
  const from = requestTimes(head);
  return from.size === 1 && !from.has(target) ? [...from][0] : null;
}

const compact = (text: string) => norm(text).replace(/\s+/g, "");
const PRODUCT = /\d+(?:堂|次|回|期|個月|週)|方案|課卡|套票|療程|體驗|卡/;
const PAYMENT_CARD = /信用卡|金融卡|簽帳卡|提款卡|debit卡|悠遊卡|一卡通|現金卡|刷卡/gi;
/** Whether the request names what is bought (amounts aside): 「10堂」「團課 12 堂」「臉部療程」. */
function namesProduct(summary: string) {
  // A payment card is how it is paid, not what is bought (「退款到原信用卡」「信用卡付款」, Codex P2).
  return PRODUCT.test(compact(summary).replace(/(?:NT\$|NTD|\$)[\d,]+|[\d,]+(?:元|塊)/gi, "").replace(PAYMENT_CARD, ""));
}
/** The sale is the named product: its name is in the request, or it carries the count the request names (「10堂」). */
function sameProduct(summary: string, name: string) {
  const asked = compact(summary), sold = compact(name);
  if (!sold) return false;
  // Only where the request names it on its own (Codex P2): 「空中瑜伽10堂課卡」 is not 「瑜伽10堂課卡」.
  // A qualifier after it is the product's too (Codex P2): 「瑜伽10堂早鳥方案」 is not a 「瑜伽10堂」 sale.
  // Never inside a larger count either (Codex P2): 「12堂課卡」 is not 「2堂課卡」.
  for (let at = asked.indexOf(sold); at >= 0; at = asked.indexOf(sold, at + 1)) {
    if (nameStart(asked, at) && !(/^\d/.test(sold) && /\d$/.test(asked.slice(0, at))) && !qualifierAfter(asked, at + sold.length, sold)) return true;
  }
  // 「買10堂」 is any 10堂 sale; 「臉部10次」 needs 臉部 too (「身體10次」 is another product).
  const counts = [...asked.matchAll(/\d+(?:堂|次|回|期|個月|週)/g)];
  return counts.length > 0 && counts.every((m) => {
    const end = m.index ?? 0;
    const qualifier = asked.slice(Math.max(0, end - 4), end).replace(/^.*(?:購買|買|購|續|加|要|想|的|退款|退費|退|，|,|、|NT\$[\d,]*|元)/, "");
    // The whole count (Codex P2): 「2堂」 is not the 「12堂」 in 「瑜伽12堂課卡」.
    if (!new RegExp(`(?<!\\d)${m[0]}`).test(sold)) return false;
    // A qualifier after the count is the product's too (「10堂早鳥方案」 is not 「10堂一般方案」, Codex P2): what it names
    // beyond generic product words must be in the sale's name.
    if (qualifierAfter(asked, end + m[0].length, sold)) return false;
    if (!qualifier) return true;
    // The qualifier's part the sale names, extended back as far as the sale's name goes, must start a name.
    const own = [...Array(qualifier.length - 1).keys()].map((i) => qualifier.length - i).find((n) => sold.includes(qualifier.slice(-n)));
    if (!own) return false;
    let from = end - own;
    while (from > 0 && sold.includes(asked.slice(from - 1, end))) from--;
    return nameStart(asked, from);
  });
}
/** What the request names right after a product beyond generic words, when the sale's name lacks it (「早鳥」). */
function qualifierAfter(asked: string, at: number, sold: string) {
  const after = (asked.slice(at).match(/^\p{Script=Han}+/u)?.[0] ?? "")
    .replace(/[和跟及與還以、一兩二三四五六七八九十各共每].*$/u, "")
    .replace(/(?:謝謝|感謝|麻煩|嗎|喔|哦|唷|呢|吧|啊|呀|囉|了)+$/u, "")
    .replace(/課卡|課程|堂課|套票|票券|方案|會員|費用|金額|款項|付款|繳費|購買|退款|課|卡|費|款|的/g, "");
  return !!after && !sold.includes(after);
}
/** A name starts here: nothing before it, or what precedes is not part of another name (a verb, pronoun, count or punctuation). */
function nameStart(text: string, at: number) {
  return at === 0 || /[^\p{Script=Han}A-Za-z]|[買購續加退請要想的和跟及與我幫您你再還另一兩二三四五六七八九十張份個組套筆款費辦是為把將]/u.test(text[at - 1]);
}
const PART_SPLIT = /還有|以及|和|跟|及|與|、|，|,(?!\d{3})|；|;|\//;
/**
 * The things a request names one by one, each with how it is matched, its own price and quantity; null for one target.
 * Products by their product words (「臉部10次課卡和身體10次課卡」), else store items named without one, the longest names
 * only (「空中瑜伽」 is not also 「瑜伽」). A 「各」 amount is each one's price.
 */
function itemTargets(summary: string, items: string[], amounts: number[], refund = false) {
  // A refund's own count is in 筆 (「兩筆臉部10次課卡和一筆身體10次課卡」, Codex P2).
  // A quantity said once for every item (「臉部護理和肩頸按摩，各兩筆」, Codex P2) is each one's unless it states its own.
  const unit = refund ? "筆" : "張|份|組|套|個(?!月|小時|鐘頭|禮拜|星期)|盒|瓶|件";
  const stated = (text: string, shared = false) => { const n = norm(text).match(new RegExp(`${shared ? "各\\s*" : ""}(\\d+|[一兩二三四五六七八九十])\\s*(?:${unit})`));
    return n ? COUNT_WORD[n[1]] ?? Number(n[1]) : null; };
  const sharedQty = stated(summary, true);
  const quantity = (text: string) => stated(text) ?? sharedQty ?? 1;
  const each = /各/.test(summary) && amounts.length === 1 ? amounts[0] : null;
  const priced = (clause: string) => { const own = requestAmounts(clause); return own.length === 1 ? own[0] : each; };
  const parts = productParts(summary);
  const products = parts.map((part) => ({ match: (name: string) => sameProduct(part, name), price: priced(part), qty: quantity(part) }));
  // Store items named beside the products, in clauses of their own (「10堂課卡和肩頸按摩」, Codex P2), are targets too.
  const clauses = compact(summary).split(PART_SPLIT).filter((c) => !parts.length || !namesProduct(c));
  // Names the request names on their own (「瑜伽和空中瑜伽」 is both; 「空中瑜伽」 alone is one).
  const own = new Set(namesInText(clauses.join("|"), items.map(compact)));
  const longest = items.filter((a) => own.has(compact(a)));
  // One item asked again in another clause with its own count is several targets too (「一份晨間瑜伽，另外一份晨間瑜伽」,
  // Codex P2).
  const targets = longest.flatMap((item) => {
    const match = (name: string) => compact(name) === compact(item);
    // The clause naming it on its own (Codex P2): 「一份空中瑜伽」 is not where 瑜伽's quantity or price is said.
    const owns = clauses.filter((c) => namesInText(c, longest.map(compact)).includes(compact(item))), own = owns[0] ?? "";
    // Each clause asking it again with its own count is another target with its own price (「一筆晨間瑜伽 NT$3,000，另外
    // 一筆晨間瑜伽 NT$4,000」, Codex P2); a later mention without a count is not another one.
    // Its own price marks another one too (「晨間瑜伽 NT$3,000，另外晨間瑜伽 NT$4,000」, Codex P2).
    const counted = owns.filter((c) => stated(c) !== null || requestAmounts(c).length === 1);
    if (counted.length > 1) return counted.map((c) => ({ match, price: priced(c), qty: stated(c) ?? 1 }));
    return [{ match, price: priced(own), qty: quantity(own) }];
  });
  const all = [...products, ...targets];
  return all.length > 1 ? all : null;
}
/** The request with abbreviated store items written out in its parts that name no product; product parts as they are. */
function expandOutsideProducts(summary: string, offered: string[]) {
  return norm(summary).split(new RegExp(`(${PART_SPLIT.source})`)).map((part, i) =>
    i % 2 || namesProduct(part) ? part : expandAbbreviations(part, offered) ?? part).join("");
}
/** The products a request names one by one (「臉部10次課卡和身體10次課卡」 → two); each part names a product. */
function productParts(summary: string) {
  return compact(summary).split(PART_SPLIT).filter((part) => namesProduct(part));
}
// Words many classes or services share: they never identify one.
const GENERIC = new Set(["課程", "體驗", "預約", "服務", "課堂", "時段", "一堂", "療程", "團課", "個人", "私人"]);
/**
 * The classes or services the request names (Codex P2), among those offered: the whole name, or a two-character part
 * of it that is not generic (「瑜伽」 names 「晨間瑜伽」). Empty: none named, any is the one asked. A whole name wins over
 * parts (「晨間瑜伽」 is not 「高階瑜伽」); null when a part is shared by several services and so names none (Codex P2).
 */
function namedServices(summary: string, offered: string[]): Set<string> | null {
  const named = abbreviations(summary, offered);
  return named && new Set([...named.exact, ...named.parts.values()]);
}
/** The exact names a request names and each unambiguous part (「瑜伽」→「晨間瑜伽」) it abbreviates; null when a part is shared. */
function abbreviations(summary: string, offered: string[]) {
  const asked = compact(summary);
  const whole = offered.filter((name) => { const n = compact(name); return !!n && asked.includes(n); });
  // The longest whole names: 「瑜伽」 inside 「晨間瑜伽」 is that one's.
  // The names named on their own (Codex P2): 「瑜伽」 inside 「空中瑜伽」 is that one's, but 「瑜伽和空中瑜伽」 names both.
  const own = whole.length ? new Set(namesInText(asked, whole.map(compact))) : new Set<string>();
  const exact = whole.filter((a) => own.has(compact(a)));
  // A name the request abbreviates beside an exact one (「瑜伽和肩頸按摩」, Codex P2): parts are read in the text the exact
  // names leave; a part of an exact name refers to it and adds nothing.
  let rest = asked;
  for (const n of [...own].sort((x, y) => y.length - x.length)) rest = rest.split(n).join("|");
  const byPart = new Map<string, Set<string>>();
  for (const name of offered) {
    const n = compact(name);
    for (let i = 0; i + 2 <= n.length; i++) {
      const part = n.slice(i, i + 2);
      if (!/\d/.test(part) && !GENERIC.has(part) && rest.includes(part)) byPart.set(part, (byPart.get(part) ?? new Set()).add(name));
    }
  }
  // A standalone part only that exact name has is another mention of it (「一筆晨間瑜伽…，另外一筆瑜伽…」, Codex P2) and is
  // written out; one other names share too is left to the exact one.
  const parts = [...byPart].filter(([, names]) => names.size === 1 || !exact.some((e) => names.has(e)));
  if (parts.some(([, names]) => names.size > 1)) return null;
  return { exact, own: [...own], parts: new Map(parts.map(([part, names]) => [part, [...names][0]])) };
}
/** The request with each abbreviation written out (「退款瑜伽和肩頸按摩」→「退款晨間瑜伽和肩頸按摩」); null when ambiguous. */
function expandAbbreviations(summary: string, offered: string[]): string | null {
  const named = abbreviations(summary, offered);
  if (!named) return null;
  if (!named.parts.size) return summary;
  const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const exact = named.own.sort((x, y) => y.length - x.length), parts = [...named.parts.keys()].sort((x, y) => y.length - x.length);
  // Exact names stay as written; a part is written out once per clause, never inside a name already whole. A clause
  // naming it again is another mention (「一筆瑜伽 NT$3,000，另外一筆瑜伽 NT$4,000」, Codex P2) and is written out too.
  const re = new RegExp(`(${[...exact, ...parts].map(esc).join("|")})`, "g");
  const text = compact(summary), last = new Map<string, number>();
  return text.replace(re, (m, _g, at: number) => {
    if (exact.includes(m)) return m;
    const name = named.parts.get(m)!, prev = last.get(name);
    last.set(name, at + m.length);
    return prev !== undefined && !PART_SPLIT.test(text.slice(prev, at)) ? "" : name;
  });
}
const COUNT_WORD: Record<string, number> = { 一: 1, 兩: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
/** How many of a product the text asks for (「2張」「兩份」); 1 when not stated. 「10次」「10堂」「12個月」 are the product, not a quantity. */
const PER_UNIT = /(?:各|每\s*(?:張|份|組|套|個|盒|瓶|件|筆)?)\s*(?:NT\$|NTD|\$|新台幣|\d)/i;
function purchaseQuantity(text: string) {
  const m = norm(text).match(/(\d+|[一兩二三四五六七八九十])\s*(?:張|份|組|套|個(?!月|小時|鐘頭|禮拜|星期)|盒|瓶|件)/);
  return m ? COUNT_WORD[m[1]] ?? Number(m[1]) : 1;
}
/** The head count the request gives each named service (「兩位臉部護理、一位肩頸按摩」); null when not every one has its own. */
function servicePeople(summary: string, names: string[]): Map<string, number> | null {
  // An abbreviation is read as the name it stands for (「兩位瑜伽」 for 晨間瑜伽, Codex P2).
  const text = compact(expandAbbreviations(summary, names) ?? summary), out = new Map<string, number>();
  // Each name's own occurrence (Codex P2): 「瑜伽」 inside 「空中瑜伽」 is not where 瑜伽's count is said.
  const spans = names.flatMap((o) => { const c = compact(o), l: Array<[number, number]> = [];
    for (let i = c ? text.indexOf(c) : -1; i >= 0; i = text.indexOf(c, i + 1)) l.push([i, i + c.length]); return l; });
  for (const name of names) {
    const n = compact(name);
    let at = text.indexOf(n);
    while (at >= 0 && spans.some(([a, b]) => b - a > n.length && a <= at && at + n.length <= b)) at = text.indexOf(n, at + 1);
    const m = at < 0 ? null : text.slice(Math.max(0, at - 4), at).match(/(\d{1,2}|[一兩二三四五六七八九十])(?:位|人)$/)
      ?? text.slice(at + n.length, at + n.length + 4).match(/^(\d{1,2}|[一兩二三四五六七八九十])(?:位|人)/);
    // A count said once for each (「臉部護理和肩頸按摩，各兩位」, Codex P2) is every unstated one's.
    const each = m ? null : text.match(/各\s*(\d{1,2}|[一兩二三四五六七八九十])\s*(?:位|人)/);
    if (!m && !each) return null;
    out.set(name, m ? COUNT_WORD[m[1]] ?? Number(m[1]) : COUNT_WORD[each![1]] ?? Number(each![1]));
  }
  return out;
}
/** The party size a text states (「兩位」「3人」); a total then its split (「三位，兩位臉部護理、一位肩頸按摩」) is the total,
 * separate sizes add up. Null when none is stated. */
function summaryPeople(text: string): number | null {
  // A total stated anywhere (「…，共三位」, Codex P2) is the party, never added to its own split.
  const total = norm(text).match(/(?:共|合計|總計|總共)\s*(\d{1,2}|[一兩二三四五六七八九十])\s*(?:位|人)(?!次)/);
  if (total) return COUNT_WORD[total[1]] ?? Number(total[1]);
  const found = [...norm(text).matchAll(/(?:(?<![\d:：/\-])(\d{1,2})|(?<![一兩二三四五六七八九十])([一兩二三四五六七八九十]))\s*(?:位|人)(?!次)/g)];
  const sizes = found.map((m) => m[1] ? Number(m[1]) : COUNT_WORD[m[2]]);
  if (!sizes.length) return null;
  const rest = sizes.slice(1).reduce((n, k) => n + k, 0);
  // The first is their total only when said apart from them (「三位，兩位…、一位…」), never as one of the groups
  // (「兩位大人和兩位小孩」 is four, Codex P2).
  const apart = /^\s*[，,：:（(]/.test(norm(text).slice((found[0].index ?? 0) + found[0][0].length));
  return sizes.length > 1 && apart && sizes[0] === rest ? sizes[0] : sizes[0] + rest;
}
function perServiceText(list: Array<{ service?: string | null; people: number }>, slot: string) {
  const by = new Map<string, number>();
  for (const b of list) by.set(b.service ?? "", (by.get(b.service ?? "") ?? 0) + b.people);
  return `${slot} ${[...by].map(([n, c]) => `${n ? `「${n}」` : ""}${c} 位`).join("、")}`;
}
const md = (date: string) => `${date.slice(5, 7)}/${date.slice(8, 10)}`;
const money = (n: number) => `NT$${n.toLocaleString("en-US")}`;
const after = (at: Date | null, since: Date) => !!at && at.getTime() > since.getTime();

/**
 * The progress of one request from the member's records. Pure: the records must be this member's own in this store.
 * `purchases`: whether purchase and refund records may be read (plan and money visibility); without it a purchase or
 * refund need is UNKNOWN.
 */
export function requestProgress(request: ProgressRequest, records: MemberRecord[], options: { purchases: boolean; bookings?: boolean }): RequestProgress {
  // The store's classes and services travel with the result (Codex P2): a claim naming one the executed record does not
  // name is rejected, whether the evidence mentions it or not.
  const services = [...new Set(records.flatMap((r) => r.kind === "SERVICE" ? [r.name] : r.kind === "BOOKING" && r.service ? [r.service] : []))];
  const result = progressWithoutCatalog(request, records, options);
  return services.length ? { ...result, services } : result;
}

function progressWithoutCatalog(request: ProgressRequest, records: MemberRecord[], options: { purchases: boolean; bookings?: boolean }): RequestProgress {
  const intents = requestIntents(request);
  if (!intents.length) return { state: "UNKNOWN", text: null };
  const scoped = intents.length > 1 ? operationSummaries(request.summary, intents) : null;
  const one = (intent: RequestIntent): RequestProgress => {
    // A money operation of a compound request reads its own clauses (Codex P2): another operation's amount or
    // product is not its requirement.
    // A cancellation and another booking in one request (Codex P2): each reads its own clauses and its own date.
    // So do a reschedule and another booking (Codex P2): the booking's date is not another origin of the move. And a
    // booking beside a refund or purchase (「請退款晨間瑜伽 NT$3,000，並預約12/10 15:00肩頸按摩」, Codex P2): the refunded
    // service is not another booking.
    const own = scoped?.get(intent);
    // A move's own date is its destination, the one named after 「改到」.
    const ownDate = !own ? undefined : intent === "BOOK" || intent === "CANCEL" ? requestDates(own, request.createdAt)[0]
      : intent === "RESCHEDULE" ? requestDates(norm(own).slice(Math.max(0, norm(own).search(MOVE_TO))), request.createdAt)[0] : undefined;
    const req: ProgressRequest = own ? { ...request, summary: own, ...(ownDate ? { preferredDate: ownDate } : {}) } : request;
    // The store may keep the member's own bookings from the AI (own_bookings off): then a booking need is not checked.
    if (options.bookings === false && intent !== "PURCHASE" && intent !== "REFUND") return { state: "UNKNOWN", text: null };
    // Several dates booked or cancelled at once (Codex P2): each date is its own target (a move's other date is its origin).
    const more = (intent === "BOOK" || intent === "CANCEL") && req.preferredDate ? requestOtherDates(req.summary, req.preferredDate, req.createdAt) : [];
    // The head count the summary states when the structured field is absent (「瑜伽兩位」, Codex P2).
    if (!more.length) return { ...progressOf(intent, { ...req, people: req.people ?? summaryPeople(req.summary) }, records, options), intent };
    // Each date reads its own part of the request (Codex P2): 「12/10 臉部護理和12/12 肩頸按摩」 never asks both on both.
    const offered = offeredServices(records);
    // A head count said once for all dates (「都是15:00兩位」, Codex P2) is each date's when no date states its own.
    const dateTexts = [req.preferredDate!, ...more].map((d) => dateScoped(req.summary, d, req.createdAt));
    const forAll = norm(req.summary).match(/(?:都|皆|每天|每次)[^，,。；;]*?(?:(?<![\d:：/\-])(\d{1,2})|(?<![一兩二三四五六七八九十])([一兩二三四五六七八九十]))\s*(?:位|人)(?!次)/);
    const shared = req.people ?? (forAll ? (forAll[1] ? Number(forAll[1]) : COUNT_WORD[forAll[2]])
      : dateTexts.some((t) => t && summaryPeople(t) !== null) ? null : summaryPeople(req.summary));
    const each = [req.preferredDate!, ...more].map((d) => {
      // Its own time too (Codex P2): 「12/10 14:00和12/12 16:00」 is 14:00 on the 10th only. A service named once for all
      // dates (「12/10 和 12/12 臉部護理」) stays each date's.
      const own = dateScoped(req.summary, d, req.createdAt), all = namedServices(req.summary, offered);
      const summary = !own ? req.summary : namedServices(own, offered)?.size || !all?.size ? own : `${own} ${[...all].join("、")}`;
      // Its own party size too (Codex P2): 「12/10 一位和12/12 兩位」 is one on the 10th and two on the 12th; a size said
      // once for all dates stays each date's.
      const people = (own ? summaryPeople(own) : null) ?? shared;
      return { ...progressOf(intent, { ...req, summary, preferredDate: d, people }, records, options), intent };
    });
    if (each.every((p) => p.state === "DONE")) return { state: "DONE", text: each.map((p) => p.text).join("；"), intent, parts: each };
    const some = each.filter((p) => (p.state === "DONE" || p.state === "PARTIAL") && p.text);
    if (some.length) return { state: "PARTIAL", text: `${some.map((p) => p.text).join("；")}；需求另有 ${[req.preferredDate!, ...more]
      .filter((_, i) => !some.includes(each[i])).map(md).join("、")}，系統尚無紀錄，請核對`, intent, parts: each };
    return { state: each.every((p) => p.state === "NONE") ? "NONE" : "UNKNOWN", text: each.every((p) => p.state === "NONE") ? each.map((p) => p.text).join("；") : null, intent };
  };
  if (intents.length === 1) return one(intents[0]);
  // Several operations (Codex P2): done only when each is; one done is never the whole request.
  const parts = intents.map(one), intent = intents[0];
  if (parts.every((p) => p.state === "DONE")) return { state: "DONE", text: parts.map((p) => p.text).join("；"), intent, parts };
  const some = parts.filter((p) => (p.state === "DONE" || p.state === "PARTIAL") && p.text);
  if (some.length) {
    const rest = intents.filter((_, i) => !some.includes(parts[i])).map((i) => PROGRESS_LABELS[i]);
    return { state: "PARTIAL", text: `${some.map((p) => p.text).join("；")}${rest.length ? `；${rest.join("、")}系統尚無紀錄，請核對` : ""}`, intent, parts };
  }
  return parts.every((p) => p.state === "NONE") ? { state: "NONE", text: parts.map((p) => p.text).join("；"), intent } : { state: "UNKNOWN", text: null };
}

function progressOf(intent: RequestIntent, request: ProgressRequest, records: MemberRecord[], options: { purchases: boolean }): RequestProgress {
  const since = requestNeedStatedAt(request);
  const date = request.preferredDate && /^\d{4}-\d{2}-\d{2}$/.test(request.preferredDate) ? request.preferredDate : null;
  const time = targetTime(intent, request.summary);
  const bookings = records.filter((r): r is Extract<MemberRecord, { kind: "BOOKING" }> => r.kind === "BOOKING");

  if (intent === "PURCHASE" || intent === "REFUND") {
    if (!options.purchases) return { state: "UNKNOWN", text: null };
    const amounts = requestAmounts(request.summary);
    const amount = amounts.length === 1 ? amounts[0] : null;
    // What is bought or refunded, when the request names it (Codex P2): a product word (「10堂」「課卡」), or a store item
    // named without one (「購買臉部護理」); an equally priced other item is not it.
    const product = namesProduct(request.summary);
    // Only names the request names on their own (Codex P2): 「空中瑜伽」 is not also 「瑜伽」.
    const known = [...new Set(records.flatMap((r) => r.kind === "SERVICE" || r.kind === "PURCHASE" ? [r.name] : r.kind === "REFUND" && r.name ? [r.name]
      : r.kind === "BOOKING" && r.service ? [r.service] : []))].filter((n) => !!compact(n));
    // An abbreviated item (「退款瑜伽」 for 晨間瑜伽, beside an exact one too, Codex P2) is written out as the booking path
    // resolves it; ambiguous: none confirmable.
    // Beside a product, only the parts naming no product (「10堂課卡和按摩」, Codex P2): the service is still a target.
    const expanded = product ? expandOutsideProducts(request.summary, known) : expandAbbreviations(request.summary, known);
    const own = new Set(namesInText(compact(expanded ?? ""), known.map(compact)));
    const items = expanded === null ? [] : known.filter((n) => own.has(compact(n)));
    const isItem = (name: string) => product ? sameProduct(request.summary, name) : expanded === null ? false
      : !items.length || items.some((n) => compact(n) === compact(name));
    const identified = product || items.length > 0 || expanded === null;
    // Several things named (Codex P2): products by their product words, or store items named without one
    // (「臉部護理和肩頸按摩」); each target has its own name, its own price (in its own clause, or 「各」 one for all) and
    // its own quantity. null: one target.
    const targets = itemTargets(expanded ?? request.summary, items, amounts, intent === "REFUND");
    const cover = <T extends { name?: string | null; amount: number }>(records: T[]) => {
      const pool = [...records], matched: T[] = [];
      const fit = (t: NonNullable<typeof targets>[number], r: T) => !!r.name && t.match(r.name) && (t.price === null || r.amount === t.price);
      let ok = !!targets && targets.every((t) => Array.from({ length: t.qty }).every(() => {
        const i = pool.findIndex((r) => fit(t, r));
        return i >= 0 && !!matched.push(...pool.splice(i, 1));
      }));
      // A total stated for them all (「共三筆」「共三張」, Codex P2): that many distinct matching records, never fewer.
      const total = norm(request.summary).match(intent === "REFUND" ? /共\s*(\d+|[一兩二三四五六七八九十])\s*筆/ : /共\s*(\d+|[一兩二三四五六七八九十])\s*(?:張|份|組|套|盒|瓶|件)/);
      for (let n = total ? (COUNT_WORD[total[1]] ?? Number(total[1])) - matched.length : 0; ok && n > 0; n--) {
        const i = pool.findIndex((r) => targets!.some((t) => fit(t, r)));
        ok = i >= 0 && !!matched.push(...pool.splice(i, 1));
      }
      const paid = matched.map((r) => r.amount);
      return { matched, ok: ok && amounts.every((a) => { const i = paid.indexOf(a); return i >= 0 && !!paid.splice(i, 1).length; }) };
    };
    if (intent === "REFUND") {
      const all = records.filter((r): r is Extract<MemberRecord, { kind: "REFUND" }> => r.kind === "REFUND" && after(r.at, since));
      if (!all.length) return { state: "NONE", text: "系統尚無退款紀錄" };
      // A named product or item is refunded only by its own refund (Codex P2): another one at the same price is not it,
      // and a refund recorded without what it refunds cannot be confirmed as it.
      // One evidence record per refund (Codex P2): an item and its own amount back a claim together, never another's.
      const each = (list: typeof all) => list.map((r) => `已記錄退款 ${r.name ? `「${r.name}」` : ""}${money(r.amount)}`);
      // Several products named one by one (「10堂課卡和20堂課卡」, Codex P2): each refund is one target's, not all of them.
      const refunds = identified ? all.filter((r) => !!r.name && (targets ? targets.some((t) => t.match(r.name!)) : isItem(r.name))) : all;
      if (!refunds.length) {
        const other = `已記錄退款 ${all.map((r) => `${r.name ? `「${r.name}」` : ""}${money(r.amount)}`).join("、")}`;
        return { state: "PARTIAL", text: `${other}，無法確認為需求的項目，請核對`, evidence: each(all) };
      }
      const recorded = `已記錄退款 ${refunds.map((r) => `${identified && r.name ? `「${r.name}」` : ""}${money(r.amount)}`).join("、")}`;
      const lines = each(refunds);
      if (targets) {
        // Each item refunded at its own amount (Codex P2): two refunds of one card never stand for another card's.
        const { ok } = cover(refunds);
        return ok ? { state: "DONE", text: recorded, evidence: lines }
          : { state: "PARTIAL", text: `${recorded}，需求共 ${targets.length} 項，請核對其餘退款`, evidence: lines };
      }
      const asked = refundAmounts(request.summary);
      if (asked.length > 1) {
        // Several refunds asked (equal amounts too): done only when each has its own refund (Codex P2).
        const pool = [...refunds];
        const all = asked.every((a) => { const i = pool.findIndex((r) => r.amount === a); return i >= 0 && !!pool.splice(i, 1).length; });
        return all ? { state: "DONE", text: `${recorded}`, evidence: lines }
          : { state: "PARTIAL", text: `${recorded}，需求為 ${asked.map(money).join("、")}，請核對其餘退款`, evidence: lines };
      }
      // A count without amounts (「兩筆費用」, Codex P2): that many refunds, fewer is not done.
      const count = refundCount(request.summary);
      if (!asked.length && count > 1) return refunds.length >= count ? { state: "DONE", text: recorded, evidence: lines }
        : { state: "PARTIAL", text: `${recorded}，需求為 ${count} 筆，請核對其餘退款`, evidence: lines };
      const hit = amount === null ? refunds[0] : refunds.find((r) => r.amount === amount);
      // Its evidence names what was refunded (Codex P2), even when the request named only an amount.
      return hit ? { state: "DONE", text: `${formatTWDateTime(hit.at)} 已記錄退款 ${identified && hit.name ? `「${hit.name}」` : ""}${money(hit.amount)}`, evidence: each([hit]) }
        : { state: "PARTIAL", text: `已記錄退款 ${refunds.map((r) => money(r.amount)).join("、")}，與需求的 ${money(amount!)} 不同`,
          evidence: lines };
    }
    const purchases = records.filter((r): r is Extract<MemberRecord, { kind: "PURCHASE" }> => r.kind === "PURCHASE" && after(r.at, since));
    if (!purchases.length) return { state: "NONE", text: "系統尚無購買或收款紀錄" };
    // The sale must be the one asked for (Codex P2): a named product must match, and with neither a product nor an
    // amount the target cannot be identified, so a sale is only shown to be checked.
    const sold = purchases.map((r) => `「${r.name}」${money(r.amount)}`).join("、");
    // A quantity counts purchases, not payments (Codex P2): instalments of one purchase are one unit, their total its price.
    const units = new Map<string, Extract<MemberRecord, { kind: "PURCHASE" }>>();
    for (const [i, r] of purchases.entries()) {
      const key = r.unit ?? `#${i}`, cur = units.get(key);
      units.set(key, cur ? { ...cur, amount: cur.amount + r.amount } : r);
    }
    const bought = [...units.values()];
    if (targets) {
      // Several products or items asked under one intent (Codex P2): each needs its own sale, at its own price and
      // quantity (「2張臉部卡和1張肩頸卡」), and any amounts named must be paid.
      const { matched, ok } = cover(bought);
      return ok
        ? { state: "DONE", text: `已記錄購買 ${matched.map((r) => `「${r.name}」${money(r.amount)}`).join("、")}` }
        : { state: "PARTIAL", text: `已記錄購買 ${sold}，需求共 ${targets.length} 項，請核對其餘項目`, evidence: `已記錄購買 ${sold}` };
    }
    // Several of one product (「2張臉部10次課卡」, Codex P2): that many sales of it, each at the amount named or together
    // paying it; fewer is not done.
    const qty = purchaseQuantity(request.summary);
    if (qty > 1) {
      const same = bought.filter((r) => isItem(r.name));
      const each = amount === null ? same : same.filter((r) => r.amount === amount);
      const total = same.slice(0, qty);
      const ok = (amount !== null || identified) && amounts.length <= 1
        // A price stated per unit (「各／每張 NT$3,000」, Codex P2) is never met by cheaper sales adding up to it.
        && (each.length >= qty || (amount !== null && !PER_UNIT.test(norm(request.summary))
          && total.length === qty && total.reduce((n, r) => n + r.amount, 0) === amount));
      return ok ? { state: "DONE", text: `已記錄購買 ${(each.length >= qty ? each : total).slice(0, qty).map((r) => `「${r.name}」${money(r.amount)}`).join("、")}` }
        : { state: "PARTIAL", text: `已記錄購買 ${sold}，需求為 ${qty} 份，請核對其餘數量`, evidence: `已記錄購買 ${sold}` };
    }
    // One payment, or a purchase's instalments together (Codex P2): a package paid in parts is paid.
    const fits = (r: (typeof purchases)[number]) => (amount === null || r.amount === amount) && isItem(r.name);
    const hit = amounts.length > 1 || (amount === null && !identified) ? undefined : purchases.find(fits) ?? bought.find(fits);
    return hit ? { state: "DONE", text: `${formatTWDateTime(hit.at)} 已記錄購買「${hit.name}」${money(hit.amount)}` }
      : { state: "PARTIAL", text: `已記錄購買 ${sold}，${amounts.length === 0 && !identified ? "" : "與需求不同，"}請核對是否為顧客要買的項目`, evidence: `已記錄購買 ${sold}` };
  }

  if (!date) return { state: "UNKNOWN", text: null };
  const offered = offeredServices(records);
  const named = namedServices(request.summary, offered);
  if (!named) return { state: "UNKNOWN", text: null }; // the class or service asked cannot be told apart
  // A booking of another class or service than the one named is not this need's.
  const onDate = bookings.filter((b) => b.date === date && (!named.size || (!!b.service && named.has(b.service))));
  const label = `${md(date)}${time ? ` ${time}` : ""}`;

  if (intent === "CANCEL") {
    const target = time ? onDate.filter((b) => b.time === time) : onDate;
    if (!target.length) return { state: "UNKNOWN", text: null }; // no such booking of this member: cannot be checked
    if (time === undefined) return { state: "UNKNOWN", text: null };
    // Cancelled itself, after the need: a no-show is not a cancellation (Codex P1).
    const cancelled = target.filter((b) => b.cancelled && (b.changedAt === null || after(b.changedAt, since)));
    const active = target.filter((b) => b.active);
    // Each cancelled class or service by name, and every one still booked at that slot marked, the request's or not
    // (Codex P2): one cancelled never backs another.
    // Every class or service asked needs its own cancellation (Codex P2): one cancelled and another marked no-show is
    // not the whole request.
    const keys = named.size > 1 ? [...named] : [...new Set(target.map((b) => b.service ?? ""))];
    // Within one class or service too (Codex P2): a booking there marked no-show beside a cancelled one, or fewer people
    // cancelled than asked, is not the whole request.
    const noShow = target.filter((b) => !b.active && !b.cancelled);
    const uncancelled = keys.filter((k) => !cancelled.some((b) => (b.service ?? "") === k) || noShow.some((b) => (b.service ?? "") === k));
    // Each service's own head count when the request allocates them (「兩位臉部護理、一位肩頸按摩」, Codex P2).
    const wanted = named.size > 1 ? servicePeople(request.summary, [...named]) : null;
    const short = wanted ? [...named].filter((n) => cancelled.filter((b) => b.service === n).reduce((sum, b) => sum + b.people, 0) < (wanted.get(n) ?? 1)) : [];
    const fewer = (!!request.people && cancelled.reduce((n, b) => n + b.people, 0) < request.people) || short.length > 0;
    const cancelEvidence = () => {
      // Each record's cancelled head count too (Codex P2): 「已取消 1 筆（1 位）」 never backs a claim for two people.
      // By each cancelled slot and service (Codex P2): its actual time backs a truthful 「已取消12/10 14:00…」 even when
      // the request named no time.
      const gone = new Map<string, { time: string; service: string; count: number; people: number }>();
      for (const b of cancelled) {
        const key = `${b.time}|${b.service ?? ""}`, cur = gone.get(key) ?? { time: b.time, service: b.service ?? "", count: 0, people: 0 };
        gone.set(key, { ...cur, count: cur.count + 1, people: cur.people + b.people });
      }
      const cancelledServices = new Set(cancelled.map((b) => b.service ?? ""));
      const still = [...new Set([...bookings.filter((b) => b.date === date && (!time || b.time === time) && b.active).map((b) => b.service), ...uncancelled]
        .filter((n): n is string => !!n && !cancelledServices.has(n)))];
      const not = still.length ? `（未取消${still.map((n) => `「${n}」`).join("")}）` : "";
      return [...gone.values()].map((g) => `${md(date)} ${g.time}${g.service ? `「${g.service}」` : ""} 已取消 ${g.count} 筆（${g.people} 位）${not}`);
    };
    if (!active.length && cancelled.length && !uncancelled.length && !fewer) return { state: "DONE", text: `${label} 的預約已取消`, evidence: cancelEvidence() };
    if (cancelled.length) return { state: "PARTIAL", text: `${label} 已取消 ${cancelled.length} 筆，${active.length ? `仍有 ${active.length} 筆預約`
      : uncancelled.length ? `${uncancelled.map((n) => n ? `「${n}」` : "其餘預約").join("")}系統尚無取消紀錄，請核對`
        : short.length ? `「${short.join("」「")}」取消人數未達需求，請核對` : `需求為 ${request.people} 位，請核對`}`,
      evidence: cancelEvidence() };
    return active.length ? { state: "NONE", text: `${label} 的預約仍有效，系統尚無取消紀錄` } : { state: "UNKNOWN", text: null };
  }

  // BOOK or RESCHEDULE: a booking on the requested date made (or moved there) after the need was stated.
  if (time === undefined) return { state: "UNKNOWN", text: null };
  // A move counts only by its own record (movedAt): an older booking merely edited since (a note) is no move (Codex P2).
  const made = onDate.filter((b) => b.active && (after(b.createdAt, since) || (intent === "RESCHEDULE" && after(b.movedAt ?? null, since))));
  if (!made.length) {
    const edited = intent === "RESCHEDULE" && onDate.some((b) => b.active && after(b.changedAt, since) && (!time || b.time === time));
    return edited ? { state: "UNKNOWN", text: null } : { state: "NONE", text: `系統尚無 ${label} 的新預約` };
  }
  // One line per time and class or service, with its own head count (Codex P2): a service's party never backs another's.
  // Every booking evidence marks the named services it lacks (Codex P2), on each early return too.
  const perSlot = (list: typeof made, unbooked: string[] = named.size > 1 ? [...named].filter((n) => !list.some((b) => b.service === n)) : []) => {
    const by = new Map<string, { time: string; service: string; people: number }>();
    for (const b of list) {
      const key = `${b.time}|${b.service ?? ""}`, cur = by.get(key) ?? { time: b.time, service: b.service ?? "", people: 0 };
      by.set(key, { ...cur, people: cur.people + b.people });
    }
    const not = unbooked.length ? `（未安排${unbooked.map((n) => `「${n}」`).join("")}）` : "";
    return [...by.values()].map((v) => `已安排 ${md(date)} ${v.time}${v.service ? `「${v.service}」` : ""} ${v.people} 位${not}`);
  };
  const atTime = time ? made.filter((b) => b.time === time) : made;
  if (!atTime.length) {
    const slots = `${md(date)} ${[...new Set(made.map((b) => b.time))].join("、")}`;
    // Executed is a booking only (Codex P2): a reschedule's original is not checked on this path.
    return { state: "PARTIAL", text: `已安排 ${slots} 的預約，與需求的 ${time} 不同`, evidence: perSlot(made), evidenceIntent: "BOOK" };
  }
  // A party is counted within one slot (Codex P2): one person at 14:00 and one at 16:00 are not a party of two.
  const counts = new Map<string, number>();
  for (const b of atTime) counts.set(b.time, (counts.get(b.time) ?? 0) + b.people);
  const people = Math.max(...counts.values());
  const slot = `${md(date)} ${[...counts.keys()].join("、")}`;
  // The executed evidence names each slot with its own head count (Codex P2): bookings at several times are never
  // summed into one slot's party.
  const booked = perSlot(atTime);
  if (request.people && people < request.people) {
    const have = counts.size === 1 ? `${slot} ${people} 位` : `${md(date)} ${[...counts].map(([t, n]) => `${t} ${n} 位`).join("、")}`;
    return { state: "PARTIAL", text: `已安排 ${have}，需求為 ${request.people} 位`, evidence: booked, evidenceIntent: "BOOK" };
  }
  // Several services without a time asked (Codex P2): one slot must hold the party and each service's own head count;
  // bookings at different times are never combined into one allocation.
  if (named.size > 1 && counts.size > 1) {
    // Each service's own stated head count even without a total people field (Codex P2).
    const wanted = servicePeople(request.summary, [...named]);
    const sum = (l: typeof atTime) => l.reduce((n, b) => n + b.people, 0);
    const fits = [...counts.keys()].some((t) => {
      const l = atTime.filter((b) => b.time === t);
      return (!request.people || sum(l) >= request.people) && [...named].every((n) => sum(l.filter((b) => b.service === n)) >= (wanted?.get(n) ?? 1));
    });
    if (!fits) return { state: "PARTIAL", text: `已安排 ${perServiceText(atTime, slot)}；沒有任一時段同時符合各項服務與人數，請核對`, evidence: booked, evidenceIntent: "BOOK" };
  }
  // Several services named (Codex P2): each needs its own booking; one service's party is never the other's.
  const missing = named.size > 1 ? [...named].filter((n) => !atTime.some((b) => b.service === n)) : [];
  // Each service's own head count when the request allocates them (「兩位臉部護理、一位肩頸按摩」, Codex P2); several services
  // with a party and no allocation per service cannot be confirmed.
  // Stated per-service counts are enforced even when the request has no total people field (Codex P2).
  const allocated = named.size > 1 ? servicePeople(request.summary, [...named]) : null;
  if (named.size > 1 && !missing.length && (allocated || (request.people && request.people > 1))) {
    const wanted = allocated;
    const short = wanted ? [...named].filter((n) => atTime.filter((b) => b.service === n).reduce((sum, b) => sum + b.people, 0) < (wanted.get(n) ?? 1)) : [...named];
    if (short.length) return { state: "PARTIAL", text: `已安排 ${perServiceText(atTime, slot)}；${wanted ? `「${short.join("」「")}」人數未達需求` : "各項服務人數無法確認"}，請核對`,
      evidence: booked, evidenceIntent: "BOOK" };
  }
  if (missing.length) return { state: "PARTIAL", text: `已安排 ${[...new Set(atTime.map((b) => b.service).filter(Boolean))].map((n) => `「${n}」`).join("、")} ${slot}；需求另有${missing.map((n) => `「${n}」`).join("、")}，系統尚無紀錄，請核對`,
    evidence: perSlot(atTime, missing), evidenceIntent: "BOOK" };
  const done = `已安排 ${slot} 的預約${counts.size === 1 && people > 1 ? `（${people} 位）` : ""}`;
  if (intent === "BOOK") return { state: "DONE", text: done, evidence: booked };
  // The original booking: only a date the request names can be checked; it must no longer be active.
  const old = requestOtherDates(request.summary, date, request.createdAt);
  // Half a move is a new booking, never 「已改期」 (Codex P2).
  const unknown: RequestProgress = { state: "PARTIAL", text: `${done}；系統無法確認原預約是否已取消`, evidence: booked, evidenceIntent: "BOOK" };
  if (!old.length) {
    // A move within the same day: the original slot is that day's other time (Codex P2).
    const from = sameDayOrigin(request.summary, date, request.createdAt, time ?? null);
    if (!from) return unknown;
    // Any active booking at the origin, whenever made (Codex P2): one made again there is not removed.
    const still = onDate.filter((b) => b.time === from && b.active);
    return still.length ? { state: "PARTIAL", text: `${done}；原 ${md(date)} ${from} 的預約仍有效`, evidence: booked, evidenceIntent: "BOOK" }
      : { state: "DONE", text: `${done}，原預約已不在`, evidence: booked, moves: movedFrom(`${md(date)} ${from}`, booked) };
  }
  // The original booking is the one the request names (Codex P2): its time when named before 「改到」, and the class
  // or service asked for; another appointment that day is not it. Several possible and none named: not checkable.
  const head = norm(request.summary).slice(0, Math.max(0, norm(request.summary).search(MOVE_TO)));
  const fromTimes = requestTimes(head), from = fromTimes.size === 1 ? [...fromTimes][0] : null;
  const still = bookings.filter((b) => old.includes(b.date) && b.active
    && (!from || b.time === from) && (!named.size || (!!b.service && named.has(b.service))));
  if (!from && new Set(still.map((b) => `${b.date}|${b.time}|${b.service ?? ""}`)).size > 1) return unknown;
  return still.length ? { state: "PARTIAL", text: `${done}；原 ${[...new Set(still.map((b) => `${md(b.date)} ${b.time}`))].join("、")} 的預約仍有效`, evidence: booked, evidenceIntent: "BOOK" }
    : { state: "DONE", text: `${done}，原預約已不在`, evidence: booked, moves: movedFrom(`${old.map(md).join("、")}${from ? ` ${from}` : ""}`, booked) };
}

/** The verified original slot with each new one (Codex P2): a true 「已將12/10 14:00的預約改期到12/12 16:00」 is backed. */
function movedFrom(origin: string, booked: string[]) {
  return booked.map((l) => `原 ${origin} 改到 ${l.replace(/^已安排 /, "")}`);
}

const PURCHASE_TAKE = 20;

/**
 * The member's records a set of requests can be checked against, from the module's own tables: bookings on the dates
 * the requests name, purchases and refunds since the earliest request. Bounded; only this store and this member.
 */
export async function readMemberRecords(input: {
  storeId: string; module: RequestProgressModule; customerId: string; dates: string[]; since: Date; purchases: boolean; database?: typeof prisma;
}): Promise<MemberRecord[]> {
  const { storeId, module, customerId, since, database = prisma } = input;
  const dates = [...new Set(input.dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].slice(0, 10);
  const time = (d: Date) => formatTWDateTime(d).slice(11, 16);
  const out: MemberRecord[] = [];
  if (module === "steamfoot") {
    const [bookings, transactions] = await Promise.all([
      dates.length ? database.booking.findMany({
        // Booking dates are stored as UTC-midnight dates: the ISO date part is the Taiwan date (date-time rules exception).
        where: { storeId, customerId, bookingDate: { in: dates.map((d) => new Date(`${d}T00:00:00.000Z`)) } },
        select: { bookingDate: true, slotTime: true, people: true, bookingStatus: true, createdAt: true, updatedAt: true, customerRescheduledAt: true }, take: 50,
      }) : [],
      input.purchases ? database.transaction.findMany({
        // Paid only: a transfer awaiting the store's confirmation (paymentStatus PENDING) is not yet a sale (Codex P2).
        // A transfer applied for earlier and confirmed after the need counts from its confirmation (paidAt, Codex P2).
        where: { storeId, customerId, OR: [{ createdAt: { gt: since } }, { paidAt: { gt: since } }], status: "SUCCESS", paymentStatus: { in: ["SUCCESS", "CONFIRMED"] },
          transactionType: { in: ["TRIAL_PURCHASE", "SINGLE_PURCHASE", "PACKAGE_PURCHASE", "SUPPLEMENT", "REFUND"] } },
        select: { transactionType: true, amount: true, createdAt: true, paidAt: true,
          // A sale refunded since keeps its SUCCESS row (refundTransaction): its wallet is cancelled or carries the refund.
          customerPlanWallet: { select: { status: true, plan: { select: { name: true } },
            transactions: { where: { transactionType: "REFUND" }, select: { id: true }, take: 1 } } } },
        orderBy: { createdAt: "asc" }, take: PURCHASE_TAKE,
      }) : [],
    ]);
    for (const b of bookings) out.push({ kind: "BOOKING", date: b.bookingDate.toISOString().slice(0, 10), time: b.slotTime, people: b.people,
      active: !["CANCELLED", "NO_SHOW"].includes(b.bookingStatus), cancelled: b.bookingStatus === "CANCELLED", createdAt: b.createdAt, changedAt: b.updatedAt,
      movedAt: b.customerRescheduledAt });
    for (const t of transactions) {
      const amount = Math.abs(Number(t.amount));
      if (t.transactionType === "REFUND") out.push({ kind: "REFUND", amount, at: t.createdAt, name: t.customerPlanWallet?.plan?.name ?? null });
      else if (t.customerPlanWallet && (t.customerPlanWallet.status === "CANCELLED" || t.customerPlanWallet.transactions.length)) continue; // refunded (Codex P2)
      else out.push({ kind: "PURCHASE", name: t.customerPlanWallet?.plan?.name ?? (t.transactionType === "SUPPLEMENT" ? "補差額" : "單次消費"), amount,
        at: t.paidAt && t.paidAt > t.createdAt ? t.paidAt : t.createdAt });
    }
    return out;
  }
  if (module === "course") {
    const { coursePrisma } = await import("@/lib/course-db");
    const ranges = dates.map((d) => dayRange(d));
    const [bookings, purchases, refunds] = await Promise.all([
      ranges.length ? coursePrisma.courseBooking.findMany({
        // The member's own booking or one they made for a companion.
        where: { storeId, OR: [{ customerId }, { reserverCustomerId: customerId }], session: { OR: ranges.map((r) => ({ startsAt: { gte: r.start, lte: r.end } })) } },
        select: { status: true, createdAt: true, updatedAt: true, session: { select: { startsAt: true, cancelledAt: true, nameSnapshot: true,
          // A session moved in place keeps its bookings; its move record is the move (Codex P2).
          moves: { where: { createdAt: { gt: since } }, select: { toStartsAt: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 1 } } } }, take: 50,
      }) : [],
      input.purchases ? coursePrisma.coursePurchase.findMany({
        where: { storeId, customerId, status: "CONFIRMED", voidedAt: null, confirmedAt: { gt: since } },
        select: { id: true, name: true, price: true, confirmedAt: true }, orderBy: { confirmedAt: "asc" }, take: PURCHASE_TAKE,
      }) : [],
      input.purchases ? coursePrisma.coursePurchaseRefund.findMany({
        where: { storeId, createdAt: { gt: since }, purchase: { customerId } },
        select: { amount: true, createdAt: true, purchase: { select: { name: true } } }, orderBy: { createdAt: "asc" }, take: PURCHASE_TAKE,
      }) : [],
    ]);
    // The classes held on those dates: whether the request names one of them.
    const sessions = ranges.length ? await coursePrisma.courseSession.findMany({ where: { storeId, OR: ranges.map((r) => ({ startsAt: { gte: r.start, lte: r.end } })) },
      select: { nameSnapshot: true }, distinct: ["nameSnapshot"], take: 100 }) : [];
    for (const s of sessions) out.push({ kind: "SERVICE", name: s.nameSnapshot });
    // The store's whole course catalog (Codex P2): a class with no session on that date is still a named class, never
    // an unnamed request that any class fills.
    const templates = await coursePrisma.courseTemplate.findMany({ where: { storeId }, select: { name: true }, take: 300 });
    for (const t of templates) out.push({ kind: "SERVICE", name: t.name });
    for (const b of bookings) out.push({ kind: "BOOKING", date: toLocalDateStr(b.session.startsAt), time: time(b.session.startsAt), people: 1, service: b.session.nameSnapshot,
      active: ["RESERVED", "CHECKED_IN", "ATTENDED"].includes(b.status) && !b.session.cancelledAt,
      // The booking cancelled, or its class cancelled by the store (the member does not attend; no-show is not that).
      cancelled: b.status === "CANCELLED" || (!!b.session.cancelledAt && b.status !== "NO_SHOW"), createdAt: b.createdAt, changedAt: b.updatedAt,
      // Only a move to where the class now is (a later move elsewhere is not this one).
      movedAt: b.session.moves[0] && b.session.moves[0].toStartsAt.getTime() === b.session.startsAt.getTime() ? b.session.moves[0].createdAt : null });
    // Music tuition paid in instalments (Codex P2): each payment is its own receipt, recorded when the store received
    // it; the purchase's price is their running total and its confirmation stays the first one's. A purchase with
    // receipts is read by its receipts.
    const receipts = input.purchases && musicNativeWorkflowEnabled(storeId) ? await coursePrisma.$queryRaw<Array<{ purchaseId: string; name: string; amount: number; createdAt: Date }>>`
      SELECT r."purchaseId", p.name, r.amount, r."createdAt" FROM "CourseMusicReceipt" r
      JOIN "CoursePurchase" p ON p.id = r."purchaseId" AND p."storeId" = r."storeId"
      WHERE r."storeId" = ${storeId} AND p."customerId" = ${customerId} AND p.status = 'CONFIRMED' AND p."voidedAt" IS NULL AND r."createdAt" > ${since}
      ORDER BY r."createdAt" LIMIT ${PURCHASE_TAKE}` : [];
    const paidByReceipt = new Set(receipts.map((r) => r.purchaseId));
    for (const p of purchases) if (!paidByReceipt.has(p.id)) out.push({ kind: "PURCHASE", name: p.name, amount: p.price, at: p.confirmedAt!, unit: p.id });
    for (const r of receipts) out.push({ kind: "PURCHASE", name: r.name, amount: Number(r.amount), at: r.createdAt, unit: r.purchaseId });
    for (const r of refunds) out.push({ kind: "REFUND", amount: r.amount, at: r.createdAt, name: r.purchase?.name ?? null });
    return out;
  }
  const { beautyPrisma } = await import("@/lib/beauty-db");
  const ranges = dates.map((d) => dayRange(d));
  const [appointments, cards] = await Promise.all([
    ranges.length ? beautyPrisma.beautyAppointment.findMany({
      // The member's own appointment, or a party the member booked (companions carry no customer of their own).
      where: { storeId, AND: [{ OR: [{ customerId }, { customerId: null, group: { customerId } }] }, { OR: ranges.map((r) => ({ startsAt: { gte: r.start, lte: r.end } })) }] },
      select: { id: true, startsAt: true, status: true, createdAt: true, groupId: true, serviceName: true }, take: 50,
    }) : [],
    // Cards sold after the need (Codex P2): historical cards never fill the window.
    input.purchases ? beautyPrisma.beautyCard.findMany({
      where: { storeId, customerId, createdAt: { gt: since } },
      select: { id: true, name: true, paid: true, createdAt: true, closedAt: true }, orderBy: { createdAt: "asc" }, take: PURCHASE_TAKE,
    }) : [],
  ]);
  // The catalog for purchases and refunds too (Codex P2): a date-free 「購買臉部護理」 names a service.
  if (ranges.length || input.purchases) {
    const services = await beautyPrisma.beautyService.findMany({ where: { storeId }, select: { name: true }, take: 200 });
    for (const s of services) out.push({ kind: "SERVICE", name: s.name });
  }
  // People are counted per group, start and service (Codex P2): a companion with another service is not in this
  // service's count, and one customer's sequential services in a group are each kept at their own time and service.
  const members = appointments.length ? await beautyPrisma.beautyAppointment.findMany({
    where: { storeId, groupId: { in: [...new Set(appointments.map((a) => a.groupId))] }, status: { in: ["RESERVED", "COMPLETED"] } },
    select: { groupId: true, startsAt: true, customerId: true, personName: true, serviceName: true }, take: 200 }) : [];
  const slotKey = (groupId: string, startsAt: Date) => `${groupId}|${startsAt.getTime()}`;
  const people = new Map<string, Set<string>>();
  for (const m of members) {
    const key = `${slotKey(m.groupId, m.startsAt)}|${m.serviceName}`;
    people.set(key, (people.get(key) ?? new Set()).add(m.customerId ? `c:${m.customerId}` : `n:${m.personName}`));
  }
  // A move updates the appointment in place and leaves a MOVE audit (Codex P2): its time is the move's own record,
  // counted only when the audit's destination is where the appointment is now.
  const moves = appointments.length ? await beautyPrisma.beautyEvent.findMany({
    where: { storeId, kind: "MOVE", status: "AUDIT", appointmentId: { in: appointments.map((a) => a.id) }, createdAt: { gt: since } },
    select: { appointmentId: true, body: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 100 }) : [];
  const movedAt = new Map<string, Date>();
  for (const m of moves) {
    const a = appointments.find((x) => x.id === m.appointmentId);
    if (!a || movedAt.has(a.id)) continue;
    let after: unknown;
    try { after = (JSON.parse(m.body) as { after?: unknown }).after; } catch { continue; }
    if (typeof after === "string" && new Date(after).getTime() === a.startsAt.getTime()) movedAt.set(a.id, m.createdAt);
  }
  const keyMoved = new Map<string, Date>();
  for (const a of appointments) {
    const at = movedAt.get(a.id), key = `${slotKey(a.groupId, a.startsAt)}|${a.serviceName}`;
    if (at && (!keyMoved.get(key) || keyMoved.get(key)! < at)) keyMoved.set(key, at);
  }
  const seen = new Set<string>();
  for (const a of appointments) {
    const active = ["RESERVED", "COMPLETED"].includes(a.status);
    // One record per group, start and service (its party size), so a party of two is not counted as four people.
    const key = `${slotKey(a.groupId, a.startsAt)}|${a.serviceName}`;
    if (active && seen.has(key)) continue;
    if (active) seen.add(key);
    // An appointment records no change time: a cancellation counts by its state now (changedAt null).
    out.push({ kind: "BOOKING", date: toLocalDateStr(a.startsAt), time: time(a.startsAt), people: active ? people.get(key)?.size ?? 1 : 1,
      active, cancelled: a.status === "CANCELLED", createdAt: a.createdAt, changedAt: null, service: a.serviceName,
      movedAt: active ? keyMoved.get(key) ?? null : movedAt.get(a.id) ?? null });
  }
  if (input.purchases) {
    // Refunds of the member's cards and of their single services (an appointment refund carries no card, Codex P2).
    // The member's own appointments are resolved first, so other customers' refunds cannot fill the window (Codex P2).
    const ownAppointments = (await beautyPrisma.beautyAppointment.findMany({
      where: { storeId, OR: [{ customerId }, { customerId: null, group: { customerId } }], startsAt: { gt: new Date(since.getTime() - 400 * 24 * 3_600_000) } },
      select: { id: true, serviceName: true }, orderBy: { startsAt: "desc" }, take: 500 }));
    const own = ownAppointments.map((a) => a.id);
    // Refunds of any of the member's cards, newest first (not only the cards sold since, Codex P2).
    const ownCardRows = await beautyPrisma.beautyCard.findMany({ where: { storeId, customerId }, select: { id: true, name: true }, orderBy: { createdAt: "desc" }, take: 500 });
    const ownCards = ownCardRows.map((c) => c.id);
    // What each refund refunds: its card, or its appointment's service.
    const refunded = new Map<string, string>([...ownCardRows.map((c) => [`c:${c.id}`, c.name] as const), ...ownAppointments.map((a) => [`a:${a.id}`, a.serviceName] as const)]);
    const refunds = ownCards.length || own.length ? await beautyPrisma.beautyPayment.findMany({
      where: { storeId, kind: "REFUND", createdAt: { gt: since },
        OR: [...(ownCards.length ? [{ cardId: { in: ownCards } }] : []), ...(own.length ? [{ appointmentId: { in: own } }] : [])] },
      select: { amount: true, createdAt: true, cardId: true, appointmentId: true }, orderBy: { createdAt: "asc" }, take: 50,
    }) : [];
    // A card sold after the need was stated, and not closed since (a closed sale no longer stands).
    for (const c of cards) if (c.createdAt > since && !c.closedAt) out.push({ kind: "PURCHASE", name: c.name, amount: c.paid, at: c.createdAt });
    for (const r of refunds) out.push({ kind: "REFUND", amount: Math.abs(r.amount), at: r.createdAt,
      name: (r.cardId ? refunded.get(`c:${r.cardId}`) : undefined) ?? (r.appointmentId ? refunded.get(`a:${r.appointmentId}`) : undefined) ?? null });
    // Single-service receipts of the member's own appointments (no card, Codex P2): a voided or refunded receipt no
    // longer stands.
    const receipts = own.length ? await beautyPrisma.beautyPayment.findMany({
      where: { storeId, kind: "SALE", cardId: null, appointmentId: { in: own }, amount: { gt: 0 }, createdAt: { gt: since } },
      select: { id: true, amount: true, createdAt: true, appointmentId: true }, orderBy: { createdAt: "asc" }, take: PURCHASE_TAKE,
    }) : [];
    if (receipts.length) {
      const ids = receipts.map((r) => r.id);
      const [voided, reversed, services] = await Promise.all([
        beautyPrisma.beautyTransactionRevision.findMany({ where: { storeId, transactionId: { in: ids }, voidedAt: { not: null } }, select: { transactionId: true } }),
        beautyPrisma.beautyPayment.findMany({ where: { storeId, kind: "REFUND", originalPaymentId: { in: ids } }, select: { originalPaymentId: true } }),
        beautyPrisma.beautyAppointment.findMany({ where: { storeId, id: { in: receipts.map((r) => r.appointmentId!) } }, select: { id: true, serviceName: true } }),
      ]);
      const gone = new Set([...voided.map((v) => v.transactionId), ...reversed.map((r) => r.originalPaymentId)]);
      const name = new Map(services.map((a) => [a.id, a.serviceName]));
      for (const r of receipts) if (!gone.has(r.id)) out.push({ kind: "PURCHASE", name: name.get(r.appointmentId!) ?? "單次服務", amount: r.amount, at: r.createdAt, unit: r.appointmentId ?? undefined });
    }
  }
  return out;
}

export type ProgressCandidate = ProgressRequest & { id: string; customerId: string | null; status: string; /** a row of another store is ignored */ storeId?: string };

/**
 * Progress of open requests, keyed by request id (only requests of a verified member that the system can check).
 * Fail-closed: any read error for a member means no progress for that member's requests. The steamfoot store-action
 * evidence (plan extension, cancellation from the operation audit) still counts as DONE.
 */
export async function customerRequestProgress(
  storeId: string, module: RequestProgressModule, requests: ProgressCandidate[],
  /** `money`: purchases and refunds with their amounts (transaction read access, Codex P1); defaults to `plans`. */
  viewer: { plans: boolean; money?: boolean; bookings?: boolean }, database: typeof prisma = prisma, now = new Date(),
): Promise<Map<string, RequestProgress>> {
  const money = viewer.money ?? viewer.plans;
  const result = new Map<string, RequestProgress>();
  const open = requests.filter((r) => r.status !== "DONE" && r.customerId && (r.storeId === undefined || r.storeId === storeId));
  if (!open.length) return result;
  const byCustomer = new Map<string, ProgressCandidate[]>();
  for (const r of open) byCustomer.set(r.customerId!, [...(byCustomer.get(r.customerId!) ?? []), r]);
  const legacy = module === "steamfoot" && viewer.bookings !== false
    ? await import("./store-customer-request-evidence").then((m) => m.customerRequestClosureEvidence(storeId, open, database, now, viewer)).catch(() => new Map<string, string>())
    : new Map<string, string>();
  await Promise.all([...byCustomer].map(async ([customerId, list]) => {
    const checkable = list.filter((r) => requestIntent(r));
    let records: MemberRecord[] = [];
    if (checkable.length) {
      const dates = checkable.flatMap((r) => [r.preferredDate ?? "", ...requestOtherDates(r.summary, r.preferredDate, r.createdAt)]);
      const since = new Date(Math.min(...checkable.map((r) => requestNeedStatedAt(r).getTime())));
      try {
        records = await readMemberRecords({ storeId, module, customerId, dates, since, purchases: money, database });
      } catch { return; }
    }
    for (const r of list) {
      // A store action backs a single need; a request of several operations is read by each (Codex P2).
      // Several dates named (Codex P2): the legacy match checks the preferred date only, so the new checks decide.
      // The target-aware check decides first (Codex P2): the legacy match reads the date only, so another booking that day
      // cancelled or made never closes this one. Legacy evidence fills in only what the new checks cannot tell.
      const progress = requestProgress(r, records, { purchases: money, bookings: viewer.bookings });
      if (progress.state !== "UNKNOWN") { result.set(r.id, progress); continue; }
      // A time named is the target-aware check's alone: the legacy match cannot tell 15:00 from 18:00.
      const done = requestIntents(r).length > 1 || requestOtherDates(r.summary, r.preferredDate, r.createdAt).length || requestTimes(r.summary).size
        ? undefined : legacy.get(r.id);
      if (done) result.set(r.id, { state: "DONE", text: done, intent: requestIntent(r) ?? undefined });
    }
  }));
  return result;
}

/** The reminder-center hint: shown for DONE and PARTIAL only; the store still closes the request itself. */
export function progressHint(progress: RequestProgress | undefined): string | null {
  if (!progress?.text) return null;
  if (progress.state === "DONE") return /可標為已處理/.test(progress.text) ? progress.text : `系統紀錄：${progress.text}。如確認已滿足需求，可標為已處理。`;
  if (progress.state === "PARTIAL") return `部分完成：${progress.text}。其餘請確認後再結案。`;
  return null;
}

/** Labels of the store-action lines the reply's claim check reads (store-ai-dialogue STORE_ACTION_CLAIMS). */
const PROGRESS_LABELS: Record<RequestIntent, string> = { BOOK: "建立預約", RESCHEDULE: "預約改期", CANCEL: "取消預約", PURCHASE: "購買紀錄", REFUND: "退款紀錄" };

/**
 * The executed part of each request's progress, as store-action lines (「- 系統紀錄｜系統已執行｜label｜text」), so a
 * reply stating what the system recorded is backed by evidence. Nothing for NONE or UNKNOWN.
 */
export function progressActionLines(progress: Iterable<RequestProgress>) {
  const list = [...progress];
  // Several requests met by the same record list it once (Codex P2): an executed line counts as often as one request
  // needs it, never once per request, so one refund never reads as two.
  const most = new Map<string, number>();
  for (const p of list) {
    const own = new Map<string, number>();
    for (const l of executedLines([p])) own.set(l, (own.get(l) ?? 0) + 1);
    for (const [l, n] of own) most.set(l, Math.max(most.get(l) ?? 0, n));
  }
  const lines = [...most].flatMap(([l, n]) => Array.from({ length: n }, () => l));
  // The store's class and service names, once, as reference only (Codex P2): the reply check rejects a claim naming one
  // that no executed record names.
  const services = [...new Set(list.flatMap((p) => p.services ?? []))];
  if (lines.length && services.length) lines.push(`- 參考（非執行紀錄）｜本店項目｜${SERVICE_CATALOG_LABEL}｜${services.map((n) => `「${n.replace(/[｜「」]/g, " ")}」`).join("")}`);
  return lines;
}

function executedLines(progress: Iterable<RequestProgress>) {
  const lines: string[] = [];
  for (const p of progress) {
    // Each operation of a several-operation request by its own evidence.
    if (p.parts) { lines.push(...executedLines(p.parts)); continue; }
    // Only the executed part (Codex P2): a partial result's unmet target never backs a claim.
    const executed = p.state === "DONE" ? p.evidence ?? p.text : p.state === "PARTIAL" ? p.evidence : null;
    const intent = p.state === "PARTIAL" ? p.evidenceIntent ?? p.intent : p.intent;
    if (!executed || !intent) continue;
    // One line per executed record (a booking per slot, Codex P2).
    for (const e of Array.isArray(executed) ? executed : [executed]) lines.push(`- 系統紀錄｜系統已執行｜${PROGRESS_LABELS[intent]}｜${e.replace(/｜/g, " ")}`);
    // The move itself, original and new slot in one record: it backs only a reschedule claim, never a booking of the original.
    if (p.state === "DONE") for (const m of p.moves ?? []) lines.push(`- 系統紀錄｜系統已執行｜${RESCHEDULE_MOVE_LABEL}｜${m.replace(/｜/g, " ")}`);
  }
  return lines;
}
