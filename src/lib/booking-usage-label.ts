export const steamBookingWalletUsage = {
  customerPlanWallet: { select: { plan: { select: { name: true } } } },
  walletSessions: {
    where: { status: { in: ["RESERVED", "COMPLETED"] } },
    orderBy: { walletId: "asc" },
    select: { wallet: { select: { customerId: true, storeId: true, plan: { select: { name: true } } } } },
  },
} satisfies Pick<import("@prisma/client").Prisma.BookingSelect, "customerPlanWallet" | "walletSessions">;

export function steamBookingUsageLabel(booking: {
  bookingType: string;
  isMakeup: boolean;
  customerId?: string;
  storeId?: string;
  walletSessions?: Array<{ wallet: { customerId: string; storeId: string; plan: { name: string } } }>;
  servicePlan?: { name: string } | null;
  customerPlanWallet?: { plan: { name: string } } | null;
}): string | null {
  if (booking.isMakeup) return "補課";
  if (booking.bookingType === "FIRST_TRIAL") return "體驗";
  if (booking.bookingType === "SINGLE") return "單次消費";
  const planNames = new Set(booking.walletSessions
    ?.filter(({ wallet }) => wallet.customerId === booking.customerId && wallet.storeId === booking.storeId)
    .map(({ wallet }) => wallet.plan.name));
  if (planNames.size) return [...planNames].join(" · ");
  return booking.customerPlanWallet?.plan.name ?? booking.servicePlan?.name ?? null;
}

export function beautyBookingUsageLabel(
  booking: { cardId: string | null; isTrial: boolean },
  boundCardName?: string,
): string | null {
  if (booking.cardId) return boundCardName ?? null;
  return booking.isTrial ? "體驗" : "單次消費";
}

export function courseBookingUsageLabel(booking: {
  bookingKind: string;
  openingMakeup: boolean;
  makeupForBookingId?: string | null;
  planName: string | null;
}): string | null {
  if (booking.openingMakeup) return "期初補課（獨立權益）";
  if (booking.bookingKind === "TEACHER_MAKEUP") return "老師曠課免費補課";
  if (booking.makeupForBookingId) return booking.planName ? `補課 · ${booking.planName}` : "補課";
  if (booking.bookingKind === "TRIAL") return "體驗";
  if (booking.bookingKind === "UNPAID") return "尚未使用方案";
  return booking.planName;
}
