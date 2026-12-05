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

/**
 * Isolated LINE acceptance of the store-Provider login (2026-12-04, user authorized).
 * Nonsecret LIFF ids whose endpoints point at this exact branch's Vercel Preview, never
 * at production. Read only on the server of that Preview, with both database
 * connections on the isolated steamfoot-preview project (build also asserts it in
 * scripts/consultation-preview-scope.mjs). Production never reads these values.
 * Created in LINE Developers Console by the user (2026-12-04), endpoints on the branch alias.
 */
export const STORE_PROVIDER_ACCEPTANCE_BRANCH = "claude/steamfoot-line-binding-ai-fix-7npsxm";
export const STORE_PROVIDER_ACCEPTANCE_LIFF = { member: "2011147985-edt9qvos", trial: "2011147985-mCQP5hOn", central: "2010761154-W8i4bNBH" } as const;
const ISOLATED_PREVIEW_PROJECT = "ttworfzgwejdeolegkxl";

export function resolveStoreProviderAcceptanceLiff(
  env: Readonly<Record<string, string | undefined>> = process.env,
  ids: { member: string; trial: string; central: string } = STORE_PROVIDER_ACCEPTANCE_LIFF,
): { member: string; trial: string; central: string } | null {
  if (typeof window !== "undefined" || env.VERCEL !== "1" || env.VERCEL_ENV !== "preview" ||
      env.VERCEL_GIT_COMMIT_REF !== STORE_PROVIDER_ACCEPTANCE_BRANCH ||
      env.VERCEL_GIT_REPO_OWNER !== "rock7652-beep" || env.VERCEL_GIT_REPO_SLUG !== "steamfoot-booking") return null;
  const isolated = (value: string | undefined) => {
    if (!value) return false;
    try {
      const url = new URL(value);
      return url.username === `postgres.${ISOLATED_PREVIEW_PROJECT}` || url.hostname === `db.${ISOLATED_PREVIEW_PROJECT}.supabase.co`;
    } catch { return false; }
  };
  if (!isolated(env.DATABASE_URL) || !isolated(env.DIRECT_URL)) return null;
  if (!/^2011147985-[A-Za-z0-9]+$/.test(ids.member) || !/^2011147985-[A-Za-z0-9]+$/.test(ids.trial) ||
      !/^2010761154-[A-Za-z0-9]+$/.test(ids.central)) return null;
  // Never one of the production apps.
  if ([ids.member, ids.trial, ids.central].some(id => id === "2011147985-FEmIGbUf" || id === ZHUBEI_PROVIDER_LOGIN.trialLiffId ||
      Object.values(CENTRAL_MEMBER_LIFF_ID_BY_STORE).includes(id)) || ids.member === ids.trial) return null;
  return { member: ids.member, trial: ids.trial, central: ids.central };
}

/** The central member LIFF that opens /provider-join for this store. */
export function resolveProviderBridgeCentralLiffId(storeSlug: string): string | null {
  if (storeSlug === "zhubei") {
    const acceptance = resolveStoreProviderAcceptanceLiff();
    if (acceptance) return acceptance.central;
  }
  return CENTRAL_MEMBER_LIFF_ID_BY_STORE[storeSlug] ?? null;
}

/**
 * The LINE Provider of a store's own Official Account when it is not the central Login Provider (fixed by the
 * store's LINE setup, independent of whether its member login has been switched). An id this OA sees is that
 * Provider's id, never the member's central LINE id. Add a store here when its OA moves to its own Provider.
 */
export function storeOwnLineProviderId(storeSlug: string | null | undefined): string | null {
  return storeSlug === "zhubei" ? ZHUBEI_PROVIDER_LOGIN.providerId : null;
}

export function resolveStoreProviderLogin(storeSlug: string | null | undefined): {
  providerId: string; channelId: string; trialLiffId: string; memberLiffId: string;
} | null {
  if (storeSlug !== "zhubei") return null;
  const acceptance = resolveStoreProviderAcceptanceLiff();
  if (acceptance) return { ...ZHUBEI_PROVIDER_LOGIN, trialLiffId: acceptance.trial, memberLiffId: acceptance.member };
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
