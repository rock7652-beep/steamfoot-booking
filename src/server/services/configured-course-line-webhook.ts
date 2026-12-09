import { bindStoreLineNotificationRecipient } from "./store-line-notification-binding";
import { prisma } from "@/lib/db";
import { verifyLineSignature, replyMessage } from "@/lib/line";
import { readStoreLineConfigs } from "@/lib/store-line-config";
import { handleConfiguredCourseLineFollow } from "./course-line-follow";
import { handleMemberConnectionWebhook } from "./store-member-connection-webhook";
import { captureStoreMemberConnection, connectionReplyText } from "./store-member-connection";
import { normalizePhone } from "@/lib/normalize";
import { completePhoneLineRebind } from "./phone-line-rebind";

/** OA events describe friendship, not a booking's store. Never choose the
 * first store or run legacy phone binding for a configured course account. */
export async function handleConfiguredCourseLineWebhook(input: {
  destination?: string;
  body: string;
  signature: string | null;
  events: Array<Parameters<typeof handleConfiguredCourseLineFollow>[1] & { postback?: { data?: string }; message?: { type?: string; text?: string; id?: string; quotedMessageId?: string; contentProvider?: { type?: string } };
    replyToken?: string; webhookEventId?: string; source?: { userId?: string; type?: string } }>;
  /** The store AI (tests inject it). */
  storeAi?: typeof import("./store-ai-line").handleStoreAiLineText;
}): Promise<"unconfigured" | "invalid_signature" | "handled"> {
  const configs = readStoreLineConfigs().filter(c => c.destination === input.destination);
  if (!configs.length) return "unconfigured";
  // The config parser guarantees identical channel and secret ENV names for
  // explicit shared accounts. Verify the physical channel once, before reads.
  if (!input.signature || !verifyLineSignature(configs[0].storeId, input.body, input.signature)) {
    return "invalid_signature";
  }
  const stores = await Promise.all(configs.map(config => prisma.store.findFirst({
    where: { id: config.storeId, slug: config.slug },
    select: { id: true, name: true, slug: true, shopConfig: { select: { shopPhone: true, address: true, mapUrl: true } } },
  })));
  if (stores.some(store => !store)) return "handled";
  const pendingAiReplies: Promise<void>[] = [];
  for (const event of input.events) {
    const notificationCode=event.type==="message"&&event.message?.type==="text"?event.message.text?.trim().match(/^綁定通知\s*([A-F0-9]{10})$/i):null;
    if(notificationCode&&event.source?.userId){
      const result=await bindStoreLineNotificationRecipient({storeIds:configs.map(c=>c.storeId),lineUserId:event.source.userId,bindingCode:notificationCode[1]});
      // A fallback here selects only the already-verified physical reply channel,
      // never a membership or notification store.
      if(event.replyToken)await replyMessage(result.storeId??configs[0].storeId,event.replyToken,[{type:"text",text:result.reply}]);
      continue;
    }
    if (await handleMemberConnectionWebhook({ destination: input.destination!, storeIds: configs.map(c => c.storeId), event })) continue;
    // 我來回覆／交還 AI on a manager notice: handled only for a store verified for this account (the button names it; the
    // handler re-checks the tapper is that store's active recipient). Never falls through to the AI or binding.
    if (event.type === "postback" && event.postback?.data?.startsWith("aiown:")) {
      const { handleOwnershipPostback, ownershipPostbackStoreId } = await import("./ai-conversation-ownership");
      const target = ownershipPostbackStoreId(event.postback.data);
      const storeId = configs.some((c) => c.storeId === target) ? target! : configs[0].storeId;
      if (event.source?.userId) {
        const { messages } = await handleOwnershipPostback({ storeId, senderLineUserId: event.source.userId, data: event.postback.data,
          timestamp: event.timestamp ?? NaN, webhookEventId: event.webhookEventId, channelAccountId: input.destination });
        if (event.replyToken) await replyMessage(storeId, event.replyToken, messages);
      }
      continue;
    }
    const phone = normalizePhone(event.message?.text ?? "");
    if (event.type === "message" && event.message?.type === "text" && /^09\d{8}$/.test(phone) && event.source?.userId) {
      const rebind = await completePhoneLineRebind({ storeIds: configs.map(c => c.storeId), destination: input.destination!, lineUserId: event.source.userId, phone, timestamp: event.timestamp ?? 0 });
      if (rebind !== "not_requested") {
        if (event.replyToken) await replyMessage(configs[0].storeId, event.replyToken, [{ type: "text", text: rebind === "linked" ? "LINE 綁定已完成。" : "目前無法完成綁定，請聯繫門市確認資料。" }]);
        continue;
      }
      const text = configs.length === 1
        ? await connectionReplyText(await captureStoreMemberConnection({ storeId: configs[0].storeId, destination: input.destination!, lineUserId: event.source.userId, phone, timestamp: event.timestamp ?? 0 }), configs[0].storeId, event.source.userId)
        : "此官方 LINE 有多家門市，請掃您交件門市的 QR 完成連結。電話尚未綁定。";
      if (event.replyToken) await replyMessage(configs[0].storeId, event.replyToken, [{ type: "text", text }]);
      continue;
    }
    for (const config of configs) {
      try {
        await handleConfiguredCourseLineFollow(config, event);
      } catch {
        console.error("[Course LINE] Friendship event failed", { storeId: config.storeId });
      }
    }
    // Follow/unfollow state is retained; no welcome reply is sent for single or shared OAs.
    // A customer's own message that nothing above handled goes to the store AI, only on a single-store OA: a shared
    // OA never guesses which store the customer means. The AI's own gates (HQ eligibility, the store's switch,
    // service hours, limits) fail closed, leaving the previous behaviour (no reply) unchanged.
    if (configs.length === 1 && event.type === "message") {
      const reply = answerWithStoreAi(configs[0].storeId, input.destination!, event, input.storeAi);
      if (event.message?.type === "text" && !event.message.quotedMessageId) pendingAiReplies.push(reply);
      else await reply;
    }
  }
  await Promise.all(pendingAiReplies);
  return "handled";
}

async function answerWithStoreAi(storeId: string, destination: string, event: Parameters<typeof handleConfiguredCourseLineWebhook>[0]["events"][number],
  storeAi?: typeof import("./store-ai-line").handleStoreAiLineText) {
  const message = event.message, lineUserId = event.source?.userId;
  if (!message?.id || !lineUserId || !event.replyToken || !event.webhookEventId || event.source?.type !== "user") return;
  const text = message.type === "text" ? message.text?.trim() ?? "" : "";
  // Images hosted elsewhere (external content) are not read.
  const image = message.type === "image" && (!message.contentProvider?.type || message.contentProvider.type === "line");
  if (!text && !image) return;
  try {
    const handle = storeAi ?? (await import("./store-ai-line")).handleStoreAiLineText;
    const outcome = await handle({ storeId, lineUserId, text, replyToken: event.replyToken, webhookEventId: event.webhookEventId, sourceType: event.source.type,
      ...(text && !message.quotedMessageId ? { collectText: true } : {}),
      ...(image ? { image: { messageId: message.id } } : {}),
      channel: { channelAccountId: destination, messageId: message.id, occurredAt: new Date(event.timestamp ?? Date.now()),
        ...(message.quotedMessageId ? { quotedMessageId: message.quotedMessageId } : {}) } });
    if (outcome !== "NOT_SERVING") console.info(JSON.stringify({ event: image ? "store_ai_line_image" : "store_ai_line", storeId, outcome }));
  } catch {
    console.error(JSON.stringify({ event: "store_ai_line", storeId, outcome: "ERROR" }));
  }
}
