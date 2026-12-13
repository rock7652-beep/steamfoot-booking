import { createHmac } from 'node:crypto';

export type MessengerInquiryInput = {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  referral?: unknown;
  message?: {
    mid?: string;
    text?: string;
    quick_reply?: { payload?: string };
    attachments?: unknown[];
    referral?: unknown;
    is_echo?: boolean;
    app_id?: number | string;
  };
  postback?: { mid?: string; payload?: string; referral?: unknown };
};

function adId(value: unknown): string | null {
  const id = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  return typeof id === 'string' && /^[1-9][0-9]{0,31}$/.test(id) ? id : null;
}

function referralData(input: unknown) {
  if (!input || typeof input !== 'object') return null;
  const referral = input as { source?: unknown; ad_id?: unknown };
  const id = adId(referral.ad_id);
  if (referral.source === 'ADS' || (!referral.source && id)) return { source: 'ADS', adId: id };
  if (referral.source === 'SHORTLINK' || referral.source === 'CUSTOMER_CHAT_PLUGIN') {
    return { source: referral.source, adId: null };
  }
  return null;
}

// Called only after signature validation and Page → store resolution.
export function messengerInquiryEvent(event: MessengerInquiryInput, storeId: string, pageId: string, secret: string) {
  const { message, postback, timestamp, sender } = event;
  const user = sender?.id;
  if (!secret || !storeId || !pageId || !user || user === pageId || event.recipient?.id !== pageId ||
      message?.is_echo || !timestamp || !Number.isSafeInteger(timestamp) ||
      timestamp < 1_000_000_000_000 || timestamp > Date.now() + 300_000) return null;

  const ref = referralData(event.referral) ?? referralData(postback?.referral) ?? referralData(message?.referral);
  const mid = postback?.mid || message?.mid;
  const action = postback?.payload || message?.quick_reply?.payload || message?.text;
  const text = typeof action === 'string' ? action.trim() : '';
  if (/^(SF-PAIR-|STEAMFOOT-(MIGRATE-)?)[0-9a-f]{24,32}$/i.test(text)) return null;
  const inquiry = typeof mid === 'string' && mid.length > 0 &&
    (text.length > 0 || (Array.isArray(message?.attachments) && message.attachments.length > 0));
  if (!inquiry && !ref) return null;

  const digest = (parts: unknown[]) => createHmac('sha256', secret)
    .update(JSON.stringify(['messenger-inquiry-v1', storeId, pageId, user, ...parts])).digest('hex');
  return {
    storeId, contactKey: digest(['contact']),
    eventKey: digest(inquiry ? ['message', mid] : ['referral', timestamp, ref?.source, ref?.adId]),
    kind: inquiry ? 'INQUIRY' : 'REFERRAL',
    source: ref?.source ?? 'UNKNOWN', adId: ref?.adId ?? null, occurredAt: new Date(timestamp),
  };
}

export async function captureMessengerInquiry(event: MessengerInquiryInput, storeId: string, pageId: string) {
  try {
    const row = messengerInquiryEvent(event, storeId, pageId, process.env.MESSENGER_APP_SECRET?.trim() ?? '');
    if (!row) return;
    const { prisma } = await import('@/lib/db');
    await prisma.messengerInquiryEvent.createMany({ data: [row], skipDuplicates: true });
  } catch {
    // Never log inbound content or block the existing reply on a reporting failure.
    console.warn('[Messenger] Inquiry recording failed', { storeId });
  }
}
