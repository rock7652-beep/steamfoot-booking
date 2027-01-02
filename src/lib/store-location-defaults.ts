import { storeAddress as ZHUBEI_ADDRESS } from "@/lib/liff/messages";

// Previously verified store locations from the public trial booking page.
export const STORE_LOCATION_DEFAULTS: Record<
  string,
  { address: string; mapUrl: string }
> = {
  hsinchu: {
    address: "新竹市東區建中路120號",
    mapUrl: "https://maps.app.goo.gl/1B8JM16qriMtUDvs5?g_st=ic",
  },
  taichung: {
    address: "台中市梧棲區大智路二段239號",
    mapUrl: "https://maps.app.goo.gl/YLgzPuG5BmBZqWuR8?g_st=ic",
  },
};

/** The address every customer page shows: the store's own setting first, then its verified default. Never another store's. */
export function resolveStoreAddress(slug: string, configured: string | null | undefined): string {
  if (configured?.trim()) return configured;
  return STORE_LOCATION_DEFAULTS[slug]?.address ?? (slug === "zhubei" ? ZHUBEI_ADDRESS : "");
}
