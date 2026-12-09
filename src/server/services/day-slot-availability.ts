import "server-only";
import { prisma } from "@/lib/db";
import { getNowTaipeiHHmm, toLocalDateStr } from "@/lib/date-utils";
import { PENDING_STATUSES } from "@/lib/booking-constants";
import { isStoreBookable } from "@/lib/store-operating-status";
import { applySlotOverrides, loadDayBusinessHoursContext } from "@/lib/business-hours-resolver";
import { steamBookingTimeLeft } from "@/lib/steam-customer-booking-cutoff";
import type { SlotAvailability } from "@/types";

/**
 * Steamfoot day availability after authorization: business rules, slot
 * overrides, capacity minus pending bookings, duty linkage and, for the
 * customer view, the booking window and cut-off. Shared by fetchDaySlots and
 * the store AI tools so both always apply the same rules. Callers must have
 * already authorized the store; this reads no personal data.
 */
export async function computeDaySlots(
  storeId: string,
  date: string,
  options: { customer: boolean; allowPast: boolean },
): Promise<{ slots: SlotAvailability[] }> {
  const allowPast = options.allowPast;
  if (!(await isStoreBookable(storeId))) return { slots: [] };

  const ctx = await loadDayBusinessHoursContext(storeId, date);

  if (ctx.rule.closed) return { slots: [] };

  const resolvedSlots = applySlotOverrides(ctx.rule, ctx.slotOverrides);
  if (resolvedSlots.length === 0) return { slots: [] };

  const { isDutySchedulingEnabled } = await import("@/lib/shop-config");
  const dutyFeatureInUse = await isDutySchedulingEnabled(storeId);

  const [existingBookings, dutySlots, bookingWindowConfig] = await Promise.all([
    prisma.booking.groupBy({
      by: ["slotTime"],
      where: {
        bookingDate: ctx.dateObj,
        bookingStatus: { in: [...PENDING_STATUSES] },
        storeId,
      },
      _sum: { people: true },
    }),
    dutyFeatureInUse
      ? prisma.dutyAssignment.findMany({
          where: { storeId, date: ctx.dateObj },
          select: { slotTime: true },
          distinct: ["slotTime"],
        })
      : Promise.resolve([]),
    options.customer
      ? prisma.shopConfig.findUnique({
          where: { storeId },
          select: { bookableUntilDate: true, bookingOpensAt: true, bookingWindowDays: true, customerBookingLeadMinutes: true },
        })
      : Promise.resolve(null),
  ]);

  const bookedMap = new Map(existingBookings.map((b) => [b.slotTime, b._sum.people ?? 0]));
  const dutySlotSet = new Set(dutySlots.map((d) => d.slotTime));

  const todayStr = toLocalDateStr();
  const isToday = date === todayStr;
  const nowHHmm = isToday ? getNowTaipeiHHmm() : null;

  const now = Date.now();
  const result: SlotAvailability[] = [];
  for (const s of resolvedSlots) {
    if (!s.isEnabled) continue;
    if (options.customer) {
      const { isCustomerSlotWithinBookingWindow } = await import("@/lib/shop-config");
      if (!isCustomerSlotWithinBookingWindow(date, s.startTime, bookingWindowConfig)) continue;
    }
    const booked = bookedMap.get(s.startTime) ?? 0;
    const isPast = options.customer ? steamBookingTimeLeft(date, s.startTime, now, 0) < 0 : isToday && nowHHmm !== null && s.startTime <= nowHHmm;
    const bookingTimeLeftMs = options.customer ? steamBookingTimeLeft(date, s.startTime, now, bookingWindowConfig?.customerBookingLeadMinutes) : undefined;
    result.push({
      startTime: s.startTime,
      capacity: s.capacity,
      bookedCount: booked,
      available: (isPast && !allowPast) || (bookingTimeLeftMs !== undefined && bookingTimeLeftMs < 0) ? 0 : Math.max(0, s.capacity - booked),
      isEnabled: true,
      isPast,
      ...(bookingTimeLeftMs !== undefined && { bookingTimeLeftMs }),
    });
  }

  result.sort((a, b) => a.startTime.localeCompare(b.startTime));

  if (dutyFeatureInUse) {
    return { slots: result.filter((s) => dutySlotSet.has(s.startTime)) };
  }
  return { slots: result };
}
