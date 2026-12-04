import "server-only";
import { prisma } from "@/lib/db";
import { resolveCentralMemberCustomerForStore } from "./central-member-resolver";

/** Marks Accounts joined here, so code that needs the member's central LINE id skips them. */
export const STORE_PROVIDER_ACCOUNT_SCOPE_PREFIX = "store-provider:";

/** The member's central LINE login Accounts: excludes store-Provider ids joined here. */
export function centralLineAccountWhere(userId: string) {
  return { userId, provider: "line", OR: [{ scope: null }, { NOT: { scope: { startsWith: STORE_PROVIDER_ACCOUNT_SCOPE_PREFIX } } }] };
}

export type StoreProviderLoginSession = {
  userId?: string | null;
  role?: string | null;
  customerReviewStoreId?: string;
  liffLoginAt?: number;
} | null | undefined;

/**
 * A store moved its member login to a LINE Login channel in its own Provider
 * (see resolveStoreProviderLogin). An existing member signs in there with a
 * new, store-Provider LINE id. It is joined to their account only when this
 * browser already holds that member's own customer session minted by a LIFF
 * login (inside LINE that is the same LINE account, seen through another
 * Provider). Password, staff and review sessions never count.
 *
 * Never from a phone number, a name or a notification recipient alone. Nothing
 * is joined when the LINE id already belongs to anyone else, and this path
 * never changes notification recipients or their recorded source.
 */
export async function linkStoreProviderLoginFromSession(input: {
  storeId: string; lineUserId: string; channelId: string; providerId: string; session: StoreProviderLoginSession;
}): Promise<"linked" | "not_applicable"> {
  const session = input.session;
  const userId = session?.userId;
  if (!userId || session.role !== "CUSTOMER" || session.customerReviewStoreId || !session.liffLoginAt) return "not_applicable";
  if (!/^U[0-9a-f]{32}$/.test(input.lineUserId) || !/^\d+$/.test(input.providerId)) return "not_applicable";
  const membership = await resolveCentralMemberCustomerForStore(userId, input.storeId);
  if (!membership) return "not_applicable";
  const lineUserId = input.lineUserId;

  const result = await prisma.$transaction(async tx => {
    const [user, account, links, recipients, customer] = await Promise.all([
      tx.user.findUnique({ where: { id: userId }, select: { status: true, role: true } }),
      tx.account.findUnique({ where: { provider_providerAccountId: { provider: "line", providerAccountId: lineUserId } }, select: { userId: true } }),
      tx.customerIdentityLink.findMany({ where: { OR: [{ providerAccountId: lineUserId }, { lineUserId }] }, select: { userId: true } }),
      tx.customer.findMany({ where: { lineUserId, mergedIntoCustomerId: null }, select: { id: true, userId: true } }),
      tx.customer.findFirst({ where: { id: membership.customerId, storeId: input.storeId, mergedIntoCustomerId: null },
        select: { id: true, lineUserId: true } }),
    ]);
    if (user?.status !== "ACTIVE" || user.role !== "CUSTOMER" || !customer) return null;
    if (account) return account.userId === userId ? "linked" : null;
    if (links.some(link => link.userId !== userId)) return null;
    // This LINE already receives another customer's notifications: not this member's to take.
    if (recipients.some(row => row.id !== customer.id && row.userId !== userId)) return null;
    await tx.account.create({ data: { userId, provider: "line", providerAccountId: lineUserId, type: "oauth",
      scope: STORE_PROVIDER_ACCOUNT_SCOPE_PREFIX + input.providerId } });
    await tx.auditLog.create({ data: { actorUserId: userId, storeId: input.storeId, targetType: "Customer",
      targetId: customer.id, action: "STORE_PROVIDER_LOGIN_LINKED_FROM_SESSION",
      afterJson: { channelId: input.channelId, providerId: input.providerId, matchesRecipient: customer.lineUserId === lineUserId } } });
    return "linked";
  }, { isolationLevel: "Serializable" }).catch(() => null);
  return result ?? "not_applicable";
}
