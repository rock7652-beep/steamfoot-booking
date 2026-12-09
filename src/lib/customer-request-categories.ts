/** Kinds of customer needs the store AI relays to the store (shared by every industry module). */
export const CUSTOMER_REQUEST_CATEGORIES = {
  EVENT_SIGNUP: "活動報名",
  PROMOTION: "優惠詢問",
  SPECIAL_REQUEST: "特殊需求",
  REFUND_OR_COMPLAINT: "退費或客訴",
  OTHER: "其他需求",
} as const;
export type CustomerRequestCategory = keyof typeof CUSTOMER_REQUEST_CATEGORIES;

/**
 * A member's login confirmation the system (not the AI) puts in the same reminder center. It is not a customer need:
 * never offered to the AI, never counted as 顧客需求, and its notice never says the AI recorded anything.
 */
export const MEMBER_LOGIN_REVIEW_CATEGORY = "MEMBER_LOGIN_REVIEW";
export const MEMBER_LOGIN_REVIEW_LABEL = "會員登入待核對";
export function customerRequestCategoryLabel(category: string) {
  return category === MEMBER_LOGIN_REVIEW_CATEGORY ? MEMBER_LOGIN_REVIEW_LABEL
    : (CUSTOMER_REQUEST_CATEGORIES as Record<string, string>)[category] ?? "顧客需求";
}

/** Request lifecycle shown in the reminder center. Reading the reminder never completes a request. */
export const CUSTOMER_REQUEST_STATUSES = { PENDING: "待處理", IN_PROGRESS: "處理中", DONE: "已結案" } as const;
export type CustomerRequestStatus = keyof typeof CUSTOMER_REQUEST_STATUSES;

/**
 * How a closed (DONE) request was closed. Stored on the closing status entry of the request's 處理歷程 (history),
 * so the database status stays DONE for both and every open/closed rule is unchanged. An older DONE without one
 * reads as HANDLED.
 */
export const CUSTOMER_REQUEST_OUTCOMES = { HANDLED: "已處理", DISMISSED: "無需處理" } as const;
export type CustomerRequestOutcome = keyof typeof CUSTOMER_REQUEST_OUTCOMES;

type StatusEntry = { kind?: unknown; from?: unknown; to?: unknown; outcome?: unknown };
function lastClosing(history: unknown): StatusEntry | null {
  if (!Array.isArray(history)) return null;
  for (let i = history.length - 1; i >= 0; i--) {
    const e = history[i] as StatusEntry | null;
    if (e && typeof e === "object" && e.kind === "status" && e.to === "DONE") return e;
  }
  return null;
}

/** The outcome of the request's latest closing (only meaningful while the request is DONE). */
export function customerRequestOutcome(history: unknown): CustomerRequestOutcome {
  return lastClosing(history)?.outcome === "DISMISSED" ? "DISMISSED" : "HANDLED";
}

/** 復原: a mistaken closing goes back to the status it was closed from (待處理 or 處理中). */
export function customerRequestRestoreStatus(history: unknown): Exclude<CustomerRequestStatus, "DONE"> {
  return lastClosing(history)?.from === "IN_PROGRESS" ? "IN_PROGRESS" : "PENDING";
}

/** Status label a person reads: a closed request shows how it was closed. */
export function customerRequestStatusLabel(status: CustomerRequestStatus, history: unknown) {
  return status === "DONE" ? CUSTOMER_REQUEST_OUTCOMES[customerRequestOutcome(history)] : CUSTOMER_REQUEST_STATUSES[status];
}
