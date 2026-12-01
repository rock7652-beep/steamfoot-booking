/** Kinds of customer needs the store AI relays to the store (shared by every industry module). */
export const CUSTOMER_REQUEST_CATEGORIES = {
  EVENT_SIGNUP: "活動報名",
  PROMOTION: "優惠詢問",
  SPECIAL_REQUEST: "特殊需求",
  REFUND_OR_COMPLAINT: "退費或客訴",
  OTHER: "其他需求",
} as const;
export type CustomerRequestCategory = keyof typeof CUSTOMER_REQUEST_CATEGORIES;

/** Request lifecycle shown in the reminder center. Reading the reminder never completes a request. */
export const CUSTOMER_REQUEST_STATUSES = { PENDING: "待處理", IN_PROGRESS: "處理中", DONE: "已完成" } as const;
export type CustomerRequestStatus = keyof typeof CUSTOMER_REQUEST_STATUSES;
