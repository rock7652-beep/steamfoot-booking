import "server-only";
import { createHmac } from "node:crypto";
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
import { isAiButlerOnDuty } from "@/lib/ai-butler-settings";
import type { BrandAiEnv } from "./brand-ai-provider";
import { readAiButlerSettings } from "./ai-butler-settings";
import { runStoreAiTrial, StoreAiTrialError, type TrialTurn } from "./store-ai-trial";
import type { StoreAiSession } from "./store-ai-customer-tools";
import { notifyStoreManagerOnLine } from "./store-manager-line-notifications";
import { HUMAN_SUPPORT_COMPLETION_ACTION_KEY } from "./human-support-handoff";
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

type State = { recent: TrialTurn[]; session: StoreAiSession; turns: number };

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

/** Human support requested via the Digital Butler and still open (NEW/CONTACTING) within 24 hours. */
export async function awaitingHumanSupport(storeId: string, lineUserId: string, database = prisma) {
  let senderIdHash: string;
  // Without the Digital Butler key no handoff can exist, so nothing to wait for.
  try { senderIdHash = hashDigitalButlerSensitiveValue(lineUserId); } catch { return false; }
  const lead = await database.digitalButlerLead.findFirst({
    where: {
      storeId, completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY, status: { in: ["NEW", "CONTACTING"] },
      updatedAt: { gte: new Date(Date.now() - 24 * 3_600_000) },
      conversation: { provider: "LINE", senderIdHash },
    },
    select: { id: true },
  });
  return Boolean(lead);
}

export type StoreAiLineOutcome = "NOT_SERVING" | "DUPLICATE" | "LIMITED" | "REPLIED" | "REPLY_FAILED" | "ERROR";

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
  env?: BrandAiEnv; transport?: typeof fetch; database?: typeof prisma;
  reply?: typeof replyMessage; notify?: typeof notifyStoreManagerOnLine;
}): Promise<StoreAiLineOutcome> {
  const { storeId, lineUserId, replyToken, webhookEventId, env = process.env, database = prisma, reply = replyMessage } = input;
  const text = input.text.trim();
  if (input.sourceType !== "user") return "NOT_SERVING";
  if (!text || text.length > 500 || !webhookEventId || webhookEventId.length > 200) return "NOT_SERVING";
  if (!(await storeAiLineGate(storeId, env, database))) return "NOT_SERVING";
  // A customer waiting for human support is the staff's: the AI stays silent.
  if (await awaitingHumanSupport(storeId, lineUserId, database)) return "NOT_SERVING";

  const store = await database.store.findUnique({ where: { id: storeId }, select: { slug: true } });
  if (!store) return "NOT_SERVING";
  const customer = await database.customer.findFirst({
    where: { storeId, lineUserId, lineLinkStatus: "LINKED" },
    select: { id: true, userId: true, name: true },
  });

  // Short-lived conversation state with optimistic concurrency (revision).
  const scopeKey = storeAiScopeKey(storeId, lineUserId);
  const row = await database.storeAiConversation.findUnique({ where: { scopeKey } });
  const live = row && row.expiresAt > new Date() ? row : null;
  const state: State = (live?.state as State | undefined) ?? { recent: [], session: { turn: 0 }, turns: 0 };
  if (state.turns >= SESSION_TURN_LIMIT) return "LIMITED";

  let result;
  try {
    result = await runStoreAiTrial({
      storeId, actorUserId: customer?.userId ?? "line-customer", message: text, recent: state.recent, env,
      transport: input.transport, database, channel: "LINE", webhookEventId, dailyLimit: storeAiLineDailyLimit(env),
      unverifiedNote: "尚未綁定本店會員的 LINE 顧客：只能一般諮詢；需要查詢本人預約、權益或處理預約時，請顧客先完成本店會員綁定或直接聯繫門市。",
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

  const sent = await reply(storeId, replyToken, [{ type: "text", text: result.text }]);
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
