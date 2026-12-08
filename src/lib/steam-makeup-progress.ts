import type { Prisma } from '@prisma/client';
import { parseTaipeiDateTime } from './date-utils';
import type { MakeupProgress, MakeupRecord } from './plan-usage-progress';

const targetSelect = { id: true, storeId: true, customerId: true, bookingDate: true, slotTime: true, bookingStatus: true, isMakeup: true, people: true, attendedPeople: true } satisfies Prisma.BookingSelect;
/** Use the native credit link, retaining the legacy single-credit relation. */
export const steamProgressBookingSelect = {
  ...targetSelect,
  generatedCredits: { take: 2001, select: {
    id: true, storeId: true, customerId: true, originalBookingId: true, isUsed: true,
    usedBooking: { select: targetSelect },
    bookingLink: { select: { storeId: true, customerId: true, booking: { select: targetSelect } } },
  } },
} satisfies Prisma.BookingSelect;
export type SteamProgressBooking = Prisma.BookingGetPayload<{ select: typeof steamProgressBookingSelect }>;

/** Multiple people share a booking, but credits do not identify WalletSession IDs.
 * A display index apportions proven counts only; it never identifies a credit
 * or person with a WalletSession. All cells retain the same actual sources. */
export function steamMakeupProgress(source: SteamProgressBooking, slotCount: number, displayIndex?: number): MakeupProgress | undefined {
  const credits = source.generatedCredits ?? [];
  if (source.bookingStatus !== 'NO_SHOW' || source.isMakeup || !credits.length || credits.length > 2000) return;
  if (credits.some(c => c.storeId !== source.storeId || c.customerId !== source.customerId || c.originalBookingId !== source.id)) return;
  const records: MakeupRecord[] = [];
  for (const credit of credits) {
    const link = credit.bookingLink;
    if (link && (link.storeId !== source.storeId || link.customerId !== source.customerId)) return;
    const target = link?.booking ?? credit.usedBooking;
    if (!target) continue;
    if (link && credit.usedBooking && target.id !== credit.usedBooking.id) return;
    if (target.storeId !== source.storeId || target.customerId !== source.customerId || !target.isMakeup) return;
    if (!credit.isUsed && target.bookingStatus !== 'CANCELLED') return;
    const status: MakeupRecord['status'] = target.bookingStatus === 'CANCELLED' ? 'CANCELLED'
      : target.bookingStatus === 'COMPLETED' ? target.attendedPeople == null || target.attendedPeople === target.people ? 'COMPLETED' : 'PARTIAL'
      : ['PENDING', 'CONFIRMED'].includes(target.bookingStatus) ? 'SCHEDULED' : 'NO_SHOW';
    // bookingDate is a date-only field; keep the actual slot time in Taipei.
    const time = /^\d{2}:\d{2}:00$/.test(target.slotTime) ? target.slotTime.slice(0, 5) : target.slotTime;
    const date = parseTaipeiDateTime(target.bookingDate.toISOString().slice(0, 10), time);
    if (!date) return;
    records.push({ id: `${credit.id}:${target.id}`, date: date.toISOString(), status });
  }
  const provenGroup = credits.length === source.people && slotCount === source.people;
  // Stable original-cell order is supplied by the caller, independently of
  // coupon/query ordering. Do not infer counts from ambiguous partial attendance.
  if (provenGroup && typeof displayIndex === 'number' && Number.isInteger(displayIndex) && displayIndex >= 0 && displayIndex < slotCount && !records.some(r => r.status === 'PARTIAL')) {
    const completed = records.filter(r => r.status === 'COMPLETED').length;
    const scheduled = records.filter(r => r.status === 'SCHEDULED').length;
    const noShow = records.filter(r => r.status === 'NO_SHOW').length;
    // A used credit remains consumed after a makeup NO_SHOW. Only the native
    // unused flag proves an unarranged (including cancelled/released) right.
    const unarranged = credits.filter(c => !c.isUsed).length;
    const state = displayIndex < completed ? 'COMPLETED' : displayIndex < completed + scheduled ? 'SCHEDULED' : undefined;
    return { ...(state ? { state } : {}), records, ...(slotCount > 1 ? { group: { total: slotCount, scheduled, completed, noShow, unarranged } } : {}) };
  }
  const completeGroup = provenGroup && records.length === credits.length;
  const state = completeGroup && records.every(r => r.status === 'COMPLETED') ? 'COMPLETED'
    : completeGroup && records.every(r => r.status === 'COMPLETED' || r.status === 'SCHEDULED') ? 'SCHEDULED' : undefined;
  return { ...(state ? { state } : {}), records };
}
