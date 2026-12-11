import { parseFixedReplyItems } from "@/lib/digital-butler-reply-content";
import { digitalButlerReplyAssetUrl } from "./digital-butler-reply-assets";
import { Prisma, type DigitalButlerStepType } from "@prisma/client";
import {isRenewalInterestRequest} from '@/lib/digital-manager-demand';
import {recordLeadRenewalInterest} from './digital-manager-notices';
import { prisma } from "@/lib/db";
import {
  hashDigitalButlerSensitiveValue,
  encryptDigitalButlerValue,
  decryptDigitalButlerValue,
} from "@/lib/digital-butler-crypto";
import { requireDigitalButlerConversationActivation } from "@/lib/digital-butler-entitlement";
import {
  classifyDigitalButlerGlobalCommand,
  type DigitalButlerGlobalCommand,
} from "@/lib/digital-butler-global-command";
import { normalizePhone } from "@/lib/normalize";
import { ZHUBEI_EXPERIENCE_BOOKING_URL } from "@/lib/booking-links";
import { assertDigitalButlerSubmittedAnswersSafe } from "@/lib/digital-butler-sensitive-json";
import type {
  DigitalButlerInboundTextMessage,
  DigitalButlerOutboundMessageIntent,
} from "@/server/services/digital-butler-channel";
import { notifyStoreManagerOnLine } from "@/server/services/store-manager-line-notifications";

const ACTIVE_STATUSES = ["IN_PROGRESS", "WAITING_INPUT"] as const;
const CONVERSATION_TTL_MS = 24 * 60 * 60 * 1000;
/**
 * While the store AI serves, a free-text flow question (name, inquiry) still takes the customer's next message as
 * its answer only when the question was just asked; an older pending question no longer swallows a new topic.
 */
export const DIGITAL_BUTLER_FREE_TEXT_ANSWER_WINDOW_MS = 10 * 60 * 1000;
const CHAT_BOOKING_COMPLETION_TEXT = [
  "已收到您的資料，店家將儘快與您聯絡。",
  "",
  "您也可以直接點選下方連結，自行選擇方便的體驗時間：",
  ZHUBEI_EXPERIENCE_BOOKING_URL,
  "",
  "期待為您服務 😊",
].join("\n");
const DIRECT_TRIAL_BOOKING_TEXT = [
  "想體驗蒸足嗎？",
  "請點選下方連結，直接選擇方便的體驗時間：",
].join("\n");

const LINE_DIRECT_BOOKING_TRIGGERS = new Set([
  "我想預約體驗",
  "預約體驗",
  "立即預約體驗",
]);

function directBookingResult(): DigitalButlerRuntimeResult {
  return {
    handled: true,
    messages: [{
      type: "text",
      text: DIRECT_TRIAL_BOOKING_TEXT,
      urlButton: { label: "立即預約體驗", url: ZHUBEI_EXPERIENCE_BOOKING_URL },
    }],
    outcome: "DIRECT_BOOKING",
  };
}

function prismaBytes(value: Uint8Array): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(value);
}

type RuntimeStep = {
  id: string;
  stepKey: string;
  position: number;
  type: DigitalButlerStepType;
  config: Prisma.JsonValue;
  required: boolean;
};

type RuntimeConversation = {
  id: string;
  storeId: string;
  provider: DigitalButlerInboundTextMessage["provider"];
  flowId: string;
  flowVersionId: string;
  currentStepKey: string | null;
  expiresAt: Date;
  /** Last time the flow advanced (Prisma @updatedAt); used to tell a fresh answer from a stale question. */
  updatedAt?: Date;
  flowVersion: { steps: RuntimeStep[] };
  answers: Array<{
    step: { stepKey: string };
    value: Prisma.JsonValue | null;
    phoneCiphertext?: Uint8Array | null;
    phoneIv?: Uint8Array | null;
    phoneAuthTag?: Uint8Array | null;
    phoneHash?: string | null;
  }>;
};

export type DigitalButlerRuntimeResult = {
  handled: boolean;
  messages: DigitalButlerOutboundMessageIntent[];
  outcome: string;
  fixedReplyFlow?: { id: string; versionId: string };
  /**
   * DEFERRED_TO_AI only: the flow question the customer has not answered (prompt and choices), so the store AI
   * understands the context of a free-form message instead of the flow rejecting it.
   */
  pendingQuestion?: string;
  /** DEFERRED_TO_AI only: what the flow would have replied, sent if the AI ends up not answering. */
  fallbackMessages?: DigitalButlerOutboundMessageIntent[];
  replyGuard?: {
    conversationId: string;
    requiresActiveConversation: true;
  };
};

type RuntimeRepository = {
  claimEvent(input: {
    storeId: string;
    provider: DigitalButlerInboundTextMessage["provider"];
    eventKey: string;
    webhookEventId?: string;
    fallbackEventHash?: string;
  }): Promise<boolean>;
  setEventOutcome(storeId: string, eventKey: string, outcome: string, conversationId?: string): Promise<void>;
  findActiveConversation(
    storeId: string,
    provider: DigitalButlerInboundTextMessage["provider"],
    channelAccountId: string,
    senderIdHash: string,
  ): Promise<RuntimeConversation | null>;
  expireConversation(storeId: string, conversationId: string): Promise<void>;
  cancelConversation(storeId: string, conversationId: string): Promise<boolean>;
  hasPreviousValidationFailure(storeId: string, conversationId: string): Promise<boolean>;
  /** keywordOnly: only a flow's own trigger keywords, never a top-level menu choice (used while another flow is active). */
  findTriggeredFlow(storeId: string, text: string, options?: { keywordOnly?: boolean }): Promise<{
    id: string;
    currentPublishedVersionId: string;
    publishedVersion: { definition: Prisma.JsonValue; steps: RuntimeStep[] };
    startStepKey: string | null;
    initialAnswer?: { step: RuntimeStep; value: Prisma.InputJsonValue };
  } | null>;
  createConversation(input: {
    storeId: string;
    flowId: string;
    flowVersionId: string;
    provider: DigitalButlerInboundTextMessage["provider"];
    channelAccountId: string;
    senderIdHash: string;
    senderIdCiphertext: Uint8Array<ArrayBuffer>;
    senderIdIv: Uint8Array<ArrayBuffer>;
    senderIdAuthTag: Uint8Array<ArrayBuffer>;
    senderIdKeyVersion: string;
    currentStepKey: string | null;
    expiresAt: Date;
  }): Promise<RuntimeConversation>;
  saveAnswer(input: {
    storeId: string;
    conversationId: string;
    step: RuntimeStep;
    value?: Prisma.InputJsonValue;
    phone?: string;
  }): Promise<boolean>;
  advanceConversation(input: {
    storeId: string;
    conversationId: string;
    currentStepKey: string | null;
    status: "IN_PROGRESS" | "WAITING_INPUT" | "COMPLETED";
  }): Promise<boolean>;
  createLead(input: {
    storeId: string;
    flowId: string;
    conversationId: string;
    completionActionKey: string;
    submittedAnswers: Prisma.InputJsonObject;
  }): Promise<{ leadId: string; created: boolean } | null>;
  deliverReplyIfActive(
    storeId: string,
    conversationId: string,
    deliver: (tx?: Prisma.TransactionClient) => Promise<void>,
  ): Promise<boolean>;
};

function objectConfig(value: Prisma.JsonValue): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function textFromConfig(step: RuntimeStep): string {
  const config = objectConfig(step.config);
  for (const key of ["text", "prompt", "message"]) {
    if (typeof config[key] === "string" && config[key].trim()) return config[key].trim();
  }
  return "";
}

export function digitalButlerTriggerKeywords(definition: Prisma.JsonValue): string[] {
  const config = objectConfig(definition);
  const trigger = objectConfig((config.trigger ?? {}) as Prisma.JsonValue);
  const candidates = trigger.keywords ?? config.triggerKeywords ?? config.keywords;
  return Array.isArray(candidates)
    ? candidates.filter((value): value is string => typeof value === "string").map((value) => value.trim())
    : typeof candidates === "string" ? [candidates.trim()] : [];
}

const TRIAL_EXPERIENCE_TRIGGER = "我想了解蒸足";
const TRIAL_EXPERIENCE_TRIGGER_ALIASES = new Set([
  "我想體驗蒸足",
  "我想預約蒸足",
  "我想預約體驗蒸足",
]);

function normalizeTriggerText(text: string): string {
  return text
    .normalize("NFKC")
    .trim()
    .replace(/[！!。．,.，？?～~]+$/g, "")
    .replace(/\s+/g, "");
}

export function matchesDigitalButlerTriggerKeyword(keywords: string[], text: string): boolean {
  const normalizedText = normalizeTriggerText(text);
  const normalizedKeywords = keywords.map(normalizeTriggerText);
  if (normalizedKeywords.includes(normalizedText)) return true;

  return normalizedKeywords.includes(TRIAL_EXPERIENCE_TRIGGER)
    && TRIAL_EXPERIENCE_TRIGGER_ALIASES.has(normalizedText);
}

function singleChoiceInputText(step: RuntimeStep, text: string): string {
  if (!TRIAL_EXPERIENCE_TRIGGER_ALIASES.has(normalizeTriggerText(text))) return text;
  const options = objectConfig(step.config).options;
  if (!Array.isArray(options)) return text;
  const bookingOption = options.find((option) => {
    const parsed = objectConfig(option as Prisma.JsonValue);
    return parsed.value === "BOOKING" || parsed.label === "我想預約體驗";
  });
  const parsed = bookingOption ? objectConfig(bookingOption as Prisma.JsonValue) : null;
  return typeof parsed?.value === "string"
    ? parsed.value
    : typeof parsed?.label === "string"
      ? parsed.label
      : text;
}

function eventIdentity(input: DigitalButlerInboundTextMessage): {
  eventKey: string;
  fallbackEventHash?: string;
} | null {
  const providerKey = input.provider.toLowerCase();
  if (input.webhookEventId) return { eventKey: `${providerKey}:${input.webhookEventId}` };
  if (!input.occurredAt || !input.messageId) return null;
  const fallbackEventHash = hashDigitalButlerSensitiveValue([
    input.provider,
    input.storeId,
    input.channelAccountId,
    input.senderId,
    input.occurredAt.getTime(),
    input.messageId,
    "message.text",
  ].join(":"));
  return { eventKey: `${providerKey}:fallback:${fallbackEventHash}`, fallbackEventHash };
}

/** The pending question in plain words for the store AI; zero-width placeholders are dropped. */
function pendingQuestionText(step: RuntimeStep): string {
  const prompt = textFromConfig(step).replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
  const options = objectConfig(step.config).options;
  const labels = Array.isArray(options)
    ? options.flatMap((option) => {
        const label = objectConfig(option as Prisma.JsonValue).label;
        return typeof label === "string" && label.trim() ? [label.trim().slice(0, 40)] : [];
      }).slice(0, 13)
    : [];
  return [prompt.slice(0, 300), labels.length ? `可選：${labels.join("、")}` : ""].filter(Boolean).join("\n");
}

function questionMessage(
  step: RuntimeStep,
  error?: string,
): DigitalButlerOutboundMessageIntent {
  const config = objectConfig(step.config);
  const prompt = error ?? textFromConfig(step) ?? "請輸入回答";
  const options = Array.isArray(config.options)
    ? config.options.filter((option): option is Record<string, unknown> =>
        Boolean(option) && typeof option === "object" && !Array.isArray(option))
    : [];
  return {
    type: "text",
    text: prompt,
    ...(step.type === "SINGLE_CHOICE" && options.length
      ? {
          choices: options.slice(0, 13).flatMap((option) => {
              const label = typeof option.label === "string" ? option.label : null;
              const value = typeof option.value === "string" ? option.value : label;
              return label && value
                ? [{ label, value }]
                : [];
            }),
        }
      : {}),
  };
}

function contactConfirmationMessage(
  step: RuntimeStep,
  answers: RuntimeConversation["answers"],
): DigitalButlerOutboundMessageIntent {
  const config = objectConfig(step.config);
  const fallback = questionMessage(step);
  if (config.contactConfirmation !== true) return fallback;
  if (fallback.type !== "text") return fallback;
  const nameStepKey = typeof config.nameStepKey === "string" ? config.nameStepKey : "name";
  const phoneStepKey = typeof config.phoneStepKey === "string" ? config.phoneStepKey : "phone";
  const requestStepKey = typeof config.requestStepKey === "string" ? config.requestStepKey : "requestType";
  const name = answers.find((answer) => answer.step.stepKey === nameStepKey)?.value;
  const phoneAnswer = answers.find((answer) => answer.step.stepKey === phoneStepKey);
  const request = answers.find((answer) => answer.step.stepKey === requestStepKey)?.value;
  const phone = phoneAnswer?.phoneCiphertext && phoneAnswer.phoneIv && phoneAnswer.phoneAuthTag
    ? decryptDigitalButlerValue({
        ciphertext: Buffer.from(phoneAnswer.phoneCiphertext),
        iv: Buffer.from(phoneAnswer.phoneIv),
        authTag: Buffer.from(phoneAnswer.phoneAuthTag),
        keyVersion: "v1",
      })
    : null;
  const requestValue = request && typeof request === "object" && !Array.isArray(request)
    ? objectConfig(request).label ?? objectConfig(request).value
    : request;
  if (typeof name !== "string" || !phone || typeof requestValue !== "string") return fallback;
  return {
    ...fallback,
    singleMessageChoices: true,
    text: [
      "請確認您的資料：",
      `姓名：${name}`,
      `手機：${phone}`,
      `需求：${requestValue}`,
      "資料正確後請選擇確認送出。",
    ].join("\n"),
  };
}

type InformationIntent = "PRICE" | "LOCATION";

const INFORMATION_INTENTS: ReadonlyArray<{
  intent: InformationIntent;
  matches: (text: string) => boolean;
  stepKeyPattern: RegExp;
}> = [
  {
    intent: "PRICE",
    matches: (text) => /(?:多少錢|費用|價格|價錢)/.test(text),
    stepKeyPattern: /(?:price|fee|cost|費用|價格|價錢)/i,
  },
  {
    intent: "LOCATION",
    matches: (text) => /(?:地址|在哪裡|營業時間)/.test(text),
    stepKeyPattern: /(?:address|location|hours|地址|地點|營業時間)/i,
  },
];

/**
 * Answers a configured informational TEXT step without changing the active
 * conversation. Step keys are deliberately used only as stable flow metadata:
 * the customer-facing reply continues to come from the published step config.
 */
function informationReply(
  steps: RuntimeStep[],
  input: string,
): DigitalButlerOutboundMessageIntent | null {
  const intent = INFORMATION_INTENTS.find((candidate) => candidate.matches(input));
  if (!intent) return null;

  const step = steps.find((candidate) =>
    candidate.type === "TEXT" && intent.stepKeyPattern.test(candidate.stepKey));
  const text = step ? textFromConfig(step) : "";
  return text ? { type: "text", text } : null;
}

function validateAnswer(step: RuntimeStep, text: string): { value?: Prisma.InputJsonValue; phone?: string; error?: string } {
  if (step.type === "TAIWAN_MOBILE") {
    const phone = normalizePhone(text);
    return /^09\d{8}$/.test(phone)
      ? { phone }
      : { error: "手機格式不正確，請輸入 09 開頭的 10 碼手機號碼。" };
  }
  if (step.type === "SINGLE_CHOICE") {
    const options = objectConfig(step.config).options;
    const choiceText = singleChoiceInputText(step, text);
    const matched = Array.isArray(options)
      ? options.find((option) => {
          const value = objectConfig(option as Prisma.JsonValue);
          return value.value === choiceText || value.label === choiceText;
        })
      : undefined;
    if (!matched) return { error: "請點選下方提供的選項。" };
    const option = objectConfig(matched as Prisma.JsonValue);
    return { value: { value: String(option.value ?? option.label), label: String(option.label ?? option.value) } };
  }
  const trimmed = text.trim();
  if (step.required && !trimmed) return { error: "此題為必填，請輸入回答。" };
  const config = objectConfig(step.config);
  const isName = config.field === "name" || /(?:^|[-_])name(?:$|[-_])|姓名/i.test(step.stepKey);
  if (isName && !/[\p{L}\p{N}]/u.test(trimmed)) {
    return { error: "請輸入方便稱呼的姓名，不能只使用符號。" };
  }
  const maxLength = Number(config.maxLength ?? 500);
  if (text.length > maxLength) return { error: `回答請勿超過 ${maxLength} 個字。` };
  try {
    assertDigitalButlerSubmittedAnswersSafe(text);
  } catch {
    return { error: "為保護個資，這一題請勿輸入手機、Email 或 LINE ID。" };
  }
  return { value: trimmed };
}

function completeContactError(step: RuntimeStep, answers: RuntimeConversation["answers"]): string | null {
  const config = objectConfig(step.config);
  if (config.requireCompleteContact !== true) return null;
  const nameStepKey = typeof config.nameStepKey === "string" ? config.nameStepKey : "name";
  const phoneStepKey = typeof config.phoneStepKey === "string" ? config.phoneStepKey : "phone";
  const name = answers.find((answer) => answer.step.stepKey === nameStepKey)?.value;
  const phone = answers.find((answer) => answer.step.stepKey === phoneStepKey);
  if (typeof name !== "string" || !/[\p{L}\p{N}]/u.test(name) || !phone?.phoneHash) {
    return "請先完成姓名與手機填寫並確認資料後，再建立名單。";
  }
  return null;
}

function isBookingRequest(value: Prisma.InputJsonValue | undefined): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value === "BOOKING";
  return objectConfig(value as Prisma.JsonValue).value === "BOOKING";
}

function configuredNextStepKey(step: RuntimeStep, answer?: Prisma.InputJsonValue): string | null {
  const config = objectConfig(step.config);
  if (step.type === "SINGLE_CHOICE" && answer && typeof answer === "object" && !Array.isArray(answer)) {
    const selectedValue = objectConfig(answer as Prisma.JsonValue).value;
    const options = Array.isArray(config.options) ? config.options : [];
    const selected = options.find((option) => {
      const parsed = objectConfig(option as Prisma.JsonValue);
      return parsed.value === selectedValue || (parsed.value === undefined && parsed.label === selectedValue);
    });
    const optionTarget = selected ? objectConfig(selected as Prisma.JsonValue).nextStepKey : null;
    if (typeof optionTarget === "string" && optionTarget.trim()) return optionTarget.trim();
  }
  return typeof config.nextStepKey === "string" && config.nextStepKey.trim()
    ? config.nextStepKey.trim()
    : null;
}

function nextStepIndex(steps: RuntimeStep[], currentIndex: number, answer?: Prisma.InputJsonValue): number {
  const target = configuredNextStepKey(steps[currentIndex], answer);
  return target ? steps.findIndex((step) => step.stepKey === target) : currentIndex + 1;
}

export function topLevelChoiceEntryStepKey(steps: RuntimeStep[], text: string): string | null {
  const menuStep = steps.find((step) => step.type === "SINGLE_CHOICE");
  if (!menuStep) return null;
  const options = objectConfig(menuStep.config).options;
  const selected = Array.isArray(options)
    ? options.find((option) => {
        const parsed = objectConfig(option as Prisma.JsonValue);
        return parsed.label === text || parsed.value === text;
      })
    : null;
  const startStepKey = selected
    ? objectConfig(selected as Prisma.JsonValue).nextStepKey
    : null;
  return typeof startStepKey === "string" && startStepKey.trim()
    ? startStepKey.trim()
    : null;
}

function topLevelChoiceEntry(steps: RuntimeStep[], text: string): { step: RuntimeStep; value: Prisma.InputJsonValue; startStepKey: string } | null {
  const step = steps.find((candidate) => candidate.type === "SINGLE_CHOICE");
  if (!step) return null;
  const options = objectConfig(step.config).options;
  const selected = Array.isArray(options)
    ? options.find((option) => {
        const parsed = objectConfig(option as Prisma.JsonValue);
        return parsed.label === text || parsed.value === text;
      })
    : null;
  const startStepKey = selected ? objectConfig(selected as Prisma.JsonValue).nextStepKey : null;
  if (typeof startStepKey !== "string" || !startStepKey.trim()) return null;
  return { step, value: objectConfig(selected as Prisma.JsonValue) as Prisma.InputJsonObject, startStepKey: startStepKey.trim() };
}

class PrismaDigitalButlerRuntimeRepository implements RuntimeRepository {
  async claimEvent(input: {
    storeId: string;
    provider: DigitalButlerInboundTextMessage["provider"];
    eventKey: string;
    webhookEventId?: string;
    fallbackEventHash?: string;
  }) {
    try {
      await prisma.digitalButlerExecutionLog.create({
        data: { ...input, eventType: "message.text", outcome: "CLAIMED" },
      });
      return true;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return false;
      throw error;
    }
  }

  async setEventOutcome(storeId: string, eventKey: string, outcome: string, conversationId?: string) {
    await prisma.digitalButlerExecutionLog.update({
      where: { storeId_eventKey: { storeId, eventKey } },
      data: { outcome, conversationId },
    });
  }

  async findActiveConversation(
    storeId: string,
    provider: DigitalButlerInboundTextMessage["provider"],
    channelAccountId: string,
    senderIdHash: string,
  ) {
    return prisma.digitalButlerConversation.findFirst({
      where: { storeId, provider, channelAccountId, senderIdHash, status: { in: [...ACTIVE_STATUSES] } },
      include: {
        flowVersion: { include: { steps: { orderBy: { position: "asc" } } } },
        answers: {
          select: {
            value: true, phoneCiphertext: true, phoneIv: true,
            phoneAuthTag: true, phoneHash: true,
            step: { select: { stepKey: true } },
          },
        },
      },
    }) as Promise<RuntimeConversation | null>;
  }

  async expireConversation(storeId: string, conversationId: string) {
    await prisma.digitalButlerConversation.updateMany({
      where: { id: conversationId, storeId, status: { in: [...ACTIVE_STATUSES] } },
      data: { status: "EXPIRED" },
    });
  }

  async cancelConversation(storeId: string, conversationId: string) {
    const cancelled = await prisma.digitalButlerConversation.updateMany({
      where: { id: conversationId, storeId, status: { in: [...ACTIVE_STATUSES] } },
      data: { status: "CANCELLED", currentStepKey: null, cancelledAt: new Date() },
    });
    return cancelled.count === 1;
  }

  async hasPreviousValidationFailure(storeId: string, conversationId: string) {
    const latest = await prisma.digitalButlerExecutionLog.findFirst({
      where: { storeId, conversationId },
      orderBy: { createdAt: "desc" },
      select: { outcome: true },
    });
    return latest?.outcome === "VALIDATION_FAILED";
  }

  async findTriggeredFlow(storeId: string, text: string, options: { keywordOnly?: boolean } = {}) {
    const flows = await prisma.storeDigitalButlerFlow.findMany({
      where: { storeId, status: "PUBLISHED", enabled: true, currentPublishedVersionId: { not: null } },
      include: { publishedVersion: { include: { steps: { orderBy: { position: "asc" } } } } },
    });
    for (const flow of flows) {
      if (!flow.publishedVersion) continue;
      if (matchesDigitalButlerTriggerKeyword(digitalButlerTriggerKeywords(flow.publishedVersion.definition), text)) {
        return { ...flow, startStepKey: null } as Awaited<ReturnType<RuntimeRepository["findTriggeredFlow"]>>;
      }
      if (options.keywordOnly) continue;

      // A top-level menu choice is also a safe entry point after a completed,
      // cancelled, or handed-off conversation. Only the first choice step is
      // considered so answers from deeper in a flow cannot unexpectedly start
      // a new conversation.
      const entry = topLevelChoiceEntry(flow.publishedVersion.steps, text);
      if (entry) {
        return {
          ...flow,
          startStepKey: entry.startStepKey,
          initialAnswer: { step: entry.step, value: entry.value },
        } as Awaited<ReturnType<RuntimeRepository["findTriggeredFlow"]>>;
      }
    }
    return null;
  }

  async createConversation(input: {
    storeId: string; flowId: string; flowVersionId: string;
    provider: DigitalButlerInboundTextMessage["provider"]; channelAccountId: string;
    senderIdHash: string; senderIdCiphertext: Uint8Array<ArrayBuffer>;
    senderIdIv: Uint8Array<ArrayBuffer>; senderIdAuthTag: Uint8Array<ArrayBuffer>;
    senderIdKeyVersion: string;
    currentStepKey: string | null; expiresAt: Date;
  }) {
    return prisma.digitalButlerConversation.create({
      data: {
        storeId: input.storeId,
        flowId: input.flowId,
        flowVersionId: input.flowVersionId,
        provider: input.provider,
        channelAccountId: input.channelAccountId,
        senderIdHash: input.senderIdHash,
        senderIdCiphertext: input.senderIdCiphertext,
        senderIdIv: input.senderIdIv,
        senderIdAuthTag: input.senderIdAuthTag,
        senderIdKeyVersion: input.senderIdKeyVersion,
        currentStepKey: input.currentStepKey,
        expiresAt: input.expiresAt,
        status: "IN_PROGRESS",
      },
      include: {
        flowVersion: { include: { steps: { orderBy: { position: "asc" } } } },
        answers: {
          select: {
            value: true, phoneCiphertext: true, phoneIv: true,
            phoneAuthTag: true, phoneHash: true,
            step: { select: { stepKey: true } },
          },
        },
      },
    }) as Promise<RuntimeConversation>;
  }

  async saveAnswer(input: {
    storeId: string; conversationId: string; step: RuntimeStep;
    value?: Prisma.InputJsonValue; phone?: string;
  }) {
    const encrypted = input.phone ? encryptDigitalButlerValue(input.phone) : null;
    return this.withActiveConversation(input.storeId, input.conversationId, async (tx) => {
      await tx.digitalButlerAnswer.upsert({
        where: { conversationId_stepId: { conversationId: input.conversationId, stepId: input.step.id } },
        create: {
          storeId: input.storeId, conversationId: input.conversationId, stepId: input.step.id,
          value: input.value,
          phoneCiphertext: encrypted ? prismaBytes(encrypted.ciphertext) : undefined,
          phoneIv: encrypted ? prismaBytes(encrypted.iv) : undefined,
          phoneAuthTag: encrypted ? prismaBytes(encrypted.authTag) : undefined,
          phoneHash: input.phone ? hashDigitalButlerSensitiveValue(input.phone) : undefined,
        },
        update: {
          value: input.value,
          phoneCiphertext: encrypted ? prismaBytes(encrypted.ciphertext) : undefined,
          phoneIv: encrypted ? prismaBytes(encrypted.iv) : undefined,
          phoneAuthTag: encrypted ? prismaBytes(encrypted.authTag) : undefined,
          phoneHash: input.phone ? hashDigitalButlerSensitiveValue(input.phone) : undefined,
        },
      });
    });
  }

  async advanceConversation(input: {
    storeId: string; conversationId: string; currentStepKey: string | null;
    status: "IN_PROGRESS" | "WAITING_INPUT" | "COMPLETED";
  }) {
    return this.withActiveConversation(input.storeId, input.conversationId, async (tx) => {
      await tx.digitalButlerConversation.update({
        where: { id_storeId: { id: input.conversationId, storeId: input.storeId } },
        data: {
          currentStepKey: input.currentStepKey,
          status: input.status,
          completedAt: input.status === "COMPLETED" ? new Date() : undefined,
        },
      });
    });
  }

  async createLead(input: {
    storeId: string; flowId: string; conversationId: string;
    completionActionKey: string; submittedAnswers: Prisma.InputJsonObject;
  }): Promise<{ leadId: string; created: boolean } | null> {
    assertDigitalButlerSubmittedAnswersSafe(input.submittedAnswers);
    let leadResult: { leadId: string; created: boolean } | null = null;
    const active = await this.withActiveConversation(input.storeId, input.conversationId, async (tx) => {
      const phoneAnswer = await tx.digitalButlerAnswer.findFirst({
        where: { storeId: input.storeId, conversationId: input.conversationId, phoneHash: { not: null } },
        select: { phoneCiphertext: true, phoneIv: true, phoneAuthTag: true, phoneHash: true },
      });
      const conversation = await tx.digitalButlerConversation.findFirst({
        where: { id: input.conversationId, storeId: input.storeId },
        select: { provider: true },
      });
      // A phone number is never enough to merge records across channels. Within
      // one store and provider it is the established encrypted identity key, so
      // a later confirmed contact refreshes the existing lead rather than
      // creating a parallel follow-up list item.
      const existing = phoneAnswer?.phoneHash && conversation
        ? await tx.digitalButlerLead.findFirst({
            where: {
              storeId: input.storeId,
              phoneHash: phoneAnswer.phoneHash,
              conversation: { provider: conversation.provider },
            },
            select: { id: true },
            orderBy: { updatedAt: "desc" },
          })
        : null;
      if (existing) {
        await tx.digitalButlerLead.update({
          where: { id_storeId: { id: existing.id, storeId: input.storeId } },
          data: { updatedAt: new Date() },
        });
        if(isRenewalInterestRequest(input.submittedAnswers.requestType))await recordLeadRenewalInterest(tx,{storeId:input.storeId,leadId:existing.id,conversationId:input.conversationId});
        leadResult = { leadId: existing.id, created: false };
        return;
      }
      const lead = await tx.digitalButlerLead.upsert({
        where: { storeId_conversationId_completionActionKey: {
          storeId: input.storeId, conversationId: input.conversationId,
          completionActionKey: input.completionActionKey,
        } },
        create: {
          storeId: input.storeId,
          flowId: input.flowId,
          conversationId: input.conversationId,
          completionActionKey: input.completionActionKey,
          submittedAnswers: input.submittedAnswers,
          phoneCiphertext: phoneAnswer?.phoneCiphertext,
          phoneIv: phoneAnswer?.phoneIv,
          phoneAuthTag: phoneAnswer?.phoneAuthTag,
          phoneHash: phoneAnswer?.phoneHash,
        },
        update: {},
        select: { id: true },
      });
      leadResult = { leadId: lead.id, created: true };
    });
    return active ? leadResult : null;
  }

  async deliverReplyIfActive(
    storeId: string,
    conversationId: string,
    deliver: (tx?: Prisma.TransactionClient) => Promise<void>,
  ) {
    return this.withActiveConversation(storeId, conversationId, async (tx) => {
      await deliver(tx);
    });
  }

  /**
   * Lock the scoped conversation while performing a state-changing action.
   * If a cancellation/handoff has committed first, the guarded action is a no-op;
   * if it is concurrent, PostgreSQL serializes it behind this row lock.
   */
  private async withActiveConversation(
    storeId: string,
    conversationId: string,
    action: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      const active = await tx.digitalButlerConversation.updateMany({
        where: { id: conversationId, storeId, status: { in: [...ACTIVE_STATUSES] } },
        data: { updatedAt: new Date() },
      });
      if (active.count !== 1) return false;
      await action(tx);
      return true;
    });
  }
}

export class DigitalButlerRuntime {
  constructor(
    private readonly repository: RuntimeRepository = new PrismaDigitalButlerRuntimeRepository(),
    private readonly requireActivation: (storeId: string) => Promise<void> = requireDigitalButlerConversationActivation,
  ) {}

  /** Starts a published flow for this sender (its keyword or a top-level menu choice matched). */
  private async startFlow(
    input: DigitalButlerInboundTextMessage,
    flow: NonNullable<Awaited<ReturnType<RuntimeRepository["findTriggeredFlow"]>>>,
    senderIdHash: string,
  ): Promise<{ result: DigitalButlerRuntimeResult; conversationId?: string }> {
    // A menu value (for example BOOKING) is meaningful only after it has
    // matched this store's published menu. Never collect contact details
    // before opening the LINE booking form.
    if (input.provider === "LINE" && isBookingRequest(flow.initialAnswer?.value)) {
      return { result: directBookingResult() };
    }
    const first = flow.publishedVersion.steps[0] ?? null;
    if (objectConfig(first?.config ?? {}).replyItems !== undefined) {
      if (input.provider !== "LINE" || !input.beforeFixedReply || !await input.beforeFixedReply()) {
        return { result: { handled: false, messages: [], outcome: "FIXED_REPLY_NOT_OWNED" } };
      }
    }
    const startStepIndex = flow.startStepKey
      ? flow.publishedVersion.steps.findIndex((step) => step.stepKey === flow.startStepKey)
      : 0;
    if (startStepIndex < 0) {
      return { result: { handled: true, messages: [], outcome: "INVALID_STATE" } };
    }
    const encryptedSenderId = encryptDigitalButlerValue(input.senderId);
    const conversation = await this.repository.createConversation({
      storeId: input.storeId,
      flowId: flow.id,
      flowVersionId: flow.currentPublishedVersionId,
      provider: input.provider,
      channelAccountId: input.channelAccountId,
      senderIdHash,
      senderIdCiphertext: prismaBytes(encryptedSenderId.ciphertext),
      senderIdIv: prismaBytes(encryptedSenderId.iv),
      senderIdAuthTag: prismaBytes(encryptedSenderId.authTag),
      senderIdKeyVersion: encryptedSenderId.keyVersion,
      currentStepKey: flow.startStepKey ?? first?.stepKey ?? null,
      expiresAt: new Date(Date.now() + CONVERSATION_TTL_MS),
    });
    if (flow.initialAnswer) {
      const saved = await this.repository.saveAnswer({
        storeId: input.storeId,
        conversationId: conversation.id,
        step: flow.initialAnswer.step,
        value: flow.initialAnswer.value,
      });
      if (!saved) {
        await this.repository.cancelConversation(input.storeId, conversation.id);
        return { result: { handled: true, messages: [], outcome: "INACTIVE_CONVERSATION" }, conversationId: conversation.id };
      }
      conversation.answers.push({ step: { stepKey: flow.initialAnswer.step.stepKey }, value: flow.initialAnswer.value as Prisma.JsonValue });
    }
    const result = await this.runAutomaticSteps(conversation, startStepIndex);
    if (objectConfig(first?.config ?? {}).replyItems !== undefined) result.fixedReplyFlow = { id: flow.id, versionId: flow.currentPublishedVersionId };
    return { result, conversationId: conversation.id };
  }

  async handleText(input: DigitalButlerInboundTextMessage): Promise<DigitalButlerRuntimeResult> {
    const identity = eventIdentity(input);
    if (!identity) return { handled: false, messages: [], outcome: "IDENTITY_INCOMPLETE" };
    const claimed = await this.repository.claimEvent({
      storeId: input.storeId,
      provider: input.provider,
      eventKey: identity.eventKey,
      webhookEventId: input.webhookEventId,
      fallbackEventHash: identity.fallbackEventHash,
    });
    if (!claimed) return { handled: true, messages: [], outcome: "DUPLICATE" };

    const finish = async (result: DigitalButlerRuntimeResult, conversationId?: string) => {
      await this.repository.setEventOutcome(input.storeId, identity.eventKey, result.outcome, conversationId);
      if (
        conversationId &&
        result.messages.length > 0 &&
        (result.outcome === "WAITING_INPUT"
          || result.outcome === "VALIDATION_FAILED"
          || result.outcome === "INFORMATION_ANSWERED")
      ) {
        return {
          ...result,
          replyGuard: { conversationId, requiresActiveConversation: true as const },
        };
      }
      return result;
    };

    try {
      await this.requireActivation(input.storeId);
    } catch {
      return finish({ handled: false, messages: [], outcome: "INACTIVE" });
    }

    const senderIdHash = hashDigitalButlerSensitiveValue(input.senderId);
    let conversation = await this.repository.findActiveConversation(
      input.storeId, input.provider, input.channelAccountId, senderIdHash,
    );
    if (conversation && conversation.expiresAt.getTime() <= Date.now()) {
      await this.repository.expireConversation(input.storeId, conversation.id);
      conversation = null;
    }

    if (
      (input.provider === "LINE" || input.provider === "MESSENGER")
      && (TRIAL_EXPERIENCE_TRIGGER_ALIASES.has(normalizeTriggerText(input.text))
        || (input.provider === "LINE" && LINE_DIRECT_BOOKING_TRIGGERS.has(normalizeTriggerText(input.text))))
    ) {
      if (conversation && !(await this.repository.cancelConversation(input.storeId, conversation.id))) {
        return finish({ handled: true, messages: [], outcome: "INACTIVE_CONVERSATION" }, conversation.id);
      }
      return finish(directBookingResult(), conversation?.id);
    }

    if (!conversation) {
      const flow = await this.repository.findTriggeredFlow(input.storeId, input.text);
      if (!flow?.publishedVersion) return finish({ handled: false, messages: [], outcome: "NO_MATCH" });
      const started = await this.startFlow(input, flow, senderIdHash);
      return finish(started.result, started.conversationId);
    }

    // Global commands intentionally run before current-field validation. This
    // prevents commands such as「停」from being rejected as an invalid phone.
    const globalCommand = classifyDigitalButlerGlobalCommand(input.text);
    if (globalCommand) {
      return finish(await this.handleGlobalCommand(conversation, globalCommand), conversation.id);
    }

    const steps = conversation.flowVersion.steps;
    const index = steps.findIndex((step) => step.stepKey === conversation?.currentStepKey);
    const step = steps[index];

    // Another published flow's own trigger keyword (the store's saved keyword, exact) moves the customer to that
    // flow, as LINE's keyword auto-reply would, instead of being taken as an answer here or handed to the AI.
    // A listed choice of this question stays this flow's answer. Only this guidance conversation is closed: answers
    // and records it already saved (leads, support cases) and any booking stay exactly as they are.
    if (!(step?.type === "SINGLE_CHOICE" && !validateAnswer(step, input.text).error)) {
      const other = await this.repository.findTriggeredFlow(input.storeId, input.text, { keywordOnly: true });
      if (other?.publishedVersion && other.id !== conversation.flowId) {
        if (!(await this.repository.cancelConversation(conversation.storeId, conversation.id))) {
          return finish({ handled: true, messages: [], outcome: "INACTIVE_CONVERSATION" }, conversation.id);
        }
        const started = await this.startFlow(input, other, senderIdHash);
        return finish(started.result, started.conversationId);
      }
    }
    if (!step || !["FREE_TEXT", "SINGLE_CHOICE", "TAIWAN_MOBILE"].includes(step.type)) {
      const cancelled = await this.repository.cancelConversation(conversation.storeId, conversation.id);
      return finish({
        handled: true,
        messages: cancelled
          ? [{ type: "text", text: "流程已更新，請重新輸入「我想了解蒸足」開始。" }]
          : [],
        outcome: cancelled ? "RESTART_REQUIRED" : "INACTIVE_CONVERSATION",
      }, conversation.id);
    }

    // While the store AI serves this customer, the flow keeps only what its buttons send: a listed choice, a valid
    // phone, or (just asked) a free-text answer. Anything else is the customer's own words: the AI answers it with
    // the pending question as context, instead of the flow rejecting it (and, on a second miss, opening a human
    // support case that would pause the AI). Lazily checked, so stores without AI keep the original behaviour.
    let aiServing: boolean | undefined;
    const servedByAi = async () => {
      if (aiServing === undefined) aiServing = input.deferToAi ? await input.deferToAi().catch(() => false) : false;
      return aiServing;
    };
    const validationError = validateAnswer(step, input.text).error;
    const deferred = (closed: boolean): DigitalButlerRuntimeResult => {
      const information = informationReply(steps, input.text);
      return {
        handled: false, messages: [], outcome: "DEFERRED_TO_AI", pendingQuestion: pendingQuestionText(step),
        // A still-open question is asked again (as before); a closed one has nothing left to ask.
        fallbackMessages: closed ? [] : information ? [information, questionMessage(step)] : [questionMessage(step, validationError)],
      };
    };
    const notAnAnswer = Boolean(validationError);
    const staleFreeText = step.type === "FREE_TEXT" && Boolean(conversation.updatedAt)
      && Date.now() - conversation.updatedAt!.getTime() > DIGITAL_BUTLER_FREE_TEXT_ANSWER_WINDOW_MS;
    // A listed choice (even one such as「地址與營業時間」) stays with the flow; only free-text steps let the AI take
    // an information question, since any words would otherwise be saved as the answer.
    const freeTextQuestion = step.type === "FREE_TEXT" && Boolean(informationReply(steps, input.text));
    if ((notAnAnswer || staleFreeText || freeTextQuestion) && await servedByAi()) {
      // A stale free-text question would otherwise take a later message as a name or inquiry: close it.
      if (staleFreeText) await this.repository.cancelConversation(conversation.storeId, conversation.id);
      return finish(deferred(Boolean(staleFreeText)), conversation.id);
    }

    // Information questions intentionally run after terminal global commands
    // but before field validation. They use published flow content and leave
    // the current step untouched, so an interrupted phone/name answer can
    // continue normally afterwards.
    const information = informationReply(steps, input.text);
    if (information) {
      return finish({
        handled: true,
        messages: [information, questionMessage(step)],
        outcome: "INFORMATION_ANSWERED",
      }, conversation.id);
    }

    const answer = validateAnswer(step, input.text);
    if (answer.error) {
      if (
        step.type === "SINGLE_CHOICE"
        && await this.repository.hasPreviousValidationFailure(input.storeId, conversation.id)
      ) {
        return finish(await this.handleGlobalCommand(conversation, "HANDOFF"), conversation.id);
      }
      return finish({ handled: true, messages: [questionMessage(step, answer.error)], outcome: "VALIDATION_FAILED" }, conversation.id);
    }
    if (input.provider === "LINE" && step.type === "SINGLE_CHOICE" && isBookingRequest(answer.value)) {
      const cancelled = await this.repository.cancelConversation(input.storeId, conversation.id);
      return finish(cancelled ? directBookingResult() : {
        handled: true, messages: [], outcome: "INACTIVE_CONVERSATION",
      }, conversation.id);
    }
    const saved = await this.repository.saveAnswer({
      storeId: input.storeId, conversationId: conversation.id, step,
      value: answer.value, phone: answer.phone,
    });
    if (!saved) {
      return finish({ handled: true, messages: [], outcome: "INACTIVE_CONVERSATION" }, conversation.id);
    }
    if (answer.value !== undefined) {
      conversation.answers = conversation.answers.filter((item) => item.step.stepKey !== step.stepKey);
      conversation.answers.push({ step: { stepKey: step.stepKey }, value: answer.value as Prisma.JsonValue });
    } else if (answer.phone) {
      conversation.answers = conversation.answers.filter((item) => item.step.stepKey !== step.stepKey);
      // The plaintext phone remains only in encrypted persistence. This marker
      // is enough for the in-memory completion guard to prove it was supplied.
      const encryptedPhone = encryptDigitalButlerValue(answer.phone);
      conversation.answers.push({
        step: { stepKey: step.stepKey },
        value: null,
        phoneHash: "present",
        phoneCiphertext: prismaBytes(encryptedPhone.ciphertext),
        phoneIv: prismaBytes(encryptedPhone.iv),
        phoneAuthTag: prismaBytes(encryptedPhone.authTag),
      });
    }
    return finish(
      await this.runAutomaticSteps(conversation, nextStepIndex(steps, index, answer.value)),
      conversation.id,
    );
  }

  /**
   * Serializes an active-flow LINE reply with cancellation. The callback runs
   * while the scoped conversation row lock is held: a cancellation that wins
   * first makes this a no-op; a reply that wins first is delivered before the
   * cancellation can commit and send its terminal acknowledgement.
   */
  async deliverReplyIfActive(
    storeId: string,
    conversationId: string,
    deliver: (tx?: Prisma.TransactionClient) => Promise<void>,
  ): Promise<boolean> {
    return this.repository.deliverReplyIfActive(storeId, conversationId, deliver);
  }

  private async handleGlobalCommand(
    conversation: RuntimeConversation,
    command: DigitalButlerGlobalCommand,
  ): Promise<DigitalButlerRuntimeResult> {
    if (command === "CANCEL" || command === "MAIN_MENU") {
      const cancelled = await this.repository.cancelConversation(conversation.storeId, conversation.id);
      if (!cancelled) return { handled: true, messages: [], outcome: "INACTIVE_CONVERSATION" };
      return {
        handled: true,
        messages: [{ type: "text", text: command === "MAIN_MENU"
          ? "好的，已回到主選單。請選擇想了解的內容，或隨時再傳訊息給我。"
          : "好的，已停止目前流程。需要時再傳訊息給我就可以了。" }],
        outcome: command === "MAIN_MENU" ? "RETURNED_TO_MAIN_MENU" : "CANCELLED_BY_USER",
      };
    }
    if (command === "HANDOFF") {
      const cancelled = await this.repository.cancelConversation(conversation.storeId, conversation.id);
      if (!cancelled) return { handled: true, messages: [], outcome: "INACTIVE_CONVERSATION" };
      return {
        handled: true,
        messages: [{
          type: "text",
          text: conversation.provider === "LINE"
            ? "好的，已停止自動流程，將由門市夥伴接手協助您。\n\n若您想直接預約體驗，也可以點選下方按鈕選擇時間，不必等候回覆。"
            : "好的，已停止自動流程，將由門市夥伴接手協助您。",
          ...(conversation.provider === "LINE" ? {
            urlButton: { label: "立即預約體驗", url: ZHUBEI_EXPERIENCE_BOOKING_URL },
          } : {}),
        }],
        outcome: "HANDOFF_REQUESTED",
      };
    }

    return { handled: true, messages: [], outcome: "INVALID_GLOBAL_COMMAND" };
  }

  private async runAutomaticSteps(conversation: RuntimeConversation, startIndex: number): Promise<DigitalButlerRuntimeResult> {
    const messages: DigitalButlerOutboundMessageIntent[] = [];
    const steps = conversation.flowVersion.steps;
    let index = startIndex;
    let transitions = 0;
    let chatBookingCompletionPending = false;
    const appendPendingChatBookingCompletion = () => {
      if (!chatBookingCompletionPending) return;
      messages.push({
        type: "text",
        text: conversation.provider === "LINE"
          ? "已收到您的資料，請點選下方按鈕選擇體驗日期與時間，完成預約。\n\n如有問題，也可以在這裡詢問店家。"
          : CHAT_BOOKING_COMPLETION_TEXT,
        urlButton: { label: "立即預約體驗", url: ZHUBEI_EXPERIENCE_BOOKING_URL },
      });
      chatBookingCompletionPending = false;
    };
    while (index >= 0 && index < steps.length && transitions < 100) {
      transitions += 1;
      const step = steps[index];
      if (["FREE_TEXT", "SINGLE_CHOICE", "TAIWAN_MOBILE"].includes(step.type)) {
        const advanced = await this.repository.advanceConversation({
          storeId: conversation.storeId, conversationId: conversation.id,
          currentStepKey: step.stepKey, status: "WAITING_INPUT",
        });
        if (!advanced) return { handled: true, messages: [], outcome: "INACTIVE_CONVERSATION" };
        messages.push(contactConfirmationMessage(step, conversation.answers));
        return { handled: true, messages: messages.slice(0, 5), outcome: "WAITING_INPUT" };
      }
      if (step.type === "TEXT") {
        if (chatBookingCompletionPending) {
          appendPendingChatBookingCompletion();
        } else {
          const config = objectConfig(step.config);
          if (config.replyItems !== undefined) {
            for (const item of parseFixedReplyItems(config.replyItems)) messages.push(item.type === "text" ? { ...item, contentSource: "fixed-reply" }
              : { type: "image", assetId: item.assetId, url: digitalButlerReplyAssetUrl(conversation.storeId, item.assetId), contentSource: "fixed-reply" });
          } else {
            const text = textFromConfig(step);
            if (text) messages.push({ type: "text", text });
          }
        }
      } else if (step.type === "FLEX_OPENING" || step.type === "FLEX_COMPLETION") {
        const config = objectConfig(step.config);
        if (config.contents && typeof config.contents === "object") {
          messages.push({
            type: "card",
            altText: typeof config.altText === "string" ? config.altText : "LINE 自動回覆訊息",
            payload: config.contents as Record<string, unknown>,
          });
        }
      } else if (step.type === "CREATE_LEAD") {
        const contactError = completeContactError(step, conversation.answers);
        if (contactError) {
          return { handled: true, messages: [{ type: "text", text: contactError }], outcome: "VALIDATION_FAILED" };
        }
        const submittedAnswers: Record<string, Prisma.InputJsonValue> = {};
        for (const answer of conversation.answers) {
          if (answer.value !== null) submittedAnswers[answer.step.stepKey] = answer.value;
        }
        const requestTypeFromStepKey = typeof objectConfig(step.config).requestTypeFromStepKey === "string"
          ? String(objectConfig(step.config).requestTypeFromStepKey)
          : null;
        const requestTypeValue = requestTypeFromStepKey ? submittedAnswers[requestTypeFromStepKey] : undefined;
        if (requestTypeValue !== undefined) {
          submittedAnswers.requestType = requestTypeValue;
        }
        assertDigitalButlerSubmittedAnswersSafe(submittedAnswers as Prisma.InputJsonObject);
        const leadCreation = await this.repository.createLead({
          storeId: conversation.storeId, flowId: conversation.flowId,
          conversationId: conversation.id, completionActionKey: step.stepKey,
          submittedAnswers: submittedAnswers as Prisma.InputJsonObject,
        });
        if (!leadCreation) return { handled: true, messages: [], outcome: "INACTIVE_CONVERSATION" };
        chatBookingCompletionPending = (
          conversation.provider === "LINE" || conversation.provider === "MESSENGER"
        ) && isBookingRequest(requestTypeValue);
        if (leadCreation.created) {
          await this.notifyLeadCreated({
            storeId: conversation.storeId,
            leadId: leadCreation.leadId,
            submittedAnswers,
          });
        }
      } else if (step.type === "COMPLETE_FLOW") {
        appendPendingChatBookingCompletion();
        const completed = await this.repository.advanceConversation({
          storeId: conversation.storeId, conversationId: conversation.id,
          currentStepKey: null, status: "COMPLETED",
        });
        if (!completed) return { handled: true, messages: [], outcome: "INACTIVE_CONVERSATION" };
        return { handled: true, messages: messages.slice(0, 5), outcome: "COMPLETED" };
      }
      index = nextStepIndex(steps, index);
    }
    if (transitions >= 100) {
      return { handled: true, messages: messages.slice(0, 5), outcome: "INVALID_STATE" };
    }
    appendPendingChatBookingCompletion();
    const completed = await this.repository.advanceConversation({
      storeId: conversation.storeId, conversationId: conversation.id,
      currentStepKey: null, status: "COMPLETED",
    });
    if (!completed) return { handled: true, messages: [], outcome: "INACTIVE_CONVERSATION" };
    return { handled: true, messages: messages.slice(0, 5), outcome: "COMPLETED" };
  }

  private async notifyLeadCreated(input: {
    storeId: string;
    leadId: string;
    submittedAnswers: Prisma.InputJsonObject;
  }) {
    try {
      const lead = await prisma.digitalButlerLead.findUnique({
        where: {
          id_storeId: { id: input.leadId, storeId: input.storeId },
        },
        select: {
          id: true,
          phoneCiphertext: true,
          phoneIv: true,
          phoneAuthTag: true,
          store: { select: { slug: true, name: true } },
          conversation: { select: { provider: true } },
        },
      });
      if (!lead?.phoneCiphertext || !lead.phoneIv || !lead.phoneAuthTag) return;
      const phone = decryptDigitalButlerValue({
        ciphertext: Buffer.from(lead.phoneCiphertext),
        iv: Buffer.from(lead.phoneIv),
        authTag: Buffer.from(lead.phoneAuthTag),
        keyVersion: "v1",
      });
      const rawName = input.submittedAnswers.name;
      const customerName = typeof rawName === "string" && rawName.trim() ? rawName.trim() : "LINE 自動回覆顧客";
      const requestValue = input.submittedAnswers.requestType ?? input.submittedAnswers["request-type"];
      const requestType = requestValue && typeof requestValue === "object" && !Array.isArray(requestValue)
        ? String((requestValue as Record<string, unknown>).label ?? (requestValue as Record<string, unknown>).value ?? "未指定")
        : typeof requestValue === "string" ? requestValue : "未指定";
      await notifyStoreManagerOnLine({
        type: "DIGITAL_BUTLER_LEAD_CREATED",
        eventKey: `digital-butler-lead:${lead.id}`,
        storeId: input.storeId,
        storeSlug: lead.store.slug,
        customerName,
        phone,
        leadId: lead.id,
        provider: lead.conversation.provider,
        requestType,
        storeName: lead.store.name,
      });
    } catch (error) {
      console.error("[DigitalButler] manager notification failed", {
        storeId: input.storeId,
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }
}
