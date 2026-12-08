import { checkedPlanProgress, unavailablePlanProgress, type PlanUsageDate, type MakeupProgress } from './plan-usage-progress';
import { steamMakeupProgress, type SteamProgressBooking } from './steam-makeup-progress';
type Session = { makeup?: MakeupProgress; id: string; status: string; completedAt: Date | null; voidedAt: Date | null; booking: { bookingDate: Date; bookingStatus?: string; id?: string; generatedCredits?: SteamProgressBooking['generatedCredits'] } | null };
/** Steam's per-session ledger is authoritative, including manual backfills and voids. */
export function walletPlanProgress(wallet: { storeId?:string; customerId?:string; totalSessions: number; remainingSessions: number; sessions: Session[] }) {
  if (wallet.sessions.length !== wallet.totalSessions) return unavailablePlanProgress();
  const completed: PlanUsageDate[] = [], voided: PlanUsageDate[] = [];
  const slots = new Map<string, string[]>();
  for (const row of wallet.sessions) {
    const booking = row.booking as SteamProgressBooking | null;
    if (row.status === 'COMPLETED' && booking?.id) slots.set(booking.id, [...(slots.get(booking.id) ?? []), row.id]);
  }
  for (const ids of slots.values()) ids.sort((a, b) => a.localeCompare(b));
  for (const row of wallet.sessions) {
    const used = row.status === 'COMPLETED' || row.status === 'BACKFILLED';
    const date = row.status === 'VOIDED' ? row.voidedAt : row.status === 'BACKFILLED' ? row.completedAt : row.booking?.bookingDate ?? row.completedAt;
    if ((used || row.status === 'VOIDED') && (!date || !Number.isFinite(date.getTime()))) return unavailablePlanProgress();
    const source = row.booking as SteamProgressBooking | null;
    if (source?.generatedCredits && (wallet.storeId && source.storeId !== wallet.storeId || wallet.customerId && source.customerId !== wallet.customerId)) return unavailablePlanProgress();
    const ids = source?.id ? slots.get(source.id) ?? [] : [];
    const makeup = row.status === 'COMPLETED' && source?.bookingStatus === 'NO_SHOW' ? row.makeup ?? (source.generatedCredits ? steamMakeupProgress(source, ids.length, ids.indexOf(row.id)) : undefined) : undefined;
    if (used || row.status === 'VOIDED') (used ? completed : voided).push({ id: row.id, date: date!.toISOString(), ...(makeup ? { makeup } : {}), ...(used&&row.status==='COMPLETED'&&row.booking?.bookingStatus==='NO_SHOW'?{usageKind:'NO_SHOW' as const}:{}) });
    else if (row.status !== 'AVAILABLE' && row.status !== 'RESERVED') return unavailablePlanProgress();
  }
  return checkedPlanProgress(wallet.totalSessions, wallet.remainingSessions, completed, voided);
}
