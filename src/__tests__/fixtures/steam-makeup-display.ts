import type { SteamProgressBooking } from '@/lib/steam-makeup-progress';

export type DisplayOutcome = 'UNARRANGED' | 'SCHEDULED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
/** Synthetic original group. IDs deliberately differ from coupon order. */
export function steamDisplayFixture(outcomes: DisplayOutcome[]) {
  const source: SteamProgressBooking = {
    id: 'synthetic-source', storeId: 'synthetic-store', customerId: 'synthetic-customer',
    bookingDate: new Date('2026-07-07'), slotTime: '16:00', bookingStatus: 'NO_SHOW',
    isMakeup: false, people: outcomes.length, attendedPeople: null,
    generatedCredits: outcomes.map((outcome, index) => {
      const target = outcome === 'UNARRANGED' ? null : {
        id: `synthetic-target-${index}`, storeId: 'synthetic-store', customerId: 'synthetic-customer',
        bookingDate: new Date('2026-07-14'), slotTime: '11:00',
        bookingStatus: outcome === 'SCHEDULED' ? 'PENDING' as const : outcome,
        isMakeup: true, people: 1, attendedPeople: null,
      };
      return { id: `synthetic-credit-${index}`, storeId: 'synthetic-store', customerId: 'synthetic-customer',
        originalBookingId: 'synthetic-source', isUsed: outcome !== 'UNARRANGED' && outcome !== 'CANCELLED',
        usedBooking: index === 0 ? target : null,
        bookingLink: target ? { storeId: 'synthetic-store', customerId: 'synthetic-customer', booking: target } : null };
    }),
  };
  const wallet = {
    storeId: source.storeId, customerId: source.customerId, totalSessions: 22, remainingSessions: 22 - outcomes.length,
    sessions: Array.from({ length: 22 }, (_, index) => ({
      id: `synthetic-slot-${String(index + 1).padStart(2, '0')}`,
      status: index < outcomes.length ? 'COMPLETED' : 'AVAILABLE',
      completedAt: index < outcomes.length ? new Date('2026-07-07T04:00Z') : null, voidedAt: null,
      booking: index < outcomes.length ? source : null,
    })),
  };
  return { source, wallet };
}
