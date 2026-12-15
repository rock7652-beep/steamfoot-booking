import { resolveBookingLineEntry } from "@/server/services/booking-line-entry";
import { bindStoreLineNotificationRecipient } from "@/server/services/store-line-notification-binding";
import { handleMemberConnectionWebhook } from "@/server/services/store-member-connection-webhook";
import { handleConfiguredCourseLineWebhook } from "@/server/services/configured-course-line-webhook";
import { completePhoneLineRebind } from "@/server/services/phone-line-rebind";
// ============================================================
// LINE Webhook — 完整事件處理（B7-4.5: store-aware）
//
// ⚠️ 規則：
//   1. 使用原生 Response，不使用 NextResponse（避免 307）
//   2. POST 最後一定 return 200
//   3. 所有錯誤在 try-catch 內處理，不外拋
//   4. 品牌 Channel 先以自身簽章識別；其餘 webhook 才 resolve store
// ============================================================

import {
  verifyLineSignature,
  verifySteamButlerLineSignature,
  replyMessage,
  replySteamButlerMessage,
  probeStoreLineRecipient,
} from "@/lib/line";
import {
  getLineWebhookDiagnosticsForStore,
  isSteamButlerLineDestination,
} from "@/lib/line-config";
import { prisma } from "@/lib/db";
import { normalizePhone } from "@/lib/normalize";
import {
  captureLineRebindCandidate,
  lineWebhookEventKey,
} from "@/server/services/line-rebind";
import {
  logLineBindEvent,
  maskLineUserId,
  type AccountSyncStatus,
} from "@/lib/line-bind-log";
import { DigitalButlerRuntime } from "@/server/services/digital-butler-runtime";
import {
  addDigitalButlerEscapeQuickReplies,
  digitalButlerReplyDiagnostics,
  sanitizeDigitalButlerReplyMessages,
} from "@/server/services/digital-butler-line-reply";
import { digitalButlerIntentsToLineMessages } from "@/server/services/digital-butler-channel";
import { handleSessionBalanceLineResponse } from "@/server/services/session-balance-notifications";
import { createTrialBookingChatLink } from "@/server/services/trial-booking-chat-link";
import { ZHUBEI_EXPERIENCE_BOOKING_URL } from "@/lib/booking-links";
import { handleBrandAiText } from "@/server/services/brand-ai-reply";
import { BRAND_PLAN_COMMAND, isBrandRuleText } from "@/lib/line-reply-decision";

export const dynamic = "force-dynamic";

function isStoreLineIdentityConflict(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error) || error.code !== "P2002") {
    return false;
  }
  const target = "meta" in error
    ? (error.meta as { target?: string[] | string } | undefined)?.target
    : undefined;
  const fields = Array.isArray(target) ? target : typeof target === "string" ? [target] : [];
  return fields.includes("storeId") && fields.includes("lineUserId");
}

async function updateStoreLineRecipient(
  update: () => Promise<{ count: number }>,
): Promise<{ count: number; identityConflict: boolean }> {
  try {
    const result = await update();
    return { count: result.count, identityConflict: false };
  } catch (error) {
    if (isStoreLineIdentityConflict(error)) {
      return { count: 0, identityConflict: true };
    }
    throw error;
  }
}

// ── POST: 處理 LINE events ──

export async function POST(req: Request) {
  try {
    const body = await req.text();
    const signature = req.headers.get("x-line-signature");

    console.log("[LINE Webhook] POST hit", {
      bodyLength: body.length,
      hasSignature: !!signature,
    });

    const data = JSON.parse(body);
    const events: LineWebhookEvent[] = data.events ?? [];

    const destination: string | undefined = data.destination;

    // 品牌 Channel 的身分由其簽章證明，不能依賴人工設定的 destination。
    // 只有品牌簽章驗證失敗時，才回到既有 Store destination 解析流程。
    if (signature && verifySteamButlerLineSignature(body, signature)) {
      logBrandLineEvent("brand_line_signature_valid");
      if (isSteamButlerLineDestination(destination)) {
        logBrandLineEvent("brand_line_destination_matched");
      } else {
        logBrandLineEvent("brand_line_destination_mismatch", {
          destination: maskLineUserId(destination),
        });
      }

      for (const event of events) {
        try {
          await handleSteamButlerEvent(event, isSteamButlerLineDestination(destination));
        } catch {
          console.error("[Brand LINE] Event handler error");
        }
      }

      return new Response("OK", { status: 200 });
    }

    const configuredResult = await handleConfiguredCourseLineWebhook({ destination, body, signature, events });
    if (configuredResult !== "unconfigured") {
      return new Response(configuredResult === "invalid_signature" ? "Invalid signature" : "OK", {
        status: configuredResult === "invalid_signature" ? 401 : 200,
      });
    }

    const storeId = await resolveStoreFromDestination(destination);

    if (!storeId) {
      console.warn("[LINE Webhook] Cannot resolve store — aborting", { destination: maskLineUserId(destination) });
      return new Response("OK", { status: 200 });
    }

    console.log("[LINE Webhook] Resolved store", { destination: maskLineUserId(destination), storeId });

    // 簽章驗證必須使用該 store 的 LINE channel secret；缺 secret 也視為驗證失敗。
    const lineDiagnostics = getLineWebhookDiagnosticsForStore(storeId);
    console.log("[LINE Webhook] Signature config diagnostics", {
      storeId,
      destination: maskLineUserId(destination),
      resolvedLineStoreSlug: lineDiagnostics.storeSlug,
      envName: lineDiagnostics.secretEnvName,
      hasSecret: lineDiagnostics.hasSecret,
      secretLength: lineDiagnostics.secretLength,
      hasAccessToken: lineDiagnostics.hasAccessToken,
    });
    if (!signature || !verifyLineSignature(storeId, body, signature)) {
      console.warn("[LINE Webhook] Invalid signature", { storeId, hasSignature: !!signature });
      return new Response("Invalid signature", { status: 401 });
    }

    const pendingAiReplies: Promise<void>[] = [];
    for (const event of events) {
      try {
        await handleLineEvent(event, storeId, pendingAiReplies, destination);
      } catch (err) {
        console.error("[LINE Webhook] Event handler error:", err);
      }
    }
    await Promise.all(pendingAiReplies);

    return new Response("OK", { status: 200 });
  } catch (err) {
    console.error("[LINE Webhook] Fatal error:", err);
    // 即使出錯也回 200，避免 LINE 重試轟炸
    return new Response("OK", { status: 200 });
  }
}

async function handleSteamButlerEvent(event: LineWebhookEvent, verifiedBrandChannel: boolean) {
  if (event.type !== "message" || event.message?.type !== "text") {
    return;
  }

  const text = event.message.text ?? "";
  logBrandLineEvent("brand_line_text_received", { textLength: text.length });

  if (text !== BRAND_PLAN_COMMAND) {
    logBrandLineEvent("brand_line_command_ignored");
    // Shared LINE reply decision: the brand AI answers only what no brand rule takes.
    if (!isBrandRuleText(text)) {
      if (!verifiedBrandChannel && (await import("@/lib/brand-manager-policy")).parseControl(text)) return;
      await handleBrandAiText({
        verifiedBrandChannel,
        webhookEventId: event.webhookEventId,
        userId: event.source?.userId,
        sourceType: event.source?.type,
        replyToken: event.replyToken,
        text,
      }, logBrandLineEvent);
    }
    return;
  }

  logBrandLineEvent("brand_line_command_matched", { command: "show_plan" });
  if (!event.replyToken) return;

  logBrandLineEvent("brand_line_reply_attempted");
  const result = await replySteamButlerMessage(event.replyToken, [PLAN_RECOMMENDATION_MESSAGE]);
  if (result.success) {
    logBrandLineEvent("brand_line_reply_success");
  } else {
    logBrandLineEvent("brand_line_reply_failed", {
      httpStatus: result.httpStatus,
      errorType: result.errorType,
    });
  }
}

function logBrandLineEvent(
  event: string,
  fields: Record<string, string | number | null> = {},
) {
  console.log(JSON.stringify({ event, ...fields }));
}

// ── GET: Verify 用 ──

export async function GET() {
  return new Response("OK", { status: 200 });
}

// ============================================================
// Store resolution — 從 LINE webhook destination 解析 store
// ============================================================

/**
 * 從 LINE webhook payload 的 destination 解析 storeId。
 * destination 是 LINE Official Account 的 bot userId，每個 OA 唯一。
 *
 * 解析順序：
 * 1. 查 DB: Store.lineDestination
 * 2. 失敗 → return null（caller 負責安全中止）
 *
 * 不可 fallback 到 DEFAULT_STORE_ID。
 */
async function resolveStoreFromDestination(
  destination: string | undefined
): Promise<string | null> {
  if (!destination) {
    console.warn("[LINE Webhook] No destination in payload");
    return null;
  }

  const stores = await prisma.store.findMany({ where: { lineDestination: destination }, select: { id: true }, take: 2 });
  const store = stores.length === 1 ? stores[0] : null;

  if (!store) {
    console.warn("[LINE Webhook] No store found for destination:", maskLineUserId(destination));
    return null;
  }

  return store.id;
}

// ============================================================
// Event dispatcher
// ============================================================

async function handleLineEvent(event: LineWebhookEvent, storeId: string, pendingAiReplies: Promise<void>[], destination?: string) {
  if (destination && await handleMemberConnectionWebhook({ destination, storeIds: [storeId], event })) return;
  const lineUserId = event.source?.userId;
  console.log("[LINE] Event:", {
    type: event.type,
    userId: maskLineUserId(lineUserId),
    storeId,
    hasReplyToken: !!event.replyToken,
    messageType: event.message?.type,
    hasMessageText: Boolean(event.message?.text),
  });
  if (!lineUserId) return;

  switch (event.type) {
    case "unsend": {
      if (event.source?.type !== "user" || !event.unsend?.messageId) break;
      const { forgetStoreAiLineQuote } = await import("@/server/services/store-ai-line-quotes");
      await forgetStoreAiLineQuote(storeId, lineUserId, event.unsend.messageId);
      break;
    }
    case "postback": {
      const { isOwnershipPostback } = await import("@/server/services/ai-conversation-ownership");
      if (isOwnershipPostback(event.postback?.data)) {
        // 我來回覆／交還 AI on a manager notice: the tapper is checked as an active recipient of this store.
        const { handleOwnershipPostback } = await import("@/server/services/ai-conversation-ownership");
        const { messages } = await handleOwnershipPostback({ storeId, senderLineUserId: lineUserId, data: event.postback?.data ?? "",
          timestamp: event.timestamp ?? NaN, webhookEventId: event.webhookEventId, channelAccountId: destination });
        if (event.replyToken) await replyMessage(storeId, event.replyToken, messages);
        break;
      }
      if (event.postback?.data.startsWith("care-auto:")) {
        // E6 回店關懷：依類型停收／恢復（只認本店、本人的權杖）。
        const { handleCareAutomationPostback } = await import("@/server/services/care-automation");
        const messages = await handleCareAutomationPostback(storeId, lineUserId, event.postback.data, event.timestamp ?? NaN);
        if (messages && event.replyToken) await replyMessage(storeId, event.replyToken, messages);
        break;
      }
      if (!event.postback?.data.startsWith("trial-care:")) break;
      const { handleTrialCarePostback } = await import("@/server/services/trial-care");
      const messages = await handleTrialCarePostback(storeId, lineUserId, event.postback?.data ?? "", event.timestamp ?? NaN);
      if (messages && event.replyToken) await replyMessage(storeId, event.replyToken, messages);
      break;
    }
    case "follow":
      await handleFollow(lineUserId, storeId);
      break;

    case "unfollow":
      await handleUnfollow(lineUserId, storeId);
      break;

    case "message":
      if (event.message?.type === "text" && event.message.text) {
        await handleTextMessage(
          lineUserId,
          event.message.text.trim(),
          storeId,
          pendingAiReplies,
          event.replyToken,
          {
            webhookEventId: event.webhookEventId,
            destination,
            sourceUserId: lineUserId,
            timestamp: event.timestamp,
            messageId: event.message.id,
          },
          destination,
          event.source?.type,
          event.message.quotedMessageId,
        );
      } else if (event.message?.type === "image" && event.message.id) {
        await handleImageMessage(lineUserId, storeId, event, destination);
      }
      break;
  }
}

/**
 * A customer's image in a one-to-one chat (AI Native Framework C): the store AI reads it in memory and answers with
 * the same gates, tools and validation as text. Any gate closed (AI off, group chat, limits, a person handling this
 * customer) keeps the previous behaviour: no system reply. Images hosted elsewhere (external content) are not read.
 */
async function handleImageMessage(lineUserId: string, storeId: string, event: LineWebhookEvent, destination?: string) {
  const message = event.message;
  if (!event.replyToken || !destination || !event.webhookEventId || event.source?.type !== "user" || !message?.id) return;
  if (message.contentProvider?.type && message.contentProvider.type !== "line") return;
  try {
    const { handleStoreAiLineText } = await import("@/server/services/store-ai-line");
    const outcome = await handleStoreAiLineText({ storeId, lineUserId, text: "", replyToken: event.replyToken, webhookEventId: event.webhookEventId,
      sourceType: event.source.type, image: { messageId: message.id },
      channel: { channelAccountId: destination, messageId: message.id, occurredAt: new Date(event.timestamp ?? Date.now()) } });
    if (outcome !== "NOT_SERVING") console.info(JSON.stringify({ event: "store_ai_line_image", storeId, outcome }));
  } catch {
    console.error(JSON.stringify({ event: "store_ai_line_image", storeId, outcome: "ERROR" }));
  }
}

// ============================================================
// follow — 新好友加入 / 封鎖後重新加入
// ============================================================

async function handleFollow(lineUserId: string, storeId: string) {
  console.log(`[LINE] Follow received`, { userId: maskLineUserId(lineUserId), storeId });

  // 若之前被封鎖，自動恢復綁定（限同店）
  const blocked = await prisma.customer.findFirst({
    where: { lineUserId, storeId, lineLinkStatus: "BLOCKED" },
  });

  if (blocked) {
    await prisma.customer.update({
      where: { id: blocked.id },
      data: { lineLinkStatus: "LINKED", lineLinkedAt: new Date() },
    });
    console.log(`[LINE] Re-linked blocked customer: ${blocked.name} (${blocked.id})`);

    // 🆕 若此 customer 曾有 sponsor → 邀請者 +1（sourceKey dedupe：僅首次生效）
    try {
      const { awardLineJoinReferrerIfEligible } = await import(
        "@/server/services/referral-points"
      );
      await awardLineJoinReferrerIfEligible({
        customerId: blocked.id,
        storeId: blocked.storeId,
      });
    } catch {
      // 發點失敗不影響 re-link 流程
    }
  }

  // Friendship state is updated above; adding a friend never sends a system welcome.

}

// ============================================================
// unfollow — 封鎖 / 取消好友
// ============================================================

async function handleUnfollow(lineUserId: string, storeId: string) {
  console.log(`[LINE] Unfollow received`, { userId: maskLineUserId(lineUserId), storeId });

  // B7-4.5: 只更新同店的 customer
  const result = await prisma.customer.updateMany({
    where: { lineUserId, storeId },
    data: { lineLinkStatus: "BLOCKED" },
  });

  console.log(`[LINE] Marked ${result.count} customer(s) as BLOCKED (store: ${storeId})`);
}

// ============================================================
// message — 文字訊息處理
// ============================================================

async function handleTextMessage(
  lineUserId: string,
  text: string,
  storeId: string,
  pendingAiReplies: Promise<void>[],
  replyToken?: string,
  eventIdentity?: Parameters<typeof lineWebhookEventKey>[0],
  verifiedDestination?: string,
  sourceType?: string,
  /** The message the customer quoted (LINE quote reply), if any. */
  quotedMessageId?: string,
) {
  console.log("[LINE] Text message received", { userId: maskLineUserId(lineUserId), storeId, textLength: text.length });

  const pilotCommand = text.trim() === "開始體驗預約" || text.startsWith("體驗通知 ");
  const pilotStore = pilotCommand
    ? await prisma.store.findUnique({ where: { id: storeId }, select: { slug: true } })
    : null;
  if (pilotStore?.slug === "zhubei" && text.trim() === "開始體驗預約") {
    if (!replyToken) return;
    try {
      const link = await createTrialBookingChatLink({ storeId, channel: "LINE", chatIdentity: lineUserId });
      const pilotUrl = new URL(link.url);
      pilotUrl.searchParams.set("lineTrial", "1");
      // Prefer the LINE Login entry carrying this one-time chat entry, so the
      // booking links the member login and this chat's notifications at once.
      const liffEntry = resolveBookingLineEntry("zhubei");
      const chatEntry = pilotUrl.searchParams.get("entry");
      if (liffEntry && !liffEntry.configured && chatEntry) {
        const liffUrl = new URL(liffEntry.url);
        liffUrl.searchParams.set("chat", chatEntry);
        pilotUrl.href = liffUrl.toString();
      }
      await replyMessage(storeId, replyToken, [{ type: "flex", altText: "開啟您的專屬體驗預約", contents: {
        type: "bubble",
        body: { type: "box", layout: "vertical", contents: [{ type: "text", wrap: true, text: "請先加入本店好友，再開啟專屬表單。電話只需在表單填一次，預約時同步連結通知；連結限本人使用，30 分鐘內有效。" }] },
        footer: { type: "box", layout: "vertical", contents: [{ type: "button", style: "primary", color: "#376452", action: { type: "uri", label: "填寫體驗預約", uri: pilotUrl.toString() } }] },
      } }]);
    } catch {
      await replyMessage(storeId, replyToken, [{ type: "text", text: "暫時無法建立專屬預約連結，請稍後再送出「開始體驗預約」，或聯繫門市協助。" }]);
    }
    return;
  }

  if (pilotStore?.slug === "zhubei" && text.startsWith("體驗通知 ")) {
    const { claimTrialNotificationSetup } = await import("@/server/services/trial-notification-binding");
    const status = await claimTrialNotificationSetup(storeId, lineUserId, text.slice(5).trim());
    const replies = {
      linked: "通知設定完成！不用再輸入電話，也不需要購買方案。請加入本店好友並保持未封鎖，以接收預約提醒與體驗後關心；您可在關懷訊息中停止接收。",
      invalid: "此通知設定連結已失效、已使用或不適用於本店。若先前已看到通知設定完成，就不需重複操作；否則請聯繫店長協助。",
      conflict: "此 LINE 已連結其他顧客資料，未變更原有綁定。請聯繫店長協助確認。",
      unavailable: "通知設定暫時無法完成，您的預約不受影響。請稍後重新送出這則訊息。",
    };
    if (replyToken) await replyMessage(storeId, replyToken, [{ type: "text", text: replies[status] }]);
    return;
  }

  if (text === "找到適合方案") {
    if (replyToken) {
      await replyMessage(storeId, replyToken, [PLAN_RECOMMENDATION_MESSAGE]);
    }
    return;
  }

  const sessionBalanceResponse = await handleSessionBalanceLineResponse({
    storeId,
    lineUserId,
    text,
  });
  if (sessionBalanceResponse.handled) {
    if (replyToken) {
      await replyMessage(storeId, replyToken, [
        { type: "text", text: sessionBalanceResponse.customerReply },
      ]);
    }
    return;
  }

  const notificationBindingMatch = text.match(/^綁定通知\s*([A-F0-9]{10})$/i);
  if (notificationBindingMatch) {
    await handleNotificationRecipientBinding(
      lineUserId,
      notificationBindingMatch[1].toUpperCase(),
      storeId,
      replyToken,
    );
    return;
  }

  // 解析「綁定 XXXXXX」格式（大小寫不敏感）
  const bindMatch = text.match(/^綁定\s*([A-Z0-9]{6})$/i);
  if (bindMatch) {
    await handleBindingRequest(
      lineUserId,
      bindMatch[1].toUpperCase(),
      storeId,
      replyToken
    );
    return;
  }
  const normalizedPhone = normalizePhone(text);
  if (/^09\d{8}$/.test(normalizedPhone)) {
    if (verifiedDestination) {
      const rebind = await completePhoneLineRebind({ storeIds: [storeId], destination: verifiedDestination, lineUserId, phone: normalizedPhone, timestamp: eventIdentity?.timestamp ?? 0 });
      if (rebind !== "not_requested") {
        if (replyToken) await replyMessage(storeId, replyToken, [{ type: "text", text: rebind === "linked" ? "LINE 綁定已完成。" : "目前無法完成綁定，請聯繫門市確認資料。" }]);
        return;
      }
    }
    // A phone number can be both a Digital Butler answer and a notification
    // binding request. Let an active Butler conversation consume and persist
    // the answer first; then perform the binding without spending the LINE
    // reply token, so the single reply can continue the Butler flow. When the
    // current question rejects the phone (e.g. a menu), report the binding
    // result instead of hiding it behind an unrelated validation error.
    const digitalButlerResult = await handleDigitalButlerText(
      lineUserId,
      text,
      storeId,
      eventIdentity,
      undefined,
      sourceType,
    );
    if (digitalButlerResult?.handled && digitalButlerResult.outcome !== "VALIDATION_FAILED") {
      if (digitalButlerResult.outcome !== "DUPLICATE") {
        try {
          await handlePhoneBindingRequest(
            lineUserId,
            normalizedPhone,
            storeId,
            undefined,
            eventIdentity,
            verifiedDestination,
          );
        } catch {
          // Binding is a compatible side effect. It must never interrupt an
          // already-persisted Digital Butler answer or the next question.
          console.error("[LINE Webhook] Digital Butler phone binding sync failed", { storeId });
        }
      }
      if (replyToken && digitalButlerResult.messages.length > 0) {
        await replyDigitalButlerMessages(storeId, replyToken, digitalButlerResult, lineUserId);
      }
      return;
    }
    await handlePhoneBindingRequest(
      lineUserId,
      normalizedPhone,
      storeId,
      replyToken,
      eventIdentity,
      verifiedDestination,
    );
    return;
  }

  // 系統保留指令全部處理完畢後，才允許數位管家接手。執行層本身
  // fail-closed；未啟用、未命中或內部失敗都不改變既有 webhook 行為。
  if (replyToken && eventIdentity?.destination && eventIdentity.messageId) {
    // One-to-one chats only: never answer (or expose member data) in a group or room.
    const aiEligible = Boolean(eventIdentity.webhookEventId) && sourceType === "user";
    // An active guidance flow keeps its buttons (rich menu, quick reply); the customer's own words go to the store
    // AI when it serves now, instead of being rejected as an invalid choice.
    const deferToAi = aiEligible ? async () => {
      const { storeAiLineWillAnswer } = await import("@/server/services/store-ai-line");
      return storeAiLineWillAnswer({ storeId, lineUserId, text, sourceType, webhookEventId: eventIdentity.webhookEventId });
    } : undefined;
    const result = await handleDigitalButlerText(lineUserId, text, storeId, eventIdentity, deferToAi, sourceType);
    if (result?.handled && result.messages.length > 0) {
      await replyDigitalButlerMessages(storeId, replyToken, result, lineUserId);
    }
    // Store AI butler only answers what nothing above handled (including a
    // Digital Butler conversation already handed to a human). Its gates (HQ
    // eligibility, store switch, service hours, deployment stop) fail closed,
    // leaving the previous behaviour unchanged.
    if (!result?.handled && aiEligible && eventIdentity.webhookEventId) {
      const { webhookEventId } = eventIdentity;
      const channel = { channelAccountId: eventIdentity.destination, messageId: eventIdentity.messageId,
        occurredAt: new Date(eventIdentity.timestamp ?? Date.now()), ...(quotedMessageId ? { quotedMessageId } : {}) };
      const runAi = async () => {
        try {
          const { handleStoreAiLineText } = await import("@/server/services/store-ai-line");
          const outcome = await handleStoreAiLineText({ storeId, lineUserId, text, replyToken, webhookEventId, sourceType,
            collectText: result?.outcome !== "DEFERRED_TO_AI",
            pendingQuestion: result?.outcome === "DEFERRED_TO_AI" ? result.pendingQuestion : undefined,
            channel });
          if (outcome !== "NOT_SERVING") console.info(JSON.stringify({ event: "store_ai_line", storeId, outcome }));
          // The flow handed this message over but the AI did not take it (a gate changed, or an error before the model was
          // asked): the flow's own reply is sent instead, so the customer is never left without a response. Once the model
          // was asked (a tool may have run) or a reply was attempted, nothing more is sent: no second reply, no repeated work.
          // A limit replies itself; a person who took over owns the conversation.
          if (result?.outcome === "DEFERRED_TO_AI" && (outcome === "NOT_SERVING" || outcome === "FAILED_BEFORE_ANSWER")
            && result.fallbackMessages?.length) {
            await replyDigitalButlerMessages(storeId, replyToken, { ...result, handled: true, messages: result.fallbackMessages }, lineUserId);
          }
        } catch {
          console.error(JSON.stringify({ event: "store_ai_line", storeId, outcome: "ERROR" }));
        }
      };
      // Preserve guided reply ordering. Plain AI messages in the same delivery must be able
      // to reach the collection window together instead of waiting for the previous model turn.
      if (result?.outcome === "DEFERRED_TO_AI" || quotedMessageId) await runAi();
      else pendingAiReplies.push(runAi());
    }
  }
}

async function handleNotificationRecipientBinding(
  lineUserId: string,
  bindingCode: string,
  storeId: string,
  replyToken?: string,
) {
  const result=await bindStoreLineNotificationRecipient({storeIds:[storeId],lineUserId,bindingCode});
  if(replyToken)await replyMessage(storeId,replyToken,[{type:"text",text:result.reply}]);
}

async function replyDigitalButlerMessages(
  storeId: string,
  replyToken: string,
  result: Awaited<ReturnType<typeof handleDigitalButlerText>>,
  lineUserId: string,
) {
  if (!result) return;
  const intents = await Promise.all(result.messages.map(async (intent) => {
    if (intent.type !== "text" || intent.urlButton?.url !== ZHUBEI_EXPERIENCE_BOOKING_URL) return intent;
    try {
      const link = await createTrialBookingChatLink({ storeId, channel: "LINE", chatIdentity: lineUserId });
      return {
        ...intent,
        text: intent.text.replace(ZHUBEI_EXPERIENCE_BOOKING_URL, "請使用下方專屬連結完成預約。"),
        urlButton: { ...intent.urlButton, url: link.url },
      };
    } catch {
      console.error("[LINE Webhook] booking link issue failed", { storeId });
      return {
        ...intent,
        text: [
          intent.text.includes("將由門市夥伴接手")
            ? "好的，已停止自動流程，將由門市夥伴接手協助您。"
            : "目前暫時無法開啟預約表單。",
          "專屬預約連結暫時無法建立，請稍後再輸入「我想體驗蒸足」，或留言請店家協助預約。",
        ].join("\n\n"),
        urlButton: undefined,
      };
    }
  }));
  const messages = sanitizeDigitalButlerReplyMessages(
    addDigitalButlerEscapeQuickReplies(
      digitalButlerIntentsToLineMessages(intents),
      result.outcome,
    ),
  );
  if (!messages.length) {
    console.error(JSON.stringify({
      event: "digital_butler_reply_skipped",
      storeId,
      outcome: result.outcome,
      reason: "no_sendable_messages",
    }));
    return;
  }
  const diagnostics = digitalButlerReplyDiagnostics(storeId, result.outcome, messages);
  const deliver = async () => {
    const fixed = intents.every((i) => "contentSource" in i && i.contentSource === "fixed-reply");
    const replyResult = fixed ? await replyMessage(storeId, replyToken, messages, { format: "native-text", timeoutMs: 8000 }) : await replyMessage(storeId, replyToken, messages);
    if (fixed && replyResult.success) {
      const { rememberDeliveredReply } = await import("@/server/services/digital-butler-reply-context");
      await rememberDeliveredReply({ storeId, customer: lineUserId, intents, sentMessageIds: replyResult.sentMessageIds })
        .catch(() => console.warn(JSON.stringify({ event: "fixed_reply_context_failed", storeId })));
    }
    const fields = {
      event: "digital_butler_reply",
      ...diagnostics,
      success: replyResult.success,
      httpStatus: replyResult.success ? null : replyResult.httpStatus,
      errorType: replyResult.success ? null : replyResult.errorType,
    };
    if (replyResult.success) {
      console.info(JSON.stringify(fields));
    } else {
      console.error(JSON.stringify(fields));
    }
  };
  if (result.fixedReplyOwnership && result.fixedReplyFlow) {
    const { dispatchFixedReplyIfOwned } = await import("@/server/services/digital-butler-fixed-reply-ownership");
    await dispatchFixedReplyIfOwned(storeId, result.fixedReplyOwnership, deliver, result.fixedReplyFlow);
    return;
  }
  if (result.replyGuard?.requiresActiveConversation) {
    await new DigitalButlerRuntime().deliverReplyIfActive(
      storeId,
      result.replyGuard.conversationId,
      deliver,
    );
    return;
  }
  await deliver();
}

async function handleDigitalButlerText(
  lineUserId: string,
  text: string,
  storeId: string,
  eventIdentity?: Parameters<typeof lineWebhookEventKey>[0],
  deferToAi?: () => Promise<boolean>,
  sourceType?: string,
) {
  if (!eventIdentity?.destination || !eventIdentity.messageId) return null;

  try {
    let ownership: Awaited<ReturnType<typeof import("@/server/services/digital-butler-fixed-reply-ownership")["fixedReplyOwnershipSnapshot"]>> | undefined;
    const result = await new DigitalButlerRuntime().handleText({
      storeId,
      provider: "LINE",
      channelAccountId: eventIdentity.destination,
      senderId: lineUserId,
      text,
      webhookEventId: eventIdentity.webhookEventId,
      messageId: eventIdentity.messageId,
      occurredAt: new Date(eventIdentity.timestamp ?? Date.now()),
      ...(deferToAi ? { deferToAi } : {}),
      beforeFixedReply: async () => {
        if (sourceType !== "user") return false;
        const { fixedReplyOwnershipSnapshot } = await import("@/server/services/digital-butler-fixed-reply-ownership");
        ownership = await fixedReplyOwnershipSnapshot(storeId, lineUserId);
        return !ownership.held;
      },
    });
    if (ownership && !ownership.held && eventIdentity.messageId) {
      const { rememberStoreAiLineQuote } = await import("@/server/services/store-ai-line-quotes");
      await rememberStoreAiLineQuote({ storeId, customer: lineUserId, messageId: eventIdentity.messageId, speaker: "user", text, at: eventIdentity.timestamp }).catch(() => undefined);
    }
    return { ...result, fixedReplyOwnership: result.messages.some((i) => "contentSource" in i && i.contentSource === "fixed-reply") ? ownership : undefined };
  } catch {
    console.error("[Digital Butler] Isolated runtime failure", { storeId });
    return null;
  }
}

const PLAN_RECOMMENDATION_MESSAGE = {
  type: "flex" as const,
  altText: "找到適合你的方案",
  contents: {
    type: "bubble",
    body: {
      type: "box",
      layout: "vertical",
      spacing: "md",
      contents: [
        {
          type: "text",
          text: "找到適合你的方案",
          weight: "bold",
          size: "xl",
          wrap: true,
        },
        {
          type: "text",
          text: "蒸管家依照店家規模與需求，提供適合的方案。\n另有幫助店家省心、省錢的顧客經營加購功能。\n不確定怎麼選？我們會協助你找到適合的方案。",
          size: "sm",
          color: "#666666",
          wrap: true,
        },
      ],
    },
    footer: {
      type: "box",
      layout: "vertical",
      spacing: "sm",
      contents: [
        {
          type: "button",
          style: "primary",
          action: {
            type: "uri",
            label: "開始 1 分鐘店務健檢",
            uri: "https://steam-butler-check.vercel.app/",
          },
        },
        {
          type: "button",
          style: "secondary",
          action: {
            type: "message",
            label: "找真人管家聊聊",
            text: "我想了解適合我的方案",
          },
        },
      ],
    },
  },
};

async function handlePhoneBindingRequest(
  lineUserId: string,
  phone: string,
  storeId: string,
  replyToken?: string,
  eventIdentity?: Parameters<typeof lineWebhookEventKey>[0],
  verifiedDestination?: string,
) {
  if (verifiedDestination) {
    const store = await prisma.store.findUnique({ where: { id: storeId }, select: { lineDestination: true } });
    if (store?.lineDestination !== verifiedDestination) return;
  }
  let lineIdentityOwnedByOtherCustomer = false;
  let reviewCustomerId: string | null = null;
  // This is a store-notification binding, not account registration.  The old
  // implementation reused the login binder and therefore created a User and
  // Account[line] for an unregistered Customer.  A later real registration
  // then collided with that synthetic account and surfaced "phone used".
  // Keep this path deliberately store-recipient-only: it may update Customer's
  // Messaging API identity, but must never create or replace login identity.
  const candidates = await prisma.customer.findMany({
    where: { storeId, phone, mergedIntoCustomerId: null },
    select: { id: true, userId: true, lineUserId: true },
    take: 2,
  });

  let result:
    | { status: "customer_not_found" }
    | { status: "ambiguous_multiple_candidates" }
    | { status: "already_bound_to_other_line"; customerId: string }
    | {
        status: "bound_existing" | "already_synced";
        customerId: string;
        userId: string;
        lineAccountSync: "noop_already_synced";
      };

  if (candidates.length === 0) {
    result = { status: "customer_not_found" };
  } else if (candidates.length > 1) {
    result = { status: "ambiguous_multiple_candidates" };
  } else {
    const customer = candidates[0];
    let mayReplaceRecipient = !customer.lineUserId || customer.lineUserId === lineUserId;

    if (customer.lineUserId && customer.lineUserId !== lineUserId) {
      const compatibility = await probeStoreLineRecipient(storeId, customer.lineUserId);
      mayReplaceRecipient = compatibility.status === "INCOMPATIBLE";
    }

    if (!mayReplaceRecipient) {
      result = {
        status: "already_bound_to_other_line",
        customerId: customer.id,
      };
    } else {
      const bound = await updateStoreLineRecipient(() => prisma.customer.updateMany({
        where: {
          id: customer.id,
          storeId,
          phone,
          mergedIntoCustomerId: null,
          ...(customer.lineUserId
            ? { lineUserId: customer.lineUserId }
            : { lineUserId: null }),
        },
        data: {
          lineUserId,
          lineLinkStatus: "LINKED",
          lineLinkedAt: new Date(),
          // Notification recipient only: a phone number proves no identity.
          // Re-sending from the same LINE keeps the existing (maybe trusted) source.
          ...(customer.lineUserId !== lineUserId ? { lineLinkSource: "PHONE" as const } : {}),
        },
      }));

      if (bound.identityConflict) {
        lineIdentityOwnedByOtherCustomer = true;
        reviewCustomerId = customer.id;
      }

      result = bound.count === 1
        ? {
            status: customer.lineUserId === lineUserId ? "already_synced" : "bound_existing",
            customerId: customer.id,
            userId: customer.userId ?? "",
            lineAccountSync: "noop_already_synced",
          }
        : {
            status: "already_bound_to_other_line",
            customerId: customer.id,
          };
    }
  }

  logLineBindEvent({
    path: "webhook-bind-code",
    status: result.status,
    storeId,
    lineUserId,
    customerId: "customerId" in result ? result.customerId : null,
    userId: "userId" in result ? result.userId : null,
    accountSyncStatus: "lineAccountSync" in result ? result.lineAccountSync : undefined,
  });

  // A candidate is captured only after the existing binding helper has safely
  // rejected an overwrite and only when a staff-authorized request exists.
  const captureCustomerId = lineIdentityOwnedByOtherCustomer
    ? reviewCustomerId
    : result.status === "already_bound_to_other_line"
      ? result.customerId
      : null;
  if (captureCustomerId && eventIdentity) {
    const eventKey = lineWebhookEventKey(eventIdentity);
    if (eventKey) {
      try {
        const captured = await captureLineRebindCandidate({
          storeId,
          customerId: captureCustomerId,
          normalizedPhone: phone,
          lineUserId,
          webhookEventKey: eventKey,
          eventTimestamp: eventIdentity.timestamp ? new Date(eventIdentity.timestamp) : undefined,
        });
        // No raw LINE id, phone, candidate data, or encryption error is logged.
        console.info("[LINE Webhook] Rebind candidate capture", { storeId, customerId: captureCustomerId, status: captured.status });
      } catch {
        console.error("[LINE Webhook] Rebind candidate capture failed", { storeId, customerId: captureCustomerId });
      }
    }
  }

  if (!replyToken) return;

  // Notification success is not evidence of Login. Recovery guidance belongs
  // in the member portal, which verifies the actual Login identity and request.
  const text = lineIdentityOwnedByOtherCustomer
    ? "此 LINE 已綁定其他顧客資料，請由店長確認解除或合併。"
    : result.status === "bound_existing" || result.status === "already_synced"
      ? "LINE 通知設定完成！請保持本店官方帳號為好友且未封鎖，以接收預約提醒與方案通知。"
      : result.status === "customer_not_found"
        ? "查無顧客資料，請確認手機號碼是否與店長登記的一致，或聯繫店長協助確認。"
        : result.status === "ambiguous_multiple_candidates"
          ? "系統找到多筆相同手機的顧客資料，需由店長人工確認後才能綁定。"
          : result.status === "already_bound_to_other_line"
            ? "此顧客資料已綁定其他 LINE，如需變更請聯繫店長協助。"
            : "目前無法完成綁定，請稍後再試或聯繫店長協助。";

  await replyMessage(storeId, replyToken, [{ type: "text", text }]);
}

// ============================================================
// 綁定碼處理
// ============================================================

async function handleBindingRequest(
  lineUserId: string,
  bindingCode: string,
  storeId: string,
  replyToken?: string
) {
  console.log("[LINE] Binding code request", { userId: maskLineUserId(lineUserId), storeId });

  // 1. 此 LINE 是否已綁定同店其他顧客
  const existingLinked = await prisma.customer.findFirst({
    where: { lineUserId, storeId, lineLinkStatus: "LINKED" },
  });

  if (existingLinked) {
    console.log(`[LINE] Already linked to customer: ${existingLinked.name}`);
    logLineBindEvent({
      path: "webhook-bind-code",
      status: "bind_code_already_linked",
      storeId,
      lineUserId,
      customerId: existingLinked.id,
    });
    if (replyToken) {
      const result = await replyMessage(storeId, replyToken, [
        {
          type: "text",
          text: "此 LINE 帳號已綁定其他顧客資料，如需變更請聯繫店家。",
        },
      ]);
      console.log("[LINE] Already-linked reply result:", result);
    }
    return;
  }

  // 2. 查詢綁定碼（限同店）
  const customer = await prisma.customer.findFirst({
    where: { lineBindingCode: bindingCode, storeId },
  });

  if (!customer) {
    console.log(`[LINE] Invalid binding code: ${bindingCode} (store: ${storeId})`);
    logLineBindEvent({
      path: "webhook-bind-code",
      status: "bind_code_invalid",
      storeId,
      lineUserId,
    });
    if (replyToken) {
      const result = await replyMessage(storeId, replyToken, [
        {
          type: "text",
          text: [
            "綁定失敗，請確認綁定碼是否正確。",
            "",
            "綁定碼為 6 碼英數字（例如：ABC123），可在店家後台的顧客頁面取得。",
          ].join("\n"),
        },
      ]);
      console.log("[LINE] Invalid-code reply result:", result);
    }
    return;
  }

  // 3. 該顧客是否已綁定其他 LINE
  if (customer.lineLinkStatus === "LINKED" && customer.lineUserId) {
    console.log(`[LINE] Customer ${customer.name} already linked to another LINE`);
    logLineBindEvent({
      path: "webhook-bind-code",
      status: "bind_code_customer_locked",
      storeId,
      lineUserId,
      customerId: customer.id,
    });
    if (replyToken) {
      const result = await replyMessage(storeId, replyToken, [
        {
          type: "text",
          text: "此顧客帳號已綁定其他 LINE，如需重新綁定請聯繫店家解除後再試。",
        },
      ]);
      console.log("[LINE] Already-linked-customer reply result:", result);
    }
    return;
  }

  // 4. 檢查綁定碼是否過期（超過 24 小時）
  if (customer.lineBindingCodeCreatedAt) {
    const ageMs = Date.now() - customer.lineBindingCodeCreatedAt.getTime();
    const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;
    if (ageMs > TWENTY_FOUR_HOURS) {
      console.log(`[LINE] Binding code expired for customer: ${customer.name}`);
      logLineBindEvent({
        path: "webhook-bind-code",
        status: "bind_code_expired",
        storeId,
        lineUserId,
        customerId: customer.id,
      });
      if (replyToken) {
        const result = await replyMessage(storeId, replyToken, [
          {
            type: "text",
            text: "此綁定碼已過期，請聯繫店家重新產生綁定碼。",
          },
        ]);
        console.log("[LINE] Expired-code reply result:", result);
      }
      return;
    }
  }

  // 5. Consume once with compare-and-set and identity conflict checks.
  const { consumeCustomerLineBindingCode } = await import("@/server/services/customer-line-binding-code");
  const bound = await consumeCustomerLineBindingCode({ customerId: customer.id, storeId, code: bindingCode, lineUserId });
  if (!bound) {
    if (replyToken) await replyMessage(storeId, replyToken, [{ type: "text", text: "綁定狀態已異動或身分需核對，請聯繫店家重新確認。" }]);
    return;
  }

  console.log("[LINE] Binding success", { customerId: customer.id, userId: maskLineUserId(lineUserId), storeId });

  // A webhook identity is issued by this store's Messaging API channel. It
  // must never create Account[line] or a LINE Login CustomerIdentityLink:
  // those values are issued by a different channel and are not comparable.
  const accountSyncStatus: AccountSyncStatus = "skipped_no_user";

  logLineBindEvent({
    path: "webhook-bind-code",
    status: "bind_code_success",
    storeId,
    lineUserId,
    customerId: customer.id,
    userId: customer.userId ?? null,
    accountSyncStatus,
  });

  // 🆕 若此 customer 有 sponsor → 邀請者 +1（sourceKey dedupe：僅首次生效）
  try {
    const { awardLineJoinReferrerIfEligible } = await import(
      "@/server/services/referral-points"
    );
    await awardLineJoinReferrerIfEligible({
      customerId: customer.id,
      storeId: customer.storeId,
    });
  } catch {
    // 發點失敗不影響綁定流程
  }

  if (replyToken) {
    const result = await replyMessage(storeId, replyToken, [
      {
        type: "text",
        text: `${customer.name} 您好！LINE 綁定成功 ✓\n\n之後您將可收到預約提醒通知。`,
      },
    ]);
    console.log("[LINE] Binding-success reply result:", result);
  }
}

// ============================================================
// Types
// ============================================================

interface LineWebhookEvent {
  unsend?: { messageId?: string };
  postback?: { data: string };
  type: string;
  source?: { type: string; userId?: string };
  replyToken?: string;
  webhookEventId?: string;
  timestamp?: number;
  deliveryContext?: { isRedelivery?: boolean };
  message?: { type: string; id?: string; text?: string; quotedMessageId?: string; contentProvider?: { type?: string } };
}
