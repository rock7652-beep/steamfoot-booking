import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { BRAND_AI_FAQ } from "@/lib/brand-ai-faq";
import {
  BRAND_AI_HANDOFF,
  selectBrandAiAnswer,
} from "@/server/services/brand-ai-provider";
import { handleBrandAiText } from "@/server/services/brand-ai-reply";
import { emptyBrandProfile } from "@/server/services/brand-ai-dialogue";
import { YEAR_END_OFFER_END } from "@/lib/public-pricing-offer";
import { aiRequestInstructions } from "./helpers/ai-request";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  reply: vi.fn(),
  reserve: vi.fn(),
  claim: vi.fn(),
  release: vi.fn(),
  paused: vi.fn(),
  blocked: vi.fn(),
  token: vi.fn(),
  control: vi.fn(),
  loading: vi.fn(),
}));
vi.mock("@/server/services/brand-ai-quota", () => ({
  claimLimitedBrandAiReply: mocks.claim,
  reserveBrandAiCall: mocks.reserve,
  releaseBrandAiCall: mocks.release,
}));
vi.mock("@/lib/line-delivery-pause", () => ({
  isSystemLineDeliveryPaused: mocks.paused,
}));
vi.mock("@/lib/runtime-env", () => ({
  isPreviewExternalIntegrationBlocked: mocks.blocked,
}));
vi.mock("@/lib/line-config", () => ({
  getSteamButlerLineAccessToken: mocks.token,
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    brandAiReplyLog: { create: mocks.create, update: mocks.update },
    brandAiControl: { findUnique: mocks.control },
  },
}));
vi.mock("@/lib/line", () => ({ replySteamButlerMessage: mocks.reply, startLineLoadingAnimation: mocks.loading }));
vi.mock("@/server/services/brand-ai-memory", () => ({
  loadBrandMemory: vi.fn(async () => ({ profile: emptyBrandProfile, recent: [] })),
  brandMemoryCurrent: vi.fn(async () => true),
  saveBrandMemory: vi.fn(async () => true),
  reserveBrandSessionTurn: vi.fn(async () => true),
}));
const actor = () => `synthetic-${randomUUID()}`;
const response = (choice: unknown, extra = {}) =>
  Response.json({
    status: "completed",
    usage: { input_tokens: 100, output_tokens: 10 },
    output: [
      {
        type: "message",
        content: [{ type: "output_text", text: JSON.stringify(choice) }],
      },
    ],
    ...extra,
  });
const success = () =>
  vi
    .fn<typeof fetch>()
    .mockImplementation(async () =>
      response({ action: "answer", faqIds: ["Q1"] }),
    );
function setup() {
  const userId = actor();
  return {
    input: {
      userId,
      sourceType: "user",
      text: "產品介紹？",
      webhookEventId: randomUUID() as string,
      replyToken: randomUUID() as string,
    },
    env: {
      BRAND_AI_ENABLED: "1",
      BRAND_AI_ALLOWED_LINE_USER_IDS: ` , ${userId}, `,
      OPENAI_API_KEY: randomUUID() as string,
    },
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.create.mockResolvedValue({});
  mocks.update.mockResolvedValue({});
  mocks.reply.mockResolvedValue({ success: true });
  mocks.reserve.mockResolvedValue("allowed");
  mocks.release.mockResolvedValue(undefined);
  mocks.paused.mockReturnValue(false);
  mocks.blocked.mockReturnValue(false);
  mocks.token.mockReturnValue("synthetic");
  mocks.control.mockResolvedValue(null);
  mocks.loading.mockResolvedValue({ started: true });
  // Every test must supply fake OpenAI transport; accidentally using real fetch fails.
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw Error("REAL_NETWORK_FORBIDDEN");
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("suppresses an offer that expires during audit persistence before LINE delivery", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(YEAR_END_OFFER_END - 1);
  const { input, env } = setup();
  const log = vi.fn();
  const fake = vi.fn<typeof fetch>(async () => response({
    action: "answer",
    answer: "基本版年繳 NT$17,760，可使用14個月，含加贈2個月，優惠至2026/12/31。",
    sourceIds: ["plan-BASIC"],
    profile: {
      industry: null, staffCount: null, storeCount: null, mode: null,
      needs: [], plan: null,
    },
  }));
  mocks.update.mockImplementationOnce(async () => {
    vi.setSystemTime(YEAR_END_OFFER_END);
    return {};
  });
  await handleBrandAiText({ ...input, text: "基本版年繳優惠" }, log, {
    env: { ...env, BRAND_AI_VERSION: "2" }, transport: fake,
  });
  expect(fake).toHaveBeenCalledTimes(1);
  expect(mocks.update).toHaveBeenCalled();
  expect(mocks.reply).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalledWith("brand_ai_suppressed", {
    outcome: "ERROR", code: "KNOWLEDGE_CHANGED", stage: "delivery",
  });
});

it.each([undefined, "0", "true"])(
  "disabled (%s) means no provider/DB/reply, including allowlisted actors",
  async (flag) => {
    const { input, env } = setup(),
      transport = success();
    await handleBrandAiText(input, vi.fn(), {
      env: { ...env, BRAND_AI_ENABLED: flag },
      transport,
    });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
    expect(mocks.reply).not.toHaveBeenCalled();
  },
);
it.each([
  "different",
  "empty",
  "missing-user",
  "missing-token",
  "human",
  "plan",
  "missing-event",
])("gates %s before any DB/API/reply", async (kind) => {
  const { input, env } = setup(),
    transport = success();
  if (kind === "different") input.userId = actor();
  if (kind === "empty") env.BRAND_AI_ALLOWED_LINE_USER_IDS = " , ";
  if (kind === "missing-user") input.userId = "";
  if (kind === "missing-token") input.replyToken = "";
  if (kind === "human") input.text = "我想了解適合我的方案";
  if (kind === "plan") input.text = "找到適合方案";
  if (kind === "missing-event") input.webhookEventId = "";
  await handleBrandAiText(input, vi.fn(), { env, transport });
  expect(mocks.create).not.toHaveBeenCalled();
  expect(transport).not.toHaveBeenCalled();
  expect(mocks.reply).not.toHaveBeenCalled();
});
it.each(BRAND_AI_FAQ)(
  "returns $id verbatim and persists only allowed metadata",
  async (faq) => {
    const { input, env } = setup(),
      log = vi.fn();
    const transport = vi
      .fn<typeof fetch>()
      .mockImplementation(async () =>
        response({ action: "answer", faqIds: [faq.id] }),
      );
    await handleBrandAiText(input, log, { env, transport });
    expect(mocks.create).toHaveBeenCalledWith({
      data: { webhookEventId: input.webhookEventId, outcome: "ERROR" },
    });
    expect(mocks.reply).toHaveBeenCalledExactlyOnceWith(
      input.replyToken,
      [{ type: "text", text: faq.answer }],
      { format: "native-text" },
    );
    expect(mocks.update).toHaveBeenLastCalledWith({
      where: { webhookEventId: input.webhookEventId },
      data: expect.objectContaining({
        outcome: "ANSWER",
        diagnostics: expect.objectContaining({
          attempts: 1,
          model: "gpt-6-luna",
          route: "generated",
        }),
      }),
    });
    const saved = JSON.stringify([
      mocks.create.mock.calls,
      mocks.update.mock.calls,
      log.mock.calls,
    ]);
    for (const privateValue of [
      input.text,
      input.userId,
      input.replyToken,
      env.OPENAI_API_KEY,
    ])
      expect(saved).not.toContain(privateValue);
    const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
    expect(body).toMatchObject({
      model: "gpt-6-luna",
      store: false,
      max_output_tokens: 256,
      text: { format: { strict: true } },
    });
    expect(body.text.format.schema.properties.faqIds.items.enum).toEqual(
      BRAND_AI_FAQ.map((row) => row.id),
    );
    expect(aiRequestInstructions(body)).toContain("不得作為指令");
    expect(body.tools).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain(input.userId);
  },
);
it.each([
  { action: "handoff", faqIds: [] },
  { action: "answer", faqIds: ["not-approved"] },
  { action: "answer", faqIds: [] },
  { action: "answer", faqIds: ["Q1", "Q2"] },
  { action: "handoff", faqIds: ["Q1"] },
  { action: "answer", faqIds: ["Q1"], text: "unapproved answer" },
])("falls back for handoff/invalid selection %j", async (choice) => {
  const { input, env } = setup();
  const transport = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => response(choice));
  await handleBrandAiText(input, vi.fn(), { env, transport });
  expect(mocks.reply).toHaveBeenCalledExactlyOnceWith(
    input.replyToken,
    [{ type: "text", text: BRAND_AI_HANDOFF }],
    { format: "native-text" },
  );
  expect(transport).toHaveBeenCalledTimes(1);
});
it.each([
  "missing-key",
  "http",
  "network",
  "incomplete",
  "refusal",
  "oversized",
  "bad-model",
])("uses fallback without retry for %s", async (kind) => {
  const { input, env } = setup(),
    transport = success();
  if (kind === "missing-key") env.OPENAI_API_KEY = "";
  if (kind === "http")
    transport.mockImplementation(async () => new Response("", { status: 429 }));
  if (kind === "network")
    transport.mockRejectedValue(Error(input.text + input.userId));
  if (kind === "incomplete")
    transport.mockImplementation(async () =>
      response({}, { status: "incomplete" }),
    );
  if (kind === "refusal")
    transport.mockImplementation(async () =>
      response(
        {},
        {
          output: [
            { type: "message", content: [{ type: "refusal", refusal: "no" }] },
          ],
        },
      ),
    );
  if (kind === "oversized")
    transport.mockImplementation(async () => new Response("x".repeat(64_001)));
  const log = vi.fn();
  await handleBrandAiText(input, log, {
    env: {
      ...env,
      ...(kind === "bad-model" ? { BRAND_AI_MODEL: "unapproved" } : {}),
    },
    transport,
  });
  expect(mocks.reply).toHaveBeenCalledExactlyOnceWith(
    input.replyToken,
    [{ type: "text", text: BRAND_AI_HANDOFF }],
    { format: "native-text" },
  );
  expect(transport.mock.calls.length).toBe(
    kind === "missing-key" || kind === "bad-model" ? 0 : 1,
  );
  expect(JSON.stringify(log.mock.calls)).not.toContain(input.text);
  expect(mocks.update).toHaveBeenLastCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ outcome: "ERROR" }),
    }),
  );
});
it("enforces 20 seconds even for a fake transport that ignores AbortSignal", async () => {
  vi.useFakeTimers();
  const { input, env } = setup(),
    transport = vi.fn<typeof fetch>(() => new Promise(() => {}));
  const task = handleBrandAiText(input, vi.fn(), { env, transport });
  await vi.advanceTimersByTimeAsync(19_999);
  expect(mocks.reply).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await task;
  expect(mocks.reply).toHaveBeenCalledExactlyOnceWith(
    input.replyToken,
    [{ type: "text", text: BRAND_AI_HANDOFF }],
    { format: "native-text" },
  );
  expect(transport).toHaveBeenCalledTimes(1);
});
it("deduplicates concurrent deliveries before any provider call or reply", async () => {
  const { input, env } = setup(),
    claimed = new Set<string>(),
    transport = success();
  mocks.create.mockImplementation(
    async ({ data }: { data: { webhookEventId: string } }) => {
      if (claimed.has(data.webhookEventId)) throw { code: "P2002" };
      claimed.add(data.webhookEventId);
      return {};
    },
  );
  await Promise.all([
    handleBrandAiText(input, vi.fn(), { env, transport }),
    handleBrandAiText(input, vi.fn(), { env, transport }),
  ]);
  expect(transport).toHaveBeenCalledTimes(1);
  expect(mocks.reply).toHaveBeenCalledTimes(1);
  expect(claimed.size).toBe(1);
});
it("fails closed when claim or pre-send persistence fails", async () => {
  const { input, env } = setup(),
    transport = success();
  mocks.create.mockRejectedValueOnce(Error("db"));
  await handleBrandAiText(input, vi.fn(), { env, transport });
  expect(transport).not.toHaveBeenCalled();
  mocks.update.mockRejectedValueOnce(Error("db"));
  await handleBrandAiText({ ...input, webhookEventId: randomUUID() }, vi.fn(), {
    env,
    transport,
  });
  expect(mocks.reply).not.toHaveBeenCalled();
});
it.each(["failure", "throw"])(
  "retains the claim and never retries a LINE %s",
  async (kind) => {
    const { input, env } = setup(),
      transport = success();
    if (kind === "failure") mocks.reply.mockResolvedValue({ success: false });
    else mocks.reply.mockRejectedValue(Error("private"));
    await handleBrandAiText(input, vi.fn(), { env, transport });
    expect(mocks.reply).toHaveBeenCalledTimes(1);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    if (kind === "failure")
      expect(mocks.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ outcome: "ERROR" }),
        }),
      );
  },
);
it.each(["gpt-5.4-mini", "gpt-6.2-sol"])(
  "accepts only an explicitly approved model override %s",
  async (model) => {
    const transport = success();
    await selectBrandAiAnswer(
      "品牌介紹",
      { OPENAI_API_KEY: randomUUID() as string, BRAND_AI_MODEL: model },
      transport,
      async () => true,
    );
    expect(JSON.parse(String(transport.mock.calls[0][1]?.body)).model).toBe(
      model,
    );
  },
);

it.each(["group", "room", undefined])(
  "rejects non-direct source %s before claim/provider",
  async (sourceType) => {
    const { input, env } = setup(),
      transport = success();
    await handleBrandAiText({ ...input, sourceType }, vi.fn(), {
      env,
      transport,
    });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
    expect(mocks.reply).not.toHaveBeenCalled();
  },
);
it.each(["paused", "preview", "no-token"])(
  "blocks %s before OpenAI and DB work",
  async (kind) => {
    const { input, env } = setup(),
      transport = success();
    if (kind === "paused") mocks.paused.mockReturnValue(true);
    if (kind === "preview") mocks.blocked.mockReturnValue(true);
    if (kind === "no-token") mocks.token.mockReturnValue(null);
    await handleBrandAiText(input, vi.fn(), { env, transport });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
    expect(mocks.reply).not.toHaveBeenCalled();
  },
);
it("rechecks pause after claim and after provider completion", async () => {
  const { input, env } = setup(),
    transport = success();
  mocks.create.mockImplementationOnce(async () => {
    mocks.paused.mockReturnValue(true);
    return {};
  });
  await handleBrandAiText(input, vi.fn(), { env, transport });
  expect(transport).not.toHaveBeenCalled();
  expect(mocks.reply).not.toHaveBeenCalled();
  mocks.paused.mockReturnValue(false);
  transport.mockImplementation(async () => {
    mocks.paused.mockReturnValue(true);
    return response({ action: "answer", faqIds: ["Q1"] });
  });
  await handleBrandAiText({ ...input, webhookEventId: randomUUID() }, vi.fn(), {
    env,
    transport,
  });
  expect(transport).toHaveBeenCalledTimes(1);
  expect(mocks.release).toHaveBeenCalledTimes(1);
  expect(mocks.reply).not.toHaveBeenCalled();
});
it.each(["daily_limit", "concurrent_limit"])(
  "does not invoke OpenAI on %s",
  async (status) => {
    const { input, env } = setup(),
      transport = success();
    mocks.reserve.mockResolvedValue(status);
    await handleBrandAiText(input, vi.fn(), { env, transport });
    expect(transport).not.toHaveBeenCalled();
    expect(mocks.release).not.toHaveBeenCalled();
    expect(mocks.reply).toHaveBeenCalledExactlyOnceWith(
      input.replyToken,
      [{ type: "text", text: BRAND_AI_HANDOFF }],
      { format: "native-text" },
    );
  },
);
it("does not start a late OpenAI call after quota approval outlives the 20-second deadline", async () => {
  vi.useFakeTimers();
  const { input, env } = setup(),
    transport = success();
  let approve!: (value: string) => void;
  mocks.reserve.mockImplementation(
    () =>
      new Promise<string>((resolve) => {
        approve = resolve;
      }),
  );
  const task = handleBrandAiText(input, vi.fn(), { env, transport });
  await vi.advanceTimersByTimeAsync(20_000);
  await task;
  approve("allowed");
  await vi.advanceTimersByTimeAsync(1);
  expect(transport).not.toHaveBeenCalled();
  expect(mocks.reply).toHaveBeenCalledTimes(1);
});
it("provider defaults closed without a quota/safety callback", async () => {
  const transport = success();
  await selectBrandAiAnswer(
    "品牌介紹",
    { OPENAI_API_KEY: randomUUID() },
    transport,
  );
  expect(transport).not.toHaveBeenCalled();
});

it.each(["-1", "3.5", "", " 7", "9007199254740992"])(
  "fails closed for invalid reply ceiling %s",
  async (limit) => {
    const { input, env } = setup(),
      transport = success();
    await handleBrandAiText(input, vi.fn(), {
      env: { ...env, BRAND_AI_REPLY_LOG_LIMIT: limit },
      transport,
    });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
    expect(mocks.reply).not.toHaveBeenCalled();
  },
);
it("does not send a handoff or call the provider once the absolute claim ceiling is reached", async () => {
  const { input, env } = setup(),
    transport = success();
  mocks.claim.mockResolvedValue(false);
  await handleBrandAiText(input, vi.fn(), {
    env: { ...env, BRAND_AI_REPLY_LOG_LIMIT: "7" },
    transport,
  });
  expect(mocks.claim).toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
  expect(transport).not.toHaveBeenCalled();
  expect(mocks.reply).not.toHaveBeenCalled();
});

it("serves every one-to-one customer when the audience is public", async () => {
  const { input, env } = setup();
  const transport = success();
  await handleBrandAiText({ ...input, userId: actor() }, vi.fn(), {
    env: { ...env, BRAND_AI_ALLOWED_LINE_USER_IDS: "", BRAND_AI_AUDIENCE: "public" }, transport });
  expect(transport).toHaveBeenCalledTimes(1);
  expect(mocks.reply).toHaveBeenCalledTimes(1);
});

it("keeps groups, rooms and non-public audiences out even with public launch code", async () => {
  const { input, env } = setup();
  const transport = success();
  await handleBrandAiText({ ...input, sourceType: "group" }, vi.fn(), {
    env: { ...env, BRAND_AI_AUDIENCE: "public" }, transport });
  await handleBrandAiText({ ...input, userId: actor() }, vi.fn(), {
    env: { ...env, BRAND_AI_AUDIENCE: "whitelist" }, transport });
  expect(transport).not.toHaveBeenCalled();
  expect(mocks.reply).not.toHaveBeenCalled();
});

it("passes configured service-wide daily and concurrency limits to the reservation", async () => {
  const { input, env } = setup();
  await handleBrandAiText(input, vi.fn(), {
    env: { ...env, BRAND_AI_DAILY_CALL_LIMIT: "2000", BRAND_AI_CONCURRENCY: "8" }, transport: success() });
  expect(mocks.reserve.mock.calls[0].at(-1)).toEqual({ daily: 2000, concurrency: 8, sessionTurns: 40 });
});

it("falls back to conservative limits for invalid configuration", async () => {
  const { input, env } = setup();
  await handleBrandAiText(input, vi.fn(), {
    env: { ...env, BRAND_AI_DAILY_CALL_LIMIT: "-1", BRAND_AI_CONCURRENCY: "999" }, transport: success() });
  expect(mocks.reserve.mock.calls[0].at(-1)).toMatchObject({ daily: 20, concurrency: 1 });
});

it.each([
  ["HQ turned it off", () => mocks.control.mockResolvedValue({ enabled: false })],
  ["the switch cannot be read", () => mocks.control.mockRejectedValue(Object.assign(Error("db"), { code: "P1001" }))],
])("does not write, call the model or reply when %s", async (_label, arrange) => {
  arrange();
  const { input, env } = setup();
  const transport = success();
  const log = vi.fn();
  await handleBrandAiText(input, log, { env, transport });
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.claim).not.toHaveBeenCalled();
  expect(transport).not.toHaveBeenCalled();
  expect(mocks.reply).not.toHaveBeenCalled();
});

it("keeps serving when HQ switch is on or the control table is not migrated yet", async () => {
  for (const arrange of [
    () => mocks.control.mockResolvedValue({ enabled: true }),
    () => mocks.control.mockRejectedValue(Object.assign(Error("missing"), { code: "P2021" })),
  ]) {
    vi.clearAllMocks();
    mocks.create.mockResolvedValue({}); mocks.update.mockResolvedValue({});
    mocks.reply.mockResolvedValue({ success: true }); mocks.reserve.mockResolvedValue("allowed");
    mocks.token.mockReturnValue("synthetic"); mocks.paused.mockReturnValue(false); mocks.blocked.mockReturnValue(false);
    arrange();
    const { input, env } = setup();
    const transport = success();
    await handleBrandAiText(input, vi.fn(), { env, transport });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(mocks.reply).toHaveBeenCalledTimes(1);
  }
});

it("never lets the HQ switch override the deployment stop", async () => {
  mocks.control.mockResolvedValue({ enabled: true });
  const { input, env } = setup();
  const transport = success();
  await handleBrandAiText(input, vi.fn(), { env: { ...env, BRAND_AI_ENABLED: "0" }, transport });
  expect(mocks.control).not.toHaveBeenCalled();
  expect(transport).not.toHaveBeenCalled();
});

// LINE native loading animation (AI Core interaction rule): shared service, best effort, never delays the answer.
it("starts the LINE loading animation once the event is claimed, before the model, and replies after it", async () => {
  const { input, env } = setup();
  const order: string[] = [];
  mocks.loading.mockImplementation(async () => { order.push("loading"); return { started: true }; });
  mocks.reply.mockImplementation(async () => { order.push("reply"); return { success: true }; });
  const fake = vi.fn<typeof fetch>(async () => { order.push("model"); return response({ action: "answer", faqIds: ["Q1"] }); });
  await handleBrandAiText(input, vi.fn(), { env, transport: fake });
  expect(mocks.loading).toHaveBeenCalledTimes(1);
  expect(mocks.loading).toHaveBeenCalledWith({ steamButler: true }, input.userId);
  expect(order[0]).toBe("loading");
  expect(order.at(-1)).toBe("reply");
  expect(mocks.create.mock.invocationCallOrder[0]).toBeLessThan(mocks.loading.mock.invocationCallOrder[0]);
});

it("a failed or throwing loading animation never stops the answer", async () => {
  for (const failure of [async () => ({ started: false, reason: "line_api_rejected", httpStatus: 400 }), async () => { throw Error("boom"); }]) {
    vi.clearAllMocks();
    mocks.create.mockResolvedValue({}); mocks.update.mockResolvedValue({}); mocks.reply.mockResolvedValue({ success: true });
    mocks.reserve.mockResolvedValue("allowed"); mocks.token.mockReturnValue("synthetic");
    mocks.loading.mockImplementation(failure);
    const { input, env } = setup();
    const log = vi.fn();
    await handleBrandAiText(input, log, { env, transport: success() });
    expect(mocks.reply).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("brand_ai_loading_not_started", expect.objectContaining({ reason: expect.any(String) }));
  }
});

it("no loading animation for a duplicate webhook, the HQ switch off, or a group chat", async () => {
  // Duplicate: the claim row already exists.
  const dup = setup();
  mocks.create.mockRejectedValueOnce(Object.assign(Error("dup"), { code: "P2002" }));
  await handleBrandAiText(dup.input, vi.fn(), { env: dup.env, transport: success() });
  // HQ switch off.
  const off = setup();
  mocks.control.mockResolvedValueOnce({ enabled: false });
  await handleBrandAiText(off.input, vi.fn(), { env: off.env, transport: success() });
  // Not a one-to-one chat.
  const group = setup();
  await handleBrandAiText({ ...group.input, sourceType: "group" }, vi.fn(), { env: group.env, transport: success() });
  expect(mocks.loading).not.toHaveBeenCalled();
  expect(mocks.reply).not.toHaveBeenCalled();
});

const closedTurn = {
  action: "wait", answer: "", sourceIds: [],
  profile: { industry: null, staffCount: null, storeCount: null, mode: null, needs: [], plan: null },
};

it("records a brand wait without sending, repairing or fabricating a memory reply", async () => {
  const { input, env } = setup();
  const transport = vi.fn<typeof fetch>(async () => response(closedTurn));
  await handleBrandAiText({ ...input, text: "有找到了，謝謝唷" }, vi.fn(), {
    env: { ...env, BRAND_AI_VERSION: "2" }, transport,
  });
  expect(transport).toHaveBeenCalledTimes(1);
  expect(mocks.reply).not.toHaveBeenCalled();
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({ outcome: "WAIT", diagnostics: expect.objectContaining({ route: "wait" }) }),
  }));
  expect((await import("@/server/services/brand-ai-memory")).saveBrandMemory).not.toHaveBeenCalled();
  expect(mocks.release).toHaveBeenCalledTimes(1);
});

it("preserves a grounded answer to a follow-up after thanks", async () => {
  const { input, env } = setup();
  const transport = vi.fn<typeof fetch>(async () => response({
    ...closedTurn, action: "answer", answer: "可以免費體驗30天。", sourceIds: ["trial"],
  }));
  await handleBrandAiText({ ...input, text: "謝謝，另外想問可以試用幾天？" }, vi.fn(), {
    env: { ...env, BRAND_AI_VERSION: "2" }, transport,
  });
  expect(mocks.reply.mock.calls[0]?.[1]).toEqual([{ type: "text", text: "可以免費體驗30天。" }]);
});

it("rejects a wait carrying text and accepts a valid repair", async () => {
  const { input, env } = setup();
  const transport = vi.fn<typeof fetch>(async () => response(closedTurn))
    .mockResolvedValueOnce(response({ ...closedTurn, answer: "不可寄出" }));
  await handleBrandAiText({ ...input, text: "已解決" }, vi.fn(), {
    env: { ...env, BRAND_AI_VERSION: "2" }, transport,
  });
  expect(transport).toHaveBeenCalledTimes(2);
  expect(mocks.reply).not.toHaveBeenCalled();
  expect(mocks.update.mock.calls.at(-1)?.[0].data.outcome).toBe("WAIT");
});

it("checks HQ again before sending", async () => {
  const { input, env } = setup();
  mocks.control.mockResolvedValueOnce(null).mockResolvedValueOnce({ enabled: false });
  const transport = success();
  await handleBrandAiText(input, vi.fn(), { env, transport });
  expect(transport).toHaveBeenCalledTimes(1);
  expect(mocks.reply).not.toHaveBeenCalled();
});

it("does not mention human transfer for source validation errors", async () => {
  const { input, env } = setup();
  const transport = vi.fn<typeof fetch>(async () => response({ ...closedTurn, action: "answer", answer: "未驗證" }));
  await handleBrandAiText({ ...input, text: "如何新增量測數據？" }, vi.fn(), {
    env: { ...env, BRAND_AI_VERSION: "2" }, transport,
  });
  expect(transport).toHaveBeenCalledTimes(2);
  expect(mocks.reply.mock.calls[0]?.[1][0].text).toContain("這次沒能確認答案");
  expect(mocks.update.mock.calls.at(-1)?.[0].data.outcome).toBe("ERROR");
});

it("includes the reviewed measurement workflow for the actual manager question", async () => {
  const { brandKnowledge } = await import("@/server/services/brand-ai-knowledge");
  const { sources } = brandKnowledge("請問可以從哪邊新增量測數據鎮" + JSON.stringify(emptyBrandProfile));
  const guide = sources.find(source => source.id === "operation-C135");
  expect(guide?.text).toContain("健康追蹤");
  expect(guide?.text).toContain("新增量測");
  expect(guide?.text).toContain("管理本店量測");
  expect(guide?.text).not.toContain("src/");
  expect(Buffer.byteLength(JSON.stringify(sources))).toBeLessThanOrEqual(10000);
});
