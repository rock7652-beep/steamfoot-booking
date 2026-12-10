/**
 * 顧客經營：取消後未再預約（蒸足，唯讀）
 *
 * 只讀既有預約、方案與稽核紀錄，不寫入、不發送、不新增資料表。
 * 依 12/09 三店唯讀回放（docs/ai-intelligence-maturity-plan.md 10.12.8）：
 *   - 體驗預約取消、從未到店：30 天內自行回來約 12%。
 *   - 會員取消、目前沒有可用方案：30 天內自行回來 0%。
 *   - 會員取消、仍有可用方案：30 天內自行回來約 58%，不列入；
 *     這些顧客超過 30 天未到店時，由既有「好久不見」負責。
 *
 * 取消來源只依紀錄判斷（顧客自行取消欄位、取消操作的稽核角色），沒有紀錄時顯示「未記錄」，不推測原因。
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getStoreFilter } from "@/lib/manager-visibility";
import { addTaiwanDuration, todayRange } from "@/lib/date-utils";

/** 原預約日過後至少 N 天仍未再預約才列入，給顧客自行改約的時間。 */
export const CANCELLED_WAIT_DAYS = 7;
/** 只看最近 N 天內的原預約日，避免名單無限累積。 */
export const CANCELLED_LOOKBACK_DAYS = 60;

export type CancelledSource = "customer" | "store" | "unknown";
export const CANCELLED_SOURCE_LABELS: Record<CancelledSource, string> = {
  customer: "顧客取消",
  store: "門市取消",
  unknown: "取消來源未記錄",
};

export interface CancelledCustomerRow {
  customerId: string;
  customerName: string;
  phone: string | null;
  assignedStaffName: string | null;
  kind: "trial" | "member";
  /** YYYY-MM-DD，原預約日 */
  bookingDate: string;
  slotTime: string;
  source: CancelledSource;
  /** 觀察期內被取消的預約筆數（同一位顧客只列一列） */
  cancelledCount: number;
}

type SessionLike = { role: string; storeId?: string | null; staffId?: string | null };
type CancelledBooking = { bookingDate: Date; createdAt: Date; customerCancelledAt: Date | null };
type OtherBooking = { customerId: string; bookingDate: Date; createdAt: Date; bookingStatus: string };

/** @db.Date → YYYY-MM-DD（docs/date-time-rules.md 允許的例外） */
const dateStr = (d: Date) => d.toISOString().slice(0, 10);

/** 之後有任何未取消的預約（後來才建立，或原預約日當天及之後）即視為已重新預約或已回店。 */
export function rebookedAfter(cancelled: Pick<CancelledBooking, "bookingDate" | "createdAt">, others: OtherBooking[]): boolean {
  return others.some((b) => b.bookingStatus !== "CANCELLED"
    && (b.createdAt.getTime() > cancelled.createdAt.getTime() || dateStr(b.bookingDate) >= dateStr(cancelled.bookingDate)));
}

/** 只採用紀錄：顧客自行取消欄位、取消操作者角色。其餘不推測。 */
export function cancelledSource(booking: Pick<CancelledBooking, "customerCancelledAt">, auditRoles: Array<string | null>): CancelledSource {
  if (booking.customerCancelledAt) return "customer";
  if (auditRoles.length === 0) return "unknown";
  return auditRoles[0] === "CUSTOMER" ? "customer" : auditRoles[0] ? "store" : "unknown";
}

export async function getCancelledWithoutRebookCustomers(user: SessionLike, activeStoreId: string | null): Promise<CancelledCustomerRow[]> {
  const storeFilter = getStoreFilter(user, activeStoreId);
  const { start: todayStart, dateStr: today } = todayRange();
  const from = addTaiwanDuration(today, -CANCELLED_LOOKBACK_DAYS, "DAY");
  const to = addTaiwanDuration(today, -CANCELLED_WAIT_DAYS, "DAY");

  const cancelled = await prisma.booking.findMany({
    where: {
      ...(storeFilter as Prisma.BookingWhereInput),
      bookingStatus: "CANCELLED",
      bookingDate: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T00:00:00.000Z`) },
      customer: { mergedIntoCustomerId: null, NOT: { user: { is: { status: "SUSPENDED" } } } },
    },
    select: {
      id: true, customerId: true, storeId: true, bookingType: true, bookingDate: true, slotTime: true, createdAt: true, customerCancelledAt: true,
      customer: { select: { name: true, phone: true, assignedStaff: { select: { displayName: true } } } },
    },
    orderBy: [{ bookingDate: "desc" }, { slotTime: "desc" }],
  });
  if (cancelled.length === 0) return [];

  const customerIds = [...new Set(cancelled.map((b) => b.customerId))];
  const [others, completed, wallets, audits] = await Promise.all([
    prisma.booking.findMany({
      where: { ...(storeFilter as Prisma.BookingWhereInput), customerId: { in: customerIds }, bookingStatus: { not: "CANCELLED" } },
      select: { customerId: true, bookingDate: true, createdAt: true, bookingStatus: true },
    }),
    prisma.booking.groupBy({ by: ["customerId"], where: { ...(storeFilter as Prisma.BookingWhereInput), customerId: { in: customerIds }, bookingStatus: "COMPLETED" }, _count: { _all: true } }),
    // 與顧客經營其他分區相同的「有效方案」定義
    prisma.customerPlanWallet.findMany({
      where: { ...(storeFilter as Prisma.CustomerPlanWalletWhereInput), customerId: { in: customerIds }, status: "ACTIVE", remainingSessions: { gt: 0 }, plan: { category: "PACKAGE" },
        OR: [{ expiryDate: null }, { expiryDate: { gte: todayStart } }] },
      select: { customerId: true },
    }),
    prisma.auditLog.findMany({
      where: { targetType: "Booking", action: "CANCEL", targetId: { in: cancelled.map((b) => b.id) } },
      select: { targetId: true, actorRoleSnapshot: true, actor: { select: { role: true } } },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const othersBy = new Map<string, OtherBooking[]>();
  for (const b of others) othersBy.set(b.customerId, [...(othersBy.get(b.customerId) ?? []), b]);
  const visited = new Set(completed.filter((r) => r._count._all > 0).map((r) => r.customerId));
  const hasPlan = new Set(wallets.map((w) => w.customerId));
  const rolesBy = new Map<string, Array<string | null>>();
  for (const a of audits) rolesBy.set(a.targetId, [...(rolesBy.get(a.targetId) ?? []), a.actorRoleSnapshot ?? a.actor?.role ?? null]);

  const rows = new Map<string, CancelledCustomerRow>();
  const decided = new Set<string>();
  for (const b of cancelled) {
    const existing = rows.get(b.customerId);
    if (existing) { existing.cancelledCount += 1; continue; }
    if (decided.has(b.customerId)) continue;
    decided.add(b.customerId);
    // 依原預約日新到舊，只看最近一筆：它之後已重新預約或到店，就整位顧客不列入。
    if (rebookedAfter(b, othersBy.get(b.customerId) ?? [])) continue;
    const kind = b.bookingType === "FIRST_TRIAL" && !visited.has(b.customerId) ? "trial" : "member";
    if (kind === "member" && hasPlan.has(b.customerId)) continue;
    rows.set(b.customerId, {
      customerId: b.customerId,
      customerName: b.customer.name ?? "(未命名)",
      phone: b.customer.phone ?? null,
      assignedStaffName: b.customer.assignedStaff?.displayName ?? null,
      kind,
      bookingDate: dateStr(b.bookingDate),
      slotTime: b.slotTime,
      source: cancelledSource(b, rolesBy.get(b.id) ?? []),
      cancelledCount: 1,
    });
  }
  return [...rows.values()];
}
