"use server";
import { steamStoreBookingTimeLeft } from "@/server/services/steam-booking-cutoff";
import { steamBookingTimeLeft, STEAM_SLOT_CLOSED_MESSAGE } from "@/lib/steam-customer-booking-cutoff";
import {addonsPrisma} from '@/lib/addons-db';
import {AppError} from "@/lib/errors";
import {persistCustomerBookingGoods} from "@/server/services/customer-booking-goods";
import {customerBookingGoodsInput} from "@/lib/customer-booking-goods";

import { Prisma } from "@prisma/client";
import { z } from "zod";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db";
import { normalizePhone } from "@/lib/normalize";
import { toLocalDateStr } from "@/lib/date-utils";
import { PENDING_STATUSES } from "@/lib/booking-constants";
import {
  applySlotOverrides,
  enumerateMonthDates,
  loadDayBusinessHoursContext,
  loadMonthBusinessHoursContext,
} from "@/lib/business-hours-resolver";
import { isCustomerSlotWithinBookingWindow } from "@/lib/shop-config";
import {
  checkBookingLimit,
  checkCustomerLimit,
  getTrialSettings,
  isDutySchedulingEnabled,
} from "@/lib/shop-config";
import { isStoreSubscriptionWriteBlocked } from "@/lib/subscription-guard";
import { isStoreBookable } from "@/lib/store-operating-status";
import { notifyManagerOfPublicTrialBooking } from "@/server/services/public-trial-manager-notification";
import { ensureTrialPlan } from "@/server/services/trial-plan";
import { resolveTrialBookingChatLink } from "@/server/services/trial-booking-chat-link";
import { resolvePublicTrialLoginCustomer } from "@/server/services/public-trial-login-customer";
import { resolvePublicTrialLineCustomer } from "@/server/services/public-trial-line-customer";
import { normalizeTrialBookingSource } from "@/lib/trial-booking-source";
import { prepareTrialNotificationSetup, type TrialNotificationSetup } from "@/server/services/trial-notification-binding";
import { bindReferralToCustomer } from "@/server/services/referral-binding";
import {
  createBookingCreatedEvent,
  createRegisterEvent,
} from "@/server/services/referral-events";
import type { SlotAvailability } from "@/types";

const PUBLIC_TRIAL_STORE_SLUGS = ["zhubei", "hsinchu", "taichung", "staging"] as const;
const isPreviewTrialStore = (slug: string) => slug !== "staging" || process.env.VERCEL_ENV === "preview";
type PublicTrialStoreSlug = (typeof PUBLIC_TRIAL_STORE_SLUGS)[number];
const DEFAULT_STORE_SLUG: PublicTrialStoreSlug = "zhubei";
const SYSTEM_PLACEHOLDER_CUSTOMER_NAMES = ["顧客", "LINE 用戶", "Google 用戶", "未命名"];

const InputSchema = z.object({
  sharedGoods:customerBookingGoodsInput.optional(),
  noticeAccepted: z.literal(true, { errorMap: () => ({ message: "請先閱讀並勾選蒸足前須知與貼心提醒。" }) }),
  name: z.string().trim().min(1, "請輸入姓名").max(50).refine(
    (name) => !SYSTEM_PLACEHOLDER_CUSTOMER_NAMES.includes(name),
    "請輸入您的真實姓名",
  ),
  phone: z.string().transform(normalizePhone).pipe(z.string().regex(/^09\d{8}$/, "請輸入正確手機號碼")),
  bookingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slotTime: z.string().regex(/^\d{2}:\d{2}$/),
  people: z.coerce.number().int().min(1, "預約人數至少 1 人").max(2, "單次最多預約 2 人"),
  website: z.string().max(0).optional().default(""),
  entry: z.string().max(512).optional(),
  source: z.string().max(32).optional(),
  lineTrialPilot: z.boolean().optional().default(false),
  storeSlug: z.enum(PUBLIC_TRIAL_STORE_SLUGS).optional().default(DEFAULT_STORE_SLUG),
});

export type PublicTrialDayStatus =
  | "open"
  | "closed"
  | "training"
  | "full"
  | "no_duty"
  | "past"
  | "store_unavailable";

export type PublicTrialCalendarDay = {
  date: string;
  status: PublicTrialDayStatus;
  availableSlots: number;
  hasClosedSlots?: boolean;
};

export type PublicTrialBookingResult =
  | { status: "ok"; bookingId: string; bookingDate: string; slotTime: string; people: number; expectedAmount: number; notificationSetup?: TrialNotificationSetup }
  | { status: "invalid_input"; message: string }
  | { status: "already_has_trial"; bookingDate: string; slotTime: string }
  | { status: "slot_full" }
  | { status: "slot_unavailable" }
  | { status: "slot_closed" }
  | { status: "store_unavailable" }
  | { status: "limit_reached" }
  | { status: "service_unavailable" };

async function resolvePublicStore(storeSlug: PublicTrialStoreSlug = DEFAULT_STORE_SLUG) {
  return prisma.store.findUnique({
    where: { slug: storeSlug },
    select: { id: true, slug: true },
  });
}

async function resolveAvailabilityStore(storeSlug: PublicTrialStoreSlug, entry?: string) {
  if (!isPreviewTrialStore(storeSlug)) return null;
  if (!entry) return resolvePublicStore(storeSlug);
  if (entry.length > 512) return null;
  const chatLink = await resolveTrialBookingChatLink(entry);
  if (!chatLink) return null;
  const store = await prisma.store.findUnique({
    where: { id: chatLink.storeId },
    select: { id: true, slug: true },
  });
  return store?.slug === storeSlug ? store : null;
}

export async function fetchPublicTrialMonth(
  year: number,
  month: number,
  entry?: string,
  storeSlug: PublicTrialStoreSlug = DEFAULT_STORE_SLUG,
): Promise<{
  days: PublicTrialCalendarDay[];
}> {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return { days: [] };

  const store = await resolveAvailabilityStore(storeSlug, entry);
  const dates = enumerateMonthDates(year, month);
  if (!store || !(await isStoreBookable(store.id)) || (await isStoreSubscriptionWriteBlocked(store.id))) {
    return { days: dates.map(({ dateStr }) => ({ date: dateStr, status: "store_unavailable", availableSlots: 0 })) };
  }

  const context = await loadMonthBusinessHoursContext(store.id, year, month);
  const dutyEnabled = await isDutySchedulingEnabled(store.id);
  const [bookings, dutyRows, bookingWindowConfig] = await Promise.all([
    prisma.booking.groupBy({
      by: ["bookingDate", "slotTime"],
      where: {
        storeId: store.id,
        bookingDate: { gte: context.start, lte: context.end },
        bookingStatus: { in: [...PENDING_STATUSES] },
      },
      _sum: { people: true },
    }),
    dutyEnabled
      ? prisma.dutyAssignment.findMany({
          where: { storeId: store.id, date: { gte: context.start, lte: context.end } },
          select: { date: true, slotTime: true },
          distinct: ["date", "slotTime"],
        })
      : Promise.resolve([]),
    prisma.shopConfig?.findUnique({
      where: { storeId: store.id },
      select: { bookableUntilDate: true, bookingOpensAt: true, bookingWindowDays: true, customerBookingLeadMinutes: true },
    }),
  ]);

  const bookingMap = new Map(
    bookings.map((row) => [`${row.bookingDate.toISOString().slice(0, 10)}|${row.slotTime}`, row._sum.people ?? 0]),
  );
  const dutySet = new Set(dutyRows.map((row) => `${row.date.toISOString().slice(0, 10)}|${row.slotTime}`));
  const overridesByDate = new Map<string, typeof context.slotOverrides>();
  for (const override of context.slotOverrides) {
    const date = override.date.toISOString().slice(0, 10);
    const list = overridesByDate.get(date) ?? [];
    list.push(override);
    overridesByDate.set(date, list);
  }

  const today = toLocalDateStr();
  const now = Date.now();
  const days: PublicTrialCalendarDay[] = [];

  for (const { dateStr } of dates) {
    if (dateStr < today) {
      days.push({ date: dateStr, status: "past", availableSlots: 0 });
      continue;
    }

    const rule = context.rules.get(dateStr);
    if (!rule || rule.closed) {
      days.push({
        date: dateStr,
        status: rule?.status === "training" ? "training" : "closed",
        availableSlots: 0,
      });
      continue;
    }

    const resolved = applySlotOverrides(rule, overridesByDate.get(dateStr) ?? []).filter((slot) => slot.isEnabled);
    const bookableSlots = resolved.filter((slot) =>
      isCustomerSlotWithinBookingWindow(dateStr, slot.startTime, bookingWindowConfig)
      && (!dutyEnabled || dutySet.has(`${dateStr}|${slot.startTime}`)),
    );
    if (bookableSlots.length === 0) {
      days.push({ date: dateStr, status: dutyEnabled ? "no_duty" : "closed", availableSlots: 0 });
      continue;
    }

    const availableSlots = bookableSlots.filter((slot) => {
      if (steamBookingTimeLeft(dateStr, slot.startTime, now, bookingWindowConfig?.customerBookingLeadMinutes) < 0) return false;
      const booked = bookingMap.get(`${dateStr}|${slot.startTime}`) ?? 0;
      return booked < slot.capacity;
    }).length;

    days.push({
      date: dateStr,
      status: availableSlots > 0 ? "open" : "full",
      availableSlots,
      ...(bookableSlots.some((slot) => steamBookingTimeLeft(dateStr, slot.startTime, now, bookingWindowConfig?.customerBookingLeadMinutes) < 0) && { hasClosedSlots: true }),
    });
  }

  return { days };
}

export async function fetchPublicTrialSlots(
  date: string,
  entry?: string,
  storeSlug: PublicTrialStoreSlug = DEFAULT_STORE_SLUG,
): Promise<{
  slots: SlotAvailability[];
  dayStatus: PublicTrialDayStatus;
}> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { slots: [], dayStatus: "past" };
  const store = await resolveAvailabilityStore(storeSlug, entry);
  if (!store || !(await isStoreBookable(store.id))) return { slots: [], dayStatus: "store_unavailable" };
  if (await isStoreSubscriptionWriteBlocked(store.id)) return { slots: [], dayStatus: "store_unavailable" };

  const today = toLocalDateStr();
  if (date < today) return { slots: [], dayStatus: "past" };

  const ctx = await loadDayBusinessHoursContext(store.id, date);
  if (ctx.rule.closed) {
    return { slots: [], dayStatus: ctx.rule.status === "training" ? "training" : "closed" };
  }

  const resolved = applySlotOverrides(ctx.rule, ctx.slotOverrides).filter((slot) => slot.isEnabled);
  if (resolved.length === 0) return { slots: [], dayStatus: "closed" };

  const dutyEnabled = await isDutySchedulingEnabled(store.id);
  const [bookings, dutyRows, bookingWindowConfig] = await Promise.all([
    prisma.booking.groupBy({
      by: ["slotTime"],
      where: { storeId: store.id, bookingDate: ctx.dateObj, bookingStatus: { in: [...PENDING_STATUSES] } },
      _sum: { people: true },
    }),
    dutyEnabled
      ? prisma.dutyAssignment.findMany({
          where: { storeId: store.id, date: ctx.dateObj },
          select: { slotTime: true },
          distinct: ["slotTime"],
        })
      : Promise.resolve([]),
    prisma.shopConfig?.findUnique({
      where: { storeId: store.id },
      select: { bookableUntilDate: true, bookingOpensAt: true, bookingWindowDays: true, customerBookingLeadMinutes: true },
    }),
  ]);

  const booked = new Map(bookings.map((row) => [row.slotTime, row._sum.people ?? 0]));
  const duty = new Set(dutyRows.map((row) => row.slotTime));
  const now = Date.now();

  const slots = resolved
    .filter((slot) => isCustomerSlotWithinBookingWindow(date, slot.startTime, bookingWindowConfig))
    .filter((slot) => !dutyEnabled || duty.has(slot.startTime))
    .map((slot) => {
      const bookedCount = booked.get(slot.startTime) ?? 0;
      const isPast = steamBookingTimeLeft(date, slot.startTime, now, 0) < 0;
      const bookingTimeLeftMs = steamBookingTimeLeft(date, slot.startTime, now, bookingWindowConfig?.customerBookingLeadMinutes);
      return {
        startTime: slot.startTime,
        capacity: slot.capacity,
        bookedCount,
        available: bookingTimeLeftMs < 0 ? 0 : Math.max(0, slot.capacity - bookedCount),
        isEnabled: true,
        isPast,
        bookingTimeLeftMs,
      };
    })
    .sort((a, b) => a.startTime.localeCompare(b.startTime));

  if (slots.length === 0) return { slots: [], dayStatus: dutyEnabled ? "no_duty" : "closed" };
  if (slots.every((slot) => slot.available <= 0 || slot.isPast)) return { slots, dayStatus: "full" };
  return { slots, dayStatus: "open" };
}

export async function submitPublicTrialBooking(input: unknown): Promise<PublicTrialBookingResult> {
  const parsed = InputSchema.safeParse(input);
  if (!parsed.success) {
    return { status: "invalid_input", message: parsed.error.issues[0]?.message ?? "資料格式不正確" };
  }

  const data = parsed.data;
  if (!isPreviewTrialStore(data.storeSlug)) return { status: "store_unavailable" };
  const pilot = data.storeSlug === "zhubei" && data.lineTrialPilot;
  if (pilot && !data.entry) {
    return { status: "invalid_input", message: "請先使用 LINE 確認身分，再開啟專屬體驗預約表單。無法使用 LINE 時，請聯繫門市協助預約。" };
  }
  const cookieStore = await cookies();
  const pendingRef = cookieStore.get("pending-ref")?.value?.trim() || null;
  try {
    const chatLink = data.entry ? await resolveTrialBookingChatLink(data.entry) : null;
    if (data.entry && !chatLink) {
      return { status: "invalid_input", message: "此預約連結已失效，請回到原本的聊天視窗重新取得連結。" };
    }
    const store = chatLink
      ? await prisma.store.findUnique({ where: { id: chatLink.storeId }, select: { id: true, slug: true } })
      : await resolvePublicStore(data.storeSlug);
    if (chatLink && store?.slug !== data.storeSlug) {
      return { status: "invalid_input", message: "此連結不適用於目前門市的預約頁，請回到原本的聊天視窗重新取得正確門市連結。" };
    }
    if (!store || !(await isStoreBookable(store.id))) return { status: "store_unavailable" };
    if (await isStoreSubscriptionWriteBlocked(store.id)) return { status: "store_unavailable" };

    const [settings, customerLimit, bookingLimit] = await Promise.all([
      getTrialSettings(store.id),
      checkCustomerLimit(store.id),
      checkBookingLimit(store.id),
    ]);
    if (!settings.trialEnabled) return { status: "store_unavailable" };
    if (!customerLimit.allowed || !bookingLimit.allowed) return { status: "limit_reached" };

    const today = toLocalDateStr();
    if (data.bookingDate < today) return { status: "slot_unavailable" };

    const ctx = await loadDayBusinessHoursContext(store.id, data.bookingDate);
    if (ctx.rule.closed) return { status: "slot_unavailable" };
    const slot = applySlotOverrides(ctx.rule, ctx.slotOverrides).find(
      (candidate) => candidate.startTime === data.slotTime && candidate.isEnabled,
    );
    if (!slot) return { status: "slot_unavailable" };
    const bookingWindowConfig = await prisma.shopConfig?.findUnique({
      where: { storeId: store.id },
      select: { bookableUntilDate: true, bookingOpensAt: true, bookingWindowDays: true, customerBookingLeadMinutes: true },
    });
    if (!isCustomerSlotWithinBookingWindow(data.bookingDate, data.slotTime, bookingWindowConfig)) {
      return { status: "slot_unavailable" };
    }
    if (steamBookingTimeLeft(data.bookingDate, data.slotTime, Date.now(), bookingWindowConfig?.customerBookingLeadMinutes) < 0) return { status: "slot_closed" };

    if (await isDutySchedulingEnabled(store.id)) {
      const duty = await prisma.dutyAssignment.findFirst({
        where: { storeId: store.id, date: ctx.dateObj, slotTime: data.slotTime },
        select: { id: true },
      });
      if (!duty) return { status: "slot_unavailable" };
    }

    const trialPlan = await ensureTrialPlan(store.id, settings.trialDefaultPrice);

    const verifiedLoginCustomer = chatLink?.verifiedLogin
      ? await resolvePublicTrialLoginCustomer({ entry: chatLink, name: data.name, phone: data.phone }) : null;
    if (verifiedLoginCustomer?.status === "conflict") return { status: "invalid_input", message: "此手機或 LINE 身分已有其他會員資料，請聯繫門市協助確認。" };
    if (verifiedLoginCustomer?.status === "unavailable") return { status: "service_unavailable" };
    const hasMessagingEntry = chatLink?.channel === "LINE" && chatLink.notificationVerified !== false;
    const lineCustomerResult = hasMessagingEntry && !verifiedLoginCustomer
      ? await resolvePublicTrialLineCustomer({
          storeId: store.id,
          phone: data.phone,
          messagingLineUserId: chatLink.chatIdentity,
        })
      : null;
    if (lineCustomerResult?.status === "conflict") {
      return { status: "invalid_input", message: "此手機或 LINE 身分已有其他綁定，請聯繫門市協助確認。" };
    }
    if (lineCustomerResult?.status === "verification_unavailable") {
      return { status: "invalid_input", message: "LINE 身分驗證暫時無法完成，請稍後再試。" };
    }

    let customerCreated = verifiedLoginCustomer?.status === "resolved" && verifiedLoginCustomer.customerCreated;
    let customer = verifiedLoginCustomer?.status === "resolved" ? verifiedLoginCustomer.customer : lineCustomerResult && "customer" in lineCustomerResult
      ? lineCustomerResult.customer
      : chatLink?.channel === "LINE"
        ? null
        : await prisma.customer.findFirst({
            where: { storeId: store.id, phone: data.phone, mergedIntoCustomerId: null },
            select: { id: true, name: true, assignedStaffId: true, lineUserId: true, lineLinkStatus: true },
          });
    let reusedLineIdentityCustomer = Boolean(
      lineCustomerResult && "customer" in lineCustomerResult,
    );
    if (!customer) {
      try {
        customer = await prisma.customer.create({
          data: {
            storeId: store.id,
            name: data.name,
            phone: data.phone,
            authSource: "MANUAL",
            customerStage: "LEAD",
            selfBookingEnabled: false,
            ...(chatLink?.channel === "LINE"
              ? { lineUserId: chatLink.chatIdentity, lineLinkStatus: "LINKED" as const, lineLinkedAt: new Date(), lineLinkSource: "TRIAL" as const }
              : {}),
          },
          select: { id: true, name: true, assignedStaffId: true, lineUserId: true, lineLinkStatus: true },
        });
        customerCreated = true;
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
        const concurrent = await prisma.customer.findFirst({
          where: chatLink?.channel === "LINE"
            ? { storeId: store.id, lineUserId: chatLink.chatIdentity, mergedIntoCustomerId: null }
            : { storeId: store.id, phone: data.phone, mergedIntoCustomerId: null },
          select: { id: true, name: true, assignedStaffId: true, lineUserId: true, lineLinkStatus: true },
        });
        if (!concurrent) {
          if (chatLink?.channel === "LINE") {
            return { status: "invalid_input", message: "此手機或 LINE 身分已被使用，請聯繫門市協助確認。" };
          }
          throw error;
        }
        customer = concurrent;
        reusedLineIdentityCustomer = chatLink?.channel === "LINE";
      }
    }

    // Only system placeholder names may be replaced by the submitted public-
    // form name. A verified LINE entry can be repaired immediately. A plain
    // public entry is repaired later inside the successful booking transaction,
    // so an already-booked or full-slot request cannot mutate the CRM record.
    const shouldReplacePlaceholderName =
      SYSTEM_PLACEHOLDER_CUSTOMER_NAMES.includes(customer.name) &&
      !SYSTEM_PLACEHOLDER_CUSTOMER_NAMES.includes(data.name);
    if (
      shouldReplacePlaceholderName &&
      reusedLineIdentityCustomer &&
      chatLink?.channel === "LINE"
    ) {
      await prisma.customer.updateMany({
        where: {
          id: customer.id,
          storeId: store.id,
          lineUserId: chatLink.chatIdentity,
          mergedIntoCustomerId: null,
          name: { in: SYSTEM_PLACEHOLDER_CUSTOMER_NAMES },
        },
        data: { name: data.name },
      });
    }

    const existing = await prisma.booking.findFirst({
      where: {
        storeId: store.id,
        customerId: customer.id,
        bookingType: "FIRST_TRIAL",
        bookingStatus: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
      },
      select: { bookingDate: true, slotTime: true },
      orderBy: { createdAt: "desc" },
    });
    if (existing) {
      return {
        status: "already_has_trial",
        bookingDate: existing.bookingDate.toISOString().slice(0, 10),
        slotTime: existing.slotTime,
      };
    }

    const expectedAmount = settings.trialDefaultPrice * data.people;
    const booking = await (data.sharedGoods?.selections.length?addonsPrisma:prisma).$transaction(
      async (tx) => {
        if(data.sharedGoods?.selections.length){
          await tx.$queryRaw`SELECT id FROM "Store" WHERE id=${store.id} FOR UPDATE`;
          if(await tx.booking.findFirst({where:{storeId:store.id,customerId:customer.id,bookingType:'FIRST_TRIAL',bookingStatus:{in:['PENDING','CONFIRMED']}},select:{id:true}}))throw new AppError('CONFLICT','已有首次體驗預約，請先確認原預約結果');
        }
        const aggregate = await tx.booking.aggregate({
          where: {
            storeId: store.id,
            bookingDate: ctx.dateObj,
            slotTime: data.slotTime,
            bookingStatus: { in: [...PENDING_STATUSES] },
          },
          _sum: { people: true },
        });
        if ((aggregate._sum.people ?? 0) + data.people > slot.capacity) return null;

        if (shouldReplacePlaceholderName && !reusedLineIdentityCustomer) {
          await tx.customer.updateMany({
            where: {
              id: customer.id,
              storeId: store.id,
              phone: data.phone,
              mergedIntoCustomerId: null,
              name: { in: SYSTEM_PLACEHOLDER_CUSTOMER_NAMES },
            },
            data: { name: data.name },
          });
        }

        if (await steamStoreBookingTimeLeft(store.id, data.bookingDate, data.slotTime, tx) < 0) {
          throw new AppError("BUSINESS_RULE", STEAM_SLOT_CLOSED_MESSAGE);
        }
        const created = await tx.booking.create({
          data: {
            storeId: store.id,
            customerId: customer.id,
            bookingDate: ctx.dateObj,
            slotTime: data.slotTime,
            bookedByType: "CUSTOMER",
            bookingType: "FIRST_TRIAL",
            bookingStatus: "PENDING",
            servicePlanId: trialPlan.id,
            people: data.people,
            expectedAmount,
            revenueStaffId: customer.assignedStaffId,
            notes: "公開快速體驗預約",
            bookingSource: chatLink?.channel ?? normalizeTrialBookingSource(data.source),
            ...(
              chatLink
                ? { trialBookingChannel: chatLink.channel }
                : customer.lineLinkStatus === "LINKED" && customer.lineUserId
                  ? { trialBookingChannel: "LINE" as const }
                  : {}
            ),
          },
          select: { id: true },
        });
        await persistCustomerBookingGoods(tx,store.id,created.id,undefined,data.sharedGoods);
        if (chatLink) {
          const claimed = await tx.trialBookingLink.updateMany({
            where: {
              id: chatLink.linkId,
              storeId: store.id,
              consumedAt: null,
              expiresAt: { gt: new Date() },
            },
            data: { consumedAt: new Date(), bookingId: created.id },
          });
          if (claimed.count !== 1) throw new Error("TRIAL_BOOKING_LINK_CONSUMED");
        }
        return created;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    if (!booking) return { status: "slot_full" };
    if (pendingRef) {
      const binding = await bindReferralToCustomer({
        customerId: customer.id,
        storeId: store.id,
        referrerRef: pendingRef,
        source: "liff-store-share",
      });
      const referrerId = binding.referrerCustomerId ?? null;
      cookieStore.delete("pending-ref");
      if (referrerId) {
        try {
          await Promise.all([
            customerCreated
              ? createRegisterEvent({
                  storeId: store.id,
                  customerId: customer.id,
                  referrerId,
                  source: "liff-store-share",
                })
              : Promise.resolve(null),
            createBookingCreatedEvent({
              storeId: store.id,
              customerId: customer.id,
              referrerId,
              bookingId: booking.id,
              source: "liff-store-share",
            }),
          ]);
        } catch (error) {
          console.error("[public-trial-booking] referral tracking failed", {
            storeId: store.id,
            bookingId: booking.id,
            error,
          });
        }
      }
    }

    await notifyManagerOfPublicTrialBooking({
      storeId: store.id,
      storeSlug: store.slug,
      bookingId: booking.id,
      customerName: data.name,
      phone: data.phone,
      bookingDate: data.bookingDate,
      slotTime: data.slotTime,
      people: data.people,
      expectedAmount,
    });
    const linkedToEntry = chatLink?.channel === "LINE"
      && customer.lineLinkStatus === "LINKED"
      && customer.lineUserId === chatLink.chatIdentity;
    const notificationSetup: TrialNotificationSetup | undefined = pilot || verifiedLoginCustomer?.status === "resolved" ? await prepareTrialNotificationSetup({
      storeId: store.id, customerId: customer.id, bookingId: booking.id,
      customerCreated,
      linked: customer.lineLinkStatus === "LINKED" && Boolean(customer.lineUserId),
      ...(verifiedLoginCustomer?.status === "resolved" ? { loginOwnerId: verifiedLoginCustomer.ownerId } : {}),
    }) : chatLink?.channel === "LINE"
      // All stores share the same verified LINE entry flow. Do not ask a
      // successfully linked customer to send their phone again in the chat.
      // No new binding capability is issued from a phone-only public booking.
      ? { status: linkedToEntry ? "linked" : "needs_help" }
      : undefined;
    return {
      status: "ok",
      bookingId: booking.id,
      bookingDate: data.bookingDate,
      slotTime: data.slotTime,
      people: data.people,
      expectedAmount,
      notificationSetup,
    };
  } catch (error) {
    if (error instanceof AppError && error.message === STEAM_SLOT_CLOSED_MESSAGE) return { status: "slot_closed" };
    if(error instanceof AppError)return {status:"invalid_input",message:error.message};
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return { status: "slot_full" };
    console.error("[public-trial-booking] submit failed", error);
    return { status: "service_unavailable" };
  }
}
