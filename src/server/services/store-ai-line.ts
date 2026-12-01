import "server-only";
import { createHmac } from "node:crypto";
import { lineText } from "@/lib/line-plain-text";
import { prisma } from "@/lib/db";
import { replyMessage } from "@/lib/line";
import { getLineConfigForStore } from "@/lib/line-config";
import { isSystemLineDeliveryPaused } from "@/lib/line-delivery-pause";
import { isPreviewExternalIntegrationBlocked } from "@/lib/runtime-env";
import { hasStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { getStoreIndustryModule } from "@/lib/industry-module-server";
import { loadDayBusinessHoursContext } from "@/lib/business-hours-resolver";
import { addTaiwanDuration, getNowTaipeiHHmm, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { isAiButlerOnDuty, type AiButlerHumanHandoff } from "@/lib/ai-butler-settings";
import type { BrandAiEnv } from "./brand-ai-provider";
import { readAiButlerSettings } from "./ai-butler-settings";
import { runStoreAiTrial, StoreAiTrialError, type TrialTurn } from "./store-ai-trial";
import type { StoreAiSession } from "./store-ai-customer-tools";
import { notifyStoreManagerOnLine } from "./store-manager-line-notifications";
import { HUMAN_SUPPORT_COMPLETION_ACTION_KEY, openHumanSupportFromStoreAi } from "./human-support-handoff";
import type { AiDialogueTool } from "./brand-ai-provider";
import { hashDigitalButlerSensitiveValue } from "@/lib/digital-butler-crypto";

const STATE_TTL_MS = 30 * 60_000;
const TURN_CHARS = 500;
const MAX_TURNS = 6;
/** One customer cannot exhaust the store's daily ceiling; normal use never reaches this in 30 minutes. */
const SESSION_TURN_LIMIT = 30;

export function storeAiLineDailyLimit(env: BrandAiEnv) {
  const value = env.STORE_AI_LINE_DAILY_LIMIT;
  return value && /^[1-9]\d{0,4}$/.test(value) ? Number(value) : 300;
}

type State = { recent: TrialTurn[]; session: StoreAiSession; turns: number; lastCustomerAt?: number };

/** Per store and LINE user, keyed with that store's own channel secret; the userId is never stored. */
export function storeAiScopeKey(storeId: string, lineUserId: string) {
  const secret = getLineConfigForStore(storeId).channelSecret;
  if (!secret) throw Error("STORE_LINE_SECRET_MISSING");
  return createHmac("sha256", secret).update("store-ai-memory-v1\0").update(storeId).update("\0").update(lineUserId).digest("hex");
}

/** Every gate is server-side and re-read per message; any "no" leaves the existing LINE behaviour unchanged. */
export async function storeAiLineGate(storeId: string, env: BrandAiEnv, database = prisma) {
  if (env.BRAND_AI_ENABLED !== "1" || !env.OPENAI_API_KEY?.trim()) return null;
  if (isSystemLineDeliveryPaused() || isPreviewExternalIntegrationBlocked()) return null;
  if (!(await hasStoreFeature(storeId, FEATURES.AI_BUTLER))) return null;
  if ((await getStoreIndustryModule(storeId)) !== "steamfoot") return null;
  const { settings } = await readAiButlerSettings(storeId, database);
  if (!settings.enabled) return null;
  const today = toLocalDateStr();
  const day = await loadDayBusinessHoursContext(storeId, today);
  const onDuty = isAiButlerOnDuty({
    settings, nowHHmm: getNowTaipeiHHmm(),
    today: { weekday: parseTaiwanDateToDbDate(today).getUTCDay(), periods: day.baseRule.periods },
    yesterday: { weekday: parseTaiwanDateToDbDate(addTaiwanDuration(today, -1, "DAY")).getUTCDay() },
  });
  return onDuty ? settings : null;
}

const OPEN_SUPPORT = ["NEW", "CONTACTING", "QUOTED"] as const;

/**
 * Whether this customer is still with a human after a Digital Butler support
 * request. Only reliable signals count: the support case status and staff
 * actions in the back office, plus customer messages (staff replies typed in
 * the LINE Official Account Manager are invisible to the system).
 *  - MANUAL: held until staff close the case (WON / LOST / PAUSED).
 *  - AUTO: a case nobody has picked up (NEW) never times out; once staff have
 *    picked it up, the AI resumes after `idleMinutes` without customer
 *    activity or staff updates. Only this customer is affected.
 */
export async function humanSupportHold(
  storeId: string, lineUserId: string, handoff: AiButlerHumanHandoff, lastCustomerAt: number | null,
  database = prisma, now = Date.now(),
): Promise<boolean> {
  // Support cases are worked in the Digital Butler back office. Without that entitlement (or
  // after it lapses) staff cannot pick a case up, so an existing case never keeps the AI paused.
  if (!(await hasStoreFeature(storeId, FEATURES.DIGITAL_BUTLER))) return false;
  let senderIdHash: string;
  // Without the Digital Butler key no handoff can exist, so nothing to wait for.
  try { senderIdHash = hashDigitalButlerSensitiveValue(lineUserId); } catch { return false; }
  const lead = await database.digitalButlerLead.findFirst({
    where: { storeId, completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY, status: { in: [...OPEN_SUPPORT] },
      conversation: { provider: "LINE", senderIdHash } },
    orderBy: { updatedAt: "desc" },
    select: { status: true, updatedAt: true, lastContactedAt: true },
  });
  if (!lead) return false;
  if (handoff.resume === "MANUAL" || lead.status === "NEW") return true;
  const lastActivity = Math.max(lead.updatedAt.getTime(), lead.lastContactedAt?.getTime() ?? 0, lastCustomerAt ?? 0);
  return now - lastActivity < handoff.idleMinutes * 60_000;
}

export type StoreAiLineOutcome = "NOT_SERVING" | "HUMAN_HANDOFF" | "DUPLICATE" | "LIMITED" | "REPLIED" | "REPLY_FAILED" | "ERROR";

/**
 * Store official LINE text that no existing feature handled. Returns NOT_SERVING
 * when any gate is closed so the webhook keeps its previous behaviour. Customer
 * identity is the store's existing LINE member link (signature-verified webhook
 * user linked to a Customer of this store); unlinked users get general help only.
 */
export async function handleStoreAiLineText(input: {
  storeId: string; lineUserId: string; text: string; replyToken: string; webhookEventId: string;
  /** LINE event source type; only one-to-one chats ("user") are served. */
  sourceType?: string;
  /** The LINE event identity, so the AI can hand this customer to a person through the existing support case. */
  channel?: { channelAccountId: string; messageId: string; occurredAt: Date };
  handoff?: typeof openHumanSupportFromStoreAi;
  env?: BrandAiEnv; transport?: typeof fetch; database?: typeof prisma;
  reply?: typeof replyMessage; notify?: typeof notifyStoreManagerOnLine;
}): Promise<StoreAiLineOutcome> {
  const { storeId, lineUserId, replyToken, webhookEventId, env = process.env, database = prisma, reply = replyMessage } = input;
  const text = input.text.trim();
  if (input.sourceType !== "user") return "NOT_SERVING";
  if (!text || text.length > 500 || !webhookEventId || webhookEventId.length > 200) return "NOT_SERVING";
  const settings = await storeAiLineGate(storeId, env, database);
  if (!settings) return "NOT_SERVING";

  // Short-lived conversation state with optimistic concurrency (revision).
  const scopeKey = storeAiScopeKey(storeId, lineUserId);
  const row = await database.storeAiConversation.findUnique({ where: { scopeKey } });
  const live = row && row.expiresAt > new Date() ? row : null;
  const state: State = (live?.state as State | undefined) ?? { recent: [], session: { turn: 0 }, turns: 0 };

  // A customer with a human stays with the human; their new message restarts the idle timer.
  if (await humanSupportHold(storeId, lineUserId, settings.humanHandoff, state.lastCustomerAt ?? null, database)) {
    const held: State = { ...state, recent: [], lastCustomerAt: Date.now() };
    const expiresAt = new Date(Date.now() + Math.max(STATE_TTL_MS, (settings.humanHandoff.idleMinutes + 10) * 60_000));
    await database.storeAiConversation.upsert({
      where: { scopeKey },
      create: { scopeKey, storeId, state: held, expiresAt },
      update: { state: held, expiresAt, revision: { increment: 1 } },
    }).catch(() => undefined);
    return "HUMAN_HANDOFF";
  }

  const store = await database.store.findUnique({ where: { id: storeId }, select: { slug: true } });
  if (!store) return "NOT_SERVING";
  const customer = await database.customer.findFirst({
    where: { storeId, lineUserId, lineLinkStatus: "LINKED" },
    select: { id: true, userId: true, name: true },
  });

  if (state.turns >= SESSION_TURN_LIMIT) return "LIMITED";

  // Any customer can ask for a person: the same support case, notification and AI pause as the flow's 「真人客服」.
  const channel = input.channel;
  const handoff = input.handoff ?? openHumanSupportFromStoreAi;
  const channelTools: AiDialogueTool[] = channel ? [{
    name: "request_human_support",
    description: "把這位顧客轉給門市真人處理：顧客要求真人或店長親自聯繫、客訴、特殊需求，或你已無法協助時使用。會建立門市的真人客服待辦並通知門市；之後由門市人員接手這位顧客的對話，你暫停回覆。不需要是會員或有預約。",
    parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
    sourceId: "tool-human-support",
    run: async () => {
      const outcome = await handoff({ storeId, provider: "LINE", channelAccountId: channel.channelAccountId, senderId: lineUserId,
        messageId: channel.messageId, occurredAt: channel.occurredAt, text, webhookEventId });
      return { text: JSON.stringify(outcome === "OPENED" || outcome === "ALREADY_OPEN"
        ? { handedOver: true, alreadyWaiting: outcome === "ALREADY_OPEN", note: "門市人員會接手這段對話" }
        : { handedOver: false, reason: outcome === "NO_SUPPORT_CHANNEL" ? "門市尚未開放線上真人客服，請提供門市電話或營業時間" : "暫時無法轉接，請提供門市電話" }) };
    },
  }] : [];

  let result;
  try {
    result = await runStoreAiTrial({
      channelTools,
      storeId, actorUserId: customer?.userId ?? "line-customer", message: text, recent: state.recent, env,
      transport: input.transport, database, channel: "LINE", webhookEventId, dailyLimit: storeAiLineDailyLimit(env),
      unverifiedNote: "尚未連結本店會員的 LINE 顧客：可一般諮詢；新顧客可用首次體驗預約，既有會員可由會員專區驗證 LINE 並連結本店會員後查詢與處理預約（見「官方預約與會員入口」）；需要真人時可轉交門市。",
      ...(customer ? { customer: {
        customer: { customerId: customer.id, userId: customer.userId, name: customer.name },
        session: state.session, storeSlug: store.slug, notify: input.notify,
      } } : {}),
    });
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "P2002") return "DUPLICATE";
    if (error instanceof StoreAiTrialError) return "LIMITED";
    return "ERROR";
  }

  // AI conversation is LINE native text, like the brand AI; never the system Flex card.
  const sent = await reply(storeId, replyToken, [{ type: "text", text: lineText(result.text) }], { format: "native-text" });
  await database.storeAiTrialLog.update({
    where: { id: result.logId },
    data: { diagnostics: { ...(await database.storeAiTrialLog.findUnique({ where: { id: result.logId }, select: { diagnostics: true } }))?.diagnostics as object,
      delivered: sent.success, verifiedCustomer: Boolean(customer) } },
  }).catch(() => undefined);

  if (sent.success) {
    const next: State = {
      recent: [...state.recent, { speaker: "user" as const, text: text.slice(0, TURN_CHARS) },
        { speaker: "assistant" as const, text: result.text.slice(0, TURN_CHARS) }].slice(-MAX_TURNS),
      session: state.session,
      turns: state.turns + 1,
    };
    const expiresAt = new Date(Date.now() + STATE_TTL_MS);
    if (!live) {
      await database.storeAiConversation.upsert({
        where: { scopeKey },
        create: { scopeKey, storeId, state: next, expiresAt },
        update: { state: next, expiresAt, revision: { increment: 1 } },
      });
    } else {
      // Lost update (two messages at once) only drops context, never store work.
      await database.storeAiConversation.updateMany({
        where: { scopeKey, revision: live.revision },
        data: { state: next, expiresAt, revision: { increment: 1 } },
      });
    }
  }
  return sent.success ? "REPLIED" : "REPLY_FAILED";
}

export async function purgeExpiredStoreAiConversations(database = prisma) {
  return (await database.storeAiConversation.deleteMany({ where: { expiresAt: { lt: new Date() } } })).count;
}
