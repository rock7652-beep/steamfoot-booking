import { isSteamfootCareHandoff, STEAMFOOT_CARE_HANDOFF_SUMMARY } from "@/lib/digital-butler-answer-summary";
import { prisma } from "@/lib/db";
import { deriveBaseUrl } from "@/lib/base-url";
import { type LineMessage } from "@/lib/line";
import { deliverManagerNotification } from "./manager-notification-delivery";
import { addTaiwanDuration, toLocalDateStr } from "@/lib/date-utils";
import { providerNotificationLabel } from "@/lib/digital-butler-provider";
import type { StoreManagerReport } from "./store-manager-report";
import { dailyTodoLines } from "./daily-todo";
import { BINDING_LINK, CARE_AUTO, CARE_LINK, CARE_PENDING, REMINDER_LINK, REPORT_GUIDE_KINDS, reportGuideKindOf } from "@/lib/store-manager-report-guides";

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
      /** Event title shown first (e.g. 顧客晚到通知); people on the booking. */
      title?: string;
      people?: number;
      /** What the manager should do next. */
      nextStep?: string;
    }
  | {
      /** A customer need the store AI recorded for the store (not store work the AI did). */
      type: "CUSTOMER_REQUEST";
      eventKey: string;
      storeId: string;
      storeSlug: string;
      requestId: string;
      /** Set for a verified member: the item links to the customer. */
      customerId?: string;
      customerName: string;
      categoryLabel: string;
      summary: string;
      preferredDate?: string;
      people?: number;
      /** A supplement or change to a request the store already has. */
      updated: boolean;
      /** The customer's LINE id (server-only): adds 我來回覆／交還 AI, sealed in the buttons, never shown or stored raw. */
      customerLineUserId?: string;
      /** A member's login confirmation put in the reminder center by the system: not an AI-recorded customer need. */
      memberLoginReview?: boolean;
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
      /** Last night's AI 數位店長日報 event: recipients it already carried these to-dos to are skipped. */
      mergedReportEventKey?: string;
      /** Only a report sent from this time (ISO; the 22:00 report) counts as having carried them. */
      mergedReportSentFrom?: string;
    }
  | {
      /**
       * AI 數位店長日報 (its own preference, default off). Never a shared message: each recipient gets only the sections
       * their own back-office account's permissions allow, and a recipient without a confirmed account gets nothing.
       */
      type: "STORE_MANAGER_REPORT";
      eventKey: string;
      storeId: string;
      storeSlug: string;
      report: StoreManagerReport;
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

/** 今日 / 明日 / MM/DD, in Taiwan time. */
function bookingDayLabel(date: string): string {
  const today = toLocalDateStr();
  if (date === today) return "今日";
  const tomorrow = addTaiwanDuration(today, 1, "DAY");
  if (date === tomorrow) return "明日";
  return `${date.slice(5, 7)}/${date.slice(8, 10)}`;
}

function bookingUrl(storeSlug: string, bookingId: string): string {
  return managerUrl(storeSlug, `/bookings?bookingId=${encodeURIComponent(bookingId)}`);
}

export function buildStoreManagerNotificationMessage(
  event: StoreManagerNotificationEvent & {eventCreatedAt?:Date},
  /** The report lines this recipient may see (STORE_MANAGER_REPORT only). */
  reportLines: string[] = [],
  support?: { customerLabel?: string; postVisitCare: boolean },
): Extract<LineMessage, { type: "text" }>[] {
  switch (event.type) {
    case "AI_BUTLER_BOOKING_CHANGE":
      // Short and scannable: who, which booking, what was asked, what the AI did, what to do next.
      // Identity checks and the full audit trail stay in the back office.
      return [{
        type: "text",
        text: [
          event.title ?? (event.needsManager ? "需要店長處理" : "預約已異動"),
          "",
          `顧客：${event.customerName}`,
          `${bookingDayLabel(event.bookingDate)} ${event.slotTime}${event.people ? `・${event.people} 位` : ""}`,
          event.reason,
          event.outcome,
          ...(event.nextStep ? [`下一步：${event.nextStep}`] : []),
          "",
          `查看預約：${bookingUrl(event.storeSlug, event.bookingId)}`,
        ].join("\n"),
      }];

    case "CUSTOMER_REQUEST": {
      if (event.memberLoginReview) return [{
        type: "text",
        text: [
          "會員登入待核對",
          "",
          `會員：${event.customerName}`,
          "系統無法自動確認此 LINE 為本人，需門市當面核對",
          `下一步：${event.summary}`,
          "",
          ...(event.customerId ? [`查看顧客：${managerUrl(event.storeSlug, `/customers/${encodeURIComponent(event.customerId)}`)}`] : []),
        ].join("\n"),
      }];
      // Who, what they want, what the AI did (recorded only, nothing promised), what to do next.
      const when = [event.preferredDate ? `希望日期：${bookingDayLabel(event.preferredDate)}` : "", event.people ? `${event.people} 位` : ""].filter(Boolean).join("・");
      return [{
        type: "text",
        text: [
          `${event.updated ? "顧客需求更新" : "顧客需求"}｜${event.categoryLabel}`,
          "",
          `顧客：${event.customerName}${event.customerId ? "" : "（尚未綁定會員）"}`,
          `需求：${event.summary}`,
          ...(when ? [when] : []),
          "AI 已記錄需求，未承諾任何結果",
          `下一步：${event.customerId ? "請與顧客聯繫確認" : "請在 LINE 官方帳號與顧客聯繫確認"}`,
          "",
          event.customerId ? `查看顧客：${managerUrl(event.storeSlug, `/customers/${encodeURIComponent(event.customerId)}`)}`
            : `查看門市提醒：${managerUrl(event.storeSlug, "")}`,
        ].join("\n"),
      }];
    }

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
          ...(support?.customerLabel ? [`顧客：${support.customerLabel}`] : []),
          ...(support?.postVisitCare ? [`需求：${STEAMFOOT_CARE_HANDOFF_SUMMARY}`] : []),
          `來源：${providerNotificationLabel(event.provider)}`,
          "狀態：等待門市夥伴接手",
          "",
          `前往後台接手：${supportLeadUrl(event.storeSlug, event.leadId)}`,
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
      if (total === 0) lines.push("目前沒有待辦事項");
      lines.push(...dailyTodoLines(event.course ? "course" : "steamfoot",
        { pendingPayment: event.pendingPaymentCount, incompleteService: event.incompleteServiceCount, waitingSupport: waitingSupportCount }));
      for (const item of (event.waitingSupportDetails ?? []).slice(0, 5)) {
        lines.push(`・${item.name}｜${providerNotificationLabel(item.provider)}｜想找真人客服${item.lastMessageAt ? `｜${item.lastMessageAt.toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}` : ""}`);
      }
      if (total > 0) lines.push("", `共 ${total} 件待處理`);
      if (waitingSupportCount > 0) lines.push(``, `前往接手客服：${waitingHumanSupportUrl(event.storeSlug)}`);
      else lines.push("", `前往後台：${managerUrl(event.storeSlug, event.course ? "/courses" : "")}`);
      return [{ type: "text", text: lines.join("\n") }];
    }

    case "STORE_MANAGER_REPORT": {
      // Nothing visible to this recipient: nothing is sent. 查看待辦 opens the existing reminder center (customer requests).
      if (!reportLines.length) return [];
      // One 查看待辦 button, only when 尚未完成・需店長處理 lists something (the reminder center holds requests, payments and
      // 真人客服). The heading is REPORT_SECTIONS.todo (the report module is loaded lazily here).
      const todoAt = reportLines.findIndex((line) => line.startsWith("■ 尚未完成・需店長處理"));
      const todoEnd = todoAt < 0 ? -1 : reportLines.findIndex((line, i) => i > todoAt && line.startsWith("■ "));
      const hasTodo = todoAt >= 0 && reportLines.slice(todoAt + 1, todoEnd < 0 ? undefined : todoEnd)
        .some((line) => line.startsWith("・") || line.startsWith("其餘 ") || line.startsWith("顧客需求暫時無法取得"));
      // E3: 顧客關懷 lists who to contact (or a guide to its record button) → 顧客經營; a trial care guide → 提醒管理.
      const careLink = reportLines.some((line) => line.startsWith(CARE_PENDING) || line.startsWith(CARE_AUTO) || reportGuideKindOf(line) === "care-record");
      const reminderLink = reportLines.some((line) => reportGuideKindOf(line) === "trial-care");
      const bindingLink = reportLines.some((line) => reportGuideKindOf(line) === "line-unreachable");
      const links = [...(hasTodo ? [`查看待辦：${managerUrl(event.storeSlug, "?notices=open")}`] : []),
        ...(careLink ? [`${CARE_LINK}${managerUrl(event.storeSlug, "/growth")}`] : []),
        ...(reminderLink ? [`${REMINDER_LINK}${managerUrl(event.storeSlug, "/reminders")}`] : []),
        ...(bindingLink ? [`${BINDING_LINK}${managerUrl(event.storeSlug, "/customers/central-binding")}`] : [])];
      return [{ type: "text", text: [...reportLines, ...(links.length ? ["", ...links] : [])].join("\n") }];
    }
  }
}

async function supportNoticeDetails(event: Extract<StoreManagerNotificationEvent, { type: "HUMAN_SUPPORT_REQUESTED" }>) {
  const { HUMAN_SUPPORT_COMPLETION_ACTION_KEY } = await import("./human-support-handoff");
  const lead = await prisma.digitalButlerLead.findFirst({
    where: { id: event.leadId, storeId: event.storeId, completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY },
    select: { customerDisplayName: true, customerReference: true, submittedAnswers: true },
  });
  // Notification cards parse lines as links. Display only a single plain-text identifier.
  const label = lead?.customerDisplayName?.trim() || lead?.customerReference?.trim();
  return {
    customerLabel: label?.replace(/[\p{Cc}\s]+/gu, " ").replace(/https?:\/\//gi, "").trim().slice(0, 80),
    postVisitCare: isSteamfootCareHandoff(lead?.submittedAnswers),
  };
}

async function ownershipPostbacks(event: StoreManagerNotificationEvent) {
  if (event.type !== "HUMAN_SUPPORT_REQUESTED" && event.type !== "HUMAN_SUPPORT_FINAL_REMINDER" && event.type !== "CUSTOMER_REQUEST") return undefined;
  try {
    const { managerReplyUrl, ownershipButtonsFor, supportCaseCustomerLineUserId } = await import("./ai-conversation-ownership");
    const customer = event.type === "CUSTOMER_REQUEST" ? event.customerLineUserId : await supportCaseCustomerLineUserId(event.storeId, event.leadId);
    const buttons = await ownershipButtonsFor(event.storeId, customer);
    const take = buttons?.[0];
    return take ? [{ label: take.label, uri: managerReplyUrl(event.storeSlug, take.data) }] : undefined;
  } catch {
    return undefined;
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
    messages: buildStoreManagerNotificationMessage(event, [], event.type === "HUMAN_SUPPORT_REQUESTED"
      ? await supportNoticeDetails(event).catch(() => undefined)
      : undefined),
    // 我來回覆／交還 AI on notices about one LINE customer (no new notice): the buttons open or close that customer's
    // human support case, the only record of who owns the conversation (ai-conversation-ownership.ts).
    postbacks: await ownershipPostbacks(event),
    ...(event.type === "STORE_MANAGER_REPORT" ? { messagesFor: async (recipient: { id: string; lineUserId: string; staffId: string | null; legacyStaffId: string | null }) => {
      const [{ recipientReportView, summaryReportView, formatStoreManagerReport }, { recipientReportIdentityValue }] = await Promise.all([
        import("./store-manager-report"), import("./manager-report-identity")]);
      // The back-office account the recipient is linked to (recipientReportIdentityValue): its current permissions, and
      // nothing when it is stopped or they cannot be read. No linked account: the 精簡版 (counts only).
      const view = await recipientReportIdentityValue(event.storeId, recipient)
        .then((staffId) => staffId ? recipientReportView(event.storeId, { staffId }) : summaryReportView(event.storeId)).catch(() => null);
      // E3: a feature guide this recipient received in the last 7 days is not repeated (read from the sent reports).
      const recentGuides = view && event.report.guides?.length
        ? await import("./daily-report-merge").then((m) => m.recentReportGuides(event.storeId, recipient.id, event.eventKey))
          // Unknown history: no guide rather than a possible repeat.
          .catch(() => new Set(REPORT_GUIDE_KINDS)) : undefined;
      // The report carries the day's to-dos (it replaces the next morning's digest), within the account's permissions.
      return buildStoreManagerNotificationMessage(event, view ? formatStoreManagerReport(event.report, view,
        { withTodo: true, recentGuides }) : []);
    } } : {}),
    ...(event.type === "DAILY_ACTION_DIGEST" && event.mergedReportEventKey ? { messagesFor: async (recipient: { id: string }) => {
      // One notification a day: a recipient whose report reached them last night gets no separate digest. No report or a
      // failed one keeps the digest under the recipient's existing digest preference (the fallback).
      const { reportDelivered } = await import("./daily-report-merge");
      return (await reportDelivered(event.storeId, recipient.id, event.mergedReportEventKey!, undefined,
        event.mergedReportSentFrom ? new Date(event.mergedReportSentFrom) : undefined)) ? [] : null;
    } } : {}),
  });
}
