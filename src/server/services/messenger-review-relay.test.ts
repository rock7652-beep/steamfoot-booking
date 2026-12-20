import { createHmac } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { relayReview } from "./messenger-review-relay";

const key = "fixture";
const id = "1480746798455714";
const sender = "9000000000002";
const mac = (value: string) => createHmac("sha256", key).update(value).digest("hex");
const owner = mac("review-owner:" + id + "/" + sender);
const call = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, {status: 204}));
const event = () => ({ sender: { id: sender }, recipient: { id }, timestamp: Date.now(),
  message: { mid: "test", text: "測試 蒸管家明天下午有哪些空位？" } });
beforeEach(() => {
  vi.stubGlobal("fetch", call);
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("MESSENGER_REVIEW_WINDOW", Date.now() + 600000 + ":" + owner);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); call.mockClear(); });

it("leaves unrelated pages alone", async () => {
  expect(await relayReview({ id: "536890669508668", messaging: [event()] }, key)).toBe(false);
  expect(call).not.toHaveBeenCalled();
});
it("defaults off and expires", async () => {
  for (const cfg of ["", "bad", Date.now() - 1 + ":" + owner, Date.now() + 3600000 + ":" + owner]) {
    vi.stubEnv("MESSENGER_REVIEW_WINDOW", cfg);
    expect(await relayReview({ id, messaging: [event()] }, key)).toBe(false);
  }
  expect(call).not.toHaveBeenCalled();
});
it("blocks mixed batches, strangers, echoes, stale or unrelated input", async () => {
  const e = event();
  for (const messaging of [[e,e], [{...e,sender:{id:"9000000000003"}}],
    [{...e,recipient:{id:"123456"}}], [{...e,timestamp:0}],
    [{...e,message:{...e.message,is_echo:true}}], [{...e,message:{...e.message,text:"hello"}}]]) {
    expect(await relayReview({id,messaging},key)).toBe(true);
  }
  expect(call).not.toHaveBeenCalled();
});
it("sends only a signed minimal review event", async () => {
  const e = {...event(), referral: "private"};
  expect(await relayReview({id,messaging:[e]},key)).toBe(true);
  expect(call).toHaveBeenCalledTimes(1);
  const [url, init] = call.mock.calls[0];
  expect(url).toBe("https://steamfoot-meta-review.vercel.app/api/messenger/webhook");
  expect(init.redirect).toBe("error");
  expect(init.body).not.toContain("private");
  expect(init.headers).toMatchObject({"x-review-proof":mac("relay-v1:" + init.body)});
});
