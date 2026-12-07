import 'server-only';
import type { Prisma } from '../../../generated/course-client';
import type { MakeupProgress, MakeupRecord } from '@/lib/plan-usage-progress';

type Source = { id: string; customerId: string | null; cardId: string | null; status: string; absenceKind: string | null };
const prefixes = ['no-show-makeup:', 'music-leave-makeup:', 'yjy-pilot-makeup:'];
/** Read only; accepts the caller's client or existing transaction.
 * Native request keys encode the source booking ID; they are not display names.
 * Do not follow guessed dates, names, notes, or unrelated customer cards. */
export async function readCourseProgressMakeups(tx: Prisma.TransactionClient, storeId: string, bookings: Source[]) {
  const sources = bookings.filter(b => b.customerId && (b.status === 'NO_SHOW' || b.status === 'CANCELLED' && b.absenceKind === 'STUDENT_LEAVE'));
  const result = new Map<string, MakeupProgress>();
  if (!sources.length) return result;
  const coupons = await tx.coursePointCard.findMany({
    where: { storeId, requestKey: { in: sources.flatMap(b => prefixes.map(prefix => prefix + b.id)) } },
    select: { id: true, storeId: true, requestKey: true, members: { select: { customerId: true } } },
  });
  const sourceById = new Map(sources.map(b => [b.id, b]));
  const couponSources = new Map(coupons.flatMap(c => {
    const prefix = prefixes.find(prefix => c.requestKey.startsWith(prefix));
    const source = prefix ? sourceById.get(c.requestKey.slice(prefix.length)) : undefined;
    return source && c.storeId === storeId && c.members.length === 1 && c.members[0].customerId === source.customerId
      ? [[c.id, { source }] as const] : [];
  }));
  const children = await tx.courseBooking.findMany({
    where: { storeId, customerId: { in: [...new Set(sources.map(b => b.customerId!))] }, OR: [
      { makeupForBookingId: { in: sources.map(b => b.id) } }, { cardId: { in: [...couponSources.keys()] } },
    ] },
    select: { id: true, storeId: true, customerId: true, cardId: true, makeupForBookingId: true, status: true, absenceKind: true,
      session: { select: { startsAt: true, cancelledAt: true } } },
    take: 40001,
  });
  // Overflow cannot prove the unique current reservation. Keep original labels.
  if (children.length > 40000) return result;
  const grouped = new Map<string, typeof children>();
  for (const child of children) {
    const coupon = child.cardId ? couponSources.get(child.cardId) : undefined;
    const source = child.makeupForBookingId ? sourceById.get(child.makeupForBookingId) : coupon?.source;
    if (!source || child.storeId !== storeId || child.customerId !== source.customerId) continue;
    if (coupon && coupon.source.id !== source.id) continue;
    if (!coupon && child.cardId !== source.cardId) continue;
    const rows = grouped.get(source.id) ?? [];
    rows.push(child);
    grouped.set(source.id, rows);
  }
  for (const source of sources) {
    const linked = grouped.get(source.id) ?? [];
    if (!linked.length) continue;
    const records: MakeupRecord[] = linked.map(child => {
      // Closing a right prevents future use; it does not cancel an existing
      // booking. Only the native booking/session status proves cancellation.
      const status: MakeupRecord['status'] = child.session.cancelledAt ? 'CANCELLED'
        : child.status === 'ATTENDED' ? 'COMPLETED'
        : child.status === 'RESERVED' ? 'SCHEDULED'
        : child.status === 'NO_SHOW' ? 'NO_SHOW'
        : child.absenceKind === 'STUDENT_LEAVE' ? 'LEAVE' : 'CANCELLED';
      return { id: child.id, date: child.session.startsAt.toISOString(), status };
    }).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const live = records.filter(r => r.status !== 'CANCELLED' && r.status !== 'LEAVE');
    const state = live.length === 1 && (live[0].status === 'COMPLETED' || live[0].status === 'SCHEDULED') ? live[0].status : undefined;
    result.set(source.id, { ...(state ? { state } : {}), records });
  }
  return result;
}
