import "server-only";
import {
  loadBrandMemory,
  saveBrandMemory,
  brandMemoryCurrent,
  appendBrandTurns,
  reserveBrandSessionTurn,
  type BrandMemory,
} from "./brand-ai-memory";
import type { BrandAiStage, BrandAiDiagnostics } from "./brand-ai-diagnostics";
import { prisma } from "@/lib/db";
import { isBrandRuleText } from "@/lib/line-reply-decision";
import { replySteamButlerMessage, startLineLoadingAnimation, type LineLoadingResult } from "@/lib/line";
import { selectBrandAiAnswer, type BrandAiEnv } from "./brand-ai-provider";
import { brandTurnKnowledge } from "./brand-ai-knowledge";
import { emptyBrandProfile } from "./brand-ai-dialogue";
import {
  reserveBrandAiCall,
  releaseBrandAiCall,
  claimLimitedBrandAiReply,
} from "./brand-ai-quota";
import { isSystemLineDeliveryPaused } from "@/lib/line-delivery-pause";
import { isPreviewExternalIntegrationBlocked } from "@/lib/runtime-env";
import { getSteamButlerLineAccessToken } from "@/lib/line-config";
import { brandAiServiceLimits, readBrandAiHqSwitch } from "./brand-ai-control";

export { brandAiServiceLimits };

type Input = {
  verifiedBrandChannel?: boolean;
  webhookEventId?: string;
  userId?: string;
  sourceType?: string;
  replyToken?: string;
  text: string;
};
type Log = (
  event: string,
  fields?: Record<string, string | number | null>,
) => void;

export async function handleBrandAiText(
  input: Input,
  log: Log,
  {
    env = process.env,
    transport = fetch,
    database = prisma,
    loading: startLoading = startLineLoadingAnimation,
  }: {
    env?: BrandAiEnv;
    transport?: typeof fetch;
    database?: typeof prisma;
    /** Shared LINE loading animation (tests inject it). */
    loading?: typeof startLineLoadingAnimation;
  } = {},
) {
  // Default off. No DB read/write, provider call or reply for anyone else.
  const safe = () =>
    env.BRAND_AI_ENABLED === "1" &&
    input.sourceType === "user" &&
    Boolean(input.userId && input.replyToken) &&
    (env.BRAND_AI_AUDIENCE === "public" ||
      (env.BRAND_AI_ALLOWED_LINE_USER_IDS ?? "")
        .split(",")
        .map((id) => id.trim())
        .includes(input.userId!)) &&
    !isSystemLineDeliveryPaused() &&
    !isPreviewExternalIntegrationBlocked() &&
    Boolean(getSteamButlerLineAccessToken());
  if (!safe()) return;
  // A brand rule text has its own reply (shared LINE reply decision); the AI never adds a second one.
  if (isBrandRuleText(input.text)) return;
  // HQ runtime switch, read before any write or model call. Off/unreadable means
  // no AI reply; the brand menu command and all store LINE flows are unaffected.
  const hqSwitch = await readBrandAiHqSwitch(database);
  if (hqSwitch !== "enabled") {
    if (hqSwitch === "unavailable")
      log("brand_ai_control_unavailable", { outcome: "ERROR", code: "CONTROL_UNAVAILABLE", stage: "configuration" });
    return;
  }
  let managerScope: string | undefined;
  if (input.verifiedBrandChannel) {
    const {parseControl} = await import("@/lib/brand-manager-policy");
    const control = parseControl(input.text);
    try {
      const {managerTurn} = await import("./brand-manager-link");
      const turn = await managerTurn(input.userId!,control);
      if (turn.reply) {
        if (safe() && await readBrandAiHqSwitch(database)==="enabled")
          await replySteamButlerMessage(input.replyToken!,[turn.reply],{format:"native-text"});
        return;
      }
      managerScope = turn.scope;
    } catch {
      // Never forward a code or mix a private conversation into public memory on failure.
      log("brand_manager_unavailable",{stage:"memory"});
      return;
    }
  }
  const serviceLimits = brandAiServiceLimits(env);
  const sessionTurnLimit = serviceLimits.sessionTurns;
  const webhookEventId = input.webhookEventId;
  if (!webhookEventId || webhookEventId.length > 200) {
    log("brand_ai_event_invalid", {
      outcome: "ERROR",
      code: "EVENT_INVALID",
      stage: "configuration",
    });
    return;
  }
  const rawCallLimit =
    env.BRAND_AI_MODEL_CALL_LIMIT ?? env.BRAND_AI_REPLY_LOG_LIMIT;
  if (
    rawCallLimit !== undefined &&
    (!/^(0|[1-9]\d*)$/.test(rawCallLimit) ||
      !Number.isSafeInteger(Number(rawCallLimit)))
  ) {
    log("brand_ai_limit_invalid", {
      code: "CALL_LIMIT_INVALID",
      stage: "configuration",
    });
    return;
  }
  const callLimit =
    rawCallLimit === undefined ? undefined : Number(rawCallLimit);
  const started = Date.now();
  try {
    // Unique key is the claim. A crash/error never releases it or retries a reply.
    const ceiling = env.BRAND_AI_REPLY_LOG_LIMIT;
    if (ceiling !== undefined) {
      if (
        !/^(0|[1-9]\d*)$/.test(ceiling) ||
        !Number.isSafeInteger(Number(ceiling))
      ) {
        log("brand_ai_limit_invalid", {
          outcome: "ERROR",
          code: "REPLY_LIMIT_INVALID",
          stage: "configuration",
        });
        return;
      }
      if (
        !(await claimLimitedBrandAiReply(
          webhookEventId,
          Number(ceiling),
          database,
        ))
      ) {
        log("brand_ai_limit_reached", {
          outcome: "ERROR",
          code: "REPLY_LIMIT_REACHED",
          stage: "budget",
        });
        return;
      }
    } else {
      await database.brandAiReplyLog.create({
        data: { webhookEventId, outcome: "ERROR" },
      });
    }
  } catch (error) {
    const duplicate =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002";
    log(duplicate ? "brand_ai_duplicate" : "brand_ai_claim_failed", {
      outcome: "ERROR",
      code: duplicate ? "DUPLICATE" : "CLAIM_WRITE_FAILED",
      stage: "storage",
    });
    return;
  }
  let reserved = false;
  let memory: BrandMemory | undefined;
  let stage: BrandAiStage = "memory";
  let diagnostic: BrandAiDiagnostics | undefined;
  try {
    if (env.BRAND_AI_VERSION === "2") {
      if (!safe()) return;
      memory = await loadBrandMemory(managerScope ?? input.userId!, database);
      if (!(await reserveBrandSessionTurn(memory, sessionTurnLimit, database))) {
        // Abnormal burst from one customer: no model call; the event stays ERROR.
        log("brand_ai_session_limit", { outcome: "ERROR", code: "SESSION_TURN_LIMIT", stage: "budget" });
        return;
      }
    }
    stage = "provider";
    // The event is claimed (not a duplicate, within limits): show LINE's native loading animation before the model.
    // Best effort, never awaited here; awaited just before the reply so it cannot arrive after the answer.
    const loading = startLoading({ steamButler: true }, input.userId!).catch((): LineLoadingResult => ({ started: false, reason: "network_error" }));
    const answer = await selectBrandAiAnswer(
      input.text,
      env,
      transport,
      async (attempt = 1) => {
        if (!safe()) return false;
        const status = memory
          ? await reserveBrandAiCall(
              webhookEventId,
              database,
              60_000,
              attempt,
              callLimit,
              serviceLimits,
            )
          : await reserveBrandAiCall(
              webhookEventId,
              database,
              30_000,
              attempt,
              callLimit,
              serviceLimits,
            );
        reserved = reserved || status === "allowed";
        if (status !== "allowed")
          log("brand_ai_capacity_rejected", { reason: status });
        return status === "allowed" && safe();
      },
      memory?.profile,
      memory?.recent?.length ? { recentConversation: memory.recent } : undefined,
    );
    diagnostic = answer.diagnostics;
    stage = "storage";
    if (reserved && !memory) {
      await releaseBrandAiCall(webhookEventId, database);
      reserved = false;
    }
    const latencyMs = Math.min(2147483647, Math.max(0, Date.now() - started));
    // A validated wait is terminal. Do not send, write a fictitious reply or change the profile.
    // All other turns stay ERROR until delivery succeeds.
    await database.brandAiReplyLog.update({
      where: { webhookEventId },
      data: {
        ...(diagnostic ? { diagnostics: diagnostic } : {}),
        ...(answer.outcome === "WAIT" ? { outcome: "WAIT" as const } : {}),
        faqId: answer.faqId,
        ...(answer.knowledgeVersion
          ? {
              knowledgeVersion: answer.knowledgeVersion,
              knowledgeIds: answer.knowledgeIds,
            }
          : {}),
        inputTokens: answer.inputTokens,
        outputTokens: answer.outputTokens,
        latencyMs,
      },
    });
    const loadingResult = await loading;
    if (answer.outcome === "WAIT") {
      log("brand_ai_result", { outcome: "WAIT", route: "wait", latencyMs });
      return;
    }
    if ((await readBrandAiHqSwitch(database)) !== "enabled") {
      log("brand_ai_suppressed", { outcome: "ERROR", code: "HQ_INACTIVE", stage: "delivery" });
      return;
    }
    if (input.verifiedBrandChannel) {
      const {managerTurn} = await import("./brand-manager-link");
      if ((await managerTurn(input.userId!,null)).scope !== managerScope) return;
    }
    if ((memory && !(await brandMemoryCurrent(memory, database))) || !safe()) {
      log("brand_ai_suppressed", {
        outcome: "ERROR",
        code: "SAFETY_OR_SESSION_STALE",
        stage: "memory",
      });
      return;
    }
    // Recheck after storage/session awaits, immediately before starting LINE delivery.
    // A valid generation can become stale while persisting its audit record.
    if (answer.knowledgeVersion && answer.knowledgeVersion !== brandTurnKnowledge(
      input.text, memory?.profile ?? emptyBrandProfile,
    ).version) {
      log("brand_ai_suppressed", {
        outcome: "ERROR", code: "KNOWLEDGE_CHANGED", stage: "delivery",
      });
      return;
    }
    stage = "delivery";
    if (!loadingResult.started) log("brand_ai_loading_not_started", { reason: loadingResult.reason, httpStatus: loadingResult.httpStatus ?? null });
    const replyText = memory && answer.outcome === "ERROR" && diagnostic?.route === "uncertain"
      ? "抱歉，這次沒能確認答案。如果還需要協助，請告訴我想完成的操作或遇到的問題。"
      : answer.text;
    const reply = await replySteamButlerMessage(
      input.replyToken!,
      [{ type: "text", text: replyText }],
      { format: "native-text", ...(memory ? { timeoutMs: 8000 } : {}) },
    );
    const outcome = reply.success ? answer.outcome : "ERROR";
    if (!reply.success && diagnostic)
      diagnostic.failures.push({
        attempt: diagnostic.attempts,
        stage: "delivery",
        code: "LINE_SEND_FAILED",
        sourceIds: answer.knowledgeIds ?? [],
      });
    stage = "storage";
    await database.brandAiReplyLog.update({
      where: { webhookEventId },
      data: { outcome, ...(diagnostic ? { diagnostics: diagnostic } : {}) },
    });
    if (memory && reply.success && answer.profile && safe()) {
      stage = "memory";
      const saved = await saveBrandMemory(memory, answer.profile, database,
        appendBrandTurns(memory.recent ?? [], input.text, replyText));
      if (!saved)
        log("brand_ai_memory_stale", {
          outcome: "ERROR",
          code: "MEMORY_STALE",
          stage: "memory",
        });
    }
    const lastFailure = diagnostic?.failures.at(-1);
    log("brand_ai_result", {
      outcome,
      faqId: answer.faqId,
      latencyMs,
      ...(diagnostic
        ? {
            attempts: diagnostic.attempts,
            route: diagnostic.route,
            code: lastFailure?.code ?? "OK",
            stage: lastFailure?.stage ?? "validation",
            sourceIds: (answer.knowledgeIds ?? []).join(","),
          }
        : {}),
    });
  } catch {
    // No exception payloads: SDK/DB/transport errors can contain private inputs.
    log("brand_ai_processing_failed", {
      outcome: "ERROR",
      code: "RUNTIME_ERROR",
      stage,
      attempts: diagnostic?.attempts ?? 0,
    });
  } finally {
    if (reserved) {
      try {
        await releaseBrandAiCall(webhookEventId, database);
      } catch {
        log("brand_ai_lease_cleanup_failed", {
          outcome: "ERROR",
          code: "LEASE_RELEASE_FAILED",
          stage: "storage",
        });
      }
    }
  }
}
