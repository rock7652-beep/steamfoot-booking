import "server-only";
import { prisma } from "@/lib/db";
import { resolveStoreProviderLogin, storeOwnLineProviderId } from "@/lib/liff/central-member-config";
import { resolveCentralMemberCustomerForStore } from "./central-member-resolver";
import { closeLoginReviewReminder, loginRequestKey } from "./liff-login-review-reminder";

/** Marks Accounts joined here, so code that needs the member's central LINE id skips them. */
export const STORE_PROVIDER_ACCOUNT_SCOPE_PREFIX = "store-provider:";

/** The member's central LINE login Accounts: excludes store-Provider ids joined here. */
export function centralLineAccountWhere(userId: string) {
  return { userId, provider: "line", OR: [{ scope: null }, { NOT: { scope: { startsWith: STORE_PROVIDER_ACCOUNT_SCOPE_PREFIX } } }] };
}

/**
 * The Account marker for a LINE id verified on this store's own-Provider Login
 * channel (null for the central channel), so every path that adds such an id
 * to a member marks it the same way.
 */
export function storeProviderAccountScope(storeSlug: string | null | undefined, channelId: string): string | null {
  const login = resolveStoreProviderLogin(storeSlug);
  return login && login.channelId === channelId ? STORE_PROVIDER_ACCOUNT_SCOPE_PREFIX + login.providerId : null;
}

/** The Account marker for a LINE id taken from this store's own Official Account (e.g. a staff phone rebind). */
export function storeOwnLineAccountScope(storeSlug: string | null | undefined): string | null {
  const providerId = storeOwnLineProviderId(storeSlug);
  return providerId ? STORE_PROVIDER_ACCOUNT_SCOPE_PREFIX + providerId : null;
}

/**
 * A store moved its member login to a LINE Login channel in its own Provider
 * (see resolveStoreProviderLogin). An existing member signs in there with a
 * new, store-Provider LINE id. It is joined to their account only with a fresh
 * proof that the same LINE app just completed that member's existing central
 * LINE login (store-provider-bridge.ts). Staff accounts are never joined.
 *
 * The proof is the two LINE-signed logins themselves, not the store data: the
 * store's notification recipient is not required to equal this id, because
 * older records hold the member's central Login id there (or none) and would
 * otherwise never join. Never from a phone number, a name or a notification
 * recipient. Nothing is joined when the LINE id already belongs to anyone else
 * (another Account, identity link, or another person's notification recipient),
 * and this path never changes notification recipients or their recorded source.
 */
export async function linkStoreProviderLogin(input: {
  storeId: string; lineUserId: string; channelId: string; providerId: string; proofUserId: string;
}): Promise<"linked" | "not_applicable"> {
  const userId = input.proofUserId;
  if (!userId || !/^U[0-9a-f]{32}$/.test(input.lineUserId) || !/^\d+$/.test(input.providerId)) return "not_applicable";
  const membership = await resolveCentralMemberCustomerForStore(userId, input.storeId);
  if (!membership) return "not_applicable";
  const lineUserId = input.lineUserId;

  const attempt = () => prisma.$transaction(async tx => {
    const scope = STORE_PROVIDER_ACCOUNT_SCOPE_PREFIX + input.providerId;
    const [user, account, links, recipients, customer, joined] = await Promise.all([
      tx.user.findUnique({ where: { id: userId }, select: { status: true, role: true } }),
      tx.account.findUnique({ where: { provider_providerAccountId: { provider: "line", providerAccountId: lineUserId } }, select: { userId: true } }),
      tx.customerIdentityLink.findMany({ where: { OR: [{ providerAccountId: lineUserId }, { lineUserId }] }, select: { userId: true } }),
      tx.customer.findMany({ where: { lineUserId, mergedIntoCustomerId: null }, select: { id: true, userId: true } }),
      tx.customer.findFirst({ where: { id: membership.customerId, storeId: input.storeId, mergedIntoCustomerId: null },
        select: { id: true, lineUserId: true, userId: true, identityLinks: { where: { userId }, select: { id: true } } } }),
      tx.account.findFirst({ where: { userId, provider: "line", scope, NOT: { providerAccountId: lineUserId } }, select: { id: true } }),
    ]);
    if (user?.status !== "ACTIVE" || user.role !== "CUSTOMER" || !customer) return null;
    // Still this user's record inside the lock (a staff merge or unlink may have happened).
    if (customer.userId !== userId && customer.identityLinks.length === 0) return null;
    if (account) return account.userId === userId ? "linked" : null;
    // One LINE account has exactly one id per Provider: a member already joined here with another id is
    // a different LINE account (or a planted one), so it goes to the store instead of a silent second login.
    if (joined) return null;
    if (links.some(link => link.userId !== userId)) return null;
    // This LINE already receives another customer's notifications: not this member's to take.
    if (recipients.some(row => row.id !== customer.id && row.userId !== userId)) return null;
    await tx.account.create({ data: { userId, provider: "line", providerAccountId: lineUserId, type: "oauth", scope } });
    await tx.auditLog.create({ data: { actorUserId: userId, storeId: input.storeId, targetType: "Customer",
      targetId: customer.id, action: "STORE_PROVIDER_LOGIN_LINKED",
      afterJson: { channelId: input.channelId, providerId: input.providerId, matchesRecipient: customer.lineUserId === lineUserId } } });
    return customer.id;
  }, { isolationLevel: "Serializable" });
  // A concurrent write (serialization conflict) is retried once; the proof is already used,
  // so giving up here would send a real member to store review.
  const result = await attempt().catch(error => (error as { code?: string })?.code === "P2034" ? attempt() : null).catch(() => null);
  if (!result) return "not_applicable";
  if (result !== "linked") {
    // A login confirmation the member had already asked the store for is settled by this
    // login. Best effort: a reminder update never turns a completed login into a failure.
    await prisma.$transaction(tx => closeLoginReviewReminder(tx, { storeId: input.storeId, customerId: result,
      by: "系統（會員已完成 LINE 登入）", settledRequestKey: loginRequestKey(input.storeId, lineUserId) })).catch(() => console.error(JSON.stringify({ event: "login_review_reminder_close_failed", storeId: input.storeId })));
  }
  return "linked";
}

/**
 * Whether to offer the one-time central-login hop: an unclaimed LINE id (no
 * Account and no identity link anywhere). Who the member is is decided only by
 * the central login on the hop, never by store data here; a visitor who is not
 * a member comes straight back to the existing first-login flow, once a day.
 */
export async function shouldOfferProviderBridge(_storeId: string, lineUserId: string): Promise<boolean> {
  if (!/^U[0-9a-f]{32}$/.test(lineUserId)) return false;
  const [account, link] = await Promise.all([
    prisma.account.findUnique({ where: { provider_providerAccountId: { provider: "line", providerAccountId: lineUserId } }, select: { id: true } }),
    prisma.customerIdentityLink.findFirst({ where: { provider: "line", OR: [{ providerAccountId: lineUserId }, { lineUserId }] }, select: { id: true } }),
  ]);
  return !account && !link;
}
