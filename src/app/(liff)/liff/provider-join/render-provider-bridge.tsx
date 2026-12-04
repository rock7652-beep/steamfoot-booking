import { notFound } from "next/navigation";
import { resolveProviderBridgeCentralLiffId, resolveStoreProviderLogin } from "@/lib/liff/central-member-config";
import { resolveStoreSlugForLiff } from "@/lib/store-resolver";
import { ProviderBridge } from "./provider-bridge";

/** The store's central member LIFF at /provider-join (see store-provider-bridge.ts). */
export async function renderProviderBridge() {
  const storeSlug = await resolveStoreSlugForLiff();
  const providerLogin = resolveStoreProviderLogin(storeSlug);
  const centralLiffId = storeSlug ? resolveProviderBridgeCentralLiffId(storeSlug) : undefined;
  if (!storeSlug || !providerLogin || !centralLiffId) notFound();
  return <ProviderBridge storeSlug={storeSlug} centralLiffId={centralLiffId} memberLiffId={providerLogin.memberLiffId} />;
}

