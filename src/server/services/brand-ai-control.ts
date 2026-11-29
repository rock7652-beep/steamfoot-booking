import "server-only";
import { prisma } from "@/lib/db";
import { isSystemLineDeliveryPaused } from "@/lib/line-delivery-pause";
import { isPreviewExternalIntegrationBlocked } from "@/lib/runtime-env";
import { getSteamButlerLineAccessToken } from "@/lib/line-config";
import type { BrandAiEnv } from "./brand-ai-provider";

// Service-wide cost and abnormal-traffic protection. Invalid values fall back to
// the conservative acceptance defaults (20 calls/day, 1 concurrent call).
export function brandAiServiceLimits(env: BrandAiEnv) {
  const int = (value: string | undefined, fallback: number, max: number) =>
    value !== undefined && /^[1-9]\d*$/.test(value) && Number(value) <= max ? Number(value) : fallback;
  return {
    daily: int(env.BRAND_AI_DAILY_CALL_LIMIT, 20, 100_000),
    concurrency: int(env.BRAND_AI_CONCURRENCY, 1, 20),
    // One customer cannot exhaust the shared daily ceiling; normal use never
    // reaches this many answers within one 30-minute session.
    sessionTurns: int(env.BRAND_AI_SESSION_TURN_LIMIT, 40, 1_000),
  };
}

/**
 * HQ runtime switch. Read on every brand LINE text event before any other DB
 * write or model call, so turning it off takes effect without redeploying.
 *  - "enabled": no row yet (default) or HQ left it on.
 *  - "disabled": HQ turned the service off.
 *  - "unavailable": the switch could not be read; the caller fails closed.
 * A missing table (code deployed before the additive migration) keeps the
 * pre-existing deployment-only behaviour, because HQ could not have stopped it.
 */
export type BrandAiHqSwitch = "enabled" | "disabled" | "unavailable";
type ControlDb = Pick<typeof prisma, "brandAiControl">;

export async function readBrandAiHqSwitch(database: ControlDb = prisma): Promise<BrandAiHqSwitch> {
  try {
    const row = await database.brandAiControl.findUnique({ where: { id: "brand" }, select: { enabled: true } });
    return row && !row.enabled ? "disabled" : "enabled";
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
    return code === "P2021" ? "enabled" : "unavailable";
  }
}

export type BrandAiDeploymentStatus = {
  /** BRAND_AI_ENABLED=1 on the deployment (the Vercel-level emergency stop). */
  deploymentEnabled: boolean;
  /** System LINE pause, preview isolation or missing brand channel token. */
  deliveryBlocked: boolean;
  audience: "public" | "allowlist";
  model: string;
  limits: { daily: number; concurrency: number; sessionTurns: number };
};

/** Deployment facts only: never returns tokens, keys or allowlisted user ids. */
export function brandAiDeploymentStatus(env: BrandAiEnv = process.env): BrandAiDeploymentStatus {
  return {
    deploymentEnabled: env.BRAND_AI_ENABLED === "1",
    deliveryBlocked:
      isSystemLineDeliveryPaused() || isPreviewExternalIntegrationBlocked() || !getSteamButlerLineAccessToken(),
    audience: env.BRAND_AI_AUDIENCE === "public" ? "public" : "allowlist",
    model: env.BRAND_AI_MODEL || "gpt-6-luna",
    limits: brandAiServiceLimits(env),
  };
}

export type BrandAiServiceState = "SERVING" | "HQ_STOPPED" | "DEPLOYMENT_STOPPED" | "DELIVERY_BLOCKED" | "UNKNOWN";

/** Deployment stop always wins: HQ can stop the service but never re-enable over it. */
export function brandAiServiceState(deployment: BrandAiDeploymentStatus, hq: BrandAiHqSwitch): BrandAiServiceState {
  if (!deployment.deploymentEnabled) return "DEPLOYMENT_STOPPED";
  if (hq === "unavailable") return "UNKNOWN";
  if (hq === "disabled") return "HQ_STOPPED";
  if (deployment.deliveryBlocked) return "DELIVERY_BLOCKED";
  return "SERVING";
}
