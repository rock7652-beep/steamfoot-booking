import "server-only";
import { prisma } from "@/lib/db";
import { probeStoreLineRecipient } from "@/lib/line";
import { resolveCentralMemberCustomerForStore } from "./central-member-resolver";

/**
 * A store moved its member login to a LINE Login channel in its own Provider
 * (see resolveStoreProviderLogin). An existing member signs in there with a
 * new, store-Provider LINE id. It is joined to their account only when, in the
 * same browser, they already hold a verified session of that member account:
 * the session proves the member, the fresh ID token proves the LINE id.
 *
 * Never from a phone number, a name or a notification recipient alone. Nothing
 * is joined when the LINE id already belongs to anyone else. The recipient is
 * changed only when the member has none (this LINE must be a friend of the
 * store); a different existing recipient stays with the existing rebind flow.
 */
export async function linkStoreProviderLoginFromSession(input: {
  storeId: string; lineUserId: string; channelId: string; sessionUserId: string | null | undefined;
}): Promise<"linked" | "not_applicable"> {
  const userId = input.sessionUserId;
  if (!userId || !/^U[0-9a-f]{32}$/.test(input.lineUserId)) return "not_applicable";
  const membership = await resolveCentralMemberCustomerForStore(userId, input.storeId);
  if (!membership) return "not_applicable";
  const lineUserId = input.lineUserId;

  const result = await prisma.$transaction(async tx => {
    const [user, account, links, recipients, customer] = await Promise.all([
      tx.user.findUnique({ where: { id: userId }, select: { status: true } }),
      tx.account.findUnique({ where: { provider_providerAccountId: { provider: "line", providerAccountId: lineUserId } }, select: { userId: true } }),
      tx.customerIdentityLink.findMany({ where: { OR: [{ providerAccountId: lineUserId }, { lineUserId }] }, select: { userId: true } }),
      tx.customer.findMany({ where: { lineUserId, mergedIntoCustomerId: null }, select: { id: true, userId: true } }),
      tx.customer.findFirst({ where: { id: membership.customerId, storeId: input.storeId, mergedIntoCustomerId: null },
        select: { id: true, lineUserId: true } }),
    ]);
    if (user?.status !== "ACTIVE" || !customer) return null;
    if (account) return account.userId === userId ? { customer, created: false } : null;
    if (links.some(link => link.userId !== userId)) return null;
    // This LINE already receives another customer's notifications: not this member's to take.
    if (recipients.some(row => row.id !== customer.id && row.userId !== userId)) return null;
    await tx.account.create({ data: { userId, provider: "line", providerAccountId: lineUserId, type: "oauth" } });
    if (customer.lineUserId === lineUserId) {
      // The recipient is now proven: the member's own verified login in the store's Provider.
      await tx.customer.updateMany({ where: { id: customer.id, lineUserId }, data: { lineLinkSource: "LOGIN" } });
    }
    await tx.auditLog.create({ data: { actorUserId: userId, storeId: input.storeId, targetType: "Customer",
      targetId: customer.id, action: "STORE_PROVIDER_LOGIN_LINKED_FROM_SESSION",
      afterJson: { channelId: input.channelId, recipientProven: customer.lineUserId === lineUserId } } });
    return { customer, created: true };
  }, { isolationLevel: "Serializable" }).catch(() => null);
  if (!result) return "not_applicable";

  // A member without a recipient gets notifications in this chat, only if the
  // store can actually reach this LINE (a friend that has not blocked it).
  if (!result.customer.lineUserId && (await probeStoreLineRecipient(input.storeId, lineUserId).catch(() => null))?.status === "COMPATIBLE") {
    await prisma.customer.updateMany({
      where: { id: result.customer.id, lineUserId: null, NOT: { identityLinks: { some: { userId: { not: userId } } } } },
      data: { lineUserId, lineLinkStatus: "LINKED", lineLinkedAt: new Date(), lineLinkSource: "LOGIN" },
    }).catch(() => undefined);
  }
  return "linked";
}
