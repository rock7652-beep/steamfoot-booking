import "server-only";
import { prisma } from "@/lib/db";
import { claimChatEntryNotificationIdentity, createTrialBookingChatLink } from "./trial-booking-chat-link";
import { resolveCentralMemberLiffIdForStore } from "@/lib/liff/central-member-config";

/**
 * Different LINE Providers give one person different ids for the store's
 * official account (Messaging) and the member area (Login). They are joined
 * only when the same visitor opens a one-time link that was sent into that
 * official-account chat and then passes LINE Login as an already verified
 * member. Ids are never assumed equal, and phone numbers prove nothing.
 */
export async function bridgeChatNotificationIdentity(input: {
  storeId: string; customerId: string; chatEntry: string;
}): Promise<"bridged" | "not_applicable"> {
  const messagingId = await claimChatEntryNotificationIdentity(input.chatEntry, input.storeId);
  if (!messagingId) return "not_applicable";
  const customer = await prisma.customer.findFirst({
    where: { id: input.customerId, storeId: input.storeId, mergedIntoCustomerId: null, userId: { not: null } },
    select: { id: true, lineUserId: true, lineLinkSource: true },
  });
  if (!customer) return "not_applicable";
  if (customer.lineUserId === messagingId) {
    if (customer.lineLinkSource === "BRIDGE") return "bridged";
    const updated = await prisma.customer.updateMany({
      where: { id: customer.id, lineUserId: messagingId, lineLinkStatus: "LINKED" },
      data: { lineLinkSource: "BRIDGE" },
    });
    return updated.count === 1 ? "bridged" : "not_applicable";
  }
  // A member with no recipient yet: receive notifications in this chat. A
  // different existing recipient stays untouched (existing rebind flow).
  if (customer.lineUserId) return "not_applicable";
  const taken = await prisma.customer.findFirst({ where: { storeId: input.storeId, lineUserId: messagingId }, select: { id: true } });
  if (taken) return "not_applicable";
  const updated = await prisma.customer.updateMany({
    where: { id: customer.id, lineUserId: null },
    data: { lineUserId: messagingId, lineLinkStatus: "LINKED", lineLinkedAt: new Date(), lineLinkSource: "BRIDGE" },
  });
  return updated.count === 1 ? "bridged" : "not_applicable";
}

/**
 * A one-time member-area link for this chat, offered only to a verified member
 * whose notification recipient is not yet proven to be them (e.g. bound by
 * phone in a different-Provider store). Opening it once completes the bridge.
 */
export async function memberBridgeLinkForChat(storeId: string, messagingId: string): Promise<string | null> {
  const store = await prisma.store.findUnique({ where: { id: storeId }, select: { slug: true, industryModule: true } });
  if (store?.industryModule !== "STEAMFOOT") return null;
  const memberLiff = resolveCentralMemberLiffIdForStore(store.slug);
  if (!memberLiff) return null;
  const link = await createTrialBookingChatLink({ storeId, channel: "LINE", chatIdentity: messagingId });
  const entry = new URL(link.url).searchParams.get("entry");
  if (!entry) return null;
  const url = new URL(`https://liff.line.me/${memberLiff}`);
  url.searchParams.set("chat", entry);
  return url.toString();
}
