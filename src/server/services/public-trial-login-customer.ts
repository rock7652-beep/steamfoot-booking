import "server-only";
import { STORE_PROVIDER_ACCOUNT_SCOPE_PREFIX } from "./store-provider-login-link";
import { prisma } from "@/lib/db";
import { normalizePhone } from "@/lib/normalize";
import { resolveCentralMemberLineLoginChannelId, resolveStoreProviderLogin } from "@/lib/liff/central-member-config";
import type { TrialBookingChatLinkContext } from "./trial-booking-chat-link";
import { isTrustedLineLinkSource } from "./line-link-trust";

const customerSelect = { id: true, name: true, assignedStaffId: true,
  lineUserId: true, lineLinkStatus: true } as const;

/** Internal: accepts only a server-resolved, encrypted, unexpired booking entry.
 * A new record captures its verified Login identity atomically. A phone never
 * authorizes adoption of an existing record with a different notification id.
 */
export async function resolvePublicTrialLoginCustomer(input: {
  entry: TrialBookingChatLinkContext; name: string; phone: string;
}) {
  const proof = input.entry.verifiedLogin;
  const phone = normalizePhone(input.phone);
  if (!proof || input.entry.channel !== "LINE" || !/^\d+$/.test(proof.channelId) ||
      !/^U[0-9a-f]{32}$/.test(proof.lineUserId) || !/^09\d{8}$/.test(phone) || !input.name.trim()) return { status: "conflict" as const };
  try {
    return await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Store" WHERE id=${input.entry.storeId} FOR UPDATE`;
      const store = await tx.store.findUnique({ where: { id: input.entry.storeId }, select: { industryModule: true, slug: true } });
      if (store?.industryModule !== "STEAMFOOT" || !["zhubei", "hsinchu", "taichung"].includes(store.slug)) return { status: "conflict" as const };
      // The central Login channel, or this store's own-Provider Login channel once switched on.
      if (proof.channelId !== resolveCentralMemberLineLoginChannelId() &&
          proof.channelId !== resolveStoreProviderLogin(store.slug)?.channelId) return { status: "conflict" as const };
      const entry = await tx.trialBookingLink.findFirst({ where: { id: input.entry.linkId,
        storeId: input.entry.storeId, channel: "LINE", consumedAt: null, expiresAt: { gt: new Date() } }, select: { id: true } });
      if (!entry) return { status: "conflict" as const };
      const [account, links, phoneOwner, candidates] = await Promise.all([
        tx.account.findUnique({ where: { provider_providerAccountId: { provider: "line", providerAccountId: proof.lineUserId } },
          select: { userId: true, user: { select: { id: true, status: true, customer: { select: { id: true } } } } } }),
        tx.customerIdentityLink.findMany({ where: { provider: "line", providerAccountId: proof.lineUserId },
          select: { userId: true, storeId: true, customerId: true } }),
        tx.user.findUnique({ where: { phone_role: { phone, role: "CUSTOMER" } }, select: { id: true } }),
        tx.customer.findMany({ where: { storeId: input.entry.storeId, phone },
          select: { id: true, userId: true, lineUserId: true, lineLinkSource: true, mergedIntoCustomerId: true,
            identityLinks: { select: { id: true } } }, take: 2 }),
      ]);
      if (account?.user.status !== undefined && account.user.status !== "ACTIVE") return { status: "conflict" as const };
      if (links.some(link => link.userId !== account?.userId) || (phoneOwner && phoneOwner.id !== account?.userId)) return { status: "conflict" as const };
      const storeLinks = links.filter(link => link.storeId === input.entry.storeId);
      // The store notification id this visit proved: the chat entry's Messaging
      // id (different Provider) or the Login id itself when it is reachable.
      const notificationId = input.entry.notificationLineUserId ??
        (input.entry.notificationVerified === true ? proof.lineUserId : undefined);
      // A chat entry proves only who received the link, not who opened it (it can
      // be forwarded). Such an id is joined only to a record created by this
      // booking; existing records accept only the visitor's own Login id.
      const chatProven = Boolean(notificationId && notificationId !== proof.lineUserId);
      if (storeLinks.length > 1 || candidates.length > 1) return { status: "conflict" as const };
      if (storeLinks.length) {
        const linked = await tx.customer.findFirst({ where: { id: storeLinks[0].customerId,
          storeId: input.entry.storeId, mergedIntoCustomerId: null,
          OR: [{ userId: null }, { userId: account!.userId }] }, select: customerSelect });
        if (!linked || (candidates.length && candidates[0].id !== linked.id)) return { status: "conflict" as const };
        // A verified member without a recipient: join their own reachable Login id.
        if (notificationId && !chatProven && !linked.lineUserId && !(await tx.customer.findFirst({ where: {
          storeId: input.entry.storeId, lineUserId: notificationId }, select: { id: true } }))) {
          const joined = await tx.customer.update({ where: { id: linked.id }, data: {
            lineUserId: notificationId, lineLinkStatus: "LINKED", lineLinkedAt: new Date(),
            lineLinkSource: "LOGIN" }, select: customerSelect });
          return { status: "resolved" as const, customer: joined, customerCreated: false, ownerId: account!.userId };
        }
        return { status: "resolved" as const, customer: linked, customerCreated: false, ownerId: account!.userId };
      }
      const candidate = candidates[0];
      // Existing records require the actual verified owner or an exact,
      // independently proven notification subject that was itself bound by a
      // trusted source. No name/phone shortcut; a phone-only binding is not proof.
      if (candidate && (candidate.mergedIntoCustomerId || candidate.identityLinks.length ||
          (candidate.userId ? candidate.userId !== account?.userId :
            !notificationId || chatProven || candidate.lineUserId !== notificationId ||
            !isTrustedLineLinkSource(candidate.lineLinkSource)))) return { status: "conflict" as const };
      // Join the proven notification id only when no other record in this store
      // already receives it; otherwise the booking proceeds without it.
      const notificationFree = notificationId && !(await tx.customer.findFirst({ where: {
        storeId: input.entry.storeId, lineUserId: notificationId, ...(candidate ? { id: { not: candidate.id } } : {}) }, select: { id: true } }));
      const joinNotification = notificationFree && (!candidate || (!candidate.lineUserId && !chatProven)) ? {
        lineUserId: notificationId, lineLinkStatus: "LINKED" as const, lineLinkedAt: new Date(),
        lineLinkSource: chatProven ? "CHAT" as const : "LOGIN" as const,
      } : {};
      if (candidate && await tx.centralMemberLinkReviewRequest.findFirst({ where: {
        storeId: input.entry.storeId, customerId: candidate.id, type: "UNLINK_REQUEST", status: "APPROVED" }, select: { id: true } })) return { status: "conflict" as const };
      let ownerId = account?.userId;
      if (!ownerId) {
        ownerId = (await tx.user.create({ data: { name: input.name.trim(), phone,
          role: "CUSTOMER", status: "ACTIVE" }, select: { id: true } })).id;
        const storeProvider = resolveStoreProviderLogin(store.slug);
        await tx.account.create({ data: { userId: ownerId, provider: "line",
          providerAccountId: proof.lineUserId, type: "oauth",
          // Same marker as the session join: this id is not the member's central LINE id.
          ...(storeProvider && proof.channelId === storeProvider.channelId
            ? { scope: STORE_PROVIDER_ACCOUNT_SCOPE_PREFIX + storeProvider.providerId } : {}) } });
      }
      const customer = candidate
        ? await tx.customer.update({ where: { id: candidate.id }, data: {
            ...(!candidate.userId && !account?.user.customer ? { userId: ownerId } : {}), authSource: "LINE",
            ...joinNotification,
          }, select: customerSelect })
        : await tx.customer.create({ data: { storeId: input.entry.storeId, name: input.name.trim(), phone,
            ...(!account?.user.customer ? { userId: ownerId } : {}), authSource: "LINE", customerStage: "LEAD", selfBookingEnabled: false,
            ...joinNotification,
          }, select: customerSelect });
      await tx.customerIdentityLink.create({ data: { userId: ownerId, storeId: input.entry.storeId,
        customerId: customer.id, provider: "line", providerAccountId: proof.lineUserId, lineUserId: proof.lineUserId } });
      await tx.auditLog.create({ data: { actorUserId: ownerId, storeId: input.entry.storeId,
        targetType: "Customer", targetId: customer.id, action: "PUBLIC_TRIAL_VERIFIED_LOGIN_CAPTURE",
        afterJson: { entryId: input.entry.linkId, channelId: proof.channelId,
          customerCreated: !candidate, notificationIdentitySeparate: true,
          notificationJoined: Boolean(joinNotification.lineUserId) } } });
      return { status: "resolved" as const, customer, customerCreated: !candidate, ownerId };
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    return { status: code === "P2002" || code === "P2034" ? "conflict" as const : "unavailable" as const };
  }
}
