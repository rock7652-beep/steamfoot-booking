import "server-only";
import { prisma } from "@/lib/db";
import { dayRange, todayRange, toLocalDateStr } from "@/lib/date-utils";
import { estimateBrandAiMicros } from "@/server/services/brand-ai-pricing";
import { brandAiUnsentReason, type BrandAiUnsentReason } from "./brand-ai-failure-reasons";

/**
 * HQ usage of the brand LINE AI, computed only from BrandAiReplyLog.
 * createdAt is a UTC TIMESTAMP without zone (Prisma default), so it is converted
 * explicitly; model/repair start columns are timestamptz.
 * Model calls are counted by their start timestamps (the same rule as the daily
 * service limit); outcomes, tokens and latency by the event's createdAt.
 * The log stores no LINE user id, so unique customers cannot be counted.
 */
export type BrandAiUsage = {
  events: number;
  firstCalls: number;
  repairCalls: number;
  answered: number;
  handoff: number;
  errored: number;
  /** Events that ended before any model call (capacity, session or config stop). */
  noModelCall: number;
  /** ANSWER sent with at least one recorded validation/delivery failure. */
  repairedAnswers: number;
  inputTokens: number;
  outputTokens: number;
  latency: { avgMs: number | null; p50Ms: number | null; p90Ms: number | null };
  estimatedMicros: number;
  unpricedEvents: number;
  byModel: { model: string; events: number; inputTokens: number; outputTokens: number; estimatedMicros: number | null }[];
  byDay: { date: string; calls: number; answered: number; failed: number; estimatedMicros: number; unpricedEvents: number }[];
};

export { BRAND_AI_USAGE_MAX_RANGE_DAYS } from "./brand-ai-limits";

const n = (value: bigint | number | null | undefined) => Number(value ?? 0);
/** Summed cache breakdown of a usage row (diagnostics.cache); rows without any keep the ordinary input price. */
const cacheOf = (row: { cached: bigint | null; write30m: bigint | null; write12h: bigint | null }) =>
  ({ cached: n(row.cached), write30m: n(row.write30m), write12h: n(row.write12h) });

export async function getBrandAiUsage(startDate: string, endDate: string, database = prisma): Promise<BrandAiUsage> {
  const start = dayRange(startDate).start;
  const end = dayRange(endDate).end;
  const [calls] = await database.$queryRaw<{ first: bigint; repair: bigint }[]>`
    SELECT count(*) FILTER (WHERE "modelStartedAt" >= ${start}::timestamptz AND "modelStartedAt" <= ${end}::timestamptz) AS first,
           count(*) FILTER (WHERE "repairStartedAt" >= ${start}::timestamptz AND "repairStartedAt" <= ${end}::timestamptz) AS repair
    FROM "BrandAiReplyLog"
    WHERE ("modelStartedAt" >= ${start}::timestamptz AND "modelStartedAt" <= ${end}::timestamptz)
       OR ("repairStartedAt" >= ${start}::timestamptz AND "repairStartedAt" <= ${end}::timestamptz)`;
  const [summary] = await database.$queryRaw<{
    events: bigint; answered: bigint; handoff: bigint; errored: bigint; no_model: bigint; repaired: bigint;
    input_tokens: bigint | null; output_tokens: bigint | null;
    avg_ms: number | null; p50_ms: number | null; p90_ms: number | null;
  }[]>`
    SELECT count(*) AS events,
           count(*) FILTER (WHERE outcome = 'ANSWER') AS answered,
           count(*) FILTER (WHERE outcome = 'HANDOFF') AS handoff,
           count(*) FILTER (WHERE outcome = 'ERROR') AS errored,
           count(*) FILTER (WHERE "modelStartedAt" IS NULL) AS no_model,
           count(*) FILTER (WHERE outcome = 'ANSWER' AND diagnostics->>'route' = 'repaired') AS repaired,
           sum("inputTokens") AS input_tokens,
           sum("outputTokens") AS output_tokens,
           avg("latencyMs") FILTER (WHERE outcome = 'ANSWER') AS avg_ms,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY "latencyMs") FILTER (WHERE outcome = 'ANSWER') AS p50_ms,
           percentile_cont(0.9) WITHIN GROUP (ORDER BY "latencyMs") FILTER (WHERE outcome = 'ANSWER') AS p90_ms
    FROM "BrandAiReplyLog"
    WHERE ("createdAt" AT TIME ZONE 'UTC') >= ${start}::timestamptz AND ("createdAt" AT TIME ZONE 'UTC') <= ${end}::timestamptz`;
  // Cache reads and writes (diagnostics.cache) are priced as billed; rows without them at the ordinary input price.
  const models = await database.$queryRaw<{ model: string | null; events: bigint; input_tokens: bigint | null; output_tokens: bigint | null; cached: bigint | null; write30m: bigint | null; write12h: bigint | null }[]>`
    SELECT diagnostics->>'model' AS model, count(*) AS events,
           sum("inputTokens") AS input_tokens, sum("outputTokens") AS output_tokens,
           sum((diagnostics->'cache'->>'cached')::bigint) AS cached, sum((diagnostics->'cache'->>'write30m')::bigint) AS write30m,
           sum((diagnostics->'cache'->>'write12h')::bigint) AS write12h
    FROM "BrandAiReplyLog"
    WHERE ("createdAt" AT TIME ZONE 'UTC') >= ${start}::timestamptz AND ("createdAt" AT TIME ZONE 'UTC') <= ${end}::timestamptz AND "modelStartedAt" IS NOT NULL
    GROUP BY 1 ORDER BY 2 DESC`;
  // Outcomes/tokens belong to the event's day; calls belong to each call's own
  // start day (same rule as the headline counters and the daily service limit).
  const days = await database.$queryRaw<{ date: string; model: string | null; answered: bigint; failed: bigint; input_tokens: bigint | null; output_tokens: bigint | null; cached: bigint | null; write30m: bigint | null; write12h: bigint | null }[]>`
    SELECT to_char((("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Taipei')::date, 'YYYY-MM-DD') AS date,
           diagnostics->>'model' AS model,
           count(*) FILTER (WHERE outcome = 'ANSWER') AS answered,
           count(*) FILTER (WHERE outcome <> 'ANSWER') AS failed,
           sum("inputTokens") AS input_tokens, sum("outputTokens") AS output_tokens,
           sum((diagnostics->'cache'->>'cached')::bigint) AS cached, sum((diagnostics->'cache'->>'write30m')::bigint) AS write30m,
           sum((diagnostics->'cache'->>'write12h')::bigint) AS write12h
    FROM "BrandAiReplyLog"
    WHERE ("createdAt" AT TIME ZONE 'UTC') >= ${start}::timestamptz AND ("createdAt" AT TIME ZONE 'UTC') <= ${end}::timestamptz
    GROUP BY 1, 2`;
  const dayCalls = await database.$queryRaw<{ date: string; calls: bigint }[]>`
    SELECT to_char((at AT TIME ZONE 'Asia/Taipei')::date, 'YYYY-MM-DD') AS date, count(*) AS calls
    FROM (
      SELECT "modelStartedAt" AS at FROM "BrandAiReplyLog" WHERE "modelStartedAt" >= ${start}::timestamptz AND "modelStartedAt" <= ${end}::timestamptz
      UNION ALL
      SELECT "repairStartedAt" FROM "BrandAiReplyLog" WHERE "repairStartedAt" >= ${start}::timestamptz AND "repairStartedAt" <= ${end}::timestamptz
    ) AS started
    GROUP BY 1`;

  const byModel = models.map((row) => {
    const model = row.model ?? "未記錄";
    const inputTokens = n(row.input_tokens), outputTokens = n(row.output_tokens);
    return { model, events: n(row.events), inputTokens, outputTokens,
      estimatedMicros: row.model ? estimateBrandAiMicros(row.model, inputTokens, outputTokens, cacheOf(row)) : null };
  });
  const dayMap = new Map<string, BrandAiUsage["byDay"][number]>();
  const dayOf = (date: string) => {
    const day = dayMap.get(date) ?? { date, calls: 0, answered: 0, failed: 0, estimatedMicros: 0, unpricedEvents: 0 };
    dayMap.set(date, day);
    return day;
  };
  for (const row of dayCalls) dayOf(row.date).calls += n(row.calls);
  for (const row of days) {
    const day = dayOf(row.date);
    day.answered += n(row.answered); day.failed += n(row.failed);
    const micros = row.model ? estimateBrandAiMicros(row.model, n(row.input_tokens), n(row.output_tokens), cacheOf(row)) : null;
    if (micros === null) day.unpricedEvents += n(row.answered) + n(row.failed);
    day.estimatedMicros += micros ?? 0;
  }
  const round = (v: number | null) => (v === null ? null : Math.round(Number(v)));
  return {
    events: n(summary?.events),
    firstCalls: n(calls?.first),
    repairCalls: n(calls?.repair),
    answered: n(summary?.answered),
    handoff: n(summary?.handoff),
    errored: n(summary?.errored),
    noModelCall: n(summary?.no_model),
    repairedAnswers: n(summary?.repaired),
    inputTokens: n(summary?.input_tokens),
    outputTokens: n(summary?.output_tokens),
    latency: { avgMs: round(summary?.avg_ms ?? null), p50Ms: round(summary?.p50_ms ?? null), p90Ms: round(summary?.p90_ms ?? null) },
    estimatedMicros: byModel.reduce((sum, row) => sum + (row.estimatedMicros ?? 0), 0),
    unpricedEvents: byModel.filter((row) => row.estimatedMicros === null).reduce((sum, row) => sum + row.events, 0),
    byModel,
    byDay: [...dayMap.values()].sort((a, b) => b.date.localeCompare(a.date)),
  };
}

/** Live service facts for the status row: today's calls vs the daily limit and open leases. */
export async function getBrandAiLiveStatus(database = prisma) {
  const today = todayRange();
  const [row] = await database.$queryRaw<{ today_calls: bigint; leases: bigint; last_answer: Date | null }[]>`
    SELECT (SELECT count(*) FROM "BrandAiReplyLog" WHERE "modelStartedAt" >= ${today.start}::timestamptz AND "modelStartedAt" <= ${today.end}::timestamptz)
         + (SELECT count(*) FROM "BrandAiReplyLog" WHERE "repairStartedAt" >= ${today.start}::timestamptz AND "repairStartedAt" <= ${today.end}::timestamptz) AS today_calls,
           (SELECT count(*) FROM "BrandAiReplyLog" WHERE "modelLeaseUntil" > now()) AS leases,
           (SELECT max("createdAt") FROM "BrandAiReplyLog" WHERE outcome = 'ANSWER') AS last_answer`;
  return { todayCalls: n(row?.today_calls), activeLeases: n(row?.leases), lastAnswerAt: row?.last_answer ?? null };
}

/** Messages without a successful AI answer (outcome ERROR), with owner-facing reasons. */
export async function getBrandAiUnsent(startDate: string, endDate: string, database = prisma) {
  const start = dayRange(startDate).start;
  const end = dayRange(endDate).end;
  // Totals cover the whole range; only the recent list is limited.
  const groups = await database.$queryRaw<{ model_started: boolean; stage: string | null; code: string | null; count: bigint }[]>`
    SELECT "modelStartedAt" IS NOT NULL AS model_started,
           diagnostics->'failures'->-1->>'stage' AS stage,
           diagnostics->'failures'->-1->>'code' AS code,
           count(*) AS count
    FROM "BrandAiReplyLog"
    WHERE outcome = 'ERROR'
      AND ("createdAt" AT TIME ZONE 'UTC') >= ${start}::timestamptz AND ("createdAt" AT TIME ZONE 'UTC') <= ${end}::timestamptz
    GROUP BY 1, 2, 3`;
  const recentRows = await database.$queryRaw<{ at: Date; model_started: boolean; stage: string | null; code: string | null }[]>`
    SELECT ("createdAt" AT TIME ZONE 'UTC') AS at,
           "modelStartedAt" IS NOT NULL AS model_started,
           diagnostics->'failures'->-1->>'stage' AS stage,
           diagnostics->'failures'->-1->>'code' AS code
    FROM "BrandAiReplyLog"
    WHERE outcome = 'ERROR'
      AND ("createdAt" AT TIME ZONE 'UTC') >= ${start}::timestamptz AND ("createdAt" AT TIME ZONE 'UTC') <= ${end}::timestamptz
    ORDER BY "createdAt" DESC
    LIMIT 10`;
  const reason = (row: { model_started: boolean; stage: string | null; code: string | null }) =>
    brandAiUnsentReason({ modelStarted: row.model_started, stage: row.stage, code: row.code });
  const counts = new Map<BrandAiUnsentReason, number>();
  for (const row of groups) counts.set(reason(row), (counts.get(reason(row)) ?? 0) + n(row.count));
  return {
    total: [...counts.values()].reduce((sum, count) => sum + count, 0),
    byReason: [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ reason: key, count })),
    recent: recentRows.map((row) => ({ at: row.at, reason: reason(row) })),
  };
}
export type BrandAiUnsent = Awaited<ReturnType<typeof getBrandAiUnsent>>;

/**
 * Store AI usage per store and channel (HQ only), separate from the brand LINE log: the model and reasoning level each
 * turn used, cache reads and writes, and the list-price estimate (cache reads and writes priced as billed).
 */
export async function getStoreAiTrialUsage(startDate: string, endDate: string, database = prisma) {
  const start = dayRange(startDate).start;
  const end = dayRange(endDate).end;
  const rows = await database.$queryRaw<{ store_id: string; store: string; channel: string; model: string | null; reasoning: string | null; turns: bigint; calls: bigint;
    input_tokens: bigint | null; output_tokens: bigint | null; cached: bigint | null; write30m: bigint | null; write12h: bigint | null;
    search_micros: bigint | null; search_attempts: bigint; search_input: bigint | null; search_output: bigint | null }[]>`
    SELECT s.id AS store_id, s.name AS store, l.channel, l.model, l.diagnostics->>'reasoning' AS reasoning, count(*) AS turns,
           -- Paid requests include tool follow-ups; older rows only have attempts.
           sum(COALESCE((l.diagnostics->>'requests')::int, l.attempts)) AS calls,
           -- Search is an independent model request, not another customer turn. Unknown usage is reserved, not fabricated.
           count(*) FILTER (WHERE jsonb_typeof(l.diagnostics->'publicSearchUsage') = 'object') AS search_attempts,
           sum((l.diagnostics->'publicSearchUsage'->>'inputTokens')::bigint) AS search_input,
           sum((l.diagnostics->'publicSearchUsage'->>'outputTokens')::bigint) AS search_output,
           sum(CASE WHEN jsonb_typeof(l.diagnostics->'publicSearchMicros') = 'number' THEN
             GREATEST(0, CEIL((l.diagnostics->>'publicSearchMicros')::numeric)) ELSE 0 END)::bigint AS search_micros,
           sum(l."inputTokens") AS input_tokens, sum(l."outputTokens") AS output_tokens,
           sum((l.diagnostics->'cache'->>'cached')::bigint) AS cached, sum((l.diagnostics->'cache'->>'write30m')::bigint) AS write30m,
           sum((l.diagnostics->'cache'->>'write12h')::bigint) AS write12h
    FROM "StoreAiTrialLog" l JOIN "Store" s ON s.id = l."storeId"
    WHERE l."createdAt" >= ${start}::timestamptz AND l."createdAt" <= ${end}::timestamptz
    GROUP BY 1, 2, 3, 4, 5`;
  // Keyed by store id: store names are not unique; the name is only the label.
  type Item = { storeId: string; store: string; channel: string; models: string[]; turns: number; calls: number; inputTokens: number; outputTokens: number;
    cachedTokens: number; cacheWriteTokens: number; estimatedMicros: number };
  const byStore = new Map<string, Item>();
  for (const row of rows) {
    const key = `${row.store_id}\0${row.channel}`;
    const item = byStore.get(key) ?? { storeId: row.store_id, store: row.store, channel: row.channel, models: [], turns: 0, calls: 0, inputTokens: 0, outputTokens: 0,
      cachedTokens: 0, cacheWriteTokens: 0, estimatedMicros: 0 };
    const model = `${row.model ?? "未記錄"}${row.reasoning ? `（${row.reasoning}）` : ""}`;
    if (!item.models.includes(model)) item.models.push(model);
    if (n(row.search_micros) > 0) {
      const label = n(row.search_attempts) ? "gpt-5.4-mini（公開查詢）" : "gpt-5.4-mini（公開查詢預留）";
      if (!item.models.includes(label)) item.models.push(label);
    }
    item.turns += n(row.turns); item.calls += n(row.calls) + n(row.search_attempts);
    item.inputTokens += n(row.input_tokens) + n(row.search_input); item.outputTokens += n(row.output_tokens) + n(row.search_output);
    item.cachedTokens += n(row.cached); item.cacheWriteTokens += n(row.write30m) + n(row.write12h);
    item.estimatedMicros += ((row.model && estimateBrandAiMicros(row.model, n(row.input_tokens), n(row.output_tokens), cacheOf(row))) || 0) + n(row.search_micros);
    byStore.set(key, item);
  }
  return [...byStore.values()].sort((a, b) => b.estimatedMicros - a.estimatedMicros);
}

/**
 * Each store's store AI spend today (Taiwan day, every channel) against the per-store daily cap the store AI enforces
 * (aiOperatingPolicy().storeDailyCostMicros): finished dialogue turns at list price, cache included; all durable public
 * search charges/reservations (even if the main turn is pending). The cap also reserves in-flight dialogue costs.
 */
export async function getStoreAiDailyBudget(database = prisma, now = new Date()) {
  const today = dayRange(toLocalDateStr(now));
  const rows = await database.$queryRaw<{ store_id: string; store: string; model: string | null; input_tokens: bigint | null; output_tokens: bigint | null;
    cached: bigint | null; write30m: bigint | null; write12h: bigint | null; search_micros: bigint | null }[]>`
    SELECT s.id AS store_id, s.name AS store, l.model, sum(l."inputTokens") FILTER (WHERE l.outcome <> 'PENDING') AS input_tokens, sum(l."outputTokens") FILTER (WHERE l.outcome <> 'PENDING') AS output_tokens,
           sum((l.diagnostics->'cache'->>'cached')::bigint) FILTER (WHERE l.outcome <> 'PENDING') AS cached, sum((l.diagnostics->'cache'->>'write30m')::bigint) FILTER (WHERE l.outcome <> 'PENDING') AS write30m,
           sum((l.diagnostics->'cache'->>'write12h')::bigint) FILTER (WHERE l.outcome <> 'PENDING') AS write12h,
           sum(CASE WHEN jsonb_typeof(l.diagnostics->'publicSearchMicros') = 'number' THEN
             GREATEST(0, CEIL((l.diagnostics->>'publicSearchMicros')::numeric)) ELSE 0 END)::bigint AS search_micros
    FROM "StoreAiTrialLog" l JOIN "Store" s ON s.id = l."storeId"
    WHERE l."createdAt" >= ${today.start}::timestamptz AND l."createdAt" <= ${today.end}::timestamptz AND (l.outcome <> 'PENDING' OR l.diagnostics ? 'publicSearchMicros')
    GROUP BY 1, 2, 3`;
  // Per store id, as the cap is enforced (store names are not unique).
  const spent = new Map<string, { storeId: string; store: string; micros: number }>();
  for (const row of rows) {
    const item = spent.get(row.store_id) ?? { storeId: row.store_id, store: row.store, micros: 0 };
    item.micros += ((row.model && estimateBrandAiMicros(row.model, n(row.input_tokens), n(row.output_tokens), cacheOf(row))) || 0) + n(row.search_micros);
    spent.set(row.store_id, item);
  }
  const { aiOperatingPolicy } = await import("@/server/services/ai-operating-policy");
  return { limitMicros: aiOperatingPolicy().storeDailyCostMicros,
    stores: [...spent.values()].sort((a, b) => b.micros - a.micros) };
}
export type StoreAiDailyBudget = Awaited<ReturnType<typeof getStoreAiDailyBudget>>;
export type StoreAiTrialUsage = Awaited<ReturnType<typeof getStoreAiTrialUsage>>;
