import { BRAND_REVIEW_PAGE, brandReviewAI } from '@/lib/messenger-brand-review';
import type { PrismaClient } from '@prisma/client';
import { resolveEffectiveEntitlement } from '@/lib/effective-entitlement';
import { FEATURES } from '@/lib/feature-flags';
import type { ChannelConnection } from '@/lib/store-channel-credentials';

export function publicMessengerAvailable() {
  return process.env.MESSENGER_ONBOARDING_RELEASE === 'public'
    && process.env.MESSENGER_AI_RELEASE === 'public';
}

export function requestedPublicAI(row: ChannelConnection | undefined, storeId: string, page: string) {
  return page !== BRAND_REVIEW_PAGE && publicMessengerAvailable() && row?.storeId === storeId && row.accountId === page
    && row.enabled && Boolean(row.verifiedAt) && row.credential.aiEnabled === true
    && !row.credential.revoked && !row.credential.pending;
}

export async function messengerEntitled(db: Pick<PrismaClient, 'storeFeatureEntitlement'>, storeId: string) {
  const rows = await db.storeFeatureEntitlement.findMany({
    where: { storeId, featureKey: { in: [FEATURES.AI_BUTLER, FEATURES.MESSENGER_AI] } },
    select: { featureKey: true, status: true, startsAt: true, expiresAt: true },
  });
  return [FEATURES.AI_BUTLER, FEATURES.MESSENGER_AI].every(key =>
    resolveEffectiveEntitlement(false, rows.find(row => row.featureKey === key) ?? null).enabled);
}

export function requestedReviewAI(row: ChannelConnection | undefined, storeId: string, page: string, sender?: string) {
  const scope = brandReviewAI(storeId, page);
  return !!scope && scope.tester === sender && row?.storeId === storeId && row.accountId === page
    && row.enabled && !!row.verifiedAt && !!row.revision && row.credential.aiEnabled === true
    && !row.credential.revoked && !row.credential.pending;
}
