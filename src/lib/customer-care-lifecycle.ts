export const CARE_REASONS = ["birthday", "trial", "inactive", "cancelled", "low", "expiring"] as const;
export type CareReason = typeof CARE_REASONS[number];
export const CARE_REASON_LABELS: Record<CareReason, string> = {
  birthday: "生日祝福", trial: "體驗關懷", inactive: "回店關懷", cancelled: "取消後關懷", low: "額度關懷", expiring: "到期關懷",
};
export type CareActivity = {
  id: string;
  reason: CareReason;
  year: number | null;
  result: string;
  note: string | null;
  date: string;
  createdAt?: string;
  by: string;
  nextDate: string | null;
};
export type CareDisposition = { state: "pending" | "handled"; label: string };
/** Only the matching reason may defer a reminder. Legacy contacts never dismiss it. */
export function careDisposition(reason: CareReason, year: number, today: string, activity?: CareActivity | null, nextBooking?: string | null): CareDisposition {
  if (reason === "birthday") {
    return activity?.reason === reason && activity.year === year && activity.result === "CONTACTED"
      ? { state: "handled", label: "已祝福" } : { state: "pending", label: "待祝福" };
  }
  // An actual upcoming reservation settles both return reminders; a contact result of BOOKED alone does not.
  if ((reason === "inactive" || reason === "cancelled") && nextBooking) return { state: "handled", label: "已預約" };
  if (activity?.reason === reason && activity.nextDate && activity.nextDate > today)
    return { state: "handled", label: `${activity.nextDate} 再追蹤` };
  return { state: "pending", label: activity?.reason === reason && activity.nextDate ? "追蹤到期" : "待關懷" };
}
/**
 * Existing automatic care messages and the customer's per-type stop choices, shown on care rows.
 * "Sent" only means the message left the system: it is not read, replied to, or a completed contact,
 * so a notice never changes careDisposition.
 */
/** reason: the care reason this notice belongs to (trial care, low balance, plan expiry), when it has one. */
export type CareNotice = { label: string; date: string; at: string; response?: string | null; reason?: CareReason;
  /** Server-only reads (withText): the sent text and the stop choice that covers this notice type. Never sent to the UI. */
  text?: string | null; stopLabel?: string };
export type CareNoticeState = { notices: CareNotice[]; stopped: string[] };
/** Automatic notices from this many days back are shown. */
export const CARE_NOTICE_DAYS = 30;
/**
 * A customer is listed once per tab, under the first matching section (sections come in priority order);
 * the other sections they match stay visible on that row as「另符合」, and each reason keeps its own state.
 */
export function listOncePerCustomer<I extends { customerId: string; state?: string; careReason?: CareReason; alsoReasons?: string[]; alsoCareReasons?: CareReason[] }, S extends { title: string; items: I[] }>(sections: S[], state: "pending" | "handled" | "all"): S[] {
  const first = new Map<string, I & { alsoReasons: string[]; alsoCareReasons: CareReason[] }>();
  return sections.map(section => ({ ...section, items: section.items.filter(item => state === "all" || item.state === state).flatMap(item => {
    const listed = first.get(item.customerId);
    if (listed) {
      if (!listed.alsoReasons.includes(section.title)) listed.alsoReasons.push(section.title);
      if (item.careReason && item.careReason !== listed.careReason && !listed.alsoCareReasons.includes(item.careReason)) listed.alsoCareReasons.push(item.careReason);
      return [];
    }
    const row = { ...item, alsoReasons: [] as string[], alsoCareReasons: [] as CareReason[] };
    first.set(item.customerId, row);
    return [row];
  }) }));
}
/** One contact on a combined row also records the other listed reasons; a birthday greeting stays its own record. */
export function followUpReasons(reason: CareReason, also: CareReason[] = []): CareReason[] {
  if (reason === "birthday") return [reason];
  return [reason, ...also.filter(r => r !== "birthday" && r !== reason)].filter((r, i, all) => all.indexOf(r) === i);
}
