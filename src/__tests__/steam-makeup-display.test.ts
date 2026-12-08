import { describe, expect, it } from 'vitest';
import { steamMakeupProgress } from '@/lib/steam-makeup-progress';
import { walletPlanProgress } from '@/lib/wallet-plan-progress';
import { steamDisplayFixture, type DisplayOutcome } from './fixtures/steam-makeup-display';

const project = (outcomes: DisplayOutcome[]) => {
  const { wallet } = steamDisplayFixture(outcomes);
  const before = structuredClone(wallet);
  const progress = walletPlanProgress(wallet);
  expect(wallet).toEqual(before);
  expect(progress.available).toBe(true);
  if (!progress.available) throw Error('Expected available grid');
  expect(progress.total).toBe(22);
  expect(progress.completed).toHaveLength(outcomes.length);
  expect(wallet.remainingSessions).toBe(22 - outcomes.length);
  expect(progress.completed.every(row => row.date === '2026-07-07T00:00:00.000Z' && row.usageKind === 'NO_SHOW')).toBe(true);
  return progress.completed.sort((a, b) => a.id.localeCompare(b.id));
};

describe('display-only per-cell counts from the same native original booking', () => {
  it.each([
    { outcomes: ['UNARRANGED'], states: [undefined] },
    { outcomes: ['SCHEDULED'], states: ['SCHEDULED'] },
    { outcomes: ['COMPLETED'], states: ['COMPLETED'] },
    { outcomes: ['UNARRANGED', 'UNARRANGED'], states: [undefined, undefined] },
    { outcomes: ['UNARRANGED', 'SCHEDULED'], states: ['SCHEDULED', undefined] },
    { outcomes: ['UNARRANGED', 'COMPLETED'], states: ['COMPLETED', undefined] },
    { outcomes: ['SCHEDULED', 'COMPLETED'], states: ['COMPLETED', 'SCHEDULED'] },
    { outcomes: ['COMPLETED', 'COMPLETED'], states: ['COMPLETED', 'COMPLETED'] },
    { outcomes: ['SCHEDULED', 'UNARRANGED', 'COMPLETED'], states: ['COMPLETED', 'SCHEDULED', undefined] },
    { outcomes: ['UNARRANGED', 'SCHEDULED', 'COMPLETED', 'SCHEDULED'], states: ['COMPLETED', 'SCHEDULED', 'SCHEDULED', undefined] },
    { outcomes: ['COMPLETED', 'COMPLETED', 'COMPLETED', 'COMPLETED'], states: ['COMPLETED', 'COMPLETED', 'COMPLETED', 'COMPLETED'] },
    { outcomes: ['CANCELLED', 'SCHEDULED'], states: ['SCHEDULED', undefined] },
    { outcomes: ['NO_SHOW', 'COMPLETED'], states: ['COMPLETED', undefined] },
    { outcomes: ['COMPLETED', 'SCHEDULED', 'NO_SHOW', 'UNARRANGED'], states: ['COMPLETED', 'SCHEDULED', undefined, undefined] },
  ] as { outcomes: DisplayOutcome[]; states: (string | undefined)[] }[])('$outcomes => $states, original date/count/balance unchanged', ({ outcomes, states }) => {
    const rows = project(outcomes);
    expect(rows.map(row => row.makeup?.state)).toEqual(states);
    // Every cell retains the entire genuine source set; no coupon-to-cell link.
    expect(rows.every(row => JSON.stringify(row.makeup?.records) === JSON.stringify(rows[0].makeup?.records))).toBe(true);
    if (outcomes.length > 1) expect(rows[0].makeup?.group).toEqual({ total: outcomes.length,
      completed: outcomes.filter(x => x === 'COMPLETED').length,
      scheduled: outcomes.filter(x => x === 'SCHEDULED').length,
      noShow: outcomes.filter(x => x === 'NO_SHOW').length,
      unarranged: outcomes.filter(x => ['UNARRANGED', 'CANCELLED'].includes(x)).length });
  });

  it('never calls a used credit unarranged, including a cancelled but not released or orphaned legacy credit', () => {
    const { source } = steamDisplayFixture(['CANCELLED', 'UNARRANGED']);
    source.generatedCredits[0].isUsed = true;
    expect(steamMakeupProgress(source, 2, 0)?.group).toEqual({ total: 2, completed: 0, scheduled: 0, noShow: 0, unarranged: 1 });
    source.generatedCredits[0].usedBooking = null; source.generatedCredits[0].bookingLink = null;
    expect(steamMakeupProgress(source, 2, 0)?.group?.unarranged).toBe(1);
    source.generatedCredits[0].isUsed = false;
    expect(steamMakeupProgress(source, 2, 0)?.group?.unarranged).toBe(2);
  });

  it('stabilizes the same cell IDs across reordered session/coupon results and isolated sibling source groups', () => {
    const { wallet, source } = steamDisplayFixture(['SCHEDULED', 'UNARRANGED', 'COMPLETED']);
    const map = () => {
      const result = walletPlanProgress(wallet);
      if (!result.available) throw Error('grid');
      return Object.fromEntries(result.completed.map(row => [row.id, row.makeup?.state]));
    };
    const before = map();
    wallet.sessions.reverse(); source.generatedCredits.reverse();
    expect(map()).toEqual(before);
    const sibling = steamDisplayFixture(['COMPLETED']);
    sibling.source.id = 'sibling'; sibling.source.generatedCredits[0].originalBookingId = 'sibling';
    wallet.sessions.find(row => row.status === 'AVAILABLE')!.status = 'COMPLETED';
    const added = wallet.sessions.find(row => row.status === 'COMPLETED' && !row.booking)!;
    added.booking = sibling.source; added.completedAt = new Date('2026-07-07T04:00Z'); wallet.remainingSessions--;
    expect(Object.fromEntries(Object.entries(map()).filter(([id]) => id in before))).toEqual(before);
  });

  it('counts a two-person makeup booking once per native credit, without double counting its legacy link', () => {
    const { source, wallet } = steamDisplayFixture(['SCHEDULED', 'SCHEDULED', 'UNARRANGED']);
    const batch = source.generatedCredits[0].bookingLink!.booking;
    batch.people = 2;
    source.generatedCredits[1].bookingLink!.booking = batch;
    const states = () => {
      const p = walletPlanProgress(wallet); if (!p.available) throw Error('grid');
      return p.completed.map(row => row.makeup?.state);
    };
    expect(states()).toEqual(['SCHEDULED', 'SCHEDULED', undefined]);
    batch.bookingStatus = 'COMPLETED';
    expect(states()).toEqual(['COMPLETED', 'COMPLETED', undefined]);
    batch.attendedPeople = 1;
    expect(states()).toEqual([undefined, undefined, undefined]); // no guessed per-source attendance
  });

  it('cancels, rebooks, completes and corrects attendance without changing ledger rows or guessing personal identity', () => {
    const { source, wallet } = steamDisplayFixture(['UNARRANGED', 'SCHEDULED']);
    const credit = source.generatedCredits[1], target = credit.bookingLink!.booking;
    const states = () => {
      const p = walletPlanProgress(wallet); if (!p.available) throw Error('grid');
      return p.completed.sort((a, b) => a.id.localeCompare(b.id)).map(row => row.makeup?.state);
    };
    expect(states()).toEqual(['SCHEDULED', undefined]);
    target.bookingStatus = 'CANCELLED'; credit.isUsed = false;
    expect(states()).toEqual([undefined, undefined]);
    credit.bookingLink = null;
    expect(states()).toEqual([undefined, undefined]);
    credit.bookingLink = { storeId: source.storeId, customerId: source.customerId, booking: target };
    target.bookingStatus = 'CONFIRMED'; credit.isUsed = true;
    expect(states()).toEqual(['SCHEDULED', undefined]);
    target.bookingStatus = 'COMPLETED';
    expect(states()).toEqual(['COMPLETED', undefined]);
    target.bookingStatus = 'NO_SHOW';
    expect(states()).toEqual([undefined, undefined]);
    source.bookingStatus = 'COMPLETED';
    expect(states()).toEqual([undefined, undefined]);
    expect(wallet.sessions.filter(row => row.status === 'COMPLETED')).toHaveLength(2);
    expect(wallet.remainingSessions).toBe(20);
  });

  it.each(['split-wallet', 'wrong-store', 'wrong-customer', 'legacy-conflict', 'partial-attendance', 'credit-count'] as const)('retains conservative protection for %s', kind => {
    const { source } = steamDisplayFixture(['SCHEDULED', 'COMPLETED']);
    let slots = 2;
    if (kind === 'split-wallet') slots = 1;
    if (kind === 'wrong-store') source.generatedCredits[0].storeId = 'foreign';
    if (kind === 'wrong-customer') source.generatedCredits[0].customerId = 'foreign';
    if (kind === 'legacy-conflict') source.generatedCredits[0].usedBooking = { ...source.generatedCredits[0].usedBooking!, id: 'different' };
    if (kind === 'partial-attendance') { source.generatedCredits[1].bookingLink!.booking.people = 2; source.generatedCredits[1].bookingLink!.booking.attendedPeople = 1; }
    if (kind === 'credit-count') source.people = 3;
    expect(steamMakeupProgress(source, slots, 0)?.state).toBeUndefined();
    expect(steamMakeupProgress(source, slots, 0)?.group).toBeUndefined();
  });
});
