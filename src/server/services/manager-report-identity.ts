import "server-only";
import { prisma } from "@/lib/db";
import { DEFAULT_OWNER_PERMISSIONS, type PermissionCode } from "@/lib/permissions";
import type { UserRole } from "@prisma/client";

/**
 * Who authorised AI 數位店長日報 for a notification recipient: the person who turned it on. The stored value is the
 * store's own staff member (their Staff id), or, for an HQ administrator who has no staff record in that store,
 * `hq:<User id>`. It is recorded only from the acting person's own session; nobody authorises as anyone else.
 */
export const HQ_IDENTITY_PREFIX = "hq:";

/** The acting person's identity in this store, or null when they have none (not staff here and not an HQ administrator). */
export async function actorReportIdentity(storeId: string, user: { id?: string | null; role?: string | null; staffId?: string | null },
  database = prisma): Promise<string | null> {
  if (user.staffId) {
    const staff = await database.staff.findFirst({ where: { id: user.staffId, storeId, status: "ACTIVE" }, select: { id: true } });
    if (staff) return staff.id;
  }
  // HQ administrators reach every store through the existing store access rules (and only their HQ store view when
  // they are in one); they authorise as themselves, never as a store staff member.
  if (user.role === "ADMIN" && user.id) {
    const admin = await database.user.findFirst({ where: { id: user.id, role: "ADMIN", status: "ACTIVE" }, select: { id: true } });
    if (admin) return `${HQ_IDENTITY_PREFIX}${admin.id}`;
  }
  return null;
}

export type ReportIdentity = { staffId: string | null; role: UserRole; name: string;
  /** The stored identity value (staff id or `hq:<User id>`), to compare two pieces of evidence. */
  key: string;
  /** Existing permission check for this identity (an HQ administrator holds the owner permissions in any store). */
  check?: (role: UserRole, staffId: string | null, code: PermissionCode) => Promise<boolean> };

/** The account a stored identity refers to today: an active staff member of this store, or a still-active HQ administrator. */
export async function resolveReportIdentity(storeId: string, value: string | null, database = prisma): Promise<ReportIdentity | null> {
  if (!value) return null;
  if (value.startsWith(HQ_IDENTITY_PREFIX)) {
    const admin = await database.user.findFirst({ where: { id: value.slice(HQ_IDENTITY_PREFIX.length), role: "ADMIN", status: "ACTIVE" },
      select: { name: true } });
    return admin ? { staffId: null, role: "ADMIN", name: `總部：${admin.name ?? "管理者"}`, key: value,
      check: async (_role, _staffId, code) => DEFAULT_OWNER_PERMISSIONS.includes(code) } : null;
  }
  const staff = await database.staff.findFirst({ where: { id: value, storeId, status: "ACTIVE", user: { status: "ACTIVE" } },
    select: { id: true, displayName: true, user: { select: { role: true } } } });
  return staff ? { staffId: staff.id, role: staff.user.role, name: staff.displayName, key: staff.id } : null;
}

/**
 * The back-office account an automatic AI 數位店長日報 follows for one recipient: who authorised it while it still had a
 * switch, else the store account the recipient was migrated from, else the one active staff member of this store who
 * signs in with the same LINE account the recipient bound (LINE verified both ends). No match, or more than one: null.
 */
export async function recipientReportIdentityValue(storeId: string,
  recipient: { staffId: string | null; legacyStaffId: string | null; lineUserId: string | null }, database = prisma): Promise<string | null> {
  if (recipient.staffId ?? recipient.legacyStaffId) return recipient.staffId ?? recipient.legacyStaffId;
  const lineUserId = recipient.lineUserId?.trim();
  if (!lineUserId) return null;
  const staff = await database.staff.findMany({
    where: { storeId, status: "ACTIVE", user: { status: "ACTIVE", accounts: { some: { provider: "line", providerAccountId: lineUserId } } } },
    select: { id: true }, take: 2,
  });
  return staff.length === 1 ? staff[0].id : null;
}
