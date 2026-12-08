"use server";

import { readSteamBookingLeadMinutes, steamStoreBookingTimeLeft } from "@/server/services/steam-booking-cutoff";
import { steamBookingTimeLeft } from "@/lib/steam-customer-booking-cutoff";
import { loadSelectedBookingServices, selectedServicesCoverDate } from "@/server/services/booking-service-selection";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/session";
import { requireCustomerBookingEligibility } from "@/lib/customer-booking-eligibility";
import { parseTaipeiDateTime, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { CUSTOMER_RESCHEDULE_LIMIT, PENDING_STATUSES, STEAM_CUSTOMER_SELF_SERVICE_HOURS } from "@/lib/booking-constants";
import { applySlotOverrides, loadDayBusinessHoursContext } from "@/lib/business-hours-resolver";
import { isDutySchedulingEnabled, resolveBookableUntilDate } from "@/lib/shop-config";
import { isStoreBookable } from "@/lib/store-operating-status";
import { isStoreSubscriptionWriteBlocked } from "@/lib/subscription-guard";
import {
  acquireBookingSlotLocks,
  bookingSlotTimeVariants,
  canonicalizeBookingSlotTime,
} from "@/server/services/booking-slot-lock";
import { revalidateBookingMutation } from "@/lib/booking-route-mutation";
import { storeAuthorizedReschedule } from "@/lib/verified-channel-customer";

const CUSTOMER_RESCHEDULABLE_TYPES = ["PACKAGE_SESSION", "SINGLE", "FIRST_TRIAL"] as const;

type AuthorizedBooking = {
  id: string;
  storeId: string;
  customerId: string;
  bookingDate: Date;
  slotTime: string;
  people: number;
  bookingStatus: string;
  customerRescheduleCount: number;
  bookingType: "PACKAGE_SESSION" | "SINGLE" | "FIRST_TRIAL";
  isMakeup: boolean;
  customerPlanWallet: {
    status: string;
    expiryDate: Date | null;
  } | null;
  walletSessions: Array<{
    wallet: {
      status: string;
      expiryDate: Date | null;
    };
  }>;
};

function startsAt(date: string, slotTime: string): Date | null {
  try {
    return parseTaipeiDateTime(date, canonicalizeBookingSlotTime(slotTime));
  } catch {
    return null;
  }
}

function sameSlotTime(left: string, right: string): boolean {
  try {
    return canonicalizeBookingSlotTime(left) === canonicalizeBookingSlotTime(right);
  } catch {
    return false;
  }
}

function isValidRescheduleDate(date: string): boolean {
  return parseTaipeiDateTime(date, "00:00") !== null;
}

function outsideCutoff(date: string, slotTime: string, now: Date): boolean {
  const value = startsAt(date, slotTime);
  return value !== null && value.getTime() - now.getTime() >= STEAM_CUSTOMER_SELF_SERVICE_HOURS * 3_600_000;
}

/**
 * The cutoff rule for this change. The customer's own rule: the original booking starts at least the self-service hours
 * from now. Under the store's authorization for the AI digital butler (a server-only scope, never a client argument),
 * an original inside the cutoff may move when it has not started yet and the new slot is inside the cutoff too, so the
 * move never turns a late change into a free cancellation. Every other rule (one change, entitlement, capacity, booking
 * lead time, duty, horizon) is unchanged.
 */
function cutoffAllows(
  booking: { id: string; storeId: string; customerId: string },
  original: { date: string; slotTime: string },
  target: { date: string; slotTime: string } | null,
  now: Date,
): boolean {
  if (outsideCutoff(original.date, original.slotTime, now)) return true;
  if (!storeAuthorizedReschedule(booking)) return false;
  const start = startsAt(original.date, original.slotTime);
  if (!start || start.getTime() <= now.getTime()) return false;
  return target === null || !outsideCutoff(target.date, target.slotTime, now);
}

async function loadAuthorizedBooking(bookingId: string): Promise<AuthorizedBooking | null> {
  const user = await requireSession();
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      storeId: true,
      customerId: true,
      bookingDate: true,
      slotTime: true,
      people: true,
      bookingStatus: true,
      bookingType: true,
      isMakeup: true,
      customerPlanWallet: {
        select: { status: true, expiryDate: true },
      },
      walletSessions: {
        where: { status: "RESERVED" },
        select: {
          wallet: { select: { status: true, expiryDate: true } },
        },
      },
      customerRescheduleCount: true,
    },
  });
  if (!booking || !CUSTOMER_RESCHEDULABLE_TYPES.includes(booking.bookingType as (typeof CUSTOMER_RESCHEDULABLE_TYPES)[number])) {
    return null;
  }
  if (user.role !== "CUSTOMER") return null;
  const eligibility = await requireCustomerBookingEligibility(user);
  if (eligibility.customerId !== booking.customerId || eligibility.storeId !== booking.storeId) return null;
  return booking as AuthorizedBooking;
}

async function storeAllowsReschedule(storeId: string): Promise<boolean> {
  const [bookable, blocked] = await Promise.all([
    isStoreBookable(storeId),
    isStoreSubscriptionWriteBlocked(storeId),
  ]);
  return bookable && !blocked;
}

async function storeBookableUntilDate(storeId: string): Promise<string> {
  const config = await prisma.shopConfig.findUnique({
    where: { storeId },
    select: { bookableUntilDate: true },
  });
  return resolveBookableUntilDate(config?.bookableUntilDate);
}

async function storeBookingHorizonAllows(storeId: string, date: string): Promise<boolean> {
  return date <= await storeBookableUntilDate(storeId);
}

function bookingCanReschedule(booking: AuthorizedBooking, now: Date): boolean {
  return (
    PENDING_STATUSES.includes(booking.bookingStatus as (typeof PENDING_STATUSES)[number]) &&
    booking.customerRescheduleCount < CUSTOMER_RESCHEDULE_LIMIT &&
    cutoffAllows(booking, { date: booking.bookingDate.toISOString().slice(0, 10), slotTime: booking.slotTime }, null, now)
  );
}

function entitlementUnavailableReason(
  booking: {
    bookingType: string;
    isMakeup: boolean;
    customerPlanWallet: AuthorizedBooking["customerPlanWallet"];
    walletSessions: AuthorizedBooking["walletSessions"];
  },
  date: string,
): "plan_not_valid_for_date" | "unavailable" | null {
  if (booking.bookingType === "SINGLE" || booking.bookingType === "FIRST_TRIAL") return null;
  // Makeup bookings may consume multiple credits with independent expiry
  // dates. Keep that exceptional flow store-assisted until it has a dedicated
  // multi-credit reschedule contract.
  if (booking.isMakeup) return "unavailable";
  const targetDate = parseTaiwanDateToDbDate(date);
  const reservedWallets = booking.walletSessions.map((session) => session.wallet);
  // Historical bookings may predate WalletSession allocation. In that case,
  // retain the primary-wallet check; current multi-person bookings must prove
  // every actually reserved wallet covers the new service date.
  const wallets = reservedWallets.length > 0
    ? reservedWallets
    : booking.customerPlanWallet
      ? [booking.customerPlanWallet]
      : [];
  if (wallets.length === 0 || wallets.some((wallet) => wallet.status !== "ACTIVE")) {
    return "unavailable";
  }
  return wallets.some((wallet) => wallet.expiryDate && wallet.expiryDate < targetDate)
    ? "plan_not_valid_for_date"
    : null;
}

function entitlementCoversDate(
  booking: Parameters<typeof entitlementUnavailableReason>[0],
  date: string,
): boolean {
  return entitlementUnavailableReason(booking, date) === null;
}

export async function getCustomerBookingRescheduleStatus(bookingId: string) {
  const booking = await loadAuthorizedBooking(bookingId);
  if (!booking) return null;
  const bookingDate = booking.bookingDate.toISOString().slice(0, 10);
  const todayDate = toLocalDateStr();
  const bookableUntilDate = await storeBookableUntilDate(booking.storeId);
  const now = new Date();
  const unavailableReason =
    !PENDING_STATUSES.includes(booking.bookingStatus as (typeof PENDING_STATUSES)[number])
      ? "inactive_booking"
      : booking.customerRescheduleCount >= CUSTOMER_RESCHEDULE_LIMIT
        ? "already_rescheduled"
        : booking.isMakeup
          ? "makeup_booking"
          : !outsideCutoff(bookingDate, booking.slotTime, now)
            ? "inside_cutoff"
            : null;
  return {
    bookingDate,
    todayDate,
    bookableUntilDate,
    slotTime: booking.slotTime,
    bookingStatus: booking.bookingStatus,
    customerRescheduleCount: booking.customerRescheduleCount,
    canReschedule: unavailableReason === null,
    unavailableReason,
  };
}

export type CustomerBookingRescheduleSlotReason =
  | "plan_not_valid_for_date"
  | "no_duty"
  | "fully_booked"
  | "no_open_slots"
  | "unavailable";

export type CustomerBookingRescheduleSlotsResult = {
  slots: string[];
  bookingTimesLeftMs?: Record<string, number>;
  unavailableReason: CustomerBookingRescheduleSlotReason | null;
};

export async function getCustomerBookingRescheduleSlots(
  bookingId: string,
  date: string,
): Promise<CustomerBookingRescheduleSlotsResult> {
  const empty = (unavailableReason: CustomerBookingRescheduleSlotReason): CustomerBookingRescheduleSlotsResult => ({
    slots: [],
    unavailableReason,
  });
  const now = new Date();
  const booking = await loadAuthorizedBooking(bookingId);
  if (
    !booking ||
    !bookingCanReschedule(booking, now) ||
    !isValidRescheduleDate(date) ||
    date < toLocalDateStr(now)
  ) return empty("unavailable");
  const selectedServices = await loadSelectedBookingServices(booking);
  if (!selectedServicesCoverDate(selectedServices, date)) return empty("plan_not_valid_for_date");
  const entitlementReason = entitlementUnavailableReason(booking, date);
  if (entitlementReason) return empty(entitlementReason);
  if (
    !(await storeBookingHorizonAllows(booking.storeId, date)) ||
    !(await storeAllowsReschedule(booking.storeId))
  ) return empty("unavailable");

  const ctx = await loadDayBusinessHoursContext(booking.storeId, date);
  if (ctx.rule.closed) return empty("no_open_slots");
  const candidateSlots = applySlotOverrides(ctx.rule, ctx.slotOverrides)
    .filter((slot) => {
      const canonical = canonicalizeBookingSlotTime(slot.startTime);
      return (
        slot.isEnabled &&
        !(date === booking.bookingDate.toISOString().slice(0, 10) && sameSlotTime(canonical, booking.slotTime))
      );
    });
  if (candidateSlots.length === 0) return empty("no_open_slots");

  const dutyEnabled = await isDutySchedulingEnabled(booking.storeId);
  const [grouped, dutyRows] = await Promise.all([
    prisma.booking.groupBy({
      by: ["slotTime"],
      where: {
        storeId: booking.storeId,
        bookingDate: ctx.dateObj,
        bookingStatus: { in: [...PENDING_STATUSES] },
        NOT: { id: booking.id },
      },
      _sum: { people: true },
    }),
    dutyEnabled
      ? prisma.dutyAssignment.findMany({
          where: { storeId: booking.storeId, date: ctx.dateObj },
          select: { slotTime: true },
          distinct: ["slotTime"],
        })
      : Promise.resolve([]),
  ]);
  const used = new Map<string, number>();
  for (const row of grouped) {
    const canonical = canonicalizeBookingSlotTime(row.slotTime);
    used.set(canonical, (used.get(canonical) ?? 0) + (row._sum.people ?? 0));
  }
  const duty = new Set(dutyRows.map((row) => canonicalizeBookingSlotTime(row.slotTime)));
  const staffedSlots = dutyEnabled
    ? candidateSlots.filter((slot) => {
        const canonical = canonicalizeBookingSlotTime(slot.startTime);
        return duty.has(canonical);
      })
    : candidateSlots;
  if (staffedSlots.length === 0) return empty("no_duty");

  const original = { date: booking.bookingDate.toISOString().slice(0, 10), slotTime: booking.slotTime };
  const slots = staffedSlots
    .filter((slot) => {
      const canonical = canonicalizeBookingSlotTime(slot.startTime);
      return slot.capacity - (used.get(canonical) ?? 0) >= booking.people
        && cutoffAllows(booking, original, { date, slotTime: canonical }, now);
    })
    .map((slot) => canonicalizeBookingSlotTime(slot.startTime));
  const leadMinutes = await readSteamBookingLeadMinutes(booking.storeId);
  return {
    slots,
    bookingTimesLeftMs: Object.fromEntries(slots.map((slot) => [slot, steamBookingTimeLeft(date, slot, Date.now(), leadMinutes)])),
    unavailableReason: slots.length === 0 ? "fully_booked" : null,
  };
}

export async function listCustomerBookingRescheduleSlots(bookingId: string, date: string): Promise<string[]> {
  const { slots, bookingTimesLeftMs } = await getCustomerBookingRescheduleSlots(bookingId, date);
  return slots.filter((slot) => (bookingTimesLeftMs?.[slot] ?? -1) >= 0);
}

export async function rescheduleCustomerBooking(
  bookingId: string,
  date: string,
  slotTime: string,
): Promise<"rescheduled" | "unavailable" | "slot_full" | "slot_closed"> {
  const now = new Date();
  const booking = await loadAuthorizedBooking(bookingId);
  if (
    !booking ||
    !bookingCanReschedule(booking, now) ||
    !isValidRescheduleDate(date) ||
    date < toLocalDateStr(now) ||
    !cutoffAllows(booking, { date: booking.bookingDate.toISOString().slice(0, 10), slotTime: booking.slotTime }, { date, slotTime }, now) ||
    !entitlementCoversDate(booking, date) ||
    !(await storeBookingHorizonAllows(booking.storeId, date)) ||
    (date === booking.bookingDate.toISOString().slice(0, 10) && sameSlotTime(slotTime, booking.slotTime)) ||
    !(await storeAllowsReschedule(booking.storeId))
  ) return "unavailable";

  if (await steamStoreBookingTimeLeft(booking.storeId, date, slotTime) < 0) return "slot_closed";
  if (!selectedServicesCoverDate(await loadSelectedBookingServices(booking), date)) return "unavailable";
  const ctx = await loadDayBusinessHoursContext(booking.storeId, date);
  const slot = ctx.rule.closed
    ? undefined
    : applySlotOverrides(ctx.rule, ctx.slotOverrides).find((item) => item.isEnabled && item.startTime === slotTime);
  if (!slot || !(await storeAllowsReschedule(booking.storeId))) return "unavailable";
  const dutyEnabled = await isDutySchedulingEnabled(booking.storeId);

  try {
    const result = await prisma.$transaction(async (tx) => {
      await acquireBookingSlotLocks(tx, [
        {
          storeId: booking.storeId,
          bookingDate: booking.bookingDate.toISOString().slice(0, 10),
          slotTime: booking.slotTime,
        },
        { storeId: booking.storeId, bookingDate: date, slotTime },
      ]);
      if (process.env.BOOKING_PARTICIPANTS_ENABLED === "true") {
        await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${booking.id} AND "storeId" = ${booking.storeId} FOR UPDATE`;
        if (!selectedServicesCoverDate(await loadSelectedBookingServices(booking, tx), date)) return "unavailable";
      }
      const current = await tx.booking.findUnique({
        where: { id: booking.id },
        select: {
          storeId: true,
          customerId: true,
          bookingType: true,
          isMakeup: true,
          customerPlanWallet: {
            select: { status: true, expiryDate: true },
          },
          walletSessions: {
            where: { status: "RESERVED" },
            select: {
              wallet: { select: { status: true, expiryDate: true } },
            },
          },
          bookingStatus: true,
          customerRescheduleCount: true,
          bookingDate: true,
          slotTime: true,
          people: true,
        },
      });
      if (
        !current ||
        current.storeId !== booking.storeId ||
        current.customerId !== booking.customerId ||
        !CUSTOMER_RESCHEDULABLE_TYPES.includes(current.bookingType as (typeof CUSTOMER_RESCHEDULABLE_TYPES)[number]) ||
        !PENDING_STATUSES.includes(current.bookingStatus as (typeof PENDING_STATUSES)[number]) ||
        current.customerRescheduleCount >= CUSTOMER_RESCHEDULE_LIMIT ||
        current.bookingDate.getTime() !== booking.bookingDate.getTime() ||
        !sameSlotTime(current.slotTime, booking.slotTime) ||
        !entitlementCoversDate(current, date) ||
        (date === current.bookingDate.toISOString().slice(0, 10) && sameSlotTime(slotTime, current.slotTime)) ||
        !cutoffAllows(booking, { date: current.bookingDate.toISOString().slice(0, 10), slotTime: current.slotTime }, { date, slotTime }, now)
      ) return "unavailable";
      const config = await tx.shopConfig.findUnique({
        where: { storeId: booking.storeId },
        select: { bookableUntilDate: true },
      });
      if (date > resolveBookableUntilDate(config?.bookableUntilDate)) return "unavailable";
      if (dutyEnabled) {
        const duty = await tx.dutyAssignment.findFirst({
          where: {
            storeId: booking.storeId,
            date: ctx.dateObj,
            slotTime: { in: bookingSlotTimeVariants(slotTime) },
          },
          select: { id: true },
        });
        if (!duty) return "unavailable";
      }
      const occupied = await tx.booking.aggregate({
        where: {
          storeId: booking.storeId,
          bookingDate: ctx.dateObj,
          slotTime: { in: bookingSlotTimeVariants(slotTime) },
          bookingStatus: { in: [...PENDING_STATUSES] },
          NOT: { id: booking.id },
        },
        _sum: { people: true },
      });
      if ((occupied._sum.people ?? 0) + current.people > slot.capacity) return "slot_full";
      if (await steamStoreBookingTimeLeft(booking.storeId, date, slotTime, tx) < 0) return "slot_closed";
      await tx.booking.update({
        where: { id: booking.id },
        data: {
          originalBookingDate: current.bookingDate,
          originalSlotTime: current.slotTime,
          bookingDate: parseTaiwanDateToDbDate(date),
          slotTime,
          customerRescheduleCount: { increment: 1 },
          customerRescheduledAt: now,
          customerConfirmedAt: null,
        },
      });
      return "rescheduled";
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (result === "rescheduled") {
      revalidateBookingMutation(booking.customerId);
    }
    return result;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return "slot_full";
    throw error;
  }
}
