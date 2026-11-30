import { deriveBaseUrl } from "@/lib/base-url";
import { type LineMessage } from "@/lib/line";
import { deliverManagerNotification } from "./manager-notification-delivery";
import { toLocalDateStr } from "@/lib/date-utils";
import { providerNotificationLabel } from "@/lib/digital-butler-provider";

type StoreManagerNotificationEvent =
  | {
      type: "DIGITAL_BUTLER_LEAD_CREATED";
      eventKey: string;
      storeId: string;
      storeSlug: string;
      customerName: string;
      phone: string;
      leadId: string;
      provider: string | null;
      requestType: string;
      storeName: string;
    }
  | {
      type: "PUBLIC_TRIAL_BOOKING_CREATED";
      eventKey: string;
      storeId: string;
      storeSlug: string;
      customerName: string;
      phone: string;
      bookingId: string;
      bookingDate: string;
      slotTime: string;
      people: number;
      expectedAmount: number;
    }
  | {
      type: "TRANSFER_PENDING_CONFIRMATION";
      eventKey: string;
      storeId: string;
      storeSlug: string;
      customerName: string;
      paymentId: string;
      planName: string;
      amount: number;
      lastFourDigits?: string | null;
    }
  | {
      type: "HUMAN_SUPPORT_REQUESTED";
      eventKey: string;
      storeId: string;
      storeSlug: string;
      leadId: string;
      provider: string | null;
    }
  | {
      type: "HUMAN_SUPPORT_FINAL_REMINDER";
      eventKey: string;
      storeId: string;
      storeSlug: string;
      leadId: string;
    }
  | {
      type: "INCOMPLETE_SERVICE_REMINDER";
      courseSessionId?: string;
      eventKey: string;
      storeId: string;
      storeSlug: string;
      bookingId: string;
      customerName: string;
      bookingDate: string;
      slotTime: string;
    }
  | {
      /** Store work the AI butler did (or needs the manager to decide) for a verified customer. */
      type: "AI_BUTLER_BOOKING_CHANGE";
      eventKey: string;
      storeId: string;
      storeSlug: string;
      bookingId: string;
      customerName: string;
      bookingDate: string;
      slotTime: string;
      reason: string;
      outcome: string;
      needsManager: boolean;
    }
  | {
      type: "DAILY_ACTION_DIGEST";
      course?: boolean;
      eventKey: string;
      storeId: string;
      storeSlug: string;
      pendingPaymentCount: number;
      incompleteServiceCount: number;
      waitingSupportCount?: number;
      waitingSupportDetails?: Array<{ name: string; provider: string | null; lastMessageAt: Date | null }>;
    };

export type { ManagerDeliveryResult as StoreManagerNotificationResult } from "./manager-notification-delivery";
import type { ManagerDeliveryResult as StoreManagerNotificationResult } from "./manager-notification-delivery";

function recipientEnvKey(storeSlug: string): string {
  return `LINE_MANAGER_USER_ID_${storeSlug.replace(/[^a-zA-Z0-9]/g, "_").toUpperCase()}`;
}

export function resolveStoreManagerLineRecipient(storeSlug: string): string | null {
  const value = process.env[recipientEnvKey(storeSlug)]?.trim();
  return value || null;
}

function formatCurrency(value: number): string {
  return `NT$${new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 0 }).format(value)}`;
}

function managerUrl(storeSlug: string, path: string): string {
  return `${deriveBaseUrl()}/s/${encodeURIComponent(storeSlug)}/admin/dashboard${path}`;
}

function supportLeadUrl(storeSlug: string, leadId: string): string {
  return managerUrl(storeSlug, `/digital-butler/leads?leadId=${encodeURIComponent(leadId)}`);
}

function waitingHumanSupportUrl(storeSlug: string): string {
  return managerUrl(storeSlug, "/digital-butler/leads?handoff=waiting");
}

function bookingUrl(storeSlug: string, bookingId: string): string {
  return managerUrl(storeSlug, `/bookings?bookingId=${encodeURIComponent(bookingId)}`);
}

export function buildStoreManagerNotificationMessage(
  event: StoreManagerNotificationEvent & {eventCreatedAt?:Date},
): Extract<LineMessage, { type: "text" }>[] {
  switch (event.type) {
    case "AI_BUTLER_BOOKING_CHANGE":
      return [{
        type: "text",
        text: [
          event.needsManager ? "🤖 AI 數位管家：需要店長決定" : "🤖 AI 數位管家已處理預約異動",
          "",
          `顧客：${event.customerName}`,
          `原預約：${event.bookingDate} ${event.slotTime}`,
          `原因：${event.reason}`,
          `處理：${event.outcome}`,
          "操作者：AI 數位管家（已核對會員身分與門市規則）",
          "",
          `查看預約：${bookingUrl(event.storeSlug, event.bookingId)}`,
        ].join("\n"),
      }];

    case "DIGITAL_BUTLER_LEAD_CREATED":
      return [{
        type: "text",
        text: [
          "🙋 新詢問",
          "",
          `姓名：${event.customerName}`,
          `電話：${event.phone}`,
          `需求：${event.requestType}`,
          `來源：${providerNotificationLabel(event.provider)}`,
          `店別：${event.storeName}`,
          "目前進度：已留下聯絡資料",
          "",
          `查看名單：${supportLeadUrl(event.storeSlug, event.leadId)}`,
        ].join("\n"),
      }];

    case "PUBLIC_TRIAL_BOOKING_CREATED":
      return [{
        type: "text",
        text: [
          "🎉 新體驗預約",
          "",
          `姓名：${event.customerName}`,
          `電話：${event.phone}`,
          `日期：${event.bookingDate}`,
          `時間：${event.slotTime}`,
          `人數：${event.people} 位`,
          `應收：${formatCurrency(event.expectedAmount)}`,
          "來源：官網公開預約",
          "",
          `查看預約：${bookingUrl(event.storeSlug, event.bookingId)}`,
        ].join("\n"),
      }];

    case "TRANSFER_PENDING_CONFIRMATION":
      return [{
        type: "text",
        text: [
          "💰 等待確認入帳",
          "",
          `姓名：${event.customerName}`,
          `方案：${event.planName}`,
          `金額：${formatCurrency(event.amount)}`,
          `後四碼：${event.lastFourDigits?.trim() || "尚未提供"}`,
          "",
          `前往後台確認：${managerUrl(event.storeSlug, `/payments?transactionId=${encodeURIComponent(event.paymentId)}`)}`,
        ].join("\n"),
      }];

    case "HUMAN_SUPPORT_REQUESTED":
      return [{
        type: "text",
        text: [
          "🙋 顧客要求真人客服",
          "",
          `來源：${providerNotificationLabel(event.provider)}`,
          "狀態：等待門市夥伴接手",
          "",
          `前往後台接手：${waitingHumanSupportUrl(event.storeSlug)}`,
        ].join("\n"),
      }];

    case "HUMAN_SUPPORT_FINAL_REMINDER":
      return [{
        type: "text",
        text: [
          "⚠️ 真人客服仍未接手",
          "",
          "已等待超過 30 分鐘。",
          "這是最後一次即時提醒，後續會保留在今日待辦。",
          "",
          `前往後台接手：${waitingHumanSupportUrl(event.storeSlug)}`,
        ].join("\n"),
      }];

    case "INCOMPLETE_SERVICE_REMINDER":
      return [{
        type: "text",
        text: [
          event.courseSessionId ? "🔔 課程出席尚未處理" : "🔔 服務尚未完成",
          "",
          `顧客：${event.customerName}`,
          `預約日期：${event.bookingDate}`,
          `預約時間：${event.slotTime}`,
          event.courseSessionId ? "狀態：課程結束一小時後仍待處理出席，包含已報到者" : "狀態：服務時段結束後仍未完成",
          "",
          `前往後台處理：${event.courseSessionId ? managerUrl(event.storeSlug, `/courses?date=${event.bookingDate}`) : bookingUrl(event.storeSlug, event.bookingId)}`,
        ].join("\n"),
      }];

    case "DAILY_ACTION_DIGEST": {
      const waitingSupportCount = event.waitingSupportCount ?? 0;
      const total = event.pendingPaymentCount + event.incompleteServiceCount + waitingSupportCount;
      const lines = ["☀️ 今日待辦", ""];
      if (event.pendingPaymentCount > 0) lines.push(`💰 待確認付款：${event.pendingPaymentCount} 筆`);
      if (event.incompleteServiceCount > 0) lines.push(event.course ? `🔔 昨日待處理出席：${event.incompleteServiceCount} 人次` : `🔔 昨日未完成服務：${event.incompleteServiceCount} 筆`);
      if (waitingSupportCount > 0) lines.push(`🙋 尚未接手客服：${waitingSupportCount} 位`);
      for (const item of (event.waitingSupportDetails ?? []).slice(0, 5)) {
        lines.push(`・${item.name}｜${providerNotificationLabel(item.provider)}｜想找真人客服${item.lastMessageAt ? `｜${item.lastMessageAt.toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}` : ""}`);
      }
      lines.push("", `共 ${total} 件待處理`);
      if (waitingSupportCount > 0) lines.push(``, `前往接手客服：${waitingHumanSupportUrl(event.storeSlug)}`);
      else lines.push("", `前往後台：${managerUrl(event.storeSlug, event.course ? "/courses" : "")}`);
      return [{ type: "text", text: lines.join("\n") }];
    }
  }
}

/**
 * Best-effort notification boundary.
 * Business data must already be committed before this function is called.
 * Delivery failure is reported and logged, but never throws back into the
 * customer-facing lead, booking, payment, or handoff flow.
 */
export async function notifyStoreManagerOnLine(
  event: StoreManagerNotificationEvent & {eventCreatedAt?:Date},
): Promise<StoreManagerNotificationResult> {
  return deliverManagerNotification({
    storeId: event.storeId,
    eventKey: event.type === "PUBLIC_TRIAL_BOOKING_CREATED" ? `booking-created:${event.bookingId}` : event.eventKey,
    type: event.type,
    eventCreatedAt:event.eventCreatedAt,
    sameDayTrial: event.type === "PUBLIC_TRIAL_BOOKING_CREATED" && event.bookingDate === toLocalDateStr(),
    messages: buildStoreManagerNotificationMessage(event),
  });
}
