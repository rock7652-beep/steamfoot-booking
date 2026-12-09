import "server-only";
import { prisma } from "@/lib/db";
import { formatTWDateTime } from "@/lib/date-utils";
import { STORE_ACTIONS_SOURCE_ID } from "./store-ai-dialogue";

/**
 * Human-AI Context Sharing (AI Native Framework H). What the store has actually executed in the system for one
 * verified member, read from the existing operation audit (no new memory or message store). Only whitelisted
 * actions on this member's own plans and bookings become facts, in customer-safe words: dates, times and counts,
 * never the staff's reason or internal notes. Messages typed in the LINE Official Account Manager are not
 * readable by any API and are never part of this.
 *
 * "System executed" is distinct from "store agreed" (a staff reply the system cannot see) and from "request
 * closed" (the customer request's own status); see docs/ai-native-next-phase-plan.md §H.
 */
/** `expiry` (YYYY-MM-DD, before and after, with the plan name) is kept for an expiry change, so its direction and plan can be checked; `bookingDate`
 * is the booking date its own audit recorded, so a booking action can be matched to the booking a request named. */
export type StoreActionFact = { at: Date; kind: StoreActionKind; text: string; expiry?: { from: string; to: string; plan: string; /** the plan's expiry now (it may have been reverted since) */ now?: string | null }; bookingDate?: string;
  /** The booking's status now (a cancellation may have been reverted since). */ bookingStatusNow?: string };
export type StoreActionKind = "PLAN_EXPIRY_CHANGED" | "PLAN_CLOSED" | "BOOKING_CREATED_BY_STORE" | "BOOKING_CANCELLED_BY_STORE" | "BOOKING_NO_SHOW";

export const STORE_ACTION_WINDOW_DAYS = 30;
const MAX_FACTS = 8;
const PLAN_ACTIONS = ["CARD_EXPIRY", "EDIT_EXPIRY", "CLOSE_CARD"];
const BOOKING_ACTIONS: Record<string, StoreActionKind> = { CREATE: "BOOKING_CREATED_BY_STORE", CANCEL: "BOOKING_CANCELLED_BY_STORE", NO_SHOW: "BOOKING_NO_SHOW" };

type Json = Record<string, unknown> | null;
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null);
/** Plan dates are stored as UTC midnight dates: the ISO date part is the Taiwan date (date-time rules exception). */
const day = (value: unknown) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null);

function planExpiry(action: string, before: Json, after: Json) {
  if (action === "EDIT_EXPIRY") return { from: day(before?.expiryDate), to: day(after?.expiryDate) };
  return { from: day(before?.expiresAt), to: day(obj(after?.result)?.expiresAt) };
}

export async function recentStoreActionsForCustomer(input: {
  storeId: string; customerId: string; now?: Date; database?: typeof prisma;
}): Promise<StoreActionFact[]> {
  const { storeId, customerId, database = prisma } = input;
  const now = input.now ?? new Date();
  const since = new Date(now.getTime() - STORE_ACTION_WINDOW_DAYS * 24 * 3_600_000);
  const [wallets, bookings] = await Promise.all([
    database.customerPlanWallet.findMany({ where: { storeId, customerId }, select: { id: true, expiryDate: true, plan: { select: { name: true } } }, take: 50 }),
    database.booking.findMany({ where: { storeId, customerId, bookingDate: { gte: new Date(since.getTime() - STORE_ACTION_WINDOW_DAYS * 24 * 3_600_000) } },
      select: { id: true, bookingStatus: true }, orderBy: { bookingDate: "desc" }, take: 200 }),
  ]);
  if (!wallets.length && !bookings.length) return [];
  const planName = new Map(wallets.map((w) => [w.id, w.plan?.name ?? "方案"]));
  const expiryNow = new Map(wallets.map((w) => [w.id, w.expiryDate ? w.expiryDate.toISOString().slice(0, 10) : null]));
  const booking = new Map(bookings.map((b) => [b.id, b.bookingStatus as string]));
  // Target ids are this store's own plans and bookings of this member; older audit rows may lack storeId.
  const rows = await database.auditLog.findMany({
    where: {
      createdAt: { gte: since },
      OR: [{ storeId }, { storeId: null }],
      AND: [
        // Store-side operations only: the customer's own actions are already visible in their bookings. A missing
        // role (older rows) is a back-office action; `not` alone would also drop NULL in SQL.
        { OR: [{ actorRoleSnapshot: null }, { actorRoleSnapshot: { not: "CUSTOMER" } }] },
        { OR: [
        { targetType: "CustomerPlanWallet", targetId: { in: [...planName.keys()] }, action: { in: PLAN_ACTIONS } },
        { targetType: "Booking", targetId: { in: [...booking.keys()] }, action: { in: Object.keys(BOOKING_ACTIONS) } },
      ] }],
    },
    select: { action: true, targetType: true, targetId: true, beforeJson: true, afterJson: true, createdAt: true },
    orderBy: { createdAt: "desc" }, take: MAX_FACTS * 2,
  });
  const facts: StoreActionFact[] = [];
  for (const row of rows) {
    if (row.targetType === "CustomerPlanWallet") {
      const plan = planName.get(row.targetId ?? "") ?? "方案";
      if (row.action === "CLOSE_CARD") {
        facts.push({ at: row.createdAt, kind: "PLAN_CLOSED", text: `方案「${plan}」已由門市結束，剩餘額度不再使用` });
        continue;
      }
      const { from, to } = planExpiry(row.action, obj(row.beforeJson), obj(row.afterJson));
      if (from && to && from !== to) facts.push({ at: row.createdAt, kind: "PLAN_EXPIRY_CHANGED", text: `方案「${plan}」使用期限由 ${from} 調整為 ${to}`, expiry: { from, to, plan, now: expiryNow.get(row.targetId ?? "") ?? null } });
    } else {
      const kind = BOOKING_ACTIONS[row.action];
      if (!booking.has(row.targetId ?? "") || !kind) continue;
      // A booking can be rescheduled after it was created, and a cancelled or no-show booking can be restored and
      // rescheduled, so each fact only states the date and time recorded in its own audit; without them it states
      // no time (Codex P2).
      const at = [obj(row.afterJson), obj(row.beforeJson)].find((j) => day(j?.bookingDate) && typeof j?.slotTime === "string");
      const recorded = at ? `${day(at.bookingDate)} ${at.slotTime}` : null;
      const text = kind === "BOOKING_CREATED_BY_STORE" ? (recorded ? `門市為您建立 ${recorded} 的預約` : "門市為您建立了一筆預約")
        : kind === "BOOKING_CANCELLED_BY_STORE" ? (recorded ? `門市取消了 ${recorded} 的預約` : "門市取消了一筆預約")
        : (recorded ? `${recorded} 的預約記為未到` : "一筆預約記為未到");
      facts.push({ at: row.createdAt, kind, text, ...(at ? { bookingDate: day(at.bookingDate)! } : {}), bookingStatusNow: booking.get(row.targetId ?? "") });
    }
    if (facts.length >= MAX_FACTS) break;
  }
  return facts;
}

/** Plain text for the AI: each fact is something the system executed, for this member only. */
/** The kind of each executed action, in words; the claim check matches a claimed operation to these (Codex P1). */
export const STORE_ACTION_LABELS: Record<StoreActionKind, string> = {
  PLAN_EXPIRY_CHANGED: "方案期限調整", PLAN_CLOSED: "方案結束", BOOKING_CREATED_BY_STORE: "建立預約",
  BOOKING_CANCELLED_BY_STORE: "取消預約", BOOKING_NO_SHOW: "記為未到",
};
export function describeStoreActions(facts: StoreActionFact[]) {
  return facts.map((f) => `- ${formatTWDateTime(f.at)}｜系統已執行｜${STORE_ACTION_LABELS[f.kind]}｜${f.text}`).join("\n");
}

/** `requestLines`: M3 records the store made for this member's open requests (progressActionLines), same line shape. */
export function storeActionSources(facts: StoreActionFact[], requestLines: string[] = []) {
  if (!facts.length && !requestLines.length) return [];
  return [{ id: STORE_ACTIONS_SOURCE_ID, title: "門市近期為這位會員處理的事項",
    text: `以下是系統紀錄中門市人員近 ${STORE_ACTION_WINDOW_DAYS} 天已為這位會員執行的操作（系統已執行）。這是門市對這位顧客的個別處理，不是全店規則，不要推論到其他顧客或當成門市政策：\n${[describeStoreActions(facts), ...requestLines].filter(Boolean).join("\n")}` }];
}

/** Store actions after a request was created, shown with that request (relation is judged by the AI, not assumed). */
export function actionsAfter(facts: StoreActionFact[], createdAt: Date) {
  return facts.filter((f) => f.at.getTime() > createdAt.getTime());
}
