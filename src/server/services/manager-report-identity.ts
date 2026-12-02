import "server-only";
import { prisma } from "@/lib/db";
import { DEFAULT_OWNER_PERMISSIONS, type PermissionCode } from "@/lib/permissions";
import type { UserRole } from "@prisma/client";

/**
 * Whose back-office account a notification LINE belongs to (AI 數位店長日報). The stored value is the store's own staff
 * member (their Staff id), or, for an HQ administrator who has no staff record in that store, `hq:<User id>`.
 * Either way it is recorded only from that person's own binding code sent from the LINE; nobody confirms for anyone else.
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
  // they are in one); they confirm their own LINE as themselves, never as a store staff member.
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
 * The back-office account a notification LINE belongs to, from trusted evidence only (Issue #1662), shared by the
 * recipient list, the report switch and the report delivery so all three always agree:
 * 1. confirmed by that person's own code sent from this LINE (`staffId`): authoritative; if that account is no longer
 *    an active staff member of this store (or an active HQ administrator), the recipient has no identity;
 * 2. the staff member a legacy recipient was migrated from (`legacyStaffId`, created from that staff member's own LINE);
 * 3. the LINE itself: the recipient's LINE user id is exactly the LINE login of one active staff member of this store,
 *    or of an active HQ administrator. LINE user ids are issued per provider, so an exact match means the same person
 *    on the same provider (the equivalence the legacy migration already relies on); different providers never match.
 * When 2 and 3 disagree, or the evidence points to a stopped, demoted or other-store account, there is no identity.
 * Names, role labels, customer records and whoever is signed in are never evidence. Without identity, the person
 * confirms once with their own code from this LINE.
 */
export async function resolveRecipientIdentity(storeId: string,
  recipient: { staffId: string | null; legacyStaffId: string | null; lineUserId?: string | null },
  database = prisma): Promise<ReportIdentity | null> {
  if (recipient.staffId) return resolveReportIdentity(storeId, recipient.staffId, database);
  const legacy = recipient.legacyStaffId ? await resolveReportIdentity(storeId, recipient.legacyStaffId, database) : null;
  if (recipient.legacyStaffId && !legacy) return null;
  const byLine = recipient.lineUserId ? await lineLoginIdentity(storeId, recipient.lineUserId, database) : null;
  if (legacy && byLine && legacy.key !== byLine.key) return null;
  return legacy ?? byLine;
}

async function lineLoginIdentity(storeId: string, lineUserId: string, database: typeof prisma): Promise<ReportIdentity | null> {
  // (provider, providerAccountId) is unique: at most one account, and so one person.
  const account = await database.account.findFirst({ where: { provider: "line", providerAccountId: lineUserId },
    select: { user: { select: { id: true, role: true, status: true } } } });
  const user = account?.user;
  if (!user || user.status !== "ACTIVE") return null;
  const staff = await database.staff.findFirst({ where: { userId: user.id, storeId, status: "ACTIVE" }, select: { id: true } });
  if (staff) return resolveReportIdentity(storeId, staff.id, database);
  if (user.role === "ADMIN") return resolveReportIdentity(storeId, `${HQ_IDENTITY_PREFIX}${user.id}`, database);
  return null;
}
