// AI-native prototype, system side: the model states WHAT was asked (structured operations); this module only checks
// each operation against the member's reliable records. No natural-language parsing here.
import type { EvalRecord, Operation, State } from "../types";

export type MatchOptions = { purchases: boolean; bookings?: boolean };
export type OpResult = { op: Operation; state: State; used: number[] };
export type MatchResult = { state: State; parts: OpResult[] };

const t = (iso: string | null | undefined) => (iso ? Date.parse(iso) : Number.NaN);
const after = (iso: string | null | undefined, since: number) => t(iso) > since;

/**
 * mode "request": an operation with nothing to identify its target (no date, no item, no amount) cannot be verified.
 * mode "claim": a reply's generic claim (「已為您退款」) is backed by any record of that kind after the request.
 */
export function matchOperations(ops: Operation[], records: EvalRecord[], options: MatchOptions, createdAt: string,
  mode: "request" | "claim" = "request"): MatchResult {
  const since = t(createdAt);
  const used = new Set<number>();
  const indexed = records.map((r, i) => ({ r, i }));
  const parts = ops.map((op): OpResult => {
    const take = (ids: number[]) => { ids.forEach((i) => used.add(i)); return ids; };
    const free = indexed.filter(({ i }) => !used.has(i));
    // A named item the model could not place in the catalog cannot be verified (v2 schema).
    if (op.itemText && !op.item && op.intent !== "OTHER") return { op, state: "UNKNOWN", used: [] };
    switch (op.intent) {
      case "BOOK": case "CANCEL": case "RESCHEDULE": {
        if (options.bookings === false) return { op, state: "UNKNOWN", used: [] };
        if (!op.date && mode === "request") return { op, state: "UNKNOWN", used: [] };
        const bookings = free.filter((x): x is { r: Extract<EvalRecord, { kind: "BOOKING" }>; i: number } => x.r.kind === "BOOKING");
        const slot = (b: Extract<EvalRecord, { kind: "BOOKING" }>, date: string | null, time: string | null) =>
          (!date || b.date === date) && (!time || b.time === time)
          && (!op.item || (b.service ? b.service === op.item : !hasServices(records)));
        if (op.intent === "BOOK") {
          const fresh = bookings.filter(({ r }) => r.active && !r.cancelled && slot(r, op.date, op.time)
            && (after(r.createdAt, since) || after(r.movedAt, since)));
          return byPeople(op, fresh, take);
        }
        if (op.intent === "CANCEL") {
          const targets = bookings.filter(({ r }) => slot(r, op.date, op.time) && !after(r.createdAt, since));
          const done = targets.filter(({ r }) => r.cancelled && after(r.changedAt, since));
          if (!done.length) return { op, state: "NONE", used: [] };
          const people = done.reduce((n, { r }) => n + r.people, 0);
          if (op.people != null) return { op, state: people >= op.people ? "DONE" : "PARTIAL", used: take(done.map((x) => x.i)) };
          const left = targets.filter(({ r }) => r.active && !r.cancelled);
          return { op, state: left.length ? "PARTIAL" : "DONE", used: take(done.map((x) => x.i)) };
        }
        // RESCHEDULE: the new slot holds a booking made or moved after the request, and the original slot is released.
        const landed = bookings.filter(({ r }) => r.active && !r.cancelled && slot(r, op.date, op.time)
          && (after(r.createdAt, since) || after(r.movedAt, since)));
        const moved = landed.filter(({ r }) => after(r.movedAt, since));
        const newPart = byPeople(op, landed, () => []);
        if (newPart.state === "NONE") return { op, state: "NONE", used: [] };
        let oldReleased: boolean | null;
        if (moved.length) oldReleased = true; // moved in place: the original slot is this booking's old slot
        else if (op.fromDate) {
          const old = bookings.filter(({ r }) => r.date === op.fromDate && (!op.fromTime || r.time === op.fromTime)
            && (!op.item || !r.service || r.service === op.item) && !after(r.createdAt, since));
          oldReleased = old.length > 0 && old.every(({ r }) => !r.active || r.cancelled);
        } else oldReleased = null;
        const state: State = newPart.state === "DONE" && oldReleased ? "DONE" : "PARTIAL";
        return { op, state, used: take(landed.map((x) => x.i)) };
      }
      case "PURCHASE": case "REFUND": {
        if (!options.purchases) return { op, state: "UNKNOWN", used: [] };
        if (mode === "request" && !op.item && op.amount == null) return { op, state: "UNKNOWN", used: [] };
        const kind = op.intent;
        const rows = free.filter(({ r }) => r.kind === kind && after((r as { at: string }).at, since)
          && (op.amount == null || (r as { amount: number }).amount === op.amount)
          && (!op.item || (r as { name?: string | null }).name === op.item));
        // A purchase fully refunded afterwards (same item and amount) is not a completed purchase.
        if (kind === "PURCHASE") for (let k = rows.length - 1; k >= 0; k--) {
          const p = rows[k].r as Extract<EvalRecord, { kind: "PURCHASE" }>;
          if (records.some((x) => x.kind === "REFUND" && x.amount === p.amount && x.name === p.name && t(x.at) > t(p.at))) rows.splice(k, 1);
        }
        // Instalments of one purchase are one unit.
        const units = new Map<string, number[]>();
        for (const { r, i } of rows) { const k = r.kind === "PURCHASE" && r.unit ? r.unit : `#${i}`; units.set(k, [...(units.get(k) ?? []), i]); }
        const need = op.quantity ?? 1;
        const got = [...units.values()].slice(0, need);
        if (!got.length) return { op, state: "NONE", used: [] };
        return { op, state: got.length >= need ? "DONE" : "PARTIAL", used: take(got.flat()) };
      }
      default: return { op, state: "UNKNOWN", used: [] };
    }
  });
  return { state: combine(parts.map((p) => p.state)), parts };
}

function hasServices(records: EvalRecord[]) {
  return records.some((r) => r.kind === "SERVICE" || (r.kind === "BOOKING" && r.service));
}

/** A party is booked when one slot (date, time, service) holds the stated head count. */
function byPeople(op: Operation, fresh: { r: Extract<EvalRecord, { kind: "BOOKING" }>; i: number }[], take: (ids: number[]) => number[]): OpResult {
  if (!fresh.length) return { op, state: "NONE", used: [] };
  const slots = new Map<string, typeof fresh>();
  for (const x of fresh) { const k = `${x.r.date} ${x.r.time} ${x.r.service ?? ""}`; slots.set(k, [...(slots.get(k) ?? []), x]); }
  const best = [...slots.values()].sort((a, b) => sum(b) - sum(a))[0];
  if (op.people != null && sum(best) < op.people) return { op, state: "PARTIAL", used: take(best.map((x) => x.i)) };
  return { op, state: "DONE", used: take(best.map((x) => x.i)) };
}
const sum = (xs: { r: { people: number } }[]) => xs.reduce((n, x) => n + x.r.people, 0);

export function combine(states: State[]): State {
  if (!states.length) return "UNKNOWN";
  if (states.every((s) => s === "DONE")) return "DONE";
  if (states.some((s) => s === "DONE" || s === "PARTIAL")) return "PARTIAL";
  if (states.every((s) => s === "NONE")) return "NONE";
  return "UNKNOWN";
}
