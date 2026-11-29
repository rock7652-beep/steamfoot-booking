import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { DEFAULT_STEAM_BOOKING_LEAD_MINUTES, steamBookingTimeLeft } from "@/lib/steam-customer-booking-cutoff";

export async function readSteamBookingLeadMinutes(storeId: string, db: Pick<Prisma.TransactionClient, "shopConfig"> = prisma) {
  const config = await db.shopConfig.findUnique({ where: { storeId }, select: { customerBookingLeadMinutes: true } });
  return config?.customerBookingLeadMinutes ?? DEFAULT_STEAM_BOOKING_LEAD_MINUTES;
}

/** Read the current store policy again inside the write transaction. */
export async function steamStoreBookingTimeLeft(storeId: string, date: string, slot: string, db: Pick<Prisma.TransactionClient, "shopConfig"> = prisma, now?: number) {
  const lead = await readSteamBookingLeadMinutes(storeId, db);
  return steamBookingTimeLeft(date, slot, now ?? Date.now(), lead);
}
