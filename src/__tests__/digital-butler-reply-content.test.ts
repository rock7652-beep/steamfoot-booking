import { beforeEach, expect, it, vi } from "vitest";
vi.mock("@/lib/digital-butler-entitlement", () => ({ requireDigitalButlerConversationActivation: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/base-url", () => ({ deriveBaseUrl: () => "https://isolated.example.invalid" }));
import { fixedReplyDefinition, parseFixedReplyItems, readFixedReplyDefinition } from "@/lib/digital-butler-reply-content";
import { parseDigitalButlerDraftDefinition } from "@/lib/digital-butler-flow-definition";
import { digitalButlerIntentsToLineMessages } from "@/server/services/digital-butler-channel";
import { systemLineFlexMessages } from "@/lib/line-system-flex";
import { digitalButlerReplyAssetUrl, validDigitalButlerReplyAssetUrl, validateReplyAssets } from "@/server/services/digital-butler-reply-assets";
import { prepareDeliveredReplyImages } from "@/server/services/digital-butler-reply-image";
const id = "11111111-1111-4111-8111-111111111111";
beforeEach(() => { process.env.DIGITAL_BUTLER_ENCRYPTION_KEY = Buffer.alloc(32, 4).toString("base64url"); });
it("validates ordered text, links and owned images without changing legacy steps", () => {
  const value = fixedReplyDefinition(["服務案例"], [{ type: "text", text: "案例 https://example.invalid" }, { type: "image", assetId: id }]);
  expect(parseDigitalButlerDraftDefinition(value as never).steps[0].config.replyItems).toEqual(value.steps[0].config.replyItems);
  expect(() => parseFixedReplyItems(Array(6).fill({ type: "text", text: "a" }))).toThrow();
  expect(() => parseFixedReplyItems([{ type: "image", assetId: "https://private.invalid" }])).toThrow();
  expect(() => parseFixedReplyItems([{ type: "text", text: " " }])).toThrow();
  expect(() => parseFixedReplyItems([{ type: "text", text: "a".repeat(5001) }])).toThrow();
  const invalid = { ...value, steps: [value.steps[0], value.steps[0], value.steps[1]] };
  expect(() => parseDigitalButlerDraftDefinition(invalid as never)).toThrow("固定回覆需直接完成流程");
});
it("keeps a temporarily empty text in the simple editor while backend validation rejects publication", () => {
  const value = fixedReplyDefinition([""], [{ type: "text", text: "" }]);
  expect(readFixedReplyDefinition(value)?.items).toEqual([{ type: "text", text: "" }]);
  expect(() => parseDigitalButlerDraftDefinition(value as never)).toThrow();
});
it("renders native images in order and preserves them through system Flex conversion", () => {
  const messages = digitalButlerIntentsToLineMessages([{ type: "image", assetId: id, url: "https://isolated.example.invalid/image" }, { type: "text", text: "下一則" }]);
  expect(messages[0]).toEqual({ type: "image", originalContentUrl: "https://isolated.example.invalid/image", previewImageUrl: "https://isolated.example.invalid/image" });
  expect(systemLineFlexMessages(messages)[0]).toEqual(messages[0]);
});
it("binds image bearer URLs to store, asset, expiry and purpose", () => {
  const now = Date.now(); const url = new URL(digitalButlerReplyAssetUrl("a", id, now));
  const expires = Number(url.searchParams.get("expires")); const sig = url.searchParams.get("signature")!;
  expect(validDigitalButlerReplyAssetUrl("a", id, expires, sig, now)).toBe(true);
  expect(validDigitalButlerReplyAssetUrl("b", id, expires, sig, now)).toBe(false);
  expect(validDigitalButlerReplyAssetUrl("a", "another", expires, sig, now)).toBe(false);
  expect(validDigitalButlerReplyAssetUrl("a", id, expires, sig, expires)).toBe(false);
  expect(validDigitalButlerReplyAssetUrl("a", id, expires + 1, sig, now)).toBe(false);
});
it("rejects cross-store or missing assets before publication", async () => {
  const db = { digitalButlerReplyAsset: { count: vi.fn(async () => 0) } };
  await expect(validateReplyAssets("a", fixedReplyDefinition(["案例"], [{ type: "image", assetId: id }]), db as never)).rejects.toThrow("不屬於");
  expect(db.digitalButlerReplyAsset.count).toHaveBeenCalledWith({ where: { storeId: "a", id: { in: [id] } } });
});
it("reads only delivered same-store owned images, meters vision usage and reuses cached descriptions", async () => {
  const db = { digitalButlerReplyAsset: { findMany: vi.fn(async () => [{ id, storeId: "a", description: null as string | null, mimeType: "image/jpeg", content: Buffer.from("fixture") }]), updateMany: vi.fn(async () => ({ count: 1 })) } };
  const transport = vi.fn(async () => Response.json({ status: "completed", usage: { input_tokens: 120, output_tokens: 30 }, output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ descriptions: ["門市案例海報，包含個人經驗敘述。"] }) }] }] }));
  const sent = [{ at: Date.now(), items: [{ type: "image" as const, assetId: id }, { type: "text" as const, text: "影片 https://example.invalid/video" }] }];
  const result = await prepareDeliveredReplyImages("a", sent, { OPENAI_API_KEY: "synthetic" }, transport, db as never);
  expect(result.inputTokens).toBe(120); expect(result.outputTokens).toBe(30);
  expect(result.contextSources[0].text).toContain("個人經驗"); expect(result.contextSources[0].text).toContain("影片未讀取");
  expect(db.digitalButlerReplyAsset.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { storeId: "a", id: { in: [id] } } }));
  expect(transport).toHaveBeenCalledTimes(1);
  db.digitalButlerReplyAsset.findMany.mockResolvedValue([{ id, storeId: "a", description: "已辨識", mimeType: "image/jpeg", content: Buffer.from("fixture") }]);
  await prepareDeliveredReplyImages("a", sent, {}, transport, db as never);
  expect(transport).toHaveBeenCalledTimes(1);
});
it("records unknown cost and explicitly missing image content on transport failure", async () => {
  const db = { digitalButlerReplyAsset: { findMany: async () => [{ id, description: null, mimeType: "image/jpeg", content: Buffer.from("fixture") }] } };
  const result = await prepareDeliveredReplyImages("a", [{ at: Date.now(), items: [{ type: "image", assetId: id }] }], {}, async () => { throw Error("timeout"); }, db as never);
  expect(result.inputTokens).toBeNull(); expect(result.outputTokens).toBeNull(); expect(result.contextSources[0].text).toContain("不能推測");
});

it("runs a fixed flow once, preserves all five ordered messages and skips it while a human owns the chat", async () => {
  const { DigitalButlerRuntime } = await import("@/server/services/digital-butler-runtime");
  const definition = fixedReplyDefinition(["服務案例"], [{ type: "text", text: "案例說明" }, { type: "image", assetId: id }, { type: "text", text: "影片 https://example.invalid" }, { type: "image", assetId: id }, { type: "text", text: "結束" }]);
  const steps = definition.steps.map((s, i) => ({ ...s, id: `s-${i}`, position: i, required: false }));
  const repository = {
    claimEvent: vi.fn(async () => true), setEventOutcome: vi.fn(), findActiveConversation: vi.fn(async () => null),
    findTriggeredFlow: vi.fn(async () => ({ id: "flow", currentPublishedVersionId: "v1", publishedVersion: { definition, steps } })),
    createConversation: vi.fn(async () => ({ id: "conv", storeId: "a", provider: "LINE", flowId: "flow", flowVersionId: "v1", flowVersion: { steps }, answers: [] })),
    advanceConversation: vi.fn(async () => true),
  };
  const runtime = new DigitalButlerRuntime(repository as never, async () => undefined);
  const input = { storeId: "a", provider: "LINE" as const, channelAccountId: "dest", senderId: "user", messageId: "12345", webhookEventId: "event", occurredAt: new Date(), text: "服務案例", beforeFixedReply: vi.fn(async () => false) };
  expect(await runtime.handleText(input)).toMatchObject({ handled: false, messages: [], outcome: "FIXED_REPLY_NOT_OWNED" });
  expect(repository.createConversation).not.toHaveBeenCalled();
  input.beforeFixedReply.mockResolvedValue(true);
  const result = await runtime.handleText(input);
  expect(result.handled).toBe(true); expect(result.outcome).toBe("COMPLETED");
  expect(result.messages.map((m) => m.type)).toEqual(["text", "image", "text", "image", "text"]);
  expect(result.fixedReplyFlow).toEqual({ id: "flow", versionId: "v1" });
  repository.claimEvent.mockResolvedValue(false);
  expect(await runtime.handleText(input)).toMatchObject({ handled: true, messages: [], outcome: "DUPLICATE" });
});


it("recognizes older uncached images after the most recent five, keeping every cached description available", async () => {
  const rows = Array.from({ length: 6 }, (_, i) => ({ id: `image-${i}`, description: null as string | null, mimeType: "image/jpeg", content: Buffer.from(`fixture-${i}`) }));
  const db = { digitalButlerReplyAsset: {
    findMany: vi.fn(async ({ where }: { where: { storeId: string; id: { in: string[] } } }) => rows.filter((r) => where.id.in.includes(r.id))),
    updateMany: vi.fn(async ({ where, data }: { where: { id: string }; data: { description: string } }) => {
      rows.find((r) => r.id === where.id)!.description = data.description; return { count: 1 };
    }),
  } };
  const transport = vi.fn(async (_url: unknown, options?: RequestInit) => {
    const count = JSON.parse(String(options?.body)).input[0].content.length;
    return Response.json({ status: "completed", usage: { input_tokens: 10, output_tokens: 10 }, output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ descriptions: Array.from({ length: count }, () => "已辨識的門市圖片") }) }] }] });
  });
  const sent = [0, 1].map((batch) => ({ at: Date.now(), items: rows.slice(batch * 3, batch * 3 + 3).map((r) => ({ type: "image" as const, assetId: r.id })) }));
  await prepareDeliveredReplyImages("a", sent, {}, transport, db as never);
  expect(rows.filter((r) => r.description)).toHaveLength(5); expect(rows[0].description).toBeNull();
  const next = await prepareDeliveredReplyImages("a", sent, {}, transport, db as never);
  expect(rows.every((r) => r.description)).toBe(true); expect(next.diagnostics.fixedReplyImagesRead).toBe("6");
  await prepareDeliveredReplyImages("a", sent, {}, transport, db as never);
  expect(transport).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(transport.mock.calls[1][1]?.body)).input[0].content).toHaveLength(1);
});
