import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { todayRange } from "@/lib/date-utils";
import { countReplyScope, storeTurnContext } from "./store-ai-turn-context";
import { isSteamfootCareTurn } from "./store-ai-care-consent";
import { completedStoreWork } from "./store-ai-tool-facts";
import { selectBrandAiAnswer, type AiDialogueTool, type BrandAiEnv } from "./brand-ai-provider";
import { emptyBrandProfile } from "./brand-ai-dialogue";
import { estimateBrandAiMicros, type CacheUsage } from "./brand-ai-pricing";
import { aiOperatingPolicy } from "./ai-operating-policy";
import { DEFAULT_AI_MODEL, aiModelProfile, worstCaseTurnMicros } from "./ai-model-profiles";

/** A claimed turn is reserved at its worst-case cost while in flight (the turn deadline is 20 seconds). */
const IN_FLIGHT_RESERVE_MS = 2 * 60_000;
/** Reserve for an unpriced model: the default model's worst case. */
const FALLBACK_TURN_RESERVE_MICROS = 11_200;
const HOUR_MS = 60 * 60_000;
/**
 * Lifetime of the cached stable prefix (rules, tools and the store's knowledge, the same for every customer of the
 * store). A 12-hour write costs 2.5× input against 1.25× for 30 minutes: it pays off only when the store's turns
 * come often enough to reuse it. Measured 2026-12-05 (gpt-6.2-sol): at 1–3 turns a day 12 hours cost 20–90% more
 * than 30 minutes; from about 5 turns a day it saves more. The choice follows the store's own last 24 hours.
 */
export const STORE_AI_LONG_CACHE_MIN_TURNS = 5;
export const storeAiStableCacheTtl = (turnsLast24h: number): "30m" | "12h" => (turnsLast24h >= STORE_AI_LONG_CACHE_MIN_TURNS ? "12h" : "30m");
/** Opaque per-store prompt-cache key: separate cache accounting per store, no store id sent to the provider. */
export const storeAiPromptCacheKey = (storeId: string) => `sa-${createHash("sha256").update(`store-ai-cache:${storeId}`).digest("hex").slice(0, 32)}`;
/** Cache breakdown kept in diagnostics (numbers only), read back for cost estimates. */
export function storeAiCacheUsage(diagnostics: unknown): CacheUsage | null {
  const c = (diagnostics as { cache?: Partial<CacheUsage> } | null)?.cache;
  return c && typeof c === "object" ? { cached: Number(c.cached) || 0, write30m: Number(c.write30m) || 0, write12h: Number(c.write12h) || 0 } : null;
}

/** Per-customer protection (HQ operating policy): model turns and input tokens in a rolling hour. */
export type CustomerHourlyLimit = { key: string; turns: number; inputTokens: number };

/**
 * One customer's AI usage in the last hour, from the usage rows themselves (diagnostics.requester, the store-scoped
 * HMAC; never a LINE userId). Turns still in flight, and finished turns whose usage is unknown, are reserved at the
 * per-turn input budget, so messages sent in quick succession cannot pass together (Codex P2).
 */
export async function customerHourlyUsage(database: Pick<typeof prisma, "$queryRaw">, storeId: string, key: string, now = new Date()) {
  const since = new Date(now.getTime() - HOUR_MS);
  const cutoff = new Date(now.getTime() - IN_FLIGHT_RESERVE_MS);
  const reserve = aiModelProfile(DEFAULT_AI_MODEL).turnInputTokens;
  const [row] = await database.$queryRaw<{ turns: bigint | number; tokens: bigint | number | null; oldest: Date | null }[]>`
    SELECT COUNT(*) AS turns, MIN("createdAt") AS oldest,
      SUM(CASE WHEN outcome = 'PENDING' AND "createdAt" >= ${cutoff} THEN ${reserve}
               WHEN outcome <> 'PENDING' AND attempts > 0 AND "inputTokens" IS NULL THEN ${reserve}
               ELSE COALESCE("inputTokens", 0) END) AS tokens
    FROM public."StoreAiTrialLog"
    WHERE "storeId" = ${storeId} AND "createdAt" >= ${since} AND diagnostics->>'requester' = ${key}`;
  return { turns: Number(row?.turns ?? 0), inputTokens: Number(row?.tokens ?? 0), oldest: row?.oldest ?? null };
}

/** Minutes until the customer's hourly protection releases, or null when it does not apply. */
export function customerLimitMinutes(usage: Awaited<ReturnType<typeof customerHourlyUsage>>, limit: Omit<CustomerHourlyLimit, "key">, now = new Date()) {
  if (usage.turns < limit.turns && usage.inputTokens < limit.inputTokens) return null;
  return Math.max(1, Math.ceil(((usage.oldest?.getTime() ?? now.getTime()) + HOUR_MS - now.getTime()) / 60_000));
}
export const CUSTOMER_LIMIT_ERROR = "CUSTOMER_HOURLY_LIMIT";
export const IMAGE_LIMIT_ERROR = "IMAGE_DAILY_LIMIT";
import { readAiButlerSettings } from "./ai-butler-settings";
import { buildStoreAiKnowledge } from "./store-ai-knowledge";
import { storeAiTools } from "./store-ai-tools";
import { storeAiCourseCatalogTool, storeAiCourseCustomerTools, storeAiCourseTools } from "./store-ai-course-tools";
import { storeAiModuleSettings, type StoreAiModule } from "@/lib/ai-butler-settings";
import { RESIDENT_LONG_KNOWLEDGE_BYTES, splitStoreKnowledge } from "./store-ai-knowledge-tool";
import { openAiPublicLocationSearch, reusedPublicLocationSearch, publicSearchChargeMicros, publicSearchEnabled, publicSearchMicrosOf, publicSearchUsageOf,
  PUBLIC_SEARCH_RESERVE_MICROS, publicKnowledgeReviewUrls, readPublicLocationResult, STORE_PUBLIC_LOOKUP_SOURCE, STORE_PUBLIC_LOOKUP_TOOL, storePublicLookupTools, type PublicLocationSearcher, type PublicSearchAdmission, type PublicSearchUsage } from "./store-ai-public-lookup";
import { storeAiBookingTools } from "./store-ai-booking-tools";
import { guardStoreAiCourseRelay } from "./store-ai-course-relay";
import { activeStoreAiRescheduleChoice, guardStoreAiRescheduleChoice, offeredWithoutHeldReschedule } from "./store-ai-reschedule-choice";
import { storeAiCustomerTools, type StoreAiCustomer, type StoreAiSession } from "./store-ai-customer-tools";

/** Identity state, written once: a store member recognised by their bound LINE notification who has no member
 * login account yet. The AI can look up their bookings but cannot book for them; what it can do instead is a fact. */
export const STORE_AI_NOTIFICATION_ONLY_MEMBER = "已綁定本店 LINE 通知的會員，但尚未完成會員登入連結：可查詢本人預約與權益，不能代為預約或異動。"
  + "想預約或異動時，沿用對話中已確認的日期、時間與人數，用轉達顧客需求記錄或更新原需求，由門市確認；"
  + "完成登入連結的方法是開啟會員專區用 LINE 登入一次；系統無法自動確認本人時，由門市核對後確認，之後重新開啟即可登入，不需重新註冊。顧客說已試過仍無法登入時，不再重複提供連結。會員：";
import { storeAiCustomerHabits, storeAiHabitBookingGuard } from "./store-ai-customer-habits";
import { listStoreAiDeclinedKeys, listStoreAiMemories, storeAiMemorySource, storeAiMemoryTools, touchStoreAiMemories } from "./store-ai-customer-memory";
import type { notifyStoreManagerOnLine } from "./store-manager-line-notifications";
import { simulatedActionPermission, storeDialogueDomain, type StoreAiSimulatedAction } from "./store-ai-dialogue";
import { storeAiGapOf, knowledgeNoteRevisions, knowledgeNoteUse } from "./store-ai-knowledge-gaps";

export const STORE_AI_TRIAL_MESSAGE_MAX = 500;
const RECENT_LATEST_CHARS = 500;
const RECENT_EARLIER_CHARS = 250;
export type TrialTurn = { speaker: "user" | "assistant"; text: string;
  /** System record on a reply: this turn actually read live slots. Never sent to the model. */ checkedSlots?: true };

/** Per-store daily cap on trial turns (each turn is at most two model calls). */
export function storeAiTrialDailyLimit(env: BrandAiEnv) {
  const value = env.STORE_AI_TRIAL_DAILY_LIMIT;
  return value && /^[1-9]\d{0,3}$/.test(value) ? Number(value) : 50;
}

export class StoreAiTrialError extends Error {}

export type StoreAiTrialResult = {
  /** WAIT (LINE only): the AI decided to send nothing this turn; text is empty and nothing is sent. */
  outcome: "ANSWER" | "HANDOFF" | "WAIT" | "ERROR";
  text: string;
  simulated: { action: StoreAiSimulatedAction; label: string; allowed: boolean } | null;
  /** Read tools that actually ran for this reply (names only). */
  lookups: string[];
  /** Store work this turn actually completed (from the tools' own success results); kept even if the reply is held. */
  workDone?: boolean;
  usage: { model: string; attempts: number; inputTokens: number | null; outputTokens: number | null; estimatedMicros: number | null; latencyMs: number };
  today: { turns: number; limit: number; estimatedMicros: number };
};

async function todayUsage(storeId: string, database: typeof prisma) {
  const today = todayRange();
  const rows = await database.storeAiTrialLog.findMany({
    where: { storeId, channel: "TRIAL", createdAt: { gte: today.start, lte: today.end } },
    select: { model: true, inputTokens: true, outputTokens: true, diagnostics: true },
  });
  const micros = rows.reduce((sum, r) => sum + ((r.model && estimateBrandAiMicros(r.model, r.inputTokens ?? 0, r.outputTokens ?? 0, storeAiCacheUsage(r.diagnostics))) || 0) + publicSearchMicrosOf(r.diagnostics), 0);
  return { turns: rows.length, estimatedMicros: micros };
}

/**
 * One simulated customer message for the store's AI butler. Uses the shared
 * dialogue core with this store's knowledge and permissions. Never reads or
 * writes customers, bookings, wallets, makeup credits or transactions, and never
 * sends LINE messages: the only write is this store's own usage row.
 */
/**
 * The store's AI cost today as the limit enforces it (all channels): finished turns at their billed tokens, finished
 * turns with unknown usage at the worst case, and turns still in flight reserved at the worst case. Call it inside a
 * transaction holding the store-wide cost lock (`store-ai-cost:<storeId>`), then claim the turn in the same transaction.
 */
export async function storeAiDailySpentMicros(tx: Pick<typeof prisma, "$queryRaw">, storeId: string, env: BrandAiEnv, today = todayRange()): Promise<number> {
  // Finished costs and in-flight reservations come from one statement (one snapshot): a turn finishing between two
  // separate reads would otherwise be counted in neither (Codex P2).
  const cutoff = new Date(Math.max(today.start.getTime(), Date.now() - IN_FLIGHT_RESERVE_MS));
  // A finished turn that called the model but whose total usage is unknown (a later request failed, so the shared
  // core reports null rather than a partial count) is charged at the worst case, never as free (Codex P2).
  // Cached reads and cache writes (diagnostics.cache) are priced as billed: a cache write costs more than ordinary input.
  const usage = await tx.$queryRaw<{ model: string | null; pending: boolean; input: bigint | number | null; output: bigint | number | null;
    turns: bigint | number; unknown: bigint | number; publicSearchMicros?: bigint | number | null; cached: bigint | number | null; write30m: bigint | number | null; write12h: bigint | number | null }[]>`
    SELECT model, outcome = 'PENDING' AS pending, SUM("inputTokens") AS input, SUM("outputTokens") AS output, COUNT(*) FILTER (WHERE outcome <> 'PENDING' OR "createdAt" >= ${cutoff}) AS turns,
      SUM(CASE WHEN jsonb_typeof(diagnostics->'publicSearchMicros') = 'number' THEN
        GREATEST(0, CEIL((diagnostics->>'publicSearchMicros')::numeric)) ELSE 0 END) AS "publicSearchMicros",
      SUM((diagnostics->'cache'->>'cached')::bigint) AS cached, SUM((diagnostics->'cache'->>'write30m')::bigint) AS write30m,
      SUM((diagnostics->'cache'->>'write12h')::bigint) AS write12h,
      COUNT(*) FILTER (WHERE outcome <> 'PENDING' AND attempts > 0 AND ("inputTokens" IS NULL OR "outputTokens" IS NULL)) AS unknown
    FROM public."StoreAiTrialLog"
    WHERE "storeId" = ${storeId} AND "createdAt" >= ${today.start} AND "createdAt" <= ${today.end}
      AND (outcome <> 'PENDING' OR "createdAt" >= ${cutoff} OR diagnostics ? 'publicSearchMicros')
    GROUP BY model, outcome = 'PENDING'`;
  // In-flight turns have no model recorded yet: reserved at the current model's worst case. A finished turn with
  // unknown usage is charged at the worst case of the model it actually used (Codex P2: a same-day switch to a
  // cheaper model must not lower costs already incurred).
  const worstTurn = worstCaseTurnMicros(env.BRAND_AI_MODEL || DEFAULT_AI_MODEL, env) ?? FALLBACK_TURN_RESERVE_MICROS;
  const finished = usage.filter((row) => !row.pending)
    .reduce((sum, row) => sum + ((row.model && estimateBrandAiMicros(row.model, Number(row.input ?? 0), Number(row.output ?? 0),
      { cached: Number(row.cached ?? 0), write30m: Number(row.write30m ?? 0), write12h: Number(row.write12h ?? 0) })) || 0)
      + Number(row.unknown ?? 0) * ((row.model && worstCaseTurnMicros(row.model, env)) || worstTurn), 0);
  const inFlight = usage.filter((row) => row.pending).reduce((sum, row) => sum + Number(row.turns), 0);
  const search = usage.reduce((sum, row) => sum + Number(row.publicSearchMicros ?? 0), 0);
  return finished + inFlight * worstTurn + search;
}

/**
 * Charge the independent search to the SAME per-store, per-day ledger. Persist admission before provider I/O,
 * under the same store cost lock; a crash leaves the conservative reservation for that day. No retries or
 * customer content in this accounting. The scoped turn must still be pending (and in today's original window).
 */
export function storePublicSearchAdmission(database: typeof prisma, storeId: string, logId: string, env: BrandAiEnv,
  today = todayRange()): PublicSearchAdmission {
  return async () => {
    if (!publicSearchEnabled(env)) return null;
    const accepted = await database.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"store-ai-cost:" + storeId}))`;
      const spent = await storeAiDailySpentMicros(tx, storeId, env, today);
      if (spent + PUBLIC_SEARCH_RESERVE_MICROS > aiOperatingPolicy(env).storeDailyCostMicros) return false;
      const count = await tx.$executeRaw`
        UPDATE public."StoreAiTrialLog" SET diagnostics = jsonb_set(COALESCE(diagnostics, '{}'::jsonb),
          '{publicSearchMicros}', to_jsonb(${PUBLIC_SEARCH_RESERVE_MICROS}::bigint))
        WHERE id = ${logId} AND "storeId" = ${storeId} AND outcome = 'PENDING'
          AND "createdAt" >= ${today.start} AND "createdAt" <= ${today.end}
          AND NOT (COALESCE(diagnostics, '{}'::jsonb) ? 'publicSearchMicros')`;
      return count === 1;
    });
    if (!accepted) return null;
    return async usage => {
      const charge = publicSearchChargeMicros(usage);
      await database.$transaction(async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"store-ai-cost:" + storeId}))`;
        await tx.$executeRaw`
          UPDATE public."StoreAiTrialLog" SET diagnostics = jsonb_set(
            jsonb_set(COALESCE(diagnostics, '{}'::jsonb), '{publicSearchMicros}', to_jsonb(${charge}::bigint)),
            '{publicSearchUsage}', ${JSON.stringify(usage)}::jsonb)
          WHERE id = ${logId} AND "storeId" = ${storeId} AND outcome = 'PENDING' AND diagnostics ? 'publicSearchMicros'`;
      });
    };
  };
}

export async function runStoreAiTrial(input: {
  storeId: string; actorUserId: string; message: string; recent: TrialTurn[];
  /** The store's AI module (read by the caller's gate): decides which knowledge and tools exist. */
  module?: StoreAiModule;
  env?: BrandAiEnv; transport?: typeof fetch; database?: typeof prisma;
  /** A channel-verified customer (never set by the trial UI); enables the customer tools. */
  customer?: { customer: StoreAiCustomer; session: StoreAiSession; storeSlug: string; notify?: typeof notifyStoreManagerOnLine };
  /** MSGR is Messenger; requires the store_ai_usage_channels CHECK migration. */
  channel?: "TRIAL" | "LINE" | "MSGR";
  /** LINE event id: the usage row is the per-event claim, so a redelivery is processed once. */
  webhookEventId?: string;
  dailyLimit?: number;
  /** Description of the conversation partner when no verified customer is given. */
  unverifiedNote?: string;
  /** Channel tools for any customer of this channel (e.g. handing over to a person on LINE). */
  activityStaffContext?: boolean;
  channelTools?: AiDialogueTool[];
  /** Server-only test/provider injection; normal callers use the opt-in shared cost ledger below. */
  publicLocationSearch?: PublicLocationSearcher;
  /** Re-checked right before each write tool runs (AI Core beforeOperation); false = a person owns the conversation now. */
  beforeOperation?: () => Promise<boolean>;
  /** Stop superseded LINE turns before another model request, including repair. */
  beforeModelRequest?: () => Promise<boolean>;
  /** Server-built context for this customer (e.g. their needs the store has not handled yet). */
  contextSources?: { id: string; title: string; text: string }[];
  /** Called once this turn is claimed (not a duplicate, within limits), before knowledge, tools and the model. */
  onClaimed?: () => void;
  /** Called right before the model is asked (tools may run from here on). */
  onAnswering?: () => void;
  /** Per-customer hourly protection, checked atomically with the claim (same store lock as the cost limit). */
  customerLimit?: CustomerHourlyLimit;
  /**
   * A customer image turn (AI Native Framework C): its daily limits are checked with the claim (per customer by the
   * customerLimit key, and per store), and the row is marked so later image turns count it.
   */
  imageLimit?: { customer: number; store: number };
  /**
   * Runs after the claim and before the model (e.g. reading the customer's image); its sources join this turn's
   * context and its token usage is added to the turn's own, so cost limits include it.
   */
  prepare?: () => Promise<{ contextSources: { id: string; title: string; text: string }[]; inputTokens: number | null; outputTokens: number | null;
    diagnostics?: Record<string, string | number | boolean>;
    priorUsage?: { inputTokens: number | null; outputTokens: number | null };
    modelRequests?: number;
    /** Replaces this turn's customer message once it is known (e.g. which kind of image was sent). */
    message?: string }>;
}): Promise<StoreAiTrialResult & { logId: string }> {
  const { storeId, actorUserId, env = process.env, transport = fetch, database = prisma } = input;
  const message = input.message.normalize("NFC").trim();
  if (!message || message.length > STORE_AI_TRIAL_MESSAGE_MAX) throw new StoreAiTrialError(`訊息需為 1～${STORE_AI_TRIAL_MESSAGE_MAX} 字`);
  // Minimum necessary context (AI Core Framework): the latest exchange stays whole for references such as
  // "the second slot"; earlier turns keep their first 250 characters, marked so the model knows they are cut.
  const recent = input.recent.slice(-6).map((t, i, all) => {
    const cap = i >= all.length - 2 ? RECENT_LATEST_CHARS : RECENT_EARLIER_CHARS;
    return { speaker: t.speaker, text: t.text.length > cap ? `${t.text.slice(0, cap)}…` : t.text };
  });
  // Deployment-level AI emergency stop applies to every AI product on the shared core.
  if (env.BRAND_AI_ENABLED !== "1" || !env.OPENAI_API_KEY?.trim()) throw new StoreAiTrialError("AI 服務目前停用，暫時無法試聊");

  const channel = input.channel ?? "TRIAL";
  const limit = input.dailyLimit ?? storeAiTrialDailyLimit(env);
  const today = todayRange();
  const { logId, recentTurns } = await database.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`store-ai-${channel}:` + storeId}))`;
    const used = await tx.storeAiTrialLog.count({ where: { storeId, channel, createdAt: { gte: today.start, lte: today.end } } });
    if (used >= limit) throw new StoreAiTrialError(channel === "TRIAL" ? `今日試聊已達 ${limit} 次上限，明天再試` : "DAILY_LIMIT");
    // Store daily AI cost, all channels together (HQ operating policy, list-price estimate), checked before the
    // model. One store-wide lock covers LINE and TRIAL, and every turn still in flight (claimed in the last two
    // minutes, not finished) is reserved at the worst-case turn cost, so concurrent customers cannot all pass
    // below the limit (Codex P1). A turn that crashed stops being reserved after two minutes.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"store-ai-cost:" + storeId}))`;
    const policy = aiOperatingPolicy(env);
    const spent = await storeAiDailySpentMicros(tx, storeId, env, today);
    if (spent >= policy.storeDailyCostMicros) {
      console.warn(JSON.stringify({ event: "store_ai_daily_cost_limit", storeId, spentMicros: Math.round(spent), limitMicros: policy.storeDailyCostMicros }));
      throw new StoreAiTrialError(channel === "TRIAL" ? "今日 AI 費用已達安全上限，明天再試" : "DAILY_COST_LIMIT");
    }
    if (spent >= policy.storeDailyCostMicros * policy.costWarningRatio)
      console.warn(JSON.stringify({ event: "store_ai_daily_cost_near_limit", storeId, spentMicros: Math.round(spent), limitMicros: policy.storeDailyCostMicros }));
    if (input.customerLimit) {
      const minutes = customerLimitMinutes(await customerHourlyUsage(tx, storeId, input.customerLimit.key), input.customerLimit);
      if (minutes !== null) throw new StoreAiTrialError(`${CUSTOMER_LIMIT_ERROR}:${minutes}`);
    }
    if (input.imageLimit) {
      const key = input.customerLimit?.key ?? "";
      const [images] = await tx.$queryRaw<{ store: bigint | number; customer: bigint | number }[]>`
        SELECT COUNT(*) AS store, COUNT(*) FILTER (WHERE diagnostics->>'requester' = ${key}) AS customer
        FROM public."StoreAiTrialLog"
        WHERE "storeId" = ${storeId} AND "createdAt" >= ${today.start} AND "createdAt" <= ${today.end} AND diagnostics ? 'image'`;
      if (Number(images?.store ?? 0) >= input.imageLimit.store) throw new StoreAiTrialError(`${IMAGE_LIMIT_ERROR}:store`);
      if (Number(images?.customer ?? 0) >= input.imageLimit.customer) throw new StoreAiTrialError(`${IMAGE_LIMIT_ERROR}:customer`);
    }
    const marks = { ...(input.customerLimit ? { requester: input.customerLimit.key } : {}), ...(input.imageLimit ? { image: true } : {}) };
    // The store's turns in the last 24 hours (all channels) choose the cache lifetime of this turn's stable prefix.
    const recentTurns = await tx.storeAiTrialLog.count({ where: { storeId, createdAt: { gte: new Date(Date.now() - 24 * HOUR_MS) } } });
    const id = (await tx.storeAiTrialLog.create({
      data: { storeId, actorUserId, channel, ...(input.webhookEventId ? { webhookEventId: input.webhookEventId } : {}),
        ...(Object.keys(marks).length ? { diagnostics: marks } : {}) },
      select: { id: true },
    })).id;
    return { logId: id, recentTurns };
  });

  const started = Date.now();
  input.onClaimed?.();
  // Failures inside prepare are its own to handle (it returns a fallback source); a throw still ends the turn safely.
  const prepared = input.prepare ? await input.prepare() : null;
  const aiModule = input.module ?? "steamfoot";
  // Capabilities this module does not offer are off for this turn, whatever was saved (never offered, never claimed).
  const settings = storeAiModuleSettings((await readAiButlerSettings(storeId, database)).settings, aiModule);
  const built = await buildStoreAiKnowledge(storeId, settings, database, aiModule);
  // Long sources beyond the resident budget are read on demand (AI Core Framework §4).
  // Fixed-menu receipts and recent notices share the existing resident knowledge allowance. Keep the current
  // quote/dialogue intact; move background material behind the same scoped read-only tool when both are large.
  const turnContext = [...(input.contextSources ?? []), ...(prepared?.contextSources ?? [])];
  const fixedReply = turnContext.find((s) => s.id === "store-delivered-replies");
  const deferredBackground = fixedReply ? turnContext.filter((s) => s.id === "customer-care-notices") : [];
  const backgroundIds = new Set(deferredBackground.map((s) => s.id));
  const onDemand = splitStoreKnowledge([...built.sources, ...deferredBackground.map((s) => ({ ...s, url: "" }))],
    Math.max(0, RESIDENT_LONG_KNOWLEDGE_BYTES - (fixedReply ? turnContext.reduce((n, s) => n + Buffer.byteLength(s.text, "utf8"), 0) : 0)));
  const knowledge = { ...built, sources: onDemand.sources };
  const verified = input.customer;
  if (verified) verified.session.turn += 1;
  // D long-term memory: only a verified member's own preferences in this store. A failed read leaves this turn
  // without memory (never blocks the answer); using them restarts their 180-day clock.
  const memories = verified ? await listStoreAiMemories(storeId, verified.customer.customerId, database).catch((error) => {
    console.error("[StoreAi] memory unavailable", { storeId, error: error instanceof Error ? error.message : "Unknown error" });
    return null;
  }) : null;
  if (verified && memories?.length) await touchStoreAiMemories(storeId, verified.customer.customerId, database).catch(() => undefined);
  const declinedKeys = verified && memories ? await listStoreAiDeclinedKeys(storeId, verified.customer.customerId, database).catch(() => []) : [];
  // M2: the member's visit habits come from the store's own booking records (nothing stored, fails closed).
  // Only where the store lets the AI read the member's own bookings (the same permission as 本人預約).
  const habits = verified && settings.capabilities.own_bookings ? await storeAiCustomerHabits(storeId, aiModule, verified.customer.customerId, database) : null;
  const course = aiModule === "course", beauty = aiModule === "beauty";
  const searchEnabled = publicSearchEnabled(env);
  const publicSearch = input.publicLocationSearch ?? (searchEnabled && env.OPENAI_API_KEY?.trim()
    ? reusedPublicLocationSearch(openAiPublicLocationSearch(env.OPENAI_API_KEY, storePublicSearchAdmission(database, storeId, logId, env, today), transport))
    : undefined);
  const question = prepared?.message?.trim().slice(0, STORE_AI_TRIAL_MESSAGE_MAX) || message;
  const currentTurn = [...recent.slice(recent.findLastIndex(t => t.speaker === "assistant") + 1).map(t => t.text), question].join("\n");
  const checkedLastReply = input.recent.findLast(t => t.speaker === "assistant")?.checkedSlots === true;
  const offered = [
    ...onDemand.tools,
    ...storePublicLookupTools(built.publicAddress, publicSearch),
    // 美業 has no customer-independent lookup tool: its availability needs the verified member (P4-1).
    ...(course ? [...storeAiCourseTools(storeId, settings, { database }), ...storeAiCourseCatalogTool(storeId, settings, { database })] : beauty ? [] : storeAiTools(storeId, settings, currentTurn, checkedLastReply)),
    ...(verified ? (course ? storeAiCourseCustomerTools({ storeId, settings, customer: verified.customer, database, session: verified.session, storeSlug: verified.storeSlug })
      : beauty ? (await import("./store-ai-beauty-tools")).storeAiBeautyCustomerTools({ storeId, settings, customer: verified.customer, database, session: verified.session, storeSlug: verified.storeSlug })
      : storeAiCustomerTools({ storeId, storeSlug: verified.storeSlug, settings, customer: verified.customer,
        session: verified.session, database, notify: verified.notify })) : []),
    ...(input.channelTools ?? []),
    // Booking changes run as the member's own login account. A member known only by the store's LINE
    // notification (no login account yet) is not offered tools that would only refuse (see 對話對象).
    ...(verified && aiModule === "steamfoot" && verified.customer.userId ? storeAiBookingTools({ storeId, storeSlug: verified.storeSlug, settings, customer: verified.customer,
      session: verified.session, database, notify: verified.notify }) : []),
    ...(verified && memories ? storeAiMemoryTools({ storeId, customer: verified.customer, session: verified.session, database,
      previousReply: recent.at(-1)?.speaker === "assistant" ? recent.at(-1)!.text : "" }) : []),
  ];
  // With the member's habits in context, a booking time the member never said is confirmed with them first (M2).
  const previousReply = recent.at(-1)?.speaker === "assistant" ? recent.at(-1)!.text : "";
  const usable = verified && aiModule === "steamfoot" ? offeredWithoutHeldReschedule(offered, message, previousReply)
    : verified && course ? guardStoreAiCourseRelay(offered, verified.session) : offered;
  const tools = usable.map((tool) => {
    const guarded = verified && aiModule === "steamfoot" ? guardStoreAiRescheduleChoice(tool, verified.session, message, previousReply) : tool;
    return habits ? storeAiHabitBookingGuard(guarded, { previousReply,
      customerTexts: [...recent.filter((turn) => turn.speaker === "user").map((turn) => turn.text), message] }) : guarded;
  });
  const choosingSlot = verified && aiModule === "steamfoot" && activeStoreAiRescheduleChoice(verified.session);
  // The current time and everything about this customer are turn-specific: sent after the store's stable knowledge.
  const sources = [...knowledge.sources.map((s) => ((s.id === "now" || backgroundIds.has(s.id) || (s.id === "knowledge-index" && deferredBackground.length)) ? { ...s, turnSpecific: true as const } : s)),
    { id: "customer", title: "對話對象", url: "", turnSpecific: true as const,
    text: verified ? (verified.customer.userId ? `已驗證的本店會員：${verified.customer.name}。` : `${STORE_AI_NOTIFICATION_ONLY_MEMBER}${verified.customer.name}。`) + (habits ? `\n${habits}` : "")
      : input.unverifiedNote ?? "未驗證身分（門市試聊）：不提供本人預約、權益查詢或店務變更。" },
    // Shown only when there is something remembered (an empty memory costs nothing in the request).
    ...(memories?.length || declinedKeys.length ? [{ ...storeAiMemorySource(memories ?? [], declinedKeys), url: "", turnSpecific: true as const }] : []),
    ...(choosingSlot ? [{ id: "pending-reschedule-choice", title: "改期待選時段", url: "", turnSpecific: true as const,
      text: "上一個改期時段不可用。顧客若還沒指定替代日期與 24 小時制時間（YYYY-MM-DD HH:mm），先請他選定，不自行挑選、改期或轉達門市。若已預覽了顧客親自選定的時段，可以按原有確認流程處理。" }] : []),
    ...turnContext.filter((s) => !backgroundIds.has(s.id)).map((s) => ({ ...s, url: "", turnSpecific: true as const }))];
  const steamfoot = aiModule === "steamfoot";
  const careTurn = steamfoot && channel === "LINE" && isSteamfootCareTurn(message, previousReply);
  const pendingOperation = verified?.session.pendingBooking || verified?.session.pending;
  const scope = channel === "TRIAL" || careTurn || pendingOperation || recent.at(-1)?.speaker === "user" ? "normal"
    : countReplyScope(question, previousReply, turnContext, Boolean(choosingSlot));
  const allowed = scope === "normal" ? tools : scope === "interest" ? tools.filter(t => t.name === "relay_customer_request") : [];
  const { domain, captured, fallbackText } = storeDialogueDomain({ ...knowledge, sources }, settings, knowledge.storeName, allowed, channel, steamfoot, careTurn, scope);
  if (channel !== "TRIAL") domain.turnContext = pendingOperation ? "有待確認操作，先核對顧客意圖、最新紀錄與確認條件。"
    : scope === "unresolved" ? "本輪人數缺少可核對提問；不猜活動或辦理。"
    : scope === "interest" ? (allowed.length ? "有活動人數待核對，意願不等於報名。"
      : "沒有工具可轉達人數；不得聲稱或承諾已記錄、轉達或報名。")
    : storeTurnContext(recent, turnContext, Boolean(choosingSlot));
  if (channel === "LINE" && input.activityStaffContext && !pendingOperation && !careTurn && !choosingSlot && scope === "normal") {
    domain.instructions += "\n本輪無可見門市邀約原文。舊活動需求不是本輪指涉證據；不得猜活動、日期、登記或轉達未指明的活動。有明確問題仍回答，必要時釐清。";
  }
  if (input.beforeOperation) domain.beforeOperation = input.beforeOperation;
  if (prepared?.priorUsage) domain.priorUsage = prepared.priorUsage;
  domain.promptCache = { key: storeAiPromptCacheKey(storeId), stableTtl: storeAiStableCacheTtl(recentTurns) };
  input.onAnswering?.();
  const answer = await selectBrandAiAnswer(
    question, { ...env, BRAND_AI_VERSION: "2" }, transport, input.beforeModelRequest ?? (async () => true), emptyBrandProfile,
    recent.length ? { recentConversation: recent } : undefined, domain,
  );
  const latencyMs = Date.now() - started;
  const diag = answer.diagnostics;
  const model = diag?.model ?? env.BRAND_AI_MODEL ?? "gpt-6-luna";
  // A prepare step (the image read) is one more model request of this turn: its usage is added, and an unknown part
  // makes the whole turn unknown so the cost limit charges it at the worst case.
  const completed = completedStoreWork(captured.calls);
  const publicCall = [...captured.calls].reverse().find(c => c.name === STORE_PUBLIC_LOOKUP_TOOL);
  const publicResult = publicCall ? readPublicLocationResult(publicCall.text) : null;
  const lookedUp = publicResult?.status ?? null;
  const reviewUrls = channel !== "TRIAL" && searchEnabled && publicResult ? publicKnowledgeReviewUrls(publicResult) : [];
  // Count a sourced answer only when the validated response actually cited it, not just a tool invocation.
  const publicLookup = lookedUp === "found" && !answer.knowledgeIds?.includes(STORE_PUBLIC_LOOKUP_SOURCE) ? "unused" : lookedUp;
  const reportedGap = answer.outcome === "ANSWER" && captured.gap &&
    storeAiGapOf({ gap: `${captured.gap.kind}:${captured.gap.topic}` }, [input.customer?.customer.name]) ? captured.gap : null;
  const noteUse = channel !== "TRIAL" && answer.outcome === "ANSWER" ? knowledgeNoteUse(built.sources, answer.knowledgeIds ?? [], captured.calls) : {};
  const sum = (a: number | null, b: number | null | undefined) => (prepared ? (a === null || b === null || b === undefined ? null : a + b) : a);
  const inputTokens = sum(answer.inputTokens, prepared?.inputTokens), outputTokens = sum(answer.outputTokens, prepared?.outputTokens);
  // The image read reports no cache breakdown: its input is counted as written to the 30-minute cache (never lower).
  const cache = diag?.cache || prepared?.inputTokens ? { cached: diag?.cache?.cached ?? 0, write12h: diag?.cache?.write12h ?? 0,
    write30m: (diag?.cache?.write30m ?? 0) + (prepared?.inputTokens ?? 0) } : null;
  // From here the model has answered (and its store work, if any, is committed): bookkeeping that fails must not
  // drop the answer, or the customer would get nothing while the work stays done (#1717). The row then stays
  // PENDING and is reserved at the worst case like any in-flight turn; the failure is logged with codes only.
  const saveLog = async (db: Pick<typeof prisma, "storeAiTrialLog">, publicSearchMicros: number, publicSearchUsage?: PublicSearchUsage | null) => db.storeAiTrialLog.update({
    where: { id: logId },
    data: {
      outcome: answer.outcome, model, attempts: (diag?.attempts ?? 0) + (prepared?.modelRequests ?? (prepared ? 1 : 0)), inputTokens, outputTokens, latencyMs,
      // Diagnostics contain no message, answer or model draft text. Review pointers are public URLs.
      diagnostics: diag ? { ...(publicSearchMicros > 0 ? { publicSearchMicros } : {}), ...(publicSearchUsage ? { publicSearchUsage } : {}), ...(input.customerLimit ? { requester: input.customerLimit.key } : {}),
        ...(input.imageLimit ? { image: true } : {}), ...(prepared?.diagnostics ?? {}),
        // E: completed store work this turn, from the tools' own success results (counts only).
        ...(Object.keys(completed).length ? { completed } : {}), route: diag.route, failures: diag.failures.map((f) => ({ attempt: f.attempt, stage: f.stage, code: f.code })),
        requests: diag.requests ?? diag.attempts, ...(diag.maxInputBytes ? { maxInputBytes: diag.maxInputBytes } : {}),
        ...(diag.operationUncertain ? { operationUncertain: true } : {}),
        ...(diag.timing ? { timing: diag.timing } : {}), ...(diag.budget ? { budget: diag.budget } : {}), ...(diag.degraded ? { degraded: diag.degraded } : {}),
        ...(diag.tools?.length ? { tools: diag.tools } : {}), ...(diag.partialTools ? { partialTools: diag.partialTools } : {}),
        ...(diag.reasoning ? { reasoning: diag.reasoning } : {}), ...(diag.operationHeld ? { operationHeld: true } : {}),
        ...(cache ? { cache } : {}),
        ...(diag.storeCacheProbe ? { cacheProbe: diag.storeCacheProbe } : {}),
        // M5 K5: the knowledge gap the model reported on its delivered answer (a short topic, never message text).
        // The verified customer's name never reaches it (Codex #1706): such a topic is dropped.
        ...(publicLookup ? { publicLookup } : {}),
        ...(reviewUrls.length ? { publicKnowledgeReviewUrls: reviewUrls } : {}),
        ...(Object.keys(noteUse).length ? { knowledgeNoteUse: noteUse } : {}),
        ...(reportedGap ? { gap: reportedGap, knowledgeNoteRevisions: knowledgeNoteRevisions(built.sources) } : {}) } : undefined,
    },
  });
  let meteredSearchMicros = 0;
  await (searchEnabled ? database.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"store-ai-cost:" + storeId}))`;
    const row = await tx.storeAiTrialLog.findUnique({ where: { id: logId }, select: { diagnostics: true } });
    meteredSearchMicros = publicSearchMicrosOf(row?.diagnostics);
    // If diagnostics are absent, Prisma's undefined leaves the durable search charge untouched.
    await saveLog(tx, meteredSearchMicros, publicSearchUsageOf(row?.diagnostics));
  }) : saveLog(database, 0)).catch((error: unknown) => {
    console.error(JSON.stringify({ event: "store_ai_trial_log_not_saved", storeId: input.storeId, outcome: answer.outcome,
      code: error instanceof Error ? error.message.slice(0, 40) : "UNKNOWN" }));
  });
  // A turn that did not produce a validated answer is logged with codes and numbers only (no message or answer
  // text), so a fallback reply can be traced from the deployment logs without the database.
  if (answer.outcome !== "ANSWER" && answer.outcome !== "WAIT") console.warn(JSON.stringify({ event: "store_ai_turn_not_answered", storeId: input.storeId,
    outcome: answer.outcome, route: diag?.route ?? null, codes: diag?.failures.map((f) => f.code) ?? [], requests: diag?.requests ?? diag?.attempts ?? 0,
    tools: diag?.tools?.map((t) => t.name) ?? [], maxInputBytes: diag?.maxInputBytes ?? null, timing: diag?.timing, latencyMs }));
  const timedOutBeforeTools = answer.outcome === "ERROR" && diag?.timing?.deadlineAt
    && !diag.tools?.length && !captured.wrote && !captured.calls.length && !answer.partial?.length
    && !["tool", "operationCheck"].includes(diag.timing.deadlineAt);
  const timeoutReply = allowed.some(t => t.name === "request_human_support")
    ? "抱歉，剛才回覆逾時了。請再傳一次問題，或回覆「找真人」讓門市協助。"
    : "抱歉，剛才回覆逾時了。請再傳一次問題，或直接聯繫門市。";
  const unknownReply = [...(answer.partial ?? []),
    "有一項操作還無法確認是否完成。請先查看紀錄或聯繫門市確認，避免重複操作。"].join("\n");
  const permission = answer.outcome === "ANSWER" ? simulatedActionPermission(captured.simulatedAction, settings) : null;
  const modelCost = inputTokens === null ? null : estimateBrandAiMicros(model, inputTokens, outputTokens ?? 0, cache);
  return {
    logId,
    outcome: answer.outcome,
    // Without a validated answer, report what the tools actually did (never the brand AI's generic reply).
    // A wait sends nothing: never a fallback sentence.
    text: answer.outcome === "ANSWER" ? answer.text : answer.outcome === "WAIT" ? "" : diag?.operationUncertain ? unknownReply
      : timedOutBeforeTools ? timeoutReply : fallbackText(answer.partial),
    simulated: permission ? { action: captured.simulatedAction, ...permission } : null,
    lookups: (diag?.tools ?? []).filter((t) => t.ok && t.name.startsWith("get_")).map((t) => t.name),
    // Any committed write this turn (not only what the daily report counts), so its result is never held back.
    ...(diag?.operationUncertain || captured.wrote || Object.keys(completed).length ? { workDone: true } : {}),
    usage: {
      model, attempts: (diag?.attempts ?? 0) + (prepared?.modelRequests ?? (prepared ? 1 : 0)), inputTokens, outputTokens, latencyMs,
      estimatedMicros: modelCost === null ? null : modelCost + meteredSearchMicros,
    },
    // Only the store's trial page shows today's usage; a LINE answer is never dropped for it.
    today: { ...(await todayUsage(storeId, database).catch((error: unknown) => {
      if (channel === "TRIAL") throw error;
      return { turns: 0, estimatedMicros: 0 };
    })), limit },
  };
}

export async function readStoreAiTrialToday(storeId: string, env: BrandAiEnv = process.env, database = prisma) {
  return { ...(await todayUsage(storeId, database)), limit: storeAiTrialDailyLimit(env) };
}
