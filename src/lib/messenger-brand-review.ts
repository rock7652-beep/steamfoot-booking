// This live brand Page must stay isolated even after the review configuration is removed.
// Use the Page asset ID (not the public profile ID). Never infer a tester from a message.
export const BRAND_REVIEW_PAGE = '1480746798455714';

export function brandReviewScope(now = Date.now()) {
  const env = process.env;
  const store = env.MESSENGER_ONBOARDING_REVIEW_STORE_IDS?.trim();
  const user = env.MESSENGER_ONBOARDING_REVIEW_USER_IDS?.trim();
  const tester = env.MESSENGER_BRAND_REVIEW_PSID?.trim();
  const start = Date.parse(env.MESSENGER_BRAND_REVIEW_START_UTC ?? '');
  const end = Date.parse(env.MESSENGER_BRAND_REVIEW_END_UTC ?? '');
  if (env.MESSENGER_ONBOARDING_RELEASE !== 'review' || !store || !user ||
      !/^[\w-]+$/.test(store) || !/^[\w-]+$/.test(user) ||
      !tester || !/^\d+$/.test(tester) || tester === BRAND_REVIEW_PAGE ||
      !(start <= now && now < end && end - start <= 86400000)) return null;
  return { store, user, tester, start };
}

export function reviewEventAllowed(event: {
  sender?: { id?: string }; recipient?: { id?: string };
  message?: { is_echo?: boolean }; timestamp?: number;
}) {
  const scope = brandReviewScope();
  if (!scope || typeof event?.timestamp !== 'number' ||
      event.timestamp < scope.start || event.timestamp > Date.now()) return false;
  return event.message?.is_echo === true
    ? event.sender?.id === BRAND_REVIEW_PAGE && event.recipient?.id === scope.tester
    : event.sender?.id === scope.tester && event.recipient?.id === BRAND_REVIEW_PAGE;
}

export function brandReviewAI(storeId: string, pageId: string) {
  const scope = brandReviewScope();
  return pageId === BRAND_REVIEW_PAGE && scope?.store === storeId &&
    process.env.MESSENGER_AI_RELEASE === 'review' ? scope : null;
}
