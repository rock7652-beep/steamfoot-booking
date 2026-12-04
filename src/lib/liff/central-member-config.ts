export const CENTRAL_MEMBER_LIFF_ID = "2010761154-duGBs1Ng";
export const RETIRED_CENTRAL_MEMBER_LIFF_ID = "2009711308-47Ffoh9r";
export const CENTRAL_MEMBER_LINE_LOGIN_CHANNEL_ID = "2010761154";

export const CENTRAL_MEMBER_LIFF_ID_BY_STORE: Readonly<Record<string, string>> = {
  zhubei: CENTRAL_MEMBER_LIFF_ID,
  hsinchu: "2010761154-SWaHxZqg",
  taichung: "2010761154-D24uwxIB",
};

/**
 * Each official account opens the member LIFF whose endpoint is already scoped
 * to that store. All three apps belong to the same LINE Login channel, so the
 * verified LINE subject remains compatible while the URL store stays explicit.
 */
export function resolveCentralMemberLiffIdForStore(
  storeSlug: string | null | undefined,
): string | null {
  if (!storeSlug) return null;
  return resolveStoreProviderLogin(storeSlug)?.memberLiffId ?? CENTRAL_MEMBER_LIFF_ID_BY_STORE[storeSlug] ?? null;
}

/**
 * A store whose own LINE Provider also holds a LINE Login channel. Within one
 * Provider a person has one LINE user id, so the member's Login id equals their
 * id in the store's official-account chat: login and notifications refer to the
 * same LINE identity. Checked in LINE Developers Console (2026-12-04): Zhubei
 * Messaging 2010835815 and Login 2011147985 are both in Provider 2005377483.
 *
 * Switched on by the public member LIFF id (created in that Login channel); until
 * it is set the store keeps the central channel. The existing trial LIFF of the
 * same channel is reused unchanged.
 */
const ZHUBEI_PROVIDER_LOGIN = { providerId: "2005377483", channelId: "2011147985", trialLiffId: "2011147985-tQ5wrAdH" } as const;

export function resolveStoreProviderLogin(storeSlug: string | null | undefined): {
  providerId: string; channelId: string; trialLiffId: string; memberLiffId: string;
} | null {
  if (storeSlug !== "zhubei") return null;
  // Literal reference: Next.js inlines public values for client components.
  const memberLiffId = process.env.NEXT_PUBLIC_ZHUBEI_MEMBER_LIFF_ID?.trim();
  if (!memberLiffId || memberLiffId === ZHUBEI_PROVIDER_LOGIN.trialLiffId ||
      !new RegExp(`^${ZHUBEI_PROVIDER_LOGIN.channelId}-[A-Za-z0-9]+$`).test(memberLiffId)) return null;
  return { ...ZHUBEI_PROVIDER_LOGIN, memberLiffId };
}

/**
 * LIFF 的 idToken 必須用其所屬 LINE Login channel 驗證，不能沿用網頁版
 * OAuth channel。環境變數只供日後遷移覆寫；公開 channel ID 不是密鑰。
 */
export function resolveCentralMemberLineLoginChannelId(): string {
  return (
    process.env.CENTRAL_MEMBER_LINE_LOGIN_CHANNEL_ID?.trim() ||
    CENTRAL_MEMBER_LINE_LOGIN_CHANNEL_ID
  );
}

export function replaceRetiredCentralMemberLiffId(
  liffId: string | null,
): string {
  return !liffId || liffId === RETIRED_CENTRAL_MEMBER_LIFF_ID
    ? CENTRAL_MEMBER_LIFF_ID
    : liffId;
}
