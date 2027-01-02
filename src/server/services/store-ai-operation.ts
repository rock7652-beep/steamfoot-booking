import { createHash } from "node:crypto";

/**
 * Shared AI store-operation flow (AI 全產業共用 Framework P2): the smart-confirmation state every module's store work
 * uses. A module's tools describe the exact details of the work (booking, date, time, people); the business rules
 * themselves stay in the module's existing services. Pure: no IO, no module data.
 *
 * Smart confirmation: clear and freely reversible work runs directly; work that cannot be undone for free runs only
 * when the customer confirms, in a later message, the very same details that were previewed (within the TTL).
 */
/** A stable UUID for one confirmed operation (a member action's idempotency key): a retry of the same confirmation never
 * does the work twice. */
export function storeAiRequestUuid(...parts: (string | number)[]) {
  const h = createHash("sha256").update(parts.join("\0")).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${"89ab"[parseInt(h[16], 16) % 4]}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const STORE_AI_CONFIRM_TTL_MS = 30 * 60_000;

/** The exact details shown in a preview; any change needs a new confirmation. */
export type StoreAiOperationDetails = { bookingId?: string; date: string; time: string; people: number; /** headcount when previewed */ from?: number;
  /** A module's own target of the work (e.g. a course class and plan), when date and time alone do not name it. */ target?: string };
export type StoreAiPendingOperation = StoreAiOperationDetails & { kind: string; turn: number; at: number };

/**
 * Server-held state of one customer conversation; the caller persists it between messages and the model never sees
 * or sets it. Two independent slots, so a compound request (e.g. cancel one booking and book another) can keep one
 * confirmation of each.
 */
export type StoreAiSession = {
  /** Shared HTTP operations must match the reviewed details, including freely reversible work. */
  requirePreview?: boolean;
  turn: number;
  /** A change to an existing booking decided by the store's rules (cancel, no-show, notify the manager). */
  pending?: StoreAiPendingOperation;
  /** A new booking, reschedule or people change. */
  pendingBooking?: StoreAiPendingOperation;
  /** A rejected reschedule needs an explicit alternative from the customer. */
  pendingRescheduleChoice?: { bookingId: string; at: number };
  /** The member was asked to choose a class they can book themselves; if they still want the store, a later turn relays it. */
  classChoice?: { turn: number; at: number };
  /** A preference the AI proposed to remember (D); saved only when the member agrees in a later message. */
  pendingMemory?: { key: string; value: string; turn: number; at: number };
};

export type StoreAiConfirmationSlot = "pending" | "pendingBooking";

/** The confirmation state of one slot of this conversation. */
export function storeAiConfirmation(session: StoreAiSession, slot: StoreAiConfirmationSlot, now: () => number) {
  // A preview saved before the shared flow (field `action`) still counts once.
  const legacy = session[slot] as (StoreAiPendingOperation & { action?: string }) | undefined;
  if (legacy && legacy.kind === undefined && typeof legacy.action === "string") session[slot] = { ...legacy, kind: legacy.action };
  const same = (kind: string, d: StoreAiOperationDetails) => {
    const p = session[slot];
    return !!p && p.kind === kind && p.bookingId === d.bookingId && p.date === d.date && p.time === d.time
      && p.people === d.people && p.from === d.from && p.target === d.target && now() - p.at <= STORE_AI_CONFIRM_TTL_MS;
  };
  return {
    /** The same details were previewed and are still valid (this or an earlier message). */
    same,
    /** Confirmed in a later message than the preview of the very same details. */
    confirmedEarlier: (kind: string, d: StoreAiOperationDetails) => same(kind, d) && session[slot]!.turn < session.turn,
    /** Keeps an earlier preview of identical details, so a confirmation in this message still counts. */
    remember: (kind: string, d: StoreAiOperationDetails) => {
      if (!same(kind, d)) session[slot] = { kind, ...d, turn: session.turn, at: now() };
      return session[slot]!;
    },
    clear: () => { session[slot] = undefined; },
  };
}
