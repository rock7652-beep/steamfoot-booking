import "server-only";
import { prisma } from "@/lib/db";
import { resolveCentralMemberCustomerForStore } from "./central-member-resolver";

/** Marks Accounts joined here, so code that needs the member's central LINE id skips them. */
export const STORE_PROVIDER_ACCOUNT_SCOPE_PREFIX = "store-provider:";

/** The member's central LINE login Accounts: excludes store-Provider ids joined here. */
export function centralLineAccountWhere(userId: string) {
  return { userId, provider: "line", OR: [{ scope: null }, { NOT: { scope: { startsWith: STORE_PROVIDER_ACCOUNT_SCOPE_PREFIX } } }] };
}

/**
 * A store moved its member login to a LINE Login channel in its own Provider
 * (see resolveStoreProviderLogin). An existing member signs in there with a
 * new, store-Provider LINE id. It is joined to their account only with a fresh
 * proof that the same LINE app just completed that member's existing central
 * LINE login (store-provider-bridge.ts). Staff accounts are never joined.
 *
 * The member's store record must already receive notifications at this LINE id
 * (an extra binding, never proof on its own).
 *
 * Never from a phone number, a name or a notification recipient alone. Nothing
 * is joined when the LINE id already belongs to anyone else, and this path
 * never changes notification recipients or their recorded source.
 */
export async function linkStoreProviderLogin(input: {
  storeId: string; lineUserId: string; channelId: string; providerId: string; proofUserId: string;
}): Promise<"linked" | "not_applicable"> {
  const userId = input.proofUserId;
  if (!userId || !/^U[0-9a-f]{32}$/.test(input.lineUserId) || !/^\d+$/.test(input.providerId)) return "not_applicable";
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
        select: { id: true, lineUserId: true, userId: true, identityLinks: { where: { userId }, select: { id: true } } } }),
    ]);
    if (user?.status !== "ACTIVE" || user.role !== "CUSTOMER" || !customer) return null;
    // Still this user's record inside the lock (a staff merge or unlink may have happened).
    if (customer.userId !== userId && customer.identityLinks.length === 0) return null;
    // The member's store record must already receive notifications at this LINE.
    // Not proof by itself (a phone can set it); it binds the central login to X.
    if (customer.lineUserId !== lineUserId) return null;
    if (account) return account.userId === userId ? "linked" : null;
    if (links.some(link => link.userId !== userId)) return null;
    // This LINE already receives another customer's notifications: not this member's to take.
    if (recipients.some(row => row.id !== customer.id && row.userId !== userId)) return null;
    await tx.account.create({ data: { userId, provider: "line", providerAccountId: lineUserId, type: "oauth",
      scope: STORE_PROVIDER_ACCOUNT_SCOPE_PREFIX + input.providerId } });
    await tx.auditLog.create({ data: { actorUserId: userId, storeId: input.storeId, targetType: "Customer",
      targetId: customer.id, action: "STORE_PROVIDER_LOGIN_LINKED",
      afterJson: { channelId: input.channelId, providerId: input.providerId, matchesRecipient: customer.lineUserId === lineUserId } } });
    return "linked";
  }, { isolationLevel: "Serializable" }).catch(() => null);
  return result ?? "not_applicable";
}

/**
 * Whether to offer the one-time central-login hop: only when this unknown LINE
 * already receives an existing customer member's notifications at this store.
 * New customers and other LINE users are never sent through the central LIFF.
 */
export async function shouldOfferProviderBridge(storeId: string, lineUserId: string): Promise<boolean> {
  if (!/^U[0-9a-f]{32}$/.test(lineUserId)) return false;
  const [account, member] = await Promise.all([
    prisma.account.findUnique({ where: { provider_providerAccountId: { provider: "line", providerAccountId: lineUserId } }, select: { id: true } }),
    prisma.customer.findFirst({ where: { storeId, lineUserId, mergedIntoCustomerId: null,
      OR: [{ userId: { not: null } }, { identityLinks: { some: {} } }] }, select: { id: true } }),
  ]);
  return !account && Boolean(member);
}

/** The member's store record receives notifications at exactly this LINE id. */
export async function customerReceivesAt(customerId: string, lineUserId: string): Promise<boolean> {
  return Boolean(await prisma.customer.findFirst({ where: { id: customerId, lineUserId, mergedIntoCustomerId: null }, select: { id: true } }));
}
