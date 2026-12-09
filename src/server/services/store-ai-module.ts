import "server-only";
import { isTrustedLineLinkSource } from "./line-link-trust";
import { getStoreIndustryModule } from "@/lib/industry-module-server";
import { storeAiModuleOf, type StoreAiModule } from "@/lib/ai-butler-settings";
import { prisma } from "@/lib/db";
import { getConfiguredStoreLine, readStoreLineConfigs, storeLineIdentityProvider } from "@/lib/store-line-config";
import { getLineConfigForStore, resolveLineStoreSlug } from "@/lib/line-config";
import { resolveVerifiedLineCustomer } from "./verified-line-customer";
import { resolveCentralMemberCustomerForStore } from "./central-member-resolver";

/** The store AI module this store is served by, or null when the store AI does not serve its industry yet. */
export async function readStoreAiModule(storeId: string): Promise<StoreAiModule | null> {
  return storeAiModuleOf(await getStoreIndustryModule(storeId));
}

/**
 * The verified member behind a LINE user of this store's official account, per module (the same identity the
 * module's member area uses). Steamfoot also supports the store's trusted notification links. Course and beauty use the configured OA's login provider
 * (resolveVerifiedLineCustomer, never phone or name), and only while the account's member role is enabled.
 * Any doubt returns null: the customer gets general help only.
 */
export async function resolveStoreAiLineMember(storeId: string, module: StoreAiModule, lineUserId: string, database = prisma)
  : Promise<{ id: string; userId: string | null; name: string } | null> {
  if (module === "steamfoot") {
    try {
      const config = getConfiguredStoreLine(storeId);
      const identityProvider = config ? storeLineIdentityProvider(config) : resolveLineStoreSlug(storeId) ? "line" : null;
      const [member, recipients] = await Promise.all([
        // Same resolver and Account/identity-link rules as the member area's LINE login (exchange/credentials):
        // whoever the member area signs in with this LINE id is the member here. A LINE id is unique per
        // Provider, so a store-Provider id is only ever held by that Provider's logins (old store channel,
        // bridge, staff-confirmed connection); no extra Account marker is required.
        identityProvider ? resolveVerifiedLineCustomer(storeId, lineUserId, {
          identityProvider,
          explainFailure: true,
          loginIdentityOnly: true,
        }) : null,
        database.customer.findMany({
          where: { storeId, lineUserId, lineLinkStatus: "LINKED", mergedIntoCustomerId: null },
          select: { id: true, userId: true, name: true, lineLinkSource: true }, take: 2,
        }),
      ]);
      if (recipients.length > 1) return null;
      const [recipient] = recipients;
      if (member) return !recipient || recipient.id === member.id
        ? { id: member.id, userId: member.userId, name: member.name } : null;
      // Keep existing store-approved bindings, including records without a Login account.
      if (!recipient || !isTrustedLineLinkSource(recipient.lineLinkSource)) return null;
      if (recipient.userId) {
        const [active, linked] = await Promise.all([
          database.user.findFirst({ where: { id: recipient.userId, status: "ACTIVE" }, select: { id: true } }),
          resolveCentralMemberCustomerForStore(recipient.userId, storeId),
        ]);
        if (!active || linked?.customerId !== recipient.id) return null;
      }
      return { id: recipient.id, userId: recipient.userId, name: recipient.name };
    } catch {
      // Conflicting identities and unavailable verification must not fall back to a recipient.
      return null;
    }
  }
  const config = getConfiguredStoreLine(storeId);
  // Without the store's own configured OA, the LINE user id cannot be matched to a login identity safely.
  if (!config) return null;
  const member = await resolveVerifiedLineCustomer(storeId, lineUserId, { identityProvider: storeLineIdentityProvider(config) }).catch(() => null);
  if (!member) return null;
  // 美業 (P4-1): the member the 美業 member portal itself would act as (beautyMember): an active login account whose
  // central membership in this store is this same customer. Any mismatch is general help only.
  if (module === "beauty") {
    if (!member.userId) return null;
    const [active, linked] = await Promise.all([
      database.user.findFirst({ where: { id: member.userId, status: "ACTIVE" }, select: { id: true } }),
      resolveCentralMemberCustomerForStore(member.userId, storeId).catch(() => null),
    ]);
    return active && linked?.customerId === member.id ? { id: member.id, userId: member.userId, name: member.name } : null;
  }
  const link = await database.staffMemberLink.findUnique({
    where: { uq_staff_member_link_user_store: { userId: member.userId, storeId } }, select: { courseMemberEnabled: true },
  });
  if (link?.courseMemberEnabled === false) return null;
  return { id: member.id, userId: member.userId, name: member.name };
}

/** Whether the module's own service is open for this store right now (美業: module, store status and basic booking,
 * as every 美業 page checks). The other modules have no extra gate here. */
export async function storeAiModuleServing(storeId: string, module: StoreAiModule): Promise<boolean> {
  if (module !== "beauty") return true;
  const { requireBeauty } = await import("@/server/beauty/access");
  return requireBeauty(storeId).then(() => true, () => false);
}

/**
 * Whether the official LINE account the store AI answers on is ready (status only; no value leaves the server).
 * Steamfoot: the store's LINE channel. Course: the store's own configured OA with both channel secrets present, and
 * not shared with another store (a shared OA keeps its explicit store choice, so the AI does not answer there).
 */
export function storeAiLineConnected(storeId: string, module: StoreAiModule): boolean {
  if (module === "steamfoot") {
    const line = getLineConfigForStore(storeId);
    return Boolean(line.accessToken && line.channelSecret);
  }
  try {
    const config = getConfiguredStoreLine(storeId);
    if (!config || !process.env[config.accessTokenEnv] || !process.env[config.channelSecretEnv]) return false;
    return readStoreLineConfigs().filter((entry) => entry.destination === config.destination).length === 1;
  } catch { return false; }
}
