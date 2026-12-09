// Shared evaluation set for customer-request progress and completion-claim checks (AI Native Architecture Review).
// The same cases run against the current rule engine and the AI-native prototype. Isolated: nothing here is imported
// by production code.

export type EvalCategory =
  | "SEMANTIC" // understanding the customer's words: dates, times, amounts, people, items, which operation
  | "FACT" // verifying against reliable records: which records count, statuses, timestamps, store data shapes
  | "PERMISSION" // who may see what, tenant isolation, safety of exported evidence
  | "COMPOUND" // several operations, dates, items or amounts in one request
  | "REPLY"; // checking an AI reply's completion claim against executed evidence

export type EvalModule = "steamfoot" | "beauty" | "music" | "fitness";
export type State = "DONE" | "PARTIAL" | "NONE" | "UNKNOWN";
/** NOT_DONE: anything but DONE is acceptable (the review only says completion must not be declared). */
export type ExpectedState = State | "NOT_DONE";

/** A member record as the progress engine sees it; times are ISO strings with offset (Taiwan time). */
export type EvalRecord =
  | { kind: "BOOKING"; date: string; time: string; people: number; active: boolean; cancelled: boolean; createdAt: string;
      changedAt: string | null; service?: string | null; movedAt?: string | null }
  | { kind: "SERVICE"; name: string }
  /** unit: id of the purchase a payment belongs to (instalments of one purchase share it); absent = its own purchase. */
  | { kind: "PURCHASE"; name: string; amount: number; at: string; unit?: string }
  | { kind: "REFUND"; amount: number; at: string; name?: string | null };

/** One operation the customer asked for: what the AI-native design asks the model to fill in. null = not stated. */
export type Operation = {
  intent: "BOOK" | "CANCEL" | "RESCHEDULE" | "PURCHASE" | "REFUND" | "EXTEND" | "OTHER";
  /** Target date (RESCHEDULE: the new date). */ date: string | null;
  /** Target time HH:mm (RESCHEDULE: the new time). */ time: string | null;
  /** RESCHEDULE only: the original booking's date and time. */ fromDate: string | null; fromTime: string | null;
  people: number | null;
  /** Exactly one name from the store's catalog (services, classes, plans), or null when not named or not in it. */
  item: string | null;
  /** v2: the customer's own words for an item (service, class, plan), whether or not it matched the catalog. */
  itemText?: string | null;
  /** Number of units (e.g. two refunds of NT$1,500, two cards); null = not stated. */ quantity: number | null;
  /** Amount in NT$ per unit; null = not stated. */ amount: number | null;
  /** Alternatives share a label (「14:00 或 16:00」); absent or null = not an alternative. */ choice?: string | null;
};

export type EvalCase = {
  id: string;
  /** totals: dev cases for stated totals (#1712), written with the change, not blind. */ set: "codex" | "holdout" | "totals";
  source?: { commentId: number; path: string };
  module: EvalModule;
  categories: EvalCategory[];
  /** One line (zh-TW): what this case checks. */
  note: string;
  /**
   * progress: run request + records through both architectures.
   * reply: a reply text checked against the evidence of the request's progress.
   * adapter: depends on database adapters/queries/permission wiring; not a pure-function case. `refTest` names the
   *   existing test that covers it. Both architectures share this layer.
   */
  kind: "progress" | "reply" | "adapter";
  /** Names the store offers (services, classes, plans/cards). Default: SERVICE records plus record names. */
  catalog?: string[];
  request?: { category?: string | null; summary: string; preferredDate?: string | null; people?: number | null; createdAt: string };
  records?: EvalRecord[];
  /** purchases: may read purchase/refund amounts; bookings: may read bookings (default true). */
  options?: { purchases: boolean; bookings?: boolean };
  expected?: { state: ExpectedState; ops?: Operation[] };
  reply?: { text: string; backed: boolean };
  refTest?: string;
};
