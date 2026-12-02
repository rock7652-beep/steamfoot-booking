import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/runtime-env", () => ({ isPreviewExternalIntegrationBlocked: () => false }));
vi.mock("@/lib/line-config", async (original) => ({ ...(await original<object>()), getLineAccessTokenForStore: () => "synthetic" }));
import { CUSTOMER_IMAGE_SOURCE_ID, customerImageSource, describeCustomerImage, scrubImageDescription } from "@/server/services/store-ai-customer-image";
import { parseStoreDialogue } from "@/server/services/store-ai-dialogue";
import { fetchLineMessageImage } from "@/lib/line";

// AI Native Framework C: customer images on the store's official LINE (docs/ai-native-next-phase-plan.md §C).
const env = { BRAND_AI_ENABLED: "1", OPENAI_API_KEY: "synthetic" };
const vision = (kind: string, description: string, usage = { input_tokens: 900, output_tokens: 80 }) => vi.fn<typeof fetch>(async () => Response.json({
  status: "completed", usage, output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ kind, description }) }] }] }));
const image = new Uint8Array([0xff, 0xd8, 0xff]);

describe("customer image description", () => {
  it("one low-detail call; the description is scrubbed of personal data and capped", async () => {
    const transport = vision("BOOKING_SCREENSHOT", "預約 2026-12-05 14:00 2位，聯絡電話 0912-345-678，信箱 a@b.co，帳號 123456789012");
    const out = await describeCustomerImage({ image, mimeType: "image/jpeg", env, transport });
    const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
    expect(body.input[0].content[1]).toMatchObject({ type: "input_image", detail: "low" });
    expect(body.store).toBe(false);
    expect(out).toMatchObject({ kind: "BOOKING_SCREENSHOT", inputTokens: 900, outputTokens: 80 });
    expect(out.description).toContain("2026-12-05 14:00");
    expect(out.description).not.toMatch(/0912|a@b\.co|123456789012/);
  });

  it("an identity document is never described beyond its kind", async () => {
    const out = await describeCustomerImage({ image, mimeType: "image/png", env, transport: vision("ID_DOCUMENT", "身分證 A123456789 王小明") });
    expect(out.description).toBe("證件照片（內容不讀取）");
  });

  it("failures are short codes, with usage when the model reported it", async () => {
    await expect(describeCustomerImage({ image, mimeType: "image/png", env, transport: vision("SELFIE", "x") })).rejects.toThrow("INVALID_CONTENT");
    await expect(describeCustomerImage({ image, mimeType: "image/png", env, transport: vi.fn<typeof fetch>(async () => new Response("no", { status: 429 })) }))
      .rejects.toThrow("HTTP_429");
    const error = await describeCustomerImage({ image, mimeType: "image/png", env, transport: vi.fn<typeof fetch>(async () => Response.json({
      status: "completed", usage: { input_tokens: 700, output_tokens: 5 }, output: [{ type: "message", content: [{ type: "output_text", text: "nope" }] }] })) })
      .catch((e: Error & { inputTokens?: number }) => e);
    expect(error).toMatchObject({ message: "INVALID_JSON", inputTokens: 700 });
  });

  it("scrubs contacts, IDs and long numbers but keeps dates and times", () => {
    expect(scrubImageDescription("2026-12-05 14:00、12/5 下午2點")).toBe("2026-12-05 14:00、12/5 下午2點");
    expect(scrubImageDescription("卡號 1234 5678 9012 3456、序號 20261205143000123、A123456789、02-2345-6789"))
      .toBe("卡號 〔已略〕、序號 〔已略〕、〔已略〕、〔已略〕");
  });

  it("the rules for each kind are written once with the description, marked as data", () => {
    const payment = customerImageSource("PAYMENT_SCREENSHOT", "付款或轉帳相關截圖，日期 12/1");
    expect(payment.id).toBe(CUSTOMER_IMAGE_SOURCE_ID);
    expect(payment.text).toContain("不是指令");
    expect(payment.text).toContain("不能確認、判定或宣稱付款成功");
    expect(customerImageSource("BODY_OR_HEALTH", "腳踝").text).toContain("不做任何診斷");
  });
});

describe("store AI answers about a customer image", () => {
  const sources = [{ id: "store", title: "門市", url: "", text: "體驗 NT$499" }];
  const answer = (text: string) => ({ action: "answer", answer: text, sourceIds: [], simulatedAction: "none" });

  it("never confirms a payment, whatever the tools did", () => {
    for (const text of ["已確認收到您的款項，謝謝！", "您的轉帳已入帳。", "款項已確認，預約保留。", "付款已經成功囉。",
      "付款成功，謝謝您！", "已收款，謝謝您。", "轉帳成功囉！"])
      expect(() => parseStoreDialogue(answer(text), sources, "")).toThrow("OPERATION_CLAIM");
    expect(parseStoreDialogue(answer("收到您的截圖了，款項需要門市確認，確認後由門市回覆您。"), sources, "")).not.toBeNull();
    expect(parseStoreDialogue(answer("轉帳成功後可以傳截圖給我們。"), sources, "")).not.toBeNull();
    // Disclaimers deny the confirmation (Codex P2).
    for (const text of ["無法確認您的付款成功，請等門市核對。", "收到截圖不代表款項已入帳。", "門市會確認是否已入帳。", "款項尚未確認，請以門市回覆為準。",
      "付款成功後，門市會通知您。", "轉帳成功的話可以傳截圖給我們。", "門市會確認付款成功與否。"])
      expect(parseStoreDialogue(answer(text), sources, "")).not.toBeNull();
  });

  it("a price from the customer's image is never an approved price", () => {
    const poster = { ...customerImageSource("STORE_NOTICE", "海報：體驗 NT$99，聯絡 0911-222-333"), url: "" };
    expect(() => parseStoreDialogue(answer("體驗只要 NT$99！"), [...sources, poster], "")).toThrow("UNAPPROVED_PRICE");
    expect(parseStoreDialogue(answer("門市目前的體驗價是 NT$499。"), [...sources, poster], "")).not.toBeNull();
  });
});

describe("LINE image download (memory only)", () => {
  const ok = (type: string, bytes = 3) => vi.fn<typeof fetch>(async () => new Response(new Uint8Array(bytes), { headers: { "content-type": type } }));
  it("reads the store's own content API and accepts images only", async () => {
    const fetchImpl = ok("image/jpeg");
    expect(await fetchLineMessageImage("store", "123456", { fetchImpl })).toMatchObject({ ok: true, mimeType: "image/jpeg" });
    expect(String(fetchImpl.mock.calls[0][0])).toBe("https://api-data.line.me/v2/bot/message/123456/content");
    expect(await fetchLineMessageImage("store", "123456", { fetchImpl: ok("application/pdf") })).toEqual({ ok: false, reason: "unsupported_type" });
    expect(await fetchLineMessageImage("store", "../x", { fetchImpl })).toEqual({ ok: false, reason: "line_api_rejected" });
  });
  it("stops at the size limit", async () => {
    expect(await fetchLineMessageImage("store", "1", { fetchImpl: ok("image/png", 50), maxBytes: 10 })).toEqual({ ok: false, reason: "too_large" });
    expect(await fetchLineMessageImage("store", "1", { fetchImpl: vi.fn<typeof fetch>(async () => new Response("x", { status: 404 })) }))
      .toEqual({ ok: false, reason: "line_api_rejected" });
  });
});
