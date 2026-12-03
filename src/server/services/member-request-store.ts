import { resolveStoreBySlug, resolveStoreSlugForLiff } from "@/lib/store-resolver";
import { verifiedChannelCustomer } from "@/lib/verified-channel-customer";

/** Resolve the visible store, then let the membership/link checks authorize it. */
export async function resolveMemberRequestStoreId(fallbackStoreId: string | null) {
  // A server-verified channel customer (the store's own LINE webhook) acts only in the store that received the
  // message; no request header can move it to another store.
  const channel = verifiedChannelCustomer();
  if (channel) return channel.storeId;
  const requestSlug = await resolveStoreSlugForLiff().catch(() => null);
  if (requestSlug) {
    const store = await resolveStoreBySlug(requestSlug).catch(() => null);
    if (store) return store.id;
  }
  return fallbackStoreId;
}
