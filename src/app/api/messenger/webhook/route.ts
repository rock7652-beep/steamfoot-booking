import { captureMessengerInquiry, type MessengerInquiryInput } from '@/server/services/messenger-inquiry';
import { pilotKey, echoDeadline, pilotChallenge, recordPilotCandidate } from '@/server/services/messenger-pilot';
import type { MessengerAuthorizationReader } from '@/lib/messenger-delivery-authorization';
import { handleLegacyMessengerTest } from '@/server/services/messenger-legacy-migration';
import { handleMessengerConnectionTest, readChannelConnection, type ChannelConnection } from "@/server/services/store-channel-onboarding";
import { DigitalButlerRuntime } from "@/server/services/digital-butler-runtime";
import {
  getMessengerAppSecret,
  getMessengerVerifyToken,
  resolveMessengerStoreByPageId,
} from "@/lib/messenger-config";
import {
  digitalButlerIntentsToMessengerMessages,
  sendMessengerMessages,
  verifyMessengerSignature,
} from "@/lib/messenger";
import { createTrialBookingChatLink } from "@/server/services/trial-booking-chat-link";
import { ZHUBEI_EXPERIENCE_BOOKING_URL } from "@/lib/booking-links";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const verifyToken = getMessengerVerifyToken();

  if (mode === "subscribe" && verifyToken && token === verifyToken && challenge) {
    return new Response(challenge, { status: 200 });
  }

  return new Response("Forbidden", { status: 403 });
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  const appSecret = getMessengerAppSecret();
  const signature = request.headers.get("x-hub-signature-256");

  if (!appSecret) {
    console.error("[Messenger Webhook] MESSENGER_APP_SECRET not configured");
    return new Response("Configuration error", { status: 500 });
  }

  if (!verifyMessengerSignature(rawBody, signature, appSecret)) {
    console.warn("[Messenger Webhook] Invalid signature", { hasSignature: Boolean(signature) });
    return new Response("Invalid signature", { status: 401 });
  }

  try {
    const payload = JSON.parse(rawBody) as MessengerWebhookPayload;
    if (payload.object !== "page") return new Response("EVENT_RECEIVED", { status: 200 });

    for (const entry of payload.entry ?? []) {
      const store = await resolveMessengerStoreByPageId(entry.id);
      if (!store) {
        console.warn("[Messenger Webhook] Unknown or unconfigured page", { pageId: entry.id });
        continue;
      }

      for (const event of entry.messaging ?? []) {
        try {
          await handleMessagingEvent(event, entry.id, store);
        } catch (error) {
          console.error("[Messenger Webhook] Event handler failed", {
            pageId: entry.id,
            error: error instanceof Error ? error.message : "Unknown error",
          });
        }
      }
    }
  } catch (error) {
    console.error("[Messenger Webhook] Invalid payload", {
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }

  return new Response("EVENT_RECEIVED", { status: 200 });
}

async function handleMessagingEvent(
  event: MessengerMessagingEvent,
  pageId: string,
  store: { id: string; slug: string; accessToken: string; connection?: ChannelConnection },
): Promise<void> {
  const message = event.message;
  const messageId = event.postback?.mid || message?.mid;
  const senderId = event.sender?.id;
  if (!senderId) return;
  // Never pass a member button to the model, ad capture, or the free-text flow.
  if (!message?.is_echo && message?.text && /member-link(?:\/|%2f)messenger(?:\?|%3f)ticket/i.test(message.text)) return;
  const button = message?.quick_reply?.payload;
  if ([button, event.postback?.payload, message?.text].some(v => v?.trim().startsWith("SF4:"))) {
    if (!message?.mid || message.is_echo || event.postback || !button?.startsWith("SF4:") ||
        event.recipient?.id !== pageId || (store.connection && !store.connection.enabled)) return;
    const key = pilotKey(process.env, store.id, pageId, senderId);
    if (!key || !process.env.MESSENGER_MEMBER_PILOT_USER_ID) return;
    const pilot = await import("@/server/services/store-ai-messenger");
    if (await pilot.pilotHeld(key)) return;
    const mid = message.mid;
    const { withMessengerTest } = await import("@/server/services/messenger-private-test");
    return withMessengerTest(store.id, async () => {
      const turn = await pilot.prepareStoreAiMessengerTurn({ storeId: store.id, storeSlug: store.slug,
        pageId, senderId, pilotHoldKey: key, messageId: mid, text: "會員確認", memberButton: button,
        occurredAt: new Date(event.timestamp ?? NaN) });
      if (turn && !turn.held) await turn.answer();
    });
  }
  if (!message?.is_echo && (!store.connection || store.connection.enabled)) {
    await captureMessengerInquiry(event, store.id, pageId);
  }
  if (!messageId) return;
  if (message?.is_echo) {
    const customer = event.recipient?.id;
    if (!customer || senderId !== pageId || (store.connection && !store.connection.enabled)) return;
    const key = pilotKey(process.env, store.id, pageId, customer);
    if (!key) return;
    const until = echoDeadline(process.env.MESSENGER_APP_ID!.trim(), message.app_id, event.timestamp, Date.now());
    if (until) await (await import("@/server/services/store-ai-messenger")).holdMessengerPilot(store.id, customer, key, until);
    return;
  }

  const text = event.postback?.payload?.trim() || message?.quick_reply?.payload?.trim() || message?.text?.trim();
  if (!text) return;

  if (pilotChallenge.test(text)) {
    if (message?.text?.trim() === text && !message.quick_reply && !event.postback
      && event.recipient?.id === pageId && (!store.connection || store.connection.enabled)) {
      const { prisma } = await import('@/lib/db');
      await recordPilotCandidate(prisma, process.env, store.id, pageId, senderId, text, event.timestamp);
    }
    return;
  }

  if (!store.connection && await handleLegacyMessengerTest(store.id, pageId, text, senderId)) return;

  if (store.connection) {
    if (await handleMessengerConnectionTest(store.connection, text, senderId)) return;
    if (!store.connection.enabled) return;
  }

  const key = event.recipient?.id === pageId ? pilotKey(process.env, store.id, pageId, senderId) : null;
  const pilot = key ? await import("@/server/services/store-ai-messenger") : null;
  if (key && pilot && await pilot.pilotHeld(key)) return;
  // No postbacks or arbitrary quick replies can start a private test.
  const test = message?.text?.trim().match(/^測試[\s：:]+([\s\S]+)$/u);
  if (key && pilot && message?.text?.trim() && !event.postback && !message?.quick_reply &&
      process.env.MESSENGER_TEST_SETTINGS_REVISION && process.env.MESSENGER_MEMBER_PILOT_USER_ID) {
    const { withMessengerTest } = await import("@/server/services/messenger-private-test");
    const occurredAt = new Date(event.timestamp ?? NaN);
    const command = test?.[1].trim();
    const bound = command || await withMessengerTest(store.id, async () => {
      const { messengerSession } = await import("@/server/services/messenger-member-session");
      return Boolean(await messengerSession({storeId: store.id, storeSlug: store.slug, pageId, senderId, occurredAt}));
    });
    if (bound) return withMessengerTest(store.id, async () => {
      const turn = await pilot.prepareStoreAiMessengerTurn({ pilotHoldKey: key,
        storeId: store.id, storeSlug: store.slug, pageId, senderId, messageId, text: command || text,
        occurredAt: new Date(event.timestamp ?? NaN) });
      if (turn && !turn.held) await turn.answer();
    });
  }
  const ai = key && pilot
    ? await pilot.prepareStoreAiMessengerTurn({ pilotHoldKey: key,
      storeId: store.id, storeSlug: store.slug, pageId, senderId, messageId, text,
      occurredAt: new Date(event.timestamp ?? NaN) }) : null;
  if (ai?.held) return;
  const runtime = new DigitalButlerRuntime();
  const result = await runtime.handleText({
    storeId: store.id,
    provider: "MESSENGER",
    channelAccountId: pageId,
    senderId,
    messageId,
    webhookEventId: messageId,
    occurredAt: new Date(event.timestamp || Date.now()),
    text,
    deferToAi: async () => Boolean(ai),
  });

  if (!result.handled) {
    if (ai) await ai.answer(result.pendingQuestion);
    return;
  }
  if (result.messages.length === 0) return;

  const messages = await Promise.all(result.messages.map(async (intent) => {
    if (intent.type !== "text" || intent.urlButton?.url !== ZHUBEI_EXPERIENCE_BOOKING_URL) return intent;
    try {
      const link = await createTrialBookingChatLink({
        storeId: store.id,
        channel: "MESSENGER",
        chatIdentity: senderId,
      });
      return {
        ...intent,
        text: intent.text.replace(ZHUBEI_EXPERIENCE_BOOKING_URL, "請使用下方專屬連結完成預約。"),
        urlButton: { ...intent.urlButton, url: link.url },
      };
    } catch {
      // Never downgrade a chat booking CTA to the shared form: that would lose
      // the identity required for a safe reminder.
      console.error("[Messenger Webhook] booking link issue failed", { storeId: store.id });
      return {
        ...intent,
        text: intent.text.replace(
          ZHUBEI_EXPERIENCE_BOOKING_URL,
          "專屬預約連結暫時無法建立，請稍後再輸入「我想體驗蒸足」。",
        ),
        urlButton: undefined,
      };
    }
  }));

  if (key && pilot) {
    const activeId = result.replyGuard?.requiresActiveConversation ? result.replyGuard.conversationId : undefined;
    for (const outgoing of digitalButlerIntentsToMessengerMessages(messages)) {
      const sent = await pilot.dispatchPilotFixed(store.id, pageId, senderId, key, activeId, ai?.canContinue,
        async (tx, onDispatch) => {
          if (store.connection) {
            const current = await readChannelConnection(store.id, tx);
            if (!current?.enabled || current.revision !== store.connection.revision) return false;
          }
          const delivery = await sendMessengerMessages({
            pageId, pageAccessToken: store.accessToken, authorizationReader: tx,
            recipientId: senderId, messages: [outgoing], onDispatch,
          });
          if (!delivery.success) throw new Error(delivery.error ?? "Messenger reply delivery failed");
          return true;
        });
      if (!sent) break;
    }
    return;
  }
  const deliver = async (authorizationReader?: MessengerAuthorizationReader): Promise<void> => {
    if (store.connection) {
      const current = await readChannelConnection(store.id, authorizationReader);
      if (!current?.enabled || current.revision !== store.connection.revision) return;
    }
    const delivery = await sendMessengerMessages({
      pageId,
      pageAccessToken: store.accessToken,
      authorizationReader,
      recipientId: senderId,
      messages: digitalButlerIntentsToMessengerMessages(messages),
    });
    if (delivery.success) return;
    console.error("[Messenger Webhook] Reply failed", {
      pageId,
      storeId: store.id,
      error: delivery.error,
    });
    throw new Error(delivery.error ?? "Messenger reply delivery failed");
  };

  if (result.replyGuard?.requiresActiveConversation) {
    await runtime.deliverReplyIfActive(store.id, result.replyGuard.conversationId, deliver);
    return;
  }
  await deliver();
}

type MessengerWebhookPayload = {
  object?: string;
  entry?: Array<{
    id: string;
    time?: number;
    messaging?: MessengerMessagingEvent[];
  }>;
};

type MessengerMessagingEvent = MessengerInquiryInput;
