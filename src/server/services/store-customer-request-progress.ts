import "server-only";
import { prisma } from "@/lib/db";
import { dayRange, formatTWDateTime, toLocalDateStr } from "@/lib/date-utils";
import { requestNeedStatedAt } from "./store-customer-request-evidence";
import { musicNativeWorkflowEnabled } from "./music-native-workflow";
import { executedRecordLine, executedTotalLine, executedTotals, operationDates, parseOperations, type ExecutedRecord, type RequestOperation } from "./store-customer-request-operations";

/**
 * M3 Closed-loop Intelligence, AI Native (Architecture Review 2026-12-07): the AI states what the customer asked as
 * structured operations when it records the need (store-customer-request-operations); this module only checks each
 * operation against the member's own authoritative records (bookings, purchases, refunds). It never reads the
 * customer's words and never tells the customer anything; closing a fully done request is store-customer-request-autoclose. Shared by every module.
 *
 * Four states:
 * - DONE: records of this member, made after the need was stated and still in effect, fulfil every operation.
 * - PARTIAL: some of it is done (fewer people, the new slot booked while the old one is still there, one of two items).
 * - NONE: the operation is identified but there is no such record yet.
 * - UNKNOWN: the system cannot verify it (no structure recorded, a field it needs is missing, an item named that could
 *   not be placed, no permission to read amounts, or a need of a kind no record shows).
 */
export type RequestProgressState = "DONE" | "PARTIAL" | "NONE" | "UNKNOWN";
export type RequestIntent = "BOOK" | "RESCHEDULE" | "CANCEL" | "PURCHASE" | "REFUND";
export type RequestProgress = { state: RequestProgressState; text: string | null; intent?: RequestIntent;
  /** What the records show was executed for this request (the reply check reads these, never the text). */ executed?: ExecutedRecord[];
  /** A request of several operations: each one's own progress. */ parts?: RequestProgress[] };
export type RequestProgressModule = "steamfoot" | "course" | "beauty";

/** One of the member's own records, already in Taiwan time. `changedAt`: the last change known (null: not recorded).
 * `active`: still in effect; `cancelled`: cancelled itself (a no-show is neither, and never backs a cancellation). */
export type MemberRecord =
  | { kind: "BOOKING"; date: string; time: string; people: number; active: boolean; cancelled: boolean; createdAt: Date; changedAt: Date | null;
      /** The class or service booked (course, beauty); steamfoot has one service. */ service?: string | null;
      /** When the booking itself was moved to this date (its reschedule record); not any later edit. */ movedAt?: Date | null }
  /** A class or service the store offers on the dates asked (course sessions, beauty services). */
  | { kind: "SERVICE"; name: string }
  /** `unit`: the purchase a payment belongs to (instalments of one purchase share it); absent, the record is its own. */
  | { kind: "PURCHASE"; name: string; amount: number; at: Date; unit?: string }
  /** `name`: what was refunded (the purchase, card or service), when the store records it. */
  | { kind: "REFUND"; amount: number; at: Date; name?: string | null };

/** `operations`: as recorded by the relay tool (validated here); absent for a request recorded before the structure. */
export type ProgressRequest = { category?: string | null; summary: string; preferredDate?: string | null; people?: number | null; createdAt: Date;
  history?: unknown; operations?: unknown };

type Booking = Extract<MemberRecord, { kind: "BOOKING" }>;
type OpResult = { state: RequestProgressState; executed: ExecutedRecord[]; text: string | null };
const md = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}`;
const nt = (n: number) => `NT$${n.toLocaleString("en-US")}`;
const named = (item: string | null | undefined) => (item ? `「${item}」` : "");
const slotText = (b: { date: string; time: string; service?: string | null }) => `${md(b.date)} ${b.time}${named(b.service)}`;

/**
 * The progress of one request: its recorded operations checked against the member's records. A request without
 * recorded operations (older requests, or nothing the system can check) is UNKNOWN: the store confirms it itself.
 * Alternatives (same `choice`) are met by any one of them.
 */
export function requestProgress(request: ProgressRequest, records: MemberRecord[], options: { purchases: boolean; bookings?: boolean }): RequestProgress {
  const ops = parseOperations(request.operations);
  if (!ops?.length) return { state: "UNKNOWN", text: null };
  const since = requestNeedStatedAt(request).getTime();
  const used = new Set<MemberRecord>();
  // Alternatives (same choice label) form one need: each is tried on the same records, the best one stands for the
  // group and only its records are taken (one alternative never uses up the record of another). An alternative that
  // cannot be verified outranks one with no record: it may be the one the store did, so the group stays unconfirmed.
  const groups = new Map<string, RequestOperation[]>();
  ops.forEach((op, i) => { const k = op.choice ? `choice:${op.choice}` : `op:${i}`; groups.set(k, [...(groups.get(k) ?? []), op]); });
  const rank: Record<RequestProgressState, number> = { DONE: 3, PARTIAL: 2, UNKNOWN: 1, NONE: 0 };
  const chosen = [...groups.values()].map((group) => {
    const tried = group.map((op) => { const own = new Set(used); return { op, own, ...operationProgress(op, records, options, since, own) }; });
    const best = tried.sort((a, b) => rank[b.state] - rank[a.state])[0];
    best.own.forEach((r) => used.add(r));
    return best;
  });
  const parts: RequestProgress[] = chosen.map((r) => ({ state: r.state, text: r.text, executed: r.executed,
    ...(r.op.intent === "EXTEND" || r.op.intent === "OTHER" ? {} : { intent: r.op.intent }) }));
  const state = combine(parts.map((p) => p.state));
  const text = parts.map((p) => p.text).filter(Boolean).join("；") || null;
  const executed = state === "NONE" || state === "UNKNOWN" ? [] : parts.flatMap((p) => p.executed ?? []);
  return { state, text, executed, ...(parts.length === 1 ? { intent: parts[0].intent } : { parts }) };
}

function combine(states: RequestProgressState[]): RequestProgressState {
  if (states.every((s) => s === "DONE")) return "DONE";
  if (states.some((s) => s === "DONE" || s === "PARTIAL")) return "PARTIAL";
  if (states.every((s) => s === "NONE")) return "NONE";
  return "UNKNOWN";
}

function operationProgress(op: RequestOperation, records: MemberRecord[], options: { purchases: boolean; bookings?: boolean }, since: number,
  used: Set<MemberRecord>): OpResult {
  const unknown: OpResult = { state: "UNKNOWN", executed: [], text: null };
  // A named item the AI could not place in the store's list cannot be verified (never widened to any item).
  if (op.intent === "OTHER" || op.intent === "EXTEND" || (op.itemText && !op.item)) return unknown;
  const after = (d: Date | null | undefined) => !!d && d.getTime() > since;
  const free = records.filter((r) => !used.has(r));
  const take = (rs: MemberRecord[]) => rs.forEach((r) => used.add(r));
  // A receipt brings its whole purchase: one purchase is never split between operations (Codex #1712 P2).
  const wholeUnits = <T extends MemberRecord>(rs: T[]) => {
    const out = new Map<string, MemberRecord[]>();
    rs.forEach((r, i) => {
      const k = r.kind === "PURCHASE" && r.unit ? r.unit : `#${i}`;
      if (!out.has(k)) out.set(k, r.kind === "PURCHASE" && r.unit ? free.filter((x) => x.kind === "PURCHASE" && x.unit === r.unit) : [r]);
    });
    return [...out.values()] as Extract<MemberRecord, { kind: "PURCHASE" | "REFUND" }>[][];
  };
  if (op.intent === "PURCHASE" || op.intent === "REFUND") {
    // Something to check is needed: an item, an amount, or a count (「退款兩筆」); never any purchase at all.
    if (!options.purchases || (!op.item && op.amount == null && op.quantity == null)) return unknown;
    const kind = op.intent;
    const rows = free.filter((r): r is Extract<MemberRecord, { kind: "PURCHASE" | "REFUND" }> => r.kind === kind && after(r.at)
      && (!op.item || r.name === op.item))
      // A purchase fully refunded afterwards (same item and amount) is not a completed purchase.
      .filter((r) => r.kind !== "PURCHASE" || !records.some((x) => x.kind === "REFUND" && x.amount === r.amount && x.name === r.name && x.at > r.at));
    // Instalments of one purchase are one unit, and the unit's total is its amount (Codex #1712 P2: two purchases
    // paid 3,000 + 3,200 each are two purchases of 6,200).
    const units = new Map<string, typeof rows>();
    rows.forEach((r, i) => { const k = r.kind === "PURCHASE" && r.unit ? r.unit : `#${i}`; units.set(k, [...(units.get(k) ?? []), r]); });
    const need = op.quantity ?? 1;
    const got = [...units.values()].filter((u) => op.amount == null || u.reduce((n, r) => n + r.amount, 0) === op.amount).slice(0, need);
    // Payments of the asked amount that are not a whole purchase of it (「分兩期，各 6,000」, or two receipts of one
    // purchase) are shown as they are, never counted as purchases: the operation cannot tell two cards from two
    // instalments, so they stay partial for the store to check (Codex #1712 P2).
    const payments = op.amount != null && got.length < need ? rows.filter((r) => r.amount === op.amount && !got.flat().includes(r)) : [];
    if (payments.length) {
      // Each purchase is still one record, all its payments added up (two receipts of one purchase are one purchase).
      const byUnit = wholeUnits(payments);
      take([...got.flat(), ...byUnit.flat()]);
      const executed = [...got, ...byUnit].map((u) => ({ intent: kind, date: null, time: null, fromDate: null, fromTime: null, people: null,
        item: u[0].name ?? null, amount: u.reduce((n, r) => n + r.amount, 0) }) satisfies ExecutedRecord);
      const verb = kind === "PURCHASE" ? "已購買" : "已退款";
      return { state: "PARTIAL", executed, text: `${executed.map((e) => `${verb}${named(e.item)} ${nt(e.amount!)}`).join("、")}；需求 ${need} 筆、每筆 ${nt(op.amount!)}，請確認` };
    }
    if (!got.length) {
      // Related records that do not meet the need (an unnamed record of the amount, a first instalment): shown as
      // partial progress for the store to check, never as done; their own fields are what a reply may state.
      // Only two kinds count: the asked amount on a record that names no item, and earlier instalments of the named
      // purchase. Another amount is another transaction, not progress on this one.
      const related = free.filter((r): r is Extract<MemberRecord, { kind: "PURCHASE" | "REFUND" }> => r.kind === kind && after(r.at)
        && ((!!op.item && !r.name && r.amount === op.amount) || (kind === "PURCHASE" && !!op.item && r.name === op.item && op.amount != null && r.amount < op.amount)));
      // Instalments without a unit id: payments of the named item adding up to the amount are that one purchase.
      const paid = related.reduce((n, r) => n + r.amount, 0);
      // Payments of different purchases (distinct unit ids) are never one purchase (Codex #1712 P2).
      const oneUnit = new Set(related.map((r) => (r.kind === "PURCHASE" ? r.unit ?? null : null))).size === 1;
      if (kind === "PURCHASE" && op.item && op.amount != null && need === 1 && related.length > 1 && oneUnit && related.every((r) => r.name === op.item) && paid === op.amount) {
        take(related);
        return { state: "DONE", executed: [{ intent: kind, date: null, time: null, fromDate: null, fromTime: null, people: null, item: op.item, amount: paid }],
          text: `已購買${named(op.item)} ${nt(paid)}（分 ${related.length} 筆付款）` };
      }
      if (related.length) {
        // One record per purchase: receipts sharing a purchase id are one purchase (Codex #1712 P2).
        const byUnit = wholeUnits(related);
        take(byUnit.flat());
        const executed = byUnit.map((u) => ({ intent: kind, date: null, time: null, fromDate: null, fromTime: null, people: null,
          item: u[0].name ?? null, amount: u.reduce((n, r) => n + r.amount, 0) }) satisfies ExecutedRecord);
        const verb = kind === "PURCHASE" ? "已購買" : "已退款";
        return { state: "PARTIAL", executed, text: `${executed.map((e) => `${verb}${named(e.item)} ${nt(e.amount!)}`).join("、")}；與需求${named(op.item)}${op.amount != null ? ` ${nt(op.amount)}` : ""}不完全相符，請確認` };
      }
      return { state: "NONE", executed: [], text: `尚無${op.intent === "PURCHASE" ? "購買" : "退款"}${named(op.item)}${op.amount != null ? ` ${nt(op.amount)}` : ""}的紀錄` };
    }
    take(got.flat());
    const executed = got.map((u) => ({ intent: kind, date: null, time: null, fromDate: null, fromTime: null, people: null,
      item: u[0].name ?? null, amount: u.reduce((n, r) => n + r.amount, 0) }) satisfies ExecutedRecord);
    const verb = kind === "PURCHASE" ? "已購買" : "已退款";
    const said = executed.map((e) => `${verb}${named(e.item)} ${nt(e.amount!)}`).join("、");
    return got.length >= need ? { state: "DONE", executed, text: said } : { state: "PARTIAL", executed, text: `${said}；需求 ${need} 筆，紀錄 ${got.length} 筆` };
  }
  if (options.bookings === false || !op.date) return unknown;
  // A stated number of bookings (「訂兩個時段」) needs that many bookings, besides the head count (Codex #1712 P2).
  const units = op.quantity ?? 1;
  const hasServices = records.some((r) => r.kind === "SERVICE" || (r.kind === "BOOKING" && r.service));
  const slot = (b: Booking, date: string | null, time: string | null) => (!date || b.date === date) && (!time || b.time === time)
    && (!op.item || (b.service ? b.service === op.item : !hasServices));
  const bookings = free.filter((r): r is Booking => r.kind === "BOOKING");
  const fresh = (b: Booking) => b.active && !b.cancelled && (after(b.createdAt) || after(b.movedAt));
  const record = (b: Booking, intent: ExecutedRecord["intent"], from?: Booking | { date: string; time: string | null }): ExecutedRecord =>
    ({ intent, date: b.date, time: b.time, fromDate: from?.date ?? null, fromTime: from?.time ?? null, people: b.people, item: b.service ?? null, amount: null });
  if (op.intent === "CANCEL") {
    const targets = bookings.filter((b) => slot(b, op.date, op.time) && !after(b.createdAt));
    // A record without a change time (beauty) counts by its state now; otherwise the cancellation is after the need.
    // Only the cancellations this operation needs: an identical operation keeps the rest (Codex #1712 P2).
    const done: Booking[] = [];
    // A whole slot (no count or head count stated) keeps all its cancellations (Codex #1712 P2).
    const bounded = op.people != null || op.quantity != null;
    for (const b of targets.filter((b) => b.cancelled && (b.changedAt === null || after(b.changedAt)))) {
      if (bounded && done.length >= units && (op.people == null || done.reduce((n, d) => n + d.people, 0) >= op.people)) break;
      done.push(b);
    }
    if (!done.length) return { state: "NONE", executed: [], text: `${md(op.date)}${op.time ? ` ${op.time}` : ""} 的預約尚未取消` };
    take(done);
    const executed = done.map((b) => record(b, "CANCEL"));
    const people = done.reduce((n, b) => n + b.people, 0);
    const said = `已取消 ${done.map(slotText).join("、")} 的預約（${people} 位）`;
    // Anything at the slot not cancelled is left, a no-show included (it is absent, not cancelled; Codex #1712 P2).
    const left = targets.filter((b) => !b.cancelled);
    // A stated count or head count is met by that many cancellations; a whole slot needs nothing left (Codex #1712 P2).
    const full = bounded ? done.length >= units && (op.people == null || people >= op.people) : !left.length;
    return full ? { state: "DONE", executed, text: said } : { state: "PARTIAL", executed, text: `${said}；${op.people != null ? `需求 ${op.people} 位` : "同一天仍有有效預約"}` };
  }
  // BOOK and RESCHEDULE: one slot (date, time, service) holding the stated head count, made or moved after the need.
  const landed = bookings.filter((b) => fresh(b) && slot(b, op.date, op.time));
  if (!landed.length) {
    // A new booking of the same service the same day at another time: progress for the store to check, never the asked slot.
    const sameDay = bookings.filter((b) => fresh(b) && b.date === op.date && (!op.item || (b.service ? b.service === op.item : !hasServices)));
    if (sameDay.length) {
      take(sameDay);
      return { state: "PARTIAL", executed: sameDay.map((b) => record(b, "BOOK")),
        text: `已有 ${sameDay.map((b) => `${slotText(b)}（${b.people} 位）`).join("、")}；與需求 ${md(op.date)}${op.time ? ` ${op.time}` : ""}${named(op.item)} 不同，請確認` };
    }
    return { state: "NONE", executed: [], text: `尚無 ${md(op.date)}${op.time ? ` ${op.time}` : ""}${named(op.item)} 的${op.intent === "BOOK" ? "預約" : "改期"}紀錄` };
  }
  const slots = new Map<string, Booking[]>();
  // One slot is a date and time (a named item is already filtered): a party with different services is one party.
  for (const b of landed) slots.set(`${b.date} ${b.time}`, [...(slots.get(`${b.date} ${b.time}`) ?? []), b]);
  const sum = (bs: Booking[]) => bs.reduce((n, b) => n + b.people, 0);
  // Only the bookings this operation needs (its count and head count): an identical operation keeps the rest (Codex #1712 P2).
  const best: Booking[] = [];
  // One unit: one slot holds the party. Several units (「兩個時段」) may be at different times (Codex #1712 P2).
  const ranked = [...slots.values()].sort((a, b) => sum(b) - sum(a));
  for (const b of units > 1 ? ranked.flat() : ranked[0]) {
    if (best.length >= units && (op.people == null || sum(best) >= op.people)) break;
    best.push(b);
  }
  take(best);
  const enough = best.length >= units && (op.people == null || sum(best) >= op.people);
  // Each slot with its own head count (Codex #1712 P2): two one-person bookings are not one two-person booking.
  const chosen = new Map<string, Booking[]>();
  for (const b of best) chosen.set(`${b.date} ${b.time}`, [...(chosen.get(`${b.date} ${b.time}`) ?? []), b]);
  const booked = [...chosen.values()].map((g) => `${new Set(g.map((b) => b.service ?? "")).size === 1 ? slotText(g[0]) : `${md(g[0].date)} ${g[0].time}`}（${sum(g)} 位）`).join("、");
  if (op.intent === "BOOK") {
    const executed = best.map((b) => record(b, "BOOK"));
    return enough ? { state: "DONE", executed, text: `已安排 ${booked}` } : { state: "PARTIAL", executed, text: `已安排 ${booked}；需求${units > 1 ? ` ${units} 筆` : ""}${op.people != null ? ` ${op.people} 位` : ""}` };
  }
  // RESCHEDULE: the original slot must be released too (moved in place, or the original booking no longer in effect).
  const moved = best.some((b) => after(b.movedAt));
  const atOrigin = (b: Booking) => !!op.fromDate && b.date === op.fromDate && (!op.fromTime || b.time === op.fromTime)
    && (!op.item || !b.service || b.service === op.item);
  const origin = bookings.filter((b) => atOrigin(b) && !after(b.createdAt));
  // A booking made again at the origin after the need keeps it taken (Codex #1712 P2).
  const retaken = bookings.some((b) => atOrigin(b) && after(b.createdAt) && b.active && !b.cancelled);
  // The requested original must be released (Codex #1712 P2): while a booking is still active at the stated origin, a
  // different booking moved into the new slot is not this move, unless the move is of part of a party (a head count
  // stated) and the original booking itself was changed after the need (fewer people stay). With no booking left at
  // the origin (moved in place, or no origin stated), the move into the new slot is the evidence.
  const released = !retaken && (origin.length > 0
    ? origin.every((b) => !b.active || b.cancelled) || (moved && op.people != null && origin.some((b) => after(b.changedAt)))
    : moved);
  const from = op.fromDate ? { date: op.fromDate, time: op.fromTime } : undefined;
  if (released && enough) return { state: "DONE", executed: best.map((b) => record(b, "RESCHEDULE", from)),
    text: `已改到 ${booked}${from ? `，原 ${md(from.date)}${from.time ? ` ${from.time}` : ""} 已釋出` : ""}` };
  // The new slot alone is a booking, not yet a move.
  return { state: "PARTIAL", executed: best.map((b) => record(b, "BOOK")),
    text: `已安排 ${booked}${!enough ? `；需求 ${op.people} 位` : ""}${released ? "" : `；${from ? `原 ${md(from.date)}${from.time ? ` ${from.time}` : ""} 的預約仍有效或無法確認` : "無法確認原預約已釋出"}`}` };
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
        select: { id: true, bookingDate: true, slotTime: true, people: true, bookingStatus: true, createdAt: true, updatedAt: true, customerRescheduledAt: true }, take: 50,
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
    // A store-side move (back office, or the AI under the store's authorization) is recorded in the operation audit with
    // where it moved to: the latest such move to the booking's current date and time is when it moved there.
    const storeMoves = bookings.length ? await database.auditLog.findMany({
      where: { storeId, targetType: "Booking", targetId: { in: bookings.map((b) => b.id) }, action: { in: ["UPDATE", "AUTO_AI_RESCHEDULE"] }, createdAt: { gt: since } },
      select: { targetId: true, afterJson: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 100,
    }) : [];
    const storeMovedAt = (b: (typeof bookings)[number]) => {
      const date = b.bookingDate.toISOString().slice(0, 10);
      return storeMoves.find((m) => {
        const to = m.afterJson as { date?: unknown; time?: unknown } | null;
        return m.targetId === b.id && to?.date === date && to?.time === b.slotTime;
      })?.createdAt ?? null;
    };
    for (const b of bookings) {
      const moves = [b.customerRescheduledAt, storeMovedAt(b)].filter((d): d is Date => !!d);
      out.push({ kind: "BOOKING", date: b.bookingDate.toISOString().slice(0, 10), time: b.slotTime, people: b.people,
        active: !["CANCELLED", "NO_SHOW"].includes(b.bookingStatus), cancelled: b.bookingStatus === "CANCELLED", createdAt: b.createdAt, changedAt: b.updatedAt,
        movedAt: moves.length ? new Date(Math.max(...moves.map((d) => d.getTime()))) : null });
    }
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
 * Fail-closed: any read error for a member means no progress for that member's requests. A steamfoot plan extension
 * (or a request recorded before operations existed) is read from the store-action evidence instead.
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
  // The store-action evidence (operation audit) answers what operations cannot: a plan extension, or an older request.
  const legacyOnes = open.filter((r) => { const ops = parseOperations(r.operations); return !ops || (ops.length === 1 && ops[0].intent === "EXTEND"); });
  const legacy = module === "steamfoot" && viewer.bookings !== false && legacyOnes.length
    ? await import("./store-customer-request-evidence").then((m) => m.customerRequestClosureEvidence(storeId, legacyOnes, database, now, viewer)).catch(() => new Map<string, string>())
    : new Map<string, string>();
  for (const r of legacyOnes) { const done = legacy.get(r.id); if (done) result.set(r.id, { state: "DONE", text: done }); }
  const byCustomer = new Map<string, ProgressCandidate[]>();
  for (const r of open) if (!legacyOnes.includes(r)) byCustomer.set(r.customerId!, [...(byCustomer.get(r.customerId!) ?? []), r]);
  await Promise.all([...byCustomer].map(async ([customerId, list]) => {
    const dates = list.flatMap((r) => operationDates(parseOperations(r.operations) ?? []));
    const since = new Date(Math.min(...list.map((r) => requestNeedStatedAt(r).getTime())));
    let records: MemberRecord[];
    try {
      records = await readMemberRecords({ storeId, module, customerId, dates, since, purchases: money, database });
    } catch { return; }
    for (const r of list) {
      const progress = requestProgress(r, records, { purchases: money, bookings: viewer.bookings });
      if (progress.state !== "UNKNOWN") result.set(r.id, progress);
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

/**
 * The executed records of the requests' progress as store-action lines (structured JSON after the label), so a reply
 * stating what the store did is checked against them without reading words. Several requests met by the same record
 * list it as often as one request needs it, never once per request (one refund never reads as two).
 */
export function progressActionLines(progress: Iterable<RequestProgress>) {
  const most = new Map<string, number>();
  const totals = new Set<string>();
  for (const p of progress) {
    const own = new Map<string, number>();
    for (const e of p.executed ?? []) { const line = executedRecordLine(e); own.set(line, (own.get(line) ?? 0) + 1); }
    for (const [l, n] of own) most.set(l, Math.max(most.get(l) ?? 0, n));
    // #1712: the verified whole of each kind of this request's executed records (two or more), so the reply quotes it.
    for (const t of executedTotals(p.executed ?? [])) if (t.count >= 2) totals.add(executedTotalLine(t));
  }
  return [...[...most].flatMap(([l, n]) => Array.from({ length: n }, () => l)), ...totals];
}
