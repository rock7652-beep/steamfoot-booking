import { isSystemLineDeliveryPaused,isLineDeliveryEventCurrent } from "@/lib/line-delivery-pause";
import {systemLineFlexMessages} from './line-system-flex';
import { after } from "next/server";
import { isLineQuotaExceeded } from "./line-quota-policy";
import { allowsPreviewLinePush } from "@/lib/preview-line-acceptance";
import { getConfiguredStoreLine } from "@/lib/store-line-config";
/**
 * LINE Messaging API 串接
 *
 * 使用 LINE Official Account + Messaging API
 * 環境變數：LINE_<STORE>_CHANNEL_ACCESS_TOKEN, LINE_<STORE>_CHANNEL_SECRET
 */

import crypto from "crypto";
import {
  getLineAccessTokenForStore,
  getLineSecretForStore,
  getSteamButlerLineAccessToken,
  getSteamButlerLineSecret,
  LINE_SECRET_NOT_CONFIGURED_ERROR,
  LINE_TOKEN_NOT_CONFIGURED_ERROR,
} from "@/lib/line-config";
import { isPreviewExternalIntegrationBlocked } from "@/lib/runtime-env";

const LINE_API_BASE = "https://api.line.me/v2/bot";
const LINE_BOT_INFO_TIMEOUT_MS = 8_000;

export type LineBotInfo = {
  displayName: string;
  basicId: string;
  userId: string;
};

export type LineBotInfoResult =
  | { ok: true; data: LineBotInfo }
  | { ok: false; code: "TOKEN_NOT_CONFIGURED" | "TOKEN_UNAUTHORIZED" | "UPSTREAM_ERROR" | "TIMEOUT" | "INVALID_RESPONSE" };

export type LineReplyResult =
  /** sentMessageIds: LINE's ids of the messages it delivered, so a later quote can be traced. */
  | { success: true; sentMessageIds?: string[] }
  | {
      success: false;
      error: string;
      httpStatus: number | null;
      errorType: "token_not_configured" | "line_api_rejected" | "network_error" | "preview_blocked" | "delivery_paused";
    };

export type LinePushResult = {
  success: boolean;
  sentMessageIds?: string[];
  error?: string;
  httpStatus?: number;
  // Present only when the message push was stopped before dispatch.
  deliveryAttempted?: false;
  errorType?: "line_api_rejected" | "preview_blocked" | "delivery_paused";
};

async function nativeTextSuccess(res: Response): Promise<{ success: true; sentMessageIds?: string[] }> {
  const body: unknown = await Promise.resolve().then(() => res.json()).catch(() => null);
  const messages = body && typeof body === "object" && "sentMessages" in body && Array.isArray(body.sentMessages)
    ? body.sentMessages : [];
  const ids = messages.flatMap((m: unknown) => m && typeof m === "object" && "id" in m
    && typeof m.id === "string" && /^\d{1,40}$/.test(m.id) ? [m.id] : []);
  return ids.length ? { success: true, sentMessageIds: ids } : { success: true };
}

export type StoreLineRecipientProbe =
  | { status: "COMPATIBLE" }
  | { status: "INCOMPATIBLE" }
  | { status: "UNAVAILABLE"; httpStatus: number | null; cause?: "BOT_CHECK" | "NO_TOKEN" | "FETCH" };

/**
 * Read the Messaging API Bot Info for a store without logging or exposing the
 * access token. Callers must keep `userId` server-side unless they have an
 * explicit reason to disclose it.
 */
export async function getLineBotInfo(storeId: string): Promise<LineBotInfoResult> {
  const token = getLineAccessTokenForStore(storeId);
  if (!token) return { ok: false, code: "TOKEN_NOT_CONFIGURED" };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LINE_BOT_INFO_TIMEOUT_MS);
  try {
    const response = await fetch(`${LINE_API_BASE}/info`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) {
      return { ok: false, code: "TOKEN_UNAUTHORIZED" };
    }
    if (!response.ok) return { ok: false, code: "UPSTREAM_ERROR" };

    const body = await response.json().catch(() => null) as Partial<LineBotInfo> | null;
    if (!body || typeof body.displayName !== "string" || typeof body.basicId !== "string" || typeof body.userId !== "string") {
      return { ok: false, code: "INVALID_RESPONSE" };
    }
    return { ok: true, data: { displayName: body.displayName, basicId: body.basicId, userId: body.userId } };
  } catch (error) {
    return { ok: false, code: error instanceof DOMException && error.name === "AbortError" ? "TIMEOUT" : "UPSTREAM_ERROR" };
  } finally {
    clearTimeout(timeout);
  }
}

/** 驗證 LINE webhook signature */
export function verifyLineSignature(
  storeId: string,
  body: string,
  signature: string
): boolean {
  const secret = getLineSecretForStore(storeId);
  if (!secret) return false;
  return verifyLineSignatureWithSecret(body, signature, secret);
}

export function verifySteamButlerLineSignature(body: string, signature: string): boolean {
  const secret = getSteamButlerLineSecret();
  if (!secret) return false;
  return verifyLineSignatureWithSecret(body, signature, secret);
}

function verifyLineSignatureWithSecret(body: string, signature: string, secret: string): boolean {
  const hash = crypto
    .createHmac("SHA256", secret)
    .update(body)
    .digest("base64");
  const expected = Buffer.from(hash, "utf8");
  const received = Buffer.from(signature, "utf8");
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

/** Push message to a specific user */
export async function pushMessage(
  storeId: string,
  lineUserId: string,
  messages: LineMessage[],
  retryKey?: string,
  eventCreatedAt?:Date|number|string,
  options?: { format: "native-text" },
): Promise<LinePushResult> {
  if (isSystemLineDeliveryPaused()) return { success: false, error: "系統 LINE 發送已全面暫停，須店主確認後才能恢復", errorType: "delivery_paused" };
  if(!isLineDeliveryEventCurrent(eventCreatedAt))return {success:false,error:'停發期間的舊通知不補發',errorType:'delivery_paused'};
  if (getConfiguredStoreLine(storeId)) {
    if (isPreviewExternalIntegrationBlocked() && !allowsPreviewLinePush(storeId,lineUserId,retryKey)) return { success: false, error: "隔離預覽未授權外發", errorType: "preview_blocked" };
    if (!(await configuredStoreBotMatches(storeId))) {
      return {
        success: false,
        error: "本店官方 LINE 設定不匹配或無法確認",
        errorType: "line_api_rejected",
        deliveryAttempted: false,
      };
    }
  }
  return pushMessageWithAccessToken(
    getLineAccessTokenForStore(storeId),
    lineUserId,
    messages,
    retryKey,
    storeId,
    options,
  );
}

export async function pushSteamButlerMessage(
  lineUserId: string,
  messages: LineMessage[],
  retryKey?: string,
  eventCreatedAt?:Date|number|string,
): Promise<LinePushResult> {
  if (isSystemLineDeliveryPaused()) return { success: false, error: "系統 LINE 發送已全面暫停，須店主確認後才能恢復", errorType: "delivery_paused" };
  if(!isLineDeliveryEventCurrent(eventCreatedAt))return {success:false,error:'停發期間的舊通知不補發',errorType:'delivery_paused'};
  return pushMessageWithAccessToken(
    getSteamButlerLineAccessToken(),
    lineUserId,
    messages,
    retryKey,
  );
}

async function pushMessageWithAccessToken(
  token: string | null,
  lineUserId: string,
  messages: LineMessage[],
  retryKey?: string,
  storeId?: string,
  options?: { format: "native-text" },
): Promise<LinePushResult> {
  try {
    if (isPreviewExternalIntegrationBlocked() && !allowsPreviewLinePush(storeId,lineUserId,retryKey)) {
      return {
        success: false,
        error: "Preview outbound LINE delivery is blocked",
        errorType: "preview_blocked",
      };
    }
    if (!token) {
      return { success: false, error: LINE_TOKEN_NOT_CONFIGURED_ERROR };
    }
    const res = await fetch(`${LINE_API_BASE}/message/push`, {
      signal: AbortSignal.timeout(8_000),
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...(retryKey ? { "X-Line-Retry-Key": retryKey } : {}),
      },
      body: JSON.stringify({
        to: lineUserId,
        messages: options?.format === "native-text" ? messages : systemLineFlexMessages(messages),
      }),
    });

    if (retryKey && res.status === 409 && res.headers.get("x-line-accepted-request-id")) return { success: true };
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      if (isLineQuotaExceeded(JSON.stringify(err))) {
        try {
          // Dispatch after the request so a course transaction's Store lock is
          // released before the alert insert checks its Store foreign key.
          after(async () => {
            try {
              const { notifyLineQuotaExhausted, notifyCentralLineQuotaExhausted } = await import("@/server/services/line-quota-monitor");
              if (storeId) await notifyLineQuotaExhausted(storeId);
              else await notifyCentralLineQuotaExhausted();
            } catch { console.error("[LINE] Quota email notification failed; daily monitoring will recheck"); }
          });
        } catch { console.error("[LINE] Quota email notification could not be recorded"); }
      }

      return {
        success: false,
        error: `LINE API ${res.status}: ${JSON.stringify(err)}`,
        httpStatus: res.status,
        errorType: "line_api_rejected",
      };
    }

    // Delivered ids (no content) let a later customer quote of this notice be traced; parsing never affects success.
    return nativeTextSuccess(res);
  } catch (e) {
    return {
      success: false,
      error: e instanceof Error ? e.message : "Unknown error",
    };
  }
}

/** LINE's native "typing" animation (Messaging API loading indicator). */
export const LINE_LOADING_DEFAULT_SECONDS = 20;
const LINE_LOADING_TIMEOUT_MS = 2_000;

export type LineLoadingResult =
  | { started: true }
  | { started: false; reason: "not_one_to_one" | "invalid_seconds" | "token_not_configured" | "preview_blocked" | "delivery_paused" | "line_api_rejected" | "network_error"; httpStatus?: number };

/** Which official account shows the animation: a store's own OA or the central Steam Butler OA. */
export type LineLoadingChannel = { storeId: string } | { steamButler: true };

/**
 * Shows LINE's native loading animation in a one-to-one chat while the AI prepares its reply. Shared by every AI
 * product (brand AI on the central OA, store AI on each store OA) and every industry module; no store setting.
 *
 * - Best effort: never throws; any failure only means no animation. Callers start it without awaiting, run the
 *   model, and await it just before replying so the animation request always reaches LINE before the reply.
 * - LINE removes it when the reply arrives, or after `loadingSeconds` (5–60, step 5; default 20) at the latest.
 * - Only user chats: LINE rejects group and multi-person chats. A 202 does not prove it was shown (the customer
 *   may not be viewing the chat), so it is never reported to anyone as displayed.
 * - Same outbound guards as replies: preview isolation and the system-wide LINE pause.
 */
export async function startLineLoadingAnimation(
  channel: LineLoadingChannel,
  chatId: string,
  options: { loadingSeconds?: number; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<LineLoadingResult> {
  const loadingSeconds = options.loadingSeconds ?? LINE_LOADING_DEFAULT_SECONDS;
  try {
    // LINE user ids start with "U"; group ("C") and room ("R") ids are not eligible.
    if (!/^U[0-9a-f]{32}$/.test(chatId)) return { started: false, reason: "not_one_to_one" };
    if (!Number.isInteger(loadingSeconds) || loadingSeconds < 5 || loadingSeconds > 60 || loadingSeconds % 5 !== 0) {
      return { started: false, reason: "invalid_seconds" };
    }
    if (isSystemLineDeliveryPaused()) return { started: false, reason: "delivery_paused" };
    if (isPreviewExternalIntegrationBlocked()) return { started: false, reason: "preview_blocked" };
    const token = "storeId" in channel ? getLineAccessTokenForStore(channel.storeId) : getSteamButlerLineAccessToken();
    if (!token) return { started: false, reason: "token_not_configured" };
    const res = await (options.fetchImpl ?? fetch)(`${LINE_API_BASE}/chat/loading/start`, {
      method: "POST",
      signal: AbortSignal.timeout(options.timeoutMs ?? LINE_LOADING_TIMEOUT_MS),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ chatId, loadingSeconds }),
      cache: "no-store",
    });
    if (!res.ok) return { started: false, reason: "line_api_rejected", httpStatus: res.status };
    return { started: true };
  } catch {
    return { started: false, reason: "network_error" };
  }
}

/** LINE message content (images) is served from the data host, not the messaging API host. */
const LINE_DATA_API_BASE = "https://api-data.line.me/v2/bot";
export const LINE_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export type LineContentResult =
  | { ok: true; bytes: Uint8Array; mimeType: string }
  | { ok: false; reason: "token_not_configured" | "preview_blocked" | "line_api_rejected" | "unsupported_type" | "too_large" | "network_error" };

/**
 * Downloads a message's image into memory only (never written anywhere), with the store's own channel token.
 * Bounded in size and time; any failure returns a short reason code.
 */
export async function fetchLineMessageImage(storeId: string, messageId: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number; maxBytes?: number } = {}): Promise<LineContentResult> {
  try {
    if (!/^\d{1,32}$/.test(messageId)) return { ok: false, reason: "line_api_rejected" };
    if (isPreviewExternalIntegrationBlocked()) return { ok: false, reason: "preview_blocked" };
    const token = getLineAccessTokenForStore(storeId);
    if (!token) return { ok: false, reason: "token_not_configured" };
    const res = await (options.fetchImpl ?? fetch)(`${LINE_DATA_API_BASE}/message/${messageId}/content`, {
      signal: AbortSignal.timeout(options.timeoutMs ?? 8_000), headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
    });
    if (!res.ok) { await res.body?.cancel().catch(() => undefined); return { ok: false, reason: "line_api_rejected" }; }
    const mimeType = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(mimeType)) {
      await res.body?.cancel().catch(() => undefined);
      return { ok: false, reason: "unsupported_type" };
    }
    const max = options.maxBytes ?? LINE_IMAGE_MAX_BYTES;
    if (Number(res.headers.get("content-length") ?? 0) > max) { await res.body?.cancel().catch(() => undefined); return { ok: false, reason: "too_large" }; }
    const reader = res.body?.getReader();
    if (!reader) return { ok: false, reason: "network_error" };
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > max) { await reader.cancel().catch(() => undefined); return { ok: false, reason: "too_large" }; }
      chunks.push(part.value);
    }
    return { ok: true, bytes: new Uint8Array(Buffer.concat(chunks)), mimeType };
  } catch {
    return { ok: false, reason: "network_error" };
  }
}

/** Reply to a webhook event */
export async function replyMessage(
  storeId: string,
  replyToken: string,
  messages: LineMessage[],
  options?: { format: "native-text"; timeoutMs?: number }
): Promise<LineReplyResult> {
  if (isSystemLineDeliveryPaused()) return { success: false, error: "系統 LINE 發送已全面暫停，須店主確認後才能恢復", httpStatus: null, errorType: "delivery_paused" };
  return replyMessageWithAccessToken(getLineAccessTokenForStore(storeId), replyToken, messages, options);
}

export async function replySteamButlerMessage(
  replyToken: string,
  messages: LineMessage[],
  options?: { format: "native-text"; timeoutMs?: number }
): Promise<LineReplyResult> {
  if (isSystemLineDeliveryPaused()) return { success: false, error: "系統 LINE 發送已全面暫停，須店主確認後才能恢復", httpStatus: null, errorType: "delivery_paused" };
  return replyMessageWithAccessToken(getSteamButlerLineAccessToken(), replyToken, messages, options);
}

async function replyMessageWithAccessToken(
  token: string | null,
  replyToken: string,
  messages: LineMessage[],
  options?: { format: "native-text"; timeoutMs?: number }
): Promise<LineReplyResult> {
  try {
    if (isPreviewExternalIntegrationBlocked()) {
      return {
        success: false,
        error: "Preview outbound LINE delivery is blocked",
        httpStatus: null,
        errorType: "preview_blocked",
      };
    }
    if (!token) {
      return {
        success: false,
        error: LINE_TOKEN_NOT_CONFIGURED_ERROR,
        httpStatus: null,
        errorType: "token_not_configured",
      };
    }
    const res = await fetch(`${LINE_API_BASE}/message/reply`, {
      method: "POST",
      ...(options?.timeoutMs ? { signal: AbortSignal.timeout(options.timeoutMs) } : {}),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        replyToken,
        // Only AI conversation replies (brand and store AI) opt in. Existing
        // cards and other store replies keep the shared Flex conversion and
        // all delivery safety checks.
        messages: options?.format === "native-text"
          ? messages
          : systemLineFlexMessages(messages),
      }),
    });

    if (!res.ok) {
      return {
        success: false,
        error: `LINE API ${res.status}`,
        httpStatus: res.status,
        errorType: "line_api_rejected",
      };
    }

    // AI conversation replies keep LINE's sent message ids (not their content), so a customer's quote of an AI reply is
    // recognised. Reading them never turns a delivered reply into a failure.
    if (options?.format === "native-text") {
      return nativeTextSuccess(res);
    }
    return { success: true };
  } catch {
    return {
      success: false,
      error: "LINE API request failed",
      httpStatus: null,
      errorType: "network_error",
    };
  }
}

/** Get user profile */
export async function getUserProfile(
  storeId: string,
  lineUserId: string,
  options?: { signal?: AbortSignal },
): Promise<{ displayName: string; pictureUrl?: string; error?: string } | null> {
  try {
    const token = getLineAccessTokenForStore(storeId);
    if (!token) {
      return { displayName: "", error: LINE_TOKEN_NOT_CONFIGURED_ERROR };
    }
    const res = await fetch(`${LINE_API_BASE}/profile/${lineUserId}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: options?.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Checks whether a recipient id belongs to (and is reachable from) the
 * store's Messaging API channel. Only LINE's definitive 404 response is
 * treated as an incompatible identity. Configuration, auth, rate-limit and
 * network failures remain indeterminate so callers never overwrite identity
 * data during an outage.
 */
export async function probeStoreLineRecipient(
  storeId: string,
  lineUserId: string,
): Promise<StoreLineRecipientProbe> {
  if (getConfiguredStoreLine(storeId) && !(await configuredStoreBotMatches(storeId))) return { status: "UNAVAILABLE", httpStatus: null, cause: "BOT_CHECK" };
  return probeLineRecipientWithAccessToken(
    getLineAccessTokenForStore(storeId),
    lineUserId,
  );
}

/**
 * Verifies that a LINE Login subject is also reachable by the Steam Butler
 * Messaging API channel. LINE Login and Messaging API ids are provider scoped,
 * so an Auth.js Account id is never considered deliverable without this probe.
 */
export async function probeSteamButlerLineRecipient(
  lineUserId: string,
): Promise<StoreLineRecipientProbe> {
  return probeLineRecipientWithAccessToken(
    getSteamButlerLineAccessToken(),
    lineUserId,
  );
}

async function probeLineRecipientWithAccessToken(
  token: string | null,
  lineUserId: string,
): Promise<StoreLineRecipientProbe> {
  if (!token) return { status: "UNAVAILABLE", httpStatus: null, cause: "NO_TOKEN" };
  try {
    const res = await fetch(`${LINE_API_BASE}/profile/${lineUserId}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (res.ok) return { status: "COMPATIBLE" };
    if (res.status === 404) return { status: "INCOMPATIBLE" };
    return { status: "UNAVAILABLE", httpStatus: res.status };
  } catch {
    return { status: "UNAVAILABLE", httpStatus: null, cause: "FETCH" };
  }
}

export { LINE_SECRET_NOT_CONFIGURED_ERROR, LINE_TOKEN_NOT_CONFIGURED_ERROR };

// ============================================================
// Types
// ============================================================

export interface LineTextMessage {
  type: "text";
  text: string;
  quickReply?: {
    items: Array<{
      type: "action";
      action: { type: "message"; label: string; text: string } | { type: "postback"; label: string; data: string; displayText?: string };
    }>;
  };
}

export interface LineFlexMessage {
  type: "flex";
  altText: string;
  contents: Record<string, unknown>;
  quickReply?:LineTextMessage['quickReply'];
}

export interface LineImageMessage {
  type: "image";
  originalContentUrl: string;
  previewImageUrl: string;
  quickReply?: LineTextMessage["quickReply"];
}
export type LineMessage = LineTextMessage | LineFlexMessage | LineImageMessage;

// ============================================================
// Template rendering
// ============================================================

export interface TemplateVariables {
  customerName: string;
  bookingDate: string;
  bookingTime: string;
  shopName: string;
  staffName: string;
  bookingLink: string;
}

/** 將模板中的 {{variable}} 替換為實際值 */
export function renderTemplate(
  template: string,
  vars: TemplateVariables
): string {
  return template
    .replace(/\{\{customerName\}\}/g, vars.customerName)
    .replace(/\{\{bookingDate\}\}/g, vars.bookingDate)
    .replace(/\{\{bookingTime\}\}/g, vars.bookingTime)
    .replace(/\{\{shopName\}\}/g, vars.shopName)
    .replace(/\{\{staffName\}\}/g, vars.staffName)
    .replace(/\{\{bookingLink\}\}/g, vars.bookingLink);
}


async function configuredStoreBotMatches(storeId: string): Promise<boolean> {
  const config = getConfiguredStoreLine(storeId);
  if (!config) return true;
  const bot = await getLineBotInfo(storeId);
  return bot.ok && bot.data.userId === config.destination && bot.data.basicId === config.basicId;
}
