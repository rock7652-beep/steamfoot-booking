import { expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/line-delivery-pause", () => ({ isSystemLineDeliveryPaused: () => false }));
vi.mock("@/lib/runtime-env", () => ({ isPreviewExternalIntegrationBlocked: () => false }));
vi.mock("@/lib/line-config", () => ({ getSteamButlerLineAccessToken: () => "synthetic" }));
import { brandAiDeploymentStatus, brandAiServiceState, readBrandAiHqSwitch } from "@/server/services/brand-ai-control";
import { estimateBrandAiMicros } from "@/server/services/brand-ai-pricing";

const live = brandAiDeploymentStatus({ BRAND_AI_ENABLED: "1", BRAND_AI_AUDIENCE: "public", BRAND_AI_DAILY_CALL_LIMIT: "2000", BRAND_AI_CONCURRENCY: "5" });

it("reports the deployment facts without secrets", () => {
  expect(live).toEqual({ deploymentEnabled: true, deliveryBlocked: false, audience: "public", model: "gpt-6-luna",
    limits: { daily: 2000, concurrency: 5, sessionTurns: 40 } });
  expect(JSON.stringify(brandAiDeploymentStatus({ BRAND_AI_ENABLED: "1", OPENAI_API_KEY: "sk-secret", BRAND_AI_ALLOWED_LINE_USER_IDS: "Uabc" }))).not.toMatch(/sk-secret|Uabc/);
});

it("lets the deployment stop win over the HQ switch", () => {
  const stopped = { ...live, deploymentEnabled: false };
  expect(brandAiServiceState(stopped, "enabled")).toBe("DEPLOYMENT_STOPPED");
  expect(brandAiServiceState(live, "disabled")).toBe("HQ_STOPPED");
  expect(brandAiServiceState(live, "unavailable")).toBe("UNKNOWN");
  expect(brandAiServiceState({ ...live, deliveryBlocked: true }, "enabled")).toBe("DELIVERY_BLOCKED");
  expect(brandAiServiceState(live, "enabled")).toBe("SERVING");
});

it("fails closed on read errors but keeps pre-migration behaviour", async () => {
  const db = (impl: () => Promise<unknown>) => ({ brandAiControl: { findUnique: vi.fn(impl) } }) as never;
  expect(await readBrandAiHqSwitch(db(async () => null))).toBe("enabled");
  expect(await readBrandAiHqSwitch(db(async () => ({ enabled: false })))).toBe("disabled");
  expect(await readBrandAiHqSwitch(db(async () => { throw Object.assign(Error(), { code: "P2021" }); }))).toBe("enabled");
  expect(await readBrandAiHqSwitch(db(async () => { throw Error("timeout"); }))).toBe("unavailable");
});

it("estimates cost from list prices and refuses unknown models", () => {
  expect(estimateBrandAiMicros("gpt-6-luna", 4118, 232)).toBeCloseTo(527.8);
  expect(estimateBrandAiMicros("unknown", 1, 1)).toBeNull();
});

it("explains unsent messages in owner terms from stored stage/code only", async () => {
  const { brandAiUnsentReason } = await import("@/server/queries/brand-ai-failure-reasons");
  expect(brandAiUnsentReason({ modelStarted: true, stage: "delivery", code: "LINE_SEND_FAILED" })).toBe("line");
  expect(brandAiUnsentReason({ modelStarted: true, stage: "validation", code: "UNAPPROVED_PRICE" })).toBe("validation");
  expect(brandAiUnsentReason({ modelStarted: true, stage: "budget", code: "DEADLINE" })).toBe("provider");
  expect(brandAiUnsentReason({ modelStarted: true, stage: "transport", code: "HTTP_429" })).toBe("provider");
  expect(brandAiUnsentReason({ modelStarted: false, stage: null, code: null })).toBe("protection");
  expect(brandAiUnsentReason({ modelStarted: true, stage: null, code: null })).toBe("unknown");
});
