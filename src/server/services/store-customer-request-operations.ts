/**
 * AI Native request structure (M3, AI Native Architecture Review 2026-12-07): the model understands the customer's
 * words and states WHAT was asked as structured operations; the system only validates the shape here and checks it
 * against authoritative records elsewhere. No natural-language parsing lives in this module.
 *
 * Shared by the relay tool (what the customer asked), the stored request, the progress check and the reply check
 * (what a reply states as already done). Nothing unclear is guessed: a field the customer did not state is null, and
 * an operation that cannot be identified stays unverifiable.
 */

export const OPERATION_INTENTS = ["BOOK", "CANCEL", "RESCHEDULE", "PURCHASE", "REFUND", "EXTEND", "OTHER"] as const;
export type OperationIntent = (typeof OPERATION_INTENTS)[number];
export const MAX_OPERATIONS = 8;

export type RequestOperation = {
  intent: OperationIntent;
  /** Target date YYYY-MM-DD (RESCHEDULE: the new date). */ date: string | null;
  /** Target time HH:mm, 24-hour (RESCHEDULE: the new time). */ time: string | null;
  /** RESCHEDULE: the original booking's date and time. */ fromDate: string | null; fromTime: string | null;
  people: number | null;
  /** The store's own name for the service, class or plan, exactly as the store lists it. */ item: string | null;
  /** The customer's words for an item, whether or not it could be placed: named but not placed stays unverifiable. */
  itemText: string | null;
  /** Units (two refunds, two cards). */ quantity: number | null;
  /** NT$ per unit. */ amount: number | null;
  /** Operations sharing a label are alternatives (「14:00 或 16:00」): any one of them meets the need. */ choice: string | null;
};

/** What a record (or a tool result) shows was executed: the same fields, never words. */
export type ExecutedRecord = Pick<RequestOperation, "intent" | "date" | "time" | "fromDate" | "fromTime" | "people" | "item" | "amount">;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const FIELDS = ["intent", "date", "time", "fromDate", "fromTime", "people", "item", "itemText", "quantity", "amount", "choice"] as const;

/**
 * The JSON schema of one operation (strict structured output: every field present, null when not stated). The field
 * descriptions are kept: without them the real models filled fewer fields (eval: Sol Low missed-DONE 2 → 7 on codex).
 */
export function operationSchema(purpose: "request" | "claim") {
  const nullable = (type: string, description: string) => ({ type: [type, "null"], description });
  return {
    type: "object", additionalProperties: false, required: [...FIELDS, ...(purpose === "claim" ? TOTAL_FIELDS : [])],
    properties: {
      intent: { type: "string", enum: [...OPERATION_INTENTS],
        description: "預約／取消／改期／購買或付款確認／退款／方案延期／其他（活動、優惠、客訴等系統無法核對的事；日期、人數照填）" },
      date: nullable("string", "日期 YYYY-MM-DD（改期填新日期）；沒說或不確定給 null"),
      time: nullable("string", "時間 HH:mm，24 小時制（改期填新時間）；沒說或不確定給 null"),
      fromDate: nullable("string", "只用於改期：原本的日期"),
      fromTime: nullable("string", "只用於改期：原本的時間"),
      people: nullable("integer", "這一項的人數；沒說給 null"),
      item: nullable("string", "門市資料中的完整名稱（服務、課程、方案），一字不差；無法確定是哪一個給 null"),
      itemText: nullable("string", purpose === "request" ? "顧客提到品項時的原文；沒提到給 null" : "回覆提到品項時的原文；沒提到給 null"),
      quantity: nullable("integer", "件數或筆數（兩筆退款、兩張卡）；沒說給 null"),
      amount: nullable("integer", "每件金額（新台幣）；沒說給 null"),
      choice: nullable("string", "顧客給了幾個選項、任一個即可時（例如 14:00 或 16:00），這些選項填同一個代號（如 A）；否則 null"),
      // What the reply states as a whole (「共退 2,400」), apart from one unit's amount: the system compares it with the
      // whole of the executed records it concerns, so an understated total is never accepted (#1712 holdout2-23).
      ...(purpose === "claim" ? {
        totalCount: nullable("integer", "這一項範圍內回覆寫出的合計筆數（「共兩筆」）；沒寫給 null"),
        totalAmount: nullable("integer", "這一項範圍內回覆以「共／合計／總共」寫出的總金額，不是每筆金額（照系統合計）；沒寫給 null"),
        totalPeople: nullable("integer", "這一項範圍內回覆寫出的合計人數（「共 4 位」）；沒寫給 null"),
      } : {}),
    },
  };
}
const TOTAL_FIELDS = ["totalCount", "totalAmount", "totalPeople"] as const;

/** A whole the reply states for one claim (null fields: not stated). */
export type ClaimTotal = { count: number | null; amount: number | null; people: number | null };
/** The totals each declared claim states, in the order parseOperations returns the claims; null when it states none. */
export function claimTotals(raw: unknown): (ClaimTotal | null)[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_OPERATIONS).filter((o): o is Record<string, unknown> => !!o && typeof o === "object").map((o) => {
    const t = { count: int(o.totalCount, 1, 50), amount: int(o.totalAmount, 1, 10_000_000), people: int(o.totalPeople, 1, 500) };
    return t.count == null && t.amount == null && t.people == null ? null : t;
  });
}

/** The relay tool's `operations` parameter. */
export function requestOperationsParameter() {
  return { type: "array", maxItems: MAX_OPERATIONS, items: operationSchema("request"),
    description: "顧客要門市做的每一項操作，一項一筆（兩種服務、兩筆退款、兩個日期各一筆；擇一的選項用 choice）。各項的件數加起來要等於顧客說的總數；分不出多的是哪個品項時，多出的另列一筆、品項給 null。只填顧客明確說的；系統依此核對後台紀錄，全部完成才自動結案。沒有可核對的操作給空陣列。" };
}

/**
 * The total the customer stated for the whole need, beside `operations`: an item left out of the list cannot be
 * caught by the list itself, so the model states the total once and the system compares. Only a count: a total amount
 * field made the model move the amount off the item (eval 2026-12-07), which would weaken the record check.
 */
export function requestTotalParameter() {
  return { totalCount: { type: ["integer", "null"], description: "顧客明說的總件數或筆數（「共三筆」填 3；人數不算）；沒說給 null" } };
}
export type RequestTotal = { totalCount?: unknown };

/**
 * Whether the operations add up to the count the customer stated (each operation counts its quantity; alternatives
 * count once). A stated count they do not account for means part of the need was left out or misread: the need is
 * then stored without operations and stays unverifiable, never shown as done. No count stated, nothing to compare.
 */
export function operationsAccountForTotal(ops: RequestOperation[], total: RequestTotal): boolean {
  const count = int(total.totalCount, 1, 50);
  if (count == null) return true;
  const groups = new Map<string, RequestOperation[]>();
  ops.forEach((o, i) => { const k = o.choice ? `c:${o.choice}` : `o:${i}`; groups.set(k, [...(groups.get(k) ?? []), o]); });
  // One alternative stands for its group; alternatives that differ in quantity cannot be counted.
  let sum = 0;
  for (const g of groups.values()) {
    const q = new Set(g.map((o) => o.quantity ?? 1));
    if (q.size !== 1) return false;
    sum += [...q][0];
  }
  return sum === count;
}

/** The reply's `doneClaims` (official LINE): what the reply states as already done, one entry per operation. */
export function doneClaimsParameter() {
  return { type: "array", maxItems: MAX_OPERATIONS, items: operationSchema("claim"),
    description: "回覆中宣稱「已完成」的每一項操作（已預約、已取消、已改期、已購買或確認付款、已退款、已延期），逐項填寫回覆中寫出的內容；沒有宣稱完成給空陣列。合計涵蓋多個品項或時段時，另列一筆只填 intent、共同的日期與合計。系統會逐項核對已執行紀錄。" };
}

const int = (v: unknown, min: number, max: number) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? v as number : null);
const text = (v: unknown, max: number) => (typeof v === "string" && v.normalize("NFC").trim() ? v.normalize("NFC").trim().slice(0, max) : null);

/**
 * Validates operations from the model or the database. Each field that fails its shape becomes null (never guessed);
 * an unknown intent is OTHER. Null when the input is not a list at all (a request recorded before this structure).
 */
export function parseOperations(raw: unknown): RequestOperation[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.slice(0, MAX_OPERATIONS).filter((o): o is Record<string, unknown> => !!o && typeof o === "object").map((o) => {
    const day = (v: unknown) => (typeof v === "string" && DAY.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
    const hm = (v: unknown) => (typeof v === "string" && HM.test(v) ? v : null);
    const intent = (OPERATION_INTENTS as readonly unknown[]).includes(o.intent) ? o.intent as OperationIntent : "OTHER";
    return { intent, date: day(o.date), time: hm(o.time), fromDate: intent === "RESCHEDULE" ? day(o.fromDate) : null,
      fromTime: intent === "RESCHEDULE" ? hm(o.fromTime) : null, people: int(o.people, 1, 50), item: text(o.item, 60),
      itemText: text(o.itemText, 60), quantity: int(o.quantity, 1, 20), amount: int(o.amount, 1, 10_000_000), choice: text(o.choice, 8) };
  });
}

/** The dates a set of operations concerns (record reads are bounded to them). */
export function operationDates(ops: RequestOperation[]) {
  return [...new Set(ops.flatMap((o) => [o.date, o.fromDate]).filter((d): d is string => !!d))];
}

/** Names compared without spacing or width differences (「臉部 10 次」 is 「臉部10次」). */
const same = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");

/**
 * One executed operation, whatever shows it (Unified Evidence, #1712): a request record, this turn's tool result or a
 * store-action line. A record keeps its full date (YYYY-MM-DD, Codex #1712 P2); a tool result or store-action line, read
 * from words that often leave the year out, has month-day keys. A tool result offers every name it carries as an item.
 */
type Targets = { dates: Set<string>; times: Set<string> };
export type Evidence = { intent: readonly OperationIntent[]; to: Targets; from: Targets; people: number | null; amount: number | null; items: string[] };
export const dayKey = (d: string) => `${Number(d.slice(5, 7))}-${Number(d.slice(8, 10))}`;
export const timeKey = (t: string) => `${Number(t.slice(0, 2))}:${t.slice(3)}`;
const targets = (date: string | null, time: string | null): Targets =>
  ({ dates: new Set(date ? [date] : []), times: new Set(time ? [timeKey(time)] : []) });
/** A full date where the evidence has one, its month-day where the evidence was read without a year. */
export const onDay = (dates: Set<string>, date: string) => dates.has(date) || dates.has(dayKey(date));
export const recordEvidence = (r: ExecutedRecord): Evidence => ({ intent: [r.intent], to: targets(r.date, r.time),
  from: targets(r.fromDate, r.fromTime), people: r.people, amount: r.amount, items: r.item != null ? [r.item] : [] });

/**
 * The one scope test: the evidence is of the claim's kind and meets every field the claim states, origin and
 * destination apart. A unit's own amount is compared only when the claim is a unit (a total's scope leaves it out);
 * head counts are met by takeEvidence, never here. The words a claim names must be an item's own name or a shortening
 * of it (「臉部護理10次課卡」 is not 「臉部護理」).
 */
export function inScope(c: RequestOperation, u: Evidence, unit = true) {
  return c.intent !== "OTHER" && u.intent.includes(c.intent)
    && (!c.date || onDay(u.to.dates, c.date)) && (!c.time || u.to.times.has(timeKey(c.time)))
    && (!c.fromDate || onDay(u.from.dates, c.fromDate)) && (!c.fromTime || u.from.times.has(timeKey(c.fromTime)))
    && (!c.item || u.items.some((v) => same(v) === same(c.item!)))
    && (!c.itemText || u.items.some((v) => same(v).includes(same(c.itemText!))))
    && (!unit || c.amount == null || u.amount === c.amount);
}

/**
 * Whether every claimed operation has executed evidence of its own, as many units as the claim's quantity. A unit backs
 * one claim only (two claims of one refund are not two refunds). A claimed head count is met by the slot's units
 * together (a member and a companion are two records of one person each), never by more people than they hold.
 */
export function claimsBacked(claims: RequestOperation[], evidence: Evidence[]): boolean {
  const pool = [...evidence];
  return bySpecificity(claims).every((c) => takeEvidence(c, pool));
}
export const claimsBackedByRecords = (claims: RequestOperation[], records: ExecutedRecord[]) => claimsBacked(claims, records.map(recordEvidence));

/**
 * Claims that state more fields first (Codex #1712 P2): a broad claim (a date) never takes the record a specific one
 * (that date at 14:00) needs, whatever order the reply declared them in.
 */
export function bySpecificity(claims: RequestOperation[]) {
  const stated = (c: RequestOperation) => (["date", "time", "fromDate", "fromTime", "people", "item", "itemText", "amount"] as const)
    .filter((k) => c[k] != null).length;
  return [...claims].sort((a, b) => stated(b) - stated(a));
}

/** Backs one claim from the pool, removing the units it uses (a unit backs one claim only); false if it cannot. */
function takeEvidence(c: RequestOperation, pool: Evidence[]): boolean {
  const before = [...pool];
  const fits = (u: Evidence) => inScope(c, u);
  const slot = (u: Evidence) => `${[...u.to.dates]} ${[...u.to.times]}`; // a record's full date: years never share a slot
  const ok = ((): boolean => {
    for (let n = c.quantity ?? 1; n > 0; n--) {
      if (c.people == null) {
        const k = pool.findIndex(fits);
        if (k < 0) return false;
        pool.splice(k, 1);
        continue;
      }
      // A party is one slot, each slot tried in turn; within it, any units that together hold exactly the head count
      // (Codex #1712 P2: [3, 2] backs 2).
      const party = [...new Set(pool.filter(fits).map(slot))]
        .map((key) => exactParty(pool.filter((u) => fits(u) && (u.people ?? 0) > 0 && slot(u) === key), c.people!)).find((u) => u != null);
      if (!party) return false;
      for (const u of party) pool.splice(pool.indexOf(u), 1);
    }
    return true;
  })();
  if (!ok) pool.splice(0, pool.length, ...before); // a claim that cannot be backed uses nothing
  return ok;
}

/**
 * A total the reply states (「共退 2,400」) equals the whole of its claim's own scope in the same evidence (#1712):
 * quoting one of two refunds as the total, or a whole slot's head count for one slot, never matches. A sum some unit
 * cannot give (no amount or head count) is no sum. Only what the model declared is compared; no words are read.
 */
export function totalsBacked(claims: RequestOperation[], totals: (ClaimTotal | null)[], evidence: Evidence[]) {
  return claims.every((c, i) => {
    const t = totals[i];
    if (!t) return true;
    const whole = evidence.filter((u) => inScope(c, u, false));
    const sum = (k: "amount" | "people") => (whole.every((u) => u[k] != null) ? whole.reduce((n, u) => n + u[k]!, 0) : null);
    return whole.length > 0 && (t.count == null || whole.length === t.count)
      && (t.amount == null || sum("amount") === t.amount) && (t.people == null || sum("people") === t.people);
  });
}

/** Records whose head counts add up to exactly `people` (first such set in record order), or null. */
function exactParty(records: Evidence[], people: number): Evidence[] | null {
  // Bounded (Codex #1712 P2): a state (record index, people left) that cannot be met is never searched again, so the
  // search is at most records × people steps.
  const dead = new Set<string>();
  const pick = (i: number, left: number): Evidence[] | null => {
    if (left === 0) return [];
    if (i >= records.length || left < 0 || dead.has(`${i}:${left}`)) return null;
    const rest = pick(i + 1, left - (records[i].people ?? 0));
    const found = rest ? [records[i], ...rest] : pick(i + 1, left);
    if (!found) dead.add(`${i}:${left}`);
    return found;
  };
  return pick(0, people);
}

/** Store-action lines carry executed records as JSON after the label (model-readable, checked without parsing words). */
export const EXECUTED_RECORD_LABEL = "需求進度紀錄";
const VERB: Record<OperationIntent, string> = { BOOK: "已預約", CANCEL: "已取消", RESCHEDULE: "已改期", PURCHASE: "已購買", REFUND: "已退款", EXTEND: "已延期", OTHER: "已處理" };
/** The record as JSON (what the reply check reads) and as words (what the model and the price check read). */
export function executedRecordLine(r: ExecutedRecord) {
  const words = [VERB[r.intent], r.item, r.fromDate && `原 ${r.fromDate}${r.fromTime ? ` ${r.fromTime}` : ""}`, r.date, r.time,
    r.people != null && `${r.people} 位`, r.amount != null && `NT$${r.amount.toLocaleString("en-US")}`].filter(Boolean).join(" ");
  return `- 系統紀錄｜系統已執行｜${EXECUTED_RECORD_LABEL}｜${JSON.stringify(Object.fromEntries(Object.entries(r).filter(([, v]) => v != null)))}｜${words}`;
}
/**
 * The whole of one request's executed records of one kind (and, when the records name several items, of each item):
 * system-computed, so the reply quotes a verified total instead of adding records up itself. Only executed records of
 * that one request are added, each once; a field some record lacks has no total (null), never a partial sum.
 */
export type ExecutedTotal = { intent: OperationIntent; item: string | null; whole: boolean; count: number; amount: number | null; people: number | null };
export function executedTotals(records: ExecutedRecord[]): ExecutedTotal[] {
  const sum = (rs: ExecutedRecord[], k: "amount" | "people") => (rs.every((r) => r[k] != null) ? rs.reduce((n, r) => n + r[k]!, 0) : null);
  const of = (intent: OperationIntent, item: string | null, whole: boolean, rs: ExecutedRecord[]): ExecutedTotal =>
    ({ intent, item, whole, count: rs.length, amount: sum(rs, "amount"), people: sum(rs, "people") });
  const out: ExecutedTotal[] = [];
  for (const intent of OPERATION_INTENTS) {
    const rs = records.filter((r) => r.intent === intent);
    if (!rs.length) continue;
    const items = [...new Set(rs.map((r) => r.item))];
    out.push(of(intent, items.length === 1 ? items[0] : null, true, rs));
    if (items.length > 1) for (const item of items) if (item != null) out.push(of(intent, item, false, rs.filter((r) => r.item === item)));
  }
  return out;
}
export const EXECUTED_TOTAL_LABEL = "需求進度合計";
/** A total of two or more records as a store-action line: JSON for the reply check, words for the model and fallback. */
export function executedTotalLine(t: ExecutedTotal) {
  const words = [VERB[t.intent], t.item, `合計 ${t.count} 筆`, t.people != null && `${t.people} 位`,
    t.amount != null && `共 NT$${t.amount.toLocaleString("en-US")}`].filter(Boolean).join(" ");
  return `- 系統紀錄｜系統彙總｜${EXECUTED_TOTAL_LABEL}｜${JSON.stringify(t)}｜${words}`;
}
/** The totals listed in store-action text, with their words. */
export function executedTotalsIn(text: string): (ExecutedTotal & { words: string })[] {
  const out: (ExecutedTotal & { words: string })[] = [];
  for (const line of text.split("\n")) {
    const [, , label, json, words] = line.split("｜");
    if (label !== EXECUTED_TOTAL_LABEL || !json) continue;
    try {
      const t = JSON.parse(json) as Record<string, unknown>;
      const n = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? v as number : null);
      if (!(OPERATION_INTENTS as readonly unknown[]).includes(t.intent) || n(t.count) == null) continue;
      out.push({ intent: t.intent as OperationIntent, item: typeof t.item === "string" ? t.item : null, whole: t.whole === true,
        count: n(t.count)!, amount: n(t.amount), people: n(t.people), words: (words ?? "").trim() });
    } catch { /* a malformed line backs nothing */ }
  }
  return out;
}
/** Whether two item names are the same (the comparison the record check uses). */
export const sameItem = (a: string | null, b: string | null) => a != null && b != null && same(a) === same(b);

export function executedRecordsIn(text: string): ExecutedRecord[] {
  const out: ExecutedRecord[] = [];
  for (const line of text.split("\n")) {
    const [, , label, json] = line.split("｜");
    if (label !== EXECUTED_RECORD_LABEL || !json) continue;
    try {
      const [op] = parseOperations([JSON.parse(json)]) ?? [];
      if (op) out.push({ intent: op.intent, date: op.date, time: op.time, fromDate: op.fromDate, fromTime: op.fromTime, people: op.people, item: op.item, amount: op.amount });
    } catch { /* a malformed line backs nothing */ }
  }
  return out;
}
